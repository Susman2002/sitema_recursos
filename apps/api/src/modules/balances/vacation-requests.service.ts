import {
  VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
  VACATION_REQUEST_STATUSES,
  VACATION_REQUEST_TYPES,
  type ReprogrammingObligationStatus,
  type VacationReprogrammingObligation,
  type VacationRequest,
  type VacationRequestStatus,
  type VacationRequestType,
  type VacationReservation,
} from '@rrhh/contracts';
import type { Pool, PoolClient } from 'pg';
import type { Db } from '../../database/pool.js';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import { formatScaled, trimDecimalText } from '../../shared/decimal.js';
import { todayIsoLocal } from '../../shared/dates.js';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors.js';
import {
  optionalString,
  optionalUuid,
  requiredEnum,
  requiredString,
  requiredUuid,
  requireObject,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import {
  assertCanViewEmployee,
  hasGlobalVacationScope,
  isActiveSupervisorOf,
  requireOwnEmployee,
  type VacationActor,
} from './vacation-access.js';
import {
  A_CUENTA_ANNUAL_LIMIT_SCALED,
  BALANCE_AMOUNT_SCALE,
} from './vacation-balance-calculator.js';
import {
  assertYearOpen,
  computeEmployeeBalance,
  getACuentaUsedDays,
  lockVacationBalance,
  parsePositiveDays,
  requireYear,
} from './vacation-balances.service.js';

interface RequestRow {
  id: string;
  employee_id: string;
  institutional_id: string;
  employee_name: string;
  vacation_type: VacationRequestType;
  calendar_year: number;
  days: string;
  justification: string;
  status: VacationRequestStatus;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  submitted_at: Date | null;
  supervisor_decision_at: Date | null;
  supervisor_decision_by: string | null;
  supervisor_decision_by_name: string | null;
  supervisor_decision_reason: string | null;
  rrhh_decision_at: Date | null;
  rrhh_decision_by: string | null;
  rrhh_decision_by_name: string | null;
  rrhh_decision_reason: string | null;
}

interface ReservationRow {
  id: string;
  request_id: string;
  employee_id: string;
  calendar_year: number;
  reserved_days: string;
  status: VacationReservation['status'];
  created_at: Date;
  created_by: string;
  released_at: Date | null;
  released_by: string | null;
  release_reason: string | null;
  consumed_at: Date | null;
  consumed_by: string | null;
}

interface ObligationRow {
  id: string;
  request_id: string;
  reservation_id: string;
  employee_id: string;
  institutional_id: string;
  employee_name: string;
  calendar_year: number;
  days: string;
  origin: 'VACACION_A_CUENTA';
  status: ReprogrammingObligationStatus;
  created_at: Date;
  created_by: string;
  resolved_at: Date | null;
  resolved_by: string | null;
}

export interface VacationRequestListQuery {
  employeeId?: unknown;
  year?: unknown;
  status?: unknown;
  vacationType?: unknown;
}

const REQUEST_SELECT = `
  SELECT
    r.id,
    r.employee_id,
    e.institutional_id,
    e.first_name || ' ' || e.last_name AS employee_name,
    r.vacation_type,
    r.calendar_year,
    r.days::text AS days,
    r.justification,
    r.status,
    r.created_by,
    r.created_at,
    r.updated_at,
    r.submitted_at,
    r.supervisor_decision_at,
    r.supervisor_decision_by,
    su.first_name || ' ' || su.last_name AS supervisor_decision_by_name,
    r.supervisor_decision_reason,
    r.rrhh_decision_at,
    r.rrhh_decision_by,
    ru.first_name || ' ' || ru.last_name AS rrhh_decision_by_name,
    r.rrhh_decision_reason
  FROM vacation_requests r
  JOIN employees e ON e.id = r.employee_id
  LEFT JOIN users su ON su.id = r.supervisor_decision_by
  LEFT JOIN users ru ON ru.id = r.rrhh_decision_by
`;

const RESERVATION_SELECT = `
  SELECT
    id,
    request_id,
    employee_id,
    calendar_year,
    reserved_days::text AS reserved_days,
    status,
    created_at,
    created_by,
    released_at,
    released_by,
    release_reason,
    consumed_at,
    consumed_by
  FROM vacation_reservations
`;

const OBLIGATION_SELECT = `
  SELECT
    o.id,
    o.request_id,
    o.reservation_id,
    o.employee_id,
    e.institutional_id,
    e.first_name || ' ' || e.last_name AS employee_name,
    o.calendar_year,
    o.days::text AS days,
    o.origin,
    o.status,
    o.created_at,
    o.created_by,
    o.resolved_at,
    o.resolved_by
  FROM vacation_reprogramming_obligations o
  JOIN employees e ON e.id = o.employee_id
`;

function formatDays(scaled: bigint): string {
  return formatScaled(scaled, BALANCE_AMOUNT_SCALE);
}

function isoOrNull(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function mapReservation(row: ReservationRow): VacationReservation {
  return {
    id: row.id,
    requestId: row.request_id,
    employeeId: row.employee_id,
    year: row.calendar_year,
    reservedDays: trimDecimalText(row.reserved_days),
    status: row.status,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by,
    releasedAt: isoOrNull(row.released_at),
    releasedBy: row.released_by,
    releaseReason: row.release_reason,
    consumedAt: isoOrNull(row.consumed_at),
    consumedBy: row.consumed_by,
  };
}

function mapObligation(row: ObligationRow): VacationReprogrammingObligation {
  return {
    id: row.id,
    requestId: row.request_id,
    reservationId: row.reservation_id,
    employeeId: row.employee_id,
    institutionalId: row.institutional_id,
    employeeName: row.employee_name,
    year: row.calendar_year,
    days: trimDecimalText(row.days),
    origin: row.origin,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by,
    resolvedAt: isoOrNull(row.resolved_at),
    resolvedBy: row.resolved_by,
  };
}

function mapRequest(
  row: RequestRow,
  reservation: VacationReservation | null,
  obligation: VacationReprogrammingObligation | null,
): VacationRequest {
  return {
    id: row.id,
    employeeId: row.employee_id,
    institutionalId: row.institutional_id,
    employeeName: row.employee_name,
    vacationType: row.vacation_type,
    year: row.calendar_year,
    days: trimDecimalText(row.days),
    justification: row.justification,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by,
    updatedAt: row.updated_at.toISOString(),
    submittedAt: isoOrNull(row.submitted_at),
    supervisorDecisionAt: isoOrNull(row.supervisor_decision_at),
    supervisorDecisionBy: row.supervisor_decision_by,
    supervisorDecisionByName: row.supervisor_decision_by_name,
    supervisorDecisionReason: row.supervisor_decision_reason,
    rrhhDecisionAt: isoOrNull(row.rrhh_decision_at),
    rrhhDecisionBy: row.rrhh_decision_by,
    rrhhDecisionByName: row.rrhh_decision_by_name,
    rrhhDecisionReason: row.rrhh_decision_reason,
    reservation,
    reprogrammingObligation: obligation,
  };
}

async function fetchRequestRow(db: Db, requestId: string): Promise<RequestRow | null> {
  return queryOne<RequestRow>(db, `${REQUEST_SELECT} WHERE r.id = $1`, [requestId]);
}

async function lockRequestRow(client: PoolClient, requestId: string): Promise<void> {
  const locked = await queryOne<{ id: string }>(
    client,
    'SELECT id FROM vacation_requests WHERE id = $1 FOR UPDATE',
    [requestId],
  );
  if (!locked) {
    throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
  }
}

async function fetchRequestWithDetails(db: Db, requestId: string): Promise<VacationRequest> {
  const row = await fetchRequestRow(db, requestId);
  if (!row) {
    throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
  }
  const reservationResult = await db.query<ReservationRow>(
    `${RESERVATION_SELECT} WHERE request_id = $1`,
    [requestId],
  );
  const obligationResult = await db.query<ObligationRow>(
    `${OBLIGATION_SELECT} WHERE o.request_id = $1`,
    [requestId],
  );
  const reservationRow = reservationResult.rows[0];
  const obligationRow = obligationResult.rows[0];
  return mapRequest(
    row,
    reservationRow ? mapReservation(reservationRow) : null,
    obligationRow ? mapObligation(obligationRow) : null,
  );
}

async function mapRowsWithDetails(db: Db, rows: RequestRow[]): Promise<VacationRequest[]> {
  if (rows.length === 0) {
    return [];
  }
  const ids = rows.map((row) => row.id);
  const reservationResult = await db.query<ReservationRow>(
    `${RESERVATION_SELECT} WHERE request_id = ANY($1::uuid[])`,
    [ids],
  );
  const obligationsResult = await db.query<ObligationRow>(
    `${OBLIGATION_SELECT} WHERE o.request_id = ANY($1::uuid[])`,
    [ids],
  );
  const reservationMap = new Map<string, VacationReservation>();
  for (const row of reservationResult.rows) {
    reservationMap.set(row.request_id, mapReservation(row));
  }
  const obligationMap = new Map<string, VacationReprogrammingObligation>();
  for (const row of obligationsResult.rows) {
    obligationMap.set(row.request_id, mapObligation(row));
  }
  return rows.map((row) =>
    mapRequest(
      row,
      reservationMap.get(row.id) ?? null,
      obligationMap.get(row.id) ?? null,
    ),
  );
}

function parseOptionalRequestType(value: unknown): VacationRequestType | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return requiredEnum(value, 'vacationType', VACATION_REQUEST_TYPES);
}

function parseOptionalStatus(value: unknown): VacationRequestStatus | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return requiredEnum(value, 'status', VACATION_REQUEST_STATUSES);
}

