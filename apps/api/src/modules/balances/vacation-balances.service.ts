import { randomUUID } from 'node:crypto';
import {
  VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
  type ReprogrammingObligationStatus,
  type VacationBalanceAdjustment,
  type VacationBalanceAdjustmentResult,
  type VacationBalanceSummary,
  type VacationLedgerMovement,
  type VacationLedgerMovementType,
  type VacationReprogrammingObligation,
  type VacationYearClosure,
  type VacationYearClosureRow,
} from '@rrhh/contracts';
import type { Pool, PoolClient } from 'pg';
import type { Db } from '../../database/pool.js';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import { parseDecimal, formatScaled, trimDecimalText } from '../../shared/decimal.js';
import { todayIsoLocal } from '../../shared/dates.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import {
  isRecord,
  optionalString,
  optionalUuid,
  requireObject,
  requiredDate,
  requiredString,
  requiredUuid,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import {
  assertCanViewEmployee,
  hasGlobalVacationScope,
  requireOwnEmployee,
  type VacationActor,
} from './vacation-access.js';
import {
  A_CUENTA_ANNUAL_LIMIT_SCALED,
  BALANCE_AMOUNT_SCALE,
  MAX_BALANCE_AMOUNT_SCALED,
  aCuentaAvailableScaled,
  computeVacationBalance,
  type BalanceComputation,
  type BalanceMovementLike,
} from './vacation-balance-calculator.js';

export const ACCRUAL_ENGINE_PARAMETER_KEY = 'accrual_engine_enabled';
const OBLIGATION_STATUSES: readonly ReprogrammingObligationStatus[] = [
  'PENDIENTE',
  'CUMPLIDA',
  'ANULADA',
];

export interface EmployeeLookupRow {
  id: string;
  institutional_id: string;
  employee_name: string;
}

interface LedgerBalanceRow {
  movement_type: VacationLedgerMovementType;
  amount_days: string;
  effective_date: string;
}

interface MovementRow {
  id: string;
  employee_id: string;
  calendar_year: number;
  movement_type: VacationLedgerMovementType;
  amount_days: string;
  description: string;
  effective_date: string;
  occurred_at: Date;
  created_by: string | null;
  actor_name: string | null;
  actor_kind: 'USUARIO' | 'SISTEMA';
  reference_type: string | null;
  reference_id: string | null;
  idempotency_key: string;
  metadata: Record<string, unknown> | null;
}

interface AdjustmentRow {
  id: string;
  employee_id: string;
  calendar_year: number;
  days: string;
  reason: string;
  reference: string;
  effective_date: string;
  idempotency_key: string;
  created_by: string;
  created_at: Date;
}

