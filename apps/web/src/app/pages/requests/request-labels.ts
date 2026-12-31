import type {
  TwoHoursDayMoment,
  VacationDayPortion,
  VacationRequestStatus,
  VacationRequestType,
} from '@rrhh/contracts';

export const VACATION_TYPE_LABELS: Record<VacationRequestType, string> = {
  PERMISO_CON_GOCE: 'Permiso con goce de haberes',
  DOS_HORAS_ADMINISTRATIVAS: 'Dos horas administrativas',
  VACACION_A_CUENTA: 'Vacación a cuenta',
  VACACION_PROGRAMADA: 'Vacación programada',
};

export const VACATION_REQUEST_STATUS_LABELS: Record<VacationRequestStatus, string> = {
  BORRADOR: 'Borrador',
  ELABORADO: 'Elaborado',
  APROBADO: 'Aprobado',
  RECHAZADO: 'Rechazado',
  CONSOLIDADO: 'Consolidado',
  RECHAZADO_RRHH: 'Rechazado por RR. HH.',
};

export type RequestTagSeverity = 'success' | 'secondary' | 'info' | 'warn' | 'danger' | 'contrast';

export const VACATION_REQUEST_STATUS_SEVERITY: Record<VacationRequestStatus, RequestTagSeverity> =
  {
    BORRADOR: 'secondary',
    ELABORADO: 'info',
    APROBADO: 'success',
    RECHAZADO: 'danger',
    CONSOLIDADO: 'success',
    RECHAZADO_RRHH: 'danger',
  };

export const DAY_PORTION_LABELS: Record<VacationDayPortion, string> = {
  DIA_COMPLETO: 'Día completo',
  MEDIO_DIA: 'Medio día',
};

export const DAY_MOMENT_LABELS: Record<TwoHoursDayMoment, string> = {
  INICIO_JORNADA: 'Inicio de jornada',
  MEDIO_JORNADA: 'En medio de la jornada',
  FINAL_JORNADA: 'Final de jornada',
};

export function vacationTypeLabel(type: VacationRequestType): string {
  return VACATION_TYPE_LABELS[type];
}

export function formatMinutesLabel(minutes: number): string {
  const safe = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  const hours = Math.floor(safe / 60);
  const remainder = safe % 60;
  if (hours === 0) {
    return `${remainder} min`;
  }
  if (remainder === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${remainder} min`;
}

export function statusLabel(status: VacationRequestStatus): string {
  return VACATION_REQUEST_STATUS_LABELS[status];
}

/** Acepta VacationRequest o VacationRequestVerification (mismos campos de fechas). */
export function requestDatesLabel(request: {
  startDate: string | null;
  endDate: string | null;
}): string {
  if (!request.startDate) {
    return 'Sin fechas (registro histórico)';
  }
  if (!request.endDate || request.endDate === request.startDate) {
    return request.startDate;
  }
  return `${request.startDate} a ${request.endDate}`;
}

/** Acepta VacationRequest o VacationRequestVerification (mismos campos de cantidad). */
export function requestQuantityLabel(request: {
  minutes: number | null;
  days: string | null;
}): string {
  if (request.minutes !== null) {
    return `${request.minutes} minutos`;
  }
  if (request.days !== null) {
    return `${request.days} día(s)`;
  }
  return 'Sin cantidad';
}
