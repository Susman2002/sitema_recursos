import type { PoolClient } from 'pg';
import { config } from '../config/env.js';
import { hashPassword } from '../auth/password.js';
import { createPool, withTransaction } from './pool.js';

// Semillas solo para desarrollo. Datos completamente ficticios.
if (config.nodeEnv === 'production') {
  console.error('[seed] Bloqueado: las semillas no se ejecutan en producción.');
  process.exit(1);
}
if (!config.databaseUrl) {
  console.error('[seed] DATABASE_URL no configurada en .env');
  process.exit(1);
}

interface DemoUser {
  email: string;
  firstName: string;
  lastName: string;
  role: 'ADMIN' | 'RRHH' | 'APROBADOR' | 'FUNCIONARIO';
  password: string;
}

const DEMO_USERS: DemoUser[] = [
  {
    email: 'admin@agemed.test',
    firstName: 'Ana María',
    lastName: 'Quispe Rojas',
    role: 'ADMIN',
    password: 'Demo-Admin-2026!',
  },
  {
    email: 'rrhh@agemed.test',
    firstName: 'Carla Patricia',
    lastName: 'Vargas Soliz',
    role: 'RRHH',
    password: 'Demo-RRHH-2026!',
  },
  {
    email: 'aprobador@agemed.test',
    firstName: 'Diego Andrés',
    lastName: 'Martínez Pérez',
    role: 'APROBADOR',
    password: 'Demo-Apro-2026!',
  },
  {
    email: 'funcionario@agemed.test',
    firstName: 'María José',
    lastName: 'Flores Gutiérrez',
    role: 'FUNCIONARIO',
    password: 'Demo-Func-2026!',
  },
  {
    email: 'funcionario2@agemed.test',
    firstName: 'Juan Carlos',
    lastName: 'Ramos Ortiz',
    role: 'FUNCIONARIO',
    password: 'Demo-Func2-2026!',
  },
];

const DEMO_DEPARTMENTS: { code: string; name: string; parentCode: string | null }[] = [
  { code: 'DIRECCION', name: 'Dirección General', parentCode: null },
  { code: 'RRHH', name: 'Recursos Humanos', parentCode: 'DIRECCION' },
  { code: 'SISTEMAS', name: 'Unidad de Sistemas', parentCode: 'DIRECCION' },
  { code: 'ADMIN', name: 'Administración y Finanzas', parentCode: 'DIRECCION' },
];

const DEMO_EMPLOYEES: {
  institutionalId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  departmentCode: string;
  position: string;
  hireDate: string;
  recognizedSeniorityDate: string;
  userIdEmail: string | null;
  supervisorInstitutionalId: string | null;
}[] = [
  {
    institutionalId: 'DIR-001',
    firstName: 'Ana María',
    lastName: 'Quispe Rojas',
    email: 'ana.quispe@agemed.test',
    phone: '70010001',
    departmentCode: 'DIRECCION',
    position: 'Directora General',
    hireDate: '2015-02-02',
    recognizedSeniorityDate: '2015-02-02',
    userIdEmail: 'admin@agemed.test',
    supervisorInstitutionalId: null,
  },
  {
    institutionalId: 'RRHH-001',
    firstName: 'Carla Patricia',
    lastName: 'Vargas Soliz',
    email: 'carla.vargas@agemed.test',
    phone: '70010002',
    departmentCode: 'RRHH',
    position: 'Analista de Recursos Humanos',
    hireDate: '2019-03-11',
    recognizedSeniorityDate: '2019-03-11',
    userIdEmail: 'rrhh@agemed.test',
    supervisorInstitutionalId: 'DIR-001',
  },
  {
    institutionalId: 'SIS-001',
    firstName: 'Diego Andrés',
    lastName: 'Martínez Pérez',
    email: 'diego.martinez@agemed.test',
    phone: '70010003',
    departmentCode: 'SISTEMAS',
    position: 'Jefe de Unidad de Sistemas',
    hireDate: '2017-06-01',
    recognizedSeniorityDate: '2017-06-01',
    userIdEmail: 'aprobador@agemed.test',
    supervisorInstitutionalId: 'DIR-001',
  },
  {
    institutionalId: 'SIS-002',
    firstName: 'María José',
    lastName: 'Flores Gutiérrez',
    email: 'maria.flores@agemed.test',
    phone: '70010004',
    departmentCode: 'SISTEMAS',
    position: 'Analista de Sistemas',
    hireDate: '2023-01-16',
    recognizedSeniorityDate: '2023-01-16',
    userIdEmail: 'funcionario@agemed.test',
    supervisorInstitutionalId: 'SIS-001',
  },
  {
    institutionalId: 'SIS-003',
    firstName: 'Juan Carlos',
    lastName: 'Ramos Ortiz',
    email: 'juan.ramos@agemed.test',
    phone: '70010005',
    departmentCode: 'SISTEMAS',
    position: 'Desarrollador',
    hireDate: '2024-04-01',
    recognizedSeniorityDate: '2024-04-01',
    userIdEmail: 'funcionario2@agemed.test',
    supervisorInstitutionalId: 'SIS-001',
  },
];

