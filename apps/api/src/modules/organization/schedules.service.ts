import type {
  EmployeeScheduleAssignment,
  ScheduleSegment,
  ScheduleSegmentInput,
  ScheduleSegmentType,
  ScheduleType,
  WorkSchedule,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import type { Db } from '../../database/pool.js';
import { isUniqueViolation, queryOne, withTransaction } from '../../database/pool.js';
import { addDaysIso } from '../../shared/dates.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import {
  optionalDate,
  optionalString,
  requireArray,
  requireObject,
  requiredBoolean,
  requiredDate,
  requiredEnum,
  requiredString,
  requiredUuid,
  isRecord,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';

const SCHEDULE_TYPE_VALUES: readonly ScheduleType[] = [
  'CONTINUO',
  'DISCONTINUO',
  'LACTANCIA',
  'ESTUDIANTIL_DOCENCIA',
];
const SEGMENT_TYPE_VALUES: readonly ScheduleSegmentType[] = ['JORNADA', 'CLASES', 'DESCANSO'];
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,29}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const HALF_DAY_PENDING_REASON =
  'Medio día para horario estudiantil/docencia pendiente de confirmación por RR. HH. (pendiente #6).';

interface ScheduleRow {
  id: string;
  code: string;
  name: string;
  schedule_type: ScheduleType;
  description: string | null;
  break_minutes: number | null;
  class_minutes: number | null;
  replacement_minutes: number | null;
  mark_tolerance_minutes: number | null;
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

interface SegmentRow {
  id: string;
  schedule_id: string;
  segment_type: ScheduleSegmentType;
  label: string;
  start_time: string;
  end_time: string;
  sort_order: number;
}

interface AssignmentRow {
  id: string;
  employee_id: string;
  employee_name: string;
  institutional_id: string;
  schedule_id: string;
  schedule_code: string;
  schedule_name: string;
  schedule_type: ScheduleType;
  valid_from: string;
  valid_to: string | null;
  notes: string | null;
  created_at: Date;
}

interface PreparedSegment {
  segmentType: ScheduleSegmentType;
  label: string;
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  durationMinutes: number;
}

interface PreparedConfig {
  scheduleType: ScheduleType;
  breakMinutes: number | null;
  classMinutes: number | null;
  replacementMinutes: number | null;
  markToleranceMinutes: number | null;
  segments: PreparedSegment[];
}

const SCHEDULE_COLUMNS = `
  id, code, name, schedule_type, description, break_minutes, class_minutes,
  replacement_minutes, mark_tolerance_minutes, active, created_at, updated_at
`;

const SEGMENT_SELECT = `
  SELECT id, schedule_id, segment_type, label,
         to_char(start_time, 'HH24:MI') AS start_time,
         to_char(end_time, 'HH24:MI') AS end_time,
         sort_order
  FROM schedule_segments
`;

const ASSIGNMENT_SELECT = `
  SELECT
    esa.id,
    esa.employee_id,
    e.first_name || ' ' || e.last_name AS employee_name,
    e.institutional_id,
    esa.schedule_id,
    ws.code AS schedule_code,
    ws.name AS schedule_name,
    ws.schedule_type,
    to_char(esa.valid_from, 'YYYY-MM-DD') AS valid_from,
    CASE WHEN esa.valid_to IS NULL THEN NULL ELSE to_char(esa.valid_to, 'YYYY-MM-DD') END AS valid_to,
    esa.notes,
    esa.created_at
  FROM employee_schedule_assignments esa
  JOIN employees e ON e.id = esa.employee_id
  JOIN work_schedules ws ON ws.id = esa.schedule_id
`;

function parseTimeToMinutes(value: unknown, field: string): number {
  if (typeof value !== 'string' || !TIME_PATTERN.test(value.trim())) {
    throw badRequest(`El campo ${field} debe tener formato HH:MM`);
  }
  const [hours = '0', minutes = '0'] = value.trim().split(':');
  return Number(hours) * 60 + Number(minutes);
}

function minutesToTime(totalMinutes: number): string {
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function optionalInteger(
  value: unknown,
  field: string,
  options: { min?: number; max?: number; allowNull?: boolean } = {},
): number | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    if (options.allowNull === false) {
      throw badRequest(`El campo ${field} no puede ser nulo`);
    }
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw badRequest(`El campo ${field} debe ser un número entero`);
  }
  const min = options.min ?? 0;
  const max = options.max ?? 1440;
  if (value < min || value > max) {
    throw badRequest(`El campo ${field} debe estar entre ${min} y ${max}`);
  }
  return value;
}

