import type { Department } from '@rrhh/contracts';
import type { Pool } from 'pg';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import {
  optionalUuid,
  requireObject,
  requiredBoolean,
  requiredString,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
  parent_id: string | null;
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

function mapDepartment(row: DepartmentRow): Department {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    parentId: row.parent_id,
    active: row.active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,29}$/;

function parseCode(value: unknown, field = 'code'): string {
  return requiredString(value, field, { max: 30 }).toUpperCase();
}

function assertCodePattern(code: string): void {
  if (!CODE_PATTERN.test(code)) {
    throw badRequest(
      'El código de unidad debe contener solo letras mayúsculas, números, guion o guion bajo (máx. 30)',
    );
  }
}

export class DepartmentsService {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<Department[]> {
    const result = await this.pool.query<DepartmentRow>(
      `SELECT id, code, name, parent_id, active, created_at, updated_at
       FROM departments
       ORDER BY code ASC`,
    );
    return result.rows.map(mapDepartment);
  }

  async getById(id: string): Promise<Department> {
    const row = await queryOne<DepartmentRow>(
      this.pool,
      `SELECT id, code, name, parent_id, active, created_at, updated_at
       FROM departments WHERE id = $1`,
      [id],
    );
    if (!row) {
      throw notFound('Unidad organizacional no encontrada', 'DEPARTMENT_NOT_FOUND');
    }
    return mapDepartment(row);
  }

  async create(actorUserId: string, body: unknown): Promise<Department> {
    const input = requireObject(body);
    const code = parseCode(input.code);
    assertCodePattern(code);
    const name = requiredString(input.name, 'name', { max: 150 });
    const parentId = optionalUuid(input.parentId, 'parentId') ?? null;

    try {
      const id = await withTransaction(this.pool, async (client) => {
        if (parentId) {
          const parent = await client.query('SELECT 1 FROM departments WHERE id = $1', [parentId]);
          if (!parent.rowCount || parent.rowCount === 0) {
            throw badRequest('La unidad padre indicada no existe', 'DEPARTMENT_PARENT_NOT_FOUND');
          }
        }
        const existing = await client.query('SELECT 1 FROM departments WHERE code = $1', [code]);
        if (existing.rowCount && existing.rowCount > 0) {
          throw conflict('Ya existe una unidad con ese código', 'DEPARTMENT_CODE_EXISTS');
        }
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO departments (code, name, parent_id)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [code, name, parentId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear la unidad');
        }
        await recordAudit(client, {
          actorUserId,
          action: 'department.create',
          entityType: 'department',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: { code },
        });
        return newId;
      });
      return this.getById(id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('Ya existe una unidad con ese código', 'DEPARTMENT_CODE_EXISTS');
      }
      throw error;
    }
  }

  async update(actorUserId: string, id: string, body: unknown): Promise<Department> {
    const input = requireObject(body);
    await this.getById(id);

    let code: string | undefined;
    if (input.code !== undefined) {
      code = parseCode(input.code);
      assertCodePattern(code);
    }
    const name =
      input.name !== undefined ? requiredString(input.name, 'name', { max: 150 }) : undefined;
    let parentId: string | null | undefined;
    if (input.parentId !== undefined) {
      parentId = optionalUuid(input.parentId, 'parentId');
    }
    const active = input.active !== undefined ? requiredBoolean(input.active, 'active') : undefined;

    if (code === undefined && name === undefined && parentId === undefined && active === undefined) {
      throw badRequest('Debe indicar al menos un campo a actualizar');
    }

    if (parentId !== undefined && parentId !== null) {
      if (parentId === id) {
        throw badRequest('Una unidad no puede ser su propia unidad padre', 'DEPARTMENT_CYCLE');
      }
      const parentExists = await this.pool.query('SELECT 1 FROM departments WHERE id = $1', [
        parentId,
      ]);
      if (!parentExists.rowCount) {
        throw badRequest('La unidad padre indicada no existe', 'DEPARTMENT_PARENT_NOT_FOUND');
      }
      const cycle = await this.pool.query(
        `WITH RECURSIVE ancestry AS (
           SELECT id, parent_id FROM departments WHERE id = $1
           UNION ALL
           SELECT d.id, d.parent_id
           FROM departments d
           JOIN ancestry a ON d.id = a.parent_id
         )
         SELECT 1 FROM ancestry WHERE id = $2 LIMIT 1`,
        [parentId, id],
      );
      if (cycle.rowCount && cycle.rowCount > 0) {
        throw badRequest('La unidad padre generaría un ciclo en la jerarquía', 'DEPARTMENT_CYCLE');
      }
    }

    const fields: string[] = [];
    try {
      await withTransaction(this.pool, async (client) => {
        const sets: string[] = [];
        const params: unknown[] = [];
        let index = 1;
        if (code !== undefined) {
          sets.push(`code = $${index++}`);
          params.push(code);
          fields.push('code');
        }
        if (name !== undefined) {
          sets.push(`name = $${index++}`);
          params.push(name);
          fields.push('name');
        }
        if (parentId !== undefined) {
          sets.push(`parent_id = $${index++}`);
          params.push(parentId);
          fields.push('parentId');
        }
        if (active !== undefined) {
          sets.push(`active = $${index++}`);
          params.push(active);
          fields.push('active');
        }
        sets.push('updated_at = now()');
        params.push(id);
        await client.query(`UPDATE departments SET ${sets.join(', ')} WHERE id = $${index}`, params);
        await recordAudit(client, {
          actorUserId,
          action: 'department.update',
          entityType: 'department',
          entityId: id,
          outcome: 'SUCCESS',
          detail: { fields },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('Ya existe una unidad con ese código', 'DEPARTMENT_CODE_EXISTS');
      }
      throw error;
    }

    return this.getById(id);
  }
}
