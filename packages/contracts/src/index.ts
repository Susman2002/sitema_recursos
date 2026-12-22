/**
 * Contratos HTTP compartidos entre la API Express y la aplicación Angular.
 * Cualquier cambio aquí debe reflejarse en docs/api/.
 */

export type DatabaseStatus = 'up' | 'down' | 'not_configured';

export type HealthStatus = 'ok' | 'degraded';

export interface HealthResponse {
  status: HealthStatus;
  service: 'rrhh-api';
  timestamp: string;
  database: {
    status: DatabaseStatus;
  };
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

/* -------------------------------------------------------------------------- */
/* Etapa 2: identidad, roles, permisos y estructura organizacional             */
/* -------------------------------------------------------------------------- */

export type RoleCode = 'ADMIN' | 'RRHH' | 'APROBADOR' | 'FUNCIONARIO';

export const ROLE_CODES: readonly RoleCode[] = ['ADMIN', 'RRHH', 'APROBADOR', 'FUNCIONARIO'];

export type PermissionCode =
  | 'users.manage'
  | 'audit.read'
  | 'departments.read'
  | 'departments.write'
  | 'employees.read'
  | 'employees.write'
  | 'employees.read.scope'
  | 'hierarchy.write';

export interface RoleSummary {
  id: string;
  code: RoleCode;
  name: string;
  description: string | null;
}

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  roles: RoleCode[];
  permissions: PermissionCode[];
  employeeId: string | null;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: AuthUser;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface UserSummary {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  active: boolean;
  roles: RoleCode[];
  employeeId: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserRequest {
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  roles: RoleCode[];
}

export interface UpdateUserRequest {
  firstName?: string;
  lastName?: string;
  active?: boolean;
  roles?: RoleCode[];
}

export interface Department {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDepartmentRequest {
  code: string;
  name: string;
  parentId?: string | null;
}

export interface UpdateDepartmentRequest {
  code?: string;
  name?: string;
  parentId?: string | null;
  active?: boolean;
}

export type EmploymentStatus = 'ACTIVO' | 'INACTIVO';

export interface SupervisorAssignment {
  id: string;
  employeeId: string;
  supervisorId: string;
  supervisorName: string;
  validFrom: string;
  validTo: string | null;
  notes: string | null;
  createdAt: string;
}

export interface Employee {
  id: string;
  userId: string | null;
  institutionalId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  departmentId: string;
  departmentName: string;
  position: string;
  hireDate: string;
  recognizedSeniorityDate: string;
  employmentStatus: EmploymentStatus;
  currentSupervisor: SupervisorAssignment | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateEmployeeRequest {
  institutionalId: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  departmentId: string;
  position: string;
  hireDate: string;
  recognizedSeniorityDate: string;
  employmentStatus?: EmploymentStatus;
  userId?: string | null;
}

export interface UpdateEmployeeRequest {
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  departmentId?: string;
  position?: string;
  hireDate?: string;
  recognizedSeniorityDate?: string;
  employmentStatus?: EmploymentStatus;
}

export interface CreateSupervisorAssignmentRequest {
  supervisorId: string;
  validFrom: string;
  validTo?: string | null;
  notes?: string | null;
}

export interface UpdateSupervisorAssignmentRequest {
  validTo: string | null;
  notes?: string | null;
}

export interface EmploymentRecord {
  id: string;
  employeeId: string;
  effectiveDate: string;
  employmentStatus: EmploymentStatus;
  departmentId: string;
  departmentName: string;
  position: string;
  recognizedSeniorityDate: string;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
}

export type AuditOutcome = 'SUCCESS' | 'FAILURE' | 'DENIED';

export interface AuditLogEntry {
  id: number;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  outcome: AuditOutcome;
  detail: Record<string, unknown> | null;
  createdAt: string;
}
