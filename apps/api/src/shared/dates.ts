import { badRequest } from './errors.js';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDateUtc(value: string, field = 'fecha'): Date {
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    throw badRequest(`El campo ${field} debe tener formato YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw badRequest(`El campo ${field} no es una fecha válida`);
  }
  return date;
}

export function formatDateUtc(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysIso(dateIso: string, days: number): string {
  const date = parseIsoDateUtc(dateIso);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDateUtc(date);
}

export function enumerateDateRange(
  startDate: string,
  endDate: string,
  maxDays = 731,
): string[] {
  const start = parseIsoDateUtc(startDate, 'startDate');
  const end = parseIsoDateUtc(endDate, 'endDate');
  if (end.getTime() < start.getTime()) {
    throw badRequest('La fecha final no puede ser anterior a la fecha inicial', 'INVALID_DATE_RANGE');
  }
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (days > maxDays) {
    throw badRequest(`El rango no puede superar ${maxDays} días`, 'DATE_RANGE_TOO_LONG');
  }
  const dates: string[] = [];
  for (let index = 0; index < days; index += 1) {
    const current = new Date(start.getTime());
    current.setUTCDate(current.getUTCDate() + index);
    dates.push(formatDateUtc(current));
  }
  return dates;
}

/** Día ISO de la semana: 1 = lunes ... 7 = domingo. */
export function isoWeekday(dateIso: string): number {
  const date = parseIsoDateUtc(dateIso);
  const jsDay = date.getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

export function isWeekendIso(dateIso: string): boolean {
  return isoWeekday(dateIso) >= 6;
}

export function todayIsoLocal(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
