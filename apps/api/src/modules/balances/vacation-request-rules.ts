import { createHash } from 'node:crypto';
import type {
  ScheduleType,
  TwoHoursDayMoment,
  TwoHoursModality,
  VacationDayPortion,
  VacationRequestRules,
  VacationRequestType,
} from '@rrhh/contracts';
import {
  PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS,
  REQUEST_ATTACHMENT_MAX_BYTES,
  REQUEST_ATTACHMENT_MIME_TYPES,
  TWO_HOURS_ALLOWED_MINUTES,
  TWO_HOURS_DAY_MOMENTS,
  TWO_HOURS_MONTHLY_LIMIT_MINUTES,
  VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
  VACATION_DAY_PORTIONS,
} from '@rrhh/contracts';
import type { Db } from '../../database/pool.js';
import { queryOne } from '../../database/pool.js';
import { parseDecimal, formatScaled } from '../../shared/decimal.js';
import { AppError, badRequest } from '../../shared/errors.js';
import { requiredEnum } from '../../shared/validation.js';
import { loadCalendarSettings } from '../calendar/calendar.service.js';
import { BALANCE_AMOUNT_SCALE } from './vacation-balance-calculator.js';

export const PERMISO_ANNUAL_LIMIT_SCALED = parseDecimal(
  PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS,
  'permitAnnualLimitDays',
  BALANCE_AMOUNT_SCALE,
);
export const TWO_HOURS_LIMIT_MINUTES = TWO_HOURS_MONTHLY_LIMIT_MINUTES;
export const TWO_HOURS_BLOCKS: readonly number[] = TWO_HOURS_ALLOWED_MINUTES;
export const MARK_TOLERANCE_PARAMETER_KEY = 'mark_tolerance_minutes';
export const DEFAULT_MARK_TOLERANCE_MINUTES = 5;
export const HOUR_MS = 3_600_000;
export const MINIMUM_ANTICIPATION_HOURS = 24;
export const HALF_DAY_PENDING_SCHEDULES: readonly ScheduleType[] = ['ESTUDIANTIL_DOCENCIA'];
export const ALLOWED_ATTACHMENT_MIME_TYPES: readonly string[] = REQUEST_ATTACHMENT_MIME_TYPES;
export const MAX_ATTACHMENT_BYTES = REQUEST_ATTACHMENT_MAX_BYTES;
export const HALF_DAY_PENDING_MESSAGE =
  'El medio día para horario estudiantil/docencia está pendiente de confirmación por RR. HH. (pendiente #6).';

const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export const VACATION_REQUEST_TYPE_LIST: readonly VacationRequestType[] = [
  'PERMISO_CON_GOCE',
  'DOS_HORAS_ADMINISTRATIVAS',
  'VACACION_A_CUENTA',
  'VACACION_PROGRAMADA',
];

export function isVacationRequestType(type: VacationRequestType): boolean {
  return type === 'VACACION_A_CUENTA' || type === 'VACACION_PROGRAMADA';
}

export function formatDaysScaled(scaled: bigint): string {
  return formatScaled(scaled, BALANCE_AMOUNT_SCALE);
}

export function formatMinutes(value: number): string {
  return `${value} min`;
}

export function parseClockTime(value: unknown, field: string): string {
  if (typeof value !== 'string' || !CLOCK_PATTERN.test(value.trim())) {
    throw badRequest(`El campo ${field} debe tener formato HH:MM (24 horas)`, 'INVALID_MARK_TIME');
  }
  return value.trim();
}

export function parsePortion(value: unknown): VacationDayPortion {
  return requiredEnum(value, 'portion', VACATION_DAY_PORTIONS);
}

export function portionToDaysScaled(portion: VacationDayPortion): bigint {
  return parseDecimal(portion === 'MEDIO_DIA' ? '0.5' : '1', 'days', BALANCE_AMOUNT_SCALE);
}

