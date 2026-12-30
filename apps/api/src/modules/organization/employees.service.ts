import {
  CONTRACT_RELATION_TYPES,
  EMPLOYEE_ACCESS_ROLES,
  LABOR_RELATION_TYPES,
  type ContractRelationType,
  type Employee,
  type EmployeeAccessRole,
  type EmploymentRecord,
  type EmploymentStatus,
  type LaborRelationType,
  type SupervisorAssignment,
} from '@rrhh/contracts';
import type { Pool } from 'pg';
import { assertPasswordPolicy, hashPassword } from '../../auth/password.js';
import {
  isUniqueViolation,
  queryOne,
  uniqueViolationConstraint,
  withTransaction,
} from '../../database/pool.js';
import { todayIsoLocal } from '../../shared/dates.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import {
  optionalDate,
  optionalEmail,
  optionalPhone,
  optionalString,
  optionalUuid,
  requireObject,
  requiredCi,
  requiredDate,
  requiredEnum,
  requiredPersonName,
  requiredString,
  requiredUsername,
  requiredUuid,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';

const EMPLOYMENT_STATUSES: readonly EmploymentStatus[] = ['ACTIVO', 'INACTIVO'];
const SYNTHETIC_EMAIL_DOMAIN = 'sin-correo.invalid';

interface ParsedLaborRelation {
  laborRelationType: LaborRelationType;
  itemNumber: number | null;
  eventualMonths: number | null;
  contractRelationType: ContractRelationType | null;
}

interface CurrentLaborRelation {
  laborRelationType: LaborRelationType | null;
  itemNumber: number | null;
  eventualMonths: number | null;
  contractRelationType: ContractRelationType | null;
}

function hasLaborRelationInput(input: Record<string, unknown>): boolean {
  return (
    'laborRelationType' in input ||
    'itemNumber' in input ||
    'eventualMonths' in input ||
    'contractRelationType' in input
  );
}

function parseIntegerField(value: unknown, field: string, code: string): number | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw badRequest(`El campo ${field} debe ser un número entero`, code);
  }
  return value;
}

function parseLaborRelationFields(
  input: Record<string, unknown>,
  current?: CurrentLaborRelation,
): ParsedLaborRelation {
  const rawType =
    input.laborRelationType !== undefined
      ? input.laborRelationType
      : (current?.laborRelationType ?? undefined);
  if (rawType === undefined || rawType === null) {
    throw badRequest(
      'El campo laborRelationType es obligatorio (ITEM, EVENTUAL o CONTRATO)',
      'INVALID_LABOR_RELATION',
    );
  }
  const laborRelationType = requiredEnum(rawType, 'laborRelationType', LABOR_RELATION_TYPES);
  const typeChanged = !current || current.laborRelationType !== laborRelationType;
  const valueFor = (
    key: 'itemNumber' | 'eventualMonths' | 'contractRelationType',
    currentValue: unknown,
  ): unknown => {
    if (key in input) {
      return input[key];
    }
    return current && !typeChanged ? currentValue : null;
  };

  const itemNumber = parseIntegerField(
    valueFor('itemNumber', current?.itemNumber ?? null),
    'itemNumber',
    'INVALID_ITEM_NUMBER',
  );
  const eventualMonths = parseIntegerField(
    valueFor('eventualMonths', current?.eventualMonths ?? null),
    'eventualMonths',
    'INVALID_EVENTUAL_MONTHS',
  );
  const rawContract = valueFor(
    'contractRelationType',
    current?.contractRelationType ?? null,
  );
  const contractRelationType =
    rawContract === undefined || rawContract === null || rawContract === ''
      ? null
      : requiredEnum(rawContract, 'contractRelationType', CONTRACT_RELATION_TYPES);

  if (laborRelationType === 'ITEM') {
    if (eventualMonths !== null || contractRelationType !== null) {
      throw badRequest(
        'Para relación laboral ITEM solo corresponde indicar itemNumber',
        'INVALID_LABOR_RELATION_FIELDS',
      );
    }
    if (itemNumber === null || itemNumber < 1) {
      throw badRequest(
        'El campo itemNumber debe ser un entero positivo para relación laboral ITEM',
        'INVALID_ITEM_NUMBER',
      );
    }
    return {
      laborRelationType,
      itemNumber,
      eventualMonths: null,
      contractRelationType: null,
    };
  }
  if (laborRelationType === 'EVENTUAL') {
    if (itemNumber !== null || contractRelationType !== null) {
      throw badRequest(
        'Para relación laboral EVENTUAL solo corresponde indicar eventualMonths',
        'INVALID_LABOR_RELATION_FIELDS',
      );
    }
    if (eventualMonths === null || eventualMonths < 1 || eventualMonths >= 12) {
      throw badRequest(
        'El campo eventualMonths debe ser un entero entre 1 y 11; no puede ser 12 o más',
        'INVALID_EVENTUAL_MONTHS',
      );
    }
    return {
      laborRelationType,
      itemNumber: null,
      eventualMonths,
      contractRelationType: null,
    };
  }
  if (itemNumber !== null || eventualMonths !== null) {
    throw badRequest(
      'Para relación laboral CONTRATO solo corresponde indicar contractRelationType',
      'INVALID_LABOR_RELATION_FIELDS',
    );
  }
  if (contractRelationType === null) {
    throw badRequest(
      'El campo contractRelationType es obligatorio para relación laboral CONTRATO',
      'INVALID_LABOR_RELATION',
    );
  }
  return {
    laborRelationType,
    itemNumber: null,
    eventualMonths: null,
    contractRelationType,
  };
}

