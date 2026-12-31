import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type {
  AuthResponse,
  InitialBalancePreview,
  VacationBalanceAdjustmentResult,
  VacationBalanceSummary,
  VacationLedgerMovement,
  VacationReprogrammingObligation,
  VacationRequest,
  VacationYearClosure,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { config } from '../src/config/env.js';
import { createPool } from '../src/database/pool.js';
import { todayIsoLocal } from '../src/shared/dates.js';

const PASSWORD = 'Clave-Etapa4-2026!';
const JWT_SECRET = 'secreto-etapa4-integracion-con-mas-de-32-caracteres-abcdef';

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

const databaseUrl = config.databaseUrl;
let pool: Pool | null = null;
let skipReason: string | false = 'DATABASE_URL no configurada en .env';

if (databaseUrl) {
  pool = createPool(databaseUrl);
  const check = await pool.query<{
    requests: string | null;
    reservations: string | null;
    closures: string | null;
    ledger_key: boolean;
    obligations: string | null;
  }>(
    `SELECT
       to_regclass('public.vacation_requests') AS requests,
       to_regclass('public.vacation_reservations') AS reservations,
       to_regclass('public.vacation_year_closures') AS closures,
       to_regclass('public.vacation_reprogramming_obligations') AS obligations,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'vacation_ledger'
           AND column_name = 'idempotency_key'
       ) AS ledger_key`,
  );
  const row = check.rows[0];
  if (!row?.requests || !row.reservations || !row.closures || !row.obligations || !row.ledger_key) {
    skipReason = 'Migración 0004 no aplicada; ejecute npm run migrate -w api';
    await pool.end();
    pool = null;
  } else {
    skipReason = false;
  }
}

test(
  'Etapa 4: saldos, devengamiento, reservas, transiciones y cierre anual (integración)',
  { skip: skipReason },
  async (t) => {
    const activePool = must(pool, 'Pool de integración no inicializado');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    const key = suffix.toLowerCase();

    const createdUserIds: string[] = [];
    const createdEmployeeIds: string[] = [];
    const createdDepartmentIds: string[] = [];
    let selectedClosureYear: number | null = null;

    const adminEmail = `admin.${key}@etapa4.agemed.test`;
    const adminUsername = `admin_${key}`;
    const adminHash = await hashPassword(PASSWORD);
    const adminInsert = await activePool.query<{ id: string }>(
      `INSERT INTO users (email, username, first_name, last_name, password_hash)
       VALUES ($1, $2, 'Admin', 'Etapa4', $3) RETURNING id`,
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
      [`E4-${suffix}`, `Unidad de pruebas Etapa 4 ${suffix}`],
    );
    const departmentId = must(departmentInsert.rows[0], 'No se creó la unidad de pruebas').id;
    createdDepartmentIds.push(departmentId);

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

    const seedMovement = async (
      employeeId: string,
      year: number,
      movementType: string,
      amountDays: string,
      effectiveDate: string,
      seedKey: string,
    ): Promise<void> => {
      await activePool.query(
        `INSERT INTO vacation_ledger (
           employee_id, calendar_year, movement_type, reference_type, reference_id,
           amount_days, description, effective_date, created_by, metadata, idempotency_key
         )
         VALUES ($1, $2, $3, 'TEST_SEED', NULL, $4, $5, $6, $7, '{}'::jsonb, $8)`,
        [
          employeeId,
          year,
          movementType,
          amountDays,
          `Semilla de prueba ${movementType}`,
          effectiveDate,
          adminId,
          `test:etapa4:${key}:${seedKey}`,
        ],
      );
    };

    const getSummary = (token: string, employeeId: string, year: number, asOfDate?: string) => {
      const query = new URLSearchParams({ year: String(year) });
      if (asOfDate) query.set('asOfDate', asOfDate);
      return request<VacationBalanceSummary>(
        'GET',
        `/api/vacation-balances/employees/${employeeId}/summary?${query.toString()}`,
        { token },
      );
    };

    try {
      let adminToken = '';
      let rrhhToken = '';
      let rrhhUserId = '';
      let approverToken = '';
      let approver2Token = '';
      let funcToken = '';
      let func2Token = '';
      let func3Token = '';
      let supEmployeeId = '';
      let topSupId = '';
      let empId = '';
      let emp2Id = '';
      let emp3Id = '';
      let empOutId = '';
      let empDevId = '';
      let empInstitutionalId = '';
      let programadaId = '';
      let aCuentaId = '';

      const currentYear = Number(todayIsoLocal().slice(0, 4));
      let openYear = currentYear;
      let closureYear = 0;

      await t.test('preparación de usuarios, permisos y datos aislados', async () => {
        const adminLogin = await login(adminUsername, PASSWORD);
        assert.equal(adminLogin.status, 200);
        adminToken = adminLogin.body.accessToken;
        for (const permission of [
          'vacation-balances.read',
          'vacation-balances.adjust',
          'vacation-balances.carryover',
          'vacation-requests.write',
          'vacation-requests.approve',
          'vacation-requests.consolidate',
        ]) {
          assert.ok(
            adminLogin.body.user.permissions.includes(permission as never),
            `ADMIN debe tener ${permission}`,
          );
        }

        const createUser = async (label: string, role: string) => {
          const email = `${label}.${key}@etapa4.agemed.test`;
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
        const apro = await createUser('apro', 'APROBADOR');
        const apro2 = await createUser('apro2', 'APROBADOR');
        const func = await createUser('func', 'FUNCIONARIO');
        const func2 = await createUser('func2', 'FUNCIONARIO');
        const func3 = await createUser('func3', 'FUNCIONARIO');

        rrhhToken = rrhh.token;
        rrhhUserId = rrhh.id;
        approverToken = apro.token;
        approver2Token = apro2.token;
        funcToken = func.token;
        func2Token = func2.token;
        func3Token = func3.token;

        assert.ok(rrhh.permissions.includes('vacation-balances.read'));
        assert.ok(rrhh.permissions.includes('vacation-balances.adjust'));
        assert.ok(rrhh.permissions.includes('vacation-balances.carryover'));
        assert.ok(rrhh.permissions.includes('vacation-requests.write'));
        assert.ok(rrhh.permissions.includes('vacation-requests.consolidate'));
        assert.ok(!rrhh.permissions.includes('vacation-requests.approve'));

        assert.ok(apro.permissions.includes('vacation-balances.read'));
        assert.ok(apro.permissions.includes('vacation-requests.write'));
        assert.ok(apro.permissions.includes('vacation-requests.approve'));
        assert.ok(!apro.permissions.includes('vacation-balances.adjust'));
        assert.ok(!apro.permissions.includes('vacation-balances.carryover'));
        assert.ok(!apro.permissions.includes('vacation-requests.consolidate'));

        assert.ok(func.permissions.includes('vacation-balances.read'));
        assert.ok(func.permissions.includes('vacation-requests.write'));
        assert.ok(!func.permissions.includes('vacation-requests.approve'));
        assert.ok(!func.permissions.includes('vacation-balances.adjust'));
        assert.ok(!func.permissions.includes('vacation-requests.consolidate'));

        const createEmployee = async (
          label: string,
          userId: string | null,
          institutional: string,
        ) => {
          const inserted = await activePool.query<{ id: string }>(
            `INSERT INTO employees (
               user_id, institutional_id, first_name, last_name, email, department_id,
               position, hire_date, recognized_seniority_date, created_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, 'Analista', '2018-01-01', '2018-01-01', $7)
             RETURNING id`,
            [
              userId,
              `E4-${suffix}-${institutional}`,
              label,
              suffix,
              `${key}.${label}@etapa4.agemed.test`,
              departmentId,
              adminId,
            ],
          );
          const id = must(inserted.rows[0], `No se creó el funcionario ${label}`).id;
          createdEmployeeIds.push(id);
          return id;
        };

        supEmployeeId = await createEmployee('sup', apro.id, 'SUP');
        topSupId = await createEmployee('topsup', null, 'TOPSUP');
        empId = await createEmployee('emp', func.id, 'EMP');
        emp2Id = await createEmployee('emp2', func2.id, 'EMP2');
        emp3Id = await createEmployee('emp3', func3.id, 'EMP3');
        empOutId = await createEmployee('out', apro2.id, 'OUT');
        empDevId = await createEmployee('dev', null, 'DEV');

        const empRow = await activePool.query<{ institutional_id: string }>(
          'SELECT institutional_id FROM employees WHERE id = $1',
          [empId],
        );
        empInstitutionalId = must(empRow.rows[0], 'funcionario emp').institutional_id;

        await activePool.query(
          `INSERT INTO employee_supervisors (employee_id, supervisor_id, valid_from, created_by)
           VALUES ($1, $2, '2020-01-01', $3),
                  ($4, $2, '2020-01-01', $3),
                  ($5, $2, '2020-01-01', $3),
                  ($6, $7, '2020-01-01', $3)`,
          [empId, supEmployeeId, adminId, emp2Id, emp3Id, supEmployeeId, topSupId],
        );

        const openYearRow = await activePool.query<{ year: number }>(
          `SELECT year
           FROM generate_series($1::int, $1::int + 3) AS gs(year)
           WHERE NOT EXISTS (
             SELECT 1 FROM vacation_year_closures c WHERE c.from_year = gs.year
           )
           ORDER BY year ASC
           LIMIT 1`,
          [currentYear],
        );
        openYear = must(openYearRow.rows[0], 'No hay gestión abierta para pruebas').year;

        for (let attempt = 0; attempt < 100; attempt += 1) {
          const candidate = randomInt(2080, 2180);
          if (candidate === openYear || candidate + 1 === openYear) continue;
          const taken = await activePool.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM vacation_year_closures
               WHERE from_year IN ($1, $2) OR to_year = $1
             ) AS exists`,
            [candidate, candidate + 1],
          );
          if (taken.rows[0]?.exists !== true) {
            closureYear = candidate;
            selectedClosureYear = candidate;
            break;
          }
        }
        assert.ok(closureYear > 0, 'Debe encontrarse una gestión libre para probar el cierre');

        await seedMovement(empId, openYear, 'SALDO_INICIAL', '20', `${openYear}-01-01`, 'emp-init');
        await seedMovement(emp2Id, openYear, 'SALDO_INICIAL', '12', `${openYear}-01-01`, 'emp2-init');
        await seedMovement(emp3Id, openYear, 'SALDO_INICIAL', '6', `${openYear}-01-01`, 'emp3-init');
        await seedMovement(
          supEmployeeId,
          openYear,
          'SALDO_INICIAL',
          '5',
          `${openYear}-01-01`,
          'sup-init',
        );
        await seedMovement(empOutId, openYear, 'SALDO_INICIAL', '5', `${openYear}-01-01`, 'out-init');
        await seedMovement(empDevId, openYear, 'SALDO_INICIAL', '10', `${openYear}-01-01`, 'dev-init');
        await seedMovement(
          empDevId,
          openYear,
          'DEVENGAMIENTO',
          '2.5',
          `${openYear}-06-30`,
          'dev-accrual',
        );

        const noToken = await getSummary('', empId, openYear);
        assert.equal(noToken.status, 401);
      });

      await t.test('reconstrucción, devengamiento futuro y alcance de consultas', async () => {
        const before = await getSummary(rrhhToken, empDevId, openYear, `${openYear}-06-29`);
        assert.equal(before.status, 200);
        assert.equal(before.body.recognizedDays, '10');
        assert.equal(before.body.futureAccrualDays, '2.5');
        assert.equal(before.body.availableDays, '10');
        assert.equal(before.body.accrualEngineEnabled, false);
        assert.ok(
          before.body.warnings.some((warning) => warning.includes('pendiente #2')),
          'debe advertir que el devengamiento automático está deshabilitado',
        );

        const atAccrual = await getSummary(rrhhToken, empDevId, openYear, `${openYear}-06-30`);
        assert.equal(atAccrual.status, 200);
        assert.equal(atAccrual.body.recognizedDays, '12.5');
        assert.equal(atAccrual.body.futureAccrualDays, '0');
        assert.equal(atAccrual.body.availableDays, '12.5');

        const repeated = await getSummary(rrhhToken, empDevId, openYear, `${openYear}-06-30`);
        assert.deepEqual(atAccrual.body, repeated.body);

        const ownSummary = await getSummary(funcToken, empId, openYear);
        assert.equal(ownSummary.status, 200);
        assert.equal(ownSummary.body.recognizedDays, '20');
        assert.equal(ownSummary.body.reservedDays, '0');
        assert.equal(ownSummary.body.consumedDays, '0');
        assert.equal(ownSummary.body.availableDays, '20');
        assert.equal(ownSummary.body.aCuentaLimitDays, '5');
        assert.equal(ownSummary.body.aCuentaAvailableDays, '5');

        const funcOther = await getSummary(funcToken, emp2Id, openYear);
        assert.equal(funcOther.status, 403);
        const approverSubordinate = await getSummary(approverToken, empId, openYear);
        assert.equal(approverSubordinate.status, 200);
        const approverOutsider = await getSummary(approverToken, empOutId, openYear);
        assert.equal(approverOutsider.status, 403);
        const rrhhGlobal = await getSummary(rrhhToken, empOutId, openYear);
        assert.equal(rrhhGlobal.status, 200);

        const movementsResult = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM vacation_ledger WHERE employee_id = $1 AND calendar_year = $2`,
          [empDevId, openYear],
        );
        assert.equal(Number(movementsResult.rows[0]?.count), 2);
        const movements = await request<VacationLedgerMovement[]>(
          'GET',
          `/api/vacation-balances/employees/${empDevId}/movements?year=${openYear}`,
          { token: rrhhToken },
        );
        assert.equal(movements.status, 200);
        assert.equal(movements.body.length, 2);
        assert.ok(movements.body.some((item) => item.movementType === 'DEVENGAMIENTO'));
        const forbiddenMovements = await request<ErrorBody>(
          'GET',
          `/api/vacation-balances/employees/${empId}/movements?year=${openYear}`,
          { token: func2Token },
        );
        assert.equal(forbiddenMovements.status, 403);
      });

      await t.test('ajustes auditados e idempotencia', async () => {
        const adjustmentKey = `ajuste-${key}`;
        const payload = {
          employeeId: empId,
          year: openYear,
          days: '2.5',
          reason: 'Reconocimiento de saldo por convenio',
          reference: `Informe RRHH ${suffix}`,
          effectiveDate: `${openYear}-02-10`,
          idempotencyKey: adjustmentKey,
        };

        const forbiddenFunc = await request<ErrorBody>(
          'POST',
          '/api/vacation-balances/adjustments',
          { token: funcToken, body: payload },
        );
        assert.equal(forbiddenFunc.status, 403);
        const forbiddenApprover = await request<ErrorBody>(
          'POST',
          '/api/vacation-balances/adjustments',
          { token: approverToken, body: payload },
        );
        assert.equal(forbiddenApprover.status, 403);

        const created = await request<VacationBalanceAdjustmentResult>(
          'POST',
          '/api/vacation-balances/adjustments',
          { token: rrhhToken, body: payload },
        );
        assert.equal(created.status, 201);
        assert.equal(created.body.idempotent, false);
        assert.equal(created.body.adjustment.days, '2.5');
        assert.equal(created.body.movement.movementType, 'AJUSTE');
        assert.equal(created.body.movement.amountDays, '2.5');
        assert.equal(created.body.movement.referenceType, 'BALANCE_ADJUSTMENT');
        assert.equal(created.body.movement.actorUserId, rrhhUserId);
        assert.equal(created.body.movement.idempotencyKey, `adjustment:${adjustmentKey}`);
        assert.equal(created.body.balanceAfter.recognizedDays, '22.5');
        assert.equal(created.body.balanceAfter.availableDays, '22.5');

        const repeated = await request<VacationBalanceAdjustmentResult>(
          'POST',
          '/api/vacation-balances/adjustments',
          { token: rrhhToken, body: payload },
        );
        assert.equal(repeated.status, 200);
        assert.equal(repeated.body.idempotent, true);
        assert.equal(repeated.body.adjustment.id, created.body.adjustment.id);
        assert.equal(repeated.body.movement.id, created.body.movement.id);

        const reused = await request<ErrorBody>(
          'POST',
          '/api/vacation-balances/adjustments',
          { token: rrhhToken, body: { ...payload, days: '3' } },
        );
        assert.equal(reused.status, 409);
        assert.equal(errorCode(reused.body), 'IDEMPOTENCY_KEY_REUSED');

        const negative = await request<ErrorBody>(
          'POST',
          '/api/vacation-balances/adjustments',
          {
            token: rrhhToken,
            body: {
              ...payload,
              days: '-100',
              idempotencyKey: `neg-${key}`,
            },
          },
        );
        assert.equal(negative.status, 422);
        assert.equal(errorCode(negative.body), 'ADJUSTMENT_WOULD_NEGATIVE_BALANCE');

        const outsideYear = await request<ErrorBody>(
          'POST',
          '/api/vacation-balances/adjustments',
          {
            token: rrhhToken,
            body: {
              ...payload,
              effectiveDate: `${openYear + 1}-01-05`,
              idempotencyKey: `outside-${key}`,
            },
          },
        );
        assert.equal(outsideYear.status, 400);
        assert.equal(errorCode(outsideYear.body), 'EFFECTIVE_DATE_OUTSIDE_YEAR');

        const adjustmentsCount = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM vacation_balance_adjustments
           WHERE idempotency_key = $1`,
          [`adjustment:${adjustmentKey}`],
        );
        assert.equal(Number(adjustmentsCount.rows[0]?.count), 1);
      });

      await t.test('borradores, envío, reserva atómica y bloqueo por tipo', async () => {
        const createDraft = (body: Record<string, unknown>, token = funcToken) =>
          request<VacationRequest>('POST', '/api/vacation-requests', { token, body });

        const otherEmployee = await createDraft({
          employeeId: emp2Id,
          vacationType: 'VACACION_PROGRAMADA',
          year: openYear,
          days: '1',
          justification: 'Intento sobre otro funcionario',
        });
        assert.equal(otherEmployee.status, 403);

        const draft = await createDraft({
          vacationType: 'VACACION_PROGRAMADA',
          year: openYear,
          days: '4',
          justification: 'Viaje familiar inicial',
        });
        assert.equal(draft.status, 201);
        assert.equal(draft.body.status, 'BORRADOR');
        assert.equal(draft.body.reservation, null);
        assert.equal(draft.body.reprogrammingObligation, null);

        const otherUserPatch = await request<ErrorBody>(
          'PATCH',
          `/api/vacation-requests/${draft.body.id}`,
          { token: func2Token, body: { days: '2' } },
        );
        assert.equal(otherUserPatch.status, 403);

        const updated = await request<VacationRequest>(
          'PATCH',
          `/api/vacation-requests/${draft.body.id}`,
          {
            token: funcToken,
            body: { days: '5.5', justification: 'Viaje familiar actualizado' },
          },
        );
        assert.equal(updated.status, 200);
        assert.equal(updated.body.days, '5.5');
        assert.equal(updated.body.status, 'BORRADOR');

        const invalidPatch = await request<ErrorBody>(
          'PATCH',
          `/api/vacation-requests/${draft.body.id}`,
          { token: funcToken, body: { days: '0' } },
        );
        assert.equal(invalidPatch.status, 400);

        const draftSummary = await getSummary(rrhhToken, empId, openYear);
        assert.equal(draftSummary.body.reservedDays, '0');

        const deleted = await request<null>('DELETE', `/api/vacation-requests/${draft.body.id}`, {
          token: funcToken,
        });
        assert.equal(deleted.status, 204);
        const missing = await request<ErrorBody>('GET', `/api/vacation-requests/${draft.body.id}`, {
          token: funcToken,
        });
        assert.equal(missing.status, 404);

        const tooMuch = await createDraft({
          vacationType: 'VACACION_PROGRAMADA',
          year: openYear,
          days: '30',
          justification: 'Solicitud sin saldo suficiente',
        });
        assert.equal(tooMuch.status, 201);
        const failedSubmit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${tooMuch.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(failedSubmit.status, 422);
        assert.equal(errorCode(failedSubmit.body), 'INSUFFICIENT_VACATION_BALANCE');
        assert.match(failedSubmit.body.error.message, /reconocido 22\.5/);
        assert.match(failedSubmit.body.error.message, /reservado 0/);
        assert.match(failedSubmit.body.error.message, /disponible 22\.5/);

        const stillDraft = await request<VacationRequest>(
          'GET',
          `/api/vacation-requests/${tooMuch.body.id}`,
          { token: funcToken },
        );
        assert.equal(stillDraft.body.status, 'BORRADOR');
        assert.equal(stillDraft.body.reservation, null);

        const patched = await request<VacationRequest>(
          'PATCH',
          `/api/vacation-requests/${tooMuch.body.id}`,
          { token: funcToken, body: { days: '6' } },
        );
        assert.equal(patched.status, 200);

        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${tooMuch.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(submitted.status, 200);
        assert.equal(submitted.body.status, 'ELABORADO');
        assert.ok(submitted.body.submittedAt);
        assert.equal(submitted.body.reservation?.status, 'ACTIVA');
        assert.equal(submitted.body.reservation?.reservedDays, '6');
        programadaId = submitted.body.id;

        const repeatedSubmit = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${programadaId}/submit`,
          { token: funcToken },
        );
        assert.equal(repeatedSubmit.status, 200);
        assert.equal(repeatedSubmit.body.reservation?.id, submitted.body.reservation?.id);

        const programadaMovements = await activePool.query<{ movement_type: string; count: string }>(
          `SELECT movement_type, COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST' AND reference_id = $1
           GROUP BY movement_type`,
          [programadaId],
        );
        assert.deepEqual(
          programadaMovements.rows.map((row) => [row.movement_type, Number(row.count)]),
          [['RESERVA', 1]],
        );

        const editSubmitted = await request<ErrorBody>(
          'PATCH',
          `/api/vacation-requests/${programadaId}`,
          { token: funcToken, body: { days: '1' } },
        );
        assert.equal(editSubmitted.status, 409);
        assert.equal(errorCode(editSubmitted.body), 'REQUEST_NOT_DRAFT');
        const deleteSubmitted = await request<ErrorBody>(
          'DELETE',
          `/api/vacation-requests/${programadaId}`,
          { token: funcToken },
        );
        assert.equal(deleteSubmitted.status, 409);

        const duplicateDraft = await createDraft({
          vacationType: 'VACACION_PROGRAMADA',
          year: openYear,
          days: '1',
          justification: 'Duplicado de tipo activo',
        });
        assert.equal(duplicateDraft.status, 201);
        const duplicateSubmit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${duplicateDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(duplicateSubmit.status, 409);
        assert.equal(errorCode(duplicateSubmit.body), 'ACTIVE_REQUEST_OF_TYPE_EXISTS');
        const deletedDuplicate = await request<null>(
          'DELETE',
          `/api/vacation-requests/${duplicateDraft.body.id}`,
          { token: funcToken },
        );
        assert.equal(deletedDuplicate.status, 204);

        const aCuentaDraft = await createDraft({
          vacationType: 'VACACION_A_CUENTA',
          year: openYear,
          days: '2',
          justification: 'Trámite personal con vacación a cuenta',
        });
        assert.equal(aCuentaDraft.status, 201);
        const aCuentaSubmitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(aCuentaSubmitted.status, 200);
        assert.equal(aCuentaSubmitted.body.status, 'ELABORADO');
        assert.equal(aCuentaSubmitted.body.reservation?.status, 'ACTIVA');
        assert.equal(aCuentaSubmitted.body.reprogrammingObligation?.status, 'PENDIENTE');
        assert.equal(aCuentaSubmitted.body.reprogrammingObligation?.days, '2');

        const afterTwo = await getSummary(rrhhToken, empId, openYear);
        assert.equal(afterTwo.body.recognizedDays, '22.5');
        assert.equal(afterTwo.body.reservedDays, '8');
        assert.equal(afterTwo.body.consumedDays, '0');
        assert.equal(afterTwo.body.availableDays, '14.5');
        assert.equal(afterTwo.body.aCuentaUsedDays, '2');
        assert.equal(afterTwo.body.aCuentaAvailableDays, '3');
        assert.equal(afterTwo.body.pendingReprogrammingObligations, 1);
        aCuentaId = aCuentaSubmitted.body.id;
      });

      await t.test('envío bloqueado sin superior inmediato vigente y borrador permitido', async () => {
        const draft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: approver2Token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: openYear,
            days: '1',
            justification: 'Borrador sin superior inmediato asignado',
          },
        });
        assert.equal(draft.status, 201);
        assert.equal(draft.body.status, 'BORRADOR');

        const blocked = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${draft.body.id}/submit`,
          { token: approver2Token },
        );
        assert.equal(blocked.status, 422);
        assert.equal(errorCode(blocked.body), 'NO_ACTIVE_SUPERVISOR');

        const stillDraft = await request<VacationRequest>(
          'GET',
          `/api/vacation-requests/${draft.body.id}`,
          { token: approver2Token },
        );
        assert.equal(stillDraft.status, 200);
        assert.equal(stillDraft.body.status, 'BORRADOR');
        assert.equal(stillDraft.body.reservation, null);

        const deleted = await request<null>(
          'DELETE',
          `/api/vacation-requests/${draft.body.id}`,
          { token: approver2Token },
        );
        assert.equal(deleted.status, 204);
      });

      await t.test('aprobación del jefe, autoprotección y consolidación sin doble descuento', async () => {
        assert.ok(programadaId, 'solicitud programada creada');
        assert.ok(aCuentaId, 'solicitud a cuenta creada');
        const approvePath = `/api/vacation-requests/${programadaId}/approve`;

        const funcApprove = await request<ErrorBody>('POST', approvePath, { token: funcToken });
        assert.equal(funcApprove.status, 403);
        const rrhhApprove = await request<ErrorBody>('POST', approvePath, { token: rrhhToken });
        assert.equal(rrhhApprove.status, 403);
        const adminApprove = await request<ErrorBody>('POST', approvePath, { token: adminToken });
        assert.equal(adminApprove.status, 403);
        assert.equal(errorCode(adminApprove.body), 'EMPLOYEE_NOT_LINKED');
        const otherApprover = await request<ErrorBody>('POST', approvePath, {
          token: approver2Token,
        });
        assert.equal(otherApprover.status, 403);
        assert.equal(errorCode(otherApprover.body), 'NOT_ACTIVE_SUPERVISOR');

        const approved = await request<VacationRequest>('POST', approvePath, {
          token: approverToken,
          body: { reason: 'Conforme' },
        });
        assert.equal(approved.status, 200);
        assert.equal(approved.body.status, 'APROBADO');
        assert.equal(approved.body.supervisorDecisionReason, 'Conforme');
        assert.ok(approved.body.supervisorDecisionAt);
        assert.ok(approved.body.supervisorDecisionBy);
        assert.equal(approved.body.reservation?.status, 'ACTIVA');

        const repeatedApprove = await request<VacationRequest>('POST', approvePath, {
          token: approverToken,
        });
        assert.equal(repeatedApprove.status, 200);
        assert.equal(repeatedApprove.body.status, 'APROBADO');
        assert.equal(repeatedApprove.body.supervisorDecisionAt, approved.body.supervisorDecisionAt);

        const afterApprove = await getSummary(rrhhToken, empId, openYear);
        assert.equal(afterApprove.body.reservedDays, '8');
        assert.equal(afterApprove.body.consumedDays, '0');
        assert.equal(afterApprove.body.availableDays, '14.5');

        const consentApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${programadaId}/consolidate`,
          { token: approverToken },
        );
        assert.equal(consentApprove.status, 403);
        const funcConsolidate = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${programadaId}/consolidate`,
          { token: funcToken },
        );
        assert.equal(funcConsolidate.status, 403);

        const consolidated = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${programadaId}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(consolidated.status, 200);
        assert.equal(consolidated.body.status, 'CONSOLIDADO');
        assert.equal(consolidated.body.reservation?.status, 'CONSUMIDA');
        assert.ok(consolidated.body.reservation?.consumedAt);
        assert.ok(consolidated.body.rrhhDecisionAt);

        const repeatedConsolidate = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${programadaId}/consolidate`,
          { token: adminToken },
        );
        assert.equal(repeatedConsolidate.status, 200);
        assert.equal(repeatedConsolidate.body.status, 'CONSOLIDADO');

        const programadaMovements = await activePool.query<{ movement_type: string; count: string }>(
          `SELECT movement_type, COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST' AND reference_id = $1
           GROUP BY movement_type
           ORDER BY movement_type`,
          [programadaId],
        );
        assert.deepEqual(
          programadaMovements.rows.map((row) => [row.movement_type, Number(row.count)]),
          [
            ['CONSOLIDACION', 1],
            ['LIBERACION_RESERVA', 1],
            ['RESERVA', 1],
          ],
        );
        const consumedRow = await activePool.query<{ amount_days: string }>(
          `SELECT amount_days::text AS amount_days
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST'
             AND reference_id = $1
             AND movement_type = 'CONSOLIDACION'`,
          [programadaId],
        );
        assert.equal(consumedRow.rows[0]?.amount_days, '-6.000000');

        const afterConsolidate = await getSummary(rrhhToken, empId, openYear);
        assert.equal(afterConsolidate.body.recognizedDays, '22.5');
        assert.equal(afterConsolidate.body.reservedDays, '2');
        assert.equal(afterConsolidate.body.consumedDays, '6');
        assert.equal(afterConsolidate.body.availableDays, '14.5');

        // Autoaprobación bloqueada para el propio aprobador.
        const selfDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: approverToken,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: openYear,
            days: '1',
            justification: 'Solicitud propia del aprobador',
          },
        });
        assert.equal(selfDraft.status, 201);
        const selfSubmit = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${selfDraft.body.id}/submit`,
          { token: approverToken },
        );
        assert.equal(selfSubmit.status, 200);
        const selfApprove = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${selfDraft.body.id}/approve`,
          { token: approverToken },
        );
        assert.equal(selfApprove.status, 403);
        assert.equal(errorCode(selfApprove.body), 'SELF_APPROVAL_NOT_ALLOWED');
      });

      await t.test('rechazo de RR. HH. y del jefe libera reserva una sola vez', async () => {
        const approveACuenta = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaId}/approve`,
          { token: approverToken },
        );
        assert.equal(approveACuenta.status, 200);
        assert.equal(approveACuenta.body.status, 'APROBADO');

        const noReason = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${aCuentaId}/reject-rrhh`,
          { token: rrhhToken, body: {} },
        );
        assert.equal(noReason.status, 400);
        const approverReject = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${aCuentaId}/reject-rrhh`,
          { token: approverToken, body: { reason: 'No permitido' } },
        );
        assert.equal(approverReject.status, 403);

        const rejectedRrhh = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaId}/reject-rrhh`,
          { token: rrhhToken, body: { reason: 'No corresponde la vacación a cuenta' } },
        );
        assert.equal(rejectedRrhh.status, 200);
        assert.equal(rejectedRrhh.body.status, 'RECHAZADO_RRHH');
        assert.equal(rejectedRrhh.body.rrhhDecisionReason, 'No corresponde la vacación a cuenta');
        assert.equal(rejectedRrhh.body.reservation?.status, 'LIBERADA');
        assert.ok(rejectedRrhh.body.reservation?.releasedAt);
        assert.equal(rejectedRrhh.body.reprogrammingObligation?.status, 'ANULADA');

        const repeatedReject = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${aCuentaId}/reject-rrhh`,
          { token: rrhhToken, body: { reason: 'No corresponde la vacación a cuenta' } },
        );
        assert.equal(repeatedReject.status, 200);
        assert.equal(repeatedReject.body.status, 'RECHAZADO_RRHH');

        const consolidateAfterReject = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${aCuentaId}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(consolidateAfterReject.status, 409);
        assert.equal(errorCode(consolidateAfterReject.body), 'INVALID_STATE_TRANSITION');

        const aCuentaMovements = await activePool.query<{ movement_type: string; count: string }>(
          `SELECT movement_type, COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST' AND reference_id = $1
           GROUP BY movement_type
           ORDER BY movement_type`,
          [aCuentaId],
        );
        assert.deepEqual(
          aCuentaMovements.rows.map((row) => [row.movement_type, Number(row.count)]),
          [
            ['LIBERACION_RESERVA', 1],
            ['RESERVA', 1],
          ],
        );

        const afterReject = await getSummary(rrhhToken, empId, openYear);
        assert.equal(afterReject.body.reservedDays, '0');
        assert.equal(afterReject.body.consumedDays, '6');
        assert.equal(afterReject.body.availableDays, '16.5');
        assert.equal(afterReject.body.aCuentaUsedDays, '0');
        assert.equal(afterReject.body.aCuentaAvailableDays, '5');
        assert.equal(afterReject.body.pendingReprogrammingObligations, 0);

        // Rechazo del jefe inmediato sobre una solicitud ELABORADO.
        const draft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: openYear,
            days: '2',
            justification: 'Permiso programado rechazado por jefe',
          },
        });
        assert.equal(draft.status, 201);
        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${draft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(submitted.status, 200);

        const rejectedBoss = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${draft.body.id}/reject`,
          { token: approverToken, body: { reason: 'Falta de personal' } },
        );
        assert.equal(rejectedBoss.status, 200);
        assert.equal(rejectedBoss.body.status, 'RECHAZADO');
        assert.equal(rejectedBoss.body.supervisorDecisionReason, 'Falta de personal');
        assert.equal(rejectedBoss.body.reservation?.status, 'LIBERADA');

        const repeatedBossReject = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${draft.body.id}/reject`,
          { token: approverToken, body: { reason: 'Falta de personal' } },
        );
        assert.equal(repeatedBossReject.status, 200);

        const bossMovements = await activePool.query<{ movement_type: string; count: string }>(
          `SELECT movement_type, COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST' AND reference_id = $1
           GROUP BY movement_type
           ORDER BY movement_type`,
          [draft.body.id],
        );
        assert.deepEqual(
          bossMovements.rows.map((row) => [row.movement_type, Number(row.count)]),
          [
            ['LIBERACION_RESERVA', 1],
            ['RESERVA', 1],
          ],
        );
        const afterBossReject = await getSummary(rrhhToken, empId, openYear);
        assert.equal(afterBossReject.body.reservedDays, '0');
        assert.equal(afterBossReject.body.consumedDays, '6');
        assert.equal(afterBossReject.body.availableDays, '16.5');
      });

      await t.test('límite anual de vacación a cuenta y obligación de reprogramación', async () => {
        const limitDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: openYear,
            days: '4',
            justification: 'Trámite de cuatro días',
          },
        });
        assert.equal(limitDraft.status, 201);
        const limitSubmit = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${limitDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(limitSubmit.status, 200);
        const limitApprove = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${limitDraft.body.id}/approve`,
          { token: approverToken },
        );
        assert.equal(limitApprove.status, 200);
        const limitConsolidate = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${limitDraft.body.id}/consolidate`,
          { token: adminToken },
        );
        assert.equal(limitConsolidate.status, 200);
        assert.equal(limitConsolidate.body.status, 'CONSOLIDADO');
        assert.equal(limitConsolidate.body.reprogrammingObligation?.status, 'PENDIENTE');

        const afterLimit = await getSummary(rrhhToken, empId, openYear);
        assert.equal(afterLimit.body.consumedDays, '10');
        assert.equal(afterLimit.body.reservedDays, '0');
        assert.equal(afterLimit.body.availableDays, '12.5');
        assert.equal(afterLimit.body.aCuentaUsedDays, '4');
        assert.equal(afterLimit.body.aCuentaAvailableDays, '1');
        assert.equal(afterLimit.body.pendingReprogrammingObligations, 1);

        const overLimitDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: openYear,
            days: '2',
            justification: 'Intento de exceder el límite anual',
          },
        });
        assert.equal(overLimitDraft.status, 201);
        const overLimitSubmit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${overLimitDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(overLimitSubmit.status, 422);
        assert.equal(errorCode(overLimitSubmit.body), 'A_CUENTA_ANNUAL_LIMIT_EXCEEDED');
        assert.match(overLimitSubmit.body.error.message, /usados 4 y solicitados 2/);

        const patchToOne = await request<VacationRequest>(
          'PATCH',
          `/api/vacation-requests/${overLimitDraft.body.id}`,
          { token: funcToken, body: { days: '1' } },
        );
        assert.equal(patchToOne.status, 200);
        const oneSubmit = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${overLimitDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(oneSubmit.status, 200);
        const oneReject = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${overLimitDraft.body.id}/reject`,
          { token: approverToken, body: { reason: 'No procede' } },
        );
        assert.equal(oneReject.status, 200);
        assert.equal(oneReject.body.status, 'RECHAZADO');
        assert.equal(oneReject.body.reprogrammingObligation?.status, 'ANULADA');

        const afterRejectOne = await getSummary(rrhhToken, empId, openYear);
        assert.equal(afterRejectOne.body.aCuentaUsedDays, '4');
        assert.equal(afterRejectOne.body.aCuentaAvailableDays, '1');
        assert.equal(afterRejectOne.body.reservedDays, '0');
        assert.equal(afterRejectOne.body.availableDays, '12.5');
        assert.equal(afterRejectOne.body.pendingReprogrammingObligations, 1);

        const obligations = await request<VacationReprogrammingObligation[]>(
          'GET',
          `/api/vacation-balances/reprogramming-obligations?employeeId=${empId}&status=PENDIENTE`,
          { token: rrhhToken },
        );
        assert.equal(obligations.status, 200);
        assert.equal(obligations.body.length, 1);
        assert.equal(obligations.body[0]?.requestId, limitDraft.body.id);
        assert.equal(obligations.body[0]?.days, '4');

        const ownObligations = await request<VacationReprogrammingObligation[]>(
          'GET',
          '/api/vacation-balances/reprogramming-obligations?status=PENDIENTE',
          { token: funcToken },
        );
        assert.equal(ownObligations.status, 200);
        assert.equal(ownObligations.body.length, 1);

        const approverObligations = await request<VacationReprogrammingObligation[]>(
          'GET',
          `/api/vacation-balances/reprogramming-obligations?employeeId=${empId}`,
          { token: approverToken },
        );
        assert.equal(approverObligations.status, 200);
        const otherEmployeeObligations = await request<ErrorBody>(
          'GET',
          `/api/vacation-balances/reprogramming-obligations?employeeId=${empId}`,
          { token: func2Token },
        );
        assert.equal(otherEmployeeObligations.status, 403);
      });

      await t.test('concurrencia: distintos tipos comparten saldo y transiciones repetidas', async () => {
        const draftProgramada = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func2Token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: openYear,
            days: '7',
            justification: 'Programada concurrente',
          },
        });
        assert.equal(draftProgramada.status, 201);
        const draftACuenta = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func2Token,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: openYear,
            days: '3',
            justification: 'A cuenta concurrente',
          },
        });
        assert.equal(draftACuenta.status, 201);

        const [programadaSubmit, aCuentaSubmit] = await Promise.all([
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${draftProgramada.body.id}/submit`,
            { token: func2Token },
          ),
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${draftACuenta.body.id}/submit`,
            { token: func2Token },
          ),
        ]);
        assert.equal(programadaSubmit.status, 200);
        assert.equal(aCuentaSubmit.status, 200);
        assert.equal(programadaSubmit.body.status, 'ELABORADO');
        assert.equal(aCuentaSubmit.body.status, 'ELABORADO');

        const afterReserve = await getSummary(rrhhToken, emp2Id, openYear);
        assert.equal(afterReserve.body.recognizedDays, '12');
        assert.equal(afterReserve.body.reservedDays, '10');
        assert.equal(afterReserve.body.consumedDays, '0');
        assert.equal(afterReserve.body.availableDays, '2');

        await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${draftProgramada.body.id}/approve`,
          { token: approverToken },
        );
        await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${draftACuenta.body.id}/approve`,
          { token: approverToken },
        );

        const consolidateResults = await Promise.all([
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${draftProgramada.body.id}/consolidate`,
            { token: rrhhToken },
          ),
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${draftProgramada.body.id}/consolidate`,
            { token: rrhhToken },
          ),
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${draftProgramada.body.id}/consolidate`,
            { token: rrhhToken },
          ),
        ]);
        for (const result of consolidateResults) {
          assert.equal(result.status, 200);
          assert.equal(result.body.status, 'CONSOLIDADO');
        }
        const programadaMovements = await activePool.query<{ movement_type: string; count: string }>(
          `SELECT movement_type, COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST' AND reference_id = $1
           GROUP BY movement_type
           ORDER BY movement_type`,
          [draftProgramada.body.id],
        );
        assert.deepEqual(
          programadaMovements.rows.map((row) => [row.movement_type, Number(row.count)]),
          [
            ['CONSOLIDACION', 1],
            ['LIBERACION_RESERVA', 1],
            ['RESERVA', 1],
          ],
        );
        const midSummary = await getSummary(rrhhToken, emp2Id, openYear);
        assert.equal(midSummary.body.reservedDays, '3');
        assert.equal(midSummary.body.consumedDays, '7');
        assert.equal(midSummary.body.availableDays, '2');

        const aCuentaConsolidations = await Promise.all([
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${draftACuenta.body.id}/consolidate`,
            { token: adminToken },
          ),
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${draftACuenta.body.id}/consolidate`,
            { token: adminToken },
          ),
        ]);
        for (const result of aCuentaConsolidations) {
          assert.equal(result.status, 200);
          assert.equal(result.body.status, 'CONSOLIDADO');
        }
        const aCuentaMovements = await activePool.query<{ movement_type: string; count: string }>(
          `SELECT movement_type, COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST' AND reference_id = $1
           GROUP BY movement_type
           ORDER BY movement_type`,
          [draftACuenta.body.id],
        );
        assert.deepEqual(
          aCuentaMovements.rows.map((row) => [row.movement_type, Number(row.count)]),
          [
            ['CONSOLIDACION', 1],
            ['LIBERACION_RESERVA', 1],
            ['RESERVA', 1],
          ],
        );

        const finalSummary = await getSummary(rrhhToken, emp2Id, openYear);
        assert.equal(finalSummary.body.recognizedDays, '12');
        assert.equal(finalSummary.body.reservedDays, '0');
        assert.equal(finalSummary.body.consumedDays, '10');
        assert.equal(finalSummary.body.availableDays, '2');
        assert.equal(finalSummary.body.aCuentaUsedDays, '3');
        assert.equal(finalSummary.body.pendingReprogrammingObligations, 1);
      });

      await t.test('concurrencia: nunca saldo negativo y saldo reservado no disponible', async () => {
        const draftProgramada = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func3Token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: openYear,
            days: '4',
            justification: 'Programada en disputa',
          },
        });
        assert.equal(draftProgramada.status, 201);
        const draftACuenta = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func3Token,
          body: {
            vacationType: 'VACACION_A_CUENTA',
            year: openYear,
            days: '4',
            justification: 'A cuenta en disputa',
          },
        });
        assert.equal(draftACuenta.status, 201);

        const attempts = await Promise.all([
          request<VacationRequest | ErrorBody>(
            'POST',
            `/api/vacation-requests/${draftProgramada.body.id}/submit`,
            { token: func3Token },
          ).then((result) => ({ type: 'VACACION_PROGRAMADA' as const, result })),
          request<VacationRequest | ErrorBody>(
            'POST',
            `/api/vacation-requests/${draftACuenta.body.id}/submit`,
            { token: func3Token },
          ).then((result) => ({ type: 'VACACION_A_CUENTA' as const, result })),
        ]);
        const statuses = attempts.map((item) => item.result.status).sort((a, b) => a - b);
        assert.deepEqual(statuses, [200, 422]);
        const success = attempts.find((item) => item.result.status === 200);
        const failure = attempts.find((item) => item.result.status === 422);
        assert.ok(success && failure, 'una solicitud debe reservar y la otra fallar');
        assert.equal(
          errorCode(failure.result.body),
          'INSUFFICIENT_VACATION_BALANCE',
        );
        const successRequest = success.result.body as VacationRequest;
        assert.equal(successRequest.status, 'ELABORADO');
        assert.equal(successRequest.reservation?.status, 'ACTIVA');

        const failedType =
          success.type === 'VACACION_PROGRAMADA' ? 'VACACION_A_CUENTA' : 'VACACION_PROGRAMADA';
        const failedDraftId =
          failedType === 'VACACION_A_CUENTA' ? draftACuenta.body.id : draftProgramada.body.id;
        const failedDetail = await request<VacationRequest>(
          'GET',
          `/api/vacation-requests/${failedDraftId}`,
          { token: func3Token },
        );
        assert.equal(failedDetail.status, 200);
        assert.equal(failedDetail.body.status, 'BORRADOR');
        assert.equal(failedDetail.body.reservation, null);

        const afterRace = await getSummary(rrhhToken, emp3Id, openYear);
        assert.equal(afterRace.body.recognizedDays, '6');
        assert.equal(afterRace.body.reservedDays, '4');
        assert.equal(afterRace.body.availableDays, '2');

        const secondDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func3Token,
          body: {
            vacationType: failedType,
            year: openYear,
            days: '3',
            justification: 'Intento con saldo ya reservado',
          },
        });
        assert.equal(secondDraft.status, 201);
        const reservedFailure = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${secondDraft.body.id}/submit`,
          { token: func3Token },
        );
        assert.equal(reservedFailure.status, 422);
        assert.equal(errorCode(reservedFailure.body), 'INSUFFICIENT_VACATION_BALANCE');
        assert.match(reservedFailure.body.error.message, /reservado 4/);
        assert.match(reservedFailure.body.error.message, /disponible 2/);

        const patched = await request<VacationRequest>(
          'PATCH',
          `/api/vacation-requests/${secondDraft.body.id}`,
          { token: func3Token, body: { days: '1' } },
        );
        assert.equal(patched.status, 200);

        const [firstSubmit, secondSubmit] = await Promise.all([
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${secondDraft.body.id}/submit`,
            { token: func3Token },
          ),
          request<VacationRequest>(
            'POST',
            `/api/vacation-requests/${secondDraft.body.id}/submit`,
            { token: func3Token },
          ),
        ]);
        assert.equal(firstSubmit.status, 200);
        assert.equal(secondSubmit.status, 200);
        assert.equal(firstSubmit.body.status, 'ELABORADO');
        assert.equal(firstSubmit.body.reservation?.id, secondSubmit.body.reservation?.id);
        const submitMovementCount = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE reference_type = 'VACATION_REQUEST'
             AND reference_id = $1
             AND movement_type = 'RESERVA'`,
          [secondDraft.body.id],
        );
        assert.equal(Number(submitMovementCount.rows[0]?.count), 1);

        const afterSecond = await getSummary(rrhhToken, emp3Id, openYear);
        assert.equal(afterSecond.body.reservedDays, '5');
        assert.equal(afterSecond.body.availableDays, '1');
      });

      await t.test('listados y visibilidad por rol', async () => {
        const draft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: openYear,
            days: '1',
            justification: 'Borrador para prueba de visibilidad',
          },
        });
        assert.equal(draft.status, 201);

        const approverDetailDraft = await request<ErrorBody>(
          'GET',
          `/api/vacation-requests/${draft.body.id}`,
          { token: approverToken },
        );
        assert.equal(approverDetailDraft.status, 403);
        const rrhhDetailDraft = await request<VacationRequest>(
          'GET',
          `/api/vacation-requests/${draft.body.id}`,
          { token: rrhhToken },
        );
        assert.equal(rrhhDetailDraft.status, 200);
        assert.equal(rrhhDetailDraft.body.status, 'BORRADOR');

        const approverList = await request<VacationRequest[]>(
          'GET',
          `/api/vacation-requests?employeeId=${empId}`,
          { token: approverToken },
        );
        assert.equal(approverList.status, 200);
        assert.ok(approverList.body.every((item) => item.status !== 'BORRADOR'));
        assert.ok(!approverList.body.some((item) => item.id === draft.body.id));

        const rrhhList = await request<VacationRequest[]>(
          'GET',
          `/api/vacation-requests?employeeId=${empId}`,
          { token: rrhhToken },
        );
        assert.equal(rrhhList.status, 200);
        assert.ok(rrhhList.body.some((item) => item.id === draft.body.id));

        const ownList = await request<VacationRequest[]>(
          'GET',
          `/api/vacation-requests?year=${openYear}`,
          { token: funcToken },
        );
        assert.equal(ownList.status, 200);
        assert.ok(ownList.body.every((item) => item.employeeId === empId));
        assert.ok(ownList.body.some((item) => item.id === draft.body.id));

        const funcOtherList = await request<ErrorBody>(
          'GET',
          `/api/vacation-requests?employeeId=${emp2Id}`,
          { token: funcToken },
        );
        assert.equal(funcOtherList.status, 403);
        const approverOtherList = await request<ErrorBody>(
          'GET',
          `/api/vacation-requests?employeeId=${empOutId}`,
          { token: approverToken },
        );
        assert.equal(approverOtherList.status, 403);
        const func2Detail = await request<ErrorBody>(
          'GET',
          `/api/vacation-requests/${draft.body.id}`,
          { token: func2Token },
        );
        assert.equal(func2Detail.status, 403);

        const deleted = await request<null>('DELETE', `/api/vacation-requests/${draft.body.id}`, {
          token: funcToken,
        });
        assert.equal(deleted.status, 204);
      });

      await t.test('cierre anual, arrastre entre gestiones y gestión cerrada', async () => {
        assert.ok(closureYear > 0);
        await seedMovement(
          empId,
          closureYear,
          'SALDO_INICIAL',
          '10',
          `${closureYear}-01-01`,
          'close-emp-init',
        );
        await seedMovement(
          emp2Id,
          closureYear,
          'SALDO_INICIAL',
          '8',
          `${closureYear}-01-01`,
          'close-emp2-init',
        );

        const programadaDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: closureYear,
            days: '2',
            justification: 'Vacaciones en gestión a cerrar',
          },
        });
        assert.equal(programadaDraft.status, 201);
        const submitted = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${programadaDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(submitted.status, 200);
        const approved = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${programadaDraft.body.id}/approve`,
          { token: approverToken },
        );
        assert.equal(approved.status, 200);
        const consolidated = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${programadaDraft.body.id}/consolidate`,
          { token: rrhhToken },
        );
        assert.equal(consolidated.status, 200);
        assert.equal(consolidated.body.status, 'CONSOLIDADO');

        const beforeClose = await getSummary(rrhhToken, empId, closureYear);
        assert.equal(beforeClose.status, 200);
        assert.equal(beforeClose.body.recognizedDays, '10');
        assert.equal(beforeClose.body.consumedDays, '2');
        assert.equal(beforeClose.body.reservedDays, '0');
        assert.equal(beforeClose.body.availableDays, '8');

        const closedDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: closureYear,
            days: '1',
            justification: 'Borrador previo al cierre',
          },
        });
        assert.equal(closedDraft.status, 201);

        const pendingDraft = await request<VacationRequest>('POST', '/api/vacation-requests', {
          token: func2Token,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: closureYear,
            days: '3',
            justification: 'Reserva activa que bloquea cierre',
          },
        });
        assert.equal(pendingDraft.status, 201);
        const pendingSubmit = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${pendingDraft.body.id}/submit`,
          { token: func2Token },
        );
        assert.equal(pendingSubmit.status, 200);

        const forbiddenClosure = await request<ErrorBody>('POST', '/api/vacation-balances/year-closures', {
          token: approverToken,
          body: { fromYear: closureYear, toYear: closureYear + 1 },
        });
        assert.equal(forbiddenClosure.status, 403);

        const blockedClosure = await request<ErrorBody>('POST', '/api/vacation-balances/year-closures', {
          token: rrhhToken,
          body: { fromYear: closureYear, toYear: closureYear + 1 },
        });
        assert.equal(blockedClosure.status, 409);
        assert.equal(errorCode(blockedClosure.body), 'ACTIVE_RESERVATIONS_EXIST');
        const noClosureYet = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM vacation_year_closures WHERE from_year = $1`,
          [closureYear],
        );
        assert.equal(Number(noClosureYet.rows[0]?.count), 0);
        const noPrematureCarry = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE employee_id = $1 AND calendar_year = $2 AND movement_type = 'ARRASTRE'`,
          [empId, closureYear + 1],
        );
        assert.equal(Number(noPrematureCarry.rows[0]?.count), 0);

        const rejectedPending = await request<VacationRequest>(
          'POST',
          `/api/vacation-requests/${pendingDraft.body.id}/reject`,
          { token: approverToken, body: { reason: 'Liberar saldo para cierre' } },
        );
        assert.equal(rejectedPending.status, 200);
        assert.equal(rejectedPending.body.status, 'RECHAZADO');

        const closure = await request<VacationYearClosure>(
          'POST',
          '/api/vacation-balances/year-closures',
          { token: rrhhToken, body: { fromYear: closureYear, toYear: closureYear + 1 } },
        );
        assert.equal(closure.status, 201);
        assert.equal(closure.body.reused, false);
        assert.equal(closure.body.fromYear, closureYear);
        assert.equal(closure.body.toYear, closureYear + 1);
        assert.equal(closure.body.employeeCount, 2);
        assert.equal(closure.body.totalCarriedDays, '16');
        const rowEmp = closure.body.rows.find((row) => row.employeeId === empId);
        const rowEmp2 = closure.body.rows.find((row) => row.employeeId === emp2Id);
        assert.equal(rowEmp?.carriedDays, '8');
        assert.equal(rowEmp?.availableDays, '8');
        assert.equal(rowEmp2?.carriedDays, '8');
        assert.ok(rowEmp?.outMovementId && rowEmp.inMovementId);

        const repeatedClosure = await request<VacationYearClosure>(
          'POST',
          '/api/vacation-balances/year-closures',
          { token: adminToken, body: { fromYear: closureYear, toYear: closureYear + 1 } },
        );
        assert.equal(repeatedClosure.status, 200);
        assert.equal(repeatedClosure.body.reused, true);
        assert.equal(repeatedClosure.body.id, closure.body.id);

        const closuresList = await request<VacationYearClosure[]>(
          'GET',
          `/api/vacation-balances/year-closures?fromYear=${closureYear}`,
          { token: rrhhToken },
        );
        assert.equal(closuresList.status, 200);
        assert.ok(closuresList.body.some((item) => item.id === closure.body.id));

        const sourceAfterClose = await getSummary(rrhhToken, empId, closureYear);
        assert.equal(sourceAfterClose.body.recognizedDays, '2');
        assert.equal(sourceAfterClose.body.consumedDays, '2');
        assert.equal(sourceAfterClose.body.reservedDays, '0');
        assert.equal(sourceAfterClose.body.availableDays, '0');
        const targetSummary = await getSummary(rrhhToken, empId, closureYear + 1);
        assert.equal(targetSummary.body.recognizedDays, '8');
        assert.equal(targetSummary.body.availableDays, '8');
        const targetMovements = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE employee_id = $1 AND calendar_year = $2 AND movement_type = 'ARRASTRE'`,
          [empId, closureYear + 1],
        );
        assert.equal(Number(targetMovements.rows[0]?.count), 1);

        const closedSubmit = await request<ErrorBody>(
          'POST',
          `/api/vacation-requests/${closedDraft.body.id}/submit`,
          { token: funcToken },
        );
        assert.equal(closedSubmit.status, 409);
        assert.equal(errorCode(closedSubmit.body), 'YEAR_CLOSED');
        const closedCreate = await request<ErrorBody>('POST', '/api/vacation-requests', {
          token: funcToken,
          body: {
            vacationType: 'VACACION_PROGRAMADA',
            year: closureYear,
            days: '1',
            justification: 'Intento en gestión cerrada',
          },
        });
        assert.equal(closedCreate.status, 409);
        assert.equal(errorCode(closedCreate.body), 'YEAR_CLOSED');
        const closedUpdate = await request<ErrorBody>(
          'PATCH',
          `/api/vacation-requests/${closedDraft.body.id}`,
          { token: funcToken, body: { days: '2' } },
        );
        assert.equal(closedUpdate.status, 409);
        assert.equal(errorCode(closedUpdate.body), 'YEAR_CLOSED');
        const closedAdjustment = await request<ErrorBody>(
          'POST',
          '/api/vacation-balances/adjustments',
          {
            token: rrhhToken,
            body: {
              employeeId: empId,
              year: closureYear,
              days: '1',
              reason: 'Ajuste en gestión cerrada',
              reference: 'Prueba cierre',
              effectiveDate: `${closureYear}-12-01`,
              idempotencyKey: `closed-${key}`,
            },
          },
        );
        assert.equal(closedAdjustment.status, 409);
        assert.equal(errorCode(closedAdjustment.body), 'YEAR_CLOSED');

        const closedImport = await request<ErrorBody>('POST', '/api/initial-balances/commit', {
          token: rrhhToken,
          body: {
            year: closureYear,
            sourceReference: 'Prueba de importación en gestión cerrada',
            authorizationReference: 'Informe de prueba Etapa 4',
            rows: [
              {
                institutionalId: empInstitutionalId,
                balanceDays: '5',
                carriedOverDays: '0',
                evidenceReference: 'Evidencia de prueba',
              },
            ],
          },
        });
        assert.equal(closedImport.status, 409);
        assert.equal(errorCode(closedImport.body), 'YEAR_CLOSED');

        const previewConflict = await request<InitialBalancePreview>(
          'POST',
          '/api/initial-balances/preview',
          {
            token: rrhhToken,
            body: {
              year: closureYear + 1,
              sourceReference: 'Prueba de conflicto con arrastre',
              rows: [
                {
                  institutionalId: empInstitutionalId,
                  balanceDays: '5',
                  carriedOverDays: '0',
                  evidenceReference: 'Evidencia de prueba',
                },
              ],
            },
          },
        );
        assert.equal(previewConflict.status, 200);
        assert.equal(previewConflict.body.valid, false);
        assert.ok(
          previewConflict.body.errors.some(
            (issue) => issue.institutionalId === empInstitutionalId && issue.code === 'YEAR_CARRYOVER_EXISTS',
          ),
          'debe detectar saldo arrastrado existente en la gestión destino',
        );
      });

      await t.test('auditoría y consistencia final del libro', async () => {
        const auditRows = await activePool.query<{ action: string }>(
          `SELECT DISTINCT action FROM audit_logs WHERE actor_user_id = ANY($1::uuid[])`,
          [createdUserIds],
        );
        const actions = new Set(auditRows.rows.map((row) => row.action));
        for (const expected of [
          'vacation_balance.adjustment.create',
          'vacation_request.create',
          'vacation_request.update',
          'vacation_request.delete',
          'vacation_request.submit',
          'vacation_request.approve',
          'vacation_request.reject',
          'vacation_request.consolidate',
          'vacation_request.reject_rrhh',
          'vacation_year.close',
        ]) {
          assert.ok(actions.has(expected), `debe existir auditoría ${expected}`);
        }
        const sensitiveAudit = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM audit_logs
           WHERE actor_user_id = ANY($1::uuid[])
             AND detail::text ~* '(password|accessToken|refreshToken)'`,
          [createdUserIds],
        );
        assert.equal(Number(sensitiveAudit.rows[0]?.count), 0);

        const negativeSummary = await activePool.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
           FROM vacation_ledger
           WHERE employee_id = ANY($1::uuid[])
             AND amount_days = 'NaN'::numeric`,
          [createdEmployeeIds],
        );
        assert.equal(Number(negativeSummary.rows[0]?.count), 0);
      });
    } finally {
      server.close();
      try {
        if (createdEmployeeIds.length > 0) {
          await activePool.query(
            'DELETE FROM vacation_reprogramming_obligations WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM vacation_reservations WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM vacation_requests WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM vacation_ledger WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM vacation_balance_adjustments WHERE employee_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
          await activePool.query(
            'DELETE FROM employee_supervisors WHERE employee_id = ANY($1::uuid[]) OR supervisor_id = ANY($1::uuid[])',
            [createdEmployeeIds],
          );
        }
        if (createdUserIds.length > 0) {
          await activePool.query(
            'DELETE FROM vacation_year_closures WHERE closed_by = ANY($1::uuid[])',
            [createdUserIds],
          );
          await activePool.query('DELETE FROM audit_logs WHERE actor_user_id = ANY($1::uuid[])', [
            createdUserIds,
          ]);
        }
        if (selectedClosureYear !== null) {
          await activePool.query(
            'DELETE FROM vacation_year_closures WHERE from_year = $1 OR to_year = $1',
            [selectedClosureYear],
          );
        }
        if (createdEmployeeIds.length > 0) {
          await activePool.query('DELETE FROM employees WHERE id = ANY($1::uuid[])', [
            createdEmployeeIds,
          ]);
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
          '[test] Error en limpieza de Etapa 4:',
          error instanceof Error ? error.message : error,
        );
      }
      await activePool.end();
    }
  },
);