function parseCode(value: unknown): string {
  const code = requiredString(value, 'code', { max: 30 }).toUpperCase();
  if (!CODE_PATTERN.test(code)) {
    throw badRequest(
      'El código de horario debe contener solo letras mayúsculas, números, guion o guion bajo (máx. 30)',
    );
  }
  return code;
}

function prepareSegments(value: unknown): PreparedSegment[] {
  const rawSegments = requireArray(value, 'segments');
  if (rawSegments.length === 0) {
    throw badRequest('Debe definir al menos un segmento de horario');
  }
  if (rawSegments.length > 12) {
    throw badRequest('El horario no puede tener más de 12 segmentos');
  }
  const prepared = rawSegments.map((item, index) => {
    if (!isRecord(item)) {
      throw badRequest(`El segmento ${index + 1} debe ser un objeto JSON`);
    }
    const input = item as unknown as ScheduleSegmentInput;
    const segmentType = requiredEnum(input.segmentType, `segments[${index}].segmentType`, SEGMENT_TYPE_VALUES);
    const labelRaw = optionalString(input.label, `segments[${index}].label`, { max: 100 });
    const label = labelRaw && labelRaw.length > 0 ? labelRaw : segmentType;
    const startMinutes = parseTimeToMinutes(input.startTime, `segments[${index}].startTime`);
    const endMinutes = parseTimeToMinutes(input.endTime, `segments[${index}].endTime`);
    if (endMinutes <= startMinutes) {
      throw badRequest(`El segmento ${index + 1} debe terminar después de su hora de inicio`);
    }
    return {
      segmentType,
      label,
      startTime: minutesToTime(startMinutes),
      endTime: minutesToTime(endMinutes),
      startMinutes,
      endMinutes,
      durationMinutes: endMinutes - startMinutes,
    };
  });

  const sorted = [...prepared].sort(
    (a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes,
  );
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (previous && current && current.startMinutes < previous.endMinutes) {
      throw badRequest('Los segmentos del horario no pueden superponerse', 'SCHEDULE_SEGMENT_OVERLAP');
    }
  }
  return sorted;
}

