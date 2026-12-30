import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { config } from '../src/config/env.js';
import { createPool } from '../src/database/pool.js';

const PASSWORD = 'Clave-Prueba-2026!';
const TEMP_PASSWORD = 'Temporal-2026!';
const JWT_SECRET = 'secreto-integracion-con-mas-de-32-caracteres-abcdef';

interface RequestOptions {
  token?: string;
  cookie?: string;
  body?: unknown;
}

interface ApiResult<T> {
  status: number;
  body: T;
  cookie: string | undefined;
  setCookie: string[];
}

interface ErrorBody {
  error: { code: string; message: string };
}

interface AuthResult {
  accessToken: string;
  tokenType: string;
  expiresIn: number;
  user: {
    id: string;
    username: string;
    email: string;
    roles: string[];
    permissions: string[];
    employeeId: string | null;
  };
}

interface UserResult {
  id: string;
  username: string;
  email: string;
  active: boolean;
  roles: string[];
}

interface EmployeeResult {
  id: string;
  userId: string | null;
  institutionalId: string;
  ci: string | null;
  position: string;
  hireDate: string;
  phone: string | null;
  employmentStatus: string;
  laborRelationType: 'ITEM' | 'EVENTUAL' | 'CONTRATO' | null;
  itemNumber: number | null;
  eventualMonths: number | null;
  contractRelationType: 'ESTATUTARIA' | 'ADMINISTRATIVA_CIVIL' | null;
  currentSupervisor: { id: string; supervisorId: string } | null;
}

interface AssignmentResult {
  id: string;
  employeeId: string;
  supervisorId: string;
  validFrom: string;
  validTo: string | null;
}

interface DepartmentResult {
  id: string;
  code: string;
  name: string;
}

interface AuditEntry {
  action: string;
  outcome: string;
  detail: Record<string, unknown> | null;
}

interface HistoryEntry {
  id: string;
  position: string;
  laborRelationType: 'ITEM' | 'EVENTUAL' | 'CONTRATO' | null;
  itemNumber: number | null;
  eventualMonths: number | null;
  contractRelationType: 'ESTATUTARIA' | 'ADMINISTRATIVA_CIVIL' | null;
}

function must<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
}

function extractRefreshCookie(headers: Headers): { cookie: string | undefined; setCookie: string[] } {
  const extended = headers as Headers & { getSetCookie?: () => string[] };
  const setCookie =
    extended.getSetCookie?.() ??
    (headers.get('set-cookie') ? [headers.get('set-cookie') as string] : []);
  let cookie: string | undefined;
  for (const entry of setCookie) {
    if (entry.startsWith('rrhh_refresh=')) {
      cookie = entry.split(';')[0];
    }
  }
  return { cookie, setCookie };
}

const databaseUrl = config.databaseUrl;
let pool: Pool | null = null;
let skipReason: string | false = 'DATABASE_URL no configurada en .env';

if (databaseUrl) {
  pool = createPool(databaseUrl);
  const check = await pool.query<{ users: string | null; roles: string | null }>(
    "SELECT to_regclass('public.users') AS users, to_regclass('public.roles') AS roles",
  );
  const row = check.rows[0];
  if (!row?.users || !row.roles) {
    skipReason = 'Migración 0002 no aplicada; ejecute npm run migrate -w api';
    await pool.end();
    pool = null;
  } else {
    skipReason = false;
  }
}