export function parseTwoHoursMinutes(value: unknown): number {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (
    !Number.isInteger(parsed) ||
    !(TWO_HOURS_ALLOWED_MINUTES as readonly number[]).includes(parsed)
  ) {
    throw badRequest(
      `El campo minutes debe ser uno de los bloques permitidos: ${TWO_HOURS_ALLOWED_MINUTES.join(', ')}`,
      'INVALID_TWO_HOURS_BLOCK',
    );
  }
  return parsed;
}

export function parseDayMoment(value: unknown): TwoHoursDayMoment {
  return requiredEnum(value, 'dayMoment', TWO_HOURS_DAY_MOMENTS);
}

export function parseMonthKey(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  if (typeof value !== 'string' || !MONTH_PATTERN.test(value.trim())) {
    throw badRequest('El campo month debe tener formato YYYY-MM');
  }
  return value.trim();
}

export function currentMonthKey(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function monthStartIso(month: string): string {
  return `${month}-01`;
}

/** Compara contra el inicio (00:00 local) del día solicitado. */
export function meetsMinimumAnticipation(
  startDate: string,
  now: Date,
  minimumHours = MINIMUM_ANTICIPATION_HOURS,
): boolean {
  const [yearRaw = '0', monthRaw = '1', dayRaw = '1'] = startDate.split('-');
  const start = new Date(Number(yearRaw), Number(monthRaw) - 1, Number(dayRaw), 0, 0, 0, 0);
  return start.getTime() - now.getTime() >= minimumHours * HOUR_MS;
}

export function deriveTwoHoursModality(startDate: string, now: Date): TwoHoursModality {
  return meetsMinimumAnticipation(startDate, now) ? 'NORMAL' : 'EMERGENCIA';
}

export function yearFromDate(dateIso: string): number {
  return Number(dateIso.slice(0, 4));
}

export function parseMarkToleranceValue(value: unknown): number {
  if (value === null || value === undefined || value === '') {
    return DEFAULT_MARK_TOLERANCE_MINUTES;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 120) {
    return DEFAULT_MARK_TOLERANCE_MINUTES;
  }
  return parsed;
}

export async function loadMarkToleranceMinutes(db: Db): Promise<number> {
  const row = await queryOne<{ value: unknown }>(
    db,
    'SELECT value FROM system_parameters WHERE key = $1',
    [MARK_TOLERANCE_PARAMETER_KEY],
  );
  return parseMarkToleranceValue(row?.value);
}

function markCalendarPolicyNote(policy: string | null): string {
  if (policy === 'EXCLUIR') {
    return 'EXCLUIR (el feriado no descuenta saldo)';
  }
  if (policy === 'BLOQUEAR') {
    return 'BLOQUEAR (impide rangos con feriados hábiles)';
  }
  return 'sin definir (bloquea rangos con feriados hábiles)';
}

export async function loadVacationRequestRules(db: Db): Promise<VacationRequestRules> {
  const [markToleranceMinutes, calendarSettings] = await Promise.all([
    loadMarkToleranceMinutes(db),
    loadCalendarSettings(db),
  ]);
  return {
    permitAnnualLimitDays: PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS,
    twoHoursMonthlyLimitMinutes: TWO_HOURS_MONTHLY_LIMIT_MINUTES,
    twoHoursAllowedMinutes: [...TWO_HOURS_ALLOWED_MINUTES],
    twoHoursMinimumAnticipationHours: MINIMUM_ANTICIPATION_HOURS,
    aCuentaAnnualLimitDays: VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS,
    aCuentaMinimumAnticipationHours: MINIMUM_ANTICIPATION_HOURS,
    markToleranceMinutes,
    attachmentMaxBytes: MAX_ATTACHMENT_BYTES,
    attachmentMimeTypes: [...ALLOWED_ATTACHMENT_MIME_TYPES],
    halfDayPendingScheduleTypes: [...HALF_DAY_PENDING_SCHEDULES],
    holidayInVacationRangePolicy: calendarSettings.holidayInVacationRangePolicy,
    notes: [
      `Tolerancia de marcado configurada: ${markToleranceMinutes} minutos (aplicación exacta pendiente #7).`,
      'El permiso con goce de haberes admite máximo 2 días por gestión y exige documento de respaldo digitalizado.',
      'Las dos horas administrativas admiten bloques de 30, 60, 90 o 120 minutos, máximo 120 minutos por mes.',
      'Con menos de 24 horas de anticipación, las dos horas administrativas se registran como EMERGENCIA con justificación obligatoria.',
      'La vacación a cuenta requiere al menos 24 horas de anticipación y máximo 5 días por gestión.',
      'El medio día para horario estudiantil/docencia permanece bloqueado hasta confirmación de RR. HH. (pendiente #6).',
      `Política de feriado dentro de vacaciones: ${markCalendarPolicyNote(calendarSettings.holidayInVacationRangePolicy)}.`,
    ],
  };
}

export interface AttachmentFileInput {
  fileName: unknown;
  mimeType: unknown;
  content: unknown;
}

export interface ValidatedAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  content: Buffer;
}

