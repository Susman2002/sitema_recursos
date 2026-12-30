import type {
  CalendarDay,
  CalendarRangeCheck,
  CalendarRangeHoliday,
  CalendarRangeIssue,
  CalendarRequestType,
  CalendarSettings,
  Holiday,
  HolidayPolicy,
  WorkCalendarYear,
} from '@rrhh/contracts';
import { HOLIDAY_POLICIES } from '@rrhh/contracts';
import type { Pool } from 'pg';
import type { Db } from '../../database/pool.js';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import {
  enumerateDateRange,
  isWeekendIso,
  isoWeekday,
} from '../../shared/dates.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import {
  isRecord,
  optionalString,
  requireArray,
  requireObject,
  requiredBoolean,
  requiredDate,
  requiredEnum,
  requiredString,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';

const REQUEST_TYPES: readonly CalendarRequestType[] = ['PERMISO', 'VACACION'];
const POLICY_KEY = 'holiday_in_vacation_range_policy';

interface CalendarYearRow {
  id: string;
  year: number;
  name: string;
  notes: string | null;
  active: boolean;
  holidays_count: number;
  created_at: Date;
  updated_at: Date;
}

interface HolidayRow {
  id: string;
  calendar_year_id: string;
  year: number;
  date: string;
  name: string;
  is_official: boolean;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ParameterRow {
  key: string;
  value: unknown;
  updated_at: Date;
}

const YEAR_SELECT = `
  SELECT
    wc.id,
    wc.year,
    wc.name,
    wc.notes,
    wc.active,
    COUNT(h.id)::int AS holidays_count,
    wc.created_at,
    wc.updated_at
  FROM work_calendars wc
  LEFT JOIN holidays h ON h.calendar_year_id = wc.id
`;

const HOLIDAY_SELECT = `
  SELECT
    h.id,
    h.calendar_year_id,
    wc.year,
    to_char(h.holiday_date, 'YYYY-MM-DD') AS date,
    h.name,
    h.is_official,
    h.notes,
    h.created_at,
    h.updated_at
  FROM holidays h
  JOIN work_calendars wc ON wc.id = h.calendar_year_id
`;

function mapYear(row: CalendarYearRow): WorkCalendarYear {
  return {
    id: row.id,
    year: row.year,
    name: row.name,
    notes: row.notes,
    active: row.active,
    holidaysCount: row.holidays_count,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapHoliday(row: HolidayRow): Holiday {
  return {
    id: row.id,
    calendarYearId: row.calendar_year_id,
    year: row.year,
    date: row.date,
    name: row.name,
    isOfficial: row.is_official,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function requiredInteger(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw badRequest(`El campo ${field} debe ser un número entero`);
  }
  if (value < min || value > max) {
    throw badRequest(`El campo ${field} debe estar entre ${min} y ${max}`);
  }
  return value;
}

function yearFromDate(date: string): number {
  return Number(date.slice(0, 4));
}

function isHolidayPolicy(value: unknown): value is HolidayPolicy {
  return typeof value === 'string' && (HOLIDAY_POLICIES as readonly string[]).includes(value);
}

export async function loadCalendarSettings(db: Db): Promise<CalendarSettings> {
  const result = await db.query<ParameterRow>(
    `SELECT key, value, updated_at FROM system_parameters WHERE key = $1`,
    [POLICY_KEY],
  );
  const row = result.rows[0];
  const policy = row && isHolidayPolicy(row.value) ? row.value : null;
  const policyNote =
    policy === 'EXCLUIR'
      ? 'Política vigente de feriado dentro de vacaciones: EXCLUIR (el feriado no descuenta saldo).'
      : policy === 'BLOQUEAR'
        ? 'Política vigente de feriado dentro de vacaciones: BLOQUEAR (impide rangos con feriados hábiles).'
        : 'La política de feriado dentro de vacaciones está sin definir; los rangos con feriados hábiles se bloquean.';
  return {
    holidayInVacationRangePolicy: policy,
    holidayPolicyPending: policy === null,
    accrualEngineEnabled: false,
    updatedAt: row ? row.updated_at.toISOString() : null,
    notes: [
      policyNote,
      'El permiso con goce de haberes no se permite en días feriados ni fines de semana.',
      'El motor de devengamiento permanece desactivado (pendiente #2).',
    ],
  };
}

export class CalendarService {
  constructor(private readonly pool: Pool) {}

  async listYears(): Promise<WorkCalendarYear[]> {
    const result = await this.pool.query<CalendarYearRow>(
      `${YEAR_SELECT} GROUP BY wc.id ORDER BY wc.year DESC`,
    );
    return result.rows.map(mapYear);
  }

  private async getYearById(db: Db, id: string): Promise<WorkCalendarYear> {
    const row = await queryOne<CalendarYearRow>(
      db,
      `${YEAR_SELECT} WHERE wc.id = $1 GROUP BY wc.id`,
      [id],
    );
    if (!row) {
      throw notFound('Gestión/año laboral no encontrada', 'CALENDAR_YEAR_NOT_FOUND');
    }
    return mapYear(row);
  }

  async createYear(actorUserId: string, body: unknown): Promise<WorkCalendarYear> {
    const input = requireObject(body);
    const year = requiredInteger(input.year, 'year', 2000, 2200);
    const name = optionalString(input.name, 'name', { max: 150 }) ?? `Gestión ${year}`;
    const notes = optionalString(input.notes, 'notes', { max: 1000 }) ?? null;
    const active =
      input.active !== undefined ? requiredBoolean(input.active, 'active') : true;
    try {
      const id = await withTransaction(this.pool, async (client) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO work_calendars (year, name, notes, active, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $5)
           RETURNING id`,
          [year, name, notes, active, actorUserId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear la gestión laboral');
        }
        await recordAudit(client, {
          actorUserId,
          action: 'calendar.year.create',
          entityType: 'work_calendar',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: { year, active },
        });
        return newId;
      });
      return this.getYearById(this.pool, id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('Ya existe una gestión laboral para ese año', 'CALENDAR_YEAR_EXISTS');
      }
      throw error;
    }
  }

  async updateYear(actorUserId: string, id: string, body: unknown): Promise<WorkCalendarYear> {
    const input = requireObject(body);
    const current = await this.getYearById(this.pool, id);
    const name =
      input.name !== undefined ? requiredString(input.name, 'name', { max: 150 }) : undefined;
    const notes =
      input.notes !== undefined
        ? optionalString(input.notes, 'notes', { max: 1000 })
        : undefined;
    const active =
      input.active !== undefined ? requiredBoolean(input.active, 'active') : undefined;
    if (name === undefined && notes === undefined && active === undefined) {
      throw badRequest('Debe indicar al menos un campo a actualizar');
    }
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE work_calendars
         SET name = $1, notes = $2, active = $3, updated_at = now(), updated_by = $4
         WHERE id = $5`,
        [
          name ?? current.name,
          notes !== undefined ? notes : current.notes,
          active ?? current.active,
          actorUserId,
          id,
        ],
      );
      await recordAudit(client, {
        actorUserId,
        action: 'calendar.year.update',
        entityType: 'work_calendar',
        entityId: id,
        outcome: 'SUCCESS',
        detail: { fields: [name !== undefined ? 'name' : null, notes !== undefined ? 'notes' : null, active !== undefined ? 'active' : null].filter(Boolean) },
      });
    });
    return this.getYearById(this.pool, id);
  }

  async listHolidays(year?: unknown): Promise<Holiday[]> {
    if (year === undefined || year === null || year === '') {
      const result = await this.pool.query<HolidayRow>(
        `${HOLIDAY_SELECT} ORDER BY h.holiday_date ASC`,
      );
      return result.rows.map(mapHoliday);
    }
    const parsedYear = requiredInteger(Number(year), 'year', 2000, 2200);
    const result = await this.pool.query<HolidayRow>(
      `${HOLIDAY_SELECT} WHERE wc.year = $1 ORDER BY h.holiday_date ASC`,
      [parsedYear],
    );
    return result.rows.map(mapHoliday);
  }

  private async getHolidayById(db: Db, id: string): Promise<Holiday> {
    const row = await queryOne<HolidayRow>(db, `${HOLIDAY_SELECT} WHERE h.id = $1`, [id]);
    if (!row) {
      throw notFound('Feriado no encontrado', 'HOLIDAY_NOT_FOUND');
    }
    return mapHoliday(row);
  }

  async createHoliday(actorUserId: string, body: unknown): Promise<Holiday> {
    const input = requireObject(body);
    const year = requiredInteger(input.year, 'year', 2000, 2200);
    const date = requiredDate(input.date, 'date');
    if (yearFromDate(date) !== year) {
      throw badRequest('La fecha del feriado debe pertenecer al año indicado', 'HOLIDAY_YEAR_MISMATCH');
    }
    const name = requiredString(input.name, 'name', { min: 2, max: 150 });
    const isOfficial =
      input.isOfficial !== undefined ? requiredBoolean(input.isOfficial, 'isOfficial') : false;
    const notes = optionalString(input.notes, 'notes', { max: 500 }) ?? null;
    try {
      const id = await withTransaction(this.pool, async (client) => {
        const calendarYear = await queryOne<{ id: string; active: boolean }>(
          client,
          'SELECT id, active FROM work_calendars WHERE year = $1',
          [year],
        );
        if (!calendarYear) {
          throw badRequest('La gestión/año laboral indicada no existe', 'CALENDAR_YEAR_NOT_FOUND');
        }
        const existing = await queryOne<{ id: string }>(
          client,
          'SELECT id FROM holidays WHERE holiday_date = $1',
          [date],
        );
        if (existing) {
          throw conflict('Ya existe un feriado registrado en esa fecha', 'HOLIDAY_EXISTS');
        }
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO holidays (
             calendar_year_id, holiday_date, name, is_official, notes, created_by, updated_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $6)
           RETURNING id`,
          [calendarYear.id, date, name, isOfficial, notes, actorUserId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear el feriado');
        }
        await recordAudit(client, {
          actorUserId,
          action: 'holiday.create',
          entityType: 'holiday',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: { year, date, isOfficial },
        });
        return newId;
      });
      return this.getHolidayById(this.pool, id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('Ya existe un feriado registrado en esa fecha', 'HOLIDAY_EXISTS');
      }
      throw error;
    }
  }

  async updateHoliday(actorUserId: string, id: string, body: unknown): Promise<Holiday> {
    const input = requireObject(body);
    const current = await this.getHolidayById(this.pool, id);
    const date = input.date !== undefined ? requiredDate(input.date, 'date') : undefined;
    if (date !== undefined && yearFromDate(date) !== current.year) {
      throw badRequest(
        'La fecha del feriado debe permanecer en el mismo año laboral',
        'HOLIDAY_YEAR_MISMATCH',
      );
    }
    const name =
      input.name !== undefined
        ? requiredString(input.name, 'name', { min: 2, max: 150 })
        : undefined;
    const isOfficial =
      input.isOfficial !== undefined ? requiredBoolean(input.isOfficial, 'isOfficial') : undefined;
    const notes =
      input.notes !== undefined ? optionalString(input.notes, 'notes', { max: 500 }) : undefined;
    if (date === undefined && name === undefined && isOfficial === undefined && notes === undefined) {
      throw badRequest('Debe indicar al menos un campo a actualizar');
    }
    try {
      await withTransaction(this.pool, async (client) => {
        const duplicate = date
          ? await queryOne<{ id: string }>(
              client,
              'SELECT id FROM holidays WHERE holiday_date = $1 AND id <> $2',
              [date, id],
            )
          : null;
        if (duplicate) {
          throw conflict('Ya existe un feriado registrado en esa fecha', 'HOLIDAY_EXISTS');
        }
        await client.query(
          `UPDATE holidays
           SET holiday_date = $1, name = $2, is_official = $3, notes = $4,
               updated_at = now(), updated_by = $5
           WHERE id = $6`,
          [
            date ?? current.date,
            name ?? current.name,
            isOfficial ?? current.isOfficial,
            notes !== undefined ? notes : current.notes,
            actorUserId,
            id,
          ],
        );
        await recordAudit(client, {
          actorUserId,
          action: 'holiday.update',
          entityType: 'holiday',
          entityId: id,
          outcome: 'SUCCESS',
          detail: { year: current.year, fields: [date ? 'date' : null, name ? 'name' : null, isOfficial !== undefined ? 'isOfficial' : null, notes !== undefined ? 'notes' : null].filter(Boolean) },
        });
      });
      return this.getHolidayById(this.pool, id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('Ya existe un feriado registrado en esa fecha', 'HOLIDAY_EXISTS');
      }
      throw error;
    }
  }

  async deleteHoliday(actorUserId: string, id: string): Promise<void> {
    const current = await this.getHolidayById(this.pool, id);
    await withTransaction(this.pool, async (client) => {
      await client.query('DELETE FROM holidays WHERE id = $1', [id]);
      await recordAudit(client, {
        actorUserId,
        action: 'holiday.delete',
        entityType: 'holiday',
        entityId: id,
        outcome: 'SUCCESS',
        detail: { year: current.year, date: current.date },
      });
    });
  }

  async importHolidays(actorUserId: string, body: unknown): Promise<Holiday[]> {
    const input = requireObject(body);
    const year = requiredInteger(input.year, 'year', 2000, 2200);
    const sourceReference = requiredString(input.sourceReference, 'sourceReference', {
      min: 3,
      max: 300,
    });
    const replaceExisting =
      input.replaceExisting !== undefined
        ? requiredBoolean(input.replaceExisting, 'replaceExisting')
        : false;
    const rawHolidays = requireArray(input.holidays, 'holidays');
    if (rawHolidays.length < 1 || rawHolidays.length > 500) {
      throw badRequest('La importación debe incluir entre 1 y 500 feriados');
    }
    const seenDates = new Set<string>();
    const holidays = rawHolidays.map((item, index) => {
      if (!isRecord(item)) {
        throw badRequest(`holidays[${index}] debe ser un objeto JSON`);
      }
      const date = requiredDate(item.date, `holidays[${index}].date`);
      if (yearFromDate(date) !== year) {
        throw badRequest(
          `holidays[${index}].date no pertenece al año ${year}`,
          'HOLIDAY_YEAR_MISMATCH',
        );
      }
      if (seenDates.has(date)) {
        throw badRequest(
          `La fecha ${date} está duplicada en la importación`,
          'HOLIDAY_IMPORT_DUPLICATED',
        );
      }
      seenDates.add(date);
      const name = requiredString(item.name, `holidays[${index}].name`, { min: 2, max: 150 });
      const isOfficial =
        item.isOfficial !== undefined ? requiredBoolean(item.isOfficial, `holidays[${index}].isOfficial`) : false;
      return { date, name, isOfficial };
    });

    await withTransaction(this.pool, async (client) => {
      const calendarYear = await queryOne<{ id: string }>(
        client,
        'SELECT id FROM work_calendars WHERE year = $1 FOR UPDATE',
        [year],
      );
      if (!calendarYear) {
        throw badRequest('La gestión/año laboral indicada no existe', 'CALENDAR_YEAR_NOT_FOUND');
      }
      if (!replaceExisting) {
        const existing = await client.query<{ holiday_date: string }>(
          `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date
           FROM holidays
           WHERE calendar_year_id = $1 AND holiday_date = ANY($2::date[])`,
          [calendarYear.id, holidays.map((holiday) => holiday.date)],
        );
        if (existing.rowCount && existing.rowCount > 0) {
          throw conflict(
            'La importación contiene fechas que ya existen; use replaceExisting=true o edite el calendario',
            'HOLIDAY_EXISTS',
          );
        }
      } else {
        await client.query('DELETE FROM holidays WHERE calendar_year_id = $1', [calendarYear.id]);
      }
      for (const holiday of holidays) {
        await client.query(
          `INSERT INTO holidays (
             calendar_year_id, holiday_date, name, is_official, created_by, updated_by
           )
           VALUES ($1, $2, $3, $4, $5, $5)`,
          [calendarYear.id, holiday.date, holiday.name, holiday.isOfficial, actorUserId],
        );
      }
      await recordAudit(client, {
        actorUserId,
        action: 'holiday.import',
        entityType: 'work_calendar',
        entityId: calendarYear.id,
        outcome: 'SUCCESS',
        detail: {
          year,
          importedCount: holidays.length,
          replaceExisting,
          sourceReference,
        },
      });
    });
    return this.listHolidays(year);
  }

  async getDay(dateInput: unknown): Promise<CalendarDay> {
    const date = requiredDate(dateInput, 'date');
    const year = yearFromDate(date);
    const [yearRow, holidayRow] = await Promise.all([
      queryOne<{ id: string; active: boolean }>(
        this.pool,
        'SELECT id, active FROM work_calendars WHERE year = $1',
        [year],
      ),
      queryOne<HolidayRow>(this.pool, `${HOLIDAY_SELECT} WHERE h.holiday_date = $1`, [date]),
    ]);
    const isWeekend = isWeekendIso(date);
    const holiday = holidayRow ? mapHoliday(holidayRow) : null;
    let warning: string | null = null;
    if (!yearRow) {
      warning = `El año laboral ${year} no está registrado en el calendario institucional.`;
    } else if (!yearRow.active) {
      warning = `El año laboral ${year} está inactivo.`;
    }
    return {
      date,
      year,
      calendarYearExists: Boolean(yearRow),
      dayOfWeek: isoWeekday(date),
      isWeekend,
      isHoliday: holiday !== null,
      holiday,
      isBusinessDay: !isWeekend && holiday === null,
      warning,
    };
  }

  async getSettings(): Promise<CalendarSettings> {
    return loadCalendarSettings(this.pool);
  }

  async updateSettings(actorUserId: string, body: unknown): Promise<CalendarSettings> {
    const input = requireObject(body);
    if (!Object.prototype.hasOwnProperty.call(input, 'holidayInVacationRangePolicy')) {
      throw badRequest(
        'Debe indicar el campo holidayInVacationRangePolicy (EXCLUIR, BLOQUEAR o null)',
      );
    }
    const rawPolicy = input.holidayInVacationRangePolicy;
    if (rawPolicy !== null && !isHolidayPolicy(rawPolicy)) {
      throw badRequest(
        'holidayInVacationRangePolicy debe ser EXCLUIR, BLOQUEAR o null',
        'INVALID_HOLIDAY_POLICY',
      );
    }
    const policy = rawPolicy as HolidayPolicy | null;
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE system_parameters
         SET value = $1::jsonb, updated_at = now(), updated_by = $2
         WHERE key = $3`,
        [JSON.stringify(policy), actorUserId, POLICY_KEY],
      );
      await recordAudit(client, {
        actorUserId,
        action: 'calendar.settings.update',
        entityType: 'system_parameter',
        entityId: null,
        outcome: 'SUCCESS',
        detail: { key: POLICY_KEY, holidayInVacationRangePolicy: policy },
      });
    });
    return this.getSettings();
  }

  async checkRange(
    startDateInput: unknown,
    endDateInput: unknown,
    requestTypeInput: unknown,
  ): Promise<CalendarRangeCheck> {
    return checkRangeWithDb(this.pool, startDateInput, endDateInput, requestTypeInput);
  }
}

export async function checkRangeWithDb(
  db: Db,
  startDateInput: unknown,
  endDateInput: unknown,
  requestTypeInput: unknown,
): Promise<CalendarRangeCheck> {
    const startDate = requiredDate(startDateInput, 'startDate');
    const endDate = requiredDate(endDateInput, 'endDate');
    const requestType = requiredEnum(requestTypeInput, 'requestType', REQUEST_TYPES);
    const dates = enumerateDateRange(startDate, endDate, 366);
    const startYear = yearFromDate(startDate);
    const endYear = yearFromDate(endDate);
    const calendarYears = await db.query<{ year: number; active: boolean }>(
      `SELECT year, active FROM work_calendars WHERE year BETWEEN $1 AND $2`,
      [startYear, endYear],
    );
    const activeYears = new Set(
      calendarYears.rows.filter((row) => row.active).map((row) => row.year),
    );
    const existingYears = new Set(calendarYears.rows.map((row) => row.year));
    const errors: CalendarRangeIssue[] = [];
    for (let year = startYear; year <= endYear; year += 1) {
      if (!existingYears.has(year)) {
        errors.push({
          code: 'CALENDAR_YEAR_NOT_CONFIGURED',
          message: `El año laboral ${year} no está registrado en el calendario institucional.`,
        });
      } else if (!activeYears.has(year)) {
        errors.push({
          code: 'CALENDAR_YEAR_INACTIVE',
          message: `El año laboral ${year} está inactivo.`,
        });
      }
    }

    const [holidaysResult, settings] = await Promise.all([
      db.query<HolidayRow>(
        `${HOLIDAY_SELECT} WHERE h.holiday_date BETWEEN $1 AND $2 ORDER BY h.holiday_date ASC`,
        [startDate, endDate],
      ),
      loadCalendarSettings(db),
    ]);
    const holidayByDate = new Map<string, Holiday>();
    for (const row of holidaysResult.rows) {
      holidayByDate.set(row.date, mapHoliday(row));
    }
    const policy = settings.holidayInVacationRangePolicy;

    let weekdays = 0;
    let holidayWeekdays = 0;
    const holidaysInRange: CalendarRangeHoliday[] = [];

    for (const date of dates) {
      if (isWeekendIso(date)) {
        if (requestType === 'PERMISO') {
          errors.push({
            code: 'WEEKEND_NOT_ALLOWED',
            message: `El ${date} es fin de semana y no es día hábil para un permiso.`,
            date,
          });
        }
        continue;
      }
      weekdays += 1;
      const holiday = holidayByDate.get(date);
      if (holiday) {
        holidayWeekdays += 1;
        holidaysInRange.push({
          date: holiday.date,
          name: holiday.name,
          isOfficial: holiday.isOfficial,
        });
        if (requestType === 'PERMISO') {
          errors.push({
            code: 'HOLIDAY_NOT_ALLOWED',
            message: `El ${date} es feriado (${holiday.name}); no se permite solicitar permiso.`,
            date,
          });
        }
      }
    }

    if (requestType === 'PERMISO') {
      return {
        startDate,
        endDate,
        requestType,
        valid: errors.length === 0,
        totalCalendarDays: dates.length,
        weekdays,
        holidayWeekdays,
        holidays: holidaysInRange,
        effectiveDays: Math.max(0, weekdays - holidayWeekdays),
        policy,
        policyApplied: 'NOT_APPLICABLE',
        errors,
      };
    }

    if (holidayWeekdays === 0) {
      return {
        startDate,
        endDate,
        requestType,
        valid: errors.length === 0,
        totalCalendarDays: dates.length,
        weekdays,
        holidayWeekdays,
        holidays: holidaysInRange,
        effectiveDays: weekdays,
        policy,
        policyApplied: 'NOT_APPLICABLE',
        errors,
      };
    }

    if (policy === 'EXCLUIR') {
      const effectiveDays = Math.max(0, weekdays - holidayWeekdays);
      if (effectiveDays === 0) {
        errors.push({
          code: 'NO_BUSINESS_DAYS',
          message: 'El rango no contiene días laborables efectivos después de excluir feriados.',
        });
      }
      return {
        startDate,
        endDate,
        requestType,
        valid: errors.length === 0,
        totalCalendarDays: dates.length,
        weekdays,
        holidayWeekdays,
        holidays: holidaysInRange,
        effectiveDays,
        policy,
        policyApplied: 'EXCLUIR',
        errors,
      };
    }

    if (policy === 'BLOQUEAR') {
      errors.push({
        code: 'HOLIDAY_IN_RANGE_BLOCKED',
        message: `El rango contiene feriado(s) hábil(es) y la política vigente es BLOQUEAR (${holidaysInRange.map((item) => item.date).join(', ')}).`,
        date: holidaysInRange[0]?.date,
      });
      return {
        startDate,
        endDate,
        requestType,
        valid: false,
        totalCalendarDays: dates.length,
        weekdays,
        holidayWeekdays,
        holidays: holidaysInRange,
        effectiveDays: 0,
        policy,
        policyApplied: 'BLOQUEAR',
        errors,
      };
    }

    errors.push({
      code: 'HOLIDAY_POLICY_UNDEFINED',
      message:
        'La política de feriado dentro de un rango de vacaciones no está definida; el rango se bloquea.',
      date: holidaysInRange[0]?.date,
    });
    return {
      startDate,
      endDate,
      requestType,
      valid: false,
      totalCalendarDays: dates.length,
      weekdays,
      holidayWeekdays,
      holidays: holidaysInRange,
      effectiveDays: 0,
      policy: null,
      policyApplied: 'UNDEFINED',
      errors,
    };
}