function prepareConfig(input: {
  scheduleType: ScheduleType;
  breakMinutes?: number | null;
  classMinutes?: number | null;
  replacementMinutes?: number | null;
  markToleranceMinutes?: number | null;
  segments: unknown;
}): PreparedConfig {
  const segments = prepareSegments(input.segments);
  const workSegments = segments.filter((segment) => segment.segmentType === 'JORNADA');
  const classSegments = segments.filter((segment) => segment.segmentType === 'CLASES');
  const workMinutes = workSegments.reduce((total, segment) => total + segment.durationMinutes, 0);

  if (input.scheduleType === 'CONTINUO') {
    if (workSegments.length !== 1 || segments.some((segment) => segment.segmentType !== 'JORNADA')) {
      throw badRequest(
        'El horario continuo debe tener un único segmento JORNADA que incluya el refrigerio',
        'SCHEDULE_INVALID_STRUCTURE',
      );
    }
    if (workMinutes !== 480) {
      throw badRequest(
        'El horario continuo debe sumar 480 minutos (8 horas) de intervalo',
        'SCHEDULE_INVALID_DURATION',
      );
    }
    return {
      scheduleType: input.scheduleType,
      breakMinutes: null,
      classMinutes: null,
      replacementMinutes: null,
      markToleranceMinutes: input.markToleranceMinutes ?? 5,
      segments,
    };
  }

  if (input.scheduleType === 'DISCONTINUO') {
    if (
      workSegments.length < 2 ||
      segments.some(
        (segment) => segment.segmentType !== 'JORNADA' && segment.segmentType !== 'DESCANSO',
      )
    ) {
      throw badRequest(
        'El horario discontinuo debe tener al menos dos segmentos JORNADA (y descansos opcionales)',
        'SCHEDULE_INVALID_STRUCTURE',
      );
    }
    if (workMinutes !== 480) {
      throw badRequest(
        'El horario discontinuo debe sumar 480 minutos (8 horas) de jornada',
        'SCHEDULE_INVALID_DURATION',
      );
    }
    const breakMinutes = input.breakMinutes ?? 120;
    for (let index = 1; index < workSegments.length; index += 1) {
      const previous = workSegments[index - 1];
      const current = workSegments[index];
      if (previous && current && current.startMinutes - previous.endMinutes < breakMinutes) {
        throw badRequest(
          `El descanso entre turnos discontinuos debe ser de al menos ${breakMinutes} minutos`,
          'SCHEDULE_BREAK_TOO_SHORT',
        );
      }
    }
    return {
      scheduleType: input.scheduleType,
      breakMinutes,
      classMinutes: null,
      replacementMinutes: null,
      markToleranceMinutes: input.markToleranceMinutes ?? 5,
      segments,
    };
  }

  if (input.scheduleType === 'LACTANCIA') {
    if (workSegments.length < 1 || segments.some((segment) => segment.segmentType !== 'JORNADA')) {
      throw badRequest(
        'El horario de lactancia solo admite segmentos JORNADA',
        'SCHEDULE_INVALID_STRUCTURE',
      );
    }
    if (workMinutes !== 420) {
      throw badRequest(
        'El horario de lactancia debe sumar 420 minutos (7 horas efectivas)',
        'SCHEDULE_INVALID_DURATION',
      );
    }
    return {
      scheduleType: input.scheduleType,
      breakMinutes: null,
      classMinutes: null,
      replacementMinutes: null,
      markToleranceMinutes: input.markToleranceMinutes ?? 5,
      segments,
    };
  }

  // ESTUDIANTIL_DOCENCIA: franjas de clases y trabajo configurables; medio día pendiente (#6).
  if (classSegments.length < 1 || workSegments.length < 1) {
    throw badRequest(
      'El horario estudiantil/docencia requiere al menos un segmento CLASES y uno JORNADA',
      'SCHEDULE_INVALID_STRUCTURE',
    );
  }
  const classMinutesFromSegments = classSegments.reduce(
    (total, segment) => total + segment.durationMinutes,
    0,
  );
  const classMinutes = input.classMinutes ?? classMinutesFromSegments;
  if (classMinutes !== classMinutesFromSegments) {
    throw badRequest(
      'La duración configurada de clases debe coincidir con la suma de los segmentos CLASES',
      'SCHEDULE_CLASS_MINUTES_MISMATCH',
    );
  }
  return {
    scheduleType: input.scheduleType,
    breakMinutes: null,
    classMinutes,
    replacementMinutes: input.replacementMinutes ?? 60,
    markToleranceMinutes: input.markToleranceMinutes ?? 5,
    segments,
  };
}

function calculateScheduleHours(
  scheduleType: ScheduleType,
  segments: ScheduleSegment[],
): Pick<WorkSchedule, 'workMinutes' | 'halfDayMinutes' | 'halfDayEnabled' | 'halfDayReason'> {
  const workMinutes = segments
    .filter((segment) => segment.segmentType === 'JORNADA')
    .reduce((total, segment) => total + segment.durationMinutes, 0);
  if (scheduleType === 'ESTUDIANTIL_DOCENCIA') {
    return {
      workMinutes,
      halfDayMinutes: null,
      halfDayEnabled: false,
      halfDayReason: HALF_DAY_PENDING_REASON,
    };
  }
  return {
    workMinutes,
    halfDayMinutes: workMinutes / 2,
    halfDayEnabled: true,
    halfDayReason: null,
  };
}

function mapSegment(row: SegmentRow): ScheduleSegment {
  const [startHours = '0', startMinutes = '0'] = row.start_time.split(':');
  const [endHours = '0', endMinutes = '0'] = row.end_time.split(':');
  const durationMinutes =
    Number(endHours) * 60 + Number(endMinutes) - (Number(startHours) * 60 + Number(startMinutes));
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    segmentType: row.segment_type,
    label: row.label,
    startTime: row.start_time,
    endTime: row.end_time,
    sortOrder: row.sort_order,
    durationMinutes,
  };
}

function mapSchedule(row: ScheduleRow, segments: ScheduleSegment[]): WorkSchedule {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    scheduleType: row.schedule_type,
    description: row.description,
    breakMinutes: row.break_minutes,
    classMinutes: row.class_minutes,
    replacementMinutes: row.replacement_minutes,
    markToleranceMinutes: row.mark_tolerance_minutes,
    active: row.active,
    ...calculateScheduleHours(row.schedule_type, segments),
    segments,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapAssignment(row: AssignmentRow): EmployeeScheduleAssignment {
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    institutionalId: row.institutional_id,
    scheduleId: row.schedule_id,
    scheduleCode: row.schedule_code,
    scheduleName: row.schedule_name,
    scheduleType: row.schedule_type,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
  };
}