function parseTemporaryPassword(value: unknown): string {
  try {
    return assertPasswordPolicy(value);
  } catch (error) {
    throw badRequest(
      error instanceof Error ? error.message : 'La contraseña temporal no cumple la política',
    );
  }
}

interface EmployeeRow {
  id: string;
  user_id: string | null;
  institutional_id: string;
  ci: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  department_id: string;
  department_name: string;
  position: string;
  hire_date: string;
  recognized_seniority_date: string;
  employment_status: EmploymentStatus;
  labor_relation_type: LaborRelationType | null;
  item_number: number | null;
  eventual_months: number | null;
  contract_relation_type: ContractRelationType | null;
  created_at: Date;
  updated_at: Date;
  cs_id: string | null;
  cs_supervisor_id: string | null;
  cs_supervisor_name: string | null;
  cs_valid_from: string | null;
  cs_valid_to: string | null;
  cs_notes: string | null;
  cs_created_at: Date | null;
}

interface SupervisorAssignmentRow {
  id: string;
  employee_id: string;
  supervisor_id: string;
  supervisor_name: string;
  valid_from: string;
  valid_to: string | null;
  notes: string | null;
  created_at: Date;
}

interface EmploymentRecordRow {
  id: string;
  employee_id: string;
  effective_date: string;
  employment_status: EmploymentStatus;
  department_id: string;
  department_name: string;
  position: string;
  recognized_seniority_date: string;
  labor_relation_type: LaborRelationType | null;
  item_number: number | null;
  eventual_months: number | null;
  contract_relation_type: ContractRelationType | null;
  notes: string | null;
  created_at: Date;
  created_by: string | null;
}

const EMPLOYEE_SELECT = `
  SELECT
    e.id,
    e.user_id,
    e.institutional_id,
    e.ci,
    e.first_name,
    e.last_name,
    e.email,
    e.phone,
    e.department_id,
    d.name AS department_name,
    e.position,
    to_char(e.hire_date, 'YYYY-MM-DD') AS hire_date,
    to_char(e.recognized_seniority_date, 'YYYY-MM-DD') AS recognized_seniority_date,
    e.employment_status,
    e.labor_relation_type,
    e.item_number,
    e.eventual_months,
    e.contract_relation_type,
    e.created_at,
    e.updated_at,
    cs.id AS cs_id,
    cs.supervisor_id AS cs_supervisor_id,
    cs.supervisor_name AS cs_supervisor_name,
    CASE WHEN cs.valid_from IS NULL THEN NULL ELSE to_char(cs.valid_from, 'YYYY-MM-DD') END AS cs_valid_from,
    CASE WHEN cs.valid_to IS NULL THEN NULL ELSE to_char(cs.valid_to, 'YYYY-MM-DD') END AS cs_valid_to,
    cs.notes AS cs_notes,
    cs.created_at AS cs_created_at
  FROM employees e
  JOIN departments d ON d.id = e.department_id
  LEFT JOIN LATERAL (
    SELECT
      es.id,
      es.supervisor_id,
      es.valid_from,
      es.valid_to,
      es.notes,
      es.created_at,
      s.first_name || ' ' || s.last_name AS supervisor_name
    FROM employee_supervisors es
    JOIN employees s ON s.id = es.supervisor_id
    WHERE es.employee_id = e.id
      AND es.valid_from <= CURRENT_DATE
      AND (es.valid_to IS NULL OR es.valid_to >= CURRENT_DATE)
    ORDER BY es.valid_from DESC, es.created_at DESC
    LIMIT 1
  ) cs ON TRUE
`;

