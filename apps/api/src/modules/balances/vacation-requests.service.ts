import { randomBytes } from 'node:crypto';
import {
  PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS,
  TWO_HOURS_DAY_MOMENTS,
  TWO_HOURS_MONTHLY_LIMIT_MINUTES,
  VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
  VACATION_DAY_PORTIONS,
  VACATION_REQUEST_STATUSES,
  VACATION_REQUEST_TYPES,
  type AutoRejectRunResult,
  type CalendarRangeCheck,
  type CalendarRangeHoliday,
  type ContractRelationType,
  type LaborRelationType,
  type ReprogrammingObligationStatus,
  type TwoHoursDayMoment,
  type TwoHoursModality,
  type VacationDayPortion,
  type VacationReprogrammingObligation,
  type VacationRequest,
  type VacationRequestActiveBlock,
  type VacationRequestAttachment,
  type VacationRequestAttachmentContent,
  type VacationRequestEmployeeHeader,
  type VacationRequestHistory,
  type VacationRequestPreview,
  type VacationRequestPreviewIssue,
  type VacationRequestRules,
  type VacationRequestStatus,
  type VacationRequestStatusActorKind,
  type VacationRequestStatusHistoryEntry,
  type VacationRequestType,
  type VacationRequestUsage,
  type VacationRequestVerification,
  type VacationReservation,
} from '@rrhh/contracts';
import type { Pool, PoolClient } from 'pg';
import type { Db } from '../../database/pool.js';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import { formatScaled, parseDecimal, trimDecimalText } from '../../shared/decimal.js';
import { todayIsoLocal } from '../../shared/dates.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import {
  optionalDate,
  optionalString,
  optionalUuid,
  requiredEnum,
  requiredString,
  requiredUuid,
  requireObject,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import { checkRangeWithDb } from '../calendar/calendar.service.js';
import { findEffectiveScheduleForEmployee } from '../organization/schedules.service.js';
import {
  assertCanViewEmployee,
  hasActiveSupervisor,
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
  listMovementsForRequest,
  lockVacationBalance,
  parsePositiveDays,
  requireYear,
  VacationBalancesService,
} from './vacation-balances.service.js';
import {
  HALF_DAY_PENDING_MESSAGE,
  HALF_DAY_PENDING_SCHEDULES,
  PERMISO_ANNUAL_LIMIT_SCALED,
  deriveTwoHoursModality,
  isVacationRequestType,
  loadMarkToleranceMinutes,
  loadVacationRequestRules,
  meetsMinimumAnticipation,
  parseClockTime,
  parseTwoHoursMinutes,
  validateAttachmentFile,
  yearFromDate,
} from './vacation-request-rules.js';

