import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type {
  AuthResponse,
  AutoRejectRunResult,
  VacationProgrammingOverview,
  VacationReprogrammingRequest,
  VacationRequest,
  VacationRequestHistory,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { config } from '../src/config/env.js';
import { createPool } from '../src/database/pool.js';

const PASSWORD = 'Clave-Etapa6-2026!';
const JWT_SECRET = 'secreto-etapa6-integracion-con-mas-de-32-caracteres-abcdef';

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

const databaseUrl = config.databaseUrl;
let pool: Pool | null = null;
let skipReason: string | false = 'DATABASE_URL no configurada en .env';

if (databaseUrl) {
  pool = createPool(databaseUrl);
  const check = await pool.query<{
    history: string | null;
    reprogrammings: string | null;
    versions: string | null;
  }>(
    `SELECT
       to_regclass('public.vacation_request_status_history') AS history,
       to_regclass('public.vacation_reprogramming_requests') AS reprogrammings,
       to_regclass('public.vacation_programming_versions') AS versions`,
  );
  const row = check.rows[0];
  if (!row?.history || !row.reprogrammings || !row.versions) {
    skipReason = 'Migración 0006 no aplicada; ejecute npm run migrate -w api';
    await pool.end();
    pool = null;
  } else {
    skipReason = false;
  }
}

test(
  'Etapa 6: bandejas, reprogramaciones, historial y rechazo automático (integración)',
  { skip: skipReason },
  async (t) => {
    const activePool = must(pool, 'Pool de integración no inicializado');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    const key = suffix.toLowerCase();

    const createdUserIds: string[] = [];
    const createdEmployeeIds: string[] = [];
    const createdDepartmentIds: string[] = [];
    const createdScheduleIds: string[] = [];
    let adminId = '';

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
    const normalStart = addDays(firstSunday, 8);
    const normalDate = isoDate(normalStart);
    const rangeEnd = isoDate(addDays(normalStart, 2));
    const secondDate = isoDate(addDays(normalStart, 7));
    const thirdDate = isoDate(addDays(normalStart, 14));
    const aCuentaDate = isoDate(addDays(normalStart, 21));
    const autoRejectDate = isoDate(addDays(normalStart, 28));
    const autoApproveDate = isoDate(addDays(normalStart, 35));
    const reprogramCurrentStart = isoDate(addDays(normalStart, 42));
    const reprogramCurrentEnd = isoDate(addDays(normalStart, 43));
    const reprogramNewStart = isoDate(addDays(normalStart, 49));
    const reprogramNewEnd = isoDate(addDays(normalStart, 50));
    const reprogramRejectedStart = isoDate(addDays(normalStart, 56));
    const reprogramRejectedEnd = isoDate(addDays(normalStart, 57));
    const reprogramThirdStart = isoDate(addDays(normalStart, 63));
    const reprogramThirdEnd = isoDate(addDays(normalStart, 64));

    const adminEmail = `admin.${key}@etapa6.agemed.test`;
    const adminUsername = `admin_${key}`;
    const adminHash = await hashPassword(PASSWORD);
    const adminInsert = await activePool.query<{ id: string }>(
      `INSERT INTO users (email, username, first_name, last_name, password_hash)
       VALUES ($1, $2, 'Admin', 'Etapa6', $3) RETURNING id`,
      [adminEmail, adminUsername, adminHash],
    );
    adminId = must(adminInsert.rows[0], 'No se creó el admin de pruebas').id;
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
      [`E6-${suffix}`, `Unidad de pruebas Etapa 6 ${suffix}`],
    );
    const departmentId = must(departmentInsert.rows[0], 'No se creó la unidad de pruebas').id;
    createdDepartmentIds.push(departmentId);

    const calendarInsert = await activePool.query<{ id: string }>(
      `INSERT INTO work_calendars (year, name, active, created_by)
       VALUES ($1, $2, TRUE, $3) RETURNING id`,
      [testYear, `Calendario de pruebas Etapa 6 ${suffix}`, adminId],
    );
    const calendarYearId = must(calendarInsert.rows[0], 'No se creó el calendario de pruebas').id;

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

    const login = (username: string, password: string) =>
      request<AuthResponse>('POST', '/api/auth/login', { body: { username, password } });

    try {
      let rrhh1Token = '';
      let rrhh2Token = '';
      let approverToken = '';
      let approver2Token = '';
      let funcToken = '';
      let func2Token = '';
      let adminToken = '';
      let rrhh1UserId = '';
      let rrhh2UserId = '';
      let approverUserId = '';
      let approver2UserId = '';
      let funcUserId = '';
      let func2UserId = '';
      let supEmployeeId = '';
      let sup2EmployeeId = '';
      let empId = '';
      let emp2Id = '';

      const createProgrammedRequest = async (
        token: string,
        startDate: string,
        endDate = startDate,
      ): Promise<VacationRequest> => {
        const created = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: testYear,
            startDate,
            endDate,
            portion: 'DIA_COMPLETO',
            justification: 'Programación de prueba Etapa 6',
          },
        });
        assert.equal(created.status, 201, `crear boleta programada ${startDate}`);
        return created.body;
      };

      const submitRequest = async (token: string, id: string): Promise<VacationRequest> => {
        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${id}/submit`,
          { token },
        );
        assert.equal(submitted.status, 200, `enviar boleta ${id}`);
        assert.equal(submitted.body.status, 'ELABORADO');
        return submitted.body;
      };

      const createACuentaRequest = async (token: string, startDate: string): Promise<VacationRequest> => {
        const created = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: testYear,
            startDate,
            endDate: startDate,
            portion: 'DIA_COMPLETO',
            justification: 'Vacación a cuenta de prueba Etapa 6',
          },
        });
        assert.equal(created.status, 201, 'crear boleta de vacación a cuenta');
        return created.body;
      };

      await t.test('preparación aislada de usuarios, funcionarios, jerarquía y saldos', async () => {
        const adminLogin = await login(adminUsername, PASSWORD);
        assert.equal(adminLogin.status, 200);
        adminToken = adminLogin.body.accessToken;

        const createUser = async (label: string, role: string) => {
          const email = `${label}.${key}@etapa6.agemed.test`;
          const created = await request<{
            id: string;
            username: string;
            permissions: string[];
          }>('POST', '/api/users', {
            token: adminToken,
            body: {
              email,
              firstName: label,
              lastName: suffix,
              password: PASSWORD,
              roles: [role],
            },
          });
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

        const rrhh1 = await createUser('rrhh1', 'RRHH');
        const rrhh2 = await createUser('rrhh2', 'RRHH');
        const approver = await createUser('apro', 'APROBADOR');
        const approver2 = await createUser('apro2', 'APROBADOR');
        const func = await createUser('func', 'FUNCIONARIO');
        const func2 = await createUser('func2', 'FUNCIONARIO');

        rrhh1Token = rrhh1.token;
        rrhh2Token = rrhh2.token;
        approverToken = approver.token;
        approver2Token = approver2.token;
        funcToken = func.token;
        func2Token = func2.token;
        rrhh1UserId = rrhh1.id;
        rrhh2UserId = rrhh2.id;
        approverUserId = approver.id;
        approver2UserId = approver2.id;
        funcUserId = func.id;
        func2UserId = func2.id;

        assert.ok(rrhh1.permissions.includes('vacation-requests.consolidate'));
        assert.ok(!rrhh1.permissions.includes('vacation-requests.approve'));
        assert.ok(approver.permissions.includes('vacation-requests.approve'));
        assert.ok(!approver.permissions.includes('vacation-requests.consolidate'));
        assert.ok(func.permissions.includes('vacation-requests.write'));
        assert.ok(!func.permissions.includes('vacation-requests.approve'));
        assert.ok(!func.permissions.includes('vacation-requests.consolidate'));

        const createEmployee = async (
          label: string,
          userId: string,
          institutional: string,
        ): Promise<string> => {
          const inserted = await activePool.query<{ id: string }>(
            `INSERT INTO employees (
               user_id, institutional_id, first_name, last_name, email, department_id,
               position, hire_date, recognized_seniority_date, created_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, 'Analista', '2018-01-01', '2018-01-01', $7)
             RETURNING id`,
            [
              userId,
              `E6-${suffix}-${institutional}`,
              label,
              suffix,
              `${key}.${label}@etapa6.agemed.test`,
              departmentId,
              adminId,
            ],
          );
          const id = must(inserted.rows[0], `No se creó el funcionario ${label}`).id;
          createdEmployeeIds.push(id);
          return id;
        };

        supEmployeeId = await createEmployee('sup', approverUserId, 'SUP');
        sup2EmployeeId = await createEmployee('sup2', approver2UserId, 'SUP2');
        empId = await createEmployee('emp', funcUserId, 'EMP');
        emp2Id = await createEmployee('emp2', func2UserId, 'EMP2');

        await activePool.query(
          `INSERT INTO employee_supervisors (employee_id, supervisor_id, valid_from, created_by)
           VALUES ($1, $2, '2020-01-01', $3),
                  ($4, $5, '2020-01-01', $3)`,
          [empId, supEmployeeId, adminId, emp2Id, sup2EmployeeId],
        );

        const scheduleInsert = await activePool.query<{ id: string }>(
          `INSERT INTO work_schedules (code, name, schedule_type, active, created_by)
           VALUES ($1, $2, 'CONTINUO', TRUE, $3) RETURNING id`,
          [`E6-${suffix}-CONT`, `Horario continuo Etapa 6 ${suffix}`, adminId],
        );
        const scheduleId = must(scheduleInsert.rows[0], 'No se creó el horario').id;
        createdScheduleIds.push(scheduleId);

        await activePool.query(
          `INSERT INTO employee_schedule_assignments (
             employee_id, schedule_id, valid_from, created_by
           )
           VALUES ($1, $2, '2020-01-01', $5),
                  ($3, $2, '2020-01-01', $5),
                  ($4, $2, '2020-01-01', $5)`,
          [empId, scheduleId, emp2Id, supEmployeeId, adminId],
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
              `Semilla de prueba Etapa 6 ${seedKey}`,
              `${testYear}-01-01`,
              adminId,
              `test:etapa6:${key}:${seedKey}`,
            ],
          );
        };

        await seedMovement(empId, '20', 'emp');
        await seedMovement(emp2Id, '10', 'emp2');
        await seedMovement(supEmployeeId, '5', 'sup');
      });

      let firstRequestId = '';
      await t.test('bandeja del jefe inmediato, motivo obligatorio e historial', async () => {
        const draft = await createProgrammedRequest(funcToken, normalDate, rangeEnd);
        firstRequestId = draft.id;
        assert.equal(draft.status, 'BORRADOR');
        const submitted = await submitRequest(funcToken, firstRequestId);
        assert.equal(submitted.reservation?.status, 'ACTIVA');
        assert.equal(submitted.reservation?.reservedDays, '3');

        const inbox = await request<VacationRequest[]>(
          'GET',
          `/api/vacation-requests/approver-inbox?year=${testYear}`,
          { token: approverToken },
        );
        assert.equal(inbox.status, 200);
        assert.ok(inbox.body.some((item) => item.id === firstRequestId));
        assert.equal(inbox.body.find((item) => item.id === firstRequestId)?.attachments.length, 0);

        const otherInbox = await request<VacationRequest[]>(
          'GET',
          `/api/vacation-requests/approver-inbox?year=${testYear}`,
          { token: approver2Token },
        );
        assert.equal(otherInbox.status, 200);
        assert.ok(!otherInbox.body.some((item) => item.id === firstRequestId));

        const funcInbox = await request<ErrorBody>(
          'GET',
          '/api/vacation-requests/approver-inbox',
          { token: funcToken },
        );
        assert.equal(funcInbox.status, 403);
        assert.equal(errorCode(funcInbox.body), 'FORBIDDEN');

        const rrhhInboxDenied = await request<ErrorBody>(
          'GET',
          '/api/vacation-requests/approver-inbox',
          { token: rrhh1Token },
        );
        assert.equal(rrhhInboxDenied.status, 403);

        const history = await request<VacationRequestHistory>(
          'GET',
          `/api/vacation-requests/${firstRequestId}/history`,
          { token: funcToken },
        );
        assert.equal(history.status, 200);
        assert.deepEqual(
          history.body.statusHistory.map((entry) => entry.toStatus),
          ['BORRADOR', 'ELABORADO'],
        );
        assert.equal(history.body.statusHistory[0]?.fromStatus, null);
        assert.equal(history.body.statusHistory[1]?.fromStatus, 'BORRADOR');
        assert.equal(history.body.reservation?.status, 'ACTIVA');
        assert.equal(history.body.balance.reservedDays, '3');
        assert.ok(
          history.body.movements.some(
            (movement) =>
              movement.movementType === 'RESERVA' && movement.actorKind === 'USUARIO',
          ),
        );

        const supervisorHistory = await request<VacationRequestHistory>(
          'GET',
          `/api/vacation-requests/${firstRequestId}/history`,
          { token: approverToken },
        );
        assert.equal(supervisorHistory.status, 200);

        const foreignHistory = await request<ErrorBody>(
          'GET',
          `/api/vacation-requests/${firstRequestId}/history`,
          { token: func2Token },
        );
        assert.equal(foreignHistory.status, 403);

        const foreignApprover = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${firstRequestId}/reject`,
          { token: approver2Token, body: { reason: 'No es subordinado mío' } },
        );
        assert.equal(foreignApprover.status, 403);

        const rejectWithoutReason = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${firstRequestId}/reject`,
          { token: approverToken, body: {} },
        );
        assert.equal(rejectWithoutReason.status, 400);
        assert.equal(errorCode(rejectWithoutReason.body), 'VALIDATION_ERROR');

        const stillSubmitted = await request<VacationRequest>(
          'GET',
          `/api/vacation-requests/${firstRequestId}`,
          { token: funcToken },
        );
        assert.equal(stillSubmitted.body.status, 'ELABORADO');

        const approved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${firstRequestId}/approve`,
          { token: approverToken, body: { reason: 'Conforme' } },
        );
        assert.equal(approved.status, 200);
        assert.equal(approved.body.status, 'APROBADO');
        assert.equal(approved.body.supervisorDecisionBy, approverUserId);
        assert.equal(approved.body.reservation?.status, 'ACTIVA');

        const afterApproveInbox = await request<VacationRequest[]>(
          'GET',
          '/api/vacation-requests/approver-inbox',
          { token: approverToken },
        );
        assert.ok(!afterApproveInbox.body.some((item) => item.id === firstRequestId));

        const approvedHistory = await request<VacationRequestHistory>(
          'GET',
          `/api/vacation-requests/${firstRequestId}/history`,
          { token: funcToken },
        );
        assert.deepEqual(
          approvedHistory.body.statusHistory.map((entry) => entry.toStatus),
          ['BORRADOR', 'ELABORADO', 'APROBADO'],
        );
        assert.equal(approvedHistory.body.statusHistory[2]?.reason, 'Conforme');
        assert.equal(approvedHistory.body.statusHistory[2]?.actorUserId, approverUserId);
        assert.equal(approvedHistory.body.reservation?.status, 'ACTIVA');
      });

      await t.test('bandeja de RR. HH., consolidación atómica y rechazo con motivo', async () => {
        const rrhhInbox = await request<VacationRequest[]>(
          'GET',
          `/api/vacation-requests/rrhh-inbox?year=${testYear}`,
          { token: rrhh1Token },
        );
        assert.equal(rrhhInbox.status, 200);
        assert.ok(rrhhInbox.body.some((item) => item.id === firstRequestId));

        const rrhh2Inbox = await request<VacationRequest[]>(
          'GET',
          `/api/vacation-requests/rrhh-inbox?year=${testYear}`,
          { token: rrhh2Token },
        );
        assert.equal(rrhh2Inbox.status, 200);
        assert.ok(rrhh2Inbox.body.some((item) => item.id === firstRequestId));

        const approverInboxDenied = await request<ErrorBody>(
          'GET',
          '/api/vacation-requests/rrhh-inbox',
          { token: approverToken },
        );
        assert.equal(approverInboxDenied.status, 403);

        const consolidateAsApprover = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${firstRequestId}/consolidate`,
          { token: approverToken },
        );
        assert.equal(consolidateAsApprover.status, 403);

        const consolidated = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${firstRequestId}/consolidate`,
          { token: rrhh1Token },
        );
        assert.equal(consolidated.status, 200);
        assert.equal(consolidated.body.status, 'CONSOLIDADO');
        assert.equal(consolidated.body.reservation?.status, 'CONSUMIDA');
        assert.equal(consolidated.body.rrhhDecisionBy, rrhh1UserId);

        const repeatedConsolidate = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${firstRequestId}/consolidate`,
          { token: rrhh1Token },
        );
        assert.equal(repeatedConsolidate.status, 200);
        assert.equal(repeatedConsolidate.body.status, 'CONSOLIDADO');

        const historyAfterConsolidate = await request<VacationRequestHistory>(
          'GET',
          `/api/vacation-requests/${firstRequestId}/history`,
          { token: funcToken },
        );
        assert.deepEqual(
          historyAfterConsolidate.body.statusHistory.map((entry) => entry.toStatus),
          ['BORRADOR', 'ELABORADO', 'APROBADO', 'CONSOLIDADO'],
        );
        const consolidationMovements = historyAfterConsolidate.body.movements.filter(
          (movement) => movement.movementType === 'CONSOLIDACION',
        );
        assert.equal(consolidationMovements.length, 1, 'no debe duplicar la consolidación');
        assert.equal(historyAfterConsolidate.body.balance.consumedDays, '3');
        assert.equal(historyAfterConsolidate.body.balance.reservedDays, '0');

        const inboxAfterConsolidate = await request<VacationRequest[]>(
          'GET',
          '/api/vacation-requests/rrhh-inbox',
          { token: rrhh1Token },
        );
        assert.ok(!inboxAfterConsolidate.body.some((item) => item.id === firstRequestId));

        // Rechazo del jefe inmediato con motivo obligatorio.
        const secondDraft = await createProgrammedRequest(funcToken, secondDate);
        const secondSubmitted = await submitRequest(funcToken, secondDraft.id);
        assert.equal(secondSubmitted.reservation?.status, 'ACTIVA');

        const supervisorRejectWithoutReason = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${secondDraft.id}/reject`,
          { token: approverToken, body: { reason: '   ' } },
        );
        assert.equal(supervisorRejectWithoutReason.status, 400);

        const supervisorRejected = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${secondDraft.id}/reject`,
          { token: approverToken, body: { reason: 'Falta de personal' } },
        );
        assert.equal(supervisorRejected.status, 200);
        assert.equal(supervisorRejected.body.status, 'RECHAZADO');
        assert.equal(supervisorRejected.body.supervisorDecisionReason, 'Falta de personal');
        assert.equal(supervisorRejected.body.reservation?.status, 'LIBERADA');

        const secondHistory = await request<VacationRequestHistory>(
          'GET',
          `/api/vacation-requests/${secondDraft.id}/history`,
          { token: funcToken },
        );
        assert.deepEqual(
          secondHistory.body.statusHistory.map((entry) => entry.toStatus),
          ['BORRADOR', 'ELABORADO', 'RECHAZADO'],
        );
        assert.equal(secondHistory.body.statusHistory[2]?.reason, 'Falta de personal');
        assert.equal(secondHistory.body.balance.reservedDays, '0');

        // Rechazo de RR. HH. por un segundo usuario RR. HH.
        const thirdDraft = await createProgrammedRequest(funcToken, thirdDate);
        await submitRequest(funcToken, thirdDraft.id);
        const thirdApproved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${thirdDraft.id}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(thirdApproved.status, 200);

        const rrhhRejectWithoutReason = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${thirdDraft.id}/reject-rrhh`,
          { token: rrhh2Token, body: {} },
        );
        assert.equal(rrhhRejectWithoutReason.status, 400);

        const rrhhRejected = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${thirdDraft.id}/reject-rrhh`,
          { token: rrhh2Token, body: { reason: 'Documentación incompleta' } },
        );
        assert.equal(rrhhRejected.status, 200);
        assert.equal(rrhhRejected.body.status, 'RECHAZADO_RRHH');
        assert.equal(rrhhRejected.body.rrhhDecisionBy, rrhh2UserId);
        assert.equal(rrhhRejected.body.reservation?.status, 'LIBERADA');

        const thirdHistory = await request<VacationRequestHistory>(
          'GET',
          `/api/vacation-requests/${thirdDraft.id}/history`,
          { token: funcToken },
        );
        assert.deepEqual(
          thirdHistory.body.statusHistory.map((entry) => entry.toStatus),
          ['BORRADOR', 'ELABORADO', 'APROBADO', 'RECHAZADO_RRHH'],
        );
        assert.equal(thirdHistory.body.statusHistory[3]?.reason, 'Documentación incompleta');
        assert.equal(thirdHistory.body.reservation?.status, 'LIBERADA');
      });

      let aCuentaRequestId = '';
      await t.test('reprogramación directa a RR. HH., versiones y obligación vinculada', async () => {
        const createdACuenta = await createACuentaRequest(funcToken, aCuentaDate);
        aCuentaRequestId = createdACuenta.id;
        await submitRequest(funcToken, aCuentaRequestId);
        const approved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(approved.status, 200);
        const consolidated = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaRequestId}/consolidate`,
          { token: rrhh1Token },
        );
        assert.equal(consolidated.status, 200);
        assert.equal(consolidated.body.reprogrammingObligation?.status, 'PENDIENTE');

        const missingReason = await request<ErrorBody>('POST', '/api/vacation-reprogrammings', {
          token: funcToken,
          body: {
            year: testYear,
            currentStartDate: reprogramCurrentStart,
            currentEndDate: reprogramCurrentEnd,
            newStartDate: reprogramNewStart,
            newEndDate: reprogramNewEnd,
            reason: '',
          },
        });
        assert.equal(missingReason.status, 400);

        const invalidRange = await request<ErrorBody>('POST', '/api/vacation-reprogrammings', {
          token: funcToken,
          body: {
            year: testYear,
            currentStartDate: reprogramCurrentStart,
            currentEndDate: reprogramCurrentEnd,
            newStartDate: reprogramNewEnd,
            newEndDate: reprogramNewStart,
            reason: 'Rango invertido',
          },
        });
        assert.equal(invalidRange.status, 400);
        assert.equal(errorCode(invalidRange.body), 'INVALID_DATE_RANGE');

        const wrongType = await request<ErrorBody>('POST', '/api/vacation-reprogrammings', {
          token: funcToken,
          body: {
            year: testYear,
            currentStartDate: reprogramCurrentStart,
            currentEndDate: reprogramCurrentEnd,
            newStartDate: reprogramNewStart,
            newEndDate: reprogramNewEnd,
            reason: 'Boleta de tipo incorrecto',
            relatedRequestId: firstRequestId,
          },
        });
        assert.equal(wrongType.status, 422);
        assert.equal(errorCode(wrongType.body), 'RELATED_REQUEST_NOT_VACATION_A_CUENTA');

        const foreignRelated = await request<ErrorBody>('POST', '/api/vacation-reprogrammings', {
          token: func2Token,
          body: {
            year: testYear,
            currentStartDate: reprogramCurrentStart,
            currentEndDate: reprogramCurrentEnd,
            newStartDate: reprogramNewStart,
            newEndDate: reprogramNewEnd,
            reason: 'Boleta ajena',
            relatedRequestId: aCuentaRequestId,
          },
        });
        assert.equal(foreignRelated.status, 403);

        const created = await request<VacationReprogrammingRequest>(
          'POST',
          '/api/vacation-reprogrammings',
          {
            token: funcToken,
            body: {
              year: testYear,
              currentStartDate: reprogramCurrentStart,
              currentEndDate: reprogramCurrentEnd,
              newStartDate: reprogramNewStart,
              newEndDate: reprogramNewEnd,
              reason: 'Viaje familiar reprogramado',
              relatedRequestId: aCuentaRequestId,
            },
          },
        );
        assert.equal(created.status, 201);
        assert.equal(created.body.status, 'PENDIENTE');
        assert.equal(created.body.employeeId, empId);
        assert.equal(created.body.relatedRequestId, aCuentaRequestId);
        assert.equal(created.body.relatedObligationStatus, 'PENDIENTE');

        const duplicatePending = await request<ErrorBody>(
          'POST',
          '/api/vacation-reprogrammings',
          {
            token: funcToken,
            body: {
              year: testYear,
              currentStartDate: reprogramCurrentStart,
              currentEndDate: reprogramCurrentEnd,
              newStartDate: reprogramNewStart,
              newEndDate: reprogramNewEnd,
              reason: 'Duplicada con obligación pendiente',
              relatedRequestId: aCuentaRequestId,
            },
          },
        );
        assert.equal(duplicatePending.status, 409);
        assert.equal(errorCode(duplicatePending.body), 'REPROGRAMMING_PENDING_FOR_REQUEST');

        // Una reprogramación pendiente no altera la programación vigente.
        const pendingProgramming = await request<VacationProgrammingOverview>(
          'GET',
          `/api/vacation-reprogrammings/programming?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(pendingProgramming.status, 200);
        assert.equal(pendingProgramming.body.current, null);
        assert.deepEqual(pendingProgramming.body.versions, []);

        const ownList = await request<VacationReprogrammingRequest[]>(
          'GET',
          '/api/vacation-reprogrammings',
          { token: funcToken },
        );
        assert.equal(ownList.status, 200);
        assert.ok(ownList.body.some((item) => item.id === created.body.id));

        const otherList = await request<VacationReprogrammingRequest[]>(
          'GET',
          '/api/vacation-reprogrammings',
          { token: func2Token },
        );
        assert.equal(otherList.status, 200);
        assert.ok(!otherList.body.some((item) => item.id === created.body.id));

        const foreignListQuery = await request<ErrorBody>(
          'GET',
          `/api/vacation-reprogrammings?employeeId=${empId}`,
          { token: func2Token },
        );
        assert.equal(foreignListQuery.status, 403);

        const rrhhList = await request<VacationReprogrammingRequest[]>(
          'GET',
          `/api/vacation-reprogrammings?status=PENDIENTE&year=${testYear}`,
          { token: rrhh1Token },
        );
        assert.equal(rrhhList.status, 200);
        assert.ok(rrhhList.body.some((item) => item.id === created.body.id));

        const foreignDetail = await request<ErrorBody>(
          'GET',
          `/api/vacation-reprogrammings/${created.body.id}`,
          { token: func2Token },
        );
        assert.equal(foreignDetail.status, 403);

        const funcApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-reprogrammings/${created.body.id}/approve`,
          { token: funcToken, body: {} },
        );
        assert.equal(funcApprove.status, 403);

        const approverApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-reprogrammings/${created.body.id}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(approverApprove.status, 403);

        const approvedReprogramming = await request<VacationReprogrammingRequest>(
          'POST',
          `/api/vacation-reprogrammings/${created.body.id}/approve`,
          { token: rrhh1Token, body: { reason: 'Conforme con la nueva fecha' } },
        );
        assert.equal(approvedReprogramming.status, 200);
        assert.equal(approvedReprogramming.body.status, 'APROBADA');
        assert.equal(approvedReprogramming.body.reviewedBy, rrhh1UserId);
        assert.equal(approvedReprogramming.body.appliedVersionNumber, 2);
        assert.ok(approvedReprogramming.body.appliedVersionId);

        const programming = await request<VacationProgrammingOverview>(
          'GET',
          `/api/vacation-reprogrammings/programming?employeeId=${empId}&year=${testYear}`,
          { token: rrhh1Token },
        );
        assert.equal(programming.status, 200);
        assert.equal(programming.body.versions.length, 2);
        assert.equal(programming.body.current?.versionNumber, 2);
        assert.equal(programming.body.current?.startDate, reprogramNewStart);
        assert.equal(programming.body.current?.endDate, reprogramNewEnd);
        assert.equal(programming.body.current?.source, 'REPROGRAMACION');
        const previousVersion = programming.body.versions[1];
        assert.equal(previousVersion?.versionNumber, 1);
        assert.equal(previousVersion?.source, 'PROGRAMACION_ANTERIOR');
        assert.equal(previousVersion?.startDate, reprogramCurrentStart);
        assert.equal(previousVersion?.endDate, reprogramCurrentEnd);

        const obligation = await activePool.query<{
          status: string;
          resolved_by: string | null;
          resolved_at: Date | null;
        }>(
          `SELECT status, resolved_by, resolved_at
           FROM vacation_reprogramming_obligations
           WHERE request_id = $1`,
          [aCuentaRequestId],
        );
        assert.equal(obligation.rows[0]?.status, 'CUMPLIDA');
        assert.equal(obligation.rows[0]?.resolved_by, rrhh1UserId);
        assert.ok(obligation.rows[0]?.resolved_at);

        const repeatedApprove = await request<VacationReprogrammingRequest>(
          'POST',
          `/api/vacation-reprogrammings/${created.body.id}/approve`,
          { token: rrhh1Token, body: {} },
        );
        assert.equal(repeatedApprove.status, 200);
        assert.equal(repeatedApprove.body.appliedVersionNumber, 2);

        const rejectAfterApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-reprogrammings/${created.body.id}/reject`,
          { token: rrhh1Token, body: { reason: 'Intento tardío' } },
        );
        assert.equal(rejectAfterApprove.status, 409);
        assert.equal(errorCode(rejectAfterApprove.body), 'INVALID_STATE_TRANSITION');

        const versionsAfterRepeat = await request<VacationProgrammingOverview>(
          'GET',
          `/api/vacation-reprogrammings/programming?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(versionsAfterRepeat.body.versions.length, 2);

        // Segunda solicitud: rechazo con motivo conserva la programación anterior.
        const rejectedRequest = await request<VacationReprogrammingRequest>(
          'POST',
          '/api/vacation-reprogrammings',
          {
            token: funcToken,
            body: {
              year: testYear,
              currentStartDate: reprogramNewStart,
              currentEndDate: reprogramNewEnd,
              newStartDate: reprogramRejectedStart,
              newEndDate: reprogramRejectedEnd,
              reason: 'Segunda propuesta',
            },
          },
        );
        assert.equal(rejectedRequest.status, 201);

        const pendingDoesNotChange = await request<VacationProgrammingOverview>(
          'GET',
          `/api/vacation-reprogrammings/programming?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(pendingDoesNotChange.body.current?.versionNumber, 2);
        assert.equal(pendingDoesNotChange.body.versions.length, 2);

        const rejectWithoutReason = await request<ErrorBody>(
          'POST',
          `/api/vacation-reprogrammings/${rejectedRequest.body.id}/reject`,
          { token: rrhh2Token, body: {} },
        );
        assert.equal(rejectWithoutReason.status, 400);

        const rejectedDecision = await request<VacationReprogrammingRequest>(
          'POST',
          `/api/vacation-reprogrammings/${rejectedRequest.body.id}/reject`,
          { token: rrhh2Token, body: { reason: 'No cumple lineamiento institucional' } },
        );
        assert.equal(rejectedDecision.status, 200);
        assert.equal(rejectedDecision.body.status, 'RECHAZADA');
        assert.equal(rejectedDecision.body.reviewedBy, rrhh2UserId);
        assert.equal(rejectedDecision.body.appliedVersionNumber, null);

        const afterRejectedProgramming = await request<VacationProgrammingOverview>(
          'GET',
          `/api/vacation-reprogrammings/programming?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(afterRejectedProgramming.body.current?.versionNumber, 2);
        assert.equal(afterRejectedProgramming.body.current?.startDate, reprogramNewStart);
        assert.equal(afterRejectedProgramming.body.versions.length, 2);

        // Tercera solicitud aprobada: continúa la numeración sin duplicar la versión anterior.
        const thirdReprogramming = await request<VacationReprogrammingRequest>(
          'POST',
          '/api/vacation-reprogrammings',
          {
            token: funcToken,
            body: {
              year: testYear,
              currentStartDate: reprogramNewStart,
              currentEndDate: reprogramNewEnd,
              newStartDate: reprogramThirdStart,
              newEndDate: reprogramThirdEnd,
              reason: 'Tercera propuesta',
            },
          },
        );
        assert.equal(thirdReprogramming.status, 201);
        const thirdApproved = await request<VacationReprogrammingRequest>(
          'POST',
          `/api/vacation-reprogrammings/${thirdReprogramming.body.id}/approve`,
          { token: rrhh2Token, body: {} },
        );
        assert.equal(thirdApproved.status, 200);
        assert.equal(thirdApproved.body.appliedVersionNumber, 3);

        const finalProgramming = await request<VacationProgrammingOverview>(
          'GET',
          `/api/vacation-reprogrammings/programming?year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(finalProgramming.body.versions.length, 3);
        assert.equal(finalProgramming.body.current?.versionNumber, 3);
        assert.equal(finalProgramming.body.current?.startDate, reprogramThirdStart);
        assert.equal(
          finalProgramming.body.versions.filter(
            (version) => version.source === 'PROGRAMACION_ANTERIOR',
          ).length,
          1,
        );

        const foreignProgramming = await request<ErrorBody>(
          'GET',
          `/api/vacation-reprogrammings/programming?employeeId=${emp2Id}&year=${testYear}`,
          { token: funcToken },
        );
        assert.equal(foreignProgramming.status, 403);

        const auditRows = await activePool.query<{ action: string; detail: unknown }>(
          `SELECT action, detail FROM audit_logs WHERE entity_id = ANY($1::text[])`,
          [[created.body.id, rejectedRequest.body.id]],
        );
        const actions = new Set(auditRows.rows.map((row) => row.action));
        assert.ok(actions.has('vacation_reprogramming.create'));
        assert.ok(actions.has('vacation_reprogramming.approve'));
        assert.ok(actions.has('vacation_reprogramming.reject'));
      });

      await t.test('rechazo automático desactivado por defecto y ejecución programable', async () => {
        const denied = await request<ErrorBody>(
          'POST',
          '/api/vacation-requests/auto-reject',
          { token: approverToken },
        );
        assert.equal(denied.status, 403);

        const defaultRun = await request<AutoRejectRunResult>(
          'POST',
          '/api/vacation-requests/auto-reject',
          { token: rrhh1Token },
        );
        assert.equal(defaultRun.status, 200);
        assert.equal(defaultRun.body.enabled, false);
        assert.equal(defaultRun.body.timeoutHours, null);
        assert.equal(defaultRun.body.processedCount, 0);
        assert.ok(defaultRun.body.skippedReason?.includes('pendiente #4'));

        const autoRejectDraft = await createProgrammedRequest(funcToken, autoRejectDate);
        await submitRequest(funcToken, autoRejectDraft.id);
        const autoApproveDraft = await createACuentaRequest(funcToken, autoApproveDate);
        await submitRequest(funcToken, autoApproveDraft.id);

        const oldTimestamp = new Date(firstSunday.getTime() - 72 * 3600 * 1000).toISOString();
        await activePool.query(
          `UPDATE vacation_requests
           SET submitted_at = $2
           WHERE id = ANY($1::uuid[])`,
          [[autoRejectDraft.id, autoApproveDraft.id], oldTimestamp],
        );

        const approvedBeforeRun = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${autoApproveDraft.id}/approve`,
          { token: approverToken, body: {} },
        );
        assert.equal(approvedBeforeRun.status, 200);
        assert.equal(approvedBeforeRun.body.status, 'APROBADO');

        try {
          await activePool.query(
            `UPDATE system_parameters
             SET value = 'true'::jsonb
             WHERE key = 'auto_reject_elaborado_enabled'`,
          );
          await activePool.query(
            `UPDATE system_parameters
             SET value = 'null'::jsonb
             WHERE key = 'auto_reject_elaborado_timeout_hours'`,
          );
          const noTimeoutRun = await request<AutoRejectRunResult>(
            'POST',
            '/api/vacation-requests/auto-reject',
            { token: rrhh1Token },
          );
          assert.equal(noTimeoutRun.status, 200);
          assert.equal(noTimeoutRun.body.enabled, true);
          assert.equal(noTimeoutRun.body.timeoutHours, null);
          assert.equal(noTimeoutRun.body.processedCount, 0);
          assert.ok(noTimeoutRun.body.skippedReason?.includes('plazo'));

          await activePool.query(
            `UPDATE system_parameters
             SET value = '24'::jsonb
             WHERE key = 'auto_reject_elaborado_timeout_hours'`,
          );
          const run = await request<AutoRejectRunResult>(
            'POST',
            '/api/vacation-requests/auto-reject',
            { token: rrhh1Token },
          );
          assert.equal(run.status, 200);
          assert.equal(run.body.enabled, true);
          assert.equal(run.body.timeoutHours, 24);
          assert.ok(run.body.cutoff);
          assert.equal(run.body.processedCount, 1);
          assert.deepEqual(run.body.processedRequestIds, [autoRejectDraft.id]);

          const rejected = await request<VacationRequest>(
            'GET',
            `/api/vacation-requests/${autoRejectDraft.id}`,
            { token: funcToken },
          );
          assert.equal(rejected.body.status, 'RECHAZADO');
          assert.equal(rejected.body.supervisorDecisionBy, null);
          assert.ok(rejected.body.supervisorDecisionReason?.includes('Rechazo automático'));
          assert.equal(rejected.body.reservation?.status, 'LIBERADA');
          assert.equal(rejected.body.reservation?.releasedBy, null);

          const history = await request<VacationRequestHistory>(
            'GET',
            `/api/vacation-requests/${autoRejectDraft.id}/history`,
            { token: funcToken },
          );
          const rejectionEntry = history.body.statusHistory.find(
            (entry) => entry.toStatus === 'RECHAZADO',
          );
          assert.equal(rejectionEntry?.actorKind, 'SISTEMA');
          assert.equal(rejectionEntry?.actorUserId, null);
          assert.equal(rejectionEntry?.actorName, null);
          assert.ok(rejectionEntry?.reason?.includes('Rechazo automático'));
          const releaseMovement = history.body.movements.find(
            (movement) => movement.movementType === 'LIBERACION_RESERVA',
          );
          assert.equal(releaseMovement?.actorKind, 'SISTEMA');
          assert.equal(releaseMovement?.actorUserId, null);
          assert.equal(releaseMovement?.actorName, null);

          const approvedStill = await request<VacationRequest>(
            'GET',
            `/api/vacation-requests/${autoApproveDraft.id}`,
            { token: funcToken },
          );
          assert.equal(approvedStill.body.status, 'APROBADO');
          assert.equal(approvedStill.body.reservation?.status, 'ACTIVA');

          const repeatedRun = await request<AutoRejectRunResult>(
            'POST',
            '/api/vacation-requests/auto-reject',
            { token: rrhh1Token },
          );
          assert.equal(repeatedRun.status, 200);
          assert.equal(repeatedRun.body.processedCount, 0);
          assert.deepEqual(repeatedRun.body.processedRequestIds, []);

          const ledgerRows = await activePool.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count
             FROM vacation_ledger
             WHERE reference_type = 'VACATION_REQUEST' AND reference_id = $1
               AND movement_type = 'LIBERACION_RESERVA'`,
            [autoRejectDraft.id],
          );
          assert.equal(Number(ledgerRows.rows[0]?.count), 1);

          const auditRows = await activePool.query<{
            actor_user_id: string | null;
            detail: Record<string, unknown> | null;
          }>(
            `SELECT actor_user_id, detail
             FROM audit_logs
             WHERE action = 'vacation_request.auto_reject' AND entity_id = $1`,
            [autoRejectDraft.id],
          );
          assert.equal(auditRows.rows.length, 1);
          assert.equal(auditRows.rows[0]?.actor_user_id, rrhh1UserId);
          assert.equal(auditRows.rows[0]?.detail?.['actorKind'], 'SISTEMA');
          assert.equal(auditRows.rows[0]?.detail?.['reservationId'], rejectionEntry?.metadata?.['reservationId']);
        } finally {
          await activePool.query(
            `UPDATE system_parameters
             SET value = 'false'::jsonb
             WHERE key = 'auto_reject_elaborado_enabled'`,
          );
          await activePool.query(
            `UPDATE system_parameters
             SET value = 'null'::jsonb
             WHERE key = 'auto_reject_elaborado_timeout_hours'`,
          );
        }
      });

      await t.test('auditoría explícita de cambio de roles', async () => {
        const updated = await request<{ id: string; roles: string[] }>(
          'PATCH',
          `/api/users/${func2UserId}`,
          { token: adminToken, body: { roles: ['FUNCIONARIO', 'APROBADOR'] } },
        );
        assert.equal(updated.status, 200);
        assert.ok(updated.body.roles.includes('APROBADOR'));

        const auditRow = await activePool.query<{ detail: Record<string, unknown> | null }>(
          `SELECT detail
           FROM audit_logs
           WHERE action = 'user.roles.update'
             AND entity_id = $1
           ORDER BY id DESC
           LIMIT 1`,
          [func2UserId],
        );
        assert.equal(auditRow.rows.length, 1);
        assert.deepEqual(auditRow.rows[0]?.detail?.['previousRoles'], ['FUNCIONARIO']);
        assert.deepEqual(auditRow.rows[0]?.detail?.['roles'], ['FUNCIONARIO', 'APROBADOR']);
      });

      // Referencias usadas para evitar advertencias de variables sin uso en escenarios futuros.
      void funcUserId;
      void sup2EmployeeId;
    } finally {
      server.close();
      try {
        await activePool.query(
          `UPDATE system_parameters SET value = 'false'::jsonb
           WHERE key = 'auto_reject_elaborado_enabled'`,
        );
        await activePool.query(
          `UPDATE system_parameters SET value = 'null'::jsonb
           WHERE key = 'auto_reject_elaborado_timeout_hours'`,
        );
        if (createdEmployeeIds.length > 0) {
          const reprogrammings = await activePool.query<{ id: string }>(
            `SELECT id FROM vacation_reprogramming_requests
             WHERE employee_id = ANY($1::uuid[])`,
            [createdEmployeeIds],
          );
          const reprogrammingIds = reprogrammings.rows.map((row) => row.id);
          if (reprogrammingIds.length > 0) {
            await activePool.query(
              `UPDATE vacation_reprogramming_requests
               SET status = 'RECHAZADA',
                   reviewed_at = COALESCE(reviewed_at, now()),
                   reviewed_by = COALESCE(reviewed_by, $2),
                   review_reason = COALESCE(NULLIF(btrim(review_reason), ''), 'cleanup'),
                   applied_version_id = NULL,
                   applied_version_number = NULL
               WHERE employee_id = ANY($1::uuid[])`,
              [createdEmployeeIds, adminId],
            );
          }
          await activePool.query(
            'DELETE FROM vacation_programming_versions WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM vacation_reprogramming_requests WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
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
          await activePool.query(
            'DELETE FROM vacation_request_status_history WHERE request_id IN (SELECT id FROM vacation_requests WHERE employee_id = ANY($1::uuid[]))',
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
        await activePool.query('DELETE FROM work_calendars WHERE id = $1', [calendarYearId]);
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
          '[test] Error en limpieza de Etapa 6:',
          error instanceof Error ? error.message : error,
        );
      }
      await activePool.end();
    }
  },
);