async function loadSegments(db: Db, scheduleIds?: string[]): Promise<Map<string, ScheduleSegment[]>> {
  const result =
    scheduleIds && scheduleIds.length > 0
      ? await db.query<SegmentRow>(
          `${SEGMENT_SELECT} WHERE schedule_id = ANY($1::uuid[]) ORDER BY schedule_id, sort_order`,
          [scheduleIds],
        )
      : await db.query<SegmentRow>(`${SEGMENT_SELECT} ORDER BY schedule_id, sort_order`);
  const map = new Map<string, ScheduleSegment[]>();
  for (const row of result.rows) {
    const list = map.get(row.schedule_id) ?? [];
    list.push(mapSegment(row));
    map.set(row.schedule_id, list);
  }
  return map;
}

/** Horario vigente del funcionario para una fecha determinada (o null si no tiene asignación). */
export async function findEffectiveScheduleForEmployee(
  db: Db,
  employeeId: string,
  date: string,
): Promise<WorkSchedule | null> {
  const row = await queryOne<ScheduleRow>(
    db,
    `SELECT ws.id, ws.code, ws.name, ws.schedule_type, ws.description, ws.break_minutes,
            ws.class_minutes, ws.replacement_minutes, ws.mark_tolerance_minutes, ws.active,
            ws.created_at, ws.updated_at
     FROM employee_schedule_assignments esa
     JOIN work_schedules ws ON ws.id = esa.schedule_id
     WHERE esa.employee_id = $1
       AND esa.valid_from <= $2::date
       AND (esa.valid_to IS NULL OR esa.valid_to >= $2::date)
       AND ws.active = true
     ORDER BY esa.valid_from DESC, esa.created_at DESC
     LIMIT 1`,
    [employeeId, date],
  );
  if (!row) {
    return null;
  }
  const segments = await loadSegments(db, [row.id]);
  return mapSchedule(row, segments.get(row.id) ?? []);
}

export class SchedulesService {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<WorkSchedule[]> {
    const result = await this.pool.query<ScheduleRow>(
      `SELECT ${SCHEDULE_COLUMNS} FROM work_schedules ORDER BY code ASC`,
    );
    const segmentsBySchedule = await loadSegments(this.pool);
    return result.rows.map((row) => mapSchedule(row, segmentsBySchedule.get(row.id) ?? []));
  }

  private async getByIdWithDb(db: Db, id: string): Promise<WorkSchedule> {
    const row = await queryOne<ScheduleRow>(
      db,
      `SELECT ${SCHEDULE_COLUMNS} FROM work_schedules WHERE id = $1`,
      [id],
    );
    if (!row) {
      throw notFound('Tipo de horario no encontrado', 'SCHEDULE_NOT_FOUND');
    }
    const segmentRows = await db.query<SegmentRow>(
      `${SEGMENT_SELECT} WHERE schedule_id = $1 ORDER BY sort_order`,
      [id],
    );
    return mapSchedule(row, segmentRows.rows.map(mapSegment));
  }

  async getById(id: string): Promise<WorkSchedule> {
    return this.getByIdWithDb(this.pool, id);
  }

