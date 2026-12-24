import {
  VACATION_REPROGRAMMING_STATUSES,
  type ReprogrammingObligationStatus,
  type VacationProgrammingOverview,
  type VacationProgrammingVersion,
  type VacationProgrammingVersionSource,
  type VacationReprogrammingRequest,
  type VacationReprogrammingStatus,
  type VacationRequestStatus,
  type VacationRequestType,
} from '@rrhh/contracts';
import type { Pool, PoolClient } from 'pg';
import type { Db } from '../../database/pool.js';
import { queryOne, withTransaction } from '../../database/pool.js';
import { todayIsoLocal } from '../../shared/dates.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import {
  optionalString,
  optionalUuid,
  requiredDate,
  requiredEnum,
  requiredString,
  requiredUuid,
  requireObject,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import {
  assertCanViewEmployee,
  hasGlobalVacationScope,
  requireOwnEmployee,
  type VacationActor,
} from './vacation-access.js';
import { requireYear } from './vacation-balances.service.js';

interface ReprogrammingRow {
  id: string;
  employee_id: string;
  institutional_id: string;
  employee_name: string;
  calendar_year: number;
  current_start_date: string;
  current_end_date: string;
  new_start_date: string;
  new_end_date: string;
  reason: string;
  related_request_id: string | null;
  related_request_type: VacationRequestType | null;
  related_request_status: VacationRequestStatus | null;
  related_obligation_status: ReprogrammingObligationStatus | null;
  status: VacationReprogrammingStatus;
  created_by: string;
  created_by_name: string | null;
  created_at: Date;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | null;
  review_reason: string | null;
  applied_version_id: string | null;
  applied_version_number: number | null;
}

interface ProgrammingVersionRow {
  id: string;
  employee_id: string;
  institutional_id: string;
  employee_name: string;
  calendar_year: number;
  version_number: number;
  start_date: string;
  end_date: string;
  source: VacationProgrammingVersionSource;
  reprogramming_request_id: string | null;
  created_by: string;
  created_by_name: string | null;
  created_at: Date;
}

const REPROGRAMMING_SELECT = `
  SELECT
    rr.id,
    rr.employee_id,
    e.institutional_id,
    e.first_name || ' ' || e.last_name AS employee_name,
    rr.calendar_year,
    to_char(rr.current_start_date, 'YYYY-MM-DD') AS current_start_date,
    to_char(rr.current_end_date, 'YYYY-MM-DD') AS current_end_date,
    to_char(rr.new_start_date, 'YYYY-MM-DD') AS new_start_date,
    to_char(rr.new_end_date, 'YYYY-MM-DD') AS new_end_date,
    rr.reason,
    rr.related_request_id,
    vr.vacation_type AS related_request_type,
    vr.status AS related_request_status,
    ro.status AS related_obligation_status,
    rr.status,
    rr.created_by,
    cu.first_name || ' ' || cu.last_name AS created_by_name,
    rr.created_at,
    rr.reviewed_by,
    ru.first_name || ' ' || ru.last_name AS reviewed_by_name,
    rr.reviewed_at,
    rr.review_reason,
    rr.applied_version_id,
    rr.applied_version_number
  FROM vacation_reprogramming_requests rr
  JOIN employees e ON e.id = rr.employee_id
  JOIN users cu ON cu.id = rr.created_by
  LEFT JOIN users ru ON ru.id = rr.reviewed_by
  LEFT JOIN vacation_requests vr ON vr.id = rr.related_request_id
  LEFT JOIN vacation_reprogramming_obligations ro ON ro.request_id = rr.related_request_id
`;

const VERSION_SELECT = `
  SELECT
    v.id,
    v.employee_id,
    e.institutional_id,
    e.first_name || ' ' || e.last_name AS employee_name,
    v.calendar_year,
    v.version_number,
    to_char(v.start_date, 'YYYY-MM-DD') AS start_date,
    to_char(v.end_date, 'YYYY-MM-DD') AS end_date,
    v.source,
    v.reprogramming_request_id,
    v.created_by,
    u.first_name || ' ' || u.last_name AS created_by_name,
    v.created_at
  FROM vacation_programming_versions v
  JOIN employees e ON e.id = v.employee_id
  LEFT JOIN users u ON u.id = v.created_by
`;

