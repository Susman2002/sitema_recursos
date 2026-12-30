import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import {
  INITIAL_BALANCE_CSV_MIME_TYPE,
  INITIAL_BALANCE_XLSX_MIME_TYPE,
} from '@rrhh/contracts';
import type {
  AccrualRulesOverview,
  AuthResponse,
  CalendarDay,
  CalendarRangeCheck,
  CalendarSettings,
  CasRecord,
  Employee,
  EmployeeScheduleAssignment,
  EntitlementEvaluation,
  Holiday,
  InitialBalanceCommitResult,
  InitialBalanceOverview,
  InitialBalancePreview,
  InitialBalanceReconciliation,
  VacationAccrualVersion,
  VacationEntitlementVersion,
  WorkCalendarYear,
  WorkSchedule,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { config } from '../src/config/env.js';
import { createPool } from '../src/database/pool.js';
import { trimDecimalText } from '../src/shared/decimal.js';
import { buildXlsx, readXlsx, readXlsxSheets } from '../src/shared/xlsx.js';

const PASSWORD = 'Clave-Etapa3-2026!';
const JWT_SECRET = 'secreto-etapa3-integracion-con-mas-de-32-caracteres-abcdef';

interface RequestOptions {
  token?: string;
  body?: unknown;
  rawBody?: Uint8Array;
  contentType?: string;
}

interface ApiResult<T> {
  status: number;
  body: T;
}

interface ErrorBody {
  error: { code: string; message: string };
}

function must<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function nthWeekdayOfMonth(year: number, month: number, weekdayIso: number, nth: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const firstWeekday = first.getUTCDay() === 0 ? 7 : first.getUTCDay();
  const offset = (weekdayIso - firstWeekday + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function addDaysIso(dateIso: string, days: number): string {
  const [year, month, day] = dateIso.split('-').map(Number);
  const date = new Date(Date.UTC(year as number, (month as number) - 1, day as number));
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function isoWeekday(dateIso: string): number {
  const [year, month, day] = dateIso.split('-').map(Number);
  const jsDay = new Date(Date.UTC(year as number, (month as number) - 1, day as number)).getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

const databaseUrl = config.databaseUrl;
let pool: Pool | null = null;
let skipReason: string | false = 'DATABASE_URL no configurada en .env';

if (databaseUrl) {
  pool = createPool(databaseUrl);
  const check = await pool.query<{
    schedules: string | null;
    entitlement: string | null;
    calendar: string | null;
    balances: string | null;
  }>(
    `SELECT
       to_regclass('public.work_schedules') AS schedules,
       to_regclass('public.vacation_entitlement_versions') AS entitlement,
       to_regclass('public.work_calendars') AS calendar,
       to_regclass('public.initial_balance_imports') AS balances`,
  );
  const row = check.rows[0];
  if (!row?.schedules || !row.entitlement || !row.calendar || !row.balances) {
    skipReason = 'Migración 0003 no aplicada; ejecute npm run migrate -w api';
    await pool.end();
    pool = null;
  } else {
    skipReason = false;
  }
}

test('Etapa 3: horarios, CAS, reglas versionadas, calendario y saldos iniciales (integración)', { skip: skipReason }, async (t) => {
  const activePool = must(pool, 'Pool de integración no inicializado');
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  const key = suffix.toLowerCase();

  const createdUserIds: string[] = [];
  const createdEmployeeIds: string[] = [];
  const createdDepartmentIds: string[] = [];
  const createdScheduleIds: string[] = [];
  const createdEntitlementVersionIds: string[] = [];
  const createdAccrualVersionIds: string[] = [];
  const createdCalendarYearIds: string[] = [];
  const createdImportIds: string[] = [];

  const initialPolicyResult = await activePool.query<{ value_text: string }>(
    `SELECT value::text AS value_text
     FROM system_parameters
     WHERE key = 'holiday_in_vacation_range_policy'`,
  );
  assert.equal(
    initialPolicyResult.rowCount,
    1,
    'debe existir el parámetro holiday_in_vacation_range_policy tras la migración 0003',
  );
  const initialPolicyValueText = initialPolicyResult.rows[0]?.value_text ?? 'null';

  const adminEmail = `admin.${key}@etapa3.agemed.test`;
  const adminUsername = `admin_${key}`;
  const adminHash = await hashPassword(PASSWORD);
  const adminInsert = await activePool.query<{ id: string }>(
    `INSERT INTO users (email, username, first_name, last_name, password_hash)
     VALUES ($1, $2, 'Admin', 'Etapa3', $3) RETURNING id`,
    [adminEmail, adminUsername, adminHash],
  );
  const adminId = must(adminInsert.rows[0], 'No se creó el admin de pruebas').id;
  createdUserIds.push(adminId);
  const roleAssign = await activePool.query(
    `INSERT INTO user_roles (user_id, role_id, assigned_by)
     SELECT $1, r.id, $1 FROM roles r WHERE r.code = 'ADMIN'`,
    [adminId],
  );
  assert.equal(roleAssign.rowCount, 1, 'debe existir el rol ADMIN');

  const app = createApp({
    checkDatabase: async () => 'up',
    pool: activePool,
    jwtSecret: JWT_SECRET,
    accessTokenTtlSeconds: 900,
    refreshTokenTtlSeconds: 3600,
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const request = async <T = unknown>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<ApiResult<T>> => {
    const headers: Record<string, string> = {};
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const hasRawBody = options.rawBody !== undefined;
    if (hasRawBody) {
      headers['Content-Type'] = options.contentType ?? 'application/octet-stream';
    } else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: hasRawBody
        ? (options.rawBody as RequestInit['body'])
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : null) as T,
    };
  };

  const requestBinary = async (path: string, token: string) => {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    };
  };

  const login = (username: string, password: string) =>
    request<AuthResponse>('POST', '/api/auth/login', { body: { username, password } });

  try {
    let adminToken = '';
    let rrhhToken = '';
    let approverToken = '';
    let funcToken = '';
    let departmentId = '';
    let emp1Id = '';
    let emp2Id = '';
    let emp1InstitutionalId = '';
    let emp2InstitutionalId = '';
    let emp3InstitutionalId = '';

    await t.test('permisos, usuarios y datos base de la Etapa 3', async () => {
      const adminLogin = await login(adminUsername, PASSWORD);
      assert.equal(adminLogin.status, 200);
      adminToken = adminLogin.body.accessToken;
      assert.ok(adminLogin.body.user.permissions.includes('schedules.write'));
      assert.ok(adminLogin.body.user.permissions.includes('vacation-rules.write'));
      assert.ok(adminLogin.body.user.permissions.includes('calendar.write'));
      assert.ok(adminLogin.body.user.permissions.includes('initial-balances.write'));

      const roles: { code: string; role: 'RRHH' | 'APROBADOR' | 'FUNCIONARIO'; email: string }[] = [
        { code: 'rrhh', role: 'RRHH', email: `rrhh.${key}@etapa3.agemed.test` },
        { code: 'apro', role: 'APROBADOR', email: `apro.${key}@etapa3.agemed.test` },
        { code: 'func', role: 'FUNCIONARIO', email: `func.${key}@etapa3.agemed.test` },
      ];
      const tokens: Record<string, string> = {};
      for (const entry of roles) {
        const created = await request<{ id: string; username: string; permissions: string[] }>(
          'POST',
          '/api/users',
          {
            token: adminToken,
            body: {
              email: entry.email,
              firstName: entry.code,
              lastName: suffix,
              password: PASSWORD,
              roles: [entry.role],
            },
          },
        );
        assert.equal(created.status, 201);
        createdUserIds.push(created.body.id);
        const logged = await login(created.body.username, PASSWORD);
        assert.equal(logged.status, 200);
        tokens[entry.code] = logged.body.accessToken;
        if (entry.code === 'rrhh') {
          assert.ok(logged.body.user.permissions.includes('schedules.write'));
          assert.ok(logged.body.user.permissions.includes('vacation-rules.write'));
          assert.ok(logged.body.user.permissions.includes('calendar.write'));
          assert.ok(logged.body.user.permissions.includes('initial-balances.write'));
          assert.ok(!logged.body.user.permissions.includes('users.manage'));
          assert.ok(!logged.body.user.permissions.includes('audit.read'));
        }
        if (entry.code === 'func') {
          assert.ok(logged.body.user.permissions.includes('calendar.read'));
          assert.ok(!logged.body.user.permissions.includes('schedules.read'));
          assert.ok(!logged.body.user.permissions.includes('vacation-rules.read'));
          assert.ok(!logged.body.user.permissions.includes('calendar.write'));
          assert.ok(!logged.body.user.permissions.includes('initial-balances.read'));
        }
        if (entry.code === 'apro') {
          assert.ok(logged.body.user.permissions.includes('calendar.read'));
          assert.ok(!logged.body.user.permissions.includes('schedules.read'));
          assert.ok(!logged.body.user.permissions.includes('vacation-rules.read'));
          assert.ok(!logged.body.user.permissions.includes('calendar.write'));
          assert.ok(!logged.body.user.permissions.includes('initial-balances.read'));
        }
      }
      rrhhToken = must(tokens.rrhh, 'token rrhh');
      approverToken = must(tokens.apro, 'token aprobador');
      funcToken = must(tokens.func, 'token funcionario');

      const noToken = await request<ErrorBody>('GET', '/api/schedules');
      assert.equal(noToken.status, 401);

      for (const [label, token] of [
        ['APROBADOR', approverToken],
        ['FUNCIONARIO', funcToken],
      ] as const) {
        const schedules = await request<ErrorBody>('GET', '/api/schedules', { token });
        assert.equal(schedules.status, 403, `${label} no lee horarios`);
        const entitlements = await request<ErrorBody>('GET', '/api/vacation-rules/entitlements', {
          token,
        });
        assert.equal(entitlements.status, 403, `${label} no lee reglas de vacaciones`);
        const balances = await request<ErrorBody>('GET', '/api/initial-balances', { token });
        assert.equal(balances.status, 403, `${label} no lee saldos iniciales`);
        const preview = await request<ErrorBody>('POST', '/api/initial-balances/preview', {
          token,
          body: { year: 2027, sourceReference: 'X', rows: [] },
        });
        assert.equal(preview.status, 403);
        const createSchedule = await request<ErrorBody>('POST', '/api/schedules', {
          token,
          body: {},
        });
        assert.equal(createSchedule.status, 403);
        const calendarWrite = await request<ErrorBody>('POST', '/api/calendar/years', {
          token,
          body: { year: 2027 },
        });
        assert.equal(calendarWrite.status, 403);
        const calendarRead = await request<CalendarSettings>('GET', '/api/calendar/settings', {
          token,
        });
        assert.equal(calendarRead.status, 200, `${label} sí consulta calendario`);
        assert.equal(
          calendarRead.body.holidayPolicyPending,
          calendarRead.body.holidayInVacationRangePolicy === null,
        );
      }

      const rrhhSchedules = await request<WorkSchedule[]>('GET', '/api/schedules', {
        token: rrhhToken,
      });
      assert.equal(rrhhSchedules.status, 200);
      const rrhhRules = await request<VacationEntitlementVersion[]>(
        'GET',
        '/api/vacation-rules/entitlements',
        { token: rrhhToken },
      );
      assert.equal(rrhhRules.status, 200);
      const rrhhAudit = await request<ErrorBody>('GET', '/api/audit-logs', { token: rrhhToken });
      assert.equal(rrhhAudit.status, 403);
      const rrhhUsers = await request<ErrorBody>('GET', '/api/users', { token: rrhhToken });
      assert.equal(rrhhUsers.status, 403);
      const adminAudit = await request<unknown[]>('GET', '/api/audit-logs?limit=5', {
        token: adminToken,
      });
      assert.equal(adminAudit.status, 200);

      const department = await request<{ id: string }>('POST', '/api/departments', {
        token: adminToken,
        body: { code: `T3-${suffix}`, name: `Unidad Etapa 3 ${suffix}` },
      });
      assert.equal(department.status, 201);
      departmentId = department.body.id;
      createdDepartmentIds.push(departmentId);

      for (const index of [1, 2, 3] as const) {
        const institutionalId = `T3${index}-${suffix}`;
        const created = await request<Employee>('POST', '/api/employees', {
          token: adminToken,
          body: {
            institutionalId,
            ci: `120000${index}`,
            firstName: index === 1 ? 'Primero' : index === 2 ? 'Segundo' : 'Tercero',
            lastName: 'Etapa Tres',
            departmentId,
            position: 'Analista de pruebas',
            hireDate: `2020-01-0${index}`,
            recognizedSeniorityDate: `2020-01-0${index}`,
            employmentStatus: 'ACTIVO',
            laborRelationType: 'ITEM',
            itemNumber: index,
          },
        });
        assert.equal(created.status, 201);
        createdEmployeeIds.push(created.body.id);
        if (index === 1) {
          emp1Id = created.body.id;
          emp1InstitutionalId = institutionalId;
        }
        if (index === 2) {
          emp2Id = created.body.id;
          emp2InstitutionalId = institutionalId;
        }
        if (index === 3) {
          emp3InstitutionalId = institutionalId;
        }
      }
    });

    await t.test('horarios: catálogo, segmentos, asignaciones e historial', async () => {
      const cont = await request<WorkSchedule>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3C-${suffix}`,
          name: 'Continuo de prueba',
          scheduleType: 'CONTINUO',
          description: 'Jornada continua con refrigerio incluido',
          markToleranceMinutes: 10,
          segments: [
            { segmentType: 'JORNADA', label: 'Jornada completa', startTime: '08:00', endTime: '16:00' },
          ],
        },
      });
      assert.equal(cont.status, 201);
      createdScheduleIds.push(cont.body.id);
      assert.equal(cont.body.workMinutes, 480);
      assert.equal(cont.body.halfDayMinutes, 240);
      assert.equal(cont.body.halfDayEnabled, true);
      assert.equal(cont.body.halfDayReason, null);
      assert.equal(cont.body.markToleranceMinutes, 10);
      assert.equal(cont.body.segments.length, 1);
      assert.equal(cont.body.segments[0]?.durationMinutes, 480);

      const invalidTolerance = await request<ErrorBody>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3TOL-${suffix}`,
          name: 'Tolerancia fuera de rango',
          scheduleType: 'CONTINUO',
          markToleranceMinutes: 121,
          segments: [{ segmentType: 'JORNADA', startTime: '08:00', endTime: '16:00' }],
        },
      });
      assert.equal(invalidTolerance.status, 400);
      assert.equal(invalidTolerance.body.error.code, 'VALIDATION_ERROR');

      const invalidDuration = await request<ErrorBody>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3BAD-${suffix}`,
          name: 'Continuo inválido',
          scheduleType: 'CONTINUO',
          segments: [{ segmentType: 'JORNADA', startTime: '08:00', endTime: '15:00' }],
        },
      });
      assert.equal(invalidDuration.status, 400);
      assert.equal(invalidDuration.body.error.code, 'SCHEDULE_INVALID_DURATION');

      const disc = await request<WorkSchedule>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3D-${suffix}`,
          name: 'Discontinuo de prueba',
          scheduleType: 'DISCONTINUO',
          breakMinutes: 120,
          segments: [
            { segmentType: 'JORNADA', label: 'Turno mañana', startTime: '08:00', endTime: '12:00' },
            { segmentType: 'JORNADA', label: 'Turno tarde', startTime: '14:00', endTime: '18:00' },
          ],
        },
      });
      assert.equal(disc.status, 201);
      createdScheduleIds.push(disc.body.id);
      assert.equal(disc.body.breakMinutes, 120);
      assert.equal(disc.body.workMinutes, 480);
      assert.equal(disc.body.halfDayMinutes, 240);
      assert.equal(disc.body.markToleranceMinutes, 5);

      const shortBreak = await request<ErrorBody>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3DSC-${suffix}`,
          name: 'Discontinuo con pausa corta',
          scheduleType: 'DISCONTINUO',
          breakMinutes: 120,
          segments: [
            { segmentType: 'JORNADA', startTime: '08:00', endTime: '12:00' },
            { segmentType: 'JORNADA', startTime: '13:00', endTime: '17:00' },
          ],
        },
      });
      assert.equal(shortBreak.status, 400);
      assert.equal(shortBreak.body.error.code, 'SCHEDULE_BREAK_TOO_SHORT');

      const overlapped = await request<ErrorBody>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3OV-${suffix}`,
          name: 'Segmentos superpuestos',
          scheduleType: 'DISCONTINUO',
          breakMinutes: 0,
          segments: [
            { segmentType: 'JORNADA', startTime: '08:00', endTime: '12:00' },
            { segmentType: 'JORNADA', startTime: '11:00', endTime: '15:00' },
          ],
        },
      });
      assert.equal(overlapped.status, 400);
      assert.equal(overlapped.body.error.code, 'SCHEDULE_SEGMENT_OVERLAP');

      const lactancia = await request<WorkSchedule>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3L-${suffix}`,
          name: 'Lactancia de prueba',
          scheduleType: 'LACTANCIA',
          segments: [
            { segmentType: 'JORNADA', startTime: '09:30', endTime: '12:30' },
            { segmentType: 'JORNADA', startTime: '14:30', endTime: '18:30' },
          ],
        },
      });
      assert.equal(lactancia.status, 201);
      createdScheduleIds.push(lactancia.body.id);
      assert.equal(lactancia.body.workMinutes, 420);
      assert.equal(lactancia.body.halfDayMinutes, 210);
      assert.equal(lactancia.body.halfDayEnabled, true);
      assert.equal(lactancia.body.markToleranceMinutes, 5);

      const docencia = await request<WorkSchedule>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3DOC-${suffix}`,
          name: 'Docencia mañana de prueba',
          scheduleType: 'ESTUDIANTIL_DOCENCIA',
          classMinutes: 120,
          replacementMinutes: 60,
          markToleranceMinutes: 5,
          segments: [
            { segmentType: 'CLASES', label: 'Clases', startTime: '08:30', endTime: '10:30' },
            { segmentType: 'JORNADA', label: 'Trabajo mañana', startTime: '10:30', endTime: '12:30' },
            { segmentType: 'JORNADA', label: 'Trabajo tarde', startTime: '14:30', endTime: '19:30' },
          ],
        },
      });
      assert.equal(docencia.status, 201);
      createdScheduleIds.push(docencia.body.id);
      assert.equal(docencia.body.workMinutes, 420);
      assert.equal(docencia.body.halfDayMinutes, null);
      assert.equal(docencia.body.halfDayEnabled, false);
      assert.match(docencia.body.halfDayReason ?? '', /pendiente.*#6/i);
      assert.equal(docencia.body.classMinutes, 120);
      assert.equal(docencia.body.replacementMinutes, 60);
      assert.equal(docencia.body.markToleranceMinutes, 5);

      const docenciaUpdate = await request<WorkSchedule>(
        'PATCH',
        `/api/schedules/${docencia.body.id}`,
        {
          token: rrhhToken,
          body: { replacementMinutes: 45, markToleranceMinutes: 10 },
        },
      );
      assert.equal(docenciaUpdate.status, 200);
      assert.equal(docenciaUpdate.body.replacementMinutes, 45);
      assert.equal(docenciaUpdate.body.markToleranceMinutes, 10);
      assert.equal(docenciaUpdate.body.classMinutes, 120);
      assert.equal(docenciaUpdate.body.halfDayEnabled, false);

      const duplicateCode = await request<ErrorBody>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3C-${suffix}`,
          name: 'Código repetido',
          scheduleType: 'CONTINUO',
          segments: [{ segmentType: 'JORNADA', startTime: '08:00', endTime: '16:00' }],
        },
      });
      assert.equal(duplicateCode.status, 409);
      assert.equal(duplicateCode.body.error.code, 'SCHEDULE_CODE_EXISTS');

      const assignment1 = await request<EmployeeScheduleAssignment>(
        'POST',
        `/api/employees/${emp1Id}/schedules`,
        {
          token: rrhhToken,
          body: {
            scheduleId: cont.body.id,
            validFrom: '2025-01-01',
            notes: 'Asignación inicial de prueba',
          },
        },
      );
      assert.equal(assignment1.status, 201);
      assert.equal(assignment1.body.employeeId, emp1Id);
      assert.equal(assignment1.body.scheduleCode, `T3C-${suffix}`);
      assert.equal(assignment1.body.validTo, null);

      const overlapAssignment = await request<ErrorBody>(
        'POST',
        `/api/employees/${emp1Id}/schedules`,
        {
          token: rrhhToken,
          body: { scheduleId: disc.body.id, validFrom: '2025-06-01' },
        },
      );
      assert.equal(overlapAssignment.status, 409);
      assert.equal(overlapAssignment.body.error.code, 'SCHEDULE_ASSIGNMENT_OVERLAP');

      const updateInUse = await request<ErrorBody>(
        'PATCH',
        `/api/schedules/${cont.body.id}`,
        {
          token: rrhhToken,
          body: {
            segments: [{ segmentType: 'JORNADA', startTime: '09:00', endTime: '17:00' }],
          },
        },
      );
      assert.equal(updateInUse.status, 409);
      assert.equal(updateInUse.body.error.code, 'SCHEDULE_IN_USE');

      const deleteInUse = await request<ErrorBody>('DELETE', `/api/schedules/${cont.body.id}`, {
        token: rrhhToken,
      });
      assert.equal(deleteInUse.status, 409);
      assert.equal(deleteInUse.body.error.code, 'SCHEDULE_IN_USE');

      const closeFirst = await request<EmployeeScheduleAssignment>(
        'PATCH',
        `/api/employees/${emp1Id}/schedules/${assignment1.body.id}`,
        { token: rrhhToken, body: { validTo: '2025-12-31' } },
      );
      assert.equal(closeFirst.status, 200);
      assert.equal(closeFirst.body.validTo, '2025-12-31');

      const assignment2 = await request<EmployeeScheduleAssignment>(
        'POST',
        `/api/employees/${emp1Id}/schedules`,
        {
          token: rrhhToken,
          body: {
            scheduleId: disc.body.id,
            validFrom: '2026-01-01',
            notes: 'Cambio de horario de prueba',
          },
        },
      );
      assert.equal(assignment2.status, 201);
      assert.equal(assignment2.body.scheduleId, disc.body.id);

      const reopenOverlap = await request<ErrorBody>(
        'PATCH',
        `/api/employees/${emp1Id}/schedules/${assignment1.body.id}`,
        { token: rrhhToken, body: { validTo: null } },
      );
      assert.equal(reopenOverlap.status, 409);
      assert.equal(reopenOverlap.body.error.code, 'SCHEDULE_ASSIGNMENT_OVERLAP');

      const invalidRange = await request<ErrorBody>(
        'PATCH',
        `/api/employees/${emp1Id}/schedules/${assignment2.body.id}`,
        { token: rrhhToken, body: { validTo: '2025-12-20' } },
      );
      assert.equal(invalidRange.status, 400);

      const notesUpdate = await request<EmployeeScheduleAssignment>(
        'PATCH',
        `/api/employees/${emp1Id}/schedules/${assignment1.body.id}`,
        { token: rrhhToken, body: { notes: 'Nota actualizada' } },
      );
      assert.equal(notesUpdate.status, 200);
      assert.equal(notesUpdate.body.notes, 'Nota actualizada');

      const history = await request<EmployeeScheduleAssignment[]>(
        'GET',
        `/api/employees/${emp1Id}/schedules`,
        { token: rrhhToken },
      );
      assert.equal(history.status, 200);
      assert.equal(history.body.length, 2);

      const overlapWithOpen = await request<ErrorBody>(
        'POST',
        `/api/employees/${emp1Id}/schedules`,
        {
          token: rrhhToken,
          body: { scheduleId: cont.body.id, validFrom: '2026-06-01' },
        },
      );
      assert.equal(overlapWithOpen.status, 409);
      assert.equal(overlapWithOpen.body.error.code, 'SCHEDULE_ASSIGNMENT_OVERLAP');

      const replacement = await request<EmployeeScheduleAssignment>(
        'POST',
        `/api/employees/${emp1Id}/schedules`,
        {
          token: adminToken,
          body: {
            scheduleId: cont.body.id,
            validFrom: '2026-06-01',
            notes: 'Cambio de horario por ADMIN',
            replaceOverlapping: true,
          },
        },
      );
      assert.equal(replacement.status, 201);
      assert.equal(replacement.body.scheduleId, cont.body.id);
      assert.equal(replacement.body.validFrom, '2026-06-01');
      assert.equal(replacement.body.validTo, null);

      const historyAfterReplacement = await request<EmployeeScheduleAssignment[]>(
        'GET',
        `/api/employees/${emp1Id}/schedules`,
        { token: rrhhToken },
      );
      assert.equal(historyAfterReplacement.status, 200);
      assert.equal(historyAfterReplacement.body.length, 3);
      const closedByReplacement = must(
        historyAfterReplacement.body.find((item) => item.id === assignment2.body.id),
        'debe conservarse la asignación anterior cerrada',
      );
      assert.equal(closedByReplacement.validTo, '2026-05-31');

      const replaceFutureConflict = await request<ErrorBody>(
        'POST',
        `/api/employees/${emp1Id}/schedules`,
        {
          token: adminToken,
          body: {
            scheduleId: disc.body.id,
            validFrom: '2025-06-01',
            validTo: '2026-12-31',
            replaceOverlapping: true,
          },
        },
      );
      assert.equal(replaceFutureConflict.status, 409);
      assert.equal(replaceFutureConflict.body.error.code, 'SCHEDULE_ASSIGNMENT_OVERLAP');

      const sameDayReplacement = await request<EmployeeScheduleAssignment>(
        'POST',
        `/api/employees/${emp1Id}/schedules`,
        {
          token: adminToken,
          body: {
            scheduleId: disc.body.id,
            validFrom: '2026-06-01',
            notes: 'Reemplazo del mismo día',
            replaceOverlapping: true,
          },
        },
      );
      assert.equal(sameDayReplacement.status, 201);
      assert.equal(sameDayReplacement.body.id, replacement.body.id);
      assert.equal(sameDayReplacement.body.scheduleId, disc.body.id);

      const inactive = await request<WorkSchedule>('POST', '/api/schedules', {
        token: rrhhToken,
        body: {
          code: `T3OFF-${suffix}`,
          name: 'Horario inactivo',
          scheduleType: 'CONTINUO',
          active: false,
          segments: [{ segmentType: 'JORNADA', startTime: '08:00', endTime: '16:00' }],
        },
      });
      assert.equal(inactive.status, 201);
      createdScheduleIds.push(inactive.body.id);
      const assignInactive = await request<ErrorBody>(
        'POST',
        `/api/employees/${emp2Id}/schedules`,
        {
          token: rrhhToken,
          body: { scheduleId: inactive.body.id, validFrom: '2025-01-01' },
        },
      );
      assert.equal(assignInactive.status, 400);
      assert.equal(assignInactive.body.error.code, 'SCHEDULE_INACTIVE');

      const removeUnused = await request<null>('DELETE', `/api/schedules/${inactive.body.id}`, {
        token: rrhhToken,
      });
      assert.equal(removeUnused.status, 204);
      const list = await request<WorkSchedule[]>('GET', '/api/schedules', { token: rrhhToken });
      assert.equal(list.status, 200);
      assert.ok(list.body.some((schedule) => schedule.id === cont.body.id));
      assert.ok(!list.body.some((schedule) => schedule.id === inactive.body.id));
    });

    await t.test('CAS automático y reglas de vacaciones versionadas con vigencia futura', async () => {
      const manualCas = await request<ErrorBody>('POST', `/api/employees/${emp2Id}/cas-records`, {
        token: rrhhToken,
        body: {
          recognizedSeniorityDate: '2010-01-15',
          effectiveDate: '2025-01-02',
          evidenceReference: `CAS-EVIDENCIA-${suffix}`,
          notes: 'Intento de registro manual',
        },
      });
      assert.equal(manualCas.status, 405);
      assert.equal(manualCas.body.error.code, 'CAS_MANUAL_DISABLED');

      const missingEmployeeCas = await request<ErrorBody>(
        'GET',
        `/api/employees/${randomUUID()}/cas-records`,
        { token: rrhhToken },
      );
      assert.equal(missingEmployeeCas.status, 404);
      assert.equal(missingEmployeeCas.body.error.code, 'EMPLOYEE_NOT_FOUND');

      const invalidAsOf = await request<ErrorBody>(
        'GET',
        `/api/employees/${emp2Id}/cas-records?asOfDate=2026-02-30`,
        { token: rrhhToken },
      );
      assert.equal(invalidAsOf.status, 400);

      const casBeforeFirstYear = await request<CasRecord[]>(
        'GET',
        `/api/employees/${emp2Id}/cas-records?asOfDate=2021-01-01`,
        { token: rrhhToken },
      );
      assert.equal(casBeforeFirstYear.status, 200);
      assert.equal(casBeforeFirstYear.body.length, 0);

      const casAtOneYear = await request<CasRecord[]>(
        'GET',
        `/api/employees/${emp2Id}/cas-records?asOfDate=2021-01-02`,
        { token: rrhhToken },
      );
      assert.equal(casAtOneYear.status, 200);
      assert.equal(casAtOneYear.body.length, 1);
      const firstTier = must(casAtOneYear.body[0], 'debe existir tramo CAS 1 a 2');
      assert.equal(firstTier.employeeId, emp2Id);
      assert.equal(firstTier.recognizedSeniorityDate, '2020-01-02');
      assert.equal(firstTier.tierLabel, 'CAS 1 a 2');
      assert.equal(firstTier.annualDays, '15');
      assert.equal(firstTier.effectiveDate, '2021-01-02');
      assert.equal(firstTier.endDate, '2022-01-01');
      assert.equal(firstTier.status, 'VIGENTE');
      assert.equal(firstTier.completedYears, 1);
      assert.equal(firstTier.minYears, 1);
      assert.equal(firstTier.maxYears, 2);
      assert.equal(firstTier.ruleStatus, 'PENDING_RRHH');
      assert.ok(firstTier.warnings.some((warning) => warning.includes('#12')));

      const casAtTwoYears = await request<CasRecord[]>(
        'GET',
        `/api/employees/${emp2Id}/cas-records?asOfDate=2022-01-02`,
        { token: rrhhToken },
      );
      assert.equal(casAtTwoYears.status, 200);
      assert.equal(casAtTwoYears.body.length, 2);
      const secondTier = must(casAtTwoYears.body[0], 'debe existir tramo CAS 2 a 5');
      assert.equal(secondTier.tierLabel, 'CAS 2 a 5');
      assert.equal(secondTier.annualDays, '20');
      assert.equal(secondTier.effectiveDate, '2022-01-02');
      assert.equal(secondTier.endDate, '2025-01-01');
      assert.equal(secondTier.status, 'VIGENTE');
      assert.equal(secondTier.completedYears, 2);
      const closedFirstTier = must(casAtTwoYears.body[1], 'debe conservarse tramo CAS 1 a 2');
      assert.equal(closedFirstTier.tierLabel, 'CAS 1 a 2');
      assert.equal(closedFirstTier.status, 'FINALIZADO');
      assert.equal(closedFirstTier.effectiveDate, '2021-01-02');
      assert.equal(closedFirstTier.endDate, '2022-01-01');

      const correctedEmployee = await request<Employee>('PATCH', `/api/employees/${emp2Id}`, {
        token: rrhhToken,
        body: { recognizedSeniorityDate: '2010-01-15' },
      });
      assert.equal(correctedEmployee.status, 200);
      assert.equal(correctedEmployee.body.recognizedSeniorityDate, '2010-01-15');

      const casAfterCorrection = await request<CasRecord[]>(
        'GET',
        `/api/employees/${emp2Id}/cas-records?asOfDate=2026-12-31`,
        { token: rrhhToken },
      );
      assert.equal(casAfterCorrection.status, 200);
      assert.deepEqual(
        casAfterCorrection.body.map((record) => ({
          tierLabel: record.tierLabel,
          annualDays: record.annualDays,
          status: record.status,
        })),
        [
          { tierLabel: 'CAS 10 o más', annualDays: '30', status: 'VIGENTE' },
          { tierLabel: 'CAS 5 a 10', annualDays: '30', status: 'FINALIZADO' },
          { tierLabel: 'CAS 2 a 5', annualDays: '20', status: 'FINALIZADO' },
          { tierLabel: 'CAS 1 a 2', annualDays: '15', status: 'FINALIZADO' },
        ],
      );
      assert.equal(casAfterCorrection.body[0]?.completedYears, 16);
      assert.equal(casAfterCorrection.body[0]?.effectiveDate, '2020-01-15');
      assert.equal(casAfterCorrection.body[0]?.endDate, null);

      const baseEntitlements = await request<VacationEntitlementVersion[]>(
        'GET',
        '/api/vacation-rules/entitlements',
        { token: rrhhToken },
      );
      assert.equal(baseEntitlements.status, 200);
      const baseEntitlement = must(
        baseEntitlements.body.find((version) => version.effectiveFrom === '2000-01-01'),
        'debe existir la versión base de escala desde 2000-01-01',
      );
      assert.equal(baseEntitlement.versionNumber, 1);
      assert.equal(baseEntitlement.status, 'PENDING_RRHH');
      assert.deepEqual(
        baseEntitlement.ranges.map((range) => ({
          minYears: range.minYears,
          maxYears: range.maxYears,
          annualDays: range.annualDays,
        })),
        [
          { minYears: 1, maxYears: 2, annualDays: '15' },
          { minYears: 2, maxYears: 5, annualDays: '20' },
          { minYears: 5, maxYears: 10, annualDays: '30' },
          { minYears: 10, maxYears: null, annualDays: '30' },
        ],
      );

      const evaluate = (body: Record<string, unknown>) =>
        request<EntitlementEvaluation>('POST', '/api/vacation-rules/entitlements/evaluate', {
          token: rrhhToken,
          body,
        });

      const underOne = await evaluate({
        recognizedSeniorityDate: '2024-05-10',
        asOfDate: '2025-05-09',
      });
      assert.equal(underOne.status, 200);
      assert.equal(underOne.body.completedYears, 0);
      assert.equal(underOne.body.entitlementDays, null);
      assert.match(underOne.body.pendingReason ?? '', /menor a 1/i);

      const exactOne = await evaluate({
        recognizedSeniorityDate: '2024-05-10',
        asOfDate: '2025-05-10',
      });
      assert.equal(exactOne.body.completedYears, 1);
      assert.equal(exactOne.body.entitlementDays, '15');
      assert.equal(exactOne.body.ruleStatus, 'PENDING_RRHH');
      assert.ok(exactOne.body.warnings.some((warning) => warning.includes('#12')));

      const dayBeforeTwo = await evaluate({
        recognizedSeniorityDate: '2024-05-10',
        asOfDate: '2026-05-09',
      });
      assert.equal(dayBeforeTwo.body.completedYears, 1);
      assert.equal(dayBeforeTwo.body.entitlementDays, '15');
      const exactTwo = await evaluate({
        recognizedSeniorityDate: '2024-05-10',
        asOfDate: '2026-05-10',
      });
      assert.equal(exactTwo.body.completedYears, 2);
      assert.equal(exactTwo.body.entitlementDays, '20');
      const dayBeforeFive = await evaluate({
        recognizedSeniorityDate: '2021-03-15',
        asOfDate: '2026-03-14',
      });
      assert.equal(dayBeforeFive.body.completedYears, 4);
      assert.equal(dayBeforeFive.body.entitlementDays, '20');
      const exactFive = await evaluate({
        recognizedSeniorityDate: '2021-03-15',
        asOfDate: '2026-03-15',
      });
      assert.equal(exactFive.body.completedYears, 5);
      assert.equal(exactFive.body.entitlementDays, '30');
      const overTen = await evaluate({
        recognizedSeniorityDate: '2010-01-15',
        asOfDate: '2026-12-31',
      });
      assert.equal(overTen.body.completedYears, 16);
      assert.equal(overTen.body.entitlementDays, '30');
      const byEmployee = await evaluate({ employeeId: emp2Id, asOfDate: '2026-01-15' });
      assert.equal(byEmployee.body.completedYears, 16);
      assert.equal(byEmployee.body.entitlementDays, '30');

      const usedEntitlementDates = new Set(
        baseEntitlements.body.map((version) => version.effectiveFrom),
      );
      let futureEntitlementEffective = '';
      for (let year = 2150; year <= 2199; year += 1) {
        const candidate = `${year}-06-15`;
        if (!usedEntitlementDates.has(candidate)) {
          futureEntitlementEffective = candidate;
          break;
        }
      }
      assert.ok(futureEntitlementEffective, 'debe existir una fecha futura libre para la prueba');

      const futureRanges = [
        { minYears: 1, maxYears: 2, annualDays: '16' },
        { minYears: 2, maxYears: 5, annualDays: '21' },
        { minYears: 5, maxYears: null, annualDays: '31' },
      ];
      const futureEntitlement = await request<VacationEntitlementVersion>(
        'POST',
        '/api/vacation-rules/entitlements',
        {
          token: rrhhToken,
          body: {
            effectiveFrom: futureEntitlementEffective,
            sourceReference: `RESOLUCION-PRUEBA-${suffix}`,
            notes: 'Versión futura de prueba',
            ranges: futureRanges,
          },
        },
      );
      assert.equal(futureEntitlement.status, 201);
      createdEntitlementVersionIds.push(futureEntitlement.body.id);
      assert.equal(futureEntitlement.body.status, 'PENDING_RRHH');
      assert.ok(futureEntitlement.body.versionNumber > 1);
      assert.deepEqual(
        futureEntitlement.body.ranges.map((range) => range.annualDays),
        ['16', '21', '31'],
      );

      const duplicatedEntitlement = await request<ErrorBody>(
        'POST',
        '/api/vacation-rules/entitlements',
        {
          token: rrhhToken,
          body: {
            effectiveFrom: futureEntitlementEffective,
            sourceReference: 'DUPLICADA',
            ranges: futureRanges,
          },
        },
      );
      assert.equal(duplicatedEntitlement.status, 409);
      assert.equal(duplicatedEntitlement.body.error.code, 'ENTITLEMENT_VERSION_EXISTS');

      const overlappingRanges = await request<ErrorBody>(
        'POST',
        '/api/vacation-rules/entitlements',
        {
          token: rrhhToken,
          body: {
            effectiveFrom: addDaysIso(futureEntitlementEffective, 1),
            sourceReference: 'TRAMOS-SUPERPUESTOS',
            ranges: [
              { minYears: 1, maxYears: 4, annualDays: '15' },
              { minYears: 3, maxYears: 6, annualDays: '20' },
            ],
          },
        },
      );
      assert.equal(overlappingRanges.status, 400);
      assert.equal(overlappingRanges.body.error.code, 'ENTITLEMENT_RANGES_OVERLAP');

      const pastEntitlement = await request<ErrorBody>('POST', '/api/vacation-rules/entitlements', {
        token: rrhhToken,
        body: {
          effectiveFrom: '2000-01-02',
          sourceReference: 'FECHA-PASADA',
          ranges: futureRanges,
        },
      });
      assert.equal(pastEntitlement.status, 400);
      assert.equal(pastEntitlement.body.error.code, 'RULE_EFFECTIVE_DATE_IN_PAST');

      const beforeFuture = await evaluate({
        recognizedSeniorityDate: '2020-01-01',
        asOfDate: addDaysIso(futureEntitlementEffective, -1),
      });
      assert.equal(beforeFuture.body.entitlementDays, '30');
      assert.equal(beforeFuture.body.versionId, baseEntitlement.id);
      const atFuture = await evaluate({
        recognizedSeniorityDate: '2020-01-01',
        asOfDate: futureEntitlementEffective,
      });
      assert.equal(atFuture.body.entitlementDays, '31');
      assert.equal(atFuture.body.versionId, futureEntitlement.body.id);
      const atFutureOneYear = await evaluate({
        recognizedSeniorityDate: `${Number(futureEntitlementEffective.slice(0, 4)) - 1}-06-15`,
        asOfDate: futureEntitlementEffective,
      });
      assert.equal(atFutureOneYear.body.completedYears, 1);
      assert.equal(atFutureOneYear.body.entitlementDays, '16');

      const accrualOverview = await request<AccrualRulesOverview>(
        'GET',
        '/api/vacation-rules/accrual',
        { token: rrhhToken },
      );
      assert.equal(accrualOverview.status, 200);
      assert.equal(accrualOverview.body.engineEnabled, false);
      assert.ok(accrualOverview.body.enginePendingReason.includes('#2'));
      assert.ok(
        accrualOverview.body.warnings.some((warning) => warning.includes('20.04')),
      );
      const baseAccrual = must(
        accrualOverview.body.versions.find((version) => version.effectiveFrom === '2027-01-01'),
        'debe existir la versión base de tasas desde 2027-01-01',
      );
      assert.equal(baseAccrual.versionNumber, 1);
      assert.equal(baseAccrual.status, 'PENDING_RRHH');
      assert.deepEqual(baseAccrual.rates, [
        { annualEntitlementDays: '15', dailyRate: '0.0625' },
        { annualEntitlementDays: '20', dailyRate: '0.0835' },
        { annualEntitlementDays: '30', dailyRate: '0.125' },
      ]);

      const usedAccrualDates = new Set(
        accrualOverview.body.versions.map((version) => version.effectiveFrom),
      );
      let futureAccrualEffective = '';
      for (let year = 2150; year <= 2199; year += 1) {
        const candidate = `${year}-01-01`;
        if (!usedAccrualDates.has(candidate)) {
          futureAccrualEffective = candidate;
          break;
        }
      }
      assert.ok(futureAccrualEffective, 'debe existir una fecha futura libre para tasas');

      const futureRates = [
        { annualEntitlementDays: 15, dailyRate: '0.06' },
        { annualEntitlementDays: 20, dailyRate: '0.08' },
        { annualEntitlementDays: 30, dailyRate: '0.12' },
      ];
      const futureAccrual = await request<VacationAccrualVersion>(
        'POST',
        '/api/vacation-rules/accrual',
        {
          token: rrhhToken,
          body: {
            effectiveFrom: futureAccrualEffective,
            sourceReference: `TASAS-PRUEBA-${suffix}`,
            notes: 'Tasas futuras de prueba',
            rates: futureRates,
          },
        },
      );
      assert.equal(futureAccrual.status, 201);
      createdAccrualVersionIds.push(futureAccrual.body.id);
      assert.equal(futureAccrual.body.status, 'PENDING_RRHH');
      assert.deepEqual(futureAccrual.body.rates, [
        { annualEntitlementDays: '15', dailyRate: '0.06' },
        { annualEntitlementDays: '20', dailyRate: '0.08' },
        { annualEntitlementDays: '30', dailyRate: '0.12' },
      ]);

      const duplicateAccrual = await request<ErrorBody>('POST', '/api/vacation-rules/accrual', {
        token: rrhhToken,
        body: {
          effectiveFrom: futureAccrualEffective,
          sourceReference: 'DUPLICADA',
          rates: futureRates,
        },
      });
      assert.equal(duplicateAccrual.status, 409);
      assert.equal(duplicateAccrual.body.error.code, 'ACCRUAL_VERSION_EXISTS');

      const duplicateTier = await request<ErrorBody>('POST', '/api/vacation-rules/accrual', {
        token: rrhhToken,
        body: {
          effectiveFrom: addDaysIso(futureAccrualEffective, 1),
          sourceReference: 'TIER-DUPLICADO',
          rates: [
            { annualEntitlementDays: 15, dailyRate: '0.06' },
            { annualEntitlementDays: 15, dailyRate: '0.07' },
          ],
        },
      });
      assert.equal(duplicateTier.status, 400);
      assert.equal(duplicateTier.body.error.code, 'ACCRUAL_RATES_DUPLICATED');

      const pastAccrual = await request<ErrorBody>('POST', '/api/vacation-rules/accrual', {
        token: rrhhToken,
        body: {
          effectiveFrom: '2020-01-01',
          sourceReference: 'FECHA-PASADA',
          rates: futureRates,
        },
      });
      assert.equal(pastAccrual.status, 400);
      assert.equal(pastAccrual.body.error.code, 'RULE_EFFECTIVE_DATE_IN_PAST');
    });

    await t.test('calendario oficial 2026 y 2027 con feriados nacionales cargados', async () => {
      const years = await request<WorkCalendarYear[]>('GET', '/api/calendar/years', {
        token: rrhhToken,
      });
      assert.equal(years.status, 200);
      assert.equal(years.body.find((item) => item.year === 2026)?.name, 'Gestión 2026');
      assert.equal(years.body.find((item) => item.year === 2027)?.name, 'Gestión 2027');

      const expected2026 = [
        '2026-01-01',
        '2026-01-02',
        '2026-01-23',
        '2026-02-16',
        '2026-02-17',
        '2026-04-03',
        '2026-05-01',
        '2026-06-04',
        '2026-06-05',
        '2026-06-22',
        '2026-08-06',
        '2026-08-07',
        '2026-11-02',
        '2026-12-25',
      ];
      const expected2027 = [
        '2027-01-01',
        '2027-01-22',
        '2027-02-08',
        '2027-02-09',
        '2027-03-26',
        '2027-05-01',
        '2027-05-27',
        '2027-06-21',
        '2027-08-06',
        '2027-11-02',
        '2027-12-25',
      ];
      for (const [year, expected] of [
        [2026, expected2026],
        [2027, expected2027],
      ] as const) {
        const holidays = await request<Holiday[]>('GET', `/api/calendar/holidays?year=${year}`, {
          token: rrhhToken,
        });
        assert.equal(holidays.status, 200);
        const byDate = new Map(holidays.body.map((item) => [item.date, item]));
        for (const date of expected) {
          const holiday = byDate.get(date);
          assert.ok(holiday, `debe existir el feriado oficial ${date}`);
          assert.equal(holiday.isOfficial, true);
          assert.ok(!holiday.name.includes('demo no oficial'));
        }
      }

      const holidaySettings = await request<CalendarSettings>('GET', '/api/calendar/settings', {
        token: rrhhToken,
      });
      assert.equal(holidaySettings.status, 200);
      assert.equal(holidaySettings.body.holidayInVacationRangePolicy, 'EXCLUIR');
      assert.equal(holidaySettings.body.holidayPolicyPending, false);
    });

    await t.test('calendario laboral, feriados, política definida y validaciones de rango', async () => {
      const existingYearsResponse = await request<WorkCalendarYear[]>(
        'GET',
        '/api/calendar/years',
        { token: rrhhToken },
      );
      assert.equal(existingYearsResponse.status, 200);
      const existingYears = new Set(existingYearsResponse.body.map((year) => year.year));
      let calendarYear = 2110 + randomInt(0, 50);
      while (existingYears.has(calendarYear) || existingYears.has(calendarYear + 1)) {
        calendarYear += 1;
      }
      assert.ok(calendarYear + 1 <= 2200, 'debe existir un par de años libre para la prueba');
      const nextYear = calendarYear + 1;
      const missingYear = calendarYear + 2;

      const initialSettings = await request<CalendarSettings>('GET', '/api/calendar/settings', {
        token: rrhhToken,
      });
      assert.equal(initialSettings.status, 200);
      const restorePolicy = initialSettings.body.holidayInVacationRangePolicy;
      assert.equal(initialSettings.body.holidayPolicyPending, restorePolicy === null);
      assert.equal(initialSettings.body.accrualEngineEnabled, false);

      const year = await request<WorkCalendarYear>('POST', '/api/calendar/years', {
        token: rrhhToken,
        body: { year: calendarYear, name: `Gestión ${calendarYear} (prueba)`, notes: 'Nota inicial' },
      });
      assert.equal(year.status, 201);
      createdCalendarYearIds.push(year.body.id);
      assert.equal(year.body.year, calendarYear);
      assert.equal(year.body.holidaysCount, 0);

      const duplicateYear = await request<ErrorBody>('POST', '/api/calendar/years', {
        token: rrhhToken,
        body: { year: calendarYear },
      });
      assert.equal(duplicateYear.status, 409);
      assert.equal(duplicateYear.body.error.code, 'CALENDAR_YEAR_EXISTS');

      const invalidYear = await request<ErrorBody>('POST', '/api/calendar/years', {
        token: rrhhToken,
        body: { year: 1999 },
      });
      assert.equal(invalidYear.status, 400);

      const updatedYear = await request<WorkCalendarYear>(
        'PATCH',
        `/api/calendar/years/${year.body.id}`,
        {
          token: rrhhToken,
          body: { name: `Gestión ${calendarYear} actualizada` },
        },
      );
      assert.equal(updatedYear.status, 200);
      assert.equal(updatedYear.body.name, `Gestión ${calendarYear} actualizada`);

      const holidayDate = nthWeekdayOfMonth(calendarYear, 6, 3, 2);
      assert.equal(isoWeekday(holidayDate), 3);
      const holiday = await request<Holiday>('POST', '/api/calendar/holidays', {
        token: rrhhToken,
        body: {
          year: calendarYear,
          date: holidayDate,
          name: `Feriado de prueba ${suffix}`,
          isOfficial: true,
          notes: 'Cargado por prueba',
        },
      });
      assert.equal(holiday.status, 201);
      assert.equal(holiday.body.date, holidayDate);
      assert.equal(holiday.body.year, calendarYear);
      assert.equal(holiday.body.isOfficial, true);

      const adminHolidayDate = nthWeekdayOfMonth(calendarYear, 7, 1, 1);
      const adminHoliday = await request<Holiday>('POST', '/api/calendar/holidays', {
        token: adminToken,
        body: {
          year: calendarYear,
          date: adminHolidayDate,
          name: `Feriado manual admin ${suffix}`,
          isOfficial: false,
          notes: 'Alta manual por ADMIN',
        },
      });
      assert.equal(adminHoliday.status, 201);
      assert.equal(adminHoliday.body.isOfficial, false);
      assert.equal(adminHoliday.body.notes, 'Alta manual por ADMIN');

      const duplicateHoliday = await request<ErrorBody>('POST', '/api/calendar/holidays', {
        token: rrhhToken,
        body: {
          year: calendarYear,
          date: holidayDate,
          name: 'Repetido',
        },
      });
      assert.equal(duplicateHoliday.status, 409);
      assert.equal(duplicateHoliday.body.error.code, 'HOLIDAY_EXISTS');

      const mismatchHoliday = await request<ErrorBody>('POST', '/api/calendar/holidays', {
        token: rrhhToken,
        body: {
          year: calendarYear,
          date: `${nextYear}-01-05`,
          name: 'Año incorrecto',
        },
      });
      assert.equal(mismatchHoliday.status, 400);
      assert.equal(mismatchHoliday.body.error.code, 'HOLIDAY_YEAR_MISMATCH');

      const renamedHoliday = await request<Holiday>(
        'PATCH',
        `/api/calendar/holidays/${holiday.body.id}`,
        {
          token: rrhhToken,
          body: { name: `Feriado editado ${suffix}`, notes: 'Nota editada', isOfficial: false },
        },
      );
      assert.equal(renamedHoliday.status, 200);
      assert.equal(renamedHoliday.body.name, `Feriado editado ${suffix}`);
      assert.equal(renamedHoliday.body.isOfficial, false);

      const dayHoliday = await request<CalendarDay>(
        'GET',
        `/api/calendar/day?date=${holidayDate}`,
        { token: rrhhToken },
      );
      assert.equal(dayHoliday.status, 200);
      assert.equal(dayHoliday.body.calendarYearExists, true);
      assert.equal(dayHoliday.body.isHoliday, true);
      assert.equal(dayHoliday.body.isBusinessDay, false);
      assert.equal(dayHoliday.body.isWeekend, false);
      assert.equal(dayHoliday.body.dayOfWeek, 3);
      assert.equal(dayHoliday.body.holiday?.date, holidayDate);

      const dayBusiness = await request<CalendarDay>(
        'GET',
        `/api/calendar/day?date=${addDaysIso(holidayDate, -1)}`,
        { token: rrhhToken },
      );
      assert.equal(dayBusiness.status, 200);
      assert.equal(dayBusiness.body.isBusinessDay, true);
      assert.equal(dayBusiness.body.warning, null);

      const dayWeekend = await request<CalendarDay>(
        'GET',
        `/api/calendar/day?date=${addDaysIso(holidayDate, 3)}`,
        { token: rrhhToken },
      );
      assert.equal(dayWeekend.status, 200);
      assert.equal(dayWeekend.body.isWeekend, true);
      assert.equal(dayWeekend.body.isBusinessDay, false);
      assert.equal(dayWeekend.body.dayOfWeek, 6);

      const dayMissingYear = await request<CalendarDay>(
        'GET',
        `/api/calendar/day?date=${missingYear}-01-05`,
        { token: rrhhToken },
      );
      assert.equal(dayMissingYear.status, 200);
      assert.equal(dayMissingYear.body.calendarYearExists, false);
      assert.match(dayMissingYear.body.warning ?? '', /no está registrado/i);

      const rangeCheck = (
        startDate: string,
        endDate: string,
        requestType: 'PERMISO' | 'VACACION',
      ) =>
        request<CalendarRangeCheck>(
          'GET',
          `/api/calendar/range-check?startDate=${startDate}&endDate=${endDate}&requestType=${requestType}`,
          { token: rrhhToken },
        );

      const monday = addDaysIso(holidayDate, -2);
      const tuesday = addDaysIso(holidayDate, -1);
      const saturday = addDaysIso(holidayDate, 3);
      const sunday = addDaysIso(holidayDate, 4);

      const permitValid = await rangeCheck(monday, tuesday, 'PERMISO');
      assert.equal(permitValid.status, 200);
      assert.equal(permitValid.body.valid, true);
      assert.equal(permitValid.body.effectiveDays, 2);
      assert.equal(permitValid.body.policyApplied, 'NOT_APPLICABLE');
      assert.deepEqual(permitValid.body.errors, []);

      const permitHoliday = await rangeCheck(monday, holidayDate, 'PERMISO');
      assert.equal(permitHoliday.status, 200);
      assert.equal(permitHoliday.body.valid, false);
      assert.ok(
        permitHoliday.body.errors.some(
          (error) => error.code === 'HOLIDAY_NOT_ALLOWED' && error.date === holidayDate,
        ),
      );

      const permitWeekend = await rangeCheck(saturday, sunday, 'PERMISO');
      assert.equal(permitWeekend.status, 200);
      assert.equal(permitWeekend.body.valid, false);
      assert.equal(permitWeekend.body.weekdays, 0);
      assert.equal(permitWeekend.body.errors.length, 2);
      assert.ok(permitWeekend.body.errors.every((error) => error.code === 'WEEKEND_NOT_ALLOWED'));

      const vacationWithoutHoliday = await rangeCheck(monday, tuesday, 'VACACION');
      assert.equal(vacationWithoutHoliday.status, 200);
      assert.equal(vacationWithoutHoliday.body.valid, true);
      assert.equal(vacationWithoutHoliday.body.effectiveDays, 2);
      assert.equal(vacationWithoutHoliday.body.policyApplied, 'NOT_APPLICABLE');

      const setPolicy = (policy: 'EXCLUIR' | 'BLOQUEAR' | null) =>
        request<CalendarSettings>('PATCH', '/api/calendar/settings', {
          token: rrhhToken,
          body: { holidayInVacationRangePolicy: policy },
        });

      const invalidPolicy = await request<ErrorBody>('PATCH', '/api/calendar/settings', {
        token: rrhhToken,
        body: { holidayInVacationRangePolicy: 'OTRA' },
      });
      assert.equal(invalidPolicy.status, 400);
      assert.equal(invalidPolicy.body.error.code, 'INVALID_HOLIDAY_POLICY');

      const missingPolicyField = await request<ErrorBody>('PATCH', '/api/calendar/settings', {
        token: rrhhToken,
        body: {},
      });
      assert.equal(missingPolicyField.status, 400);

      const nullPolicy = await setPolicy(null);
      assert.equal(nullPolicy.status, 200);
      assert.equal(nullPolicy.body.holidayInVacationRangePolicy, null);
      assert.equal(nullPolicy.body.holidayPolicyPending, true);
      const vacationUndefined = await rangeCheck(monday, holidayDate, 'VACACION');
      assert.equal(vacationUndefined.status, 200);
      assert.equal(vacationUndefined.body.valid, false);
      assert.equal(vacationUndefined.body.policy, null);
      assert.equal(vacationUndefined.body.policyApplied, 'UNDEFINED');
      assert.equal(vacationUndefined.body.holidayWeekdays, 1);
      assert.equal(vacationUndefined.body.effectiveDays, 0);
      assert.equal(vacationUndefined.body.holidays[0]?.date, holidayDate);
      assert.ok(
        vacationUndefined.body.errors.some((error) => error.code === 'HOLIDAY_POLICY_UNDEFINED'),
      );

      const excludePolicy = await setPolicy('EXCLUIR');
      assert.equal(excludePolicy.status, 200);
      assert.equal(excludePolicy.body.holidayInVacationRangePolicy, 'EXCLUIR');
      assert.equal(excludePolicy.body.holidayPolicyPending, false);
      const vacationExclude = await rangeCheck(monday, holidayDate, 'VACACION');
      assert.equal(vacationExclude.status, 200);
      assert.equal(vacationExclude.body.valid, true);
      assert.equal(vacationExclude.body.policy, 'EXCLUIR');
      assert.equal(vacationExclude.body.policyApplied, 'EXCLUIR');
      assert.equal(vacationExclude.body.totalCalendarDays, 3);
      assert.equal(vacationExclude.body.weekdays, 3);
      assert.equal(vacationExclude.body.holidayWeekdays, 1);
      assert.equal(vacationExclude.body.effectiveDays, 2);
      assert.deepEqual(vacationExclude.body.errors, []);

      // 10 días L–V con un feriado hábil: EXCLUIR deja 9 días efectivos.
      const tenWeekdaysEnd = addDaysIso(monday, 11);
      const vacationTen = await rangeCheck(monday, tenWeekdaysEnd, 'VACACION');
      assert.equal(vacationTen.status, 200);
      assert.equal(vacationTen.body.valid, true);
      assert.equal(vacationTen.body.totalCalendarDays, 12);
      assert.equal(vacationTen.body.weekdays, 10);
      assert.equal(vacationTen.body.holidayWeekdays, 1);
      assert.equal(vacationTen.body.effectiveDays, 9);

      const blockPolicy = await setPolicy('BLOQUEAR');
      assert.equal(blockPolicy.status, 200);
      assert.equal(blockPolicy.body.holidayInVacationRangePolicy, 'BLOQUEAR');
      assert.equal(blockPolicy.body.holidayPolicyPending, false);
      const vacationBlock = await rangeCheck(monday, holidayDate, 'VACACION');
      assert.equal(vacationBlock.status, 200);
      assert.equal(vacationBlock.body.valid, false);
      assert.equal(vacationBlock.body.policy, 'BLOQUEAR');
      assert.equal(vacationBlock.body.policyApplied, 'BLOQUEAR');
      assert.equal(vacationBlock.body.effectiveDays, 0);
      assert.ok(
        vacationBlock.body.errors.some((error) => error.code === 'HOLIDAY_IN_RANGE_BLOCKED'),
      );

      const missingYearRange = await request<CalendarRangeCheck>(
        'GET',
        `/api/calendar/range-check?startDate=${missingYear}-01-05&endDate=${missingYear}-01-06&requestType=PERMISO`,
        { token: rrhhToken },
      );
      assert.equal(missingYearRange.status, 200);
      assert.equal(missingYearRange.body.valid, false);
      assert.ok(
        missingYearRange.body.errors.some((error) => error.code === 'CALENDAR_YEAR_NOT_CONFIGURED'),
      );

      // Segundo año: importación reemplazo, edición, baja lógica de año inactivo y baja de feriado.
      const next = await request<WorkCalendarYear>('POST', '/api/calendar/years', {
        token: rrhhToken,
        body: { year: nextYear, name: `Gestión ${nextYear} (prueba)` },
      });
      assert.equal(next.status, 201);
      createdCalendarYearIds.push(next.body.id);

      const importDate1 = nthWeekdayOfMonth(nextYear, 3, 1, 1);
      const importDate2 = nthWeekdayOfMonth(nextYear, 4, 2, 1);
      const importDate3 = nthWeekdayOfMonth(nextYear, 5, 3, 1);
      const imported = await request<Holiday[]>('POST', '/api/calendar/holidays/import', {
        token: adminToken,
        body: {
          year: nextYear,
          sourceReference: `LISTA-OFICIAL-PRUEBA-${suffix}`,
          holidays: [
            { date: importDate1, name: 'Feriado importado 1', isOfficial: true },
            { date: importDate2, name: 'Feriado importado 2', isOfficial: false },
          ],
        },
      });
      assert.equal(imported.status, 201);
      assert.equal(imported.body.length, 2);

      const importConflict = await request<ErrorBody>('POST', '/api/calendar/holidays/import', {
        token: rrhhToken,
        body: {
          year: nextYear,
          sourceReference: 'CONFLICTO',
          holidays: [{ date: importDate1, name: 'Duplicado' }],
        },
      });
      assert.equal(importConflict.status, 409);
      assert.equal(importConflict.body.error.code, 'HOLIDAY_EXISTS');

      const importDuplicated = await request<ErrorBody>('POST', '/api/calendar/holidays/import', {
        token: rrhhToken,
        body: {
          year: nextYear,
          sourceReference: 'DUPLICADO-INTERNO',
          holidays: [
            { date: importDate3, name: 'Repetido A' },
            { date: importDate3, name: 'Repetido B' },
          ],
        },
      });
      assert.equal(importDuplicated.status, 400);
      assert.equal(importDuplicated.body.error.code, 'HOLIDAY_IMPORT_DUPLICATED');

      const importWrongYear = await request<ErrorBody>('POST', '/api/calendar/holidays/import', {
        token: rrhhToken,
        body: {
          year: nextYear,
          sourceReference: 'AÑO-INCORRECTO',
          holidays: [{ date: holidayDate, name: 'De otro año' }],
        },
      });
      assert.equal(importWrongYear.status, 400);
      assert.equal(importWrongYear.body.error.code, 'HOLIDAY_YEAR_MISMATCH');

      const importReplace = await request<Holiday[]>('POST', '/api/calendar/holidays/import', {
        token: rrhhToken,
        body: {
          year: nextYear,
          sourceReference: `LISTA-REEMPLAZO-PRUEBA-${suffix}`,
          replaceExisting: true,
          holidays: [{ date: importDate3, name: 'Feriado reemplazado', isOfficial: true }],
        },
      });
      assert.equal(importReplace.status, 201);
      assert.equal(importReplace.body.length, 1);
      assert.equal(importReplace.body[0]?.date, importDate3);
      const nextHolidays = await request<Holiday[]>(
        'GET',
        `/api/calendar/holidays?year=${nextYear}`,
        { token: rrhhToken },
      );
      assert.equal(nextHolidays.status, 200);
      assert.deepEqual(
        nextHolidays.body.map((item) => item.date),
        [importDate3],
      );

      const importedHoliday = must(importReplace.body[0], 'feriado importado');
      const moved = await request<Holiday>(
        'PATCH',
        `/api/calendar/holidays/${importedHoliday.id}`,
        { token: rrhhToken, body: { date: importDate2 } },
      );
      assert.equal(moved.status, 200);
      assert.equal(moved.body.date, importDate2);

      const duplicateMoved = await request<ErrorBody>('POST', '/api/calendar/holidays', {
        token: rrhhToken,
        body: { year: nextYear, date: importDate2, name: 'Duplicado tras mover' },
      });
      assert.equal(duplicateMoved.status, 409);
      assert.equal(duplicateMoved.body.error.code, 'HOLIDAY_EXISTS');

      const inactiveNext = await request<WorkCalendarYear>(
        'PATCH',
        `/api/calendar/years/${next.body.id}`,
        { token: rrhhToken, body: { active: false } },
      );
      assert.equal(inactiveNext.status, 200);
      assert.equal(inactiveNext.body.active, false);
      const inactiveDay = await request<CalendarDay>(
        'GET',
        `/api/calendar/day?date=${importDate2}`,
        { token: rrhhToken },
      );
      assert.equal(inactiveDay.status, 200);
      assert.match(inactiveDay.body.warning ?? '', /inactivo/i);
      const inactiveRange = await request<CalendarRangeCheck>(
        'GET',
        `/api/calendar/range-check?startDate=${importDate2}&endDate=${importDate2}&requestType=PERMISO`,
        { token: rrhhToken },
      );
      assert.equal(inactiveRange.status, 200);
      assert.ok(
        inactiveRange.body.errors.some((error) => error.code === 'CALENDAR_YEAR_INACTIVE'),
      );

      const removed = await request<null>('DELETE', `/api/calendar/holidays/${importedHoliday.id}`, {
        token: rrhhToken,
      });
      assert.equal(removed.status, 204);
      const nextHolidaysAfterDelete = await request<Holiday[]>(
        'GET',
        `/api/calendar/holidays?year=${nextYear}`,
        { token: rrhhToken },
      );
      assert.equal(nextHolidaysAfterDelete.body.length, 0);

      const years = await request<WorkCalendarYear[]>('GET', '/api/calendar/years', {
        token: rrhhToken,
      });
      assert.equal(years.status, 200);
      assert.ok(years.body.some((item) => item.id === year.body.id && item.holidaysCount === 2));

      const restored = await setPolicy(restorePolicy);
      assert.equal(restored.status, 200);
      assert.equal(restored.body.holidayInVacationRangePolicy, restorePolicy);
    });

    await t.test('saldos iniciales: previsualización, commit atómico y conciliación', async () => {
      let balanceYear = 2120 + randomInt(0, 60);
      const existingOverview = await request<InitialBalanceOverview>(
        'GET',
        `/api/initial-balances?year=${balanceYear}`,
        { token: rrhhToken },
      );
      assert.equal(existingOverview.status, 200);
      while (existingOverview.body.imports.length > 0) {
        balanceYear += 1;
      }

      const validRows = [
        {
          institutionalId: emp1InstitutionalId,
          balanceDays: '15',
          carriedOverDays: '5.5',
          evidenceReference: `ACTA-SALDO-1-${suffix}`,
          notes: 'Saldo inicial de prueba 1',
        },
        {
          institutionalId: emp2InstitutionalId,
          balanceDays: '20.000000',
          carriedOverDays: '0',
          evidenceReference: `ACTA-SALDO-2-${suffix}`,
        },
      ];

      const preview = await request<InitialBalancePreview>('POST', '/api/initial-balances/preview', {
        token: rrhhToken,
        body: {
          year: balanceYear,
          sourceReference: `RESPALDO-PRUEBA-${suffix}`,
          rows: validRows,
        },
      });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.format, 'TECHNICAL_PROVISIONAL_V1');
      assert.equal(preview.body.formatPending, true);
      assert.equal(preview.body.valid, true);
      assert.equal(preview.body.rowCount, 2);
      assert.equal(preview.body.validRowCount, 2);
      assert.equal(preview.body.totalBalanceDays, '35');
      assert.equal(preview.body.totalCarriedOverDays, '5.5');
      assert.equal(preview.body.computedNewDays, '29.5');
      assert.equal(preview.body.authorizationReferencePresent, false);
      assert.deepEqual(preview.body.errors, []);
      assert.equal(preview.body.rows.length, 2);
      assert.equal(preview.body.rows[0]?.employeeId, emp1Id);
      assert.equal(preview.body.rows[1]?.employeeId, emp2Id);
      assert.ok(preview.body.warnings.some((warning) => warning.includes('#10')));

      const afterPreview = await request<InitialBalanceOverview>(
        'GET',
        `/api/initial-balances?year=${balanceYear}`,
        { token: rrhhToken },
      );
      assert.equal(afterPreview.status, 200);
      assert.equal(afterPreview.body.imports.length, 0);
      assert.equal(afterPreview.body.balances.length, 0);

      const invalidPreviewRows = [
        {
          institutionalId: emp3InstitutionalId,
          balanceDays: '10',
          carriedOverDays: '2',
          evidenceReference: 'EVIDENCIA-VALIDA',
        },
        {
          institutionalId: emp1InstitutionalId,
          balanceDays: '3',
          carriedOverDays: '4',
          evidenceReference: 'EVIDENCIA-VALIDA',
        },
        {
          institutionalId: `NO-EXISTE-${suffix}`,
          balanceDays: '5',
          carriedOverDays: '0',
          evidenceReference: 'EVIDENCIA-VALIDA',
        },
        {
          institutionalId: emp2InstitutionalId,
          balanceDays: '-1',
          carriedOverDays: '0',
          evidenceReference: 'EVIDENCIA-VALIDA',
        },
        {
          institutionalId: emp2InstitutionalId,
          balanceDays: '2',
          carriedOverDays: '0',
          evidenceReference: '',
        },
      ];
      const invalidPreview = await request<InitialBalancePreview>(
        'POST',
        '/api/initial-balances/preview',
        {
          token: rrhhToken,
          body: {
            year: balanceYear,
            sourceReference: `RESPALDO-INVALIDO-${suffix}`,
            rows: invalidPreviewRows,
          },
        },
      );
      assert.equal(invalidPreview.status, 200);
      assert.equal(invalidPreview.body.valid, false);
      assert.equal(invalidPreview.body.rowCount, 5);
      assert.equal(invalidPreview.body.validRowCount, 1);
      const codes = new Set(invalidPreview.body.errors.map((issue) => issue.code));
      for (const expectedCode of [
        'CARRIED_EXCEEDS_BALANCE',
        'EMPLOYEE_NOT_FOUND',
        'INVALID_BALANCE',
        'EVIDENCE_REQUIRED',
        'DUPLICATE_INSTITUTIONAL_ID',
      ]) {
        assert.ok(codes.has(expectedCode), `debe reportar ${expectedCode}`);
      }
      assert.ok(invalidPreview.body.errors.every((issue) => issue.rowIndex !== null));

      const commitWithoutAuth = await request<ErrorBody>('POST', '/api/initial-balances/commit', {
        token: rrhhToken,
        body: {
          year: balanceYear,
          sourceReference: `RESPALDO-PRUEBA-${suffix}`,
          rows: validRows,
        },
      });
      assert.equal(commitWithoutAuth.status, 400);
      assert.equal(commitWithoutAuth.body.error.code, 'AUTHORIZATION_REQUIRED');

      const mixedInvalidRows = [
        validRows[0],
        {
          institutionalId: emp3InstitutionalId,
          balanceDays: '2',
          carriedOverDays: '5',
          evidenceReference: 'EVIDENCIA-INVALIDA',
        },
      ];
      const failedCommit = await request<ErrorBody>('POST', '/api/initial-balances/commit', {
        token: rrhhToken,
        body: {
          year: balanceYear,
          sourceReference: `RESPALDO-FALLIDO-${suffix}`,
          authorizationReference: `AUT-FALLIDA-${suffix}`,
          rows: mixedInvalidRows,
        },
      });
      assert.equal(failedCommit.status, 422);
      assert.equal(failedCommit.body.error.code, 'INITIAL_BALANCE_INVALID');
      const afterFailed = await request<InitialBalanceOverview>(
        'GET',
        `/api/initial-balances?year=${balanceYear}`,
        { token: rrhhToken },
      );
      assert.equal(afterFailed.body.imports.length, 0);
      assert.equal(afterFailed.body.balances.length, 0);
      const failedDbCount = await activePool.query<{ imports: string; balances: string; ledger: string }>(
        `SELECT
           (SELECT COUNT(*)::text FROM initial_balance_imports WHERE calendar_year = $1) AS imports,
           (SELECT COUNT(*)::text FROM vacation_initial_balances WHERE calendar_year = $1) AS balances,
           (SELECT COUNT(*)::text FROM vacation_ledger WHERE calendar_year = $1 AND movement_type IN ('SALDO_INICIAL', 'ARRASTRE_INICIAL')) AS ledger`,
        [balanceYear],
      );
      assert.deepEqual(failedDbCount.rows[0], { imports: '0', balances: '0', ledger: '0' });

      const commitBody = {
        year: balanceYear,
        sourceReference: `RESPALDO-PRUEBA-${suffix}`,
        authorizationReference: `AUTORIZACION-PRUEBA-${suffix}`,
        notes: 'Importación de saldos iniciales de prueba',
        rows: validRows,
      };
      const committed = await request<InitialBalanceCommitResult>(
        'POST',
        '/api/initial-balances/commit',
        { token: rrhhToken, body: commitBody },
      );
      assert.equal(committed.status, 201);
      createdImportIds.push(committed.body.id);
      assert.equal(committed.body.format, 'TECHNICAL_PROVISIONAL_V1');
      assert.equal(committed.body.year, balanceYear);
      assert.equal(committed.body.rowCount, 2);
      assert.equal(committed.body.totalBalanceDays, '35');
      assert.equal(committed.body.totalCarriedOverDays, '5.5');
      assert.equal(committed.body.authorizationReference, commitBody.authorizationReference);
      assert.equal(committed.body.rows.length, 2);
      const emp1Balance = must(
        committed.body.rows.find((row) => row.employeeId === emp1Id),
        'saldo de emp1',
      );
      assert.equal(emp1Balance.balanceDays, '15');
      assert.equal(emp1Balance.carriedOverDays, '5.5');
      assert.equal(emp1Balance.year, balanceYear);

      const ledgerResult = await activePool.query<{
        employee_id: string;
        movement_type: string;
        amount_days: string;
      }>(
        `SELECT employee_id, movement_type, amount_days::text AS amount_days
         FROM vacation_ledger
         WHERE source_import_id = $1
         ORDER BY employee_id, movement_type`,
        [committed.body.id],
      );
      assert.equal(ledgerResult.rowCount, 3);
      const ledgerAmount = (employeeId: string, movementType: string): string | null => {
        const row = ledgerResult.rows.find(
          (entry) => entry.employee_id === employeeId && entry.movement_type === movementType,
        );
        return row ? trimDecimalText(row.amount_days) : null;
      };
      assert.equal(ledgerAmount(emp1Id, 'SALDO_INICIAL'), '9.5');
      assert.equal(ledgerAmount(emp1Id, 'ARRASTRE_INICIAL'), '5.5');
      assert.equal(ledgerAmount(emp2Id, 'SALDO_INICIAL'), '20');
      assert.equal(ledgerAmount(emp2Id, 'ARRASTRE_INICIAL'), null);

      const overview = await request<InitialBalanceOverview>(
        'GET',
        `/api/initial-balances?year=${balanceYear}`,
        { token: rrhhToken },
      );
      assert.equal(overview.status, 200);
      assert.equal(overview.body.year, balanceYear);
      assert.equal(overview.body.imports.length, 1);
      assert.equal(overview.body.balances.length, 2);
      assert.equal(overview.body.imports[0]?.id, committed.body.id);
      assert.equal(overview.body.imports[0]?.format, 'TECHNICAL_PROVISIONAL_V1');

      const reconciliation = await request<InitialBalanceReconciliation>(
        'GET',
        `/api/initial-balances/reconciliation?year=${balanceYear}`,
        { token: adminToken },
      );
      assert.equal(reconciliation.status, 200);
      assert.equal(reconciliation.body.format, 'TECHNICAL_PROVISIONAL_V1');
      assert.equal(reconciliation.body.formatPending, true);
      assert.equal(reconciliation.body.reconciled, true);
      assert.equal(reconciliation.body.planillaTotalBalanceDays, '35');
      assert.equal(reconciliation.body.planillaTotalCarriedOverDays, '5.5');
      assert.equal(reconciliation.body.ledgerTotalDays, '35');
      assert.equal(reconciliation.body.ledgerCarriedOverDays, '5.5');
      assert.equal(reconciliation.body.ledgerNewDays, '29.5');
      assert.equal(reconciliation.body.differenceDays, '0');
      assert.equal(reconciliation.body.importCount, 1);
      assert.equal(reconciliation.body.balanceCount, 2);
      assert.equal(reconciliation.body.rows.length, 2);
      assert.ok(reconciliation.body.rows.every((row) => row.reconciled));
      assert.ok(reconciliation.body.rows.every((row) => row.differenceDays === '0'));

      const duplicateCommit = await request<ErrorBody>('POST', '/api/initial-balances/commit', {
        token: rrhhToken,
        body: {
          year: balanceYear,
          sourceReference: `RESPALDO-DUPLICADO-${suffix}`,
          authorizationReference: `AUT-DUPLICADA-${suffix}`,
          rows: [validRows[0]],
        },
      });
      assert.equal(duplicateCommit.status, 422);
      assert.equal(duplicateCommit.body.error.code, 'INITIAL_BALANCE_INVALID');
      assert.match(duplicateCommit.body.error.message, /error/);
      const duplicatePreview = await request<InitialBalancePreview>(
        'POST',
        '/api/initial-balances/preview',
        {
          token: rrhhToken,
          body: {
            year: balanceYear,
            sourceReference: `RESPALDO-DUPLICADO-${suffix}`,
            rows: [validRows[0]],
          },
        },
      );
      assert.equal(duplicatePreview.status, 200);
      assert.equal(duplicatePreview.body.valid, false);
      assert.ok(
        duplicatePreview.body.errors.some((issue) => issue.code === 'INITIAL_BALANCE_EXISTS'),
      );

      const overviewAfterDuplicate = await request<InitialBalanceOverview>(
        'GET',
        `/api/initial-balances?year=${balanceYear}`,
        { token: rrhhToken },
      );
      assert.equal(overviewAfterDuplicate.body.imports.length, 1);
      assert.equal(overviewAfterDuplicate.body.balances.length, 2);
    });

    await t.test('saldos iniciales: plantilla y carga por archivo Excel/CSV con unidad', async () => {
      const templateXlsx = await requestBinary(
        '/api/initial-balances/template?format=xlsx',
        rrhhToken,
      );
      assert.equal(templateXlsx.status, 200);
      assert.equal(templateXlsx.headers.get('content-type'), INITIAL_BALANCE_XLSX_MIME_TYPE);
      assert.match(
        templateXlsx.headers.get('content-disposition') ?? '',
        /attachment; filename="plantilla-saldos-iniciales\.xlsx"/,
      );
      assert.equal(templateXlsx.body.subarray(0, 2).toString(), 'PK');
      assert.deepEqual(readXlsx(templateXlsx.body)[0], [
        'institutionalId',
        'balanceDays',
        'carriedOverDays',
        'evidenceReference',
        'notes',
        'departmentCode',
        'departmentName',
      ]);
      const templateSheets = readXlsxSheets(templateXlsx.body);
      assert.deepEqual(
        templateSheets.map((sheet) => sheet.name),
        ['Saldos', 'Dos horas administrativas'],
      );
      assert.deepEqual(templateSheets[1]?.rows[0], ['Concepto', 'Detalle']);
      assert.ok(
        templateSheets[1]?.rows.some((row) => row.join(' ').includes('no acumulables')),
      );

      const templateCsv = await requestBinary(
        '/api/initial-balances/template?format=csv',
        rrhhToken,
      );
      assert.equal(templateCsv.status, 200);
      assert.ok((templateCsv.headers.get('content-type') ?? '').startsWith(INITIAL_BALANCE_CSV_MIME_TYPE));
      assert.match(
        templateCsv.headers.get('content-disposition') ?? '',
        /attachment; filename="plantilla-saldos-iniciales\.csv"/,
      );
      assert.equal(templateCsv.body[0], 0xef);
      const templateCsvText = templateCsv.body.toString('utf8');
      assert.match(templateCsvText, /Dos horas administrativas: 120 minutos \(2 horas\) al mes no acumulables/);
      assert.match(templateCsvText, /institutionalId,balanceDays,carriedOverDays/);

      const badTemplateFormat = await request<ErrorBody>(
        'GET',
        '/api/initial-balances/template?format=pdf',
        { token: rrhhToken },
      );
      assert.equal(badTemplateFormat.status, 400);
      assert.equal(badTemplateFormat.body.error.code, 'VALIDATION_ERROR');
      const forbiddenTemplate = await request<ErrorBody>(
        'GET',
        '/api/initial-balances/template?format=xlsx',
        { token: funcToken },
      );
      assert.equal(forbiddenTemplate.status, 403);

      const departmentRow = await activePool.query<{ code: string; name: string }>(
        `SELECT code, name FROM departments WHERE id = $1`,
        [departmentId],
      );
      const department = must(departmentRow.rows[0], 'unidad de prueba');

      const findFreeYear = async (start: number): Promise<number> => {
        for (let year = start; year <= 2200; year += 1) {
          const existing = await request<InitialBalanceOverview>(
            'GET',
            `/api/initial-balances?year=${year}`,
            { token: rrhhToken },
          );
          assert.equal(existing.status, 200);
          if (existing.body.imports.length === 0) {
            return year;
          }
        }
        throw new Error('No hay gestión libre para la prueba de saldos iniciales');
      };

      const csvFor = (rows: string[][]): Buffer => {
        const header = [
          'institutionalId',
          'balanceDays',
          'carriedOverDays',
          'evidenceReference',
          'notes',
          'departmentCode',
          'departmentName',
        ];
        const allRows = [header, ...rows];
        const text = allRows
          .map((row) =>
            row
              .map((cell) =>
                /[",;\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
              )
              .join(','),
          )
          .join('\r\n');
        return Buffer.from(`\uFEFF${text}\r\n`, 'utf8');
      };

      const csvYear = await findFreeYear(2180);
      const metadata = new URLSearchParams({
        year: String(csvYear),
        sourceReference: `PLANILLA-${suffix}`,
        filename: 'saldos.csv',
      });
      const mismatchCsv = csvFor([
        [
          emp1InstitutionalId,
          '15',
          '5',
          `ACTA-FILE-${suffix}-1`,
          'Correcta',
          department.code,
          department.name,
        ],
        [emp2InstitutionalId, '20', '0', `ACTA-FILE-${suffix}-2`, '', 'OTRA-UNIDAD', 'Otra unidad'],
      ]);
      const mismatchPreview = await request<InitialBalancePreview>(
        'POST',
        `/api/initial-balances/file/preview?${metadata.toString()}`,
        { token: rrhhToken, rawBody: mismatchCsv, contentType: INITIAL_BALANCE_CSV_MIME_TYPE },
      );
      assert.equal(mismatchPreview.status, 200);
      assert.equal(mismatchPreview.body.valid, false);
      assert.equal(mismatchPreview.body.validRowCount, 1);
      const mismatchIssues = mismatchPreview.body.errors.filter((issue) => issue.rowIndex === 1);
      assert.equal(mismatchIssues.length, 2);
      assert.ok(mismatchIssues.every((issue) => issue.code === 'DEPARTMENT_MISMATCH'));
      assert.equal(mismatchPreview.body.rows[0]?.departmentCode, department.code);
      assert.equal(mismatchPreview.body.rows[0]?.reportedDepartmentName, department.name);

      const validCsv = csvFor([
        [
          emp1InstitutionalId,
          '15',
          '5',
          `ACTA-FILE-${suffix}-1`,
          'Nota con, coma',
          department.code,
          department.name,
        ],
        [emp2InstitutionalId, '20', '0', `ACTA-FILE-${suffix}-2`, '', '', ''],
      ]);
      const previewQuery = new URLSearchParams({
        year: String(csvYear),
        sourceReference: `PLANILLA-${suffix}`,
        notes: 'Carga por CSV',
        filename: 'saldos.csv',
      });
      const filePreview = await request<InitialBalancePreview>(
        'POST',
        `/api/initial-balances/file/preview?${previewQuery.toString()}`,
        { token: rrhhToken, rawBody: validCsv, contentType: INITIAL_BALANCE_CSV_MIME_TYPE },
      );
      assert.equal(filePreview.status, 200);
      assert.equal(filePreview.body.valid, true);
      assert.equal(filePreview.body.rowCount, 2);
      assert.equal(filePreview.body.validRowCount, 2);
      assert.deepEqual(filePreview.body.errors, []);
      assert.equal(filePreview.body.rows[0]?.notes, 'Nota con, coma');
      assert.equal(filePreview.body.rows[1]?.reportedDepartmentCode, null);
      assert.equal(filePreview.body.rows[1]?.reportedDepartmentName, null);

      const beforeCommit = await request<InitialBalanceOverview>(
        'GET',
        `/api/initial-balances?year=${csvYear}`,
        { token: rrhhToken },
      );
      assert.equal(beforeCommit.body.imports.length, 0);
      assert.equal(beforeCommit.body.balances.length, 0);

      const unsupportedMedia = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/preview?${previewQuery.toString()}`,
        { token: rrhhToken, rawBody: validCsv, contentType: 'text/plain' },
      );
      assert.equal(unsupportedMedia.status, 415);
      assert.equal(unsupportedMedia.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');

      const forbiddenFile = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/preview?${previewQuery.toString()}`,
        { token: funcToken, rawBody: validCsv, contentType: INITIAL_BALANCE_CSV_MIME_TYPE },
      );
      assert.equal(forbiddenFile.status, 403);
      assert.equal(forbiddenFile.body.error.code, 'FORBIDDEN');

      const legacyXlsQuery = new URLSearchParams({
        year: String(csvYear),
        sourceReference: `PLANILLA-XLS-${suffix}`,
        filename: 'saldos.xls',
      });
      const legacyXls = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/preview?${legacyXlsQuery.toString()}`,
        {
          token: rrhhToken,
          rawBody: Buffer.from('contenido xls', 'utf8'),
          contentType: 'application/vnd.ms-excel',
        },
      );
      assert.equal(legacyXls.status, 400);
      assert.equal(legacyXls.body.error.code, 'UNSUPPORTED_FILE_TYPE');

      const missingColumnsQuery = new URLSearchParams({
        year: String(csvYear),
        sourceReference: `PLANILLA-COLUMNAS-${suffix}`,
        filename: 'saldos.csv',
      });
      const missingColumns = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/preview?${missingColumnsQuery.toString()}`,
        {
          token: rrhhToken,
          rawBody: Buffer.from('codigo,otra\nX,1\n', 'utf8'),
          contentType: INITIAL_BALANCE_CSV_MIME_TYPE,
        },
      );
      assert.equal(missingColumns.status, 400);
      assert.equal(missingColumns.body.error.code, 'MISSING_COLUMNS');

      const invalidXlsxQuery = new URLSearchParams({
        year: String(csvYear),
        sourceReference: `PLANILLA-XLSX-INVALIDA-${suffix}`,
        filename: 'saldos.xlsx',
      });
      const invalidXlsx = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/preview?${invalidXlsxQuery.toString()}`,
        {
          token: rrhhToken,
          rawBody: Buffer.from('no es un xlsx', 'utf8'),
          contentType: INITIAL_BALANCE_XLSX_MIME_TYPE,
        },
      );
      assert.equal(invalidXlsx.status, 400);
      assert.equal(invalidXlsx.body.error.code, 'INVALID_FILE_CONTENT');

      const emptyFile = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/preview?${previewQuery.toString()}`,
        {
          token: rrhhToken,
          rawBody: Buffer.alloc(0),
          contentType: INITIAL_BALANCE_CSV_MIME_TYPE,
        },
      );
      assert.equal(emptyFile.status, 400);
      assert.equal(emptyFile.body.error.code, 'EMPTY_FILE');

      const oversizedFile = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/preview?${previewQuery.toString()}`,
        {
          token: rrhhToken,
          rawBody: Buffer.alloc(5 * 1024 * 1024 + 1024, 0x61),
          contentType: INITIAL_BALANCE_CSV_MIME_TYPE,
        },
      );
      assert.equal(oversizedFile.status, 413);
      assert.equal(oversizedFile.body.error.code, 'PAYLOAD_TOO_LARGE');

      const commitQuery = new URLSearchParams({
        year: String(csvYear),
        sourceReference: `PLANILLA-${suffix}`,
        authorizationReference: `AUT-PLANILLA-${suffix}`,
        notes: 'Carga por CSV',
        filename: 'saldos.csv',
      });
      const committedCsv = await request<InitialBalanceCommitResult>(
        'POST',
        `/api/initial-balances/file/commit?${commitQuery.toString()}`,
        { token: rrhhToken, rawBody: validCsv, contentType: INITIAL_BALANCE_CSV_MIME_TYPE },
      );
      assert.equal(committedCsv.status, 201);
      createdImportIds.push(committedCsv.body.id);
      assert.equal(committedCsv.body.year, csvYear);
      assert.equal(committedCsv.body.sourceReference, `PLANILLA-${suffix}`);
      assert.equal(committedCsv.body.authorizationReference, `AUT-PLANILLA-${suffix}`);
      assert.equal(committedCsv.body.rowCount, 2);
      assert.equal(committedCsv.body.totalBalanceDays, '35');
      assert.equal(committedCsv.body.totalCarriedOverDays, '5');
      assert.equal(committedCsv.body.rows.length, 2);
      assert.equal(
        committedCsv.body.rows.find((row) => row.employeeId === emp1Id)?.notes,
        'Nota con, coma',
      );
      const afterCsvCommit = await request<InitialBalanceOverview>(
        'GET',
        `/api/initial-balances?year=${csvYear}`,
        { token: rrhhToken },
      );
      assert.equal(afterCsvCommit.body.imports.length, 1);
      assert.equal(afterCsvCommit.body.balances.length, 2);

      const duplicateCsv = await request<ErrorBody>(
        'POST',
        `/api/initial-balances/file/commit?${commitQuery.toString()}`,
        { token: rrhhToken, rawBody: validCsv, contentType: INITIAL_BALANCE_CSV_MIME_TYPE },
      );
      assert.equal(duplicateCsv.status, 422);
      assert.equal(duplicateCsv.body.error.code, 'INITIAL_BALANCE_INVALID');

      const xlsxYear = await findFreeYear(csvYear + 1);
      const xlsxBuffer = buildXlsx([
        [
          'institutionalId',
          'balanceDays',
          'carriedOverDays',
          'evidenceReference',
          'notes',
          'departmentCode',
          'departmentName',
        ],
        [
          emp1InstitutionalId,
          '10',
          '2',
          `ACTA-XLSX-${suffix}-1`,
          'Nota XLSX',
          department.code,
          department.name,
        ],
        [emp2InstitutionalId, '5', '0', `ACTA-XLSX-${suffix}-2`, '', '', ''],
      ]);
      const xlsxPreviewQuery = new URLSearchParams({
        year: String(xlsxYear),
        sourceReference: `PLANILLA-XLSX-${suffix}`,
        filename: 'saldos.xlsx',
      });
      const xlsxPreview = await request<InitialBalancePreview>(
        'POST',
        `/api/initial-balances/file/preview?${xlsxPreviewQuery.toString()}`,
        { token: rrhhToken, rawBody: xlsxBuffer, contentType: INITIAL_BALANCE_XLSX_MIME_TYPE },
      );
      assert.equal(xlsxPreview.status, 200);
      assert.equal(xlsxPreview.body.valid, true);
      assert.equal(xlsxPreview.body.validRowCount, 2);
      assert.equal(xlsxPreview.body.totalBalanceDays, '15');
      assert.equal(xlsxPreview.body.totalCarriedOverDays, '2');
      assert.equal(xlsxPreview.body.rows[0]?.notes, 'Nota XLSX');
      assert.equal(xlsxPreview.body.rows[0]?.departmentCode, department.code);

      const xlsxCommitQuery = new URLSearchParams({
        year: String(xlsxYear),
        sourceReference: `PLANILLA-XLSX-${suffix}`,
        authorizationReference: `AUT-XLSX-${suffix}`,
        filename: 'saldos.xlsx',
      });
      const committedXlsx = await request<InitialBalanceCommitResult>(
        'POST',
        `/api/initial-balances/file/commit?${xlsxCommitQuery.toString()}`,
        { token: rrhhToken, rawBody: xlsxBuffer, contentType: INITIAL_BALANCE_XLSX_MIME_TYPE },
      );
      assert.equal(committedXlsx.status, 201);
      createdImportIds.push(committedXlsx.body.id);
      assert.equal(committedXlsx.body.year, xlsxYear);
      assert.equal(committedXlsx.body.rowCount, 2);
      assert.equal(committedXlsx.body.totalBalanceDays, '15');
      assert.equal(committedXlsx.body.totalCarriedOverDays, '2');
      const reconciliation = await request<InitialBalanceReconciliation>(
        'GET',
        `/api/initial-balances/reconciliation?year=${xlsxYear}`,
        { token: rrhhToken },
      );
      assert.equal(reconciliation.status, 200);
      assert.equal(reconciliation.body.reconciled, true);
    });

    await t.test('auditoría de acciones de Etapa 3 sin datos sensibles', async () => {
      const audit = await request<
        { action: string; detail: Record<string, unknown> | null; outcome: string }[]
      >('GET', '/api/audit-logs?limit=200', { token: adminToken });
      assert.equal(audit.status, 200);
      const actions = new Set(audit.body.map((entry) => entry.action));
      for (const expected of [
        'schedule.create',
        'employee.schedule.assign',
        'employee.schedule.update',
        'vacation_entitlement.create',
        'vacation_accrual.create',
        'calendar.settings.update',
        'holiday.import',
        'initial_balance.commit',
      ]) {
        assert.ok(actions.has(expected), `debe auditar ${expected}`);
      }
      const asText = JSON.stringify(audit.body);
      assert.ok(!asText.includes(PASSWORD));
      assert.ok(!asText.includes('scrypt$'));
      assert.ok(!asText.includes(JWT_SECRET));
    });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    try {
      await activePool.query(
        `UPDATE system_parameters
         SET value = $1::jsonb, updated_at = now(), updated_by = NULL
         WHERE key = 'holiday_in_vacation_range_policy'`,
        [initialPolicyValueText],
      );
      await activePool.query(
        `DELETE FROM audit_logs
         WHERE actor_user_id = ANY($1::uuid[]) OR entity_id = ANY($2::text[])`,
        [
          createdUserIds,
          [
            ...createdUserIds,
            ...createdEmployeeIds,
            ...createdDepartmentIds,
            ...createdScheduleIds,
            ...createdEntitlementVersionIds,
            ...createdAccrualVersionIds,
            ...createdCalendarYearIds,
            ...createdImportIds,
          ],
        ],
      );
      await activePool.query(
        `DELETE FROM vacation_ledger
         WHERE employee_id = ANY($1::uuid[])
            OR source_import_id = ANY($2::uuid[])
            OR created_by = ANY($3::uuid[])`,
        [createdEmployeeIds, createdImportIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM vacation_initial_balances
         WHERE employee_id = ANY($1::uuid[])
            OR import_id = ANY($2::uuid[])
            OR import_id IN (
              SELECT id FROM initial_balance_imports WHERE imported_by = ANY($3::uuid[])
            )`,
        [createdEmployeeIds, createdImportIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM initial_balance_imports
         WHERE id = ANY($1::uuid[]) OR imported_by = ANY($2::uuid[])`,
        [createdImportIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM employee_schedule_assignments
         WHERE employee_id = ANY($1::uuid[])
            OR schedule_id = ANY($2::uuid[])
            OR created_by = ANY($3::uuid[])`,
        [createdEmployeeIds, createdScheduleIds, createdUserIds],
      );
      await activePool.query('DELETE FROM schedule_segments WHERE schedule_id = ANY($1::uuid[])', [
        createdScheduleIds,
      ]);
      await activePool.query(
        `DELETE FROM work_schedules
         WHERE id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])`,
        [createdScheduleIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM cas_records
         WHERE employee_id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])`,
        [createdEmployeeIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM vacation_entitlement_ranges
         WHERE version_id = ANY($1::uuid[])
            OR version_id IN (
              SELECT id FROM vacation_entitlement_versions WHERE created_by = ANY($2::uuid[])
            )`,
        [createdEntitlementVersionIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM vacation_entitlement_versions
         WHERE id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])`,
        [createdEntitlementVersionIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM vacation_accrual_rates
         WHERE version_id = ANY($1::uuid[])
            OR version_id IN (
              SELECT id FROM vacation_accrual_versions WHERE created_by = ANY($2::uuid[])
            )`,
        [createdAccrualVersionIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM vacation_accrual_versions
         WHERE id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])`,
        [createdAccrualVersionIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM holidays
         WHERE calendar_year_id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])`,
        [createdCalendarYearIds, createdUserIds],
      );
      await activePool.query(
        `DELETE FROM work_calendars
         WHERE id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])`,
        [createdCalendarYearIds, createdUserIds],
      );
      await activePool.query('DELETE FROM employees WHERE id = ANY($1::uuid[])', [
        createdEmployeeIds,
      ]);
      await activePool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
      await activePool.query('DELETE FROM departments WHERE id = ANY($1::uuid[])', [
        createdDepartmentIds,
      ]);
    } catch (error) {
      console.error(
        '[test] Error en limpieza de Etapa 3:',
        error instanceof Error ? error.message : error,
      );
    }
    await activePool.end();
  }
});