  async create(actorUserId: string, body: unknown): Promise<WorkSchedule> {
    const input = requireObject(body);
    const code = parseCode(input.code);
    const name = requiredString(input.name, 'name', { max: 150 });
    const scheduleType = requiredEnum(input.scheduleType, 'scheduleType', SCHEDULE_TYPE_VALUES);
    const description = optionalString(input.description, 'description', { max: 500 }) ?? null;
    const breakMinutes = optionalInteger(input.breakMinutes, 'breakMinutes', { max: 480 }) ?? null;
    const classMinutes = optionalInteger(input.classMinutes, 'classMinutes', {
      min: 1,
      max: 720,
    });
    const replacementMinutes =
      optionalInteger(input.replacementMinutes, 'replacementMinutes', { max: 720 }) ?? null;
    const markToleranceMinutes =
      optionalInteger(input.markToleranceMinutes, 'markToleranceMinutes', { max: 120 }) ?? null;
    const active =
      input.active !== undefined ? requiredBoolean(input.active, 'active') : true;

    const config = prepareConfig({
      scheduleType,
      breakMinutes,
      classMinutes: classMinutes ?? null,
      replacementMinutes,
      markToleranceMinutes,
      segments: input.segments,
    });

    try {
      const id = await withTransaction(this.pool, async (client) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO work_schedules (
             code, name, schedule_type, description, break_minutes, class_minutes,
             replacement_minutes, mark_tolerance_minutes, active, created_by, updated_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
           RETURNING id`,
          [
            code,
            name,
            config.scheduleType,
            description,
            config.breakMinutes,
            config.classMinutes,
            config.replacementMinutes,
            config.markToleranceMinutes,
            active,
            actorUserId,
          ],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear el horario');
        }
        await this.insertSegments(client, newId, config.segments);
        await recordAudit(client, {
          actorUserId,
          action: 'schedule.create',
          entityType: 'work_schedule',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: { scheduleType: config.scheduleType, segmentCount: config.segments.length },
        });
        return newId;
      });
      return this.getById(id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('Ya existe un tipo de horario con ese código', 'SCHEDULE_CODE_EXISTS');
      }
      throw error;
    }
  }

  async update(actorUserId: string, id: string, body: unknown): Promise<WorkSchedule> {
    const input = requireObject(body);
    const current = await this.getById(id);
    const currentRow = await queryOne<ScheduleRow>(
      this.pool,
      `SELECT ${SCHEDULE_COLUMNS} FROM work_schedules WHERE id = $1`,
      [id],
    );
    if (!currentRow) {
      throw notFound('Tipo de horario no encontrado', 'SCHEDULE_NOT_FOUND');
    }

    const name =
      input.name !== undefined ? requiredString(input.name, 'name', { max: 150 }) : undefined;
    const description =
      input.description !== undefined
        ? optionalString(input.description, 'description', { max: 500 })
        : undefined;
    const active =
      input.active !== undefined ? requiredBoolean(input.active, 'active') : undefined;
    const scheduleType =
      input.scheduleType !== undefined
        ? requiredEnum(input.scheduleType, 'scheduleType', SCHEDULE_TYPE_VALUES)
        : undefined;
    const breakMinutes =
      input.breakMinutes !== undefined
        ? optionalInteger(input.breakMinutes, 'breakMinutes', { max: 480 })
        : undefined;
    const classMinutes =
      input.classMinutes !== undefined
        ? optionalInteger(input.classMinutes, 'classMinutes', { min: 1, max: 720 })
        : undefined;
    const replacementMinutes =
      input.replacementMinutes !== undefined
        ? optionalInteger(input.replacementMinutes, 'replacementMinutes', { max: 720 })
        : undefined;
    const markToleranceMinutes =
      input.markToleranceMinutes !== undefined
        ? optionalInteger(input.markToleranceMinutes, 'markToleranceMinutes', { max: 120 })
        : undefined;
    const segmentsProvided = input.segments !== undefined;

    const structuralRequested =
      scheduleType !== undefined ||
      breakMinutes !== undefined ||
      classMinutes !== undefined ||
      replacementMinutes !== undefined ||
      markToleranceMinutes !== undefined ||
      segmentsProvided;

    if (
      name === undefined &&
      description === undefined &&
      active === undefined &&
      !structuralRequested
    ) {
      throw badRequest('Debe indicar al menos un campo a actualizar');
    }

    if (structuralRequested) {
      const hasAssignments = await queryOne<{ exists: boolean }>(
        this.pool,
        `SELECT EXISTS (
           SELECT 1 FROM employee_schedule_assignments WHERE schedule_id = $1
         ) AS exists`,
        [id],
      );
      if (hasAssignments?.exists) {
        throw conflict(
          'No se puede cambiar la estructura de un horario con asignaciones registradas',
          'SCHEDULE_IN_USE',
        );
      }
    }

    let config: PreparedConfig | null = null;
    if (structuralRequested) {
      const existingSegmentsInput: ScheduleSegmentInput[] = current.segments.map((segment) => ({
        segmentType: segment.segmentType,
        label: segment.label,
        startTime: segment.startTime,
        endTime: segment.endTime,
      }));
      config = prepareConfig({
        scheduleType: scheduleType ?? current.scheduleType,
        breakMinutes: breakMinutes !== undefined ? breakMinutes : current.breakMinutes,
        // En docencia, si no se envía classMinutes, se recalcula desde los segmentos CLASES.
        classMinutes: classMinutes !== undefined ? classMinutes : null,
        replacementMinutes:
          replacementMinutes !== undefined ? replacementMinutes : current.replacementMinutes,
        markToleranceMinutes:
          markToleranceMinutes !== undefined
            ? markToleranceMinutes
            : current.markToleranceMinutes,
        segments: segmentsProvided ? input.segments : existingSegmentsInput,
      });
    }

    const nextName = name ?? current.name;
    const nextDescription = description !== undefined ? description : current.description;
    const nextActive = active !== undefined ? active : current.active;
    const nextType = config?.scheduleType ?? current.scheduleType;
    const nextBreak = config ? config.breakMinutes : current.breakMinutes;
    const nextClass = config ? config.classMinutes : current.classMinutes;
    const nextReplacement = config ? config.replacementMinutes : current.replacementMinutes;
    const nextTolerance = config ? config.markToleranceMinutes : current.markToleranceMinutes;

    const changedFields: string[] = [];
    if (nextName !== current.name) changedFields.push('name');
    if (nextDescription !== current.description) changedFields.push('description');
    if (nextActive !== current.active) changedFields.push('active');
    if (config) changedFields.push('structure');

    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE work_schedules
         SET name = $1, description = $2, schedule_type = $3, break_minutes = $4,
             class_minutes = $5, replacement_minutes = $6, mark_tolerance_minutes = $7,
             active = $8, updated_at = now(), updated_by = $9
         WHERE id = $10`,
        [
          nextName,
          nextDescription,
          nextType,
          nextBreak,
          nextClass,
          nextReplacement,
          nextTolerance,
          nextActive,
          actorUserId,
          id,
        ],
      );
      if (config) {
        await client.query('DELETE FROM schedule_segments WHERE schedule_id = $1', [id]);
        await this.insertSegments(client, id, config.segments);
      }
      await recordAudit(client, {
        actorUserId,
        action: 'schedule.update',
        entityType: 'work_schedule',
        entityId: id,
        outcome: 'SUCCESS',
        detail: { fields: changedFields },
      });
    });

    return this.getById(id);
  }