function mapReprogramming(row: ReprogrammingRow): VacationReprogrammingRequest {
  return {
    id: row.id,
    employeeId: row.employee_id,
    institutionalId: row.institutional_id,
    employeeName: row.employee_name,
    year: row.calendar_year,
    currentStartDate: row.current_start_date,
    currentEndDate: row.current_end_date,
    newStartDate: row.new_start_date,
    newEndDate: row.new_end_date,
    reason: row.reason,
    relatedRequestId: row.related_request_id,
    relatedRequestType: row.related_request_type,
    relatedRequestStatus: row.related_request_status,
    relatedObligationStatus: row.related_obligation_status,
    status: row.status,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at.toISOString(),
    reviewedBy: row.reviewed_by,
    reviewedByName: row.reviewed_by_name,
    reviewedAt: row.reviewed_at?.toISOString() ?? null,
    reviewReason: row.review_reason,
    appliedVersionId: row.applied_version_id,
    appliedVersionNumber: row.applied_version_number,
  };
}

function mapVersion(row: ProgrammingVersionRow): VacationProgrammingVersion {
  return {
    id: row.id,
    employeeId: row.employee_id,
    institutionalId: row.institutional_id,
    employeeName: row.employee_name,
    year: row.calendar_year,
    versionNumber: row.version_number,
    startDate: row.start_date,
    endDate: row.end_date,
    source: row.source,
    reprogrammingRequestId: row.reprogramming_request_id,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at.toISOString(),
  };
}

function assertDatesInYear(year: number, dates: Array<[string, string]>): void {
  for (const [field, value] of dates) {
    if (Number(value.slice(0, 4)) !== year) {
      throw badRequest(
        `El campo ${field} debe pertenecer a la gestión ${year}`,
        'PROGRAMMING_YEAR_MISMATCH',
      );
    }
  }
}

function assertDateOrder(startDate: string, endDate: string, prefix: string): void {
  if (endDate < startDate) {
    throw new AppError(
      400,
      'INVALID_DATE_RANGE',
      `La fecha final (${prefix}EndDate) no puede ser anterior a la fecha inicial (${prefix}StartDate)`,
    );
  }
}

async function fetchReprogrammingRow(
  db: Db,
  id: string,
  forUpdate = false,
): Promise<ReprogrammingRow | null> {
  return queryOne<ReprogrammingRow>(
    db,
    `${REPROGRAMMING_SELECT} WHERE rr.id = $1${forUpdate ? ' FOR UPDATE OF rr' : ''}`,
    [id],
  );
}

async function lockReprogrammingRow(client: PoolClient, id: string): Promise<void> {
  const locked = await queryOne<{ id: string }>(
    client,
    'SELECT id FROM vacation_reprogramming_requests WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!locked) {
    throw notFound('Solicitud de reprogramación no encontrada', 'REPROGRAMMING_NOT_FOUND');
  }
}

function assertCanViewReprogramming(actor: VacationActor, row: ReprogrammingRow): void {
  if (hasGlobalVacationScope(actor)) {
    return;
  }
  if (actor.employeeId && actor.employeeId === row.employee_id) {
    return;
  }
  throw forbidden('No tiene acceso a esta solicitud de reprogramación');
}