function assertOwnRequest(actor: VacationActor, row: RequestRow): void {
  const ownEmployeeId = requireOwnEmployee(actor);
  if (row.employee_id !== ownEmployeeId) {
    throw forbidden('Solo puede operar sus propias solicitudes de vacaciones');
  }
}

async function assertSupervisorDecisionAllowed(
  client: PoolClient,
  actor: VacationActor,
  row: RequestRow,
): Promise<void> {
  if (!actor.employeeId) {
    throw new AppError(
      403,
      'EMPLOYEE_NOT_LINKED',
      'El usuario no tiene un funcionario vinculado para aprobar o rechazar solicitudes',
    );
  }
  if (actor.employeeId === row.employee_id) {
    throw new AppError(
      403,
      'SELF_APPROVAL_NOT_ALLOWED',
      'Nadie puede aprobar ni rechazar su propia solicitud',
    );
  }
  const activeSupervisor = await isActiveSupervisorOf(client, actor.employeeId, row.employee_id);
  if (!activeSupervisor) {
    throw new AppError(
      403,
      'NOT_ACTIVE_SUPERVISOR',
      'El funcionario solicitante no es subordinado vigente del aprobador',
    );
  }
}

async function fetchActiveReservationForUpdate(
  client: PoolClient,
  requestId: string,
): Promise<ReservationRow> {
  const reservation = await queryOne<ReservationRow>(
    client,
    `${RESERVATION_SELECT} WHERE request_id = $1 FOR UPDATE`,
    [requestId],
  );
  if (!reservation) {
    throw new Error(`La solicitud ${requestId} no tiene reserva asociada`);
  }
  if (reservation.status !== 'ACTIVA') {
    throw conflict(
      `La reserva de la solicitud está en estado ${reservation.status} y no puede modificarse`,
      'RESERVATION_NOT_ACTIVE',
    );
  }
  return reservation;
}