  async remove(actorUserId: string, id: string): Promise<void> {
    await this.getById(id);
    const hasAssignments = await queryOne<{ exists: boolean }>(
      this.pool,
      `SELECT EXISTS (SELECT 1 FROM employee_schedule_assignments WHERE schedule_id = $1) AS exists`,
      [id],
    );
    if (hasAssignments?.exists) {
      throw conflict(
        'No se puede eliminar un horario con asignaciones registradas; puede desactivarlo',
        'SCHEDULE_IN_USE',
      );
    }
    await withTransaction(this.pool, async (client) => {
      await client.query('DELETE FROM work_schedules WHERE id = $1', [id]);
      await recordAudit(client, {
        actorUserId,
        action: 'schedule.delete',
        entityType: 'work_schedule',
        entityId: id,
        outcome: 'SUCCESS',
      });
    });
  }

  async listEmployeeAssignments(employeeId: string): Promise<EmployeeScheduleAssignment[]> {
    await this.assertEmployeeExists(this.pool, employeeId);
    const result = await this.pool.query<AssignmentRow>(
      `${ASSIGNMENT_SELECT} WHERE esa.employee_id = $1 ORDER BY esa.valid_from DESC, esa.created_at DESC`,
      [employeeId],
    );
    return result.rows.map(mapAssignment);
  }

