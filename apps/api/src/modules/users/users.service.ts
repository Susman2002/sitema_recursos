import {
  ROLE_CODES,
  type RoleCode,
  type RoleSummary,
  type UserSummary,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import {
  isUniqueViolation,
  queryOne,
  uniqueViolationConstraint,
  withTransaction,
  type Db,
} from '../../database/pool.js';
import { assertPasswordPolicy, hashPassword } from '../../auth/password.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import {
  requireArray,
  requireObject,
  requiredBoolean,
  requiredEmail,
  requiredString,
  requiredUsername,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import { buildUsernameBase, pickAvailableUsername } from './username.js';

interface UserRow {
  id: string;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  active: boolean;
  employee_id: string | null;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
  roles: string[] | null;
}

const USER_SELECT = `
  SELECT
    u.id,
    u.username,
    u.email,
    u.first_name,
    u.last_name,
    u.active,
    (SELECT e.id FROM employees e WHERE e.user_id = u.id) AS employee_id,
    u.last_login_at,
    u.created_at,
    u.updated_at,
    COALESCE(
      (SELECT array_agg(r.code ORDER BY r.code)
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = u.id),
      '{}'
    ) AS roles
  FROM users u
`;

function mapUser(row: UserRow): UserSummary {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    active: row.active,
    roles: (row.roles ?? []) as RoleCode[],
    employeeId: row.employee_id,
    lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function parseRoles(value: unknown): RoleCode[] {
  const raw = requireArray(value, 'roles');
  if (raw.length === 0) {
    throw badRequest('Debe asignar al menos un rol');
  }
  const roles: RoleCode[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !ROLE_CODES.includes(item as RoleCode)) {
      throw badRequest(`Rol inválido. Valores permitidos: ${ROLE_CODES.join(', ')}`);
    }
    if (!roles.includes(item as RoleCode)) {
      roles.push(item as RoleCode);
    }
  }
  return roles;
}

function parsePassword(value: unknown, field: string): string {
  try {
    return assertPasswordPolicy(value);
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : `El campo ${field} es inválido`);
  }
}

export class UsersService {
  constructor(private readonly pool: Pool) {}

  async listRoles(): Promise<RoleSummary[]> {
    const result = await this.pool.query<{
      id: string;
      code: RoleCode;
      name: string;
      description: string | null;
    }>('SELECT id, code, name, description FROM roles ORDER BY code');
    return result.rows;
  }

  async listUsers(): Promise<UserSummary[]> {
    const result = await this.pool.query<UserRow>(
      `${USER_SELECT} ORDER BY u.created_at ASC, u.email ASC`,
    );
    return result.rows.map(mapUser);
  }

  async getById(id: string): Promise<UserSummary> {
    const row = await queryOne<UserRow>(this.pool, `${USER_SELECT} WHERE u.id = $1`, [id]);
    if (!row) {
      throw notFound('Usuario no encontrado', 'USER_NOT_FOUND');
    }
    return mapUser(row);
  }

