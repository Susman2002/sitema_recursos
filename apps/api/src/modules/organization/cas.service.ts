import type { CasRecord } from '@rrhh/contracts';
import type { Pool } from 'pg';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import { conflict, notFound } from '../../shared/errors.js';
import {
  optionalString,
  requireObject,
  requiredDate,
  requiredString,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';

interface CasRecordRow {
  id: string;
  employee_id: string;
  institutional_id: string;
  employee_name: string;
  recognized_seniority_date: string;
  effective_date: string;
  evidence_reference: string;
  notes: string | null;
  created_at: Date;
  created_by: string | null;
}

const CAS_SELECT = `
  SELECT
    c.id,
    c.employee_id,
    e.institutional_id,
    e.first_name || ' ' || e.last_name AS employee_name,
    to_char(c.recognized_seniority_date, 'YYYY-MM-DD') AS recognized_seniority_date,
    to_char(c.effective_date, 'YYYY-MM-DD') AS effective_date,
    c.evidence_reference,
    c.notes,
    c.created_at,
    c.created_by
  FROM cas_records c
  JOIN employees e ON e.id = c.employee_id
`;

function mapCasRecord(row: CasRecordRow): CasRecord {
  return {
    id: row.id,
    employeeId: row.employee_id,
    institutionalId: row.institutional_id,
    employeeName: row.employee_name,
    recognizedSeniorityDate: row.recognized_seniority_date,
    effectiveDate: row.effective_date,
    evidenceReference: row.evidence_reference,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by,
  };
}

export class CasService {
  constructor(private readonly pool: Pool) {}

  async list(employeeId: string): Promise<CasRecord[]> {
    await this.assertEmployeeExists(employeeId);
    const result = await this.pool.query<CasRecordRow>(
      `${CAS_SELECT}
       WHERE c.employee_id = $1
       ORDER BY c.effective_date DESC, c.created_at DESC`,
      [employeeId],
    );
    return result.rows.map(mapCasRecord);
  }

  async create(actorUserId: string, employeeId: string, body: unknown): Promise<CasRecord> {
    const input = requireObject(body);
    const recognizedSeniorityDate = requiredDate(
      input.recognizedSeniorityDate,
      'recognizedSeniorityDate',
    );
    const effectiveDate = requiredDate(input.effectiveDate, 'effectiveDate');
    const evidenceReference = requiredString(input.evidenceReference, 'evidenceReference', {
      min: 3,
      max: 300,
    });
    const notes = optionalString(input.notes, 'notes', { max: 500 }) ?? null;

    try {
      const id = await withTransaction(this.pool, async (client) => {
        const employee = await queryOne<{
          id: string;
          employment_status: string;
          department_id: string;
          position: string;
        }>(
          client,
          `SELECT id, employment_status, department_id, position
           FROM employees WHERE id = $1 FOR UPDATE`,
          [employeeId],
        );
        if (!employee) {
          throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
        }
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO cas_records (
             employee_id, recognized_seniority_date, effective_date,
             evidence_reference, notes, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [employeeId, recognizedSeniorityDate, effectiveDate, evidenceReference, notes, actorUserId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo registrar el CAS');
        }
        await client.query(
          `UPDATE employees
           SET recognized_seniority_date = $1, updated_at = now(), updated_by = $2
           WHERE id = $3`,
          [recognizedSeniorityDate, actorUserId, employeeId],
        );
        await client.query(
          `INSERT INTO employment_records (
             employee_id, effective_date, employment_status, department_id,
             position, recognized_seniority_date, notes, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            employeeId,
            effectiveDate,
            employee.employment_status,
            employee.department_id,
            employee.position,
            recognizedSeniorityDate,
            'Actualización de antigüedad reconocida mediante registro CAS',
            actorUserId,
          ],
        );
        await recordAudit(client, {
          actorUserId,
          action: 'cas.create',
          entityType: 'cas_record',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: {
            employeeId,
            effectiveDate,
            recognizedSeniorityDate,
            hasEvidence: true,
          },
        });
        return newId;
      });
      return this.getById(id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Ya existe un registro CAS con esa fecha efectiva y antigüedad reconocida',
          'CAS_DUPLICATE',
        );
      }
      throw error;
    }
  }

  private async getById(id: string): Promise<CasRecord> {
    const row = await queryOne<CasRecordRow>(this.pool, `${CAS_SELECT} WHERE c.id = $1`, [id]);
    if (!row) {
      throw notFound('Registro CAS no encontrado', 'CAS_NOT_FOUND');
    }
    return mapCasRecord(row);
  }

  private async assertEmployeeExists(employeeId: string): Promise<void> {
    const row = await queryOne<{ id: string }>(
      this.pool,
      'SELECT id FROM employees WHERE id = $1',
      [employeeId],
    );
    if (!row) {
      throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
    }
  }
}