  async assignToEmployee(
    actorUserId: string,
    employeeId: string,
    body: unknown,
  ): Promise<EmployeeScheduleAssignment> {
    const input = requireObject(body);
    const scheduleId = requiredUuid(input.scheduleId, 'scheduleId');
    const validFrom = requiredDate(input.validFrom, 'validFrom');
    const validTo = optionalDate(input.validTo, 'validTo') ?? null;
    const notes = optionalString(input.notes, 'notes', { max: 500 }) ?? null;
    const replaceOverlapping =
      input.replaceOverlapping !== undefined
        ? requiredBoolean(input.replaceOverlapping, 'replaceOverlapping')
        : false;
    if (validTo !== null && validTo < validFrom) {
      throw badRequest('La fecha de fin no puede ser anterior a la fecha de inicio');
    }

    try {
      const id = await withTransaction(this.pool, async (client) => {
        const employee = await client.query<{ id: string }>(
          'SELECT id FROM employees WHERE id = $1 FOR UPDATE',
          [employeeId],
        );
        if (!employee.rowCount) {
          throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
        }
        const schedule = await queryOne<{ id: string; active: boolean; code: string }>(
          client,
          'SELECT id, active, code FROM work_schedules WHERE id = $1',
          [scheduleId],
        );
        if (!schedule) {
          throw badRequest('El tipo de horario indicado no existe', 'SCHEDULE_NOT_FOUND');
        }
        if (!schedule.active) {
          throw badRequest('No se puede asignar un horario inactivo', 'SCHEDULE_INACTIVE');
        }
        const overlaps = await client.query<{ id: string; valid_from: string }>(
          `SELECT id, to_char(valid_from, 'YYYY-MM-DD') AS valid_from
           FROM employee_schedule_assignments
           WHERE employee_id = $1
             AND valid_from <= COALESCE($3::date, DATE 'infinity')
             AND (valid_to IS NULL OR valid_to >= $2::date)
           ORDER BY valid_from ASC
           FOR UPDATE`,
          [employeeId, validFrom, validTo],
        );
        if (overlaps.rows.length > 0 && !replaceOverlapping) {
          throw conflict(
            'El funcionario ya tiene una asignación de horario que se superpone con esas fechas',
            'SCHEDULE_ASSIGNMENT_OVERLAP',
          );
        }

        let assignmentId: string | null = null;
        for (const existing of overlaps.rows) {
          if (existing.valid_from < validFrom) {
            const closedValidTo = addDaysIso(validFrom, -1);
            await client.query(
              `UPDATE employee_schedule_assignments
               SET valid_to = $3
               WHERE id = $1 AND employee_id = $2`,
              [existing.id, employeeId, closedValidTo],
            );
            await recordAudit(client, {
              actorUserId,
              action: 'employee.schedule.update',
              entityType: 'employee_schedule_assignment',
              entityId: existing.id,
              outcome: 'SUCCESS',
              detail: {
                employeeId,
                fields: ['validTo'],
                closedByReplacementValidFrom: validFrom,
              },
            });
          } else if (existing.valid_from === validFrom && assignmentId === null) {
            // La asignación anterior inicia el mismo día: se reemplaza en sitio
            // para conservar la unicidad por (employee_id, valid_from).
            await client.query(
              `UPDATE employee_schedule_assignments
               SET schedule_id = $3, valid_to = $4, notes = $5
               WHERE id = $1 AND employee_id = $2`,
              [existing.id, employeeId, scheduleId, validTo, notes],
            );
            assignmentId = existing.id;
          } else {
            throw conflict(
              'Existe una asignación de horario que inicia en o después de la fecha indicada y se superpone con la nueva vigencia',
              'SCHEDULE_ASSIGNMENT_OVERLAP',
            );
          }
        }

        if (!assignmentId) {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO employee_schedule_assignments (
               employee_id, schedule_id, valid_from, valid_to, notes, created_by
             )
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id`,
            [employeeId, scheduleId, validFrom, validTo, notes, actorUserId],
          );
          assignmentId = inserted.rows[0]?.id ?? null;
          if (!assignmentId) {
            throw new Error('No se pudo asignar el horario');
          }
        }
        await recordAudit(client, {
          actorUserId,
          action: 'employee.schedule.assign',
          entityType: 'employee_schedule_assignment',
          entityId: assignmentId,
          outcome: 'SUCCESS',
          detail: { employeeId, scheduleId, validFrom, validTo, replaceOverlapping },
        });
        return assignmentId;
      });
      return this.getAssignment(employeeId, id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'El funcionario ya tiene una asignación que inicia en esa fecha',
          'SCHEDULE_ASSIGNMENT_OVERLAP',
        );
      }
      throw error;
    }
  }

  async updateEmployeeAssignment(
    actorUserId: string,
    employeeId: string,
    assignmentId: string,
    body: unknown,
  ): Promise<EmployeeScheduleAssignment> {
    const input = requireObject(body);
    const hasValidTo = input.validTo !== undefined;
    const hasNotes = input.notes !== undefined;
    if (!hasValidTo && !hasNotes) {
      throw badRequest('Debe indicar al menos un campo a actualizar');
    }
    const validTo = hasValidTo ? (optionalDate(input.validTo, 'validTo') ?? null) : undefined;
    const notes = hasNotes ? (optionalString(input.notes, 'notes', { max: 500 }) ?? null) : undefined;

    try {
      await withTransaction(this.pool, async (client) => {
        await client.query('SELECT id FROM employees WHERE id = $1 FOR UPDATE', [employeeId]);
        const existing = await queryOne<{
          id: string;
          valid_from: string;
          valid_to: string | null;
          notes: string | null;
        }>(
          client,
          `SELECT id, to_char(valid_from, 'YYYY-MM-DD') AS valid_from,
                  CASE WHEN valid_to IS NULL THEN NULL ELSE to_char(valid_to, 'YYYY-MM-DD') END AS valid_to,
                  notes
           FROM employee_schedule_assignments
           WHERE id = $1 AND employee_id = $2`,
          [assignmentId, employeeId],
        );
        if (!existing) {
          throw notFound('Asignación de horario no encontrada', 'SCHEDULE_ASSIGNMENT_NOT_FOUND');
        }
        const nextValidTo = validTo === undefined ? existing.valid_to : validTo;
        if (nextValidTo !== null && nextValidTo < existing.valid_from) {
          throw badRequest('La fecha de fin no puede ser anterior a la fecha de inicio');
        }
        if (nextValidTo !== existing.valid_to) {
          const overlap = await queryOne<{ id: string }>(
            client,
            `SELECT id FROM employee_schedule_assignments
             WHERE employee_id = $1 AND id <> $4
               AND valid_from <= COALESCE($2::date, DATE 'infinity')
               AND (valid_to IS NULL OR valid_to >= $3::date)
             LIMIT 1`,
            [employeeId, nextValidTo, existing.valid_from, assignmentId],
          );
          if (overlap) {
            throw conflict(
              'La nueva vigencia se superpone con otra asignación de horario',
              'SCHEDULE_ASSIGNMENT_OVERLAP',
            );
          }
        }
        const nextNotes = notes === undefined ? existing.notes : notes;
        await client.query(
          `UPDATE employee_schedule_assignments SET valid_to = $1, notes = $2
           WHERE id = $3 AND employee_id = $4`,
          [nextValidTo, nextNotes, assignmentId, employeeId],
        );
        await recordAudit(client, {
          actorUserId,
          action: 'employee.schedule.update',
          entityType: 'employee_schedule_assignment',
          entityId: assignmentId,
          outcome: 'SUCCESS',
          detail: { employeeId, fields: [hasValidTo ? 'validTo' : null, hasNotes ? 'notes' : null].filter(Boolean) },
        });
      });
      return this.getAssignment(employeeId, assignmentId);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'La vigencia entra en conflicto con otra asignación',
          'SCHEDULE_ASSIGNMENT_OVERLAP',
        );
      }
      throw error;
    }
  }

  private async getAssignment(employeeId: string, assignmentId: string): Promise<EmployeeScheduleAssignment> {
    const row = await queryOne<AssignmentRow>(
      this.pool,
      `${ASSIGNMENT_SELECT} WHERE esa.id = $1 AND esa.employee_id = $2`,
      [assignmentId, employeeId],
    );
    if (!row) {
      throw notFound('Asignación de horario no encontrada', 'SCHEDULE_ASSIGNMENT_NOT_FOUND');
    }
    return mapAssignment(row);
  }

  private async assertEmployeeExists(db: Db, employeeId: string): Promise<void> {
    const row = await queryOne<{ id: string }>(db, 'SELECT id FROM employees WHERE id = $1', [
      employeeId,
    ]);
    if (!row) {
      throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
    }
  }

  private async insertSegments(
    client: Db,
    scheduleId: string,
    segments: PreparedSegment[],
  ): Promise<void> {
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      if (!segment) continue;
      await client.query(
        `INSERT INTO schedule_segments (
           schedule_id, segment_type, label, start_time, end_time, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          scheduleId,
          segment.segmentType,
          segment.label,
          segment.startTime,
          segment.endTime,
          index,
        ],
      );
    }
  }
}

export const scheduleInternals = {
  parseTimeToMinutes,
  minutesToTime,
  calculateScheduleHours,
  HALF_DAY_PENDING_REASON,
};
