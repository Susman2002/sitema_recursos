import type { PoolClient } from 'pg';
import { config } from '../config/env.js';
import { hashPassword } from '../auth/password.js';
import { createPool, withTransaction } from './pool.js';

// Semillas solo para desarrollo. Usuarios, funcionarios, unidades y horarios son ficticios;
// el calendario 2026/2027 usa la lista nacional de feriados oficiales/propuesta.
if (config.nodeEnv === 'production') {
  console.error('[seed] Bloqueado: las semillas no se ejecutan en producción.');
  process.exit(1);
}
if (!config.databaseUrl) {
  console.error('[seed] DATABASE_URL no configurada en .env');
  process.exit(1);
}

interface DemoUser {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  role: 'ADMIN' | 'RRHH' | 'APROBADOR' | 'FUNCIONARIO';
  password: string;
}

const DEMO_USERS: DemoUser[] = [
  {
    username: 'aquispe',
    email: 'admin@agemed.test',
    firstName: 'Ana María',
    lastName: 'Quispe Rojas',
    role: 'ADMIN',
    password: 'Demo-Admin-2026!',
  },
  {
    username: 'cvargas',
    email: 'rrhh@agemed.test',
    firstName: 'Carla Patricia',
    lastName: 'Vargas Soliz',
    role: 'RRHH',
    password: 'Demo-RRHH-2026!',
  },
  {
    username: 'dmartinez',
    email: 'aprobador@agemed.test',
    firstName: 'Diego Andrés',
    lastName: 'Martínez Pérez',
    role: 'APROBADOR',
    password: 'Demo-Apro-2026!',
  },
  {
    username: 'mflores',
    email: 'funcionario@agemed.test',
    firstName: 'María José',
    lastName: 'Flores Gutiérrez',
    role: 'FUNCIONARIO',
    password: 'Demo-Func-2026!',
  },
  {
    username: 'jramos',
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
  ci: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  departmentCode: string;
  position: string;
  hireDate: string;
  recognizedSeniorityDate: string;
  laborRelationType: 'ITEM' | 'EVENTUAL' | 'CONTRATO';
  itemNumber: number | null;
  eventualMonths: number | null;
  contractRelationType: 'ESTATUTARIA' | 'ADMINISTRATIVA_CIVIL' | null;
  userIdEmail: string | null;
  supervisorInstitutionalId: string | null;
}[] = [
  {
    institutionalId: 'DIR-001',
    ci: '1234567',
    firstName: 'Ana María',
    lastName: 'Quispe Rojas',
    email: 'ana.quispe@agemed.test',
    phone: '70010001',
    departmentCode: 'DIRECCION',
    position: 'Directora General',
    hireDate: '2015-02-02',
    recognizedSeniorityDate: '2015-02-02',
    laborRelationType: 'ITEM',
    itemNumber: 1,
    eventualMonths: null,
    contractRelationType: null,
    userIdEmail: 'admin@agemed.test',
    supervisorInstitutionalId: null,
  },
  {
    institutionalId: 'RRHH-001',
    ci: '2345678',
    firstName: 'Carla Patricia',
    lastName: 'Vargas Soliz',
    email: 'carla.vargas@agemed.test',
    phone: '70010002',
    departmentCode: 'RRHH',
    position: 'Analista de Recursos Humanos',
    hireDate: '2019-03-11',
    recognizedSeniorityDate: '2019-03-11',
    laborRelationType: 'ITEM',
    itemNumber: 10,
    eventualMonths: null,
    contractRelationType: null,
    userIdEmail: 'rrhh@agemed.test',
    supervisorInstitutionalId: 'DIR-001',
  },
  {
    institutionalId: 'SIS-001',
    ci: '3456789',
    firstName: 'Diego Andrés',
    lastName: 'Martínez Pérez',
    email: 'diego.martinez@agemed.test',
    phone: '70010003',
    departmentCode: 'SISTEMAS',
    position: 'Jefe de Unidad de Sistemas',
    hireDate: '2017-06-01',
    recognizedSeniorityDate: '2017-06-01',
    laborRelationType: 'ITEM',
    itemNumber: 20,
    eventualMonths: null,
    contractRelationType: null,
    userIdEmail: 'aprobador@agemed.test',
    supervisorInstitutionalId: 'DIR-001',
  },
  {
    institutionalId: 'SIS-002',
    ci: '4567890LP',
    firstName: 'María José',
    lastName: 'Flores Gutiérrez',
    email: 'maria.flores@agemed.test',
    phone: '70010004',
    departmentCode: 'SISTEMAS',
    position: 'Analista de Sistemas',
    hireDate: '2023-01-16',
    recognizedSeniorityDate: '2023-01-16',
    laborRelationType: 'CONTRATO',
    itemNumber: null,
    eventualMonths: null,
    contractRelationType: 'ADMINISTRATIVA_CIVIL',
    userIdEmail: 'funcionario@agemed.test',
    supervisorInstitutionalId: 'SIS-001',
  },
  {
    institutionalId: 'SIS-003',
    ci: '5678901',
    firstName: 'Juan Carlos',
    lastName: 'Ramos Ortiz',
    email: 'juan.ramos@agemed.test',
    phone: '70010005',
    departmentCode: 'SISTEMAS',
    position: 'Desarrollador',
    hireDate: '2024-04-01',
    recognizedSeniorityDate: '2024-04-01',
    laborRelationType: 'EVENTUAL',
    itemNumber: null,
    eventualMonths: 6,
    contractRelationType: null,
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
      `INSERT INTO users (email, username, first_name, last_name, password_hash, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       RETURNING id`,
      [user.email, user.username, user.firstName, user.lastName, passwordHash, actorId],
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

const DEMO_SCHEDULES: {
  code: string;
  name: string;
  scheduleType: 'CONTINUO' | 'DISCONTINUO' | 'LACTANCIA' | 'ESTUDIANTIL_DOCENCIA';
  description: string;
  breakMinutes: number | null;
  classMinutes: number | null;
  replacementMinutes: number | null;
  markToleranceMinutes: number | null;
  segments: { segmentType: 'JORNADA' | 'CLASES' | 'DESCANSO'; label: string; start: string; end: string }[];
}[] = [
  {
    code: 'CONT-0800',
    name: 'Continuo 08:00–16:00',
    scheduleType: 'CONTINUO',
    description: 'Jornada continua de 8 horas con refrigerio incluido en el intervalo (demo).',
    breakMinutes: null,
    classMinutes: null,
    replacementMinutes: null,
    markToleranceMinutes: null,
    segments: [{ segmentType: 'JORNADA', label: 'Jornada continua', start: '08:00', end: '16:00' }],
  },
  {
    code: 'DISC-0800',
    name: 'Discontinuo 08:00–12:00 / 14:00–18:00',
    scheduleType: 'DISCONTINUO',
    description: 'Dos turnos de 4 horas con descanso mínimo de 2 horas no computable (demo).',
    breakMinutes: 120,
    classMinutes: null,
    replacementMinutes: null,
    markToleranceMinutes: null,
    segments: [
      { segmentType: 'JORNADA', label: 'Turno mañana', start: '08:00', end: '12:00' },
      { segmentType: 'JORNADA', label: 'Turno tarde', start: '14:00', end: '18:00' },
    ],
  },
  {
    code: 'LACT-0930',
    name: 'Lactancia 09:30–12:30 / 14:30–18:30',
    scheduleType: 'LACTANCIA',
    description: 'Jornada efectiva de 7 horas (demo); medio día 3,5 horas.',
    breakMinutes: null,
    classMinutes: null,
    replacementMinutes: null,
    markToleranceMinutes: null,
    segments: [
      { segmentType: 'JORNADA', label: 'Turno mañana', start: '09:30', end: '12:30' },
      { segmentType: 'JORNADA', label: 'Turno tarde', start: '14:30', end: '18:30' },
    ],
  },
  {
    code: 'DOC-MANANA',
    name: 'Docencia mañana (demo)',
    scheduleType: 'ESTUDIANTIL_DOCENCIA',
    description:
      'Franja de clases 08:30–10:30, trabajo 10:30–12:30 y 14:30–19:30; reposición y tolerancia configurables (demo). Medio día pendiente #6.',
    breakMinutes: null,
    classMinutes: 120,
    replacementMinutes: 60,
    markToleranceMinutes: 5,
    segments: [
      { segmentType: 'CLASES', label: 'Clases', start: '08:30', end: '10:30' },
      { segmentType: 'JORNADA', label: 'Trabajo mañana', start: '10:30', end: '12:30' },
      { segmentType: 'JORNADA', label: 'Trabajo tarde', start: '14:30', end: '19:30' },
    ],
  },
];

const DEMO_SCHEDULE_ASSIGNMENTS: { institutionalId: string; scheduleCode: string }[] = [
  { institutionalId: 'DIR-001', scheduleCode: 'CONT-0800' },
  { institutionalId: 'RRHH-001', scheduleCode: 'CONT-0800' },
  { institutionalId: 'SIS-001', scheduleCode: 'DISC-0800' },
  { institutionalId: 'SIS-002', scheduleCode: 'DOC-MANANA' },
  { institutionalId: 'SIS-003', scheduleCode: 'LACT-0930' },
];

const CALENDAR_YEARS: { year: number; notes: string }[] = [
  {
    year: 2026,
    notes:
      'Feriados nacionales oficiales 2026 (DS 2750, DS 5510 y DS 5521); no incluye feriados departamentales ni institucionales.',
  },
  {
    year: 2027,
    notes:
      'Feriados nacionales base 2027 (lista propuesta al 28/12/2026, pendiente de publicación del DS anual); no incluye feriados departamentales ni institucionales.',
  },
];

const OFFICIAL_HOLIDAYS: { year: number; date: string; name: string; notes: string }[] = [
  { year: 2026, date: '2026-01-01', name: 'Año Nuevo', notes: 'DS 2750' },
  {
    year: 2026,
    date: '2026-01-02',
    name: 'Feriado adicional por Año Nuevo',
    notes: 'DS 5510',
  },
  {
    year: 2026,
    date: '2026-01-23',
    name: 'Día de la Creación del Estado Plurinacional de Bolivia',
    notes: 'DS 5521 (trasladado del 22 de enero)',
  },
  { year: 2026, date: '2026-02-16', name: 'Carnaval', notes: 'Calendario nacional 2026' },
  { year: 2026, date: '2026-02-17', name: 'Carnaval', notes: 'Calendario nacional 2026' },
  { year: 2026, date: '2026-04-03', name: 'Viernes Santo', notes: 'Calendario nacional 2026' },
  { year: 2026, date: '2026-05-01', name: 'Día del Trabajo', notes: 'Calendario nacional 2026' },
  { year: 2026, date: '2026-06-04', name: 'Corpus Christi', notes: 'Calendario nacional 2026' },
  {
    year: 2026,
    date: '2026-06-05',
    name: 'Feriado adicional por Corpus Christi',
    notes: 'DS 5521',
  },
  {
    year: 2026,
    date: '2026-06-22',
    name: 'Año Nuevo Andino Amazónico y Chaqueño',
    notes: 'DS 5521 (trasladado del 21 de junio)',
  },
  {
    year: 2026,
    date: '2026-08-06',
    name: 'Día de la Independencia de Bolivia',
    notes: 'Calendario nacional 2026',
  },
  {
    year: 2026,
    date: '2026-08-07',
    name: 'Feriado adicional por Independencia',
    notes: 'DS 5521',
  },
  {
    year: 2026,
    date: '2026-11-02',
    name: 'Día de Todos los Difuntos',
    notes: 'Calendario nacional 2026',
  },
  { year: 2026, date: '2026-12-25', name: 'Navidad', notes: 'Calendario nacional 2026' },
  {
    year: 2027,
    date: '2027-01-01',
    name: 'Año Nuevo',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-01-22',
    name: 'Día de la Creación del Estado Plurinacional de Bolivia',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-02-08',
    name: 'Carnaval',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-02-09',
    name: 'Carnaval',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-03-26',
    name: 'Viernes Santo',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-05-01',
    name: 'Día del Trabajo',
    notes: 'Calendario nacional base 2027 (sábado; pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-05-27',
    name: 'Corpus Christi',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-06-21',
    name: 'Año Nuevo Andino Amazónico y Chaqueño',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-08-06',
    name: 'Día de la Independencia de Bolivia',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-11-02',
    name: 'Día de Todos los Difuntos',
    notes: 'Calendario nacional base 2027 (pendiente DS anual)',
  },
  {
    year: 2027,
    date: '2027-12-25',
    name: 'Navidad',
    notes: 'Calendario nacional base 2027 (sábado; pendiente DS anual)',
  },
];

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
               user_id, institutional_id, ci, first_name, last_name, email, phone,
               department_id, position, hire_date, recognized_seniority_date,
               employment_status, labor_relation_type, item_number, eventual_months,
               contract_relation_type, created_by, updated_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'ACTIVO', $12, $13, $14, $15, $16, $16)
             RETURNING id`,
            [
              userId,
              employee.institutionalId,
              employee.ci,
              employee.firstName,
              employee.lastName,
              employee.email,
              employee.phone,
              departmentId,
              employee.position,
              employee.hireDate,
              employee.recognizedSeniorityDate,
              employee.laborRelationType,
              employee.itemNumber,
              employee.eventualMonths,
              employee.contractRelationType,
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
               position, recognized_seniority_date, labor_relation_type, item_number,
               eventual_months, contract_relation_type, notes, created_by
             )
             VALUES ($1, $2, 'ACTIVO', $3, $4, $5, $6, $7, $8, $9, 'Registro inicial (seed demo)', $10)`,
            [
              employeeId,
              employee.hireDate,
              departmentId,
              employee.position,
              employee.recognizedSeniorityDate,
              employee.laborRelationType,
              employee.itemNumber,
              employee.eventualMonths,
              employee.contractRelationType,
              userIds.get(adminUser.email) ?? null,
            ],
          );
        } else {
          await client.query(
            `UPDATE employees
             SET ci = $2,
                 updated_at = now()
             WHERE id = $1
               AND ci IS NULL`,
            [employeeId, employee.ci],
          );
          await client.query(
            `UPDATE employees
             SET labor_relation_type = $2,
                 item_number = $3,
                 eventual_months = $4,
                 contract_relation_type = $5,
                 updated_at = now()
             WHERE id = $1
               AND labor_relation_type IS NULL`,
            [
              employeeId,
              employee.laborRelationType,
              employee.itemNumber,
              employee.eventualMonths,
              employee.contractRelationType,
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

      // --- Etapa 3: horarios, asignaciones y calendario (solo desarrollo) ---
      // El historial CAS se calcula automáticamente; no se insertan registros manuales.
      const actorId = userIds.get(adminUser.email) ?? null;
      const scheduleIds = new Map<string, string>();
      for (const schedule of DEMO_SCHEDULES) {
        const existing = await client.query<{ id: string }>(
          'SELECT id FROM work_schedules WHERE code = $1',
          [schedule.code],
        );
        let scheduleId = existing.rows[0]?.id;
        if (!scheduleId) {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO work_schedules (
               code, name, schedule_type, description, break_minutes, class_minutes,
               replacement_minutes, mark_tolerance_minutes, active, created_by, updated_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, $9, $9)
             RETURNING id`,
            [
              schedule.code,
              schedule.name,
              schedule.scheduleType,
              schedule.description,
              schedule.breakMinutes,
              schedule.classMinutes,
              schedule.replacementMinutes,
              schedule.markToleranceMinutes,
              actorId,
            ],
          );
          scheduleId = inserted.rows[0]?.id;
          if (!scheduleId) {
            throw new Error('No se pudo crear el horario demo');
          }
          for (let index = 0; index < schedule.segments.length; index += 1) {
            const segment = schedule.segments[index];
            if (!segment) continue;
            await client.query(
              `INSERT INTO schedule_segments (
                 schedule_id, segment_type, label, start_time, end_time, sort_order
               )
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [scheduleId, segment.segmentType, segment.label, segment.start, segment.end, index],
            );
          }
        }
        scheduleIds.set(schedule.code, scheduleId);
      }

      for (const assignment of DEMO_SCHEDULE_ASSIGNMENTS) {
        const employeeId = employeeIds.get(assignment.institutionalId);
        const scheduleId = scheduleIds.get(assignment.scheduleCode);
        if (!employeeId || !scheduleId) continue;
        const existing = await client.query(
          'SELECT 1 FROM employee_schedule_assignments WHERE employee_id = $1 LIMIT 1',
          [employeeId],
        );
        if (existing.rowCount && existing.rowCount > 0) continue;
        await client.query(
          `INSERT INTO employee_schedule_assignments (
             employee_id, schedule_id, valid_from, notes, created_by
           )
           VALUES ($1, $2, DATE '2025-01-02', 'Asignación inicial (seed demo)', $3)`,
          [employeeId, scheduleId, actorId],
        );
      }

      const calendarYearIds = new Map<number, string>();
      for (const calendarYear of CALENDAR_YEARS) {
        const existing = await client.query<{ id: string }>(
          'SELECT id FROM work_calendars WHERE year = $1',
          [calendarYear.year],
        );
        let calendarYearId = existing.rows[0]?.id;
        if (!calendarYearId) {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO work_calendars (year, name, notes, active, created_by, updated_by)
             VALUES ($1, $2, $3, TRUE, $4, $4)
             RETURNING id`,
            [calendarYear.year, `Gestión ${calendarYear.year}`, calendarYear.notes, actorId],
          );
          calendarYearId = inserted.rows[0]?.id;
          if (!calendarYearId) {
            throw new Error('No se pudo crear el año laboral');
          }
        }
        calendarYearIds.set(calendarYear.year, calendarYearId);
      }
      for (const holiday of OFFICIAL_HOLIDAYS) {
        const calendarYearId = calendarYearIds.get(holiday.year);
        if (!calendarYearId) continue;
        await client.query(
          `INSERT INTO holidays (
             calendar_year_id, holiday_date, name, is_official, notes, created_by, updated_by
           )
           VALUES ($1, $2, $3, TRUE, $4, $5, $5)
           ON CONFLICT (holiday_date) DO NOTHING`,
          [calendarYearId, holiday.date, holiday.name, holiday.notes, actorId],
        );
      }
    });

    console.log('[seed] Semillas de desarrollo aplicadas (idempotente).');
    console.log('[seed] Usuarios demo creados (solo desarrollo, dominio .test):');
    for (const user of DEMO_USERS) {
      console.log(`[seed]   ${user.username} / ${user.email} (${user.role})`);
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