async function ensureDepartment(
  client: PoolClient,
  code: string,
  name: string,
  parentId: string | null,
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    'SELECT id FROM departments WHERE code = $1',
    [code],
  );
  if (existing.rows[0]) {
    return existing.rows[0].id;
  }
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO departments (code, name, parent_id) VALUES ($1, $2, $3) RETURNING id`,
    [code, name, parentId],
  );
  if (!inserted.rows[0]) {
    throw new Error('No se pudo crear la unidad demo');
  }
  return inserted.rows[0].id;
}

async function ensureUser(client: PoolClient, user: DemoUser, actorId: string | null): Promise<string> {
  const existing = await client.query<{ id: string }>(
    'SELECT id FROM users WHERE lower(email) = lower($1)',
    [user.email],
  );
  let userId = existing.rows[0]?.id;
  if (!userId) {
    const passwordHash = await hashPassword(user.password);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users (email, first_name, last_name, password_hash, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $5)
       RETURNING id`,
      [user.email, user.firstName, user.lastName, passwordHash, actorId],
    );
    userId = inserted.rows[0]?.id;
    if (!userId) {
      throw new Error('No se pudo crear el usuario demo');
    }
  }
  const role = await client.query<{ id: string }>('SELECT id FROM roles WHERE code = $1', [
    user.role,
  ]);
  const roleId = role.rows[0]?.id;
  if (!roleId) {
    throw new Error(`Rol ${user.role} no encontrado; aplique migraciones antes del seed`);
  }
  await client.query(
    `INSERT INTO user_roles (user_id, role_id, assigned_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, role_id) DO NOTHING`,
    [userId, roleId, actorId],
  );
  return userId;
}

