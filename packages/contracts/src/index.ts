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

/** Roles que pueden asignarse al crear el acceso de un funcionario (nunca ADMIN). */
export type EmployeeAccessRole = Exclude<RoleCode, 'ADMIN'>;

export const EMPLOYEE_ACCESS_ROLES: readonly EmployeeAccessRole[] = [
  'RRHH',
  'APROBADOR',
  'FUNCIONARIO',
];

export type PermissionCode =
  | 'users.manage'
  | 'audit.read'
  | 'departments.read'
  | 'departments.write'
  | 'employees.read'
  | 'employees.write'
  | 'employees.read.scope'
  | 'hierarchy.write'
  | 'schedules.read'
  | 'schedules.write'
  | 'vacation-rules.read'
  | 'vacation-rules.write'
  | 'calendar.read'
  | 'calendar.write'
  | 'initial-balances.read'
  | 'initial-balances.write'
  | 'vacation-balances.read'
  | 'vacation-balances.adjust'
  | 'vacation-balances.carryover'
  | 'vacation-requests.write'
  | 'vacation-requests.approve'
  | 'vacation-requests.consolidate';

export interface RoleSummary {
  id: string;
  code: RoleCode;
  name: string;
  description: string | null;
}

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  roles: RoleCode[];
  permissions: PermissionCode[];
  employeeId: string | null;
}