interface ClosureRow {
  id: string;
  from_year: number;
  to_year: number;
  closed_by: string;
  closed_by_name: string | null;
  closed_at: Date;
  employee_count: number;
  total_carried_days: string;
  details: unknown;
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

const EMPLOYEE_SELECT = `
  SELECT
    id,
    institutional_id,
    first_name || ' ' || last_name AS employee_name
  FROM employees
`;

const MOVEMENT_SELECT = `
  SELECT
    l.id,
    l.employee_id,
    l.calendar_year,
    l.movement_type,
    l.amount_days::text AS amount_days,
    l.description,
    to_char(l.effective_date, 'YYYY-MM-DD') AS effective_date,
    l.occurred_at,
    l.created_by,
    u.first_name || ' ' || u.last_name AS actor_name,
    l.actor_kind,
    l.reference_type,
    l.reference_id,
    l.idempotency_key,
    l.metadata
  FROM vacation_ledger l
  LEFT JOIN users u ON u.id = l.created_by
`;

const ADJUSTMENT_SELECT = `
  SELECT
    id,
    employee_id,
    calendar_year,
    days::text AS days,
    reason,
    reference,
    to_char(effective_date, 'YYYY-MM-DD') AS effective_date,
    idempotency_key,
    created_by,
    created_at
  FROM vacation_balance_adjustments
`;

const CLOSURE_SELECT = `
  SELECT
    c.id,
    c.from_year,
    c.to_year,
    c.closed_by,
    u.first_name || ' ' || u.last_name AS closed_by_name,
    c.closed_at,
    c.employee_count,
    c.total_carried_days::text AS total_carried_days,
    c.details
  FROM vacation_year_closures c
  LEFT JOIN users u ON u.id = c.closed_by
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

export function requireYear(value: unknown, field = 'year'): number {
  const parsed =
    typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : typeof value === 'number'
        ? value
        : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2200) {
    throw badRequest(`El campo ${field} debe ser un año entero entre 2000 y 2200`);
  }
  return parsed;
}

export function parseSignedDays(value: unknown, field: string): bigint {
  const scaled = parseDecimal(value, field, BALANCE_AMOUNT_SCALE, { allowNegative: true });
  if (scaled === 0n) {
    throw badRequest(`El campo ${field} debe ser distinto de cero`);
  }
  const absolute = scaled < 0n ? -scaled : scaled;
  if (absolute > MAX_BALANCE_AMOUNT_SCALED) {
    throw badRequest(`El campo ${field} excede el máximo permitido`);
  }
  return scaled;
}

export function parsePositiveDays(value: unknown, field: string): bigint {
  const scaled = parseDecimal(value, field, BALANCE_AMOUNT_SCALE, {
    min: '0.000001',
    max: '9999999999.999999',
  });
  return scaled;
}

export function currentLocalYear(): number {
  return Number(todayIsoLocal().slice(0, 4));
}

export function resolveYearOrDefault(value: unknown): number {
  if (value === undefined || value === null || value === '') {
    return currentLocalYear();
  }
  return requireYear(value);
}

export function assertEffectiveDateInYear(effectiveDate: string, year: number): void {
  if (effectiveDate < `${year}-01-01` || effectiveDate > `${year}-12-31`) {
    throw badRequest(
      `El campo effectiveDate debe estar dentro de la gestión ${year}`,
      'EFFECTIVE_DATE_OUTSIDE_YEAR',
    );
  }
}

function mapMovement(row: MovementRow): VacationLedgerMovement {
  return {
    id: Number(row.id),
    employeeId: row.employee_id,
    year: row.calendar_year,
    movementType: row.movement_type,
    amountDays: trimDecimalText(row.amount_days),
    reason: row.description,
    effectiveDate: row.effective_date,
    occurredAt: row.occurred_at.toISOString(),
    actorUserId: row.created_by,
    actorName: row.actor_name,
    actorKind: row.actor_kind,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    idempotencyKey: row.idempotency_key,
    metadata: row.metadata,
  };
}

function mapAdjustment(row: AdjustmentRow): VacationBalanceAdjustment {
  return {
    id: row.id,
    employeeId: row.employee_id,
    year: row.calendar_year,
    days: trimDecimalText(row.days),
    reason: row.reason,
    reference: row.reference,
    effectiveDate: row.effective_date,
    idempotencyKey: row.idempotency_key,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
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
    resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
    resolvedBy: row.resolved_by,
  };
}

function parseClosureRows(details: unknown): VacationYearClosureRow[] {
  if (!Array.isArray(details)) {
    return [];
  }
  const rows: VacationYearClosureRow[] = [];
  for (const item of details) {
    if (!isRecord(item)) continue;
    const employeeId = item.employeeId;
    const institutionalId = item.institutionalId;
    const employeeName = item.employeeName;
    const availableDays = item.availableDays;
    const carriedDays = item.carriedDays;
    if (
      typeof employeeId !== 'string' ||
      typeof institutionalId !== 'string' ||
      typeof employeeName !== 'string' ||
      typeof availableDays !== 'string' ||
      typeof carriedDays !== 'string'
    ) {
      continue;
    }
    const outMovementId =
      typeof item.outMovementId === 'number' || typeof item.outMovementId === 'string'
        ? Number(item.outMovementId)
        : null;
    const inMovementId =
      typeof item.inMovementId === 'number' || typeof item.inMovementId === 'string'
        ? Number(item.inMovementId)
        : null;
    rows.push({
      employeeId,
      institutionalId,
      employeeName,
      availableDays,
      carriedDays,
      outMovementId: Number.isFinite(outMovementId) ? outMovementId : null,
      inMovementId: Number.isFinite(inMovementId) ? inMovementId : null,
    });
  }
  return rows;
}

function mapClosure(row: ClosureRow, reused: boolean): VacationYearClosure {
  return {
    id: row.id,
    fromYear: row.from_year,
    toYear: row.to_year,
    closedBy: row.closed_by,
    closedByName: row.closed_by_name,
    closedAt: row.closed_at.toISOString(),
    employeeCount: row.employee_count,
    totalCarriedDays: trimDecimalText(row.total_carried_days),
    rows: parseClosureRows(row.details),
    reused,
  };
}

export async function getEmployeeLookup(db: Db, employeeId: string): Promise<EmployeeLookupRow> {
  const row = await queryOne<EmployeeLookupRow>(db, `${EMPLOYEE_SELECT} WHERE id = $1`, [
    employeeId,
  ]);
  if (!row) {
    throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
  }
  return row;
}

export async function lockVacationBalance(
  client: PoolClient,
  employeeId: string,
  year: number,
): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `vacation_balance:${employeeId}:${year}`,
  ]);
}

export async function getAccrualEngineEnabled(db: Db): Promise<boolean> {
  const row = await queryOne<{ value: unknown }>(
    db,
    'SELECT value FROM system_parameters WHERE key = $1',
    [ACCRUAL_ENGINE_PARAMETER_KEY],
  );
  return row?.value === true;
}

export async function listMovementsForRequest(
  db: Db,
  requestId: string,
): Promise<VacationLedgerMovement[]> {
  const result = await db.query<MovementRow>(
    `${MOVEMENT_SELECT}
     WHERE l.reference_type = 'VACATION_REQUEST' AND l.reference_id = $1
     ORDER BY l.occurred_at ASC, l.id ASC`,
    [requestId],
  );
  return result.rows.map(mapMovement);
}

/** Reconstruye el saldo desde los movimientos del libro para funcionario/gestión. */
export async function computeEmployeeBalance(
  db: Db,
  employeeId: string,
  year: number,
  asOfDate: string,
): Promise<BalanceComputation> {
  const result = await db.query<LedgerBalanceRow>(
    `SELECT
       movement_type,
       amount_days::text AS amount_days,
       to_char(effective_date, 'YYYY-MM-DD') AS effective_date
     FROM vacation_ledger
     WHERE employee_id = $1 AND calendar_year = $2
     ORDER BY id ASC`,
    [employeeId, year],
  );
  const movements: BalanceMovementLike[] = result.rows.map((row) => ({
    movementType: row.movement_type,
    amountScaled: parseDecimal(row.amount_days, 'amount_days', BALANCE_AMOUNT_SCALE, {
      allowNegative: true,
    }),
    effectiveDate: row.effective_date,
  }));
  return computeVacationBalance(movements, asOfDate);
}

export async function getACuentaUsedDays(
  db: Db,
  employeeId: string,
  year: number,
): Promise<bigint> {
  const row = await queryOne<{ used: string }>(
    db,
    `SELECT COALESCE(SUM(days), 0)::text AS used
     FROM vacation_requests
     WHERE employee_id = $1
       AND calendar_year = $2
       AND vacation_type = 'VACACION_A_CUENTA'
       AND status IN ('ELABORADO', 'APROBADO', 'CONSOLIDADO')`,
    [employeeId, year],
  );
  return parseDecimal(row?.used ?? '0', 'used', BALANCE_AMOUNT_SCALE);
}

export async function assertYearOpen(db: Db, year: number): Promise<void> {
  const closed = await queryOne<{ id: string }>(
    db,
    'SELECT id FROM vacation_year_closures WHERE from_year = $1',
    [year],
  );
  if (closed) {
    throw conflict(
      `La gestión ${year} está cerrada; no se permiten nuevos movimientos ni solicitudes en ella.`,
      'YEAR_CLOSED',
    );
  }
}

export class VacationBalancesService {
  constructor(private readonly pool: Pool) {}

  async buildSummary(
    db: Db,
    employeeId: string,
    year: number,
    asOfDate: string,
  ): Promise<VacationBalanceSummary> {
    const employee = await getEmployeeLookup(db, employeeId);
    const computation = await computeEmployeeBalance(db, employeeId, year, asOfDate);
    if (
      computation.recognizedScaled < 0n ||
      computation.reservedScaled < 0n ||
      computation.consumedScaled < 0n ||
      computation.availableScaled < 0n
    ) {
      throw new Error(
        `Inconsistencia en el libro de movimientos del funcionario ${employeeId} gestión ${year}`,
      );
    }
    const countRow = await queryOne<{ count: number }>(
      db,
      `SELECT COUNT(*)::int AS count
       FROM vacation_ledger
       WHERE employee_id = $1 AND calendar_year = $2`,
      [employeeId, year],
    );
    const obligationsRow = await queryOne<{ count: number }>(
      db,
      `SELECT COUNT(*)::int AS count
       FROM vacation_reprogramming_obligations
       WHERE employee_id = $1 AND calendar_year = $2 AND status = 'PENDIENTE'`,
      [employeeId, year],
    );
    const aCuentaUsed = await getACuentaUsedDays(db, employeeId, year);
    const accrualEngineEnabled = await getAccrualEngineEnabled(db);

    const warnings: string[] = [];
    if (accrualEngineEnabled) {
      warnings.push(
        'El parámetro del motor de devengamiento está activo, pero la fórmula, tope anual y redondeo siguen pendientes de confirmación (#2); no se generan devengamientos automáticos.',
      );
    } else {
      warnings.push(
        'El motor automático de devengamiento está desactivado (pendiente #2); los días DEVENGAMIENTO solo se consideran si fueron registrados y su fecha efectiva ya llegó.',
      );
    }
    if (computation.futureAccrualScaled > 0n) {
      warnings.push(
        `Se excluyeron ${formatScaled(computation.futureAccrualScaled, BALANCE_AMOUNT_SCALE)} día(s) de devengamiento con fecha efectiva posterior al ${asOfDate}.`,
      );
    }
    if (computation.reservedScaled > 0n) {
      warnings.push(
        'Parte del saldo está reservado por solicitudes en trámite; si todo el saldo está reservado por una vacación programada, la vacación a cuenta se rechaza por saldo insuficiente (pendiente #3).',
      );
    }
    if (aCuentaUsed >= A_CUENTA_ANNUAL_LIMIT_SCALED && computation.availableScaled > 0n) {
      warnings.push(
        `Ya se utilizaron los ${VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS} días anuales permitidos de vacación a cuenta en la gestión ${year}.`,
      );
    }

    return {
      employeeId: employee.id,
      institutionalId: employee.institutional_id,
      employeeName: employee.employee_name,
      year,
      asOfDate,
      recognizedDays: formatScaled(computation.recognizedScaled, BALANCE_AMOUNT_SCALE),
      reservedDays: formatScaled(computation.reservedScaled, BALANCE_AMOUNT_SCALE),
      consumedDays: formatScaled(computation.consumedScaled, BALANCE_AMOUNT_SCALE),
      availableDays: formatScaled(computation.availableScaled, BALANCE_AMOUNT_SCALE),
      futureAccrualDays: formatScaled(computation.futureAccrualScaled, BALANCE_AMOUNT_SCALE),
      accrualEngineEnabled,
      aCuentaUsedDays: formatScaled(aCuentaUsed, BALANCE_AMOUNT_SCALE),
      aCuentaLimitDays: VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
      aCuentaAvailableDays: formatScaled(
        aCuentaAvailableScaled(aCuentaUsed),
        BALANCE_AMOUNT_SCALE,
      ),
      pendingReprogrammingObligations: obligationsRow?.count ?? 0,
      ledgerMovementCount: countRow?.count ?? 0,
      warnings,
    };
  }

  async getSummary(
    employeeIdInput: unknown,
    yearInput: unknown,
    asOfDateInput?: unknown,
  ): Promise<VacationBalanceSummary> {
    const employeeId = requiredUuid(employeeIdInput, 'employeeId');
    const year = resolveYearOrDefault(yearInput);
    const asOfDate =
      asOfDateInput === undefined || asOfDateInput === null || asOfDateInput === ''
        ? todayIsoLocal()
        : requiredDate(asOfDateInput, 'asOfDate');
    return this.buildSummary(this.pool, employeeId, year, asOfDate);
  }

  async listMovements(
    employeeIdInput: unknown,
    yearInput: unknown,
  ): Promise<VacationLedgerMovement[]> {
    const employeeId = requiredUuid(employeeIdInput, 'employeeId');
    const year = resolveYearOrDefault(yearInput);
    await getEmployeeLookup(this.pool, employeeId);
    const result = await this.pool.query<MovementRow>(
      `${MOVEMENT_SELECT}
       WHERE l.employee_id = $1 AND l.calendar_year = $2
       ORDER BY l.occurred_at ASC, l.id ASC`,
      [employeeId, year],
    );
    return result.rows.map(mapMovement);
  }

  async registerAdjustment(
    actorUserId: string,
    body: unknown,
  ): Promise<VacationBalanceAdjustmentResult> {
    const input = requireObject(body);
    const employeeId = requiredUuid(input.employeeId, 'employeeId');
    const year = requireYear(input.year);
    const daysScaled = parseSignedDays(input.days, 'days');
    const reason = requiredString(input.reason, 'reason', { min: 3, max: 500 });
    const reference = requiredString(input.reference, 'reference', { min: 3, max: 300 });
    const effectiveDate =
      input.effectiveDate === undefined ||
      input.effectiveDate === null ||
      input.effectiveDate === ''
        ? todayIsoLocal()
        : requiredDate(input.effectiveDate, 'effectiveDate');
    assertEffectiveDateInYear(effectiveDate, year);
    const providedKey = optionalString(input.idempotencyKey, 'idempotencyKey', { max: 150 });
    const idempotencyKey = `adjustment:${providedKey ?? `auto:${randomUUID()}`}`;

    try {
      return await withTransaction(this.pool, async (client) => {
        await getEmployeeLookup(client, employeeId);
        await lockVacationBalance(client, employeeId, year);

        const existing = await queryOne<AdjustmentRow>(
          client,
          `${ADJUSTMENT_SELECT} WHERE idempotency_key = $1`,
          [idempotencyKey],
        );
        if (existing) {
          const samePayload =
            existing.employee_id === employeeId &&
            existing.calendar_year === year &&
            parseDecimal(existing.days, 'days', BALANCE_AMOUNT_SCALE, { allowNegative: true }) ===
              daysScaled &&
            existing.reason === reason &&
            existing.reference === reference &&
            existing.effective_date === effectiveDate;
          if (!samePayload) {
            throw conflict(
              'La clave de idempotencia ya fue utilizada con datos distintos',
              'IDEMPOTENCY_KEY_REUSED',
            );
          }
          const movementRow = await queryOne<MovementRow>(
            client,
            `${MOVEMENT_SELECT} WHERE l.idempotency_key = $1`,
            [idempotencyKey],
          );
          if (!movementRow) {
            throw new Error('No se encontró el movimiento del ajuste idempotente');
          }
          const balanceAfter = await this.buildSummary(client, employeeId, year, todayIsoLocal());
          return {
            adjustment: mapAdjustment(existing),
            movement: mapMovement(movementRow),
            balanceAfter,
            idempotent: true,
          } satisfies VacationBalanceAdjustmentResult;
        }

        await assertYearOpen(client, year);
        const current = await computeEmployeeBalance(client, employeeId, year, todayIsoLocal());
        const availableAfter = current.availableScaled + daysScaled;
        if (availableAfter < 0n) {
          throw new AppError(
            422,
            'ADJUSTMENT_WOULD_NEGATIVE_BALANCE',
            `El ajuste dejaría el saldo disponible en negativo: disponible actual ${formatScaled(current.availableScaled, BALANCE_AMOUNT_SCALE)}, ajuste ${formatScaled(daysScaled, BALANCE_AMOUNT_SCALE)}.`,
          );
        }

        const inserted = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_balance_adjustments (
             employee_id, calendar_year, days, reason, reference, effective_date,
             idempotency_key, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [
            employeeId,
            year,
            formatScaled(daysScaled, BALANCE_AMOUNT_SCALE, false),
            reason,
            reference,
            effectiveDate,
            idempotencyKey,
            actorUserId,
          ],
        );
        const adjustmentId = inserted?.id;
        if (!adjustmentId) {
          throw new Error('No se pudo crear el ajuste de saldo');
        }
        const movementInsert = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'AJUSTE', 'BALANCE_ADJUSTMENT', $3, $4, $5, $6, $7, $8::jsonb, $9)
           RETURNING id`,
          [
            employeeId,
            year,
            adjustmentId,
            formatScaled(daysScaled, BALANCE_AMOUNT_SCALE, false),
            reason,
            effectiveDate,
            actorUserId,
            JSON.stringify({ adjustmentId, reference }),
            idempotencyKey,
          ],
        );
        const movementId = movementInsert?.id;
        if (!movementId) {
          throw new Error('No se pudo registrar el movimiento de ajuste');
        }
        const adjustmentRow = await queryOne<AdjustmentRow>(
          client,
          `${ADJUSTMENT_SELECT} WHERE id = $1`,
          [adjustmentId],
        );
        const movementRow = await queryOne<MovementRow>(
          client,
          `${MOVEMENT_SELECT} WHERE l.id = $1`,
          [movementId],
        );
        if (!adjustmentRow || !movementRow) {
          throw new Error('No se pudo recuperar el ajuste creado');
        }

        await recordAudit(client, {
          actorUserId,
          action: 'vacation_balance.adjustment.create',
          entityType: 'vacation_balance_adjustment',
          entityId: adjustmentId,
          outcome: 'SUCCESS',
          detail: {
            employeeId,
            year,
            days: formatScaled(daysScaled, BALANCE_AMOUNT_SCALE),
            effectiveDate,
          },
        });

        const balanceAfter = await this.buildSummary(client, employeeId, year, todayIsoLocal());
        return {
          adjustment: mapAdjustment(adjustmentRow),
          movement: mapMovement(movementRow),
          balanceAfter,
          idempotent: false,
        } satisfies VacationBalanceAdjustmentResult;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'La clave de idempotencia ya fue utilizada en otro ajuste',
          'IDEMPOTENCY_KEY_REUSED',
        );
      }
      throw error;
    }
  }

  async closeYear(actorUserId: string, body: unknown): Promise<VacationYearClosure> {
    const input = requireObject(body);
    const fromYear = requireYear(input.fromYear, 'fromYear');
    const toYear = requireYear(input.toYear, 'toYear');
    if (fromYear < 2000 || fromYear > 2199 || toYear !== fromYear + 1) {
      throw badRequest(
        'El cierre debe indicar fromYear entre 2000 y 2199 y toYear = fromYear + 1',
        'INVALID_CLOSURE_YEARS',
      );
    }

    return withTransaction(this.pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'vacation_year_closure',
      ]);

      const existing = await queryOne<ClosureRow>(
        client,
        `${CLOSURE_SELECT} WHERE c.from_year = $1 AND c.to_year = $2`,
        [fromYear, toYear],
      );
      if (existing) {
        return mapClosure(existing, true);
      }

      const targetClosed = await queryOne<{ id: string }>(
        client,
        'SELECT id FROM vacation_year_closures WHERE from_year = $1',
        [toYear],
      );
      if (targetClosed) {
        throw conflict(
          `La gestión destino ${toYear} ya está cerrada; no se puede arrastrar saldo hacia ella.`,
          'TARGET_YEAR_CLOSED',
        );
      }

      const insertedClosure = await queryOne<{ id: string }>(
        client,
        `INSERT INTO vacation_year_closures (
           from_year, to_year, closed_by, employee_count, total_carried_days, details
         )
         VALUES ($1, $2, $3, 0, 0, '[]'::jsonb)
         RETURNING id`,
        [fromYear, toYear, actorUserId],
      );
      const closureId = insertedClosure?.id;
      if (!closureId) {
        throw new Error('No se pudo crear el cierre de gestión');
      }

      const employeesResult = await client.query<{ employee_id: string }>(
        `SELECT DISTINCT employee_id
         FROM vacation_ledger
         WHERE calendar_year = $1
         ORDER BY employee_id ASC`,
        [fromYear],
      );

      const closureRows: VacationYearClosureRow[] = [];
      let totalCarriedScaled = 0n;
      const asOfDate = todayIsoLocal();

      for (const employeeRef of employeesResult.rows) {
        const employeeId = employeeRef.employee_id;
        await lockVacationBalance(client, employeeId, fromYear);
        const employee = await getEmployeeLookup(client, employeeId);
        const computation = await computeEmployeeBalance(client, employeeId, fromYear, asOfDate);
        if (computation.reservedScaled > 0n) {
          throw conflict(
            `No se puede cerrar la gestión ${fromYear}: el funcionario ${employee.institutional_id} tiene reservas activas.`,
            'ACTIVE_RESERVATIONS_EXIST',
          );
        }
        if (computation.availableScaled < 0n) {
          throw new Error(
            `Inconsistencia de saldo negativo para el funcionario ${employeeId} en la gestión ${fromYear}`,
          );
        }

        const initialInTarget = await queryOne<{ exists: boolean }>(
          client,
          `SELECT EXISTS (
             SELECT 1 FROM vacation_ledger
             WHERE employee_id = $1
               AND calendar_year = $2
               AND movement_type IN ('SALDO_INICIAL', 'ARRASTRE_INICIAL')
           ) AS exists`,
          [employeeId, toYear],
        );
        if (initialInTarget?.exists === true) {
          throw conflict(
            `No se puede cerrar la gestión ${fromYear} hacia ${toYear}: el funcionario ${employee.institutional_id} ya tiene saldo inicial importado en la gestión ${toYear}.`,
            'TARGET_YEAR_HAS_INITIAL_BALANCE',
          );
        }

        const availableScaled = computation.availableScaled;
        if (availableScaled <= 0n) {
          continue;
        }

        // Bloquea también la gestión destino para que una reserva concurrente no ignore el arrastre.
        await lockVacationBalance(client, employeeId, toYear);
        const outInsert = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'ARRASTRE', 'YEAR_CLOSURE', $3, $4, $5, $6, $7, $8::jsonb, $9)
           RETURNING id`,
          [
            employeeId,
            fromYear,
            closureId,
            formatScaled(-availableScaled, BALANCE_AMOUNT_SCALE, false),
            `Arrastre de saldo a la gestión ${toYear} (salida)`,
            `${fromYear}-12-31`,
            actorUserId,
            JSON.stringify({ closureId, fromYear, toYear, direction: 'OUT' }),
            `year_closure:${fromYear}:${toYear}:${employeeId}:out`,
          ],
        );
        const inInsert = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_ledger (
             employee_id, calendar_year, movement_type, reference_type, reference_id,
             amount_days, description, effective_date, created_by, metadata, idempotency_key
           )
           VALUES ($1, $2, 'ARRASTRE', 'YEAR_CLOSURE', $3, $4, $5, $6, $7, $8::jsonb, $9)
           RETURNING id`,
          [
            employeeId,
            toYear,
            closureId,
            formatScaled(availableScaled, BALANCE_AMOUNT_SCALE, false),
            `Arrastre de saldo desde la gestión ${fromYear} (entrada)`,
            `${toYear}-01-01`,
            actorUserId,
            JSON.stringify({ closureId, fromYear, toYear, direction: 'IN' }),
            `year_closure:${fromYear}:${toYear}:${employeeId}:in`,
          ],
        );
        if (!outInsert?.id || !inInsert?.id) {
          throw new Error('No se pudieron registrar los movimientos de arrastre');
        }
        totalCarriedScaled += availableScaled;
        closureRows.push({
          employeeId,
          institutionalId: employee.institutional_id,
          employeeName: employee.employee_name,
          availableDays: formatScaled(availableScaled, BALANCE_AMOUNT_SCALE),
          carriedDays: formatScaled(availableScaled, BALANCE_AMOUNT_SCALE),
          outMovementId: Number(outInsert.id),
          inMovementId: Number(inInsert.id),
        });
      }

      await client.query(
        `UPDATE vacation_year_closures
         SET employee_count = $1,
             total_carried_days = $2,
             details = $3::jsonb
         WHERE id = $4`,
        [
          closureRows.length,
          formatScaled(totalCarriedScaled, BALANCE_AMOUNT_SCALE, false),
          JSON.stringify(closureRows),
          closureId,
        ],
      );

      await recordAudit(client, {
        actorUserId,
        action: 'vacation_year.close',
        entityType: 'vacation_year_closure',
        entityId: closureId,
        outcome: 'SUCCESS',
        detail: {
          fromYear,
          toYear,
          employeeCount: closureRows.length,
          totalCarriedDays: formatScaled(totalCarriedScaled, BALANCE_AMOUNT_SCALE),
        },
      });

      const closureRow = await queryOne<ClosureRow>(client, `${CLOSURE_SELECT} WHERE c.id = $1`, [
        closureId,
      ]);
      if (!closureRow) {
        throw new Error('No se pudo recuperar el cierre de gestión creado');
      }
      return mapClosure(closureRow, false);
    });
  }

  async listYearClosures(fromYearInput?: unknown): Promise<VacationYearClosure[]> {
    const fromYear =
      fromYearInput === undefined || fromYearInput === null || fromYearInput === ''
        ? null
        : requireYear(fromYearInput, 'fromYear');
    const result = await this.pool.query<ClosureRow>(
      `${CLOSURE_SELECT}
       ${fromYear !== null ? 'WHERE c.from_year = $1' : ''}
       ORDER BY c.from_year DESC, c.to_year DESC`,
      fromYear !== null ? [fromYear] : [],
    );
    return result.rows.map((row) => mapClosure(row, false));
  }

  async listObligations(
    actor: VacationActor,
    query: { employeeId?: unknown; year?: unknown; status?: unknown } = {},
  ): Promise<VacationReprogrammingObligation[]> {
    const filters: string[] = [];
    const params: unknown[] = [];
    const requestedEmployeeId = optionalUuid(query.employeeId, 'employeeId') ?? null;
    let employeeFilter: string | null = requestedEmployeeId;
    if (requestedEmployeeId) {
      await assertCanViewEmployee(this.pool, actor, requestedEmployeeId);
    } else if (!hasGlobalVacationScope(actor)) {
      employeeFilter = requireOwnEmployee(actor);
    }
    if (employeeFilter) {
      params.push(employeeFilter);
      filters.push(`o.employee_id = $${params.length}`);
    }
    if (query.year !== undefined && query.year !== null && query.year !== '') {
      params.push(requireYear(query.year));
      filters.push(`o.calendar_year = $${params.length}`);
    }
    if (query.status !== undefined && query.status !== null && query.status !== '') {
      if (
        typeof query.status !== 'string' ||
        !(OBLIGATION_STATUSES as readonly string[]).includes(query.status)
      ) {
        throw badRequest(
          `El campo status debe ser uno de: ${OBLIGATION_STATUSES.join(', ')}`,
        );
      }
      params.push(query.status);
      filters.push(`o.status = $${params.length}`);
    }
    const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
    const result = await this.pool.query<ObligationRow>(
      `${OBLIGATION_SELECT}
       ${where}
       ORDER BY o.created_at DESC, o.id DESC`,
      params,
    );
    return result.rows.map(mapObligation);
  }
}