function uniqueConstraintName(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const candidate = error as { constraint?: unknown };
  return typeof candidate.constraint === 'string' ? candidate.constraint : null;
}

function translateRequestWriteError(error: unknown): unknown {
  if (!isUniqueViolation(error)) {
    return error;
  }
  const constraint = uniqueConstraintName(error);
  if (constraint === 'vacation_requests_active_type_unique') {
    return conflict(
      'Ya existe una solicitud activa del mismo tipo para el funcionario',
      'ACTIVE_REQUEST_OF_TYPE_EXISTS',
    );
  }
  if (
    constraint === 'vacation_reservations_request_unique' ||
    constraint === 'vacation_ledger_idempotency_key_unique' ||
    constraint === 'vacation_ledger_movement_pkey' ||
    constraint === 'vacation_ledger_request_movement_unique' ||
    constraint === 'vacation_reprogramming_obligations_request_unique'
  ) {
    return conflict(
      'La solicitud ya fue procesada; no se duplican reservas, liberaciones ni consumos',
      'DUPLICATE_VACATION_REQUEST_OPERATION',
    );
  }
  return conflict('Conflicto de unicidad al registrar la solicitud de vacaciones');
}

export class VacationRequestsService {
  constructor(private readonly pool: Pool) {}

  async list(
    actor: VacationActor,
    query: VacationRequestListQuery = {},
  ): Promise<VacationRequest[]> {
    const filters: string[] = [];
    const params: unknown[] = [];
    const requestedEmployeeId = optionalUuid(query.employeeId, 'employeeId') ?? null;

    if (requestedEmployeeId) {
      await assertCanViewEmployee(this.pool, actor, requestedEmployeeId);
      params.push(requestedEmployeeId);
      filters.push(`r.employee_id = $${params.length}`);
      if (!hasGlobalVacationScope(actor) && requestedEmployeeId !== actor.employeeId) {
        filters.push("r.status <> 'BORRADOR'");
      }
    } else if (!hasGlobalVacationScope(actor)) {
      if (!actor.employeeId) {
        return [];
      }
      params.push(actor.employeeId);
      const ownParam = params.length;
      if (actor.permissions.includes('vacation-requests.approve')) {
        filters.push(
          `(r.employee_id = $${ownParam} OR (
             r.status <> 'BORRADOR' AND EXISTS (
               SELECT 1 FROM employee_supervisors es
               WHERE es.employee_id = r.employee_id
                 AND es.supervisor_id = $${ownParam}
                 AND es.valid_from <= CURRENT_DATE
                 AND (es.valid_to IS NULL OR es.valid_to >= CURRENT_DATE)
             )
           ))`,
        );
      } else {
        filters.push(`r.employee_id = $${ownParam}`);
      }
    }

    const year = parseOptionalYear(query.year);
    if (year !== undefined) {
      params.push(year);
      filters.push(`r.calendar_year = $${params.length}`);
    }
    const status = parseOptionalStatus(query.status);
    if (status !== undefined) {
      params.push(status);
      filters.push(`r.status = $${params.length}`);
    }
    const vacationType = parseOptionalRequestType(query.vacationType);
    if (vacationType !== undefined) {
      params.push(vacationType);
      filters.push(`r.vacation_type = $${params.length}`);
    }

    const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
    const result = await this.pool.query<RequestRow>(
      `${REQUEST_SELECT}
       ${where}
       ORDER BY r.created_at DESC, r.id DESC`,
      params,
    );
    return mapRowsWithDetails(this.pool, result.rows);
  }

