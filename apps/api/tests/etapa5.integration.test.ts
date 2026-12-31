import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type {
  AuthResponse,
  VacationBalanceSummary,
  VacationLedgerMovement,
  VacationRequest,
  VacationRequestActiveBlock,
  VacationRequestAttachment,
  VacationRequestPreview,
  VacationRequestRules,
  VacationRequestUsage,
  VacationRequestVerification,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { config } from '../src/config/env.js';
import { createPool } from '../src/database/pool.js';
import { todayIsoLocal } from '../src/shared/dates.js';

const PASSWORD = 'Clave-Etapa5-2026!';
const JWT_SECRET = 'secreto-etapa5-integracion-con-mas-de-32-caracteres-abcdef';

interface RequestOptions {
  token?: string;
  body?: unknown;
}

interface ApiResult<T> {
  status: number;
  body: T;
}

interface ErrorBody {
  error: { code: string; message: string };
}

interface BinaryResult {
  status: number;
  contentType: string | null;
  contentDisposition: string | null;
  nosniff: string | null;
  bytes: Buffer;
}

function must<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
}

function errorCode(body: unknown): string {
  return (body as ErrorBody).error.code;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function isoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function pdfBytes(text = 'documento de respaldo'): Buffer {
  return Buffer.from(`%PDF-1.4\n${text}\n%%EOF`, 'latin1');
}

const databaseUrl = config.databaseUrl;
let pool: Pool | null = null;
let skipReason: string | false = 'DATABASE_URL no configurada en .env';

if (databaseUrl) {
  pool = createPool(databaseUrl);
  const check = await pool.query<{
    requests: string | null;
    attachments: string | null;
    start_date: boolean;
    mark_parameter: string | null;
  }>(
    `SELECT
       to_regclass('public.vacation_requests') AS requests,
       to_regclass('public.vacation_request_attachments') AS attachments,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'vacation_requests'
           AND column_name = 'start_date'
       ) AS start_date,
       (SELECT value::text FROM system_parameters WHERE key = 'mark_tolerance_minutes') AS mark_parameter`,
  );
  const row = check.rows[0];
  if (!row?.requests || !row.attachments || !row.start_date || row.mark_parameter === null) {
    skipReason = 'Migración 0005 no aplicada; ejecute npm run migrate -w api';
    await pool.end();
    pool = null;
  } else {
    skipReason = false;
  }
}

test(
  'Etapa 5: boletas por tipo, adjuntos, límites, anticipación y bloqueos (integración)',
  { skip: skipReason },
  async (t) => {
    const activePool = must(pool, 'Pool de integración no inicializado');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    const key = suffix.toLowerCase();

    const createdUserIds: string[] = [];
    const createdEmployeeIds: string[] = [];
    const createdDepartmentIds: string[] = [];
    const createdScheduleIds: string[] = [];
    let calendarYearId: string | null = null;

    const yearRow = await activePool.query<{ year: number }>(
      `SELECT y AS year
       FROM generate_series(2090, 2190) AS y
       WHERE NOT EXISTS (SELECT 1 FROM work_calendars wc WHERE wc.year = y)
         AND NOT EXISTS (SELECT 1 FROM vacation_year_closures c WHERE c.from_year = y)
       ORDER BY y ASC
       LIMIT 1`,
    );
    const testYear = must(yearRow.rows[0], 'No se encontró una gestión libre para pruebas').year;

    const firstSunday = new Date(testYear, 2, 1, 12, 0, 0, 0);
    while (firstSunday.getDay() !== 0) {
      firstSunday.setDate(firstSunday.getDate() + 1);
    }
    const emergencyDate = isoDate(addDays(firstSunday, 1));
    const normalDate = isoDate(addDays(firstSunday, 8));
    const normalDateObject = addDays(firstSunday, 8);
    const rangeEnd = isoDate(addDays(normalDateObject, 2));
    const saturday = isoDate(addDays(normalDateObject, 5));
    const sunday = isoDate(addDays(normalDateObject, 6));
    const sixDayEnd = isoDate(addDays(normalDateObject, 7));
    const elevenDayEnd = isoDate(addDays(normalDateObject, 14));
    const holidayRangeStart = isoDate(addDays(normalDateObject, 7));
    const holidayDate = isoDate(addDays(normalDateObject, 9));
    const holidayRangeEnd = isoDate(addDays(normalDateObject, 11));
    const emergencyMonth = emergencyDate.slice(0, 7);

    const adminEmail = `admin.${key}@etapa5.agemed.test`;
    const adminUsername = `admin_${key}`;
    const adminHash = await hashPassword(PASSWORD);
    const adminInsert = await activePool.query<{ id: string }>(
      `INSERT INTO users (email, username, first_name, last_name, password_hash)
       VALUES ($1, $2, 'Admin', 'Etapa5', $3) RETURNING id`,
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

    const departmentInsert = await activePool.query<{ id: string }>(
      `INSERT INTO departments (code, name)
       VALUES ($1, $2) RETURNING id`,
      [`E5-${suffix}`, `Unidad de pruebas Etapa 5 ${suffix}`],
    );
    const departmentId = must(departmentInsert.rows[0], 'No se creó la unidad de pruebas').id;
    createdDepartmentIds.push(departmentId);

    const calendarInsert = await activePool.query<{ id: string }>(
      `INSERT INTO work_calendars (year, name, active, created_by)
       VALUES ($1, $2, TRUE, $3) RETURNING id`,
      [testYear, `Calendario de pruebas Etapa 5 ${suffix}`, adminId],
    );
    calendarYearId = must(calendarInsert.rows[0], 'No se creó el calendario de pruebas').id;

    const app = createApp({
      checkDatabase: async () => 'up',
      pool: activePool,
      jwtSecret: JWT_SECRET,
      accessTokenTtlSeconds: 900,
      refreshTokenTtlSeconds: 3600,
      now: () => firstSunday,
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
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      const text = await response.text();
      return {
        status: response.status,
        body: (text ? JSON.parse(text) : null) as T,
      };
    };

    const upload = async (
      token: string,
      requestId: string,
      fileName: string,
      contentType: string,
      content: Buffer,
    ): Promise<ApiResult<VacationRequestAttachment | ErrorBody>> => {
      const response = await fetch(
        `${baseUrl}/api/vacation-requests/${requestId}/attachments?filename=${encodeURIComponent(fileName)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': contentType,
          },
          body: new Uint8Array(content),
          signal: AbortSignal.timeout(20_000),
        },
      );
      const text = await response.text();
      return {
        status: response.status,
        body: (text ? JSON.parse(text) : null) as VacationRequestAttachment | ErrorBody,
      };
    };

    const download = async (
      token: string,
      requestId: string,
      attachmentId: string,
    ): Promise<BinaryResult> => {
      const response = await fetch(
        `${baseUrl}/api/vacation-requests/${requestId}/attachments/${attachmentId}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(20_000),
        },
      );
      const array = await response.arrayBuffer();
      return {
        status: response.status,
        contentType: response.headers.get('content-type'),
        contentDisposition: response.headers.get('content-disposition'),
        nosniff: response.headers.get('x-content-type-options'),
        bytes: Buffer.from(array),
      };
    };

    const login = (username: string, password: string) =>
      request<AuthResponse>('POST', '/api/auth/login', { body: { username, password } });

    const preview = (token: string, body: unknown) =>
      request<VacationRequestPreview>('POST', '/api/vacation-requests/preview', {
        token,
        body,
      });

    const getSummary = (token: string, employeeId: string) =>
      request<VacationBalanceSummary>(
        'GET',
        `/api/vacation-balances/employees/${employeeId}/summary?year=${testYear}`,
        { token },
      );

    try {
      let adminToken = '';
      let rrhhToken = '';
      let approverToken = '';
      let approver2Token = '';
      let funcToken = '';
      let func2Token = '';
      let funcDocToken = '';
      let funcEventualToken = '';
      let supEmployeeId = '';
      let sup2EmployeeId = '';
      let empId = '';
      let emp2Id = '';
      let empDocId = '';
      let empEventualId = '';

      await t.test('preparación aislada de usuarios, funcionarios, horarios y saldos', async () => {
        const adminLogin = await login(adminUsername, PASSWORD);
        assert.equal(adminLogin.status, 200);
        adminToken = adminLogin.body.accessToken;

        const createUser = async (label: string, role: string) => {
          const email = `${label}.${key}@etapa5.agemed.test`;
          const created = await request<{ id: string; username: string; permissions: string[] }>(
            'POST',
            '/api/users',
            {
              token: adminToken,
              body: {
                email,
                firstName: label,
                lastName: suffix,
                password: PASSWORD,
                roles: [role],
              },
            },
          );
          assert.equal(created.status, 201, `crear usuario ${label}`);
          createdUserIds.push(created.body.id);
          const logged = await login(created.body.username, PASSWORD);
          assert.equal(logged.status, 200, `login ${label}`);
          return {
            id: created.body.id,
            token: logged.body.accessToken,
            permissions: logged.body.user.permissions,
          };
        };

        const rrhh = await createUser('rrhh', 'RRHH');
        const approver = await createUser('apro', 'APROBADOR');
        const approver2 = await createUser('apro2', 'APROBADOR');
        const func = await createUser('func', 'FUNCIONARIO');
        const func2 = await createUser('func2', 'FUNCIONARIO');
        const funcDoc = await createUser('funcdoc', 'FUNCIONARIO');
        const funcEventual = await createUser('funcev', 'FUNCIONARIO');

        rrhhToken = rrhh.token;
        approverToken = approver.token;
        approver2Token = approver2.token;
        funcToken = func.token;
        func2Token = func2.token;
        funcDocToken = funcDoc.token;
        funcEventualToken = funcEventual.token;

        assert.ok(func.permissions.includes('vacation-requests.write'));
        assert.ok(func.permissions.includes('vacation-balances.read'));
        assert.ok(!func.permissions.includes('vacation-requests.approve'));
        assert.ok(!func.permissions.includes('vacation-requests.consolidate'));
        assert.ok(approver.permissions.includes('vacation-requests.approve'));
        assert.ok(!approver.permissions.includes('vacation-requests.consolidate'));
        assert.ok(rrhh.permissions.includes('vacation-requests.consolidate'));
        assert.ok(!rrhh.permissions.includes('vacation-requests.approve'));

        const createEmployee = async (
          label: string,
          userId: string | null,
          institutional: string,
          relation: 'ITEM' | 'EVENTUAL' = 'ITEM',
        ) => {
          const inserted = await activePool.query<{ id: string }>(
            `INSERT INTO employees (
               user_id, institutional_id, ci, first_name, last_name, email, department_id,
               position, hire_date, recognized_seniority_date, created_by,
               labor_relation_type, item_number, eventual_months
             )
             VALUES ($1, $2, '70000001', $3, $4, $5, $6, 'Analista', '2018-01-01', '2018-01-01', $7,
                     $8, $9, $10)
             RETURNING id`,
            [
              userId,
              `E5-${suffix}-${institutional}`,
              label,
              suffix,
              `${key}.${label}@etapa5.agemed.test`,
              departmentId,
              adminId,
              relation,
              relation === 'ITEM' ? 10 : null,
              relation === 'EVENTUAL' ? 6 : null,
            ],
          );
          const id = must(inserted.rows[0], `No se creó el funcionario ${label}`).id;
          createdEmployeeIds.push(id);
          return id;
        };

        supEmployeeId = await createEmployee('sup', approver.id, 'SUP');
        sup2EmployeeId = await createEmployee('sup2', approver2.id, 'SUP2');
        empId = await createEmployee('emp', func.id, 'EMP');
        emp2Id = await createEmployee('emp2', func2.id, 'EMP2');
        empDocId = await createEmployee('empdoc', funcDoc.id, 'DOC');
        empEventualId = await createEmployee(
          'empev',
          funcEventual.id,
          'EMPEV',
          'EVENTUAL',
        );

        await activePool.query(
          `INSERT INTO employee_supervisors (employee_id, supervisor_id, valid_from, created_by)
           VALUES ($1, $2, '2020-01-01', $3),
                  ($4, $2, '2020-01-01', $3),
                  ($5, $6, '2020-01-01', $3)`,
          [empId, supEmployeeId, adminId, emp2Id, empDocId, sup2EmployeeId],
        );

        const createSchedule = async (label: string, type: string) => {
          const inserted = await activePool.query<{ id: string }>(
            `INSERT INTO work_schedules (code, name, schedule_type, active, created_by)
             VALUES ($1, $2, $3, TRUE, $4) RETURNING id`,
            [`E5-${suffix}-${label}`, `Horario de pruebas ${label}`, type, adminId],
          );
          const id = must(inserted.rows[0], `No se creó el horario ${label}`).id;
          createdScheduleIds.push(id);
          return id;
        };

        const continuousScheduleId = await createSchedule('CONT', 'CONTINUO');
        const lactanciaScheduleId = await createSchedule('LACT', 'LACTANCIA');
        const docenciaScheduleId = await createSchedule('DOC', 'ESTUDIANTIL_DOCENCIA');

        await activePool.query(
          `INSERT INTO employee_schedule_assignments (
             employee_id, schedule_id, valid_from, created_by
           )
           VALUES ($1, $2, '2020-01-01', $5),
                  ($3, $4, '2020-01-01', $5)`,
          [empId, continuousScheduleId, emp2Id, lactanciaScheduleId, adminId],
        );
        await activePool.query(
          `INSERT INTO employee_schedule_assignments (
             employee_id, schedule_id, valid_from, created_by
           )
           VALUES ($1, $2, '2020-01-01', $3)`,
          [empDocId, docenciaScheduleId, adminId],
        );

        const seedMovement = async (
          employeeId: string,
          amountDays: string,
          seedKey: string,
        ): Promise<void> => {
          await activePool.query(
            `INSERT INTO vacation_ledger (
               employee_id, calendar_year, movement_type, reference_type, reference_id,
               amount_days, description, effective_date, created_by, metadata, idempotency_key
             )
             VALUES ($1, $2, 'SALDO_INICIAL', 'TEST_SEED', NULL, $3, $4, $5, $6, '{}'::jsonb, $7)`,
            [
              employeeId,
              testYear,
              amountDays,
              `Semilla de prueba Etapa 5 ${seedKey}`,
              `${testYear}-01-01`,
              adminId,
              `test:etapa5:${key}:${seedKey}`,
            ],
          );
        };

        await seedMovement(empId, '20', 'emp');
        await seedMovement(emp2Id, '10', 'emp2');
        await seedMovement(empDocId, '10', 'empdoc');
        await seedMovement(supEmployeeId, '5', 'sup');

        assert.equal(todayIsoLocal(firstSunday), isoDate(firstSunday));
      });

      await t.test('reglas, uso y alcance de consultas por rol', async () => {
        const rules = await request<VacationRequestRules>('GET', '/api/vacation-requests/rules', {
          token: funcToken,
        });
        assert.equal(rules.status, 200);
        assert.equal(rules.body.permitAnnualLimitDays, '2');
        assert.equal(rules.body.twoHoursMonthlyLimitMinutes, 120);
        assert.deepEqual(rules.body.twoHoursAllowedMinutes, [30, 60, 90, 120]);
        assert.equal(rules.body.twoHoursMinimumAnticipationHours, 24);
        assert.equal(rules.body.aCuentaAnnualLimitDays, '5');
        assert.equal(rules.body.aCuentaMinimumAnticipationHours, 24);
        assert.equal(rules.body.markToleranceMinutes, 5);
        assert.equal(rules.body.attachmentMaxBytes, 2_097_152);
        assert.deepEqual(rules.body.attachmentMimeTypes, [
          'application/pdf',
          'image/png',
          'image/jpeg',
        ]);
        assert.deepEqual(rules.body.halfDayPendingScheduleTypes, ['ESTUDIANTIL_DOCENCIA']);
        assert.equal(rules.body.holidayInVacationRangePolicy, 'EXCLUIR');
        assert.ok(rules.body.notes.some((note) => note.includes('EXCLUIR')));

        const usage = await request<VacationRequestUsage>(
          'GET',
          `/api/vacation-requests/usage?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(usage.status, 200);
        assert.equal(usage.body.permitUsedDays, '0');
        assert.equal(usage.body.permitAvailableDays, '2');
        assert.equal(usage.body.aCuentaUsedDays, '0');
        assert.equal(usage.body.aCuentaAvailableDays, '5');
        assert.equal(usage.body.twoHoursUsedMinutes, 0);
        assert.equal(usage.body.twoHoursAvailableMinutes, 120);
        assert.deepEqual(usage.body.activeRequests, []);

        const blocks = await request<VacationRequestActiveBlock[]>(
          'GET',
          '/api/vacation-requests/active-blocks',
          { token: funcToken },
        );
        assert.equal(blocks.status, 200);
        assert.deepEqual(blocks.body, []);

        const foreignBlocks = await request<ErrorBody>(
          'GET',
          `/api/vacation-requests/active-blocks?employeeId=${emp2Id}`,
          { token: funcToken },
        );
        assert.equal(foreignBlocks.status, 403);

        const approverBlocks = await request<VacationRequestActiveBlock[]>(
          'GET',
          `/api/vacation-requests/active-blocks?employeeId=${empId}`,
          { token: approverToken },
        );
        assert.equal(approverBlocks.status, 200);

        const rrhhUsage = await request<VacationRequestUsage>(
          'GET',
          `/api/vacation-requests/usage?employeeId=${empId}&year=${testYear}`,
          { token: rrhhToken },
        );
        assert.equal(rrhhUsage.status, 200);

        const foreignUsage = await request<ErrorBody>(
          'GET',
          `/api/vacation-requests/usage?employeeId=${emp2Id}&year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(foreignUsage.status, 403);

        const noToken = await request<ErrorBody>('GET', '/api/vacation-requests/rules');
        assert.equal(noToken.status, 401);

        const foreignPreview = await request<ErrorBody>('POST', '/api/vacation-requests/preview', {
          token: funcToken,
          body: {
            employeeId: emp2Id,
            vacationType: 'PERMISO_CON_GOCE',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            portion: 'DIA_COMPLETO',
          },
        });
        assert.equal(foreignPreview.status, 403);
      });

      await t.test('previsualización de reglas por tipo, calendario y feriados', async () => {
        const permit = await preview(funcToken, {
          vacationType: 'PERMISO_CON_GOCE',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          portion: 'DIA_COMPLETO',
        });
        assert.equal(permit.status, 200);
        assert.equal(permit.body.valid, true);
        assert.equal(permit.body.computedDays, '1');
        assert.equal(permit.body.attachmentRequired, true);
        assert.equal(permit.body.justificationRequired, false);
        assert.equal(permit.body.markToleranceMinutes, 5);
        assert.equal(permit.body.holidayPolicy, 'EXCLUIR');
        assert.equal(permit.body.employeeId, empId);
        assert.equal(permit.body.institutionalId, `E5-${suffix}-EMP`);
        assert.equal(permit.body.ci, '70000001');
        assert.equal(permit.body.employeeName, `emp ${suffix}`);
        assert.equal(permit.body.departmentName, `Unidad de pruebas Etapa 5 ${suffix}`);
        assert.equal(permit.body.position, 'Analista');
        assert.equal(permit.body.laborRelationType, 'ITEM');
        assert.equal(permit.body.itemNumber, 10);
        assert.equal(permit.body.eventualMonths, null);
        assert.equal(permit.body.contractRelationType, null);
        assert.equal(permit.body.justification, null);

        const weekendPermit = await preview(funcToken, {
          vacationType: 'PERMISO_CON_GOCE',
          year: testYear,
          startDate: saturday,
          endDate: saturday,
          portion: 'DIA_COMPLETO',
        });
        assert.equal(weekendPermit.status, 200);
        assert.equal(weekendPermit.body.valid, false);
        assert.ok(
          weekendPermit.body.errors.some((issue) => issue.code === 'WEEKEND_NOT_ALLOWED'),
        );

        const normalTwoHours = await preview(funcToken, {
          vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          minutes: 120,
          dayMoment: 'INICIO_JORNADA',
          firstMarkTime: '08:00',
        });
        assert.equal(normalTwoHours.status, 200);
        assert.equal(normalTwoHours.body.valid, true);
        assert.equal(normalTwoHours.body.modality, 'NORMAL');
        assert.equal(normalTwoHours.body.minutes, 120);

        const emergencyWithoutReason = await preview(funcToken, {
          vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
          year: testYear,
          startDate: emergencyDate,
          endDate: emergencyDate,
          minutes: 60,
          dayMoment: 'MEDIO_JORNADA',
          firstMarkTime: '10:00',
          secondMarkTime: '11:00',
        });
        assert.equal(emergencyWithoutReason.status, 200);
        assert.equal(emergencyWithoutReason.body.valid, false);
        assert.equal(emergencyWithoutReason.body.modality, 'EMERGENCIA');
        assert.ok(
          emergencyWithoutReason.body.errors.some(
            (issue) => issue.code === 'EMERGENCY_JUSTIFICATION_REQUIRED',
          ),
        );

        const emergencyWithReason = await preview(funcToken, {
          vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
          year: testYear,
          startDate: emergencyDate,
          endDate: emergencyDate,
          minutes: 60,
          dayMoment: 'MEDIO_JORNADA',
          firstMarkTime: '10:00',
          secondMarkTime: '11:00',
          justification: 'Emergencia familiar',
        });
        assert.equal(emergencyWithReason.status, 200);
        assert.equal(emergencyWithReason.body.valid, true);
        assert.equal(emergencyWithReason.body.modality, 'EMERGENCIA');

        const invalidBlock = await preview(funcToken, {
          vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          minutes: 45,
          dayMoment: 'INICIO_JORNADA',
          firstMarkTime: '08:00',
        });
        assert.equal(invalidBlock.status, 200);
        assert.ok(invalidBlock.body.errors.some((issue) => issue.code === 'INVALID_TWO_HOURS_BLOCK'));

        const unexpectedSecondMark = await preview(funcToken, {
          vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          minutes: 60,
          dayMoment: 'INICIO_JORNADA',
          firstMarkTime: '08:00',
          secondMarkTime: '09:00',
        });
        assert.equal(unexpectedSecondMark.status, 200);
        assert.ok(
          unexpectedSecondMark.body.errors.some(
            (issue) => issue.code === 'UNEXPECTED_SECOND_MARK',
          ),
        );

        const invalidMarkOrder = await preview(funcToken, {
          vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          minutes: 60,
          dayMoment: 'MEDIO_JORNADA',
          firstMarkTime: '11:00',
          secondMarkTime: '10:00',
        });
        assert.equal(invalidMarkOrder.status, 200);
        assert.ok(
          invalidMarkOrder.body.errors.some((issue) => issue.code === 'INVALID_MARK_ORDER'),
        );

        const programmed = await preview(funcToken, {
          vacationType: 'VACACION_PROGRAMADA',
          year: testYear,
          startDate: normalDate,
          endDate: rangeEnd,
          portion: 'DIA_COMPLETO',
          justification: 'Planificación de vacaciones',
        });
        assert.equal(programmed.status, 200);
        assert.equal(programmed.body.valid, true);
        assert.equal(programmed.body.computedDays, '3');

        const weekendVacation = await preview(funcToken, {
          vacationType: 'VACACION_PROGRAMADA',
          year: testYear,
          startDate: saturday,
          endDate: sunday,
          portion: 'DIA_COMPLETO',
          justification: 'Rango sin días laborables',
        });
        assert.equal(weekendVacation.status, 200);
        assert.ok(weekendVacation.body.errors.some((issue) => issue.code === 'NO_BUSINESS_DAYS'));

        const noAnticipation = await preview(funcToken, {
          vacationType: 'VACACION_A_CUENTA',
          year: testYear,
          startDate: emergencyDate,
          endDate: emergencyDate,
          portion: 'DIA_COMPLETO',
          justification: 'Sin anticipación suficiente',
        });
        assert.equal(noAnticipation.status, 200);
        assert.ok(
          noAnticipation.body.errors.some((issue) => issue.code === 'INSUFFICIENT_ANTICIPATION'),
        );

        const sixDays = await preview(funcToken, {
          vacationType: 'VACACION_A_CUENTA',
          year: testYear,
          startDate: normalDate,
          endDate: sixDayEnd,
          portion: 'DIA_COMPLETO',
          justification: 'Excede el tope anual de vacación a cuenta',
        });
        assert.equal(sixDays.status, 200);
        assert.ok(
          sixDays.body.errors.some((issue) => issue.code === 'A_CUENTA_ANNUAL_LIMIT_EXCEEDED'),
        );

        const insufficientBalance = await preview(func2Token, {
          vacationType: 'VACACION_PROGRAMADA',
          year: testYear,
          startDate: normalDate,
          endDate: elevenDayEnd,
          portion: 'DIA_COMPLETO',
          justification: 'Excede el saldo disponible',
        });
        assert.equal(insufficientBalance.status, 200);
        assert.ok(
          insufficientBalance.body.errors.some(
            (issue) => issue.code === 'INSUFFICIENT_VACATION_BALANCE',
          ),
        );

        const lactanciaHalfDay = await preview(func2Token, {
          vacationType: 'VACACION_PROGRAMADA',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          portion: 'MEDIO_DIA',
          justification: 'Medio día de vacaciones',
        });
        assert.equal(lactanciaHalfDay.status, 200);
        assert.equal(lactanciaHalfDay.body.valid, true);
        assert.equal(lactanciaHalfDay.body.computedDays, '0.5');

        const docenciaHalfDay = await preview(funcDocToken, {
          vacationType: 'VACACION_PROGRAMADA',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          portion: 'MEDIO_DIA',
          justification: 'Medio día en horario docente',
        });
        assert.equal(docenciaHalfDay.status, 200);
        assert.ok(
          docenciaHalfDay.body.errors.some((issue) => issue.code === 'HALF_DAY_PENDING_RRHH'),
        );

        const holidayInsert = await activePool.query<{ id: string }>(
          `INSERT INTO holidays (calendar_year_id, holiday_date, name, created_by)
           VALUES ($1, $2, 'Feriado de prueba Etapa 5', $3) RETURNING id`,
          [must(calendarYearId, 'calendario'), holidayDate, adminId],
        );
        const holidayId = must(holidayInsert.rows[0], 'feriado de prueba').id;
        try {
          const holidayRange = await preview(funcToken, {
            vacationType: 'VACACION_PROGRAMADA',
            year: testYear,
            startDate: holidayRangeStart,
            endDate: holidayRangeEnd,
            portion: 'DIA_COMPLETO',
            justification: 'Rango con feriado intermedio excluido del saldo',
          });
          assert.equal(holidayRange.status, 200);
          assert.equal(holidayRange.body.valid, true);
          assert.equal(holidayRange.body.computedDays, '4');
          assert.equal(holidayRange.body.holidayPolicy, 'EXCLUIR');
          assert.equal(holidayRange.body.holidayPolicyApplied, 'EXCLUIR');
          assert.equal(holidayRange.body.holidaysInRange.length, 1);
          assert.equal(holidayRange.body.holidaysInRange[0]?.date, holidayDate);

          const holidayPermit = await preview(funcToken, {
            vacationType: 'PERMISO_CON_GOCE',
            year: testYear,
            startDate: holidayDate,
            endDate: holidayDate,
            portion: 'DIA_COMPLETO',
          });
          assert.equal(holidayPermit.status, 200);
          assert.ok(holidayPermit.body.errors.some((issue) => issue.code === 'HOLIDAY_NOT_ALLOWED'));
        } finally {
          await activePool.query('DELETE FROM holidays WHERE id = $1', [holidayId]);
        }

        const yearMismatch = await preview(funcToken, {
          vacationType: 'VACACION_PROGRAMADA',
          year: testYear + 1,
          startDate: normalDate,
          endDate: rangeEnd,
          portion: 'DIA_COMPLETO',
          justification: 'Gestión incoherente',
        });
        assert.equal(yearMismatch.status, 200);
        assert.ok(
          yearMismatch.body.errors.some((issue) => issue.code === 'REQUEST_YEAR_MISMATCH'),
        );
      });

      await t.test('relación laboral Eventual bloquea dos horas administrativas', async () => {
        const eventualPermit = await preview(funcEventualToken, {
          vacationType: 'PERMISO_CON_GOCE',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          portion: 'DIA_COMPLETO',
        });
        assert.equal(eventualPermit.status, 200);
        assert.equal(eventualPermit.body.valid, true);
        assert.equal(eventualPermit.body.employeeId, empEventualId);
        assert.equal(eventualPermit.body.laborRelationType, 'EVENTUAL');
        assert.equal(eventualPermit.body.itemNumber, null);
        assert.equal(eventualPermit.body.eventualMonths, 6);

        const eventualTwoHoursPreview = await preview(funcEventualToken, {
          vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          minutes: 60,
          dayMoment: 'INICIO_JORNADA',
          firstMarkTime: '08:00',
        });
        assert.equal(eventualTwoHoursPreview.status, 200);
        assert.equal(eventualTwoHoursPreview.body.valid, false);
        assert.ok(
          eventualTwoHoursPreview.body.errors.some(
            (issue) => issue.code === 'EVENTUAL_CANNOT_REQUEST_TWO_HOURS',
          ),
        );

        const eventualTwoHoursCreate = await request<ErrorBody>(
          'POST',
          '/api/vacation-requests',
          {
            token: funcEventualToken,
            body: {
              vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
              year: testYear,
              startDate: normalDate,
              endDate: normalDate,
              minutes: 60,
              dayMoment: 'INICIO_JORNADA',
              firstMarkTime: '08:00',
            },
          },
        );
        assert.equal(eventualTwoHoursCreate.status, 422);
        assert.equal(errorCode(eventualTwoHoursCreate.body), 'EVENTUAL_CANNOT_REQUEST_TWO_HOURS');

        const eventualPermitCreate = await request<VacationRequest>(
          'POST',
          '/api/vacation-requests',
          {
            token: funcEventualToken,
            body: {
              vacationType: 'PERMISO_CON_GOCE',
              year: testYear,
              startDate: normalDate,
              endDate: normalDate,
              portion: 'DIA_COMPLETO',
            },
          },
        );
        assert.equal(eventualPermitCreate.status, 201);
        assert.equal(eventualPermitCreate.body.laborRelationType, 'EVENTUAL');
        assert.equal(eventualPermitCreate.body.eventualMonths, 6);
      });

      let permitRequestId = '';
      let permitCorrelativo = '';
      let permitAttachmentId = '';
      await t.test('permiso con goce: adjunto obligatorio, bloqueo y límite anual', async () => {
        const created = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'PERMISO_CON_GOCE',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            portion: 'DIA_COMPLETO',
            justification: 'Trámite personal',
          },
        });
        assert.equal(created.status, 201);
        permitRequestId = created.body.id;
        assert.equal(created.body.status, 'BORRADOR');
        assert.equal(created.body.days, '1');
        assert.equal(created.body.startDate, normalDate);
        assert.equal(created.body.portion, 'DIA_COMPLETO');
        assert.deepEqual(created.body.attachments, []);
        assert.equal(created.body.correlativoAnual, null);
        assert.equal(created.body.qrToken, null);

        const updatedDraft = await request<VacationRequest>(
          'PATCH',
          `/api/vacation-requests/${permitRequestId}`,
          { token: funcToken, body: { justification: 'Trámite personal actualizado' } },
        );
        assert.equal(updatedDraft.status, 200);
        assert.equal(updatedDraft.body.justification, 'Trámite personal actualizado');

        const missingEvidence = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${permitRequestId}/submit`,
          { token: funcToken },
        );
        assert.equal(missingEvidence.status, 422);
        assert.equal(errorCode(missingEvidence.body), 'PERMISO_EVIDENCE_REQUIRED');

        const wrongContentType = await upload(
          funcToken,
          permitRequestId,
          'evidencia.pdf',
          'text/plain',
          pdfBytes(),
        );
        assert.equal(wrongContentType.status, 415);
        assert.equal(errorCode(wrongContentType.body), 'UNSUPPORTED_MEDIA_TYPE');

        const wrongExtension = await upload(
          funcToken,
          permitRequestId,
          'evidencia.png',
          'application/pdf',
          pdfBytes(),
        );
        assert.equal(wrongExtension.status, 400);
        assert.equal(errorCode(wrongExtension.body), 'INVALID_ATTACHMENT_TYPE');

        const wrongContent = await upload(
          funcToken,
          permitRequestId,
          'falsa.pdf',
          'application/pdf',
          Buffer.from('no es un pdf'),
        );
        assert.equal(wrongContent.status, 400);
        assert.equal(errorCode(wrongContent.body), 'ATTACHMENT_CONTENT_MISMATCH');

        const tooLarge = await upload(
          funcToken,
          permitRequestId,
          'enorme.pdf',
          'application/pdf',
          Buffer.alloc(2_097_153, 0x25),
        );
        assert.equal(tooLarge.status, 413);
        assert.equal(errorCode(tooLarge.body), 'PAYLOAD_TOO_LARGE');

        const validPdf = pdfBytes('evidencia válida');
        const uploaded = await upload(
          funcToken,
          permitRequestId,
          'evidencia.pdf',
          'application/pdf',
          validPdf,
        );
        assert.equal(uploaded.status, 201);
        const attachment = uploaded.body as VacationRequestAttachment;
        permitAttachmentId = attachment.id;
        assert.equal(attachment.fileName, 'evidencia.pdf');
        assert.equal(attachment.mimeType, 'application/pdf');
        assert.equal(attachment.sizeBytes, validPdf.length);
        assert.equal(attachment.sha256.length, 64);

        const duplicate = await upload(
          funcToken,
          permitRequestId,
          'evidencia.pdf',
          'application/pdf',
          validPdf,
        );
        assert.equal(duplicate.status, 409);
        assert.equal(errorCode(duplicate.body), 'DUPLICATE_ATTACHMENT');

        const foreignUpload = await upload(
          func2Token,
          permitRequestId,
          'ajeno.pdf',
          'application/pdf',
          pdfBytes('ajeno'),
        );
        assert.equal(foreignUpload.status, 403);

        const downloaded = await download(funcToken, permitRequestId, permitAttachmentId);
        assert.equal(downloaded.status, 200);
        assert.equal(downloaded.contentType, 'application/pdf');
        assert.match(downloaded.contentDisposition ?? '', /^attachment;/);
        assert.equal(downloaded.nosniff, 'nosniff');
        assert.deepEqual(downloaded.bytes, validPdf);

        const supervisorDraftDownload = await download(
          approverToken,
          permitRequestId,
          permitAttachmentId,
        );
        assert.equal(supervisorDraftDownload.status, 403);

        const foreignDownload = await download(func2Token, permitRequestId, permitAttachmentId);
        assert.equal(foreignDownload.status, 403);

        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${permitRequestId}/submit`,
          { token: funcToken },
        );
        assert.equal(submitted.status, 200);
        assert.equal(submitted.body.status, 'ELABORADO');
        assert.equal(submitted.body.reservation, null);
        assert.equal(submitted.body.attachments.length, 1);
        assert.equal(submitted.body.ruleSnapshot?.['mode'], 'SINGLE_DAY');
        assert.equal(submitted.body.ruleSnapshot?.['markToleranceMinutes'], 5);

        // Correlativo anual NNNN/AAAA y QR con token opaco al pasar a ELABORADO
        assert.match(submitted.body.correlativoAnual ?? '', /^\d{4}\/\d{4}$/);
        assert.equal(submitted.body.correlativoAnual?.endsWith(`/${testYear}`), true);
        permitCorrelativo = submitted.body.correlativoAnual ?? '';
        assert.ok((submitted.body.qrToken ?? '').length >= 16);

        // Verificación pública por token (sin autenticación): datos mínimos
        const verified = await request<VacationRequestVerification>(
          'GET',
          `/api/vacation-requests/verify/${submitted.body.qrToken}`,
        );
        assert.equal(verified.status, 200);
        assert.equal(verified.body.correlativoAnual, permitCorrelativo);
        assert.equal(verified.body.status, 'ELABORADO');
        assert.equal(verified.body.vacationType, 'PERMISO_CON_GOCE');
        assert.ok(verified.body.employeeName.length > 0);
        assert.ok(verified.body.departmentName.length > 0);
        assert.ok(verified.body.submittedAt);
        assert.equal(verified.body.supervisorDecisionAt, null);

        const invalidVerify = await request<ErrorBody>(
          'GET',
          '/api/vacation-requests/verify/tokenquenoesvalido000000000',
        );
        assert.equal(invalidVerify.status, 404);
        assert.equal(errorCode(invalidVerify.body), 'VERIFICATION_NOT_FOUND');

        const supervisorDownload = await download(
          approverToken,
          permitRequestId,
          permitAttachmentId,
        );
        assert.equal(supervisorDownload.status, 200);
        assert.deepEqual(supervisorDownload.bytes, validPdf);

        const editAfterSubmit = await request<ErrorBody>(
          'PATCH',
          `/api/vacation-requests/${permitRequestId}`,
          { token: funcToken, body: { justification: 'Intento de edición' } },
        );
        assert.equal(editAfterSubmit.status, 409);
        assert.equal(errorCode(editAfterSubmit.body), 'REQUEST_NOT_DRAFT');

        const deleteAfterSubmit = await request<ErrorBody>(
          'DELETE',
          `/api/vacation-requests/${permitRequestId}`,
          { token: funcToken },
        );
        assert.equal(deleteAfterSubmit.status, 409);
        assert.equal(errorCode(deleteAfterSubmit.body), 'REQUEST_NOT_DRAFT');

        const uploadAfterSubmit = await upload(
          funcToken,
          permitRequestId,
          'otro.pdf',
          'application/pdf',
          pdfBytes('otro'),
        );
        assert.equal(uploadAfterSubmit.status, 409);
        assert.equal(errorCode(uploadAfterSubmit.body), 'REQUEST_NOT_DRAFT');

        const deleteAttachmentAfterSubmit = await request<ErrorBody>(
          'DELETE',
          `/api/vacation-requests/${permitRequestId}/attachments/${permitAttachmentId}`,
          { token: funcToken },
        );
        assert.equal(deleteAttachmentAfterSubmit.status, 409);
        assert.equal(errorCode(deleteAttachmentAfterSubmit.body), 'REQUEST_NOT_DRAFT');

        const duplicateDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'PERMISO_CON_GOCE',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            portion: 'DIA_COMPLETO',
          },
        });
        assert.equal(duplicateDraft.status, 201);
        const duplicateSubmit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${duplicateDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(duplicateSubmit.status, 409);
        assert.equal(errorCode(duplicateSubmit.body), 'ACTIVE_REQUEST_OF_TYPE_EXISTS');
        const duplicateDelete = await request<void>(
          'DELETE',
          `/api/vacation-requests/${duplicateDraft.body.id}`,
          { token: funcToken },
        );
        assert.equal(duplicateDelete.status, 204);

        const usageAfterSubmit = await request<VacationRequestUsage>(
          'GET',
          `/api/vacation-requests/usage?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(usageAfterSubmit.body.permitUsedDays, '1');
        assert.equal(usageAfterSubmit.body.permitAvailableDays, '1');

        const ownApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${permitRequestId}/approve`,
          { token: funcToken, body: {} },
        );
        assert.equal(ownApprove.status, 403);
        assert.equal(errorCode(ownApprove.body), 'FORBIDDEN');

        const rrhhApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${permitRequestId}/approve`,
          { token: rrhhToken, body: {} },
        );
        assert.equal(rrhhApprove.status, 403);
        assert.equal(errorCode(rrhhApprove.body), 'FORBIDDEN');

        const approved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${permitRequestId}/approve`,
          { token: approverToken, body: { reason: 'Conforme' } },
        );
        assert.equal(approved.status, 200);
        assert.equal(approved.body.status, 'APROBADO');
        assert.equal(approved.body.reservation, null);

        const consolidated = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${permitRequestId}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(consolidated.status, 200);
        assert.equal(consolidated.body.status, 'CONSOLIDADO');
        assert.equal(consolidated.body.reservation, null);
        assert.equal(consolidated.body.rrhhDecisionBy, must(createdUserIds[1], 'rrhh user id'));

        const ledger = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM vacation_ledger WHERE reference_id = $1`,
          [permitRequestId],
        );
        assert.equal(Number(ledger.rows[0]?.count), 0, 'el permiso no mueve saldo de vacaciones');

        const seedConsolidated = await activePool.query<{ id: string }>(
          `INSERT INTO vacation_requests (
             employee_id, vacation_type, calendar_year, days, justification, status,
             start_date, end_date, portion, submitted_at, created_by,
             supervisor_decision_at, supervisor_decision_by,
             rrhh_decision_at, rrhh_decision_by
           )
           VALUES ($1, 'PERMISO_CON_GOCE', $2, 1, 'Permiso consolidado de prueba', 'CONSOLIDADO',
                   $3, $3, 'DIA_COMPLETO', now(), $4, now(), $4, now(), $4)
           RETURNING id`,
          [empId, testYear, isoDate(addDays(normalDateObject, 1)), adminId],
        );
        assert.ok(seedConsolidated.rows[0]?.id);

        const limitPreview = await preview(funcToken, {
          vacationType: 'PERMISO_CON_GOCE',
          year: testYear,
          startDate: normalDate,
          endDate: normalDate,
          portion: 'DIA_COMPLETO',
        });
        assert.equal(limitPreview.status, 200);
        assert.ok(
          limitPreview.body.errors.some(
            (issue) => issue.code === 'PERMISO_ANNUAL_LIMIT_EXCEEDED',
          ),
        );

        const limitDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'PERMISO_CON_GOCE',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            portion: 'DIA_COMPLETO',
          },
        });
        assert.equal(limitDraft.status, 201);
        const limitSubmit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${limitDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(limitSubmit.status, 422);
        assert.equal(errorCode(limitSubmit.body), 'PERMISO_ANNUAL_LIMIT_EXCEEDED');
        await request<void>('DELETE', `/api/vacation-requests/${limitDraft.body.id}`, {
          token: funcToken,
        });
      });

      let twoHoursRequestId = '';
      await t.test('dos horas administrativas: bloques, marcados, emergencia y tope mensual', async () => {
        const created = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: emergencyDate,
            endDate: emergencyDate,
            minutes: 60,
            dayMoment: 'MEDIO_JORNADA',
            firstMarkTime: '10:00',
            secondMarkTime: '11:00',
            justification: 'Emergencia familiar',
          },
        });
        assert.equal(created.status, 201);
        twoHoursRequestId = created.body.id;
        assert.equal(created.body.modality, 'EMERGENCIA');
        assert.equal(created.body.minutes, 60);
        assert.equal(created.body.days, null);
        assert.equal(created.body.portion, null);

        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${twoHoursRequestId}/submit`,
          { token: funcToken },
        );
        assert.equal(submitted.status, 200);
        assert.equal(submitted.body.status, 'ELABORADO');
        assert.equal(submitted.body.reservation, null);
        // Cada envío obtiene un correlativo distinto dentro de la misma gestión
        assert.match(submitted.body.correlativoAnual ?? '', /^\d{4}\/\d{4}$/);
        assert.notEqual(submitted.body.correlativoAnual, permitCorrelativo);
        assert.ok((submitted.body.qrToken ?? '').length >= 16);

        const usage = await request<VacationRequestUsage>(
          'GET',
          `/api/vacation-requests/usage?year=${testYear}&month=${emergencyMonth}`,
          { token: funcToken },
        );
        assert.equal(usage.body.twoHoursUsedMinutes, 60);
        assert.equal(usage.body.twoHoursAvailableMinutes, 60);

        const secondDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            minutes: 90,
            dayMoment: 'FINAL_JORNADA',
            firstMarkTime: '16:00',
          },
        });
        assert.equal(secondDraft.status, 201);
        assert.equal(secondDraft.body.modality, 'NORMAL');

        const blockedByActive = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${secondDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(blockedByActive.status, 409);
        assert.equal(errorCode(blockedByActive.body), 'ACTIVE_REQUEST_OF_TYPE_EXISTS');

        const approvedFirst = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${twoHoursRequestId}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(approvedFirst.status, 200);
        const consolidatedFirst = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${twoHoursRequestId}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(consolidatedFirst.status, 200);
        assert.equal(consolidatedFirst.body.status, 'CONSOLIDADO');
        assert.equal(consolidatedFirst.body.reservation, null);

        const monthlyLimit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${secondDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(monthlyLimit.status, 422);
        assert.equal(errorCode(monthlyLimit.body), 'TWO_HOURS_MONTHLY_LIMIT_EXCEEDED');
        const deleteSecond = await request<void>(
          'DELETE',
          `/api/vacation-requests/${secondDraft.body.id}`,
          { token: funcToken },
        );
        assert.equal(deleteSecond.status, 204);

        const unexpectedMark = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            minutes: 30,
            dayMoment: 'INICIO_JORNADA',
            firstMarkTime: '08:00',
            secondMarkTime: '09:00',
          },
        });
        assert.equal(unexpectedMark.status, 400);
        assert.equal(errorCode(unexpectedMark.body), 'UNEXPECTED_SECOND_MARK');

        const invalidOrder = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            minutes: 30,
            dayMoment: 'MEDIO_JORNADA',
            firstMarkTime: '11:00',
            secondMarkTime: '10:00',
          },
        });
        assert.equal(invalidOrder.status, 400);
        assert.equal(errorCode(invalidOrder.body), 'INVALID_MARK_ORDER');

        const invalidBlock = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            minutes: 45,
            dayMoment: 'INICIO_JORNADA',
            firstMarkTime: '08:00',
          },
        });
        assert.equal(invalidBlock.status, 400);
        assert.equal(errorCode(invalidBlock.body), 'INVALID_TWO_HOURS_BLOCK');

        const weekend = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: saturday,
            endDate: saturday,
            minutes: 30,
            dayMoment: 'INICIO_JORNADA',
            firstMarkTime: '08:00',
          },
        });
        assert.equal(weekend.status, 422);
        assert.equal(errorCode(weekend.body), 'WEEKEND_NOT_ALLOWED');

        const emergencyNoReason = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: emergencyDate,
            endDate: emergencyDate,
            minutes: 30,
            dayMoment: 'INICIO_JORNADA',
            firstMarkTime: '08:00',
          },
        });
        assert.equal(emergencyNoReason.status, 422);
        assert.equal(errorCode(emergencyNoReason.body), 'EMERGENCY_JUSTIFICATION_REQUIRED');

        const normalDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            minutes: 30,
            dayMoment: 'INICIO_JORNADA',
            firstMarkTime: '08:00',
          },
        });
        assert.equal(normalDraft.status, 201);
        assert.equal(normalDraft.body.modality, 'NORMAL');
        const normalSubmit = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${normalDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(normalSubmit.status, 200);
        assert.equal(normalSubmit.body.status, 'ELABORADO');
        assert.equal(normalSubmit.body.reservation, null);

        const rejectWithoutReservation = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${normalDraft.body.id}/reject`,
          { token: approverToken, body: { reason: 'No corresponde' } },
        );
        assert.equal(rejectWithoutReservation.status, 200);
        assert.equal(rejectWithoutReservation.body.status, 'RECHAZADO');
        assert.equal(rejectWithoutReservation.body.reservation, null);

        // Historial de decisiones del aprobador (últimas boletas que decidió)
        const decisions = await request<VacationRequest[]>(
          'GET',
          '/api/vacation-requests/approver-decisions',
          { token: approverToken },
        );
        assert.equal(decisions.status, 200);
        const decided = decisions.body.find((item) => item.id === normalDraft.body.id);
        assert.ok(decided, 'la boleta rechazada debe aparecer en el historial');
        assert.equal(decided.status, 'RECHAZADO');
        assert.equal(decided.supervisorDecisionReason, 'No corresponde');
        assert.ok(decided.supervisorDecisionAt);
        assert.ok(
          decisions.body.every((item) => item.supervisorDecisionAt !== null),
          'solo boletas con decisión registrada',
        );

        const funcDecisions = await request<ErrorBody>(
          'GET',
          '/api/vacation-requests/approver-decisions',
          { token: funcToken },
        );
        assert.equal(funcDecisions.status, 403);
        assert.equal(errorCode(funcDecisions.body), 'FORBIDDEN');

        const usageFinal = await request<VacationRequestUsage>(
          'GET',
          `/api/vacation-requests/usage?year=${testYear}&month=${emergencyMonth}`,
          { token: funcToken },
        );
        assert.equal(usageFinal.body.twoHoursUsedMinutes, 60);
      });

      let aCuentaRequestId = '';
      await t.test('vacación a cuenta: reserva, obligación, medio día y liberación', async () => {
        const created = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: testYear,
            startDate: normalDate,
            endDate: isoDate(addDays(normalDateObject, 1)),
            portion: 'DIA_COMPLETO',
            justification: 'Asunto familiar',
          },
        });
        assert.equal(created.status, 201);
        aCuentaRequestId = created.body.id;
        assert.equal(created.body.days, '2');
        assert.equal(created.body.status, 'BORRADOR');

        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/submit`,
          { token: funcToken },
        );
        assert.equal(submitted.status, 200);
        assert.equal(submitted.body.status, 'ELABORADO');
        assert.equal(submitted.body.reservation?.status, 'ACTIVA');
        assert.equal(submitted.body.reservation?.reservedDays, '2');
        assert.equal(submitted.body.reprogrammingObligation?.status, 'PENDIENTE');
        assert.equal(submitted.body.reprogrammingObligation?.days, '2');

        const usage = await request<VacationRequestUsage>(
          'GET',
          `/api/vacation-requests/usage?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(usage.body.aCuentaUsedDays, '2');
        assert.equal(usage.body.aCuentaAvailableDays, '3');

        const summary = await getSummary(funcToken, empId);
        assert.equal(summary.status, 200);
        assert.equal(summary.body.reservedDays, '2');
        assert.equal(summary.body.consumedDays, '0');
        assert.equal(summary.body.availableDays, '18');

        const active = await request<VacationRequestActiveBlock[]>(
          'GET',
          `/api/vacation-requests/active-blocks`,
          { token: funcToken },
        );
        assert.ok(active.body.some((block) => block.requestId === aCuentaRequestId));

        const approved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(approved.status, 200);
        assert.equal(approved.body.status, 'APROBADO');
        assert.equal(approved.body.reservation?.status, 'ACTIVA');

        const consolidated = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(consolidated.status, 200);
        assert.equal(consolidated.body.status, 'CONSOLIDADO');
        assert.equal(consolidated.body.reservation?.status, 'CONSUMIDA');
        assert.equal(consolidated.body.reprogrammingObligation?.status, 'PENDIENTE');

        const movements = await request<VacationLedgerMovement[]>(
          'GET',
          `/api/vacation-balances/employees/${empId}/movements?year=${testYear}`,
          { token: rrhhToken },
        );
        assert.equal(movements.status, 200);
        const requestMovements = movements.body.filter(
          (movement) => movement.referenceId === aCuentaRequestId,
        );
        assert.deepEqual(
          requestMovements.map((movement) => movement.movementType),
          ['RESERVA', 'LIBERACION_RESERVA', 'CONSOLIDACION'],
        );

        const repeatedConsolidate = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(repeatedConsolidate.status, 200);
        const movementsAfter = await request<VacationLedgerMovement[]>(
          'GET',
          `/api/vacation-balances/employees/${empId}/movements?year=${testYear}`,
          { token: rrhhToken },
        );
        assert.equal(
          movementsAfter.body.filter((movement) => movement.referenceId === aCuentaRequestId).length,
          3,
        );

        const summaryAfter = await getSummary(funcToken, empId);
        assert.equal(summaryAfter.body.reservedDays, '0');
        assert.equal(summaryAfter.body.consumedDays, '2');
        assert.equal(summaryAfter.body.availableDays, '18');

        const sixDayDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: testYear,
            startDate: normalDate,
            endDate: sixDayEnd,
            portion: 'DIA_COMPLETO',
            justification: 'Excede el tope anual',
          },
        });
        assert.equal(sixDayDraft.status, 201);
        const sixDaySubmit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${sixDayDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(sixDaySubmit.status, 422);
        assert.equal(errorCode(sixDaySubmit.body), 'A_CUENTA_ANNUAL_LIMIT_EXCEEDED');
        await request<void>('DELETE', `/api/vacation-requests/${sixDayDraft.body.id}`, {
          token: funcToken,
        });

        const noAnticipation = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: testYear,
            startDate: emergencyDate,
            endDate: emergencyDate,
            portion: 'DIA_COMPLETO',
            justification: 'Sin anticipación',
          },
        });
        assert.equal(noAnticipation.status, 422);
        assert.equal(errorCode(noAnticipation.body), 'INSUFFICIENT_ANTICIPATION');

        const halfDay = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func2Token,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            portion: 'MEDIO_DIA',
            justification: 'Medio día por trámite',
          },
        });
        assert.equal(halfDay.status, 201);
        assert.equal(halfDay.body.days, '0.5');
        const halfSubmitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${halfDay.body.id}/submit`,
          { token: func2Token },
        );
        assert.equal(halfSubmitted.status, 200);
        assert.equal(halfSubmitted.body.reservation?.reservedDays, '0.5');
        assert.equal(halfSubmitted.body.reprogrammingObligation?.days, '0.5');

        const halfApproved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${halfDay.body.id}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(halfApproved.status, 200);
        const halfRejected = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${halfDay.body.id}/reject-rrhh`,
          { token: rrhhToken, body: { reason: 'No procede el medio día' } },
        );
        assert.equal(halfRejected.status, 200);
        assert.equal(halfRejected.body.status, 'RECHAZADO_RRHH');
        assert.equal(halfRejected.body.reservation?.status, 'LIBERADA');
        assert.equal(halfRejected.body.reprogrammingObligation?.status, 'ANULADA');

        const halfSummary = await getSummary(func2Token, emp2Id);
        assert.equal(halfSummary.body.reservedDays, '0');
        assert.equal(halfSummary.body.consumedDays, '0');
        assert.equal(halfSummary.body.availableDays, '10');

        const docenciaHalfDay = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcDocToken,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            portion: 'MEDIO_DIA',
            justification: 'Medio día docente',
          },
        });
        assert.equal(docenciaHalfDay.status, 422);
        assert.equal(errorCode(docenciaHalfDay.body), 'HALF_DAY_PENDING_RRHH');
      });

      await t.test('vacación programada: reserva, rechazo RR. HH. y consolidación', async () => {
        const created = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func2Token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: testYear,
            startDate: normalDate,
            endDate: rangeEnd,
            portion: 'DIA_COMPLETO',
            justification: 'Vacaciones programadas',
          },
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.days, '3');
        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${created.body.id}/submit`,
          { token: func2Token },
        );
        assert.equal(submitted.status, 200);
        assert.equal(submitted.body.reservation?.reservedDays, '3');
        assert.equal(submitted.body.reprogrammingObligation, null);

        const outsiderApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${created.body.id}/approve`,
          { token: approver2Token, body: {} },
        );
        assert.equal(outsiderApprove.status, 403);
        assert.equal(errorCode(outsiderApprove.body), 'NOT_ACTIVE_SUPERVISOR');

        const approved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${created.body.id}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(approved.status, 200);
        assert.equal(approved.body.status, 'APROBADO');

        const missingReason = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${created.body.id}/reject-rrhh`,
          { token: rrhhToken, body: {} },
        );
        assert.equal(missingReason.status, 400);
        assert.equal(errorCode(missingReason.body), 'VALIDATION_ERROR');

        const rejected = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${created.body.id}/reject-rrhh`,
          { token: rrhhToken, body: { reason: 'Documentación insuficiente' } },
        );
        assert.equal(rejected.status, 200);
        assert.equal(rejected.body.status, 'RECHAZADO_RRHH');
        assert.equal(rejected.body.reservation?.status, 'LIBERADA');
        assert.equal(rejected.body.rrhhDecisionReason, 'Documentación insuficiente');

        const summaryAfterReject = await getSummary(func2Token, emp2Id);
        assert.equal(summaryAfterReject.body.reservedDays, '0');
        assert.equal(summaryAfterReject.body.consumedDays, '0');
        assert.equal(summaryAfterReject.body.availableDays, '10');

        const second = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func2Token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: testYear,
            startDate: normalDate,
            endDate: isoDate(addDays(normalDateObject, 1)),
            portion: 'DIA_COMPLETO',
            justification: 'Segunda planificación',
          },
        });
        assert.equal(second.status, 201);
        assert.equal(second.body.days, '2');
        const secondSubmitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${second.body.id}/submit`,
          { token: func2Token },
        );
        assert.equal(secondSubmitted.status, 200);
        assert.equal(secondSubmitted.body.reservation?.reservedDays, '2');

        const activeDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func2Token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: testYear,
            startDate: normalDate,
            endDate: normalDate,
            portion: 'DIA_COMPLETO',
            justification: 'Duplicado activo',
          },
        });
        assert.equal(activeDraft.status, 201);
        const activeBlocked = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${activeDraft.body.id}/submit`,
          { token: func2Token },
        );
        assert.equal(activeBlocked.status, 409);
        assert.equal(errorCode(activeBlocked.body), 'ACTIVE_REQUEST_OF_TYPE_EXISTS');
        const activeDeleted = await request<void>(
          'DELETE',
          `/api/vacation-requests/${activeDraft.body.id}`,
          { token: func2Token },
        );
        assert.equal(activeDeleted.status, 204);

        const secondApproved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${second.body.id}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(secondApproved.status, 200);
        const secondConsolidated = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${second.body.id}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(secondConsolidated.status, 200);
        assert.equal(secondConsolidated.body.status, 'CONSOLIDADO');
        assert.equal(secondConsolidated.body.reservation?.status, 'CONSUMIDA');

        const summaryConsumed = await getSummary(func2Token, emp2Id);
        assert.equal(summaryConsumed.body.reservedDays, '0');
        assert.equal(summaryConsumed.body.consumedDays, '2');
        assert.equal(summaryConsumed.body.availableDays, '8');

        const repeatedConsolidate = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${second.body.id}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(repeatedConsolidate.status, 200);
        const movements = await request<VacationLedgerMovement[]>(
          'GET',
          `/api/vacation-balances/employees/${emp2Id}/movements?year=${testYear}`,
          { token: rrhhToken },
        );
        assert.equal(
          movements.body.filter((movement) => movement.referenceId === second.body.id).length,
          3,
        );
      });

      await t.test('permisos de decisión y auditoría de la etapa', async () => {
        const rrhhConsolidate = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/consolidate`,
          { token: approverToken },
        );
        assert.equal(rrhhConsolidate.status, 403);
        assert.equal(errorCode(rrhhConsolidate.body), 'FORBIDDEN');

        const funcRejectRrhh = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/reject-rrhh`,
          { token: funcToken, body: { reason: 'Intento no autorizado' } },
        );
        assert.equal(funcRejectRrhh.status, 403);
        assert.equal(errorCode(funcRejectRrhh.body), 'FORBIDDEN');

        const auditRows = await activePool.query<{ action: string }>(
          `SELECT DISTINCT action FROM audit_logs WHERE actor_user_id = ANY($1::uuid[])`,
          [createdUserIds],
        );
        const actions = new Set(auditRows.rows.map((row) => row.action));
        for (const expected of [
          'vacation_request.create',
          'vacation_request.update',
          'vacation_request.delete',
          'vacation_request.submit',
          'vacation_request.approve',
          'vacation_request.reject',
          'vacation_request.consolidate',
          'vacation_request.reject_rrhh',
          'vacation_request.attachment.upload',
          'vacation_request.attachment.download',
        ]) {
          assert.ok(actions.has(expected), `debe existir auditoría ${expected}`);
        }

        const sensitive = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM audit_logs
           WHERE actor_user_id = ANY($1::uuid[])
             AND detail::text ~* '(password|accessToken|refreshToken|sha256.*content)'`,
          [createdUserIds],
        );
        assert.equal(Number(sensitive.rows[0]?.count), 0);

        const institutional = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM vacation_request_attachments
           WHERE request_id = $1`,
          [permitRequestId],
        );
        assert.equal(Number(institutional.rows[0]?.count), 1);
      });
    } finally {
      server.close();
      try {
        if (createdEmployeeIds.length > 0) {
          await activePool.query(
            'DELETE FROM vacation_request_attachments WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM vacation_reprogramming_obligations WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM vacation_reservations WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query('DELETE FROM vacation_requests WHERE employee_id = ANY($1::uuid[])', [
            createdEmployeeIds,
          ]);
          await activePool.query('DELETE FROM vacation_ledger WHERE employee_id = ANY($1::uuid[])', [
            createdEmployeeIds,
          ]);
          await activePool.query(
            'DELETE FROM employee_supervisors WHERE employee_id = ANY($1::uuid[]) OR supervisor_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
        }
        if (createdUserIds.length > 0) {
          await activePool.query('DELETE FROM audit_logs WHERE actor_user_id = ANY($1::uuid[])', [
            createdUserIds,
          ]);
        }
        if (createdEmployeeIds.length > 0) {
          await activePool.query('DELETE FROM employees WHERE id = ANY($1::uuid[])', [
            createdEmployeeIds,
          ]);
        }
        if (createdScheduleIds.length > 0) {
          await activePool.query('DELETE FROM work_schedules WHERE id = ANY($1::uuid[])', [
            createdScheduleIds,
          ]);
        }
        if (calendarYearId) {
          await activePool.query('DELETE FROM work_calendars WHERE id = $1', [calendarYearId]);
        }
        if (createdDepartmentIds.length > 0) {
          await activePool.query('DELETE FROM departments WHERE id = ANY($1::uuid[])', [
            createdDepartmentIds,
          ]);
        }
        if (createdUserIds.length > 0) {
          await activePool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
        }
      } catch (error) {
        console.error(
          '[test] Error en limpieza de Etapa 5:',
          error instanceof Error ? error.message : error,
        );
      }
      await activePool.end();
    }
  },
);