  async createUser(actorUserId: string, body: unknown): Promise<UserSummary> {
    const input = requireObject(body);
    const email = requiredEmail(input.email);
    const firstName = requiredString(input.firstName, 'firstName', { max: 100 });
    const lastName = requiredString(input.lastName, 'lastName', { max: 100 });
    const password = parsePassword(input.password, 'password');
    const roles = parseRoles(input.roles);
    const passwordHash = await hashPassword(password);

    try {
      const userId = await withTransaction(this.pool, async (client) => {
        const existing = await client.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [
          email,
        ]);
        if (existing.rowCount && existing.rowCount > 0) {
          throw conflict('Ya existe un usuario con ese correo electrónico', 'EMAIL_EXISTS');
        }
        const roleRows = await client.query<{ id: string; code: string }>(
          'SELECT id, code FROM roles WHERE code = ANY($1::text[])',
          [roles],
        );
        if (roleRows.rowCount !== roles.length) {
          throw badRequest('Uno de los roles indicados no existe');
        }

        const usernameBase = buildUsernameBase(firstName, lastName);
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [
          `username:${usernameBase}`,
        ]);
        const takenResult = await client.query<{ username: string }>(
          'SELECT lower(username) AS username FROM users WHERE lower(username) LIKE $1',
          [`${usernameBase}%`],
        );
        const username = pickAvailableUsername(
          usernameBase,
          takenResult.rows.map((row) => row.username),
        );

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO users (email, username, first_name, last_name, password_hash, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $6)
           RETURNING id`,
          [email, username, firstName, lastName, passwordHash, actorUserId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear el usuario');
        }
        for (const role of roleRows.rows) {
          await client.query(
            'INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES ($1, $2, $3)',
            [newId, role.id, actorUserId],
          );
        }
        await recordAudit(client, {
          actorUserId,
          action: 'user.create',
          entityType: 'user',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: { roles, username },
        });
        return newId;
      });
      return this.getById(userId);
    } catch (error) {
      if (isUniqueViolation(error)) {
        if (uniqueViolationConstraint(error) === 'users_username_lower_uidx') {
          throw conflict(
            'No se pudo asignar un nombre de usuario único; intente nuevamente',
            'USERNAME_EXISTS',
          );
        }
        throw conflict('Ya existe un usuario con ese correo electrónico', 'EMAIL_EXISTS');
      }
      throw error;
    }
  }

  async updateUser(actorUserId: string, id: string, body: unknown): Promise<UserSummary> {
    const input = requireObject(body);
    const current = await this.getById(id);

    const username =
      input.username !== undefined ? requiredUsername(input.username, 'username') : undefined;
    const firstName =
      input.firstName !== undefined
        ? requiredString(input.firstName, 'firstName', { max: 100 })
        : undefined;
    const lastName =
      input.lastName !== undefined
        ? requiredString(input.lastName, 'lastName', { max: 100 })
        : undefined;
    const active = input.active !== undefined ? requiredBoolean(input.active, 'active') : undefined;
    const roles = input.roles !== undefined ? parseRoles(input.roles) : undefined;

    if (
      username === undefined &&
      firstName === undefined &&
      lastName === undefined &&
      active === undefined &&
      roles === undefined
    ) {
      throw badRequest('Debe indicar al menos un campo a actualizar');
    }
    if (id === actorUserId && active === false) {
      throw badRequest('No puede desactivar su propia cuenta', 'SELF_DEACTIVATION');
    }
    if (
      id === actorUserId &&
      roles !== undefined &&
      current.roles.includes('ADMIN') &&
      !roles.includes('ADMIN')
    ) {
      throw badRequest('No puede quitarse su propio rol ADMIN', 'SELF_ROLE_CHANGE');
    }

    const changedFields: string[] = [];
    try {
      await withTransaction(this.pool, async (client) => {
        if (username !== undefined) {
          const duplicate = await client.query(
            'SELECT 1 FROM users WHERE lower(username) = lower($1) AND id <> $2',
            [username, id],
          );
          if (duplicate.rowCount && duplicate.rowCount > 0) {
            throw conflict('Ya existe un usuario con ese nombre de usuario', 'USERNAME_EXISTS');
          }
        }

        const sets: string[] = [];
        const params: unknown[] = [];
        let index = 1;
        if (username !== undefined) {
          sets.push(`username = $${index++}`);
          params.push(username);
          changedFields.push('username');
        }
        if (firstName !== undefined) {
          sets.push(`first_name = $${index++}`);
          params.push(firstName);
          changedFields.push('firstName');
        }
        if (lastName !== undefined) {
          sets.push(`last_name = $${index++}`);
          params.push(lastName);
          changedFields.push('lastName');
        }
        if (active !== undefined) {
          sets.push(`active = $${index++}`);
          params.push(active);
          changedFields.push('active');
          if (!active) {
            sets.push('token_version = token_version + 1');
          }
        }
        if (roles !== undefined) {
          changedFields.push('roles');
        }
        sets.push(`updated_by = $${index++}`);
        params.push(actorUserId);
        sets.push('updated_at = now()');
        params.push(id);
        await client.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $${index}`, params);

        if (roles !== undefined) {
          const roleRows = await client.query<{ id: string; code: string }>(
            'SELECT id, code FROM roles WHERE code = ANY($1::text[])',
            [roles],
          );
          if (roleRows.rowCount !== roles.length) {
            throw badRequest('Uno de los roles indicados no existe');
          }
          await client.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
          for (const role of roleRows.rows) {
            await client.query(
              'INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES ($1, $2, $3)',
              [id, role.id, actorUserId],
            );
          }
        }

        if (active === false) {
          await client.query(
            'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
            [id],
          );
        }

        await recordAudit(client, {
          actorUserId,
          action: 'user.update',
          entityType: 'user',
          entityId: id,
          outcome: 'SUCCESS',
          detail: {
            fields: changedFields,
            ...(username !== undefined
              ? { previousUsername: current.username, username }
              : {}),
            ...(roles !== undefined ? { roles } : {}),
            ...(active === false ? { sessionsRevoked: true } : {}),
          },
        });
        if (roles !== undefined) {
          await recordAudit(client, {
            actorUserId,
            action: 'user.roles.update',
            entityType: 'user',
            entityId: id,
            outcome: 'SUCCESS',
            detail: {
              previousRoles: current.roles,
              roles,
            },
          });
        }
      });
    } catch (error) {
      if (
        isUniqueViolation(error) &&
        uniqueViolationConstraint(error) === 'users_username_lower_uidx'
      ) {
        throw conflict('Ya existe un usuario con ese nombre de usuario', 'USERNAME_EXISTS');
      }
      throw error;
    }

    return this.getById(id);
  }
}

/** Usado por la ruta de roles (solo lectura) para evitar otra consulta duplicada. */
export async function findRoleByCode(db: Db, code: RoleCode): Promise<RoleSummary | null> {
  return queryOne<RoleSummary>(db, 'SELECT id, code, name, description FROM roles WHERE code = $1', [
    code,
  ]);
}