  async getById(actor: VacationActor, idInput: unknown): Promise<VacationRequest> {
    const requestId = requiredUuid(idInput, 'id');
    const row = await fetchRequestRow(this.pool, requestId);
    if (!row) {
      throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
    }
    if (!hasGlobalVacationScope(actor)) {
      const isOwn = actor.employeeId !== null && actor.employeeId === row.employee_id;
      let isVisibleSubordinate = false;
      if (
        !isOwn &&
        actor.employeeId &&
        actor.permissions.includes('vacation-requests.approve') &&
        row.status !== 'BORRADOR'
      ) {
        isVisibleSubordinate = await isActiveSupervisorOf(
          this.pool,
          actor.employeeId,
          row.employee_id,
        );
      }
      if (!isOwn && !isVisibleSubordinate) {
        throw forbidden('No tiene acceso a esta solicitud de vacaciones');
      }
    }
    return fetchRequestWithDetails(this.pool, requestId);
  }

  async create(actor: VacationActor, body: unknown): Promise<VacationRequest> {
    const input = requireObject(body);
    const ownEmployeeId = requireOwnEmployee(actor);
    if (input.employeeId !== undefined && input.employeeId !== null && input.employeeId !== '') {
      const requestedEmployeeId = requiredUuid(input.employeeId, 'employeeId');
      if (requestedEmployeeId !== ownEmployeeId) {
        throw forbidden('Solo puede crear solicitudes para su propio funcionario');
      }
    }
    const vacationType = requiredEnum(input.vacationType, 'vacationType', VACATION_REQUEST_TYPES);
    const year = requireYear(input.year);
    const daysScaled = parsePositiveDays(input.days, 'days');
    const justification = requiredString(input.justification, 'justification', {
      min: 3,
      max: 1000,
    });

    try {
      return await withTransaction(this.pool, async (client) => {
        await assertYearOpen(client, year);
        const inserted = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_requests (
             employee_id, vacation_type, calendar_year, days, justification, status, created_by
           )
           VALUES ($1, $2, $3, $4, $5, 'BORRADOR', $6)
           RETURNING id`,
          [
            ownEmployeeId,
            vacationType,
            year,
            formatDays(daysScaled),
            justification,
            actor.userId,
          ],
        );
        const requestId = inserted?.id;
        if (!requestId) {
          throw new Error('No se pudo crear la solicitud de vacaciones');
        }
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.create',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: {
            employeeId: ownEmployeeId,
            year,
            vacationType,
            days: formatDays(daysScaled),
          },
        });
        return fetchRequestWithDetails(client, requestId);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async updateDraft(
    actor: VacationActor,
    idInput: unknown,
    body: unknown,
  ): Promise<VacationRequest> {
    const requestId = requiredUuid(idInput, 'id');
    const input = requireObject(body);
    try {
      return await withTransaction(this.pool, async (client) => {
        await lockRequestRow(client, requestId);
        const row = await fetchRequestRow(client, requestId);
        if (!row) {
          throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
        }
        assertOwnRequest(actor, row);
        if (row.status !== 'BORRADOR') {
          throw conflict(
            'Solo se puede editar una solicitud en estado BORRADOR',
            'REQUEST_NOT_DRAFT',
          );
        }
        const vacationType =
          input.vacationType === undefined
            ? row.vacation_type
            : requiredEnum(input.vacationType, 'vacationType', VACATION_REQUEST_TYPES);
        const year = input.year === undefined ? row.calendar_year : requireYear(input.year);
        const daysScaled =
          input.days === undefined
            ? parsePositiveDays(row.days, 'days')
            : parsePositiveDays(input.days, 'days');
        const justification =
          input.justification === undefined
            ? row.justification
            : requiredString(input.justification, 'justification', { min: 3, max: 1000 });
        await assertYearOpen(client, year);

        const changedFields: string[] = [];
        if (vacationType !== row.vacation_type) changedFields.push('vacationType');
        if (year !== row.calendar_year) changedFields.push('year');
        if (daysScaled !== parsePositiveDays(row.days, 'days')) changedFields.push('days');
        if (justification !== row.justification) changedFields.push('justification');

        await client.query(
          `UPDATE vacation_requests
           SET vacation_type = $2,
               calendar_year = $3,
               days = $4,
               justification = $5,
               updated_at = now()
           WHERE id = $1`,
          [requestId, vacationType, year, formatDays(daysScaled), justification],
        );
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.update',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: { employeeId: row.employee_id, year, changedFields },
        });
        return fetchRequestWithDetails(client, requestId);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async deleteDraft(actor: VacationActor, idInput: unknown): Promise<void> {
    const requestId = requiredUuid(idInput, 'id');
    try {
      await withTransaction(this.pool, async (client) => {
        await lockRequestRow(client, requestId);
        const row = await fetchRequestRow(client, requestId);
        if (!row) {
          throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
        }
        assertOwnRequest(actor, row);
        if (row.status !== 'BORRADOR') {
          throw conflict(
            'Solo se puede eliminar una solicitud en estado BORRADOR',
            'REQUEST_NOT_DRAFT',
          );
        }
        await client.query('DELETE FROM vacation_requests WHERE id = $1', [requestId]);
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.delete',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            vacationType: row.vacation_type,
            days: trimDecimalText(row.days),
          },
        });
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async submit(actor: VacationActor, idInput: unknown): Promise<VacationRequest> {
    const requestId = requiredUuid(idInput, 'id');
    try {
      return await withTransaction(this.pool, async (client) => {
        await lockRequestRow(client, requestId);
        const row = await fetchRequestRow(client, requestId);
        if (!row) {
          throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
        }
        assertOwnRequest(actor, row);

        if (row.status === 'ELABORADO') {
          const current = await fetchRequestWithDetails(client, requestId);
          if (!current.reservation) {
            throw new Error(`La solicitud ${requestId} está ELABORADO sin reserva asociada`);
          }
          return current;
        }
        if (row.status !== 'BORRADOR') {
          throw conflict(
            `No se puede enviar una solicitud en estado ${row.status}`,
            'INVALID_STATE_TRANSITION',
          );
        }

        await lockVacationBalance(client, row.employee_id, row.calendar_year);
        await assertYearOpen(client, row.calendar_year);
        const daysScaled = parsePositiveDays(row.days, 'days');
        const today = todayIsoLocal();

        const duplicate = await queryOne<{ id: string }>(
          client,
          `SELECT id
           FROM vacation_requests
           WHERE employee_id = $1
             AND vacation_type = $2
             AND status IN ('ELABORADO', 'APROBADO')
             AND id <> $3
           LIMIT 1`,
          [row.employee_id, row.vacation_type, row.id],
        );
        if (duplicate) {
          throw conflict(
            'Ya existe una solicitud activa del mismo tipo para el funcionario',
            'ACTIVE_REQUEST_OF_TYPE_EXISTS',
          );
        }

        if (row.vacation_type === 'VACACION_A_CUENTA') {
          const usedScaled = await getACuentaUsedDays(client, row.employee_id, row.calendar_year);
          if (usedScaled + daysScaled > A_CUENTA_ANNUAL_LIMIT_SCALED) {
            throw new AppError(
              422,
              'A_CUENTA_ANNUAL_LIMIT_EXCEEDED',
              `La vacación a cuenta no puede superar ${VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS} días por gestión anual; usados ${formatDays(usedScaled)} y solicitados ${formatDays(daysScaled)}.`,
            );
          }
        }

        const computation = await computeEmployeeBalance(
          client,
          row.employee_id,
          row.calendar_year,
          today,
        );
        if (computation.availableScaled < daysScaled) {
          throw new AppError(
            422,
            'INSUFFICIENT_VACATION_BALANCE',
            `Saldo disponible insuficiente: total reconocido ${formatDays(computation.recognizedScaled)}, reservado ${formatDays(computation.reservedScaled)}, consumido ${formatDays(computation.consumedScaled)}, disponible ${formatDays(computation.availableScaled)}; solicitado ${formatDays(daysScaled)}.`,
          );
        }

        const insertedReservation = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_reservations (
             request_id, employee_id, calendar_year, reserved_days, status, created_by
           )
           VALUES ($1, $2, $3, $4, 'ACTIVA', $5)
           RETURNING id`,
          [
            row.id,
            row.employee_id,
            row.calendar_year,
            formatDays(daysScaled),
            actor.userId,
          ],
        );
        const reservationId = insertedReservation?.id;
        if (!reservationId) {
          throw new Error('No se pudo crear la reserva de saldo');
        }

        await client.query(
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'RESERVA', 'VACATION_REQUEST', $3, $4, $5, $6, $7, $8::jsonb, $9)`,
          [
            row.employee_id,
            row.calendar_year,
            row.id,
            formatDays(-daysScaled),
            `Reserva de saldo por solicitud de ${row.vacation_type}`,
            today,
            actor.userId,
            JSON.stringify({
              requestId: row.id,
              reservationId,
              vacationType: row.vacation_type,
              days: formatDays(daysScaled),
            }),
            `vacation_request:${row.id}:RESERVA`,
          ],
        );
        await client.query(
          `UPDATE vacation_requests
           SET status = 'ELABORADO', submitted_at = now(), updated_at = now()
           WHERE id = $1`,
          [row.id],
        );
        if (row.vacation_type === 'VACACION_A_CUENTA') {
          await client.query(
            `INSERT INTO vacation_reprogramming_obligations (
               request_id, reservation_id, employee_id, calendar_year, days,
               origin, status, created_by
             )
             VALUES ($1, $2, $3, $4, $5, 'VACACION_A_CUENTA', 'PENDIENTE', $6)`,
            [
              row.id,
              reservationId,
              row.employee_id,
              row.calendar_year,
              formatDays(daysScaled),
              actor.userId,
            ],
          );
        }

        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.submit',
          entityType: 'vacation_request',
          entityId: row.id,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            vacationType: row.vacation_type,
            days: formatDays(daysScaled),
            reservationId,
          },
        });
        return fetchRequestWithDetails(client, row.id);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async approve(
    actor: VacationActor,
    idInput: unknown,
    body: unknown,
  ): Promise<VacationRequest> {
    const requestId = requiredUuid(idInput, 'id');
    const input = body === undefined || body === null ? {} : requireObject(body);
    const reason = optionalString(input.reason, 'reason', { max: 500 }) ?? null;
    try {
      return await withTransaction(this.pool, async (client) => {
        await lockRequestRow(client, requestId);
        const row = await fetchRequestRow(client, requestId);
        if (!row) {
          throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
        }
        await assertSupervisorDecisionAllowed(client, actor, row);
        if (row.status === 'APROBADO') {
          return fetchRequestWithDetails(client, requestId);
        }
        if (row.status !== 'ELABORADO') {
          throw conflict(
            `No se puede aprobar una solicitud en estado ${row.status}`,
            'INVALID_STATE_TRANSITION',
          );
        }
        await client.query(
          `UPDATE vacation_requests
           SET status = 'APROBADO',
               supervisor_decision_at = now(),
               supervisor_decision_by = $2,
               supervisor_decision_reason = $3,
               updated_at = now()
           WHERE id = $1`,
          [requestId, actor.userId, reason],
        );
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.approve',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            vacationType: row.vacation_type,
            days: trimDecimalText(row.days),
          },
        });
        return fetchRequestWithDetails(client, requestId);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async rejectBySupervisor(
    actor: VacationActor,
    idInput: unknown,
    body: unknown,
  ): Promise<VacationRequest> {
    const requestId = requiredUuid(idInput, 'id');
    const input = body === undefined || body === null ? {} : requireObject(body);
    const reason = optionalString(input.reason, 'reason', { max: 500 }) ?? null;
    try {
      return await withTransaction(this.pool, async (client) => {
        await lockRequestRow(client, requestId);
        const row = await fetchRequestRow(client, requestId);
        if (!row) {
          throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
        }
        await assertSupervisorDecisionAllowed(client, actor, row);
        if (row.status === 'RECHAZADO') {
          return fetchRequestWithDetails(client, requestId);
        }
        if (row.status !== 'ELABORADO') {
          throw conflict(
            `No se puede rechazar una solicitud en estado ${row.status}`,
            'INVALID_STATE_TRANSITION',
          );
        }

        await lockVacationBalance(client, row.employee_id, row.calendar_year);
        const reservation = await fetchActiveReservationForUpdate(client, row.id);
        const reservedScaled = parsePositiveDays(reservation.reserved_days, 'reserved_days');
        const updated = await client.query(
          `UPDATE vacation_reservations
           SET status = 'LIBERADA',
               released_at = now(),
               released_by = $2,
               release_reason = $3
           WHERE id = $1 AND status = 'ACTIVA'`,
          [
            reservation.id,
            actor.userId,
            reason ? `Rechazo del jefe inmediato: ${reason}` : 'Rechazo del jefe inmediato',
          ],
        );
        if (updated.rowCount !== 1) {
          throw conflict('La reserva ya no está activa', 'RESERVATION_NOT_ACTIVE');
        }
        await client.query(
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'LIBERACION_RESERVA', 'VACATION_REQUEST', $3, $4, $5, $6, $7, $8::jsonb, $9)`,
          [
            row.employee_id,
            row.calendar_year,
            row.id,
            formatDays(reservedScaled),
            'Liberación de reserva por rechazo del jefe inmediato',
            todayIsoLocal(),
            actor.userId,
            JSON.stringify({
              requestId: row.id,
              reservationId: reservation.id,
              purpose: 'RECHAZO_JEFE',
            }),
            `vacation_request:${row.id}:LIBERACION_RESERVA`,
          ],
        );
        await client.query(
          `UPDATE vacation_requests
           SET status = 'RECHAZADO',
               supervisor_decision_at = now(),
               supervisor_decision_by = $2,
               supervisor_decision_reason = $3,
               updated_at = now()
           WHERE id = $1`,
          [requestId, actor.userId, reason],
        );
        await client.query(
          `UPDATE vacation_reprogramming_obligations
           SET status = 'ANULADA', resolved_at = now(), resolved_by = $2
           WHERE request_id = $1 AND status = 'PENDIENTE'`,
          [row.id, actor.userId],
        );
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.reject',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            vacationType: row.vacation_type,
            days: trimDecimalText(row.days),
            reservationId: reservation.id,
          },
        });
        return fetchRequestWithDetails(client, requestId);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async consolidate(actor: VacationActor, idInput: unknown): Promise<VacationRequest> {
    const requestId = requiredUuid(idInput, 'id');
    try {
      return await withTransaction(this.pool, async (client) => {
        await lockRequestRow(client, requestId);
        const row = await fetchRequestRow(client, requestId);
        if (!row) {
          throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
        }
        if (row.status === 'CONSOLIDADO') {
          return fetchRequestWithDetails(client, requestId);
        }
        if (row.status !== 'APROBADO') {
          throw conflict(
            `No se puede consolidar una solicitud en estado ${row.status}`,
            'INVALID_STATE_TRANSITION',
          );
        }

        await lockVacationBalance(client, row.employee_id, row.calendar_year);
        const reservation = await fetchActiveReservationForUpdate(client, row.id);
        const reservedScaled = parsePositiveDays(reservation.reserved_days, 'reserved_days');
        const consumed = await client.query(
          `UPDATE vacation_reservations
           SET status = 'CONSUMIDA', consumed_at = now(), consumed_by = $2
           WHERE id = $1 AND status = 'ACTIVA'`,
          [reservation.id, actor.userId],
        );
        if (consumed.rowCount !== 1) {
          throw conflict('La reserva ya no está activa', 'RESERVATION_NOT_ACTIVE');
        }
        const today = todayIsoLocal();
        await client.query(
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'LIBERACION_RESERVA', 'VACATION_REQUEST', $3, $4, $5, $6, $7, $8::jsonb, $9)`,
          [
            row.employee_id,
            row.calendar_year,
            row.id,
            formatDays(reservedScaled),
            'Liberación de reserva para consolidación',
            today,
            actor.userId,
            JSON.stringify({
              requestId: row.id,
              reservationId: reservation.id,
              purpose: 'CONSOLIDACION',
            }),
            `vacation_request:${row.id}:LIBERACION_RESERVA`,
          ],
        );
        await client.query(
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'CONSOLIDACION', 'VACATION_REQUEST', $3, $4, $5, $6, $7, $8::jsonb, $9)`,
          [
            row.employee_id,
            row.calendar_year,
            row.id,
            formatDays(-reservedScaled),
            'Consolidación definitiva de vacaciones',
            today,
            actor.userId,
            JSON.stringify({
              requestId: row.id,
              reservationId: reservation.id,
              reservationStatus: 'CONSUMIDA',
              days: formatDays(reservedScaled),
            }),
            `vacation_request:${row.id}:CONSOLIDACION`,
          ],
        );
        await client.query(
          `UPDATE vacation_requests
           SET status = 'CONSOLIDADO',
               rrhh_decision_at = now(),
               rrhh_decision_by = $2,
               rrhh_decision_reason = NULL,
               updated_at = now()
           WHERE id = $1`,
          [requestId, actor.userId],
        );
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.consolidate',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            vacationType: row.vacation_type,
            days: formatDays(reservedScaled),
            reservationId: reservation.id,
          },
        });
        return fetchRequestWithDetails(client, requestId);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async rejectByRrhh(
    actor: VacationActor,
    idInput: unknown,
    body: unknown,
  ): Promise<VacationRequest> {
    const requestId = requiredUuid(idInput, 'id');
    const input = body === undefined || body === null ? {} : requireObject(body);
    const reason = requiredString(input.reason, 'reason', { max: 500 });
    try {
      return await withTransaction(this.pool, async (client) => {
        await lockRequestRow(client, requestId);
        const row = await fetchRequestRow(client, requestId);
        if (!row) {
          throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
        }
        if (row.status === 'RECHAZADO_RRHH') {
          return fetchRequestWithDetails(client, requestId);
        }
        if (row.status !== 'APROBADO') {
          throw conflict(
            `No se puede rechazar desde RR. HH. una solicitud en estado ${row.status}`,
            'INVALID_STATE_TRANSITION',
          );
        }

        await lockVacationBalance(client, row.employee_id, row.calendar_year);
        const reservation = await fetchActiveReservationForUpdate(client, row.id);
        const reservedScaled = parsePositiveDays(reservation.reserved_days, 'reserved_days');
        const updated = await client.query(
          `UPDATE vacation_reservations
           SET status = 'LIBERADA',
               released_at = now(),
               released_by = $2,
               release_reason = $3
           WHERE id = $1 AND status = 'ACTIVA'`,
          [reservation.id, actor.userId, `Rechazo RR. HH.: ${reason}`],
        );
        if (updated.rowCount !== 1) {
          throw conflict('La reserva ya no está activa', 'RESERVATION_NOT_ACTIVE');
        }
        await client.query(
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'LIBERACION_RESERVA', 'VACATION_REQUEST', $3, $4, $5, $6, $7, $8::jsonb, $9)`,
          [
            row.employee_id,
            row.calendar_year,
            row.id,
            formatDays(reservedScaled),
            'Liberación de reserva por rechazo de RR. HH.',
            todayIsoLocal(),
            actor.userId,
            JSON.stringify({
              requestId: row.id,
              reservationId: reservation.id,
              purpose: 'RECHAZO_RRHH',
            }),
            `vacation_request:${row.id}:LIBERACION_RESERVA`,
          ],
        );
        await client.query(
          `UPDATE vacation_requests
           SET status = 'RECHAZADO_RRHH',
               rrhh_decision_at = now(),
               rrhh_decision_by = $2,
               rrhh_decision_reason = $3,
               updated_at = now()
           WHERE id = $1`,
          [requestId, actor.userId, reason],
        );
        await client.query(
          `UPDATE vacation_reprogramming_obligations
           SET status = 'ANULADA', resolved_at = now(), resolved_by = $2
           WHERE request_id = $1 AND status = 'PENDIENTE'`,
          [row.id, actor.userId],
        );
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.reject_rrhh',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            vacationType: row.vacation_type,
            days: trimDecimalText(row.days),
            reservationId: reservation.id,
          },
        });
        return fetchRequestWithDetails(client, requestId);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }
}

function parseOptionalYear(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return requireYear(value);
}
