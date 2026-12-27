import type { AuthUser, PermissionCode, RoleCode } from '@rrhh/contracts';
import type { Db } from '../../database/pool.js';

export interface AuthUserRecord extends AuthUser {
  tokenVersion: number;
  active: boolean;
  passwordHash: string;
}

interface AuthUserRow {
  id: string;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  password_hash: string;
  active: boolean;
  token_version: number;
  employee_id: string | null;
  roles: string[] | null;
  permissions: string[] | null;
}

const AUTH_USER_SELECT = `
  SELECT
    u.id,
    u.username,
    u.email,
    u.first_name,
    u.last_name,
    u.password_hash,
    u.active,
    u.token_version,
    (SELECT e.id FROM employees e WHERE e.user_id = u.id) AS employee_id,
    COALESCE(
      (SELECT array_agg(r.code ORDER BY r.code)
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = u.id),
      '{}'
    ) AS roles,
    COALESCE(
      (SELECT array_agg(DISTINCT p.code ORDER BY p.code)
       FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE ur.user_id = u.id),
      '{}'
    ) AS permissions
  FROM users u
`;

function mapAuthUser(row: AuthUserRow): AuthUserRecord {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    roles: (row.roles ?? []) as RoleCode[],
    permissions: (row.permissions ?? []) as PermissionCode[],
    employeeId: row.employee_id,
    tokenVersion: row.token_version,
    active: row.active,
    passwordHash: row.password_hash,
  };
}

export async function findAuthUserByUsername(
  db: Db,
  username: string,
): Promise<AuthUserRecord | null> {
  const result = await db.query<AuthUserRow>(
    `${AUTH_USER_SELECT} WHERE lower(u.username) = lower($1)`,
    [username],
  );
  const row = result.rows[0];
  return row ? mapAuthUser(row) : null;
}

export async function findAuthUserById(db: Db, userId: string): Promise<AuthUserRecord | null> {
  const result = await db.query<AuthUserRow>(`${AUTH_USER_SELECT} WHERE u.id = $1`, [userId]);
  const row = result.rows[0];
  return row ? mapAuthUser(row) : null;
}

export function toAuthUser(record: AuthUserRecord): AuthUser {
  return {
    id: record.id,
    username: record.username,
    email: record.email,
    firstName: record.firstName,
    lastName: record.lastName,
    roles: record.roles,
    permissions: record.permissions,
    employeeId: record.employeeId,
  };
}