export interface LoginRequest {
  username: string;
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
  username: string;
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
  username?: string;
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

export type LaborRelationType = 'ITEM' | 'EVENTUAL' | 'CONTRATO';

export const LABOR_RELATION_TYPES: readonly LaborRelationType[] = [
  'ITEM',
  'EVENTUAL',
  'CONTRATO',
];

export type ContractRelationType = 'ESTATUTARIA' | 'ADMINISTRATIVA_CIVIL';

export const CONTRACT_RELATION_TYPES: readonly ContractRelationType[] = [
  'ESTATUTARIA',
  'ADMINISTRATIVA_CIVIL',
];

/**
 * Relación laboral del funcionario.
 * - ITEM: itemNumber entero positivo.
 * - EVENTUAL: eventualMonths entero entre 1 y 11.
 * - CONTRATO: contractRelationType ESTATUTARIA o ADMINISTRATIVA_CIVIL.
 */
export interface LaborRelationInfo {
  laborRelationType: LaborRelationType | null;
  itemNumber: number | null;
  eventualMonths: number | null;
  contractRelationType: ContractRelationType | null;
}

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

export interface Employee extends LaborRelationInfo {
  id: string;
  userId: string | null;
  institutionalId: string;
  ci: string | null;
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
  /** CI: 6 a 10 caracteres, solo números con letras opcionales únicamente al final. */
  ci: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  departmentId: string;
  position: string;
  /** Dato administrativo legado; si se omite se inicializa con recognizedSeniorityDate. */
  hireDate?: string;
  recognizedSeniorityDate: string;
  employmentStatus?: EmploymentStatus;
  laborRelationType: LaborRelationType;
  itemNumber?: number | null;
  eventualMonths?: number | null;
  contractRelationType?: ContractRelationType | null;
  userId?: string | null;
  /** Rol inicial del acceso; debe enviarse junto con temporaryPassword. */
  role?: EmployeeAccessRole;
  /** Contraseña temporal inicial; el login usa institutionalId en minúsculas como username. */
  temporaryPassword?: string;
}

export interface UpdateEmployeeRequest {
  ci?: string;
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  departmentId?: string;
  position?: string;
  hireDate?: string;
  recognizedSeniorityDate?: string;
  employmentStatus?: EmploymentStatus;
  laborRelationType?: LaborRelationType | null;
  itemNumber?: number | null;
  eventualMonths?: number | null;
  contractRelationType?: ContractRelationType | null;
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

export interface EmploymentRecord extends LaborRelationInfo {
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

/* -------------------------------------------------------------------------- */
/* Etapa 3: horarios, CAS, reglas de vacaciones, calendario y saldos iniciales */
/* -------------------------------------------------------------------------- */

export type ScheduleType = 'CONTINUO' | 'DISCONTINUO' | 'LACTANCIA' | 'ESTUDIANTIL_DOCENCIA';

export const SCHEDULE_TYPES: readonly ScheduleType[] = [
  'CONTINUO',
  'DISCONTINUO',
  'LACTANCIA',
  'ESTUDIANTIL_DOCENCIA',
];

export type ScheduleSegmentType = 'JORNADA' | 'CLASES' | 'DESCANSO';

export const SCHEDULE_SEGMENT_TYPES: readonly ScheduleSegmentType[] = [
  'JORNADA',
  'CLASES',
  'DESCANSO',
];

export interface ScheduleSegment {
  id: string;
  scheduleId: string;
  segmentType: ScheduleSegmentType;
  label: string;
  startTime: string;
  endTime: string;
  sortOrder: number;
  durationMinutes: number;
}

export interface WorkSchedule {
  id: string;
  code: string;
  name: string;
  scheduleType: ScheduleType;
  description: string | null;
  breakMinutes: number | null;
  classMinutes: number | null;
  replacementMinutes: number | null;
  markToleranceMinutes: number | null;
  active: boolean;
  workMinutes: number;
  halfDayMinutes: number | null;
  halfDayEnabled: boolean;
  halfDayReason: string | null;
  segments: ScheduleSegment[];
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleSegmentInput {
  segmentType: ScheduleSegmentType;
  label?: string;
  startTime: string;
  endTime: string;
}

export interface CreateScheduleRequest {
  code: string;
  name: string;
  scheduleType: ScheduleType;
  description?: string | null;
  breakMinutes?: number | null;
  classMinutes?: number | null;
  replacementMinutes?: number | null;
  markToleranceMinutes?: number | null;
  active?: boolean;
  segments: ScheduleSegmentInput[];
}

export interface UpdateScheduleRequest {
  name?: string;
  description?: string | null;
  scheduleType?: ScheduleType;
  breakMinutes?: number | null;
  classMinutes?: number | null;
  replacementMinutes?: number | null;
  markToleranceMinutes?: number | null;
  active?: boolean;
  segments?: ScheduleSegmentInput[];
}

export interface EmployeeScheduleAssignment {
  id: string;
  employeeId: string;
  employeeName: string;
  institutionalId: string;
  scheduleId: string;
  scheduleCode: string;
  scheduleName: string;
  scheduleType: ScheduleType;
  validFrom: string;
  validTo: string | null;
  notes: string | null;
  createdAt: string;
}

export interface CreateScheduleAssignmentRequest {
  scheduleId: string;
  validFrom: string;
  validTo?: string | null;
  notes?: string | null;
  /** Si es true, cierra las asignaciones anteriores el día previo a validFrom dentro de la misma transacción. */
  replaceOverlapping?: boolean;
}

export interface UpdateScheduleAssignmentRequest {
  validTo?: string | null;
  notes?: string | null;
}

export type CasTierStatus = 'VIGENTE' | 'FINALIZADO';

export interface CasRecord {
  id: string;
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  recognizedSeniorityDate: string;
  effectiveDate: string;
  endDate: string | null;
  asOfDate: string;
  completedYears: number;
  minYears: number;
  maxYears: number | null;
  tierLabel: string;
  annualDays: string;
  status: CasTierStatus;
  versionId: string;
  versionNumber: number;
  ruleStatus: VacationRuleStatus;
  warnings: string[];
}

export type VacationRuleStatus = 'PENDING_RRHH' | 'CONFIRMED';

export interface VacationEntitlementRange {
  id: string;
  minYears: number;
  maxYears: number | null;
  annualDays: string;
}

export interface VacationEntitlementVersion {
  id: string;
  versionNumber: number;
  effectiveFrom: string;
  status: VacationRuleStatus;
  sourceReference: string;
  notes: string | null;
  createdAt: string;
  ranges: VacationEntitlementRange[];
}

export interface EntitlementRangeInput {
  minYears: number;
  maxYears?: number | null;
  annualDays: string | number;
}

export interface CreateEntitlementVersionRequest {
  effectiveFrom: string;
  sourceReference: string;
  notes?: string | null;
  ranges: EntitlementRangeInput[];
}

export interface EvaluateEntitlementRequest {
  employeeId?: string;
  recognizedSeniorityDate?: string;
  asOfDate?: string;
}

export interface EntitlementEvaluation {
  asOfDate: string;
  recognizedSeniorityDate: string;
  completedYears: number;
  entitlementDays: string | null;
  versionId: string | null;
  versionNumber: number | null;
  ruleStatus: VacationRuleStatus | null;
  pendingReason: string | null;
  warnings: string[];
}

export interface VacationAccrualRate {
  annualEntitlementDays: string;
  dailyRate: string;
}

export interface AccrualRateInput {
  annualEntitlementDays: string | number;
  dailyRate: string | number;
}

export interface VacationAccrualVersion {
  id: string;
  versionNumber: number;
  effectiveFrom: string;
  status: 'PENDING_RRHH';
  sourceReference: string;
  notes: string | null;
  createdAt: string;
  rates: VacationAccrualRate[];
}

export interface CreateAccrualVersionRequest {
  effectiveFrom: string;
  sourceReference: string;
  notes?: string | null;
  rates: AccrualRateInput[];
}

export interface AccrualRulesOverview {
  engineEnabled: false;
  enginePendingReason: string;
  precisionNote: string;
  warnings: string[];
  versions: VacationAccrualVersion[];
}

export type HolidayPolicy = 'EXCLUIR' | 'BLOQUEAR';

export const HOLIDAY_POLICIES: readonly HolidayPolicy[] = ['EXCLUIR', 'BLOQUEAR'];

export interface WorkCalendarYear {
  id: string;
  year: number;
  name: string;
  notes: string | null;
  active: boolean;
  holidaysCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCalendarYearRequest {
  year: number;
  name?: string;
  notes?: string | null;
  active?: boolean;
}

export interface UpdateCalendarYearRequest {
  name?: string;
  notes?: string | null;
  active?: boolean;
}

export interface Holiday {
  id: string;
  calendarYearId: string;
  year: number;
  date: string;
  name: string;
  isOfficial: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateHolidayRequest {
  year: number;
  date: string;
  name: string;
  isOfficial?: boolean;
  notes?: string | null;
}

export interface UpdateHolidayRequest {
  date?: string;
  name?: string;
  isOfficial?: boolean;
  notes?: string | null;
}

export interface HolidayImportItem {
  date: string;
  name: string;
  isOfficial?: boolean;
}

export interface ImportHolidaysRequest {
  year: number;
  sourceReference: string;
  replaceExisting?: boolean;
  holidays: HolidayImportItem[];
}

export interface CalendarDay {
  date: string;
  year: number;
  calendarYearExists: boolean;
  dayOfWeek: number;
  isWeekend: boolean;
  isHoliday: boolean;
  holiday: Holiday | null;
  isBusinessDay: boolean;
  warning: string | null;
}

export type CalendarRequestType = 'PERMISO' | 'VACACION';

export const CALENDAR_REQUEST_TYPES: readonly CalendarRequestType[] = ['PERMISO', 'VACACION'];

export interface CalendarRangeIssue {
  code: string;
  message: string;
  date?: string;
}

export interface CalendarRangeHoliday {
  date: string;
  name: string;
  isOfficial: boolean;
}

export interface CalendarRangeCheck {
  startDate: string;
  endDate: string;
  requestType: CalendarRequestType;
  valid: boolean;
  totalCalendarDays: number;
  weekdays: number;
  holidayWeekdays: number;
  holidays: CalendarRangeHoliday[];
  effectiveDays: number;
  policy: HolidayPolicy | null;
  policyApplied: 'NOT_APPLICABLE' | 'EXCLUIR' | 'BLOQUEAR' | 'UNDEFINED';
  errors: CalendarRangeIssue[];
}

export interface CalendarSettings {
  holidayInVacationRangePolicy: HolidayPolicy | null;
  holidayPolicyPending: boolean;
  accrualEngineEnabled: false;
  updatedAt: string | null;
  notes: string[];
}

export interface UpdateCalendarSettingsRequest {
  holidayInVacationRangePolicy: HolidayPolicy | null;
}

export const INITIAL_BALANCE_FORMAT = 'TECHNICAL_PROVISIONAL_V1' as const;
export const INITIAL_BALANCE_FILE_MAX_BYTES = 5 * 1024 * 1024;
export const INITIAL_BALANCE_XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' as const;
export const INITIAL_BALANCE_CSV_MIME_TYPE = 'text/csv' as const;
export const INITIAL_BALANCE_FILE_MIME_TYPES = [
  INITIAL_BALANCE_XLSX_MIME_TYPE,
  INITIAL_BALANCE_CSV_MIME_TYPE,
  'application/csv',
  'application/vnd.ms-excel',
] as const;

export interface InitialBalanceRowInput {
  institutionalId: string;
  balanceDays: string | number;
  carriedOverDays: string | number;
  evidenceReference: string;
  notes?: string | null;
  departmentCode?: string | null;
  departmentName?: string | null;
}

export interface InitialBalanceImportRequest {
  year: number;
  sourceReference: string;
  authorizationReference?: string;
  notes?: string | null;
  rows: InitialBalanceRowInput[];
}

export interface InitialBalanceIssue {
  rowIndex: number | null;
  institutionalId: string | null;
  field: string | null;
  code: string;
  message: string;
}

export interface InitialBalancePreviewRow {
  rowIndex: number;
  institutionalId: string;
  employeeId: string | null;
  employeeName: string | null;
  employmentStatus: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  reportedDepartmentCode: string | null;
  reportedDepartmentName: string | null;
  balanceDays: string | null;
  carriedOverDays: string | null;
  evidenceReference: string | null;
  notes: string | null;
  valid: boolean;
}

export interface InitialBalancePreview {
  format: typeof INITIAL_BALANCE_FORMAT;
  formatPending: true;
  year: number;
  sourceReference: string;
  authorizationReferencePresent: boolean;
  valid: boolean;
  rowCount: number;
  validRowCount: number;
  totalBalanceDays: string;
  totalCarriedOverDays: string;
  computedNewDays: string;
  errors: InitialBalanceIssue[];
  rows: InitialBalancePreviewRow[];
  warnings: string[];
}

export interface InitialBalance {
  id: string;
  importId: string;
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  year: number;
  balanceDays: string;
  carriedOverDays: string;
  evidenceReference: string;
  notes: string | null;
  createdAt: string;
}

export interface InitialBalanceImportSummary {
  id: string;
  year: number;
  format: string;
  sourceReference: string;
  authorizationReference: string;
  rowCount: number;
  totalBalanceDays: string;
  totalCarriedOverDays: string;
  importedBy: string;
  importedByName: string | null;
  importedAt: string;
}

export interface InitialBalanceCommitResult extends InitialBalanceImportSummary {
  rows: InitialBalance[];
}

export interface InitialBalanceOverview {
  year: number | null;
  imports: InitialBalanceImportSummary[];
  balances: InitialBalance[];
}

export interface InitialBalanceReconciliationRow {
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  balanceDays: string;
  carriedOverDays: string;
  ledgerDays: string;
  differenceDays: string;
  reconciled: boolean;
}

export interface InitialBalanceReconciliation {
  year: number;
  format: typeof INITIAL_BALANCE_FORMAT;
  formatPending: true;
  planillaTotalBalanceDays: string;
  planillaTotalCarriedOverDays: string;
  ledgerTotalDays: string;
  ledgerCarriedOverDays: string;
  ledgerNewDays: string;
  differenceDays: string;
  reconciled: boolean;
  importCount: number;
  balanceCount: number;
  imports: InitialBalanceImportSummary[];
  rows: InitialBalanceReconciliationRow[];
  warnings: string[];
}

/* -------------------------------------------------------------------------- */
/* Etapa 4: motor de saldos, devengamiento, reservas y solicitudes de vacación */
/* -------------------------------------------------------------------------- */

export type VacationLedgerMovementType =
  | 'SALDO_INICIAL'
  | 'ARRASTRE_INICIAL'
  | 'ARRASTRE'
  | 'DEVENGAMIENTO'
  | 'RESERVA'
  | 'LIBERACION_RESERVA'
  | 'CONSOLIDACION'
  | 'AJUSTE';

export const VACATION_LEDGER_MOVEMENT_TYPES: readonly VacationLedgerMovementType[] = [
  'SALDO_INICIAL',
  'ARRASTRE_INICIAL',
  'ARRASTRE',
  'DEVENGAMIENTO',
  'RESERVA',
  'LIBERACION_RESERVA',
  'CONSOLIDACION',
  'AJUSTE',
];

export type VacationRequestType =
  | 'PERMISO_CON_GOCE'
  | 'DOS_HORAS_ADMINISTRATIVAS'
  | 'VACACION_A_CUENTA'
  | 'VACACION_PROGRAMADA';

export const VACATION_REQUEST_TYPES: readonly VacationRequestType[] = [
  'PERMISO_CON_GOCE',
  'DOS_HORAS_ADMINISTRATIVAS',
  'VACACION_A_CUENTA',
  'VACACION_PROGRAMADA',
];

export type VacationDayPortion = 'DIA_COMPLETO' | 'MEDIO_DIA';

export const VACATION_DAY_PORTIONS: readonly VacationDayPortion[] = ['DIA_COMPLETO', 'MEDIO_DIA'];

export type TwoHoursDayMoment = 'INICIO_JORNADA' | 'MEDIO_JORNADA' | 'FINAL_JORNADA';

export const TWO_HOURS_DAY_MOMENTS: readonly TwoHoursDayMoment[] = [
  'INICIO_JORNADA',
  'MEDIO_JORNADA',
  'FINAL_JORNADA',
];

export type TwoHoursModality = 'NORMAL' | 'EMERGENCIA';

export const TWO_HOURS_MODALITIES: readonly TwoHoursModality[] = ['NORMAL', 'EMERGENCIA'];

export const TWO_HOURS_ALLOWED_MINUTES = [30, 60, 90, 120] as const;

export const PERMISO_CON_GOCE_ANNUAL_LIMIT_DAYS = '2' as const;
export const TWO_HOURS_MONTHLY_LIMIT_MINUTES = 120 as const;
export const REQUEST_ATTACHMENT_MAX_BYTES = 2_097_152 as const;
export const REQUEST_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
] as const;

export type VacationRequestStatus =
  | 'BORRADOR'
  | 'ELABORADO'
  | 'APROBADO'
  | 'RECHAZADO'
  | 'CONSOLIDADO'
  | 'RECHAZADO_RRHH';

export const VACATION_REQUEST_STATUSES: readonly VacationRequestStatus[] = [
  'BORRADOR',
  'ELABORADO',
  'APROBADO',
  'RECHAZADO',
  'CONSOLIDADO',
  'RECHAZADO_RRHH',
];

export const VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS = '5' as const;

export type VacationReservationStatus = 'ACTIVA' | 'LIBERADA' | 'CONSUMIDA';

export type ReprogrammingObligationStatus = 'PENDIENTE' | 'CUMPLIDA' | 'ANULADA';

export interface VacationBalanceSummary {
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  year: number;
  asOfDate: string;
  recognizedDays: string;
  reservedDays: string;
  consumedDays: string;
  availableDays: string;
  futureAccrualDays: string;
  accrualEngineEnabled: boolean;
  aCuentaUsedDays: string;
  aCuentaLimitDays: typeof VACATION_A_CUENTA_ANNUAL_LIMIT_DAYS;
  aCuentaAvailableDays: string;
  pendingReprogrammingObligations: number;
  ledgerMovementCount: number;
  warnings: string[];
}

export interface VacationLedgerMovement {
  id: number;
  employeeId: string;
  year: number;
  movementType: VacationLedgerMovementType;
  amountDays: string;
  reason: string;
  effectiveDate: string;
  occurredAt: string;
  actorUserId: string | null;
  actorName: string | null;
  actorKind: 'USUARIO' | 'SISTEMA';
  referenceType: string | null;
  referenceId: string | null;
  idempotencyKey: string;
  metadata: Record<string, unknown> | null;
}

export interface VacationReservation {
  id: string;
  requestId: string;
  employeeId: string;
  year: number;
  reservedDays: string;
  status: VacationReservationStatus;
  createdAt: string;
  createdBy: string;
  releasedAt: string | null;
  releasedBy: string | null;
  releaseReason: string | null;
  consumedAt: string | null;
  consumedBy: string | null;
}

export interface VacationReprogrammingObligation {
  id: string;
  requestId: string;
  reservationId: string;
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  year: number;
  days: string;
  origin: 'VACACION_A_CUENTA';
  status: ReprogrammingObligationStatus;
  createdAt: string;
  createdBy: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export interface VacationRequestAttachment {
  id: string;
  requestId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  createdBy: string;
}

export interface VacationRequestEmployeeHeader extends LaborRelationInfo {
  employeeId: string;
  /** Identificador institucional / usuario de acceso (no es el CI). */
  institutionalId: string;
  /** CI del funcionario; puede ser null en registros legados sin CI cargado. */
  ci: string | null;
  employeeName: string;
  departmentName: string;
  position: string;
}

export interface VacationRequest extends VacationRequestEmployeeHeader {
  id: string;
  vacationType: VacationRequestType;
  year: number;
  days: string | null;
  justification: string | null;
  startDate: string | null;
  endDate: string | null;
  portion: VacationDayPortion | null;
  minutes: number | null;
  dayMoment: TwoHoursDayMoment | null;
  firstMarkTime: string | null;
  secondMarkTime: string | null;
  modality: TwoHoursModality | null;
  ruleSnapshot: Record<string, unknown> | null;
  status: VacationRequestStatus;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  submittedAt: string | null;
  supervisorDecisionAt: string | null;
  supervisorDecisionBy: string | null;
  supervisorDecisionByName: string | null;
  supervisorDecisionReason: string | null;
  rrhhDecisionAt: string | null;
  rrhhDecisionBy: string | null;
  rrhhDecisionByName: string | null;
  rrhhDecisionReason: string | null;
  reservation: VacationReservation | null;
  reprogrammingObligation: VacationReprogrammingObligation | null;
  attachments: VacationRequestAttachment[];
  /** Correlativo anual NNNN/AAAA asignado al pasar a ELABORADO; null en borradores. */
  correlativoAnual: string | null;
  /** Token opaco de verificación QR (política TOKEN_ONLY); null en borradores. */
  qrToken: string | null;
}

/**
 * Resultado de la verificación pública de una boleta por token de QR.
 * Divulgación mínima: sin CI ni identificadores internos; los datos personales
 * se muestran solo bajo demanda al escanear el QR (pendiente #9).
 */
export interface VacationRequestVerification {
  correlativoAnual: string | null;
  vacationType: VacationRequestType;
  year: number;
  status: VacationRequestStatus;
  employeeName: string;
  departmentName: string;
  startDate: string | null;
  endDate: string | null;
  days: string | null;
  minutes: number | null;
  portion: VacationDayPortion | null;
  submittedAt: string | null;
  supervisorDecisionAt: string | null;
  supervisorDecisionByName: string | null;
  supervisorDecisionReason: string | null;
  rrhhDecisionAt: string | null;
  rrhhDecisionByName: string | null;
  rrhhDecisionReason: string | null;
}

export interface CreateVacationRequestInput {
  employeeId?: string;
  vacationType: VacationRequestType;
  year: number;
  days?: string | number;
  justification?: string;
  startDate?: string;
  endDate?: string;
  portion?: VacationDayPortion;
  minutes?: number;
  dayMoment?: TwoHoursDayMoment;
  firstMarkTime?: string;
  secondMarkTime?: string;
}

export interface UpdateVacationRequestInput {
  vacationType?: VacationRequestType;
  year?: number;
  days?: string | number;
  justification?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  portion?: VacationDayPortion | null;
  minutes?: number | null;
  dayMoment?: TwoHoursDayMoment | null;
  firstMarkTime?: string | null;
  secondMarkTime?: string | null;
}

export interface VacationRequestRules {
  permitAnnualLimitDays: string;
  twoHoursMonthlyLimitMinutes: number;
  twoHoursAllowedMinutes: number[];
  twoHoursMinimumAnticipationHours: number;
  aCuentaAnnualLimitDays: string;
  aCuentaMinimumAnticipationHours: number;
  markToleranceMinutes: number;
  attachmentMaxBytes: number;
  attachmentMimeTypes: string[];
  halfDayPendingScheduleTypes: ScheduleType[];
  holidayInVacationRangePolicy: HolidayPolicy | null;
  notes: string[];
}

export interface VacationRequestActiveBlock {
  requestId: string;
  vacationType: VacationRequestType;
  status: 'ELABORADO' | 'APROBADO';
  days: string | null;
  startDate: string | null;
  endDate: string | null;
  minutes: number | null;
  submittedAt: string | null;
}

export interface VacationRequestUsage {
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  year: number;
  month: string;
  permitUsedDays: string;
  permitLimitDays: string;
  permitAvailableDays: string;
  aCuentaUsedDays: string;
  aCuentaLimitDays: string;
  aCuentaAvailableDays: string;
  twoHoursUsedMinutes: number;
  twoHoursLimitMinutes: number;
  twoHoursAvailableMinutes: number;
  statusCounts: Record<VacationRequestStatus, number>;
  activeRequests: VacationRequestActiveBlock[];
}

export interface VacationRequestPreviewIssue {
  code: string;
  message: string;
  date?: string;
}

export interface VacationRequestPreview extends VacationRequestEmployeeHeader {
  vacationType: VacationRequestType;
  year: number;
  startDate: string | null;
  endDate: string | null;
  portion: VacationDayPortion | null;
  computedDays: string | null;
  minutes: number | null;
  dayMoment: TwoHoursDayMoment | null;
  firstMarkTime: string | null;
  secondMarkTime: string | null;
  modality: TwoHoursModality | null;
  justification: string | null;
  justificationRequired: boolean;
  attachmentRequired: boolean;
  markToleranceMinutes: number;
  holidayPolicy: HolidayPolicy | null;
  holidayPolicyApplied: 'NOT_APPLICABLE' | 'EXCLUIR' | 'BLOQUEAR' | 'UNDEFINED' | null;
  holidaysInRange: CalendarRangeHoliday[];
  blockingActiveRequest: VacationRequestActiveBlock | null;
  warnings: string[];
  valid: boolean;
  errors: VacationRequestPreviewIssue[];
}

export interface VacationRequestAttachmentContent {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  content: Uint8Array;
}

export interface VacationDecisionInput {
  reason?: string | null;
}

/* -------------------------------------------------------------------------- */
/* Etapa 6: flujo de aprobaciA3n, bandejas, reprogramaciones e historial       */
/* -------------------------------------------------------------------------- */

export type VacationRequestStatusActorKind = 'USUARIO' | 'SISTEMA';

export type VacationReprogrammingObligationStatus = ReprogrammingObligationStatus;

export interface VacationRequestStatusHistoryEntry {
  id: number;
  requestId: string;
  fromStatus: VacationRequestStatus | null;
  toStatus: VacationRequestStatus;
  actorUserId: string | null;
  actorName: string | null;
  actorKind: VacationRequestStatusActorKind;
  reason: string | null;
  changedAt: string;
  metadata: Record<string, unknown> | null;
}

export interface VacationRequestHistory {
  requestId: string;
  statusHistory: VacationRequestStatusHistoryEntry[];
  reservation: VacationReservation | null;
  reprogrammingObligation: VacationReprogrammingObligation | null;
  movements: VacationLedgerMovement[];
  balance: VacationBalanceSummary;
}

export type VacationReprogrammingStatus = 'PENDIENTE' | 'APROBADA' | 'RECHAZADA';

export const VACATION_REPROGRAMMING_STATUSES: readonly VacationReprogrammingStatus[] = [
  'PENDIENTE',
  'APROBADA',
  'RECHAZADA',
];

export type VacationProgrammingVersionSource = 'PROGRAMACION_ANTERIOR' | 'REPROGRAMACION';

export interface VacationReprogrammingRequest {
  id: string;
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  year: number;
  currentStartDate: string;
  currentEndDate: string;
  newStartDate: string;
  newEndDate: string;
  reason: string;
  relatedRequestId: string | null;
  relatedRequestType: VacationRequestType | null;
  relatedRequestStatus: VacationRequestStatus | null;
  relatedObligationStatus: ReprogrammingObligationStatus | null;
  status: VacationReprogrammingStatus;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  appliedVersionId: string | null;
  appliedVersionNumber: number | null;
}

export interface VacationProgrammingVersion {
  id: string;
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  year: number;
  versionNumber: number;
  startDate: string;
  endDate: string;
  source: VacationProgrammingVersionSource;
  reprogrammingRequestId: string | null;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
}

export interface VacationProgrammingOverview {
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  year: number;
  current: VacationProgrammingVersion | null;
  versions: VacationProgrammingVersion[];
}

export interface CreateVacationReprogrammingInput {
  year: number;
  currentStartDate: string;
  currentEndDate: string;
  newStartDate: string;
  newEndDate: string;
  reason: string;
  relatedRequestId?: string | null;
}

export interface VacationReprogrammingDecisionInput {
  reason?: string | null;
}

export interface AutoRejectRunResult {
  enabled: boolean;
  timeoutHours: number | null;
  cutoff: string | null;
  processedCount: number;
  processedRequestIds: string[];
  skippedReason: string | null;
}

export interface VacationBalanceAdjustmentInput {
  employeeId: string;
  year: number;
  days: string | number;
  reason: string;
  reference: string;
  effectiveDate?: string;
  idempotencyKey?: string;
}

export interface VacationBalanceAdjustment {
  id: string;
  employeeId: string;
  year: number;
  days: string;
  reason: string;
  reference: string;
  effectiveDate: string;
  idempotencyKey: string;
  createdBy: string;
  createdAt: string;
}

export interface VacationBalanceAdjustmentResult {
  adjustment: VacationBalanceAdjustment;
  movement: VacationLedgerMovement;
  balanceAfter: VacationBalanceSummary;
  idempotent: boolean;
}

export interface CreateVacationYearClosureInput {
  fromYear: number;
  toYear: number;
}

export interface VacationYearClosureRow {
  employeeId: string;
  institutionalId: string;
  employeeName: string;
  availableDays: string;
  carriedDays: string;
  outMovementId: number | null;
  inMovementId: number | null;
}

export interface VacationYearClosure {
  id: string;
  fromYear: number;
  toYear: number;
  closedBy: string;
  closedByName: string | null;
  closedAt: string;
  employeeCount: number;
  totalCarriedDays: string;
  rows: VacationYearClosureRow[];
  reused: boolean;
}

/* Generador nativo de códigos QR (SVG) usado por la web para las boletas. */
export * from './qr-svg.js';