async function run(): Promise<void> {
  const pool = createPool(config.databaseUrl as string);
  try {
    await withTransaction(pool, async (client) => {
      // Asegura que el catálogo base exista aunque el seed se ejecute en una base preparada.
      await client.query(
        `INSERT INTO roles (code, name, description) VALUES
           ('ADMIN', 'Administrador', 'Jefe de RR. HH. y administración global autorizada'),
           ('RRHH', 'Recursos Humanos', 'Personal autorizado de Recursos Humanos'),
           ('APROBADOR', 'Aprobador', 'Inmediato superior asignado'),
           ('FUNCIONARIO', 'Funcionario', 'Solicitante y usuario final')
         ON CONFLICT (code) DO NOTHING`,
      );

      const departmentIds = new Map<string, string>();
      for (const department of DEMO_DEPARTMENTS) {
        const parentId = department.parentCode
          ? (departmentIds.get(department.parentCode) ?? null)
          : null;
        const id = await ensureDepartment(client, department.code, department.name, parentId);
        departmentIds.set(department.code, id);
      }

      const userIds = new Map<string, string>();
      const adminUser = DEMO_USERS[0];
      if (!adminUser) {
        throw new Error('Usuarios demo no definidos');
      }
      for (const user of DEMO_USERS) {
        let actorId: string | null = null;
        if (user !== adminUser) {
          actorId = userIds.get(adminUser.email) ?? null;
        }
        const id = await ensureUser(client, user, actorId);
        userIds.set(user.email, id);
      }

      const employeeIds = new Map<string, string>();
      for (const employee of DEMO_EMPLOYEES) {
        const departmentId = departmentIds.get(employee.departmentCode);
        if (!departmentId) {
          throw new Error(`Unidad ${employee.departmentCode} no creada`);
        }
        const userId = employee.userIdEmail ? (userIds.get(employee.userIdEmail) ?? null) : null;
        const existing = await client.query<{ id: string }>(
          'SELECT id FROM employees WHERE institutional_id = $1',
          [employee.institutionalId],
        );
        let employeeId = existing.rows[0]?.id;
        if (!employeeId) {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO employees (
               user_id, institutional_id, first_name, last_name, email, phone,
               department_id, position, hire_date, recognized_seniority_date,
               employment_status, created_by, updated_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ACTIVO', $11, $11)
             RETURNING id`,
            [
              userId,
              employee.institutionalId,
              employee.firstName,
              employee.lastName,
              employee.email,
              employee.phone,
              departmentId,
              employee.position,
              employee.hireDate,
              employee.recognizedSeniorityDate,
              userIds.get(adminUser.email) ?? null,
            ],
          );
          employeeId = inserted.rows[0]?.id;
          if (!employeeId) {
            throw new Error('No se pudo crear el funcionario demo');
          }
          await client.query(
            `INSERT INTO employment_records (
               employee_id, effective_date, employment_status, department_id,
               position, recognized_seniority_date, notes, created_by
             )
             VALUES ($1, $2, 'ACTIVO', $3, $4, $5, 'Registro inicial (seed demo)', $6)`,
            [
              employeeId,
              employee.hireDate,
              departmentId,
              employee.position,
              employee.recognizedSeniorityDate,
              userIds.get(adminUser.email) ?? null,
            ],
          );
        }
        employeeIds.set(employee.institutionalId, employeeId);
      }

      for (const employee of DEMO_EMPLOYEES) {
        if (!employee.supervisorInstitutionalId) {
          continue;
        }
        const employeeId = employeeIds.get(employee.institutionalId);
        const supervisorId = employeeIds.get(employee.supervisorInstitutionalId);
        if (!employeeId || !supervisorId) {
          continue;
        }
        const existing = await client.query<{ id: string }>(
          'SELECT id FROM employee_supervisors WHERE employee_id = $1 LIMIT 1',
          [employeeId],
        );
        if (existing.rows[0]) {
          continue;
        }
        await client.query(
          `INSERT INTO employee_supervisors (employee_id, supervisor_id, valid_from, notes, created_by)
           VALUES ($1, $2, DATE '2025-01-02', 'Asignación inicial (seed demo)', $3)`,
          [employeeId, supervisorId, userIds.get(adminUser.email) ?? null],
        );
      }
    });

    console.log('[seed] Semillas de desarrollo aplicadas (idempotente).');
    console.log('[seed] Usuarios demo creados (solo desarrollo, dominio .test):');
    for (const user of DEMO_USERS) {
      console.log(`[seed]   ${user.email} (${user.role})`);
    }
    console.log('[seed] Credenciales demo documentadas en docs/operacion/base-de-datos-local.md');
  } finally {
    await pool.end();
  }
}

run().catch((error) => {
  console.error('[seed] Error:', error instanceof Error ? error.message : error);
  process.exit(1);
});