export class VacationReprogrammingService {
  constructor(
    private readonly pool: Pool,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(
    actor: VacationActor,
    query: {
      employeeId?: unknown;
      year?: unknown;
      status?: unknown;
    } = {},
  ): Promise<VacationReprogrammingRequest[]> {
    const filters: string[] = [];
    const params: unknown[] = [];
    const globalScope = hasGlobalVacationScope(actor);
    const requestedEmployeeId = optionalUuid(query.employeeId, 'employeeId') ?? null;

    if (globalScope) {
      if (requestedEmployeeId) {
        await assertCanViewEmployee(this.pool, actor, requestedEmployeeId);
        params.push(requestedEmployeeId);
        filters.push(`rr.employee_id = $${params.length}`);
      }
    } else {
      const ownEmployeeId = requireOwnEmployee(actor);
      if (requestedEmployeeId && requestedEmployeeId !== ownEmployeeId) {
        throw forbidden('Solo puede consultar sus propias reprogramaciones');
      }
      params.push(ownEmployeeId);
      filters.push(`rr.employee_id = $${params.length}`);
    }

    const year =
      query.year === undefined || query.year === null || query.year === ''
        ? undefined
        : requireYear(query.year);
    if (year !== undefined) {
      params.push(year);
      filters.push(`rr.calendar_year = $${params.length}`);
    }
    const status =
      query.status === undefined || query.status === null || query.status === ''
        ? undefined
        : requiredEnum(query.status, 'status', VACATION_REPROGRAMMING_STATUSES);
    if (status !== undefined) {
      params.push(status);
      filters.push(`rr.status = $${params.length}`);
    }

    const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
    const result = await this.pool.query<ReprogrammingRow>(
      `${REPROGRAMMING_SELECT}
       ${where}
       ORDER BY rr.created_at DESC, rr.id DESC`,
      params,
    );
    return result.rows.map(mapReprogramming);
  }

  async getById(actor: VacationActor, idInput: unknown): Promise<VacationReprogrammingRequest> {
    const id = requiredUuid(idInput, 'id');
    const row = await fetchReprogrammingRow(this.pool, id);
    if (!row) {
      throw notFound('Solicitud de reprogramación no encontrada', 'REPROGRAMMING_NOT_FOUND');
    }
    assertCanViewReprogramming(actor, row);
    return mapReprogramming(row);
  }

  async create(actor: VacationActor, body: unknown): Promise<VacationReprogrammingRequest> {
    const input = requireObject(body);
    const employeeId = requireOwnEmployee(actor);
    const year = requireYear(input.year);
    const currentStartDate = requiredDate(input.currentStartDate, 'currentStartDate');
    const currentEndDate = requiredDate(input.currentEndDate, 'currentEndDate');
    const newStartDate = requiredDate(input.newStartDate, 'newStartDate');
    const newEndDate = requiredDate(input.newEndDate, 'newEndDate');
    const reason = requiredString(input.reason, 'reason', { min: 3, max: 500 });
    const relatedRequestId = optionalUuid(input.relatedRequestId, 'relatedRequestId') ?? null;

    assertDatesInYear(year, [
      ['currentStartDate', currentStartDate],
      ['currentEndDate', currentEndDate],
      ['newStartDate', newStartDate],
      ['newEndDate', newEndDate],
    ]);
    assertDateOrder(currentStartDate, currentEndDate, 'current');
    assertDateOrder(newStartDate, newEndDate, 'new');

    try {
      const id = await withTransaction(this.pool, async (client) => {
        if (relatedRequestId) {
          const related = await queryOne<{
            id: string;
            employee_id: string;
            vacation_type: VacationRequestType;
          }>(
            client,
            `SELECT id, employee_id, vacation_type
             FROM vacation_requests
             WHERE id = $1`,
            [relatedRequestId],
          );
          if (!related) {
            throw notFound(
              'La boleta relacionada no existe',
              'RELATED_REQUEST_NOT_FOUND',
            );
          }
          if (related.employee_id !== employeeId) {
            throw forbidden(
              'La boleta relacionada debe pertenecer al mismo funcionario',
            );
          }
          if (related.vacation_type !== 'VACACION_A_CUENTA') {
            throw new AppError(
              422,
              'RELATED_REQUEST_NOT_VACATION_A_CUENTA',
              'Solo se puede vincular una boleta de vacación a cuenta',
            );
          }
          const obligation = await queryOne<{ status: ReprogrammingObligationStatus }>(
            client,
            `SELECT status
             FROM vacation_reprogramming_obligations
             WHERE request_id = $1
             FOR UPDATE`,
            [relatedRequestId],
          );
          if (!obligation || obligation.status !== 'PENDIENTE') {
            throw new AppError(
              422,
              'RELATED_OBLIGATION_NOT_PENDING',
              'La boleta de vacación a cuenta no tiene una obligación de reprogramación pendiente',
            );
          }
          const duplicatePending = await queryOne<{ id: string }>(
            client,
            `SELECT id
             FROM vacation_reprogramming_requests
             WHERE related_request_id = $1
               AND status = 'PENDIENTE'
             LIMIT 1`,
            [relatedRequestId],
          );
          if (duplicatePending) {
            throw conflict(
              'Ya existe una reprogramación pendiente vinculada a esa boleta de vacación a cuenta',
              'REPROGRAMMING_PENDING_FOR_REQUEST',
            );
          }
        }

        const inserted = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_reprogramming_requests (
             employee_id, calendar_year, current_start_date, current_end_date,
             new_start_date, new_end_date, reason, related_request_id, status, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDIENTE', $9)
           RETURNING id`,
          [
            employeeId,
            year,
            currentStartDate,
            currentEndDate,
            newStartDate,
            newEndDate,
            reason,
            relatedRequestId,
            actor.userId,
          ],
        );
        const newId = inserted?.id;
        if (!newId) {
          throw new Error('No se pudo crear la solicitud de reprogramación');
        }
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_reprogramming.create',
          entityType: 'vacation_reprogramming_request',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: {
            employeeId,
            year,
            currentStartDate,
            currentEndDate,
            newStartDate,
            newEndDate,
            relatedRequestId,
          },
        });
        return newId;
      });
      return this.getById(actor, id);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw error;
    }
  }

  async approve(
    actor: VacationActor,
    idInput: unknown,
    body: unknown,
  ): Promise<VacationReprogrammingRequest> {
    if (!hasGlobalVacationScope(actor)) {
      throw forbidden('Solo RR. HH. autorizado puede aprobar reprogramaciones');
    }
    const id = requiredUuid(idInput, 'id');
    const input = body === undefined || body === null ? {} : requireObject(body);
    const reviewReason = optionalString(input.reason, 'reason', { max: 500 }) ?? null;
    try {
      await withTransaction(this.pool, async (client) => {
        await lockReprogrammingRow(client, id);
        const row = await fetchReprogrammingRow(client, id);
        if (!row) {
          throw notFound('Solicitud de reprogramación no encontrada', 'REPROGRAMMING_NOT_FOUND');
        }
        if (row.status === 'APROBADA') {
          return;
        }
        if (row.status !== 'PENDIENTE') {
          throw conflict(
            `No se puede aprobar una reprogramación en estado ${row.status}`,
            'INVALID_STATE_TRANSITION',
          );
        }

        if (row.related_request_id) {
          const obligation = await queryOne<{ status: ReprogrammingObligationStatus }>(
            client,
            `SELECT status
             FROM vacation_reprogramming_obligations
             WHERE request_id = $1
             FOR UPDATE`,
            [row.related_request_id],
          );
          if (!obligation || obligation.status !== 'PENDIENTE') {
            throw conflict(
              'La obligación de reprogramación vinculada ya no está pendiente',
              'RELATED_OBLIGATION_NOT_PENDING',
            );
          }
        }

        await queryOne(client, 'SELECT id FROM employees WHERE id = $1 FOR UPDATE', [
          row.employee_id,
        ]);
        const maxRow = await queryOne<{ max_version: number }>(
          client,
          `SELECT COALESCE(MAX(version_number), 0)::int AS max_version
           FROM vacation_programming_versions
           WHERE employee_id = $1 AND calendar_year = $2`,
          [row.employee_id, row.calendar_year],
        );
        const currentMax = maxRow?.max_version ?? 0;
        let nextVersionNumber = currentMax + 1;

        if (currentMax === 0) {
          await client.query(
            `INSERT INTO vacation_programming_versions (
               employee_id, calendar_year, version_number, start_date, end_date,
               source, reprogramming_request_id, created_by
             )
             VALUES ($1, $2, $3, $4, $5, 'PROGRAMACION_ANTERIOR', NULL, $6)`,
            [
              row.employee_id,
              row.calendar_year,
              nextVersionNumber,
              row.current_start_date,
              row.current_end_date,
              actor.userId,
            ],
          );
          nextVersionNumber += 1;
        }

        const newVersion = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_programming_versions (
             employee_id, calendar_year, version_number, start_date, end_date,
             source, reprogramming_request_id, created_by
           )
           VALUES ($1, $2, $3, $4, $5, 'REPROGRAMACION', $6, $7)
           RETURNING id`,
          [
            row.employee_id,
            row.calendar_year,
            nextVersionNumber,
            row.new_start_date,
            row.new_end_date,
            row.id,
            actor.userId,
          ],
        );
        const versionId = newVersion?.id;
        if (!versionId) {
          throw new Error('No se pudo crear la nueva versión de programación');
        }

        if (row.related_request_id) {
          const resolved = await client.query(
            `UPDATE vacation_reprogramming_obligations
             SET status = 'CUMPLIDA', resolved_at = now(), resolved_by = $2
             WHERE request_id = $1 AND status = 'PENDIENTE'`,
            [row.related_request_id, actor.userId],
          );
          if (resolved.rowCount !== 1) {
            throw conflict(
              'La obligación de reprogramación vinculada ya no está pendiente',
              'RELATED_OBLIGATION_NOT_PENDING',
            );
          }
        }

        await client.query(
          `UPDATE vacation_reprogramming_requests
           SET status = 'APROBADA',
               reviewed_at = now(),
               reviewed_by = $2,
               review_reason = $3,
               applied_version_id = $4,
               applied_version_number = $5
           WHERE id = $1`,
          [id, actor.userId, reviewReason, versionId, nextVersionNumber],
        );
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_reprogramming.approve',
          entityType: 'vacation_reprogramming_request',
          entityId: id,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            previousVersionNumber: currentMax === 0 ? 1 : currentMax,
            newVersionNumber: nextVersionNumber,
            appliedVersionId: versionId,
            relatedRequestId: row.related_request_id,
            reviewReason,
          },
        });
      });
      return this.getById(actor, id);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw error;
    }
  }

  async reject(
    actor: VacationActor,
    idInput: unknown,
    body: unknown,
  ): Promise<VacationReprogrammingRequest> {
    if (!hasGlobalVacationScope(actor)) {
      throw forbidden('Solo RR. HH. autorizado puede rechazar reprogramaciones');
    }
    const id = requiredUuid(idInput, 'id');
    const input = body === undefined || body === null ? {} : requireObject(body);
    const reason = requiredString(input.reason, 'reason', { max: 500 });
    await withTransaction(this.pool, async (client) => {
      await lockReprogrammingRow(client, id);
      const row = await fetchReprogrammingRow(client, id);
      if (!row) {
        throw notFound('Solicitud de reprogramación no encontrada', 'REPROGRAMMING_NOT_FOUND');
      }
      if (row.status === 'RECHAZADA') {
        return;
      }
      if (row.status !== 'PENDIENTE') {
        throw conflict(
          `No se puede rechazar una reprogramación en estado ${row.status}`,
          'INVALID_STATE_TRANSITION',
        );
      }
      await client.query(
        `UPDATE vacation_reprogramming_requests
         SET status = 'RECHAZADA',
             reviewed_at = now(),
             reviewed_by = $2,
             review_reason = $3
         WHERE id = $1`,
        [id, actor.userId, reason],
      );
      await recordAudit(client, {
        actorUserId: actor.userId,
        action: 'vacation_reprogramming.reject',
        entityType: 'vacation_reprogramming_request',
        entityId: id,
        outcome: 'SUCCESS',
        detail: {
          employeeId: row.employee_id,
          year: row.calendar_year,
          reason,
          appliedVersionId: null,
        },
      });
    });
    return this.getById(actor, id);
  }

  async getProgrammingOverview(
    actor: VacationActor,
    query: { employeeId?: unknown; year?: unknown } = {},
  ): Promise<VacationProgrammingOverview> {
    const requestedEmployeeId = optionalUuid(query.employeeId, 'employeeId') ?? null;
    const globalScope = hasGlobalVacationScope(actor);
    const employeeId = requestedEmployeeId ?? requireOwnEmployee(actor);
    if (!globalScope && employeeId !== actor.employeeId) {
      throw forbidden('Solo puede consultar su propia programación de vacaciones');
    }
    const year =
      query.year === undefined || query.year === null || query.year === ''
        ? Number(todayIsoLocal(this.now()).slice(0, 4))
        : requireYear(query.year);

    const employee = await queryOne<{ institutional_id: string; employee_name: string }>(
      this.pool,
      `SELECT institutional_id, first_name || ' ' || last_name AS employee_name
       FROM employees WHERE id = $1`,
      [employeeId],
    );
    if (!employee) {
      throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
    }
    const result = await this.pool.query<ProgrammingVersionRow>(
      `${VERSION_SELECT}
       WHERE v.employee_id = $1 AND v.calendar_year = $2
       ORDER BY v.version_number DESC, v.created_at DESC`,
      [employeeId, year],
    );
    const versions = result.rows.map(mapVersion);
    return {
      employeeId,
      institutionalId: employee.institutional_id,
      employeeName: employee.employee_name,
      year,
      current: versions[0] ?? null,
      versions,
    };
  }
}