const ASSIGNMENT_SELECT = `
  SELECT
    es.id,
    es.employee_id,
    es.supervisor_id,
    s.first_name || ' ' || s.last_name AS supervisor_name,
    to_char(es.valid_from, 'YYYY-MM-DD') AS valid_from,
    CASE WHEN es.valid_to IS NULL THEN NULL ELSE to_char(es.valid_to, 'YYYY-MM-DD') END AS valid_to,
    es.notes,
    es.created_at
  FROM employee_supervisors es
  JOIN employees s ON s.id = es.supervisor_id
`;

function mapEmployee(row: EmployeeRow): Employee {
  const currentSupervisor: SupervisorAssignment | null = row.cs_id
    ? {
        id: row.cs_id,
        employeeId: row.id,
        supervisorId: row.cs_supervisor_id ?? '',
        supervisorName: row.cs_supervisor_name ?? '',
        validFrom: row.cs_valid_from ?? '',
        validTo: row.cs_valid_to,
        notes: row.cs_notes,
        createdAt: (row.cs_created_at ?? row.created_at).toISOString(),
      }
    : null;
  return {
    id: row.id,
    userId: row.user_id,
    institutionalId: row.institutional_id,
    ci: row.ci,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    departmentId: row.department_id,
    departmentName: row.department_name,
    position: row.position,
    hireDate: row.hire_date,
    recognizedSeniorityDate: row.recognized_seniority_date,
    employmentStatus: row.employment_status,
    laborRelationType: row.labor_relation_type,
    itemNumber: row.item_number,
    eventualMonths: row.eventual_months,
    contractRelationType: row.contract_relation_type,
    currentSupervisor,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapAssignment(row: SupervisorAssignmentRow): SupervisorAssignment {
  return {
    id: row.id,
    employeeId: row.employee_id,
    supervisorId: row.supervisor_id,
    supervisorName: row.supervisor_name,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
  };
}

function mapRecord(row: EmploymentRecordRow): EmploymentRecord {
  return {
    id: row.id,
    employeeId: row.employee_id,
    effectiveDate: row.effective_date,
    employmentStatus: row.employment_status,
    departmentId: row.department_id,
    departmentName: row.department_name,
    position: row.position,
    recognizedSeniorityDate: row.recognized_seniority_date,
    laborRelationType: row.labor_relation_type,
    itemNumber: row.item_number,
    eventualMonths: row.eventual_months,
    contractRelationType: row.contract_relation_type,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by,
  };
}

export class EmployeesService {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<Employee[]> {
    const result = await this.pool.query<EmployeeRow>(
      `${EMPLOYEE_SELECT} ORDER BY e.last_name ASC, e.first_name ASC`,
    );
    return result.rows.map(mapEmployee);
  }

  async getById(id: string): Promise<Employee> {
    const row = await queryOne<EmployeeRow>(this.pool, `${EMPLOYEE_SELECT} WHERE e.id = $1`, [id]);
    if (!row) {
      throw notFound('Funcionario no encontrado', 'EMPLOYEE_NOT_FOUND');
    }
    return mapEmployee(row);
  }

  async getByUserId(userId: string): Promise<Employee> {
    const row = await queryOne<EmployeeRow>(this.pool, `${EMPLOYEE_SELECT} WHERE e.user_id = $1`, [
      userId,
    ]);
    if (!row) {
      throw notFound('El usuario no tiene un funcionario vinculado', 'EMPLOYEE_NOT_LINKED');
    }
    return mapEmployee(row);
  }

  async listSubordinates(supervisorEmployeeId: string): Promise<Employee[]> {
    const result = await this.pool.query<EmployeeRow>(
      `${EMPLOYEE_SELECT}
       WHERE e.id IN (
         SELECT employee_id FROM employee_supervisors
         WHERE supervisor_id = $1
           AND valid_from <= CURRENT_DATE
           AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
       )
       ORDER BY e.last_name ASC, e.first_name ASC`,
      [supervisorEmployeeId],
    );
    return result.rows.map(mapEmployee);
  }

  async isActiveSubordinate(supervisorEmployeeId: string, employeeId: string): Promise<boolean> {
    const row = await queryOne<{ exists: boolean }>(
      this.pool,
      `SELECT EXISTS (
         SELECT 1 FROM employee_supervisors
         WHERE supervisor_id = $1
           AND employee_id = $2
           AND valid_from <= CURRENT_DATE
           AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
       ) AS exists`,
      [supervisorEmployeeId, employeeId],
    );
    return row?.exists === true;
  }

  async create(actorUserId: string, body: unknown): Promise<Employee> {
    const input = requireObject(body);
    const institutionalId = requiredString(input.institutionalId, 'institutionalId', {
      max: 50,
    }).toUpperCase();
    const ci = requiredCi(input.ci, 'ci');
    const firstName = requiredPersonName(input.firstName, 'firstName');
    const lastName = requiredPersonName(input.lastName, 'lastName');
    const email = optionalEmail(input.email) ?? null;
    const phone = optionalPhone(input.phone, 'phone') ?? null;
    const departmentId = requiredUuid(input.departmentId, 'departmentId');
    const position = requiredString(input.position, 'position', { max: 150 });
    const recognizedSeniorityDate = requiredDate(
      input.recognizedSeniorityDate,
      'recognizedSeniorityDate',
    );
    if (recognizedSeniorityDate >= todayIsoLocal()) {
      throw badRequest(
        'La fecha reconocida de antigüedad debe ser anterior al día de hoy',
        'INVALID_SENIORITY_DATE',
      );
    }
    const hireDate = optionalDate(input.hireDate, 'hireDate') ?? recognizedSeniorityDate;
    const employmentStatus =
      input.employmentStatus !== undefined
        ? requiredEnum(input.employmentStatus, 'employmentStatus', EMPLOYMENT_STATUSES)
        : 'ACTIVO';
    const laborRelation = parseLaborRelationFields(input);
    const userId = optionalUuid(input.userId, 'userId') ?? null;
    const roleProvided = input.role !== undefined;
    const temporaryPasswordProvided = input.temporaryPassword !== undefined;
    if (roleProvided !== temporaryPasswordProvided) {
      throw badRequest(
        'Debe indicar role y temporaryPassword para crear el acceso del funcionario',
      );
    }
    let access: {
      role: EmployeeAccessRole;
      username: string;
      email: string;
      passwordHash: string;
    } | null = null;
    if (roleProvided) {
      if (userId) {
        throw badRequest(
          'No puede vincular un usuario existente y crear un acceso nuevo al mismo tiempo',
        );
      }
      const role = requiredEnum(input.role, 'role', EMPLOYEE_ACCESS_ROLES);
      const password = parseTemporaryPassword(input.temporaryPassword);
      const username = requiredUsername(institutionalId, 'institutionalId');
      const passwordHash = await hashPassword(password);
      access = {
        role,
        username,
        email: email ?? `${username}@${SYNTHETIC_EMAIL_DOMAIN}`,
        passwordHash,
      };
    }

    const department = await this.pool.query('SELECT 1 FROM departments WHERE id = $1', [
      departmentId,
    ]);
    if (!department.rowCount) {
      throw badRequest('La unidad organizacional indicada no existe', 'DEPARTMENT_NOT_FOUND');
    }
    if (userId) {
      const user = await this.pool.query('SELECT 1 FROM users WHERE id = $1', [userId]);
      if (!user.rowCount) {
        throw badRequest('El usuario indicado no existe', 'USER_NOT_FOUND');
      }
    }

    try {
      const id = await withTransaction(this.pool, async (client) => {
        let linkedUserId = userId;
        let createdUserId: string | null = null;
        if (access) {
          const existingEmail = await client.query(
            'SELECT 1 FROM users WHERE lower(email) = lower($1)',
            [access.email],
          );
          if (existingEmail.rowCount && existingEmail.rowCount > 0) {
            throw conflict('Ya existe un usuario con ese correo electrónico', 'EMAIL_EXISTS');
          }
          const existingUsername = await client.query(
            'SELECT 1 FROM users WHERE lower(username) = lower($1)',
            [access.username],
          );
          if (existingUsername.rowCount && existingUsername.rowCount > 0) {
            throw conflict(
              'Ya existe un usuario con ese identificador institucional como nombre de usuario',
              'USERNAME_EXISTS',
            );
          }
          const roleRow = await client.query<{ id: string }>(
            'SELECT id FROM roles WHERE code = $1',
            [access.role],
          );
          const roleId = roleRow.rows[0]?.id;
          if (!roleId) {
            throw new Error(`No existe el rol ${access.role}`);
          }
          const insertedUser = await client.query<{ id: string }>(
            `INSERT INTO users (
               email, username, first_name, last_name, password_hash, created_by, updated_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, $6)
             RETURNING id`,
            [access.email, access.username, firstName, lastName, access.passwordHash, actorUserId],
          );
          createdUserId = insertedUser.rows[0]?.id ?? null;
          if (!createdUserId) {
            throw new Error('No se pudo crear el usuario del funcionario');
          }
          await client.query(
            'INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES ($1, $2, $3)',
            [createdUserId, roleId, actorUserId],
          );
          linkedUserId = createdUserId;
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO employees (
             user_id, institutional_id, ci, first_name, last_name, email, phone,
             department_id, position, hire_date, recognized_seniority_date,
             employment_status, labor_relation_type, item_number, eventual_months,
             contract_relation_type, created_by, updated_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)
           RETURNING id`,
          [
            linkedUserId,
            institutionalId,
            ci,
            firstName,
            lastName,
            email,
            phone,
            departmentId,
            position,
            hireDate,
            recognizedSeniorityDate,
            employmentStatus,
            laborRelation.laborRelationType,
            laborRelation.itemNumber,
            laborRelation.eventualMonths,
            laborRelation.contractRelationType,
            actorUserId,
          ],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear el funcionario');
        }
        await client.query(
          `INSERT INTO employment_records (
             employee_id, effective_date, employment_status, department_id,
             position, recognized_seniority_date, labor_relation_type, item_number,
             eventual_months, contract_relation_type, notes, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            newId,
            hireDate,
            employmentStatus,
            departmentId,
            position,
            recognizedSeniorityDate,
            laborRelation.laborRelationType,
            laborRelation.itemNumber,
            laborRelation.eventualMonths,
            laborRelation.contractRelationType,
            'Registro inicial',
            actorUserId,
          ],
        );
        if (access && createdUserId) {
          await recordAudit(client, {
            actorUserId,
            action: 'user.create',
            entityType: 'user',
            entityId: createdUserId,
            outcome: 'SUCCESS',
            detail: {
              roles: [access.role],
              username: access.username,
              source: 'employee.create',
            },
          });
        }
        await recordAudit(client, {
          actorUserId,
          action: 'employee.create',
          entityType: 'employee',
          entityId: newId,
          outcome: 'SUCCESS',
          detail: {
            fields: ['institutionalId', 'ci', 'departmentId', 'position', 'laborRelationType'],
            laborRelationType: laborRelation.laborRelationType,
            userIdLinked: linkedUserId !== null,
            ...(access ? { accessRole: access.role, username: access.username } : {}),
          },
        });
        return newId;
      });
      return this.getById(id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const constraint = uniqueViolationConstraint(error);
        if (constraint === 'users_username_lower_uidx') {
          throw conflict(
            'Ya existe un usuario con ese identificador institucional como nombre de usuario',
            'USERNAME_EXISTS',
          );
        }
        if (constraint === 'users_email_lower_uidx') {
          throw conflict('Ya existe un usuario con ese correo electrónico', 'EMAIL_EXISTS');
        }
        throw conflict(
          'Ya existe un funcionario con ese identificador institucional o usuario vinculado',
          'EMPLOYEE_EXISTS',
        );
      }
      throw error;
    }
  }

  async update(actorUserId: string, id: string, body: unknown): Promise<Employee> {
    const input = requireObject(body);
    const current = await this.getById(id);

    const ci = input.ci !== undefined ? requiredCi(input.ci, 'ci') : undefined;
    const firstName =
      input.firstName !== undefined
        ? requiredPersonName(input.firstName, 'firstName')
        : undefined;
    const lastName =
      input.lastName !== undefined
        ? requiredPersonName(input.lastName, 'lastName')
        : undefined;
    const email = input.email !== undefined ? optionalEmail(input.email, 'email') : undefined;
    const phone =
      input.phone !== undefined ? optionalPhone(input.phone, 'phone') : undefined;
    const departmentId =
      input.departmentId !== undefined
        ? requiredUuid(input.departmentId, 'departmentId')
        : undefined;
    const position =
      input.position !== undefined
        ? requiredString(input.position, 'position', { max: 150 })
        : undefined;
    const hireDate =
      input.hireDate !== undefined ? requiredDate(input.hireDate, 'hireDate') : undefined;
    const recognizedSeniorityDate =
      input.recognizedSeniorityDate !== undefined
        ? requiredDate(input.recognizedSeniorityDate, 'recognizedSeniorityDate')
        : undefined;
    if (recognizedSeniorityDate !== undefined && recognizedSeniorityDate >= todayIsoLocal()) {
      throw badRequest(
        'La fecha reconocida de antigüedad debe ser anterior al día de hoy',
        'INVALID_SENIORITY_DATE',
      );
    }
    const employmentStatus =
      input.employmentStatus !== undefined
        ? requiredEnum(input.employmentStatus, 'employmentStatus', EMPLOYMENT_STATUSES)
        : undefined;
    const laborRelationProvided = hasLaborRelationInput(input);
    const laborRelation = laborRelationProvided
      ? parseLaborRelationFields(input, current)
      : undefined;

    if (
      ci === undefined &&
      firstName === undefined &&
      lastName === undefined &&
      email === undefined &&
      phone === undefined &&
      departmentId === undefined &&
      position === undefined &&
      hireDate === undefined &&
      recognizedSeniorityDate === undefined &&
      employmentStatus === undefined &&
      !laborRelationProvided
    ) {
      throw badRequest('Debe indicar al menos un campo a actualizar');
    }
    if (departmentId !== undefined) {
      const department = await this.pool.query('SELECT 1 FROM departments WHERE id = $1', [
        departmentId,
      ]);
      if (!department.rowCount) {
        throw badRequest('La unidad organizacional indicada no existe', 'DEPARTMENT_NOT_FOUND');
      }
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    const changedFields: string[] = [];
    let index = 1;
    const addChange = (column: string, value: unknown, currentValue: unknown, field: string) => {
      if (value !== undefined && value !== currentValue) {
        sets.push(`${column} = $${index++}`);
        params.push(value);
        changedFields.push(field);
      }
    };

    addChange('ci', ci, current.ci, 'ci');
    addChange('first_name', firstName, current.firstName, 'firstName');
    addChange('last_name', lastName, current.lastName, 'lastName');
    addChange('email', email, current.email ?? null, 'email');
    addChange('phone', phone, current.phone ?? null, 'phone');
    addChange('department_id', departmentId, current.departmentId, 'departmentId');
    addChange('position', position, current.position, 'position');
    addChange('hire_date', hireDate, current.hireDate, 'hireDate');
    addChange(
      'recognized_seniority_date',
      recognizedSeniorityDate,
      current.recognizedSeniorityDate,
      'recognizedSeniorityDate',
    );
    addChange('employment_status', employmentStatus, current.employmentStatus, 'employmentStatus');
    if (laborRelation) {
      addChange(
        'labor_relation_type',
        laborRelation.laborRelationType,
        current.laborRelationType,
        'laborRelationType',
      );
      addChange('item_number', laborRelation.itemNumber, current.itemNumber, 'itemNumber');
      addChange(
        'eventual_months',
        laborRelation.eventualMonths,
        current.eventualMonths,
        'eventualMonths',
      );
      addChange(
        'contract_relation_type',
        laborRelation.contractRelationType,
        current.contractRelationType,
        'contractRelationType',
      );
    }

    if (changedFields.length === 0) {
      return current;
    }

    const nextDepartmentId = departmentId ?? current.departmentId;
    const nextPosition = position ?? current.position;
    const nextRecognized = recognizedSeniorityDate ?? current.recognizedSeniorityDate;
    const nextStatus = employmentStatus ?? current.employmentStatus;
    const nextLaborRelation = laborRelation ?? {
      laborRelationType: current.laborRelationType,
      itemNumber: current.itemNumber,
      eventualMonths: current.eventualMonths,
      contractRelationType: current.contractRelationType,
    };
    const createsHistory =
      changedFields.includes('departmentId') ||
      changedFields.includes('position') ||
      changedFields.includes('recognizedSeniorityDate') ||
      changedFields.includes('employmentStatus') ||
      changedFields.includes('laborRelationType') ||
      changedFields.includes('itemNumber') ||
      changedFields.includes('eventualMonths') ||
      changedFields.includes('contractRelationType');

    await withTransaction(this.pool, async (client) => {
      sets.push(`updated_by = $${index++}`);
      params.push(actorUserId);
      sets.push('updated_at = now()');
      params.push(id);
      await client.query(`UPDATE employees SET ${sets.join(', ')} WHERE id = $${index}`, params);

      if (createsHistory) {
        await client.query(
          `INSERT INTO employment_records (
             employee_id, effective_date, employment_status, department_id,
             position, recognized_seniority_date, labor_relation_type, item_number,
             eventual_months, contract_relation_type, notes, created_by
           )
           VALUES ($1, CURRENT_DATE, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            id,
            nextStatus,
            nextDepartmentId,
            nextPosition,
            nextRecognized,
            nextLaborRelation.laborRelationType,
            nextLaborRelation.itemNumber,
            nextLaborRelation.eventualMonths,
            nextLaborRelation.contractRelationType,
            'Actualización administrativa',
            actorUserId,
          ],
        );
      }
      await recordAudit(client, {
        actorUserId,
        action: 'employee.update',
        entityType: 'employee',
        entityId: id,
        outcome: 'SUCCESS',
        detail: { fields: changedFields },
      });
    });

    return this.getById(id);
  }

  async getHistory(employeeId: string): Promise<EmploymentRecord[]> {
    await this.getById(employeeId);
    const result = await this.pool.query<EmploymentRecordRow>(
      `SELECT
         er.id,
         er.employee_id,
         to_char(er.effective_date, 'YYYY-MM-DD') AS effective_date,
         er.employment_status,
         er.department_id,
         d.name AS department_name,
         er.position,
         to_char(er.recognized_seniority_date, 'YYYY-MM-DD') AS recognized_seniority_date,
         er.labor_relation_type,
         er.item_number,
         er.eventual_months,
         er.contract_relation_type,
         er.notes,
         er.created_at,
         er.created_by
       FROM employment_records er
       JOIN departments d ON d.id = er.department_id
       WHERE er.employee_id = $1
       ORDER BY er.effective_date DESC, er.created_at DESC`,
      [employeeId],
    );
    return result.rows.map(mapRecord);
  }

  async listSupervisors(employeeId: string): Promise<SupervisorAssignment[]> {
    await this.getById(employeeId);
    const result = await this.pool.query<SupervisorAssignmentRow>(
      `${ASSIGNMENT_SELECT}
       WHERE es.employee_id = $1
       ORDER BY es.valid_from DESC, es.created_at DESC`,
      [employeeId],
    );
    return result.rows.map(mapAssignment);
  }

  async assignSupervisor(
    actorUserId: string,
    employeeId: string,
    body: unknown,
  ): Promise<SupervisorAssignment> {
    const input = requireObject(body);
    const supervisorId = requiredUuid(input.supervisorId, 'supervisorId');
    const validFrom = requiredDate(input.validFrom, 'validFrom');
    const validTo = optionalDate(input.validTo, 'validTo') ?? null;
    const notes = optionalString(input.notes, 'notes', { max: 500 }) ?? null;

    if (validTo !== null && validTo < validFrom) {
      throw badRequest('validTo no puede ser anterior a validFrom');
    }
    await this.getById(employeeId);
    if (employeeId === supervisorId) {
      throw badRequest('Un funcionario no puede ser su propio superior', 'SELF_SUPERVISION');
    }
    const supervisor = await queryOne<{ id: string; employment_status: EmploymentStatus }>(
      this.pool,
      'SELECT id, employment_status FROM employees WHERE id = $1',
      [supervisorId],
    );
    if (!supervisor) {
      throw badRequest('El superior indicado no existe', 'SUPERVISOR_NOT_FOUND');
    }
    if (supervisor.employment_status !== 'ACTIVO') {
      throw badRequest('El superior indicado no está activo', 'SUPERVISOR_INACTIVE');
    }

    const overlap = await this.pool.query(
      `SELECT 1 FROM employee_supervisors
       WHERE employee_id = $1
         AND daterange(valid_from, valid_to, '[]') && daterange($2::date, $3::date, '[]')
       LIMIT 1`,
      [employeeId, validFrom, validTo],
    );
    if (overlap.rowCount && overlap.rowCount > 0) {
      throw conflict(
        'Ya existe una asignación de superior que se superpone con ese rango de fechas',
        'SUPERVISOR_OVERLAP',
      );
    }

    try {
      const id = await withTransaction(this.pool, async (client) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO employee_supervisors (
             employee_id, supervisor_id, valid_from, valid_to, notes, created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [employeeId, supervisorId, validFrom, validTo, notes, actorUserId],
        );
        const newId = inserted.rows[0]?.id;
        if (!newId) {
          throw new Error('No se pudo crear la asignación de superior');
        }
        await recordAudit(client, {
          actorUserId,
          action: 'employee.supervisor.assign',
          entityType: 'employee',
          entityId: employeeId,
          outcome: 'SUCCESS',
          detail: { supervisorId, validFrom, validTo },
        });
        return newId;
      });
      const row = await queryOne<SupervisorAssignmentRow>(
        this.pool,
        `${ASSIGNMENT_SELECT} WHERE es.id = $1`,
        [id],
      );
      if (!row) {
        throw new Error('Asignación recién creada no encontrada');
      }
      return mapAssignment(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict(
          'Ya existe una asignación de superior que se superpone con ese rango de fechas',
          'SUPERVISOR_OVERLAP',
        );
      }
      throw error;
    }
  }

  async updateSupervisorAssignment(
    actorUserId: string,
    employeeId: string,
    assignmentId: string,
    body: unknown,
  ): Promise<SupervisorAssignment> {
    const input = requireObject(body);
    if (!('validTo' in input)) {
      throw badRequest('El campo validTo es obligatorio (puede ser null)');
    }
    const validTo = optionalDate(input.validTo, 'validTo');
    if (validTo === undefined) {
      throw badRequest('El campo validTo es obligatorio (puede ser null)');
    }
    const notes =
      input.notes !== undefined ? optionalString(input.notes, 'notes', { max: 500 }) : undefined;

    const existing = await queryOne<{ id: string; valid_from: string }>(
      this.pool,
      `SELECT id, to_char(valid_from, 'YYYY-MM-DD') AS valid_from
       FROM employee_supervisors
       WHERE id = $1 AND employee_id = $2`,
      [assignmentId, employeeId],
    );
    if (!existing) {
      throw notFound('Asignación de superior no encontrada', 'SUPERVISOR_ASSIGNMENT_NOT_FOUND');
    }
    if (validTo !== null && validTo < existing.valid_from) {
      throw badRequest('validTo no puede ser anterior a validFrom');
    }

    const overlap = await this.pool.query(
      `SELECT 1 FROM employee_supervisors
       WHERE employee_id = $1
         AND id <> $4
         AND daterange(valid_from, valid_to, '[]') && daterange($2::date, $3::date, '[]')
       LIMIT 1`,
      [employeeId, existing.valid_from, validTo, assignmentId],
    );
    if (overlap.rowCount && overlap.rowCount > 0) {
      throw conflict(
        'La nueva vigencia se superpone con otra asignación de superior',
        'SUPERVISOR_OVERLAP',
      );
    }

    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE employee_supervisors
         SET valid_to = $3,
             notes = COALESCE($4, notes)
         WHERE id = $1 AND employee_id = $2`,
        [assignmentId, employeeId, validTo, notes ?? null],
      );
      await recordAudit(client, {
        actorUserId,
        action: 'employee.supervisor.update',
        entityType: 'employee',
        entityId: employeeId,
        outcome: 'SUCCESS',
        detail: { assignmentId, validTo },
      });
    });

    const row = await queryOne<SupervisorAssignmentRow>(
      this.pool,
      `${ASSIGNMENT_SELECT} WHERE es.id = $1`,
      [assignmentId],
    );
    if (!row) {
      throw notFound('Asignación de superior no encontrada', 'SUPERVISOR_ASSIGNMENT_NOT_FOUND');
    }
    return mapAssignment(row);
  }
}