const EXTENSIONS_BY_MIME: Record<string, readonly string[]> = {
  'application/pdf': ['pdf'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
};

function hasMagicBytes(mimeType: string, content: Buffer): boolean {
  if (mimeType === 'application/pdf') {
    return content.subarray(0, 5).toString('latin1') === '%PDF-';
  }
  if (mimeType === 'image/png') {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return signature.every((byte, index) => content[index] === byte);
  }
  if (mimeType === 'image/jpeg') {
    return content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
  }
  return false;
}

function hasInvalidFileNameChars(name: string): boolean {
  if (/[\\/:*?"<>|]/.test(name)) {
    return true;
  }
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}

/**
 * Valida nombre, extensión, MIME, tamaño y firma binaria del adjunto.
 * No confía en el Content-Type declarado sin comprobar la firma del archivo.
 */
export function validateAttachmentFile(input: AttachmentFileInput): ValidatedAttachment {
  if (typeof input.fileName !== 'string') {
    throw badRequest('Debe indicar el nombre del archivo (filename)', 'INVALID_ATTACHMENT_NAME');
  }
  const fileName = input.fileName.trim();
  if (
    fileName.length === 0 ||
    fileName.length > 180 ||
    hasInvalidFileNameChars(fileName) ||
    fileName.includes('..')
  ) {
    throw badRequest(
      'El nombre del archivo no es válido (máx. 180 caracteres, sin rutas ni caracteres reservados)',
      'INVALID_ATTACHMENT_NAME',
    );
  }
  const dotIndex = fileName.lastIndexOf('.');
  const extension = dotIndex >= 0 ? fileName.slice(dotIndex + 1).toLowerCase() : '';
  const rawMime = typeof input.mimeType === 'string' ? input.mimeType : '';
  const mimeType = rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
  const allowedExtensions = EXTENSIONS_BY_MIME[mimeType];
  if (!allowedExtensions || !allowedExtensions.includes(extension)) {
    throw badRequest(
      'Tipo de adjunto no permitido: solo PDF, PNG o JPEG y la extensión debe coincidir con el contenido',
      'INVALID_ATTACHMENT_TYPE',
    );
  }
  if (!Buffer.isBuffer(input.content)) {
    throw badRequest('El cuerpo del adjunto debe enviarse como binario', 'INVALID_ATTACHMENT_BODY');
  }
  const content = input.content;
  if (content.length === 0) {
    throw badRequest('El archivo adjunto está vacío', 'EMPTY_ATTACHMENT');
  }
  if (content.length > MAX_ATTACHMENT_BYTES) {
    throw new AppError(
      413,
      'ATTACHMENT_TOO_LARGE',
      `El archivo supera el tamaño máximo permitido (${Math.floor(MAX_ATTACHMENT_BYTES / 1024)} KB).`,
    );
  }
  if (!hasMagicBytes(mimeType, content)) {
    throw badRequest(
      'El contenido del archivo no coincide con el tipo declarado',
      'ATTACHMENT_CONTENT_MISMATCH',
    );
  }
  const sha256 = createHash('sha256').update(content).digest('hex');
  return { fileName, mimeType, sizeBytes: content.length, sha256, content };
}