test('Etapa 2: autenticación, permisos, funcionarios y jerarquía (integración)', { skip: skipReason }, async (t) => {
  const activePool = must(pool, 'Pool de integración no inicializado');
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  const key = suffix.toLowerCase();
  const createdUserIds: string[] = [];
  const createdEmployeeIds: string[] = [];
  const createdDepartmentIds: string[] = [];

  let baseUrl = '';
  const request = async <T = unknown>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<ApiResult<T>> => {
    const headers: Record<string, string> = {};
    if (options.token) {
      headers['Authorization'] = `Bearer ${options.token}`;
    }
    if (options.cookie) {
      headers['Cookie'] = options.cookie;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    const { cookie, setCookie } = extractRefreshCookie(response.headers);
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : null) as T,
      cookie,
      setCookie,
    };
  };

  // El login puede devolver 200 (AuthResult) o un error uniforme; se verifica por estado.
  const login = (username: string, password: string) =>
    request<AuthResult & ErrorBody>('POST', '/api/auth/login', {
      body: { username, password },
    });

  const adminEmail = `admin.${key}@pruebas.agemed.test`;
  const adminUsername = `admin.${key}`;
  const adminHash = await hashPassword(PASSWORD);
  const adminInsert = await activePool.query<{ id: string }>(
    `INSERT INTO users (email, username, first_name, last_name, password_hash)
     VALUES ($1, $2, 'Admin', 'Pruebas', $3) RETURNING id`,
    [adminEmail, adminUsername, adminHash],
  );
  const adminId = must(adminInsert.rows[0], 'No se creó el admin de pruebas').id;
  createdUserIds.push(adminId);
  const roleAssign = await activePool.query(
    `INSERT INTO user_roles (user_id, role_id, assigned_by)
     SELECT $1, r.id, $1 FROM roles r WHERE r.code = 'ADMIN'`,
    [adminId],
  );
  assert.equal(roleAssign.rowCount, 1, 'debe existir el rol ADMIN tras la migración');

  const app = createApp({
    checkDatabase: async () => 'up',
    pool: activePool,
    jwtSecret: JWT_SECRET,
    accessTokenTtlSeconds: 900,
    refreshTokenTtlSeconds: 3600,
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    let adminToken = '';
    let rrhhToken = '';
    let approverToken = '';
    let funcToken = '';
    let departmentId = '';
    let empApproverId = '';
    let empFuncId = '';
    let empOtherId = '';
    const rrhhEmail = `rrhh.${key}@pruebas.agemed.test`;
    const approverEmail = `apro.${key}@pruebas.agemed.test`;
    const funcEmail = `func.${key}@pruebas.agemed.test`;
    const otherEmail = `otro.${key}@pruebas.agemed.test`;
    let rrhhUserId = '';
    let approverUserId = '';
    let funcUserId = '';
    let otherUserId = '';
    let rrhhUsername = '';
    let approverUsername = '';
    let funcUsername = '';
    let otherUsername = '';

    await t.test('login administrativo y rechazo de credenciales/tokens inválidos', async () => {
      const health = await request<{ status: string }>('GET', '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.body.status, 'ok');

      const adminLogin = await login(adminUsername.toUpperCase(), PASSWORD);
      assert.equal(adminLogin.status, 200);
      adminToken = adminLogin.body.accessToken;
      assert.equal(adminLogin.body.tokenType, 'Bearer');
      assert.equal(adminLogin.body.expiresIn, 900);
      assert.equal(adminLogin.body.user.id, adminId);
      assert.equal(adminLogin.body.user.username, adminUsername);
      assert.ok(adminLogin.body.user.roles.includes('ADMIN'));
      assert.ok(adminLogin.body.user.permissions.includes('users.manage'));
      assert.ok(adminLogin.cookie?.startsWith('rrhh_refresh='));
      const raw = JSON.stringify(adminLogin.body);
      assert.ok(!raw.includes('password'));
      assert.ok(!raw.includes('scrypt'));

      const meNoToken = await request<ErrorBody>('GET', '/api/auth/me');
      assert.equal(meNoToken.status, 401);
      assert.equal(meNoToken.body.error.code, 'TOKEN_REQUIRED');

      const meBadToken = await request<ErrorBody>('GET', '/api/auth/me', {
        token: 'invalido.token.firma',
      });
      assert.equal(meBadToken.status, 401);
      assert.equal(meBadToken.body.error.code, 'TOKEN_INVALID');

      const me = await request<{ id: string; username: string; roles: string[] }>(
        'GET',
        '/api/auth/me',
        { token: adminToken },
      );
      assert.equal(me.status, 200);
      assert.equal(me.body.id, adminId);
      assert.equal(me.body.username, adminUsername);

      const wrongPass = await login(adminUsername, 'Clave-Equivocada-2026');
      assert.equal(wrongPass.status, 401);
      assert.equal(wrongPass.body.error.code, 'INVALID_CREDENTIALS');

      const emailLogin = await login(adminEmail, PASSWORD);
      assert.equal(emailLogin.status, 400);
      const badUsername = await login('usuario con espacio', PASSWORD);
      assert.equal(badUsername.status, 400);

      const missingUsername = `nadie_${key}`;
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const failed = await login(missingUsername, PASSWORD);
        assert.equal(failed.status, 401);
        assert.equal(failed.body.error.code, 'INVALID_CREDENTIALS');
      }
      const blocked = await login(missingUsername, PASSWORD);
      assert.equal(blocked.status, 429);
      assert.equal(blocked.body.error.code, 'TOO_MANY_ATTEMPTS');
    });

    await t.test('ADMIN gestiona usuarios; validaciones y conflictos', async () => {
      const createRrhh = await request<UserResult>('POST', '/api/users', {
        token: adminToken,
        body: {
          email: rrhhEmail.toUpperCase(),
          firstName: 'Rocío',
          lastName: 'Pruebas',
          password: PASSWORD,
          roles: ['RRHH'],
        },
      });
      assert.equal(createRrhh.status, 201);
      rrhhUserId = createRrhh.body.id;
      rrhhUsername = createRrhh.body.username;
      createdUserIds.push(rrhhUserId);
      assert.equal(createRrhh.body.email, rrhhEmail);
      assert.equal(rrhhUsername, 'rpruebas');
      assert.deepEqual(createRrhh.body.roles, ['RRHH']);
      assert.ok(!JSON.stringify(createRrhh.body).includes('passwordHash'));

      const duplicate = await request<ErrorBody>('POST', '/api/users', {
        token: adminToken,
        body: {
          email: rrhhEmail,
          firstName: 'Otra',
          lastName: 'Persona',
          password: PASSWORD,
          roles: ['RRHH'],
        },
      });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.body.error.code, 'EMAIL_EXISTS');

      const invalidRole = await request<ErrorBody>('POST', '/api/users', {
        token: adminToken,
        body: {
          email: `rol.${key}@pruebas.agemed.test`,
          firstName: 'Rol',
          lastName: 'Invalido',
          password: PASSWORD,
          roles: ['SUPERADMIN'],
        },
      });
      assert.equal(invalidRole.status, 400);

      const weakPassword = await request<ErrorBody>('POST', '/api/users', {
        token: adminToken,
        body: {
          email: `debil.${key}@pruebas.agemed.test`,
          firstName: 'Clave',
          lastName: 'Debil',
          password: 'corta',
          roles: ['FUNCIONARIO'],
        },
      });
      assert.equal(weakPassword.status, 400);

      for (const [email, role] of [
        [approverEmail, 'APROBADOR'],
        [funcEmail, 'FUNCIONARIO'],
        [otherEmail, 'FUNCIONARIO'],
      ] as const) {
        const created = await request<UserResult>('POST', '/api/users', {
          token: adminToken,
          body: {
            email,
            firstName: role === 'APROBADOR' ? 'Jefe' : 'Funcionario',
            lastName: key,
            password: PASSWORD,
            roles: [role],
          },
        });
        assert.equal(created.status, 201);
        createdUserIds.push(created.body.id);
        if (email === approverEmail) {
          approverUserId = created.body.id;
          approverUsername = created.body.username;
        }
        if (email === funcEmail) {
          funcUserId = created.body.id;
          funcUsername = created.body.username;
        }
        if (email === otherEmail) {
          otherUserId = created.body.id;
          otherUsername = created.body.username;
        }
      }
      assert.equal(funcUsername, `f${key}`);
      assert.equal(otherUsername, `f${key}2`);

      const list = await request<UserResult[]>('GET', '/api/users', { token: adminToken });
      assert.equal(list.status, 200);
      assert.ok(list.body.some((user) => user.id === funcUserId));
      const roles = await request<{ code: string }[]>('GET', '/api/users/roles', {
        token: adminToken,
      });
      assert.equal(roles.status, 200);
      assert.deepEqual(
        roles.body.map((role) => role.code).sort(),
        ['ADMIN', 'APROBADOR', 'FUNCIONARIO', 'RRHH'],
      );

      const renamedUsername = `rrhh_${key}`;
      const rename = await request<UserResult>('PATCH', `/api/users/${rrhhUserId}`, {
        token: adminToken,
        body: { username: renamedUsername.toUpperCase() },
      });
      assert.equal(rename.status, 200);
      assert.equal(rename.body.username, renamedUsername);
      rrhhUsername = rename.body.username;

      const duplicateUsername = await request<ErrorBody>(
        'PATCH',
        `/api/users/${funcUserId}`,
        { token: adminToken, body: { username: rrhhUsername } },
      );
      assert.equal(duplicateUsername.status, 409);
      assert.equal(duplicateUsername.body.error.code, 'USERNAME_EXISTS');

      const invalidUsername = await request<ErrorBody>(
        'PATCH',
        `/api/users/${funcUserId}`,
        { token: adminToken, body: { username: 'no valido' } },
      );
      assert.equal(invalidUsername.status, 400);
      assert.equal(invalidUsername.body.error.code, 'VALIDATION_ERROR');

      const selfDeactivate = await request<ErrorBody>('PATCH', `/api/users/${adminId}`, {
        token: adminToken,
        body: { active: false },
      });
      assert.equal(selfDeactivate.status, 400);
      assert.equal(selfDeactivate.body.error.code, 'SELF_DEACTIVATION');

      const selfRole = await request<ErrorBody>('PATCH', `/api/users/${adminId}`, {
        token: adminToken,
        body: { roles: ['RRHH'] },
      });
      assert.equal(selfRole.status, 400);
      assert.equal(selfRole.body.error.code, 'SELF_ROLE_CHANGE');

      const rrhhLogin = await login(rrhhUsername, PASSWORD);
      assert.equal(rrhhLogin.status, 200);
      rrhhToken = rrhhLogin.body.accessToken;
      const approverLogin = await login(approverUsername, PASSWORD);
      assert.equal(approverLogin.status, 200);
      approverToken = approverLogin.body.accessToken;
      const funcLogin = await login(funcUsername, PASSWORD);
      assert.equal(funcLogin.status, 200);
      funcToken = funcLogin.body.accessToken;
    });

    await t.test('autorización por rol: negativas y alcance de RRHH/APROBADOR/FUNCIONARIO', async () => {
      const funcPaths: [string, string, unknown?][] = [
        ['GET', '/api/users'],
        ['GET', '/api/users/roles'],
        ['GET', '/api/audit-logs'],
        ['GET', '/api/employees'],
        ['POST', '/api/departments', { code: `XX_${suffix}`, name: 'No permitido' }],
        ['GET', '/api/departments'],
        ['POST', '/api/employees', {}],
      ];
      for (const [method, path, body] of funcPaths) {
        const result = await request<ErrorBody>(method, path, {
          token: funcToken,
          ...(body !== undefined ? { body } : {}),
        });
        assert.equal(result.status, 403, `${method} ${path} debe responder 403`);
        assert.equal(result.body.error.code, 'FORBIDDEN');
      }

      for (const [method, path] of [
        ['GET', '/api/users'],
        ['GET', '/api/audit-logs'],
      ] as [string, string][]) {
        const result = await request<ErrorBody>(method, path, { token: rrhhToken });
        assert.equal(result.status, 403, `RRHH ${method} ${path} debe responder 403`);
      }

      const funcPatchDept = await request<ErrorBody>(
        'PATCH',
        '/api/departments/00000000-0000-4000-8000-000000000000',
        { token: funcToken, body: { name: 'X' } },
      );
      assert.equal(funcPatchDept.status, 403);

      const departmentsRead = await request<DepartmentResult[]>('GET', '/api/departments', {
        token: rrhhToken,
      });
      assert.equal(departmentsRead.status, 200);
      assert.ok(Array.isArray(departmentsRead.body));
      const approverDepartments = await request<DepartmentResult[]>(
        'GET',
        '/api/departments',
        { token: approverToken },
      );
      assert.equal(approverDepartments.status, 200);

      const deptCode = `TEC_${suffix}`;
      const createdDept = await request<DepartmentResult>('POST', '/api/departments', {
        token: rrhhToken,
        body: { code: deptCode, name: 'Unidad de Pruebas' },
      });
      assert.equal(createdDept.status, 201);
      departmentId = createdDept.body.id;
      createdDepartmentIds.push(departmentId);
      assert.equal(createdDept.body.code, deptCode);

      const duplicateDept = await request<ErrorBody>('POST', '/api/departments', {
        token: rrhhToken,
        body: { code: deptCode, name: 'Duplicada' },
      });
      assert.equal(duplicateDept.status, 409);
      assert.equal(duplicateDept.body.error.code, 'DEPARTMENT_CODE_EXISTS');

      const updatedDept = await request<DepartmentResult>(
        'PATCH',
        `/api/departments/${departmentId}`,
        { token: rrhhToken, body: { name: 'Unidad de Pruebas Actualizada' } },
      );
      assert.equal(updatedDept.status, 200);
      assert.equal(updatedDept.body.name, 'Unidad de Pruebas Actualizada');

      const unknownDept = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          institutionalId: `NOD-${suffix}`,
          ci: '1234567',
          firstName: 'Sin',
          lastName: 'Unidad',
          laborRelationType: 'ITEM',
          itemNumber: 1,
          departmentId: randomUUID(),
          position: 'Prueba',
          hireDate: '2024-01-10',
          recognizedSeniorityDate: '2024-01-10',
        },
      });
      assert.equal(unknownDept.status, 400);
      assert.equal(unknownDept.body.error.code, 'DEPARTMENT_NOT_FOUND');

      const invalidDate = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          institutionalId: `FEC-${suffix}`,
          ci: '1234567',
          firstName: 'Fecha',
          lastName: 'Invalida',
          laborRelationType: 'ITEM',
          itemNumber: 1,
          departmentId,
          position: 'Prueba',
          hireDate: '2024-02-30',
          recognizedSeniorityDate: '2024-02-30',
        },
      });
      assert.equal(invalidDate.status, 400);

      for (const invalidName of [
        { field: 'firstName', value: 'Ana 1' },
        { field: 'lastName', value: 'Pérez 2' },
      ]) {
        const invalidNameResult = await request<ErrorBody>('POST', '/api/employees', {
          token: rrhhToken,
          body: {
            institutionalId: `NOM-${suffix}`,
            ci: '1234567',
            firstName: 'Nombre',
            lastName: 'Apellido',
            laborRelationType: 'ITEM',
            itemNumber: 1,
            departmentId,
            position: 'Prueba',
            recognizedSeniorityDate: '2024-01-10',
            [invalidName.field]: invalidName.value,
          },
        });
        assert.equal(invalidNameResult.status, 400);
        assert.equal(invalidNameResult.body.error.code, 'VALIDATION_ERROR');
        assert.match(invalidNameResult.body.error.message, /letras/i);
      }

      for (const invalidPhone of ['7000A001', '123456789']) {
        const invalidPhoneResult = await request<ErrorBody>('POST', '/api/employees', {
          token: rrhhToken,
          body: {
            institutionalId: `TEL-${suffix}`,
            ci: '1234567',
            firstName: 'Teléfono',
            lastName: 'Invalido',
            phone: invalidPhone,
            laborRelationType: 'ITEM',
            itemNumber: 1,
            departmentId,
            position: 'Prueba',
            recognizedSeniorityDate: '2024-01-10',
          },
        });
        assert.equal(invalidPhoneResult.status, 400);
        assert.equal(invalidPhoneResult.body.error.code, 'VALIDATION_ERROR');
        assert.match(invalidPhoneResult.body.error.message, /8 d[ií]gitos/i);
      }

      const invalidEmail = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          institutionalId: `COR-${suffix}`,
          ci: '1234567',
          firstName: 'Correo',
          lastName: 'Invalido',
          email: 'correo-sin-arroba',
          laborRelationType: 'ITEM',
          itemNumber: 1,
          departmentId,
          position: 'Prueba',
          recognizedSeniorityDate: '2024-01-10',
        },
      });
      assert.equal(invalidEmail.status, 400);
      assert.equal(invalidEmail.body.error.code, 'VALIDATION_ERROR');
      assert.match(invalidEmail.body.error.message, /correo/i);

      const missingCi = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          institutionalId: `CIM-${suffix}`,
          firstName: 'Sin',
          lastName: 'Ci',
          laborRelationType: 'ITEM',
          itemNumber: 1,
          departmentId,
          position: 'Prueba',
          recognizedSeniorityDate: '2024-01-10',
        },
      });
      assert.equal(missingCi.status, 400);
      assert.equal(missingCi.body.error.code, 'VALIDATION_ERROR');
      assert.match(missingCi.body.error.message, /ci/i);

      for (const invalidCi of ['12345', '12345678901', 'AB123456', '1234AB56', '1234567L1']) {
        const invalidCiResult = await request<ErrorBody>('POST', '/api/employees', {
          token: rrhhToken,
          body: {
            institutionalId: `CIV-${suffix}`,
            ci: invalidCi,
            firstName: 'Ci',
            lastName: 'Invalido',
            laborRelationType: 'ITEM',
            itemNumber: 1,
            departmentId,
            position: 'Prueba',
            recognizedSeniorityDate: '2024-01-10',
          },
        });
        assert.equal(invalidCiResult.status, 400, invalidCi);
        assert.equal(invalidCiResult.body.error.code, 'VALIDATION_ERROR', invalidCi);
        assert.match(invalidCiResult.body.error.message, /ci/i, invalidCi);
      }

      const localNow = new Date();
      const todayIso = `${localNow.getFullYear()}-${String(localNow.getMonth() + 1).padStart(2, '0')}-${String(localNow.getDate()).padStart(2, '0')}`;
      for (const invalidSeniorityDate of [todayIso, '2099-01-10']) {
        const futureDate = await request<ErrorBody>('POST', '/api/employees', {
          token: rrhhToken,
          body: {
            institutionalId: `ANT-${suffix}`,
            ci: '1234567',
            firstName: 'Fecha',
            lastName: 'Futura',
            laborRelationType: 'ITEM',
            itemNumber: 1,
            departmentId,
            position: 'Prueba',
            recognizedSeniorityDate: invalidSeniorityDate,
          },
        });
        assert.equal(futureDate.status, 400);
        assert.equal(futureDate.body.error.code, 'INVALID_SENIORITY_DATE');
      }

      const validEmployee = await request<EmployeeResult>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          institutionalId: `VAL-${suffix}`,
          ci: '7654321lp',
          firstName: 'María José',
          lastName: 'Pérez Gutiérrez',
          email: `valido.${key}@pruebas.agemed.test`,
          phone: '70001234',
          laborRelationType: 'ITEM',
          itemNumber: 12,
          departmentId,
          position: 'Prueba',
          recognizedSeniorityDate: '2024-01-10',
        },
      });
      assert.equal(validEmployee.status, 201);
      createdEmployeeIds.push(validEmployee.body.id);
      assert.equal(validEmployee.body.hireDate, '2024-01-10');
      assert.equal(validEmployee.body.phone, '70001234');
      assert.equal(validEmployee.body.ci, '7654321LP');
    });

    await t.test('funcionarios, historial y jerarquía con vigencia', async () => {
      const baseEmployee = {
        ci: '1122334',
        departmentId,
        hireDate: '2020-01-15',
        recognizedSeniorityDate: '2020-01-15',
        laborRelationType: 'ITEM',
        itemNumber: 15,
      };
      const createApprover = await request<EmployeeResult>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseEmployee,
          institutionalId: `APR-${suffix}`,
          firstName: 'Jefe',
          lastName: 'Aprobador Prueba',
          email: `jefe.${key}@pruebas.agemed.test`,
          position: 'Jefe de Pruebas',
          userId: approverUserId,
        },
      });
      assert.equal(createApprover.status, 201);
      empApproverId = createApprover.body.id;
      createdEmployeeIds.push(empApproverId);
      assert.equal(createApprover.body.userId, approverUserId);

      const createFunc = await request<EmployeeResult>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseEmployee,
          institutionalId: `FUN-${suffix}`,
          firstName: 'Funcionario',
          lastName: 'Pruebas',
          position: 'Analista',
          userId: funcUserId,
        },
      });
      assert.equal(createFunc.status, 201);
      empFuncId = createFunc.body.id;
      createdEmployeeIds.push(empFuncId);

      const createOther = await request<EmployeeResult>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseEmployee,
          institutionalId: `OTR-${suffix}`,
          firstName: 'Ajeno',
          lastName: 'Pruebas',
          position: 'Analista',
        },
      });
      assert.equal(createOther.status, 201);
      empOtherId = createOther.body.id;
      createdEmployeeIds.push(empOtherId);

      const duplicateEmployee = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseEmployee,
          institutionalId: `FUN-${suffix}`,
          firstName: 'Duplicado',
          lastName: 'Pruebas',
          position: 'Analista',
        },
      });
      assert.equal(duplicateEmployee.status, 409);
      assert.equal(duplicateEmployee.body.error.code, 'EMPLOYEE_EXISTS');

      const selfAssign = await request<ErrorBody>(
        'POST',
        `/api/employees/${empApproverId}/supervisors`,
        { token: rrhhToken, body: { supervisorId: empApproverId, validFrom: '2025-01-02' } },
      );
      assert.equal(selfAssign.status, 400);
      assert.equal(selfAssign.body.error.code, 'SELF_SUPERVISION');

      const assigned = await request<AssignmentResult>(
        'POST',
        `/api/employees/${empFuncId}/supervisors`,
        {
          token: rrhhToken,
          body: { supervisorId: empApproverId, validFrom: '2025-01-02', notes: 'Jefatura vigente' },
        },
      );
      assert.equal(assigned.status, 201);
      assert.equal(assigned.body.validTo, null);

      const overlap = await request<ErrorBody>(
        'POST',
        `/api/employees/${empFuncId}/supervisors`,
        { token: rrhhToken, body: { supervisorId: empApproverId, validFrom: '2025-06-01' } },
      );
      assert.equal(overlap.status, 409);
      assert.equal(overlap.body.error.code, 'SUPERVISOR_OVERLAP');

      const supervisors = await request<AssignmentResult[]>(
        'GET',
        `/api/employees/${empFuncId}/supervisors`,
        { token: rrhhToken },
      );
      assert.equal(supervisors.status, 200);
      assert.equal(supervisors.body.length, 1);

      const otherSupervisors = await request<ErrorBody>(
        'GET',
        `/api/employees/${empApproverId}/supervisors`,
        { token: funcToken },
      );
      assert.equal(otherSupervisors.status, 403);

      const meEmployee = await request<EmployeeResult>('GET', '/api/employees/me', {
        token: funcToken,
      });
      assert.equal(meEmployee.status, 200);
      assert.equal(meEmployee.body.id, empFuncId);
      assert.equal(meEmployee.body.currentSupervisor?.supervisorId, empApproverId);

      const ownRecord = await request<EmployeeResult>('GET', `/api/employees/${empFuncId}`, {
        token: funcToken,
      });
      assert.equal(ownRecord.status, 200);
      const otherRecordForFunc = await request<ErrorBody>(
        'GET',
        `/api/employees/${empOtherId}`,
        { token: funcToken },
      );
      assert.equal(otherRecordForFunc.status, 403);

      const subordinates = await request<EmployeeResult[]>(
        'GET',
        '/api/employees/mine/subordinates',
        { token: approverToken },
      );
      assert.equal(subordinates.status, 200);
      assert.deepEqual(
        subordinates.body.map((employee) => employee.id),
        [empFuncId],
      );

      const subordinateRead = await request<EmployeeResult>(
        'GET',
        `/api/employees/${empFuncId}`,
        { token: approverToken },
      );
      assert.equal(subordinateRead.status, 200);
      const unrelatedRead = await request<ErrorBody>(
        'GET',
        `/api/employees/${empOtherId}`,
        { token: approverToken },
      );
      assert.equal(unrelatedRead.status, 403);
      const listForApprover = await request<ErrorBody>('GET', '/api/employees', {
        token: approverToken,
      });
      assert.equal(listForApprover.status, 403);
      const updateForApprover = await request<ErrorBody>(
        'PATCH',
        `/api/employees/${empFuncId}`,
        { token: approverToken, body: { position: 'No permitido' } },
      );
      assert.equal(updateForApprover.status, 403);

      const historyBefore = await request<HistoryEntry[]>(
        'GET',
        `/api/employees/${empFuncId}/history`,
        { token: rrhhToken },
      );
      assert.equal(historyBefore.status, 200);
      assert.equal(historyBefore.body.length, 1);

      const updatedEmployee = await request<EmployeeResult>(
        'PATCH',
        `/api/employees/${empFuncId}`,
        { token: rrhhToken, body: { position: 'Analista Senior' } },
      );
      assert.equal(updatedEmployee.status, 200);
      assert.equal(updatedEmployee.body.position, 'Analista Senior');

      const invalidCiUpdate = await request<ErrorBody>(
        'PATCH',
        `/api/employees/${empFuncId}`,
        { token: rrhhToken, body: { ci: 'LP123456' } },
      );
      assert.equal(invalidCiUpdate.status, 400);
      assert.equal(invalidCiUpdate.body.error.code, 'VALIDATION_ERROR');
      assert.match(invalidCiUpdate.body.error.message, /ci/i);

      const updatedCi = await request<EmployeeResult>(
        'PATCH',
        `/api/employees/${empFuncId}`,
        { token: rrhhToken, body: { ci: '9988776ab' } },
      );
      assert.equal(updatedCi.status, 200);
      assert.equal(updatedCi.body.ci, '9988776AB');

      const historyAfter = await request<HistoryEntry[]>(
        'GET',
        `/api/employees/${empFuncId}/history`,
        { token: rrhhToken },
      );
      assert.equal(historyAfter.status, 200);
      assert.equal(historyAfter.body.length, 2);
      assert.ok(historyAfter.body.some((entry) => entry.position === 'Analista Senior'));

      const listAll = await request<EmployeeResult[]>('GET', '/api/employees', {
        token: rrhhToken,
      });
      assert.equal(listAll.status, 200);
      assert.ok(listAll.body.length >= 3);
    });

    await t.test('relación laboral: validaciones, persistencia e historial', async () => {
      const baseBody = {
        ci: '3344556',
        firstName: 'Relación',
        lastName: 'Laboral Prueba',
        departmentId,
        position: 'Analista',
        recognizedSeniorityDate: '2024-01-10',
      };

      const missingRelation = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: { ...baseBody, institutionalId: `REL0-${suffix}` },
      });
      assert.equal(missingRelation.status, 400);
      assert.equal(missingRelation.body.error.code, 'INVALID_LABOR_RELATION');

      const invalidItem = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELI-${suffix}`,
          laborRelationType: 'ITEM',
          itemNumber: 0,
        },
      });
      assert.equal(invalidItem.status, 400);
      assert.equal(invalidItem.body.error.code, 'INVALID_ITEM_NUMBER');

      const invalidItemDecimal = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELD-${suffix}`,
          laborRelationType: 'ITEM',
          itemNumber: 1.5,
        },
      });
      assert.equal(invalidItemDecimal.status, 400);
      assert.equal(invalidItemDecimal.body.error.code, 'INVALID_ITEM_NUMBER');

      const invalidEvents = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELE-${suffix}`,
          laborRelationType: 'EVENTUAL',
          eventualMonths: 12,
        },
      });
      assert.equal(invalidEvents.status, 400);
      assert.equal(invalidEvents.body.error.code, 'INVALID_EVENTUAL_MONTHS');

      const mixedFields = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELM-${suffix}`,
          laborRelationType: 'ITEM',
          itemNumber: 5,
          eventualMonths: 3,
        },
      });
      assert.equal(mixedFields.status, 400);
      assert.equal(mixedFields.body.error.code, 'INVALID_LABOR_RELATION_FIELDS');

      const missingContract = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELC0-${suffix}`,
          laborRelationType: 'CONTRATO',
        },
      });
      assert.equal(missingContract.status, 400);
      assert.equal(missingContract.body.error.code, 'INVALID_LABOR_RELATION');

      const itemCreated = await request<EmployeeResult>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELI-${suffix}`,
          laborRelationType: 'ITEM',
          itemNumber: 25,
        },
      });
      assert.equal(itemCreated.status, 201, JSON.stringify(itemCreated.body));
      createdEmployeeIds.push(itemCreated.body.id);
      assert.equal(itemCreated.body.laborRelationType, 'ITEM');
      assert.equal(itemCreated.body.itemNumber, 25);
      assert.equal(itemCreated.body.eventualMonths, null);
      assert.equal(itemCreated.body.contractRelationType, null);

      const eventualCreated = await request<EmployeeResult>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELE-${suffix}`,
          laborRelationType: 'EVENTUAL',
          eventualMonths: 6,
        },
      });
      assert.equal(eventualCreated.status, 201, JSON.stringify(eventualCreated.body));
      createdEmployeeIds.push(eventualCreated.body.id);
      assert.equal(eventualCreated.body.laborRelationType, 'EVENTUAL');
      assert.equal(eventualCreated.body.eventualMonths, 6);
      assert.equal(eventualCreated.body.itemNumber, null);

      const contractCreated = await request<EmployeeResult>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseBody,
          institutionalId: `RELC-${suffix}`,
          laborRelationType: 'CONTRATO',
          contractRelationType: 'ADMINISTRATIVA_CIVIL',
        },
      });
      assert.equal(contractCreated.status, 201, JSON.stringify(contractCreated.body));
      createdEmployeeIds.push(contractCreated.body.id);
      assert.equal(contractCreated.body.laborRelationType, 'CONTRATO');
      assert.equal(contractCreated.body.contractRelationType, 'ADMINISTRATIVA_CIVIL');

      const changed = await request<EmployeeResult>(
        'PATCH',
        `/api/employees/${itemCreated.body.id}`,
        {
          token: rrhhToken,
          body: {
            laborRelationType: 'EVENTUAL',
            itemNumber: null,
            eventualMonths: 3,
          },
        },
      );
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      assert.equal(changed.body.laborRelationType, 'EVENTUAL');
      assert.equal(changed.body.eventualMonths, 3);
      assert.equal(changed.body.itemNumber, null);

      const invalidUpdate = await request<ErrorBody>(
        'PATCH',
        `/api/employees/${itemCreated.body.id}`,
        {
          token: rrhhToken,
          body: { laborRelationType: 'EVENTUAL', eventualMonths: 12 },
        },
      );
      assert.equal(invalidUpdate.status, 400);
      assert.equal(invalidUpdate.body.error.code, 'INVALID_EVENTUAL_MONTHS');

      const history = await request<HistoryEntry[]>(
        'GET',
        `/api/employees/${itemCreated.body.id}/history`,
        { token: rrhhToken },
      );
      assert.equal(history.status, 200);
      assert.equal(history.body.length, 2);
      assert.ok(
        history.body.some(
          (entry) => entry.laborRelationType === 'EVENTUAL' && entry.eventualMonths === 3,
        ),
      );
    });

    await t.test('alta de funcionario crea usuario con rol y contraseña temporal', async () => {
      const accessCases: { role: 'RRHH' | 'APROBADOR' | 'FUNCIONARIO'; withEmail: boolean }[] = [
        { role: 'RRHH', withEmail: false },
        { role: 'APROBADOR', withEmail: false },
        { role: 'FUNCIONARIO', withEmail: true },
      ];
      for (const [index, accessCase] of accessCases.entries()) {
        const institutionalId = `ACC${index + 1}-${suffix}`;
        const email = accessCase.withEmail ? `acceso.${key}@pruebas.agemed.test` : null;
        const created = await request<EmployeeResult>('POST', '/api/employees', {
          token: rrhhToken,
          body: {
            institutionalId,
            ci: `556677${index + 1}`,
            firstName: 'Acceso',
            lastName: 'Prueba Funcionario',
            email,
            laborRelationType: 'ITEM',
            itemNumber: Number(index) + 1,
            departmentId,
            position: 'Analista de acceso',
            recognizedSeniorityDate: '2024-01-10',
            role: accessCase.role,
            temporaryPassword: TEMP_PASSWORD,
          },
        });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        createdEmployeeIds.push(created.body.id);
        const accessUserId = must(created.body.userId, 'debe vincular el usuario creado');
        createdUserIds.push(accessUserId);

        const logged = await login(institutionalId, TEMP_PASSWORD);
        assert.equal(logged.status, 200, JSON.stringify(logged.body));
        assert.equal(logged.body.user.username, institutionalId.toLowerCase());
        assert.deepEqual(logged.body.user.roles, [accessCase.role]);
        assert.equal(logged.body.user.employeeId, created.body.id);
        assert.equal(
          logged.body.user.email,
          email ?? `${institutionalId.toLowerCase()}@sin-correo.invalid`,
        );
      }

      const baseEmployee = {
        ci: '6677889',
        firstName: 'Sin',
        lastName: 'Acceso Valido',
        departmentId,
        position: 'Prueba',
        recognizedSeniorityDate: '2024-01-10',
        laborRelationType: 'ITEM',
        itemNumber: 1,
      };
      const invalidAccessCases = [
        { suffix: 'ADM', extra: { role: 'ADMIN', temporaryPassword: TEMP_PASSWORD } },
        { suffix: 'ROL', extra: { role: 'FUNCIONARIO' } },
        { suffix: 'PWD', extra: { temporaryPassword: TEMP_PASSWORD } },
        { suffix: 'DEB', extra: { role: 'FUNCIONARIO', temporaryPassword: 'corta' } },
      ];
      for (const invalidCase of invalidAccessCases) {
        const result = await request<ErrorBody>('POST', '/api/employees', {
          token: rrhhToken,
          body: {
            ...baseEmployee,
            institutionalId: `AC${invalidCase.suffix}-${suffix}`,
            ...invalidCase.extra,
          },
        });
        assert.equal(result.status, 400, invalidCase.suffix);
        assert.equal(result.body.error.code, 'VALIDATION_ERROR');
      }

      const invalidIdentifier = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseEmployee,
          institutionalId: `ACC ID-${suffix}`,
          role: 'FUNCIONARIO',
          temporaryPassword: TEMP_PASSWORD,
        },
      });
      assert.equal(invalidIdentifier.status, 400);
      assert.equal(invalidIdentifier.body.error.code, 'VALIDATION_ERROR');

      const emailConflict = await request<ErrorBody>('POST', '/api/employees', {
        token: rrhhToken,
        body: {
          ...baseEmployee,
          institutionalId: `ACCE-${suffix}`,
          email: rrhhEmail,
          role: 'FUNCIONARIO',
          temporaryPassword: TEMP_PASSWORD,
        },
      });
      assert.equal(emailConflict.status, 409);
      assert.equal(emailConflict.body.error.code, 'EMAIL_EXISTS');
    });

    await t.test('rotación de refresh tokens, reutilización, concurrencia y logout', async () => {
      const firstLogin = await login(funcUsername, PASSWORD);
      assert.equal(firstLogin.status, 200);
      const cookie1 = must(firstLogin.cookie, 'cookie de refresh inicial');

      const refreshed = await request<AuthResult>('POST', '/api/auth/refresh', {
        cookie: cookie1,
      });
      assert.equal(refreshed.status, 200);
      assert.ok(refreshed.body.accessToken);
      const cookie2 = must(refreshed.cookie, 'cookie rotada');
      assert.notEqual(cookie2, cookie1);

      const reuse = await request<ErrorBody>('POST', '/api/auth/refresh', {
        cookie: cookie1,
      });
      assert.equal(reuse.status, 401);
      assert.equal(reuse.body.error.code, 'REFRESH_TOKEN_INVALID');

      // Tras detectar reutilización, todas las sesiones del usuario se revocan.
      const afterReuse = await request<ErrorBody>('POST', '/api/auth/refresh', {
        cookie: cookie2,
      });
      assert.equal(afterReuse.status, 401);

      const concurrentLogin = await login(funcUsername, PASSWORD);
      const concurrentCookie = must(concurrentLogin.cookie, 'cookie concurrencia');
      const [a, b] = await Promise.all([
        request<AuthResult>('POST', '/api/auth/refresh', { cookie: concurrentCookie }),
        request<AuthResult>('POST', '/api/auth/refresh', { cookie: concurrentCookie }),
      ]);
      assert.deepEqual([a.status, b.status].sort(), [200, 401]);

      const logoutLogin = await login(funcUsername, PASSWORD);
      const logoutCookie = must(logoutLogin.cookie, 'cookie logout');
      const logout = await request<null>('POST', '/api/auth/logout', {
        cookie: logoutCookie,
        token: logoutLogin.body.accessToken,
      });
      assert.equal(logout.status, 204);
      assert.ok(logout.setCookie.some((entry) => entry.startsWith('rrhh_refresh=;')));
      const refreshAfterLogout = await request<ErrorBody>('POST', '/api/auth/refresh', {
        cookie: logoutCookie,
      });
      assert.equal(refreshAfterLogout.status, 401);
    });

    await t.test('cambio de contraseña revoca sesiones y desactivación bloquea acceso', async () => {
      const before = await login(funcUsername, PASSWORD);
      assert.equal(before.status, 200);
      const accessBefore = before.body.accessToken;
      const refreshBefore = must(before.cookie, 'cookie antes del cambio');

      const wrongCurrent = await request<ErrorBody>('POST', '/api/auth/change-password', {
        token: accessBefore,
        body: { currentPassword: 'Incorrecta-2026!', newPassword: 'Nueva-Clave-2026!' },
      });
      assert.equal(wrongCurrent.status, 400);
      assert.equal(wrongCurrent.body.error.code, 'CURRENT_PASSWORD_INVALID');

      const weakNew = await request<ErrorBody>('POST', '/api/auth/change-password', {
        token: accessBefore,
        body: { currentPassword: PASSWORD, newPassword: 'corta' },
      });
      assert.equal(weakNew.status, 400);

      const changed = await request<null>('POST', '/api/auth/change-password', {
        token: accessBefore,
        body: { currentPassword: PASSWORD, newPassword: 'Nueva-Clave-2026!' },
      });
      assert.equal(changed.status, 204);
      assert.ok(changed.setCookie.some((entry) => entry.startsWith('rrhh_refresh=;')));

      const staleAccess = await request<ErrorBody>('GET', '/api/auth/me', {
        token: accessBefore,
      });
      assert.equal(staleAccess.status, 401);
      assert.equal(staleAccess.body.error.code, 'TOKEN_INVALID');

      const staleRefresh = await request<ErrorBody>('POST', '/api/auth/refresh', {
        cookie: refreshBefore,
      });
      assert.equal(staleRefresh.status, 401);

      const oldPassword = await login(funcUsername, PASSWORD);
      assert.equal(oldPassword.status, 401);
      const newLogin = await login(funcUsername, 'Nueva-Clave-2026!');
      assert.equal(newLogin.status, 200);
      funcToken = newLogin.body.accessToken;

      const otherLogin = await login(otherUsername, PASSWORD);
      assert.equal(otherLogin.status, 200);
      const deactivated = await request<UserResult>('PATCH', `/api/users/${otherUserId}`, {
        token: adminToken,
        body: { active: false },
      });
      assert.equal(deactivated.status, 200);
      assert.equal(deactivated.body.active, false);
      const otherMe = await request<ErrorBody>('GET', '/api/auth/me', {
        token: otherLogin.body.accessToken,
      });
      assert.equal(otherMe.status, 401);
      const otherLoginAgain = await login(otherUsername, PASSWORD);
      assert.equal(otherLoginAgain.status, 401);
    });

    await t.test('cambio de rol se refleja de inmediato en el backend y auditoría registrada', async () => {
      const demote = await request<UserResult>('PATCH', `/api/users/${rrhhUserId}`, {
        token: adminToken,
        body: { roles: ['FUNCIONARIO'] },
      });
      assert.equal(demote.status, 200);
      assert.deepEqual(demote.body.roles, ['FUNCIONARIO']);
      const deniedNow = await request<ErrorBody>('GET', '/api/users', { token: rrhhToken });
      assert.equal(deniedNow.status, 403);

      const restore = await request<UserResult>('PATCH', `/api/users/${rrhhUserId}`, {
        token: adminToken,
        body: { roles: ['RRHH'] },
      });
      assert.equal(restore.status, 200);
      const allowedNow = await request<unknown[]>('GET', '/api/employees', {
        token: rrhhToken,
      });
      assert.equal(allowedNow.status, 200);

      const audit = await request<AuditEntry[]>('GET', '/api/audit-logs?limit=200', {
        token: adminToken,
      });
      assert.equal(audit.status, 200);
      assert.ok(audit.body.some((entry) => entry.action === 'user.create'));
      assert.ok(audit.body.some((entry) => entry.action === 'employee.create'));
      assert.ok(audit.body.some((entry) => entry.action === 'auth.login'));
      const asText = JSON.stringify(audit.body);
      assert.ok(!asText.includes(PASSWORD));
      assert.ok(!asText.includes(TEMP_PASSWORD));
      assert.ok(!asText.includes('Nueva-Clave-2026!'));
      assert.ok(!asText.includes('scrypt$'));

      const invalidLimit = await request<ErrorBody>('GET', '/api/audit-logs?limit=9999', {
        token: adminToken,
      });
      assert.equal(invalidLimit.status, 400);
    });

    await t.test('health y rutas sin base configurada se mantienen', async () => {
      const disabledApp = createApp({ checkDatabase: async () => 'not_configured' });
      const disabledServer = disabledApp.listen(0);
      await new Promise<void>((resolve) => disabledServer.once('listening', () => resolve()));
      const port = (disabledServer.address() as AddressInfo).port;
      try {
        const health = await fetch(`http://127.0.0.1:${port}/api/health`);
        assert.equal(health.status, 200);
        const healthBody = (await health.json()) as { database: { status: string } };
        assert.equal(healthBody.database.status, 'not_configured');
        const auth = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { method: 'POST' });
        assert.equal(auth.status, 503);
      } finally {
        await new Promise<void>((resolve, reject) =>
          disabledServer.close((error) => (error ? reject(error) : resolve())),
        );
      }
    });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    try {
      await activePool.query(
        `DELETE FROM audit_logs
         WHERE actor_user_id = ANY($1::uuid[])
            OR entity_id = ANY($2::text[])`,
        [createdUserIds, [...createdUserIds, ...createdEmployeeIds, ...createdDepartmentIds]],
      );
      await activePool.query(
        `DELETE FROM employee_supervisors
         WHERE employee_id = ANY($1::uuid[]) OR supervisor_id = ANY($1::uuid[])`,
        [createdEmployeeIds],
      );
      await activePool.query('DELETE FROM employees WHERE id = ANY($1::uuid[])', [
        createdEmployeeIds,
      ]);
      await activePool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
      await activePool.query('DELETE FROM departments WHERE id = ANY($1::uuid[])', [
        createdDepartmentIds,
      ]);
    } catch (error) {
      console.error('[test] Error en limpieza:', error instanceof Error ? error.message : error);
    }
    await activePool.end();
  }
});