interface RequestRow {
  id: string;
  employee_id: string;
  institutional_id: string;
  ci: string | null;
  employee_name: string;
  department_name: string;
  position: string;
  labor_relation_type: LaborRelationType | null;
  item_number: number | null;
  eventual_months: number | null;
  contract_relation_type: ContractRelationType | null;
  vacation_type: VacationRequestType;
  calendar_year: number;
  days: string | null;
  justification: string | null;
  start_date: string | null;
  end_date: string | null;
  portion: VacationDayPortion | null;
  minutes: number | null;
  day_moment: TwoHoursDayMoment | null;
  first_mark_time: string | null;
  second_mark_time: string | null;
  modality: TwoHoursModality | null;
  rule_snapshot: Record<string, unknown> | null;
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
  correlativo_anual: string | null;
  qr_token: string | null;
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

interface AttachmentRow {
  id: string;
  request_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  created_by: string;
  created_at: Date;
}

interface StatusHistoryRow {
  id: string;
  request_id: string;
  from_status: VacationRequestStatus | null;
  to_status: VacationRequestStatus;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_kind: VacationRequestStatusActorKind;
  reason: string | null;
  changed_at: Date;
  metadata: Record<string, unknown> | null;
}

interface AutoRejectParameterRow {
  key: string;
  value: unknown;
}

interface AutoRejectSettings {
  enabled: boolean;
  timeoutHours: number | null;
}

export const AUTO_REJECT_ENABLED_PARAMETER_KEY = 'auto_reject_elaborado_enabled';
export const AUTO_REJECT_TIMEOUT_HOURS_PARAMETER_KEY = 'auto_reject_elaborado_timeout_hours';

interface AttachmentContentRow extends AttachmentRow {
  content: Buffer;
}

interface ActiveBlockRow {
  id: string;
  vacation_type: VacationRequestType;
  status: 'ELABORADO' | 'APROBADO';
  days: string | null;
  start_date: string | null;
  end_date: string | null;
  minutes: number | null;
  submitted_at: Date | null;
}

interface RawRequestFields {
  vacationType: VacationRequestType;
  year: number;
  days?: unknown;
  justification?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  portion?: unknown;
  minutes?: unknown;
  dayMoment?: unknown;
  firstMarkTime?: unknown;
  secondMarkTime?: unknown;
}

interface ResolveOptions {
  now: Date;
  mode: 'draft' | 'submit' | 'preview';
}

interface ResolvedRequestFields {
  vacationType: VacationRequestType;
  year: number;
  daysScaled: bigint | null;
  daysText: string | null;
  justification: string | null;
  startDate: string | null;
  endDate: string | null;
  portion: VacationDayPortion | null;
  minutes: number | null;
  dayMoment: TwoHoursDayMoment | null;
  firstMarkTime: string | null;
  secondMarkTime: string | null;
  modality: TwoHoursModality | null;
  ruleSnapshot: Record<string, unknown>;
  holidaysInRange: CalendarRangeHoliday[];
  holidayPolicyApplied: CalendarRangeCheck['policyApplied'] | null;
  markToleranceMinutes: number;
  warnings: string[];
}

export interface VacationRequestListQuery {
  employeeId?: unknown;
  year?: unknown;
  status?: unknown;
  vacationType?: unknown;
}

export interface VacationRequestUsageQuery {
  employeeId?: unknown;
  year?: unknown;
  month?: unknown;
}

const REQUEST_SELECT = `
  SELECT
    r.id,
    r.employee_id,
    e.institutional_id,
    e.ci,
    e.first_name || ' ' || e.last_name AS employee_name,
    d.name AS department_name,
    e.position,
    e.labor_relation_type,
    e.item_number,
    e.eventual_months,
    e.contract_relation_type,
    r.vacation_type,
    r.calendar_year,
    r.days::text AS days,
    r.justification,
    to_char(r.start_date, 'YYYY-MM-DD') AS start_date,
    to_char(r.end_date, 'YYYY-MM-DD') AS end_date,
    r.portion,
    r.minutes,
    r.day_moment,
    r.first_mark_time,
    r.second_mark_time,
    r.modality,
    r.rule_snapshot,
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
    r.rrhh_decision_reason,
    r.correlativo_anual,
    qr.token AS qr_token
  FROM vacation_requests r
  JOIN employees e ON e.id = r.employee_id
  JOIN departments d ON d.id = e.department_id
  LEFT JOIN users su ON su.id = r.supervisor_decision_by
  LEFT JOIN users ru ON ru.id = r.rrhh_decision_by
  LEFT JOIN vacation_request_qr_codes qr ON qr.request_id = r.id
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

const ATTACHMENT_SELECT = `
  SELECT
    id,
    request_id,
    file_name,
    mime_type,
    size_bytes,
    sha256,
    created_by,
    created_at
  FROM vacation_request_attachments
`;

function formatDays(scaled: bigint): string {
  return formatScaled(scaled, BALANCE_AMOUNT_SCALE);
}

function isoOrNull(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isBlank(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim().length === 0)
  );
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

function mapAttachment(row: AttachmentRow): VacationRequestAttachment {
  return {
    id: row.id,
    requestId: row.request_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by,
  };
}

function mapStatusHistory(row: StatusHistoryRow): VacationRequestStatusHistoryEntry {
  return {
    id: Number(row.id),
    requestId: row.request_id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    actorKind: row.actor_kind,
    reason: row.reason,
    changedAt: row.changed_at.toISOString(),
    metadata: row.metadata,
  };
}

async function insertStatusHistory(
  db: Db,
  input: {
    requestId: string;
    fromStatus: VacationRequestStatus | null;
    toStatus: VacationRequestStatus;
    actorUserId: string | null;
    actorKind?: VacationRequestStatusActorKind;
    reason?: string | null;
    metadata?: Record<string, unknown> | null;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO vacation_request_status_history (
       request_id, from_status, to_status, actor_user_id, actor_kind, reason, metadata
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      input.requestId,
      input.fromStatus,
      input.toStatus,
      input.actorUserId,
      input.actorKind ?? 'USUARIO',
      input.reason ?? null,
      input.metadata ? JSON.stringify(input.metadata) : null,
    ],
  );
}

async function fetchStatusHistory(
  db: Db,
  requestId: string,
): Promise<VacationRequestStatusHistoryEntry[]> {
  const result = await db.query<StatusHistoryRow>(
    `SELECT
       h.id,
       h.request_id,
       h.from_status,
       h.to_status,
       h.actor_user_id,
       u.first_name || ' ' || u.last_name AS actor_name,
       h.actor_kind,
       h.reason,
       h.changed_at,
       h.metadata
     FROM vacation_request_status_history h
     LEFT JOIN users u ON u.id = h.actor_user_id
     WHERE h.request_id = $1
     ORDER BY h.changed_at ASC, h.id ASC`,
    [requestId],
  );
  return result.rows.map(mapStatusHistory);
}

export function parseAutoRejectSettings(rows: AutoRejectParameterRow[]): AutoRejectSettings {
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const enabled = values.get(AUTO_REJECT_ENABLED_PARAMETER_KEY) === true;
  const rawTimeout = values.get(AUTO_REJECT_TIMEOUT_HOURS_PARAMETER_KEY);
  const timeoutHours =
    typeof rawTimeout === 'number' &&
    Number.isFinite(rawTimeout) &&
    rawTimeout > 0
      ? rawTimeout
      : null;
  return { enabled, timeoutHours };
}

async function loadAutoRejectSettings(db: Db): Promise<AutoRejectSettings> {
  const result = await db.query<AutoRejectParameterRow>(
    `SELECT key, value
     FROM system_parameters
     WHERE key = ANY($1::text[])`,
    [[AUTO_REJECT_ENABLED_PARAMETER_KEY, AUTO_REJECT_TIMEOUT_HOURS_PARAMETER_KEY]],
  );
  return parseAutoRejectSettings(result.rows);
}

const QR_CODE_ENABLED_PARAMETER_KEY = 'qr_code_enabled';
const CORRELATIVO_START_NUMBER_PARAMETER_KEY = 'correlativo_start_number';

/** Generación automática de QR habilitada por defecto (parámetro qr_code_enabled). */
async function isQrCodeEnabled(db: Db): Promise<boolean> {
  const row = await queryOne<{ value: unknown }>(
    db,
    'SELECT value FROM system_parameters WHERE key = $1',
    [QR_CODE_ENABLED_PARAMETER_KEY],
  );
  return row?.value !== false;
}

/**
 * Asigna el correlativo anual NNNN/AAAA de forma segura ante concurrencia:
 * incrementa la secuencia de la gestión dentro de la misma transacción
 * (bloqueo de fila) y nunca reutiliza números.
 */
async function allocateCorrelative(client: PoolClient, calendarYear: number): Promise<string> {
  const startRow = await queryOne<{ value: unknown }>(
    client,
    'SELECT value FROM system_parameters WHERE key = $1',
    [CORRELATIVO_START_NUMBER_PARAMETER_KEY],
  );
  const startNumber =
    typeof startRow?.value === 'number' && Number.isInteger(startRow.value) && startRow.value >= 1
      ? startRow.value
      : 1;
  await client.query(
    `INSERT INTO vacation_request_correlative_sequences (calendar_year, last_number)
     VALUES ($1, $2)
     ON CONFLICT (calendar_year) DO UPDATE
       SET last_number = GREATEST(
             vacation_request_correlative_sequences.last_number,
             EXCLUDED.last_number
           ),
           updated_at = now()`,
    [calendarYear, startNumber - 1],
  );
  const updated = await queryOne<{ last_number: number }>(
    client,
    `UPDATE vacation_request_correlative_sequences
        SET last_number = last_number + 1,
            updated_at = now()
      WHERE calendar_year = $1
      RETURNING last_number`,
    [calendarYear],
  );
  if (!updated) {
    throw new Error('No se pudo asignar el correlativo anual');
  }
  return `${String(updated.last_number).padStart(4, '0')}/${calendarYear}`;
}

interface EmployeeHeaderRow {
  institutional_id: string;
  ci: string | null;
  employee_name: string;
  department_name: string;
  position: string;
  labor_relation_type: LaborRelationType | null;
  item_number: number | null;
  eventual_months: number | null;
  contract_relation_type: ContractRelationType | null;
}

function mapEmployeeHeader(
  employeeId: string,
  row: EmployeeHeaderRow,
): VacationRequestEmployeeHeader {
  return {
    employeeId,
    institutionalId: row.institutional_id,
    ci: row.ci,
    employeeName: row.employee_name,
    departmentName: row.department_name,
    position: row.position,
    laborRelationType: row.labor_relation_type,
    itemNumber: row.item_number,
    eventualMonths: row.eventual_months,
    contractRelationType: row.contract_relation_type,
  };
}

async function fetchEmployeeHeader(
  db: Db,
  employeeId: string,
): Promise<VacationRequestEmployeeHeader> {
  const employee = await queryOne<EmployeeHeaderRow>(
    db,
    `SELECT e.institutional_id,
            e.ci,
            e.first_name || ' ' || e.last_name AS employee_name,
            d.name AS department_name,
            e.position,
            e.labor_relation_type,
            e.item_number,
            e.eventual_months,
            e.contract_relation_type
     FROM employees e
     JOIN departments d ON d.id = e.department_id
     WHERE e.id = $1`,
    [employeeId],
  );
  if (!employee) {
    throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
  }
  return mapEmployeeHeader(employeeId, employee);
}

function mapRequest(
  row: RequestRow,
  reservation: VacationReservation | null,
  obligation: VacationReprogrammingObligation | null,
  attachments: VacationRequestAttachment[],
): VacationRequest {
  return {
    ...mapEmployeeHeader(row.employee_id, {
      institutional_id: row.institutional_id,
      ci: row.ci,
      employee_name: row.employee_name,
      department_name: row.department_name,
      position: row.position,
      labor_relation_type: row.labor_relation_type,
      item_number: row.item_number,
      eventual_months: row.eventual_months,
      contract_relation_type: row.contract_relation_type,
    }),
    id: row.id,
    vacationType: row.vacation_type,
    year: row.calendar_year,
    days: row.days === null ? null : trimDecimalText(row.days),
    justification: row.justification,
    startDate: row.start_date,
    endDate: row.end_date,
    portion: row.portion,
    minutes: row.minutes,
    dayMoment: row.day_moment,
    firstMarkTime: row.first_mark_time,
    secondMarkTime: row.second_mark_time,
    modality: row.modality,
    ruleSnapshot: row.rule_snapshot,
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
    attachments,
    correlativoAnual: row.correlativo_anual,
    qrToken: row.qr_token,
  };
}

interface VerificationRow {
  correlativo_anual: string | null;
  vacation_type: VacationRequestType;
  calendar_year: number;
  status: VacationRequestStatus;
  employee_name: string;
  department_name: string;
  start_date: string | null;
  end_date: string | null;
  days: string | null;
  minutes: number | null;
  portion: VacationDayPortion | null;
  submitted_at: Date | null;
  supervisor_decision_at: Date | null;
  supervisor_decision_by_name: string | null;
  supervisor_decision_reason: string | null;
  rrhh_decision_at: Date | null;
  rrhh_decision_by_name: string | null;
  rrhh_decision_reason: string | null;
}

function mapVerification(row: VerificationRow): VacationRequestVerification {
  return {
    correlativoAnual: row.correlativo_anual,
    vacationType: row.vacation_type,
    year: row.calendar_year,
    status: row.status,
    employeeName: row.employee_name,
    departmentName: row.department_name,
    startDate: row.start_date,
    endDate: row.end_date,
    days: row.days === null ? null : trimDecimalText(row.days),
    minutes: row.minutes,
    portion: row.portion,
    submittedAt: isoOrNull(row.submitted_at),
    supervisorDecisionAt: isoOrNull(row.supervisor_decision_at),
    supervisorDecisionByName: row.supervisor_decision_by_name,
    supervisorDecisionReason: row.supervisor_decision_reason,
    rrhhDecisionAt: isoOrNull(row.rrhh_decision_at),
    rrhhDecisionByName: row.rrhh_decision_by_name,
    rrhhDecisionReason: row.rrhh_decision_reason,
  };
}

function mapActiveBlock(row: ActiveBlockRow): VacationRequestActiveBlock {
  return {
    requestId: row.id,
    vacationType: row.vacation_type,
    status: row.status,
    days: row.days === null ? null : trimDecimalText(row.days),
    startDate: row.start_date,
    endDate: row.end_date,
    minutes: row.minutes,
    submittedAt: isoOrNull(row.submitted_at),
  };
}

function vacationTypeLabel(type: VacationRequestType): string {
  switch (type) {
    case 'PERMISO_CON_GOCE':
      return 'permiso con goce de haberes';
    case 'DOS_HORAS_ADMINISTRATIVAS':
      return 'dos horas administrativas';
    case 'VACACION_A_CUENTA':
      return 'vacación a cuenta';
    case 'VACACION_PROGRAMADA':
      return 'vacación programada';
  }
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

async function fetchAttachmentsForRequest(
  db: Db,
  requestId: string,
): Promise<VacationRequestAttachment[]> {
  const result = await db.query<AttachmentRow>(
    `${ATTACHMENT_SELECT} WHERE request_id = $1 ORDER BY created_at ASC, id ASC`,
    [requestId],
  );
  return result.rows.map(mapAttachment);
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
  const attachments = await fetchAttachmentsForRequest(db, requestId);
  const reservationRow = reservationResult.rows[0];
  const obligationRow = obligationResult.rows[0];
  return mapRequest(
    row,
    reservationRow ? mapReservation(reservationRow) : null,
    obligationRow ? mapObligation(obligationRow) : null,
    attachments,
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
  const attachmentsResult = await db.query<AttachmentRow>(
    `${ATTACHMENT_SELECT} WHERE request_id = ANY($1::uuid[]) ORDER BY created_at ASC, id ASC`,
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
  const attachmentMap = new Map<string, VacationRequestAttachment[]>();
  for (const row of attachmentsResult.rows) {
    const list = attachmentMap.get(row.request_id) ?? [];
    list.push(mapAttachment(row));
    attachmentMap.set(row.request_id, list);
  }
  return rows.map((row) =>
    mapRequest(
      row,
      reservationMap.get(row.id) ?? null,
      obligationMap.get(row.id) ?? null,
      attachmentMap.get(row.id) ?? [],
    ),
  );
}

async function getActiveBlocksForEmployee(
  db: Db,
  employeeId: string,
): Promise<VacationRequestActiveBlock[]> {
  const result = await db.query<ActiveBlockRow>(
    `SELECT
       r.id,
       r.vacation_type,
       r.status,
       r.days::text AS days,
       to_char(r.start_date, 'YYYY-MM-DD') AS start_date,
       to_char(r.end_date, 'YYYY-MM-DD') AS end_date,
       r.minutes,
       r.submitted_at
     FROM vacation_requests r
     WHERE r.employee_id = $1
       AND r.status IN ('ELABORADO', 'APROBADO')
     ORDER BY r.submitted_at ASC NULLS LAST, r.created_at ASC`,
    [employeeId],
  );
  return result.rows.map(mapActiveBlock);
}

async function getRequestUsedDays(
  db: Db,
  employeeId: string,
  year: number,
  vacationType: 'PERMISO_CON_GOCE' | 'VACACION_A_CUENTA' | 'VACACION_PROGRAMADA',
): Promise<bigint> {
  const row = await queryOne<{ used: string }>(
    db,
    `SELECT COALESCE(SUM(days), 0)::text AS used
     FROM vacation_requests
     WHERE employee_id = $1
       AND calendar_year = $2
       AND vacation_type = $3
       AND status IN ('ELABORADO', 'APROBADO', 'CONSOLIDADO')`,
    [employeeId, year, vacationType],
  );
  return parseDecimal(row?.used ?? '0', 'used', BALANCE_AMOUNT_SCALE);
}

async function getTwoHoursUsedMinutes(
  db: Db,
  employeeId: string,
  month: string,
): Promise<number> {
  const row = await queryOne<{ used: number }>(
    db,
    `SELECT COALESCE(SUM(minutes), 0)::int AS used
     FROM vacation_requests
     WHERE employee_id = $1
       AND vacation_type = 'DOS_HORAS_ADMINISTRATIVAS'
       AND status IN ('ELABORADO', 'APROBADO', 'CONSOLIDADO')
       AND to_char(start_date, 'YYYY-MM') = $2`,
    [employeeId, month],
  );
  return row?.used ?? 0;
}

async function countRequestAttachments(db: Db, requestId: string): Promise<number> {
  const row = await queryOne<{ count: number }>(
    db,
    `SELECT COUNT(*)::int AS count FROM vacation_request_attachments WHERE request_id = $1`,
    [requestId],
  );
  return row?.count ?? 0;
}

function rejectProvidedFields(
  raw: RawRequestFields,
  fields: readonly (keyof RawRequestFields)[],
  vacationType: VacationRequestType,
): void {
  for (const field of fields) {
    if (!isBlank(raw[field])) {
      throw badRequest(
        `El campo ${field} no aplica a una solicitud de tipo ${vacationType}`,
        'INVALID_FIELD_FOR_TYPE',
      );
    }
  }
}

function throwCalendarError(range: CalendarRangeCheck): never {
  const issue = range.errors[0];
  throw new AppError(
    422,
    issue?.code ?? 'CALENDAR_VALIDATION_FAILED',
    issue?.message ?? 'El rango de fechas no es válido para el calendario institucional.',
  );
}

function parseOptionalJustification(value: unknown): string | null {
  if (isBlank(value)) {
    return null;
  }
  return requiredString(value, 'justification', { min: 3, max: 1000 });
}

function parseRequiredJustification(value: unknown): string {
  return requiredString(value, 'justification', { min: 3, max: 1000 });
}

function buildRuleSnapshot(
  resolved: Omit<
    ResolvedRequestFields,
    'ruleSnapshot' | 'holidaysInRange' | 'holidayPolicyApplied' | 'markToleranceMinutes' | 'warnings'
  >,
  extras: {
    mode: 'DATE_RANGE' | 'LEGACY' | 'SINGLE_DAY';
    markToleranceMinutes: number;
    range: CalendarRangeCheck | null;
    schedule: Record<string, unknown> | null;
  },
): Record<string, unknown> {
  return {
    version: 'ETAPA5_V1',
    mode: extras.mode,
    vacationType: resolved.vacationType,
    year: resolved.year,
    startDate: resolved.startDate,
    endDate: resolved.endDate,
    portion: resolved.portion,
    computedDays: resolved.daysText,
    minutes: resolved.minutes,
    dayMoment: resolved.dayMoment,
    firstMarkTime: resolved.firstMarkTime,
    secondMarkTime: resolved.secondMarkTime,
    modality: resolved.modality,
    markToleranceMinutes: extras.markToleranceMinutes,
    holidayPolicy: extras.range?.policy ?? null,
    holidayPolicyApplied: extras.range?.policyApplied ?? null,
    effectiveDays: extras.range?.effectiveDays ?? null,
    holidayWeekdays: extras.range?.holidayWeekdays ?? null,
    holidays: extras.range?.holidays ?? [],
    schedule: extras.schedule,
  };
}

async function resolveRequestFields(
  db: Db,
  employeeId: string,
  raw: RawRequestFields,
  options: ResolveOptions,
): Promise<ResolvedRequestFields> {
  const { vacationType, year } = raw;
  const markToleranceMinutes = await loadMarkToleranceMinutes(db);
  const warnings: string[] = [];
  if (markToleranceMinutes > 0) {
    warnings.push(
      `Tolerancia de marcado vigente: ${markToleranceMinutes} minutos (regla informativa; aplicación exacta por tipo/marcado pendiente #7).`,
    );
  }
  const startDate = optionalDate(raw.startDate, 'startDate') ?? null;
  const endDate = optionalDate(raw.endDate, 'endDate') ?? null;

  if (vacationType === 'PERMISO_CON_GOCE') {
    rejectProvidedFields(
      raw,
      ['minutes', 'dayMoment', 'firstMarkTime', 'secondMarkTime'],
      vacationType,
    );
    if (!startDate) {
      throw badRequest('El campo startDate es obligatorio para un permiso con goce de haberes');
    }
    const finalEnd = endDate ?? startDate;
    if (finalEnd !== startDate) {
      throw badRequest(
        'Un permiso con goce de haberes corresponde a un solo día: startDate y endDate deben coincidir',
        'SINGLE_DAY_REQUIRES_SAME_DATE',
      );
    }
    if (yearFromDate(startDate) !== year) {
      throw badRequest(
        'Las fechas deben pertenecer a la gestión indicada en year',
        'REQUEST_YEAR_MISMATCH',
      );
    }
    const portion = requiredEnum(raw.portion, 'portion', VACATION_DAY_PORTIONS);
    const daysScaled = parseDecimal(
      portion === 'MEDIO_DIA' ? '0.5' : '1',
      'days',
      BALANCE_AMOUNT_SCALE,
    );
    const range = await checkRangeWithDb(db, startDate, finalEnd, 'PERMISO');
    if (!range.valid) {
      throwCalendarError(range);
    }
    const justification = parseOptionalJustification(raw.justification);
    const daysText = formatDays(daysScaled);
    const base = {
      vacationType,
      year,
      daysScaled,
      daysText,
      justification,
      startDate,
      endDate: finalEnd,
      portion,
      minutes: null,
      dayMoment: null,
      firstMarkTime: null,
      secondMarkTime: null,
      modality: null,
    };
    return {
      ...base,
      ruleSnapshot: buildRuleSnapshot(base, {
        mode: 'SINGLE_DAY',
        markToleranceMinutes,
        range,
        schedule: null,
      }),
      holidaysInRange: range.holidays,
      holidayPolicyApplied: range.policyApplied,
      markToleranceMinutes,
      warnings,
    };
  }

  if (vacationType === 'DOS_HORAS_ADMINISTRATIVAS') {
    rejectProvidedFields(raw, ['portion'], vacationType);
    const employee = await queryOne<{ labor_relation_type: LaborRelationType | null }>(
      db,
      'SELECT labor_relation_type FROM employees WHERE id = $1',
      [employeeId],
    );
    if (employee?.labor_relation_type === 'EVENTUAL') {
      throw new AppError(
        422,
        'EVENTUAL_CANNOT_REQUEST_TWO_HOURS',
        'Los funcionarios con relación laboral EVENTUAL no pueden solicitar dos horas administrativas.',
      );
    }
    if (!startDate) {
      throw badRequest(
        'El campo startDate es obligatorio para dos horas administrativas',
      );
    }
    const finalEnd = endDate ?? startDate;
    if (finalEnd !== startDate) {
      throw badRequest(
        'Las dos horas administrativas corresponden a un solo día: startDate y endDate deben coincidir',
        'SINGLE_DAY_REQUIRES_SAME_DATE',
      );
    }
    if (yearFromDate(startDate) !== year) {
      throw badRequest(
        'Las fechas deben pertenecer a la gestión indicada en year',
        'REQUEST_YEAR_MISMATCH',
      );
    }
    const minutes = parseTwoHoursMinutes(raw.minutes);
    const dayMoment = requiredEnum(raw.dayMoment, 'dayMoment', TWO_HOURS_DAY_MOMENTS);
    const firstMarkTime = parseClockTime(raw.firstMarkTime, 'firstMarkTime');
    let secondMarkTime: string | null = null;
    if (dayMoment === 'MEDIO_JORNADA') {
      secondMarkTime = parseClockTime(raw.secondMarkTime, 'secondMarkTime');
      if (secondMarkTime <= firstMarkTime) {
        throw badRequest(
          'secondMarkTime debe ser posterior a firstMarkTime',
          'INVALID_MARK_ORDER',
        );
      }
    } else if (!isBlank(raw.secondMarkTime)) {
      throw badRequest(
        'secondMarkTime solo corresponde cuando dayMoment es MEDIO_JORNADA',
        'UNEXPECTED_SECOND_MARK',
      );
    }
    const range = await checkRangeWithDb(db, startDate, finalEnd, 'PERMISO');
    if (!range.valid) {
      throwCalendarError(range);
    }
    const justification = parseOptionalJustification(raw.justification);
    const modality = deriveTwoHoursModality(startDate, options.now);
    if (modality === 'EMERGENCIA' && !justification) {
      throw new AppError(
        422,
        'EMERGENCY_JUSTIFICATION_REQUIRED',
        'La solicitud de dos horas administrativas se presenta con menos de 24 horas de anticipación: corresponde modalidad EMERGENCIA con justificación obligatoria.',
      );
    }
    const base = {
      vacationType,
      year,
      daysScaled: null,
      daysText: null,
      justification,
      startDate,
      endDate: finalEnd,
      portion: null,
      minutes,
      dayMoment,
      firstMarkTime,
      secondMarkTime,
      modality,
    };
    return {
      ...base,
      ruleSnapshot: buildRuleSnapshot(base, {
        mode: 'SINGLE_DAY',
        markToleranceMinutes,
        range,
        schedule: null,
      }),
      holidaysInRange: range.holidays,
      holidayPolicyApplied: range.policyApplied,
      markToleranceMinutes,
      warnings,
    };
  }

  // Vacaciones: a cuenta y programada.
  rejectProvidedFields(
    raw,
    ['minutes', 'dayMoment', 'firstMarkTime', 'secondMarkTime'],
    vacationType,
  );

  if (startDate === null && endDate === null) {
    if (!isBlank(raw.portion)) {
      throw badRequest(
        'El campo portion requiere indicar startDate y endDate',
        'DATES_REQUIRED_FOR_PORTION',
      );
    }
    const daysScaled = parsePositiveDays(raw.days, 'days');
    const justification = parseRequiredJustification(raw.justification);
    const daysText = formatDays(daysScaled);
    const base = {
      vacationType,
      year,
      daysScaled,
      daysText,
      justification,
      startDate: null,
      endDate: null,
      portion: null,
      minutes: null,
      dayMoment: null,
      firstMarkTime: null,
      secondMarkTime: null,
      modality: null,
    };
    return {
      ...base,
      ruleSnapshot: buildRuleSnapshot(base, {
        mode: 'LEGACY',
        markToleranceMinutes,
        range: null,
        schedule: null,
      }),
      holidaysInRange: [],
      holidayPolicyApplied: null,
      markToleranceMinutes,
      warnings,
    };
  }

  if (!startDate || !endDate) {
    throw badRequest(
      'Debe indicar startDate y endDate para la solicitud de vacaciones',
      'INCOMPLETE_DATE_RANGE',
    );
  }
  if (endDate < startDate) {
    throw badRequest(
      'La fecha final no puede ser anterior a la fecha inicial',
      'INVALID_DATE_RANGE',
    );
  }
  if (yearFromDate(startDate) !== year || yearFromDate(endDate) !== year) {
    throw badRequest(
      'Las fechas deben pertenecer a la gestión indicada en year',
      'REQUEST_YEAR_MISMATCH',
    );
  }
  const portion = isBlank(raw.portion)
    ? 'DIA_COMPLETO'
    : requiredEnum(raw.portion, 'portion', VACATION_DAY_PORTIONS);
  if (portion === 'MEDIO_DIA' && startDate !== endDate) {
    throw badRequest(
      'El medio día de vacaciones corresponde a una sola fecha: startDate y endDate deben coincidir',
      'HALF_DAY_REQUIRES_SINGLE_DATE',
    );
  }
  const justification = parseRequiredJustification(raw.justification);
  const range = await checkRangeWithDb(db, startDate, endDate, 'VACACION');
  if (!range.valid) {
    throwCalendarError(range);
  }
  if (range.effectiveDays <= 0) {
    throw new AppError(
      422,
      'NO_BUSINESS_DAYS',
      'El rango no contiene días laborables efectivos para vacaciones.',
    );
  }
  let scheduleSnapshot: Record<string, unknown> | null = null;
  if (portion === 'MEDIO_DIA') {
    const schedule = await findEffectiveScheduleForEmployee(db, employeeId, startDate);
    if (!schedule) {
      throw new AppError(
        422,
        'SCHEDULE_NOT_ASSIGNED',
        'No hay horario vigente asignado al funcionario para la fecha solicitada; no se puede validar el medio día.',
      );
    }
    if (HALF_DAY_PENDING_SCHEDULES.includes(schedule.scheduleType)) {
      throw new AppError(
        422,
        'HALF_DAY_PENDING_RRHH',
        `${HALF_DAY_PENDING_MESSAGE} Horario del funcionario: ${schedule.scheduleType}.`,
      );
    }
    scheduleSnapshot = {
      scheduleId: schedule.id,
      scheduleCode: schedule.code,
      scheduleType: schedule.scheduleType,
      halfDayRule: 'ALLOWED',
    };
  }
  const daysScaled =
    portion === 'MEDIO_DIA'
      ? parseDecimal('0.5', 'days', BALANCE_AMOUNT_SCALE)
      : parseDecimal(String(range.effectiveDays), 'days', BALANCE_AMOUNT_SCALE);
  if (vacationType === 'VACACION_A_CUENTA' && !meetsMinimumAnticipation(startDate, options.now)) {
    throw new AppError(
      422,
      'INSUFFICIENT_ANTICIPATION',
      'La vacación a cuenta debe solicitarse con al menos 24 horas de anticipación al inicio del día solicitado.',
    );
  }
  const daysText = formatDays(daysScaled);
  const base = {
    vacationType,
    year,
    daysScaled,
    daysText,
    justification,
    startDate,
    endDate,
    portion,
    minutes: null,
    dayMoment: null,
    firstMarkTime: null,
    secondMarkTime: null,
    modality: null,
  };
  return {
    ...base,
    ruleSnapshot: buildRuleSnapshot(base, {
      mode: 'DATE_RANGE',
      markToleranceMinutes,
      range,
      schedule: scheduleSnapshot,
    }),
    holidaysInRange: range.holidays,
    holidayPolicyApplied: range.policyApplied,
    markToleranceMinutes,
    warnings,
  };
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
  if (constraint === 'vacation_request_attachments_request_sha_unique') {
    return conflict(
      'El mismo archivo ya está adjunto a la solicitud',
      'DUPLICATE_ATTACHMENT',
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

function parseOptionalYear(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return requireYear(value);
}

function assertOwnRequest(actor: VacationActor, row: RequestRow): void {
  const ownEmployeeId = requireOwnEmployee(actor);
  if (row.employee_id !== ownEmployeeId) {
    throw forbidden('Solo puede operar sus propias solicitudes de vacaciones');
  }
}

async function assertCanViewRequest(
  pool: Pool,
  actor: VacationActor,
  row: RequestRow,
): Promise<void> {
  if (hasGlobalVacationScope(actor)) {
    return;
  }
  const isOwn = actor.employeeId !== null && actor.employeeId === row.employee_id;
  let isVisibleSubordinate = false;
  if (
    !isOwn &&
    actor.employeeId &&
    actor.permissions.includes('vacation-requests.approve') &&
    row.status !== 'BORRADOR'
  ) {
    isVisibleSubordinate = await isActiveSupervisorOf(
      pool,
      actor.employeeId,
      row.employee_id,
    );
  }
  if (!isOwn && !isVisibleSubordinate) {
    throw forbidden('No tiene acceso a esta solicitud de vacaciones');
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

function safeTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function safeIsoDate(value: unknown): string | null {
  const text = safeTrimmedString(value);
  return text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function safeEnumValue<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  const text = safeTrimmedString(value);
  return text && (allowed as readonly string[]).includes(text) ? (text as T) : null;
}

export class VacationRequestsService {
  constructor(
    private readonly pool: Pool,
    private readonly now: () => Date = () => new Date(),
  ) {}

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
    await assertCanViewRequest(this.pool, actor, row);
    return fetchRequestWithDetails(this.pool, requestId);
  }

  async getRules(): Promise<VacationRequestRules> {
    return loadVacationRequestRules(this.pool);
  }

  async listActiveBlocks(
    actor: VacationActor,
    employeeIdInput: unknown,
  ): Promise<VacationRequestActiveBlock[]> {
    const requestedEmployeeId =
      employeeIdInput === undefined || employeeIdInput === null || employeeIdInput === ''
        ? null
        : requiredUuid(employeeIdInput, 'employeeId');
    const targetEmployeeId = requestedEmployeeId ?? requireOwnEmployee(actor);
    if (requestedEmployeeId) {
      await assertCanViewEmployee(this.pool, actor, requestedEmployeeId);
    }
    return getActiveBlocksForEmployee(this.pool, targetEmployeeId);
  }

  async getUsage(
    actor: VacationActor,
    query: VacationRequestUsageQuery = {},
  ): Promise<VacationRequestUsage> {
    const requestedEmployeeId = optionalUuid(query.employeeId, 'employeeId') ?? null;
    let employeeId: string;
    if (requestedEmployeeId) {
      await assertCanViewEmployee(this.pool, actor, requestedEmployeeId);
      employeeId = requestedEmployeeId;
    } else {
      employeeId = requireOwnEmployee(actor);
    }
    const year = parseOptionalYear(query.year) ?? Number(todayIsoLocal(this.now()).slice(0, 4));
    const month =
      typeof query.month === 'string' && /^\d{4}-\d{2}$/.test(query.month.trim())
        ? query.month.trim()
        : todayIsoLocal(this.now()).slice(0, 7);
    if (typeof query.month === 'string' && query.month.trim() !== '' && !/^\d{4}-\d{2}$/.test(query.month.trim())) {
      throw badRequest('El campo month debe tener formato YYYY-MM');
    }

    const employee = await queryOne<{ institutional_id: string; employee_name: string }>(
      this.pool,
      `SELECT institutional_id, first_name || ' ' || last_name AS employee_name
       FROM employees WHERE id = $1`,
      [employeeId],
    );
    if (!employee) {
      throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
    }

    const [permitUsed, aCuentaUsed, twoHoursUsed, statusResult, activeRequests] =
      await Promise.all([
        getRequestUsedDays(this.pool, employeeId, year, 'PERMISO_CON_GOCE'),
        getACuentaUsedDays(this.pool, employeeId, year),
        getTwoHoursUsedMinutes(this.pool, employeeId, month),
        this.pool.query<{ status: VacationRequestStatus; count: number }>(
          `SELECT status, COUNT(*)::int AS count
           FROM vacation_requests
           WHERE employee_id = $1 AND calendar_year = $2
           GROUP BY status`,
          [employeeId, year],
        ),
        getActiveBlocksForEmployee(this.pool, employeeId),
      ]);

    const statusCounts = Object.fromEntries(
      VACATION_REQUEST_STATUSES.map((status) => [status, 0]),
    ) as Record<VacationRequestStatus, number>;
    for (const row of statusResult.rows) {
      statusCounts[row.status] = row.count;
    }

    const permitAvailableScaled =
      PERMISO_ANNUAL_LIMIT_SCALED > permitUsed
        ? PERMISO_ANNUAL_LIMIT_SCALED - permitUsed
        : 0n;
    const aCuentaAvailableScaled =
      A_CUENTA_ANNUAL_LIMIT_SCALED > aCuentaUsed
        ? A_CUENTA_ANNUAL_LIMIT_SCALED - aCuentaUsed
        : 0n;

    return {
      employeeId,
      institutionalId: employee.institutional_id,
      employeeName: employee.employee_name,
      year,
      month,
      permitUsedDays: formatDays(permitUsed),
      permitLimitDays: PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS,
      permitAvailableDays: formatDays(permitAvailableScaled),
      aCuentaUsedDays: formatDays(aCuentaUsed),
      aCuentaLimitDays: VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
      aCuentaAvailableDays: formatDays(aCuentaAvailableScaled),
      twoHoursUsedMinutes: twoHoursUsed,
      twoHoursLimitMinutes: TWO_HOURS_MONTHLY_LIMIT_MINUTES,
      twoHoursAvailableMinutes: Math.max(0, TWO_HOURS_MONTHLY_LIMIT_MINUTES - twoHoursUsed),
      statusCounts,
      activeRequests,
    };
  }

  async preview(actor: VacationActor, body: unknown): Promise<VacationRequestPreview> {
    const input = requireObject(body);
    const ownEmployeeId = requireOwnEmployee(actor);
    if (!isBlank(input.employeeId)) {
      const requestedEmployeeId = requiredUuid(input.employeeId, 'employeeId');
      if (requestedEmployeeId !== ownEmployeeId) {
        throw forbidden('Solo puede previsualizar solicitudes para su propio funcionario');
      }
    }
    const vacationType = requiredEnum(input.vacationType, 'vacationType', VACATION_REQUEST_TYPES);
    const year = requireYear(input.year);
    const now = this.now();
    const rules = await loadVacationRequestRules(this.pool);
    const employeeHeader = await fetchEmployeeHeader(this.pool, ownEmployeeId);
    const errors: VacationRequestPreviewIssue[] = [];
    const warnings: string[] = [];
    const raw: RawRequestFields = {
      vacationType,
      year,
      days: input.days,
      justification: input.justification,
      startDate: input.startDate,
      endDate: input.endDate,
      portion: input.portion,
      minutes: input.minutes,
      dayMoment: input.dayMoment,
      firstMarkTime: input.firstMarkTime,
      secondMarkTime: input.secondMarkTime,
    };

    try {
      await assertYearOpen(this.pool, year);
    } catch (error) {
      if (error instanceof AppError) {
        errors.push({ code: error.code, message: error.message });
      } else {
        throw error;
      }
    }

    let resolved: ResolvedRequestFields | null = null;
    try {
      resolved = await resolveRequestFields(this.pool, ownEmployeeId, raw, {
        now,
        mode: 'preview',
      });
    } catch (error) {
      if (error instanceof AppError) {
        errors.push({ code: error.code, message: error.message });
      } else {
        throw error;
      }
    }

    const startDate = resolved?.startDate ?? safeIsoDate(raw.startDate);
    const endDate = resolved?.endDate ?? safeIsoDate(raw.endDate);
    const portion =
      resolved?.portion ?? safeEnumValue(raw.portion, VACATION_DAY_PORTIONS);
    const minutes =
      resolved?.minutes ?? (typeof raw.minutes === 'number' ? raw.minutes : null);
    const dayMoment =
      resolved?.dayMoment ?? safeEnumValue(raw.dayMoment, TWO_HOURS_DAY_MOMENTS);
    const modality =
      resolved?.modality ??
      (vacationType === 'DOS_HORAS_ADMINISTRATIVAS' && startDate
        ? deriveTwoHoursModality(startDate, now)
        : null);

    const activeBlocks = await getActiveBlocksForEmployee(this.pool, ownEmployeeId);
    const blockingActiveRequest =
      activeBlocks.find((block) => block.vacationType === vacationType) ?? null;
    if (blockingActiveRequest) {
      errors.push({
        code: 'ACTIVE_REQUEST_OF_TYPE_EXISTS',
        message: `Ya existe una solicitud activa de ${vacationTypeLabel(vacationType)} (estado ${blockingActiveRequest.status}); no se puede enviar otra del mismo tipo hasta su resolución.`,
      });
    }

    if (resolved) {
      warnings.push(...resolved.warnings);
      const daysScaled = resolved.daysScaled;
      if (vacationType === 'PERMISO_CON_GOCE' && daysScaled !== null) {
        const used = await getRequestUsedDays(this.pool, ownEmployeeId, year, 'PERMISO_CON_GOCE');
        if (used + daysScaled > PERMISO_ANNUAL_LIMIT_SCALED) {
          errors.push({
            code: 'PERMISO_ANNUAL_LIMIT_EXCEEDED',
            message: `El permiso con goce de haberes no puede superar ${PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS} días por gestión anual; usados ${formatDays(used)} y solicitados ${formatDays(daysScaled)}.`,
          });
        }
      } else if (vacationType === 'DOS_HORAS_ADMINISTRATIVAS' && resolved.startDate) {
        const month = resolved.startDate.slice(0, 7);
        const usedMinutes = await getTwoHoursUsedMinutes(this.pool, ownEmployeeId, month);
        const requestedMinutes = resolved.minutes ?? 0;
        if (usedMinutes + requestedMinutes > TWO_HOURS_MONTHLY_LIMIT_MINUTES) {
          errors.push({
            code: 'TWO_HOURS_MONTHLY_LIMIT_EXCEEDED',
            message: `Las dos horas administrativas no pueden superar ${TWO_HOURS_MONTHLY_LIMIT_MINUTES} minutos por mes; usados ${usedMinutes} min y solicitados ${requestedMinutes} min.`,
          });
        }
      } else if (
        (vacationType === 'VACACION_A_CUENTA' || vacationType === 'VACACION_PROGRAMADA') &&
        daysScaled !== null
      ) {
        if (vacationType === 'VACACION_A_CUENTA') {
          const used = await getACuentaUsedDays(this.pool, ownEmployeeId, year);
          if (used + daysScaled > A_CUENTA_ANNUAL_LIMIT_SCALED) {
            errors.push({
              code: 'A_CUENTA_ANNUAL_LIMIT_EXCEEDED',
              message: `La vacación a cuenta no puede superar ${VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS} días por gestión anual; usados ${formatDays(used)} y solicitados ${formatDays(daysScaled)}.`,
            });
          }
        }
        const computation = await computeEmployeeBalance(
          this.pool,
          ownEmployeeId,
          year,
          todayIsoLocal(now),
        );
        if (computation.availableScaled < daysScaled) {
          errors.push({
            code: 'INSUFFICIENT_VACATION_BALANCE',
            message: `Saldo disponible insuficiente: total reconocido ${formatDays(computation.recognizedScaled)}, reservado ${formatDays(computation.reservedScaled)}, consumido ${formatDays(computation.consumedScaled)}, disponible ${formatDays(computation.availableScaled)}; solicitado ${formatDays(daysScaled)}.`,
          });
        }
      }
    }

    const justificationRequired =
      vacationType === 'VACACION_A_CUENTA' ||
      vacationType === 'VACACION_PROGRAMADA' ||
      (vacationType === 'DOS_HORAS_ADMINISTRATIVAS' && modality === 'EMERGENCIA');

    return {
      ...employeeHeader,
      vacationType,
      year,
      startDate,
      endDate,
      portion,
      computedDays: resolved?.daysText ?? null,
      minutes,
      dayMoment,
      firstMarkTime: resolved?.firstMarkTime ?? safeTrimmedString(raw.firstMarkTime),
      secondMarkTime: resolved?.secondMarkTime ?? safeTrimmedString(raw.secondMarkTime),
      modality,
      justification: resolved?.justification ?? safeTrimmedString(raw.justification),
      justificationRequired,
      attachmentRequired: vacationType === 'PERMISO_CON_GOCE',
      markToleranceMinutes: rules.markToleranceMinutes,
      holidayPolicy: rules.holidayInVacationRangePolicy,
      holidayPolicyApplied: resolved?.holidayPolicyApplied ?? null,
      holidaysInRange: resolved?.holidaysInRange ?? [],
      blockingActiveRequest,
      warnings,
      valid: errors.length === 0,
      errors,
    };
  }

  async create(actor: VacationActor, body: unknown): Promise<VacationRequest> {
    const input = requireObject(body);
    const ownEmployeeId = requireOwnEmployee(actor);
    if (!isBlank(input.employeeId)) {
      const requestedEmployeeId = requiredUuid(input.employeeId, 'employeeId');
      if (requestedEmployeeId !== ownEmployeeId) {
        throw forbidden('Solo puede crear solicitudes para su propio funcionario');
      }
    }
    const vacationType = requiredEnum(input.vacationType, 'vacationType', VACATION_REQUEST_TYPES);
    const year = requireYear(input.year);

    try {
      return await withTransaction(this.pool, async (client) => {
        await assertYearOpen(client, year);
        const resolved = await resolveRequestFields(
          client,
          ownEmployeeId,
          {
            vacationType,
            year,
            days: input.days,
            justification: input.justification,
            startDate: input.startDate,
            endDate: input.endDate,
            portion: input.portion,
            minutes: input.minutes,
            dayMoment: input.dayMoment,
            firstMarkTime: input.firstMarkTime,
            secondMarkTime: input.secondMarkTime,
          },
          { now: this.now(), mode: 'draft' },
        );
        const inserted = await queryOne<{ id: string }>(
          client,
          `INSERT INTO vacation_requests (
             employee_id, vacation_type, calendar_year, days, justification, status,
             start_date, end_date, portion, minutes, day_moment, first_mark_time,
             second_mark_time, modality, rule_snapshot, created_by
           )
           VALUES ($1, $2, $3, $4, $5, 'BORRADOR', $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15)
           RETURNING id`,
          [
            ownEmployeeId,
            vacationType,
            year,
            resolved.daysText,
            resolved.justification,
            resolved.startDate,
            resolved.endDate,
            resolved.portion,
            resolved.minutes,
            resolved.dayMoment,
            resolved.firstMarkTime,
            resolved.secondMarkTime,
            resolved.modality,
            JSON.stringify(resolved.ruleSnapshot),
            actor.userId,
          ],
        );
        const requestId = inserted?.id;
        if (!requestId) {
          throw new Error('No se pudo crear la solicitud de vacaciones');
        }
        await insertStatusHistory(client, {
          requestId,
          fromStatus: null,
          toStatus: 'BORRADOR',
          actorUserId: actor.userId,
          metadata: { source: 'create' },
        });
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
            days: resolved.daysText,
            startDate: resolved.startDate,
            endDate: resolved.endDate,
            minutes: resolved.minutes,
            modality: resolved.modality,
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
        const nextType =
          input.vacationType === undefined
            ? row.vacation_type
            : requiredEnum(input.vacationType, 'vacationType', VACATION_REQUEST_TYPES);
        const typeChanged = nextType !== row.vacation_type;
        const nextYear = input.year === undefined ? row.calendar_year : requireYear(input.year);
        await assertYearOpen(client, nextYear);

        const candidate: RawRequestFields = {
          vacationType: nextType,
          year: nextYear,
          days: hasOwn(input, 'days') ? input.days : typeChanged ? undefined : row.days,
          justification: hasOwn(input, 'justification')
            ? input.justification
            : typeChanged
              ? null
              : row.justification,
          startDate: hasOwn(input, 'startDate')
            ? input.startDate
            : typeChanged
              ? null
              : row.start_date,
          endDate: hasOwn(input, 'endDate')
            ? input.endDate
            : typeChanged
              ? null
              : row.end_date,
          portion: hasOwn(input, 'portion')
            ? input.portion
            : typeChanged
              ? null
              : row.portion,
          minutes: hasOwn(input, 'minutes')
            ? input.minutes
            : typeChanged
              ? null
              : row.minutes,
          dayMoment: hasOwn(input, 'dayMoment')
            ? input.dayMoment
            : typeChanged
              ? null
              : row.day_moment,
          firstMarkTime: hasOwn(input, 'firstMarkTime')
            ? input.firstMarkTime
            : typeChanged
              ? null
              : row.first_mark_time,
          secondMarkTime: hasOwn(input, 'secondMarkTime')
            ? input.secondMarkTime
            : typeChanged
              ? null
              : row.second_mark_time,
        };
        const resolved = await resolveRequestFields(client, row.employee_id, candidate, {
          now: this.now(),
          mode: 'draft',
        });

        const previousDays = row.days === null ? null : trimDecimalText(row.days);
        const changedFields: string[] = [];
        if (nextType !== row.vacation_type) changedFields.push('vacationType');
        if (nextYear !== row.calendar_year) changedFields.push('year');
        if (resolved.daysText !== previousDays) changedFields.push('days');
        if (resolved.justification !== row.justification) changedFields.push('justification');
        if (resolved.startDate !== row.start_date) changedFields.push('startDate');
        if (resolved.endDate !== row.end_date) changedFields.push('endDate');
        if (resolved.portion !== row.portion) changedFields.push('portion');
        if (resolved.minutes !== row.minutes) changedFields.push('minutes');
        if (resolved.dayMoment !== row.day_moment) changedFields.push('dayMoment');
        if (resolved.firstMarkTime !== row.first_mark_time) changedFields.push('firstMarkTime');
        if (resolved.secondMarkTime !== row.second_mark_time) changedFields.push('secondMarkTime');
        if (resolved.modality !== row.modality) changedFields.push('modality');

        await client.query(
          `UPDATE vacation_requests
           SET vacation_type = $2,
               calendar_year = $3,
               days = $4,
               justification = $5,
               start_date = $6,
               end_date = $7,
               portion = $8,
               minutes = $9,
               day_moment = $10,
               first_mark_time = $11,
               second_mark_time = $12,
               modality = $13,
               rule_snapshot = $14::jsonb,
               updated_at = now()
           WHERE id = $1`,
          [
            requestId,
            nextType,
            nextYear,
            resolved.daysText,
            resolved.justification,
            resolved.startDate,
            resolved.endDate,
            resolved.portion,
            resolved.minutes,
            resolved.dayMoment,
            resolved.firstMarkTime,
            resolved.secondMarkTime,
            resolved.modality,
            JSON.stringify(resolved.ruleSnapshot),
          ],
        );
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.update',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: { employeeId: row.employee_id, year: nextYear, changedFields },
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
            days: row.days === null ? null : trimDecimalText(row.days),
          },
        });
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async uploadAttachment(
    actor: VacationActor,
    idInput: unknown,
    fileNameInput: unknown,
    mimeTypeInput: unknown,
    contentInput: unknown,
  ): Promise<VacationRequestAttachment> {
    const requestId = requiredUuid(idInput, 'id');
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
            'Solo se pueden adjuntar documentos a una solicitud en estado BORRADOR',
            'REQUEST_NOT_DRAFT',
          );
        }
        const file = validateAttachmentFile({
          fileName: fileNameInput,
          mimeType: mimeTypeInput,
          content: contentInput,
        });
        const inserted = await queryOne<AttachmentRow>(
          client,
          `INSERT INTO vacation_request_attachments (
             request_id, employee_id, file_name, mime_type, size_bytes, sha256, content, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, request_id, file_name, mime_type, size_bytes, sha256, created_by, created_at`,
          [
            row.id,
            row.employee_id,
            file.fileName,
            file.mimeType,
            file.sizeBytes,
            file.sha256,
            file.content,
            actor.userId,
          ],
        );
        if (!inserted) {
          throw new Error('No se pudo guardar el adjunto');
        }
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.attachment.upload',
          entityType: 'vacation_request',
          entityId: row.id,
          outcome: 'SUCCESS',
          detail: {
            attachmentId: inserted.id,
            fileName: inserted.file_name,
            mimeType: inserted.mime_type,
            sizeBytes: inserted.size_bytes,
            sha256: inserted.sha256,
          },
        });
        return mapAttachment(inserted);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async downloadAttachment(
    actor: VacationActor,
    idInput: unknown,
    attachmentIdInput: unknown,
  ): Promise<VacationRequestAttachmentContent> {
    const requestId = requiredUuid(idInput, 'id');
    const attachmentId = requiredUuid(attachmentIdInput, 'attachmentId');
    const row = await fetchRequestRow(this.pool, requestId);
    if (!row) {
      throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
    }
    await assertCanViewRequest(this.pool, actor, row);
    const attachment = await queryOne<AttachmentContentRow>(
      this.pool,
      `SELECT id, request_id, file_name, mime_type, size_bytes, sha256, created_by, created_at, content
       FROM vacation_request_attachments
       WHERE id = $1 AND request_id = $2`,
      [attachmentId, requestId],
    );
    if (!attachment) {
      throw notFound('Adjunto no encontrado', 'ATTACHMENT_NOT_FOUND');
    }
    await recordAudit(this.pool, {
      actorUserId: actor.userId,
      action: 'vacation_request.attachment.download',
      entityType: 'vacation_request',
      entityId: row.id,
      outcome: 'SUCCESS',
      detail: {
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        mimeType: attachment.mime_type,
        sizeBytes: attachment.size_bytes,
      },
    });
    return {
      fileName: attachment.file_name,
      mimeType: attachment.mime_type,
      sizeBytes: attachment.size_bytes,
      sha256: attachment.sha256,
      content: new Uint8Array(attachment.content),
    };
  }

  async deleteAttachment(
    actor: VacationActor,
    idInput: unknown,
    attachmentIdInput: unknown,
  ): Promise<void> {
    const requestId = requiredUuid(idInput, 'id');
    const attachmentId = requiredUuid(attachmentIdInput, 'attachmentId');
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
            'Solo se pueden eliminar adjuntos de una solicitud en estado BORRADOR',
            'REQUEST_NOT_DRAFT',
          );
        }
        const deleted = await queryOne<{ id: string; file_name: string }>(
          client,
          `DELETE FROM vacation_request_attachments
           WHERE id = $1 AND request_id = $2
           RETURNING id, file_name`,
          [attachmentId, requestId],
        );
        if (!deleted) {
          throw notFound('Adjunto no encontrado', 'ATTACHMENT_NOT_FOUND');
        }
        await recordAudit(client, {
          actorUserId: actor.userId,
          action: 'vacation_request.attachment.delete',
          entityType: 'vacation_request',
          entityId: requestId,
          outcome: 'SUCCESS',
          detail: { attachmentId: deleted.id, fileName: deleted.file_name },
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
          if (isVacationRequestType(row.vacation_type) && !current.reservation) {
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

        if (!(await hasActiveSupervisor(client, row.employee_id))) {
          throw new AppError(
            422,
            'NO_ACTIVE_SUPERVISOR',
            'El funcionario no tiene un superior inmediato vigente asignado por RR. HH.; no se puede enviar la boleta.',
          );
        }

        await assertYearOpen(client, row.calendar_year);
        await lockVacationBalance(client, row.employee_id, row.calendar_year);
        const now = this.now();
        const today = todayIsoLocal(now);

        const resolved = await resolveRequestFields(
          client,
          row.employee_id,
          {
            vacationType: row.vacation_type,
            year: row.calendar_year,
            days: row.days,
            justification: row.justification,
            startDate: row.start_date,
            endDate: row.end_date,
            portion: row.portion,
            minutes: row.minutes,
            dayMoment: row.day_moment,
            firstMarkTime: row.first_mark_time,
            secondMarkTime: row.second_mark_time,
          },
          { now, mode: 'submit' },
        );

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

        if (row.vacation_type === 'PERMISO_CON_GOCE') {
          const requested = resolved.daysScaled ?? 0n;
          const used = await getRequestUsedDays(
            client,
            row.employee_id,
            row.calendar_year,
            'PERMISO_CON_GOCE',
          );
          if (used + requested > PERMISO_ANNUAL_LIMIT_SCALED) {
            throw new AppError(
              422,
              'PERMISO_ANNUAL_LIMIT_EXCEEDED',
              `El permiso con goce de haberes no puede superar ${PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS} días por gestión anual; usados ${formatDays(used)} y solicitados ${formatDays(requested)}.`,
            );
          }
          const attachmentCount = await countRequestAttachments(client, row.id);
          if (attachmentCount === 0) {
            throw new AppError(
              422,
              'PERMISO_EVIDENCE_REQUIRED',
              'El permiso con goce de haberes requiere al menos un documento de respaldo digitalizado antes de enviarse.',
            );
          }
        } else if (row.vacation_type === 'DOS_HORAS_ADMINISTRATIVAS') {
          if (!resolved.startDate || resolved.minutes === null) {
            throw new Error(`La solicitud ${row.id} no tiene fecha o minutos calculados`);
          }
          const month = resolved.startDate.slice(0, 7);
          const usedMinutes = await getTwoHoursUsedMinutes(client, row.employee_id, month);
          if (usedMinutes + resolved.minutes > TWO_HOURS_MONTHLY_LIMIT_MINUTES) {
            throw new AppError(
              422,
              'TWO_HOURS_MONTHLY_LIMIT_EXCEEDED',
              `Las dos horas administrativas no pueden superar ${TWO_HOURS_MONTHLY_LIMIT_MINUTES} minutos por mes; usados ${usedMinutes} min y solicitados ${resolved.minutes} min.`,
            );
          }
        } else if (row.vacation_type === 'VACACION_A_CUENTA') {
          const requested = resolved.daysScaled ?? 0n;
          const usedScaled = await getACuentaUsedDays(client, row.employee_id, row.calendar_year);
          if (usedScaled + requested > A_CUENTA_ANNUAL_LIMIT_SCALED) {
            throw new AppError(
              422,
              'A_CUENTA_ANNUAL_LIMIT_EXCEEDED',
              `La vacación a cuenta no puede superar ${VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS} días por gestión anual; usados ${formatDays(usedScaled)} y solicitados ${formatDays(requested)}.`,
            );
          }
        }

        let reservationId: string | null = null;
        if (isVacationRequestType(row.vacation_type)) {
          const daysScaled = resolved.daysScaled;
          if (daysScaled === null) {
            throw new Error(`La solicitud ${row.id} no tiene días calculados`);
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
          reservationId = insertedReservation?.id ?? null;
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
        }

        const correlativo = await allocateCorrelative(client, row.calendar_year);
        const snapshot = { ...resolved.ruleSnapshot, submittedAt: now.toISOString() };
        await client.query(
          `UPDATE vacation_requests
           SET days = $2,
               justification = $3,
               start_date = $4,
               end_date = $5,
               portion = $6,
               minutes = $7,
               day_moment = $8,
               first_mark_time = $9,
               second_mark_time = $10,
               modality = $11,
               rule_snapshot = $12::jsonb,
               correlativo_anual = $13,
               status = 'ELABORADO',
               submitted_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [
            row.id,
            resolved.daysText,
            resolved.justification,
            resolved.startDate,
            resolved.endDate,
            resolved.portion,
            resolved.minutes,
            resolved.dayMoment,
            resolved.firstMarkTime,
            resolved.secondMarkTime,
            resolved.modality,
            JSON.stringify(snapshot),
            correlativo,
          ],
        );
        await insertStatusHistory(client, {
          requestId: row.id,
          fromStatus: 'BORRADOR',
          toStatus: 'ELABORADO',
          actorUserId: actor.userId,
          metadata: { reservationId, modality: resolved.modality },
        });
        if (await isQrCodeEnabled(client)) {
          const qrToken = randomBytes(24).toString('hex');
          await client.query(
            `INSERT INTO vacation_request_qr_codes (request_id, token, metadata)
             VALUES ($1, $2, $3::jsonb)`,
            [
              row.id,
              qrToken,
              JSON.stringify({
                policy: 'TOKEN_ONLY',
                correlative: correlativo,
                year: row.calendar_year,
              }),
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
            days: resolved.daysText,
            startDate: resolved.startDate,
            endDate: resolved.endDate,
            minutes: resolved.minutes,
            modality: resolved.modality,
            reservationId,
            correlativo,
          },
        });
        return fetchRequestWithDetails(client, row.id);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  /**
   * Verificación pública de una boleta por token de QR (sin autenticación).
   * Divulgación mínima: sin CI ni identificadores internos (pendiente #9).
   */
  async verifyByToken(tokenInput: unknown): Promise<VacationRequestVerification> {
    const token = typeof tokenInput === 'string' ? tokenInput.trim() : '';
    if (token.length < 16 || token.length > 128) {
      throw notFound('Código de verificación no encontrado', 'VERIFICATION_NOT_FOUND');
    }
    const row = await queryOne<VerificationRow>(
      this.pool,
      `SELECT
         r.correlativo_anual,
         r.vacation_type,
         r.calendar_year,
         r.status,
         e.first_name || ' ' || e.last_name AS employee_name,
         d.name AS department_name,
         to_char(r.start_date, 'YYYY-MM-DD') AS start_date,
         to_char(r.end_date, 'YYYY-MM-DD') AS end_date,
         r.days::text AS days,
         r.minutes,
         r.portion,
         r.submitted_at,
         r.supervisor_decision_at,
         su.first_name || ' ' || su.last_name AS supervisor_decision_by_name,
         r.supervisor_decision_reason,
         r.rrhh_decision_at,
         ru.first_name || ' ' || ru.last_name AS rrhh_decision_by_name,
         r.rrhh_decision_reason
       FROM vacation_request_qr_codes qr
       JOIN vacation_requests r ON r.id = qr.request_id
       JOIN employees e ON e.id = r.employee_id
       JOIN departments d ON d.id = e.department_id
       LEFT JOIN users su ON su.id = r.supervisor_decision_by
       LEFT JOIN users ru ON ru.id = r.rrhh_decision_by
       WHERE qr.token = $1
         AND r.status <> 'BORRADOR'`,
      [token],
    );
    if (!row) {
      throw notFound('Código de verificación no encontrado', 'VERIFICATION_NOT_FOUND');
    }
    return mapVerification(row);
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
        await insertStatusHistory(client, {
          requestId,
          fromStatus: 'ELABORADO',
          toStatus: 'APROBADO',
          actorUserId: actor.userId,
          reason,
          metadata: { derivedToRrhh: true },
        });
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
            days: row.days === null ? null : trimDecimalText(row.days),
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
    const reason = requiredString(input.reason, 'reason', { max: 500 });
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

        let reservationId: string | null = null;
        if (isVacationRequestType(row.vacation_type)) {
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
          reservationId = reservation.id;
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
              todayIsoLocal(this.now()),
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
            `UPDATE vacation_reprogramming_obligations
             SET status = 'ANULADA', resolved_at = now(), resolved_by = $2
             WHERE request_id = $1 AND status = 'PENDIENTE'`,
            [row.id, actor.userId],
          );
        }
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
        await insertStatusHistory(client, {
          requestId,
          fromStatus: 'ELABORADO',
          toStatus: 'RECHAZADO',
          actorUserId: actor.userId,
          reason,
          metadata: { reservationId },
        });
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
            days: row.days === null ? null : trimDecimalText(row.days),
            reservationId,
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

        let reservedText: string | null = null;
        let reservationId: string | null = null;
        if (isVacationRequestType(row.vacation_type)) {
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
          reservationId = reservation.id;
          reservedText = formatDays(reservedScaled);
          const today = todayIsoLocal(this.now());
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
        }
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
        await insertStatusHistory(client, {
          requestId,
          fromStatus: 'APROBADO',
          toStatus: 'CONSOLIDADO',
          actorUserId: actor.userId,
          metadata: { reservationId, reservationStatus: 'CONSUMIDA' },
        });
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
            days: reservedText,
            minutes: row.minutes,
            reservationId,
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

        let reservationId: string | null = null;
        if (isVacationRequestType(row.vacation_type)) {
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
          reservationId = reservation.id;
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
              todayIsoLocal(this.now()),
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
            `UPDATE vacation_reprogramming_obligations
             SET status = 'ANULADA', resolved_at = now(), resolved_by = $2
             WHERE request_id = $1 AND status = 'PENDIENTE'`,
            [row.id, actor.userId],
          );
        }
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
        await insertStatusHistory(client, {
          requestId,
          fromStatus: 'APROBADO',
          toStatus: 'RECHAZADO_RRHH',
          actorUserId: actor.userId,
          reason,
          metadata: { reservationId },
        });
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
            days: row.days === null ? null : trimDecimalText(row.days),
            reservationId,
          },
        });
        return fetchRequestWithDetails(client, requestId);
      });
    } catch (error) {
      throw translateRequestWriteError(error);
    }
  }

  async getHistory(actor: VacationActor, idInput: unknown): Promise<VacationRequestHistory> {
    const requestId = requiredUuid(idInput, 'id');
    const row = await fetchRequestRow(this.pool, requestId);
    if (!row) {
      throw notFound('Solicitud de vacaciones no encontrada', 'VACATION_REQUEST_NOT_FOUND');
    }
    await assertCanViewRequest(this.pool, actor, row);
    const [details, statusHistory, movements] = await Promise.all([
      fetchRequestWithDetails(this.pool, requestId),
      fetchStatusHistory(this.pool, requestId),
      listMovementsForRequest(this.pool, requestId),
    ]);
    const balance = await new VacationBalancesService(this.pool).buildSummary(
      this.pool,
      row.employee_id,
      row.calendar_year,
      todayIsoLocal(this.now()),
    );
    return {
      requestId,
      statusHistory,
      reservation: details.reservation,
      reprogrammingObligation: details.reprogrammingObligation,
      movements,
      balance,
    };
  }

  /**
   * Últimas boletas decididas por este aprobador (aprobadas o rechazadas),
   * más recientes primero, para el historial de su panel de inicio.
   */
  async listApproverDecisions(actor: VacationActor): Promise<VacationRequest[]> {
    if (!actor.permissions.includes('vacation-requests.approve')) {
      throw forbidden('No tiene permiso para consultar el historial de decisiones');
    }
    if (!actor.userId) {
      return [];
    }
    const result = await this.pool.query<RequestRow>(
      `${REQUEST_SELECT}
       WHERE r.supervisor_decision_by = $1
         AND r.supervisor_decision_at IS NOT NULL
       ORDER BY r.supervisor_decision_at DESC, r.id DESC
       LIMIT 10`,
      [actor.userId],
    );
    return mapRowsWithDetails(this.pool, result.rows);
  }

  async listApproverInbox(
    actor: VacationActor,
    query: VacationRequestListQuery = {},
  ): Promise<VacationRequest[]> {
    if (!actor.permissions.includes('vacation-requests.approve')) {
      throw forbidden('No tiene permiso para consultar la bandeja de aprobación');
    }
    if (!actor.employeeId) {
      return [];
    }
    const filters: string[] = [
      "r.status = 'ELABORADO'",
      'r.employee_id <> $1',
      `EXISTS (
         SELECT 1 FROM employee_supervisors es
         WHERE es.employee_id = r.employee_id
           AND es.supervisor_id = $1
           AND es.valid_from <= CURRENT_DATE
           AND (es.valid_to IS NULL OR es.valid_to >= CURRENT_DATE)
       )`,
    ];
    const params: unknown[] = [actor.employeeId];
    const year = parseOptionalYear(query.year);
    if (year !== undefined) {
      params.push(year);
      filters.push(`r.calendar_year = $${params.length}`);
    }
    const vacationType = parseOptionalRequestType(query.vacationType);
    if (vacationType !== undefined) {
      params.push(vacationType);
      filters.push(`r.vacation_type = $${params.length}`);
    }
    const result = await this.pool.query<RequestRow>(
      `${REQUEST_SELECT}
       WHERE ${filters.join(' AND ')}
       ORDER BY r.submitted_at ASC NULLS LAST, r.created_at ASC, r.id ASC`,
      params,
    );
    return mapRowsWithDetails(this.pool, result.rows);
  }

  async listRrhhInbox(
    actor: VacationActor,
    query: VacationRequestListQuery = {},
  ): Promise<VacationRequest[]> {
    if (!hasGlobalVacationScope(actor)) {
      throw forbidden('No tiene permiso para consultar la bandeja de RR. HH.');
    }
    const filters: string[] = ["r.status = 'APROBADO'"];
    const params: unknown[] = [];
    const year = parseOptionalYear(query.year);
    if (year !== undefined) {
      params.push(year);
      filters.push(`r.calendar_year = $${params.length}`);
    }
    const vacationType = parseOptionalRequestType(query.vacationType);
    if (vacationType !== undefined) {
      params.push(vacationType);
      filters.push(`r.vacation_type = $${params.length}`);
    }
    const result = await this.pool.query<RequestRow>(
      `${REQUEST_SELECT}
       WHERE ${filters.join(' AND ')}
       ORDER BY r.supervisor_decision_at ASC NULLS LAST, r.created_at ASC, r.id ASC`,
      params,
    );
    return mapRowsWithDetails(this.pool, result.rows);
  }

  async runAutoReject(triggeredByUserId: string | null = null): Promise<AutoRejectRunResult> {
    const settings = await loadAutoRejectSettings(this.pool);
    if (!settings.enabled || settings.timeoutHours === null) {
      return {
        enabled: settings.enabled,
        timeoutHours: settings.timeoutHours,
        cutoff: null,
        processedCount: 0,
        processedRequestIds: [],
        skippedReason: !settings.enabled
          ? 'El rechazo automático está desactivado (pendiente #4).'
          : 'El rechazo automático no tiene plazo configurado (pendiente #4).',
      };
    }
    const cutoffDate = new Date(this.now().getTime() - settings.timeoutHours * 3600 * 1000);
    const candidates = await this.pool.query<{ id: string }>(
      `SELECT id
       FROM vacation_requests
       WHERE status = 'ELABORADO'
         AND submitted_at IS NOT NULL
         AND submitted_at <= $1
       ORDER BY submitted_at ASC, id ASC`,
      [cutoffDate.toISOString()],
    );
    const processedRequestIds: string[] = [];
    for (const candidate of candidates.rows) {
      const applied = await withTransaction(this.pool, async (client) => {
        const locked = await queryOne<{
          id: string;
          status: VacationRequestStatus;
          submitted_at: Date | null;
        }>(
          client,
          `SELECT id, status, submitted_at
           FROM vacation_requests
           WHERE id = $1
           FOR UPDATE`,
          [candidate.id],
        );
        if (
          !locked ||
          locked.status !== 'ELABORADO' ||
          !locked.submitted_at ||
          locked.submitted_at > cutoffDate
        ) {
          return false;
        }
        const row = await fetchRequestRow(client, candidate.id);
        if (!row) {
          throw new Error(`La solicitud ${candidate.id} desapareció durante el rechazo automático`);
        }
        const reason = `Rechazo automático por vencimiento del plazo de ${settings.timeoutHours} h sin respuesta del inmediato superior`;
        let reservationId: string | null = null;
        if (isVacationRequestType(row.vacation_type)) {
          await lockVacationBalance(client, row.employee_id, row.calendar_year);
          const reservation = await fetchActiveReservationForUpdate(client, row.id);
          const reservedScaled = parsePositiveDays(reservation.reserved_days, 'reserved_days');
          const updated = await client.query(
            `UPDATE vacation_reservations
             SET status = 'LIBERADA',
                 released_at = now(),
                 released_by = NULL,
                 release_reason = $2
             WHERE id = $1 AND status = 'ACTIVA'`,
            [reservation.id, `Rechazo automático: ${reason}`],
          );
          if (updated.rowCount !== 1) {
            throw conflict('La reserva ya no está activa', 'RESERVATION_NOT_ACTIVE');
          }
          reservationId = reservation.id;
          await client.query(
            `INSERT INTO vacation_ledger (
               employee_id, calendar_year, movement_type, reference_type, reference_id,
               amount_days, description, effective_date, created_by, actor_kind, metadata, idempotency_key
             )
             VALUES ($1, $2, 'LIBERACION_RESERVA', 'VACATION_REQUEST', $3, $4, $5, $6, NULL, 'SISTEMA', $7::jsonb, $8)`,
            [
              row.employee_id,
              row.calendar_year,
              row.id,
              formatDays(reservedScaled),
              'Liberación de reserva por rechazo automático',
              todayIsoLocal(this.now()),
              JSON.stringify({
                requestId: row.id,
                reservationId: reservation.id,
                purpose: 'RECHAZO_AUTOMATICO',
              }),
              `vacation_request:${row.id}:LIBERACION_RESERVA`,
            ],
          );
          await client.query(
            `UPDATE vacation_reprogramming_obligations
             SET status = 'ANULADA', resolved_at = now(), resolved_by = NULL
             WHERE request_id = $1 AND status = 'PENDIENTE'`,
            [row.id],
          );
        }
        await client.query(
          `UPDATE vacation_requests
           SET status = 'RECHAZADO',
               supervisor_decision_at = now(),
               supervisor_decision_by = NULL,
               supervisor_decision_reason = $2,
               updated_at = now()
           WHERE id = $1`,
          [row.id, reason],
        );
        await insertStatusHistory(client, {
          requestId: row.id,
          fromStatus: 'ELABORADO',
          toStatus: 'RECHAZADO',
          actorUserId: null,
          actorKind: 'SISTEMA',
          reason,
          metadata: {
            autoReject: true,
            timeoutHours: settings.timeoutHours,
            triggeredByUserId,
            reservationId,
          },
        });
        await recordAudit(client, {
          actorUserId: triggeredByUserId,
          action: 'vacation_request.auto_reject',
          entityType: 'vacation_request',
          entityId: row.id,
          outcome: 'SUCCESS',
          detail: {
            employeeId: row.employee_id,
            year: row.calendar_year,
            vacationType: row.vacation_type,
            days: row.days === null ? null : trimDecimalText(row.days),
            reason,
            reservationId,
            actorKind: 'SISTEMA',
            timeoutHours: settings.timeoutHours,
          },
        });
        return true;
      });
      if (applied) {
        processedRequestIds.push(candidate.id);
      }
    }
    return {
      enabled: true,
      timeoutHours: settings.timeoutHours,
      cutoff: cutoffDate.toISOString(),
      processedCount: processedRequestIds.length,
      processedRequestIds,
      skippedReason: null,
    };
  }
}
