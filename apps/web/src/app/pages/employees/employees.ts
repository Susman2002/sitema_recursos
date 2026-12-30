import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  CONTRACT_RELATION_TYPES,
  EMPLOYEE_ACCESS_ROLES,
  LABOR_RELATION_TYPES,
} from '@rrhh/contracts';
import type {
  CasRecord,
  ContractRelationType,
  CreateEmployeeRequest,
  CreateScheduleAssignmentRequest,
  Department,
  Employee,
  EmployeeAccessRole,
  EmployeeScheduleAssignment,
  EmploymentRecord,
  EmploymentStatus,
  LaborRelationType,
  SupervisorAssignment,
  UpdateEmployeeRequest,
  WorkSchedule,
} from '@rrhh/contracts';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TagModule } from 'primeng/tag';
import { ApiClient } from '../../core/api-client';
import { AuthService } from '../../core/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import {
  CONTRACT_RELATION_LABELS,
  LABOR_RELATION_LABELS,
  laborRelationSummary,
} from '../../core/labor-relation';

type AccessMode = 'all' | 'subordinates' | 'self';

interface EmployeeForm {
  id: string | null;
  institutionalId: string;
  ci: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  departmentId: string;
  position: string;
  recognizedSeniorityDate: string;
  employmentStatus: EmploymentStatus;
  laborRelationType: LaborRelationType | '';
  itemNumber: string | number;
  eventualMonths: string | number;
  contractRelationType: ContractRelationType | '';
  role: EmployeeAccessRole;
  temporaryPassword: string;
}

interface ScheduleAssignForm {
  scheduleId: string;
  validFrom: string;
  validTo: string;
  notes: string;
  replaceOverlapping: boolean;
}

const PERSON_NAME_PATTERN = /^[\p{L} ]+$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\d{1,8}$/;
const CI_PATTERN = /^\d+[A-Z]*$/;
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,49}$/;

function formatLocalDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function todayIsoLocal(): string {
  return formatLocalDate(new Date());
}

function emptyScheduleAssignForm(): ScheduleAssignForm {
  return {
    scheduleId: '',
    validFrom: todayIsoLocal(),
    validTo: '',
    notes: '',
    replaceOverlapping: true,
  };
}

function emptyForm(departmentId = ''): EmployeeForm {
  return {
    id: null,
    institutionalId: '',
    ci: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    departmentId,
    position: '',
    recognizedSeniorityDate: '',
    employmentStatus: 'ACTIVO',
    laborRelationType: '',
    itemNumber: '',
    eventualMonths: '',
    contractRelationType: '',
    role: 'FUNCIONARIO',
    temporaryPassword: '',
  };
}

@Component({
  selector: 'app-employees-page',
  imports: [FormsModule, ButtonModule, CardModule, DialogModule, InputTextModule, TagModule],
  templateUrl: './employees.html',
})
export class EmployeesPage implements OnInit {
  private readonly api = inject(ApiClient);
  protected readonly auth = inject(AuthService);

  protected readonly employees = signal<Employee[]>([]);
  protected readonly departments = signal<Department[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);
  protected readonly selfMissing = signal(false);
  protected readonly accessRoles = EMPLOYEE_ACCESS_ROLES;
  protected readonly laborRelationTypes = LABOR_RELATION_TYPES;
  protected readonly contractRelationTypes = CONTRACT_RELATION_TYPES;
  protected readonly laborRelationLabels = LABOR_RELATION_LABELS;
  protected readonly contractRelationLabels = CONTRACT_RELATION_LABELS;
  protected readonly laborRelationSummary = laborRelationSummary;

  protected readonly dialogVisible = signal(false);
  protected readonly submitting = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected form: EmployeeForm = emptyForm();
  protected readonly searchQuery = signal('');
  protected readonly departmentFilter = signal('');
  protected readonly filteredEmployees = signal<Employee[]>([]);
  protected readonly departmentOptions = computed(() => {
    const names = new Map<string, string>();
    for (const employee of this.employees()) {
      if (!names.has(employee.departmentId)) {
        names.set(employee.departmentId, employee.departmentName);
      }
    }
    return [...names.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  });

  protected readonly detailVisible = signal(false);
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal<string | null>(null);
  protected readonly detailEmployee = signal<Employee | null>(null);
  protected readonly detailHistory = signal<EmploymentRecord[]>([]);
  protected readonly detailSupervisors = signal<SupervisorAssignment[]>([]);

  protected readonly detailCas = signal<CasRecord[]>([]);
  protected readonly detailCasLoading = signal(false);
  protected readonly detailCasError = signal<string | null>(null);

  protected readonly detailSchedules = signal<EmployeeScheduleAssignment[]>([]);
  protected readonly detailSchedulesLoading = signal(false);
  protected readonly detailSchedulesError = signal<string | null>(null);
  protected readonly detailSchedulesSuccess = signal<string | null>(null);
  protected readonly scheduleOptions = signal<WorkSchedule[]>([]);
  protected readonly scheduleAssignSubmitting = signal(false);
  protected scheduleAssignForm: ScheduleAssignForm = emptyScheduleAssignForm();

  ngOnInit(): void {
    if (this.canWrite()) {
      this.loadDepartments();
    }
    this.load();
  }

  protected mode(): AccessMode {
    if (this.auth.hasPermission('employees.read')) {
      return 'all';
    }
    if (this.auth.hasPermission('employees.read.scope')) {
      return 'subordinates';
    }
    return 'self';
  }

  protected canWrite(): boolean {
    return this.auth.hasPermission('employees.write');
  }

  protected canReadSchedules(): boolean {
    return this.auth.hasPermission('schedules.read');
  }

  protected canWriteSchedules(): boolean {
    return this.auth.hasPermission('schedules.write');
  }

  protected canReadCas(): boolean {
    return this.auth.hasPermission('vacation-rules.read');
  }

  protected maxSeniorityDate(): string {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return formatLocalDate(yesterday);
  }

  protected roleLabel(role: EmployeeAccessRole): string {
    if (role === 'RRHH') {
      return 'Recursos Humanos (RRHH)';
    }
    if (role === 'APROBADOR') {
      return 'Aprobador (APROBADOR)';
    }
    return 'Funcionario (FUNCIONARIO)';
  }

  protected sanitizePhone(value: string): string {
    return value.replace(/\D/g, '').slice(0, 8);
  }

  protected onPhoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const sanitized = this.sanitizePhone(input.value);
    this.form.phone = sanitized;
    if (input.value !== sanitized) {
      input.value = sanitized;
    }
  }

  protected casStatusLabel(status: CasRecord['status']): string {
    return status === 'VIGENTE' ? 'Vigente' : 'Finalizado';
  }

  protected casSummary(): string | null {
    const first = this.detailCas()[0];
    if (!first) {
      return null;
    }
    const ruleStatus =
      first.ruleStatus === 'PENDING_RRHH' ? 'Pendiente RR. HH.' : 'Confirmada';
    return `Antigüedad cumplida: ${first.completedYears} año(s) al ${first.asOfDate} · Escala v${first.versionNumber} (${ruleStatus})`;
  }

  protected casWarnings(): string[] {
    return this.detailCas()[0]?.warnings ?? [];
  }

  protected loadDepartments(): void {
    this.api.get<Department[]>('/departments').subscribe({
      next: (departments) => this.departments.set(departments),
      error: () => this.departments.set([]),
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.selfMissing.set(false);

    if (this.mode() === 'self') {
      this.api.get<Employee>('/employees/me').subscribe({
        next: (employee) => {
          this.employees.set([employee]);
          this.applyFilters([employee]);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.employees.set([]);
          this.filteredEmployees.set([]);
          this.loading.set(false);
          if (this.isEmployeeNotLinked(error)) {
            this.selfMissing.set(true);
          } else {
            this.error.set(apiErrorMessage(error, 'No se pudo cargar su ficha de funcionario.'));
          }
        },
      });
      return;
    }

    const path = this.mode() === 'all' ? '/employees' : '/employees/mine/subordinates';
    this.api.get<Employee[]>(path).subscribe({
      next: (employees) => {
        this.employees.set(employees);
        this.applyFilters(employees);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.filteredEmployees.set([]);
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar los funcionarios.'));
      },
    });
  }

  protected onSearchChange(value: string): void {
    this.searchQuery.set(value);
    this.applyFilters();
  }

  protected onDepartmentFilterChange(event: Event): void {
    this.departmentFilter.set((event.target as HTMLSelectElement).value);
    this.applyFilters();
  }

  protected clearFilters(): void {
    this.searchQuery.set('');
    this.departmentFilter.set('');
    this.applyFilters();
  }

  private applyFilters(source: Employee[] = this.employees()): void {
    const query = this.searchQuery().trim().toLowerCase();
    const departmentId = this.departmentFilter();
    const filtered = source
      .filter((employee) => {
        if (departmentId && employee.departmentId !== departmentId) {
          return false;
        }
        if (!query) {
          return true;
        }
        return [
          employee.firstName,
          employee.lastName,
          `${employee.firstName} ${employee.lastName}`,
          employee.ci ?? '',
          employee.departmentName ?? '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(query);
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    this.filteredEmployees.set(filtered);
  }

  protected openCreate(): void {
    this.form = emptyForm(this.departments()[0]?.id ?? '');
    this.formError.set(null);
    this.success.set(null);
    this.dialogVisible.set(true);
  }

  protected openEdit(employee: Employee): void {
    this.form = {
      id: employee.id,
      institutionalId: employee.institutionalId,
      ci: employee.ci ?? '',
      firstName: employee.firstName,
      lastName: employee.lastName,
      email: employee.email ?? '',
      phone: employee.phone ?? '',
      departmentId: employee.departmentId,
      position: employee.position,
      recognizedSeniorityDate: employee.recognizedSeniorityDate,
      employmentStatus: employee.employmentStatus,
      laborRelationType: employee.laborRelationType ?? '',
      itemNumber: employee.itemNumber !== null ? String(employee.itemNumber) : '',
      eventualMonths: employee.eventualMonths !== null ? String(employee.eventualMonths) : '',
      contractRelationType: employee.contractRelationType ?? '',
      role: 'FUNCIONARIO',
      temporaryPassword: '',
    };
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected save(): void {
    if (this.submitting()) {
      return;
    }
    const institutionalId = this.form.institutionalId.trim().toUpperCase();
    const ci = this.form.ci.trim().toUpperCase();
    const firstName = this.form.firstName.trim();
    const lastName = this.form.lastName.trim();
    const position = this.form.position.trim();
    const departmentId = this.form.departmentId;
    const recognizedSeniorityDate = this.form.recognizedSeniorityDate;
    const editingId = this.form.id;

    if (
      (!editingId && !institutionalId) ||
      !ci ||
      !firstName ||
      !lastName ||
      !position ||
      !departmentId ||
      !recognizedSeniorityDate
    ) {
      this.formError.set('Complete los campos obligatorios del funcionario.');
      return;
    }
    if (ci.length < 6 || ci.length > 10 || !CI_PATTERN.test(ci)) {
      this.formError.set(
        'El CI debe tener entre 6 y 10 caracteres, solo números y letras al final (nunca al inicio).',
      );
      return;
    }
    if (!PERSON_NAME_PATTERN.test(firstName)) {
      this.formError.set('Los nombres solo pueden contener letras y espacios.');
      return;
    }
    if (!PERSON_NAME_PATTERN.test(lastName)) {
      this.formError.set('Los apellidos solo pueden contener letras y espacios.');
      return;
    }
    const emailValue = this.form.email.trim();
    const email = emailValue || null;
    if (email !== null && !EMAIL_PATTERN.test(email)) {
      this.formError.set('El correo electrónico no tiene un formato válido.');
      return;
    }
    const phoneValue = this.form.phone.trim();
    const phone = phoneValue || null;
    if (phone !== null && !PHONE_PATTERN.test(phone)) {
      this.formError.set('El teléfono solo puede contener números y un máximo de 8 dígitos.');
      return;
    }
    if (recognizedSeniorityDate >= todayIsoLocal()) {
      this.formError.set(
        'La fecha reconocida de antigüedad debe ser anterior al día de hoy.',
      );
      return;
    }
    const laborRelation = this.parseLaborRelation();
    if (!laborRelation) {
      return;
    }
    if (!editingId) {
      if (!USERNAME_PATTERN.test(institutionalId.toLowerCase())) {
        this.formError.set(
          'El identificador institucional debe tener entre 2 y 50 caracteres y solo usar letras, números, punto, guion o guion bajo para poder iniciar sesión.',
        );
        return;
      }
      if (
        this.form.temporaryPassword.length < 8 ||
        this.form.temporaryPassword.length > 128
      ) {
        this.formError.set('La contraseña temporal debe tener entre 8 y 128 caracteres.');
        return;
      }
    }
    this.submitting.set(true);
    this.formError.set(null);
    this.success.set(null);

    const request$ = editingId
      ? this.api.patch<Employee>(`/employees/${editingId}`, {
          ci,
          firstName,
          lastName,
          email,
          phone,
          departmentId,
          position,
          recognizedSeniorityDate,
          employmentStatus: this.form.employmentStatus,
          ...laborRelation,
        } satisfies UpdateEmployeeRequest)
      : this.api.post<Employee>('/employees', {
          institutionalId,
          ci,
          firstName,
          lastName,
          email,
          phone,
          departmentId,
          position,
          recognizedSeniorityDate,
          employmentStatus: this.form.employmentStatus,
          ...laborRelation,
          role: this.form.role,
          temporaryPassword: this.form.temporaryPassword,
        } satisfies CreateEmployeeRequest);

    request$.subscribe({
      next: () => {
        this.submitting.set(false);
        this.dialogVisible.set(false);
        if (!editingId) {
          this.success.set(
            `Funcionario creado. Podrá iniciar sesión con el identificador ${institutionalId} y la contraseña temporal asignada.`,
          );
        }
        this.load();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formError.set(apiErrorMessage(error, 'No se pudo guardar el funcionario.'));
      },
    });
  }

  protected openDetail(employee: Employee): void {
    this.detailEmployee.set(employee);
    this.detailHistory.set([]);
    this.detailSupervisors.set([]);
    this.detailCas.set([]);
    this.detailSchedules.set([]);
    this.detailCasError.set(null);
    this.detailSchedulesError.set(null);
    this.detailSchedulesSuccess.set(null);
    this.scheduleAssignForm = emptyScheduleAssignForm();
    this.detailError.set(null);
    this.detailLoading.set(true);
    this.detailVisible.set(true);

    this.api.get<EmploymentRecord[]>(`/employees/${employee.id}/history`).subscribe({
      next: (history) => {
        this.detailHistory.set(history);
        this.detailLoading.set(false);
      },
      error: (error: unknown) => {
        this.detailLoading.set(false);
        this.detailError.set(apiErrorMessage(error, 'No se pudo cargar el historial.'));
      },
    });
    this.api.get<SupervisorAssignment[]>(`/employees/${employee.id}/supervisors`).subscribe({
      next: (supervisors) => this.detailSupervisors.set(supervisors),
      error: () => this.detailSupervisors.set([]),
    });
    this.loadDetailCas(employee.id);
    this.loadDetailSchedules(employee.id);
    if (this.canWriteSchedules()) {
      this.loadScheduleOptions();
    }
  }

  protected loadDetailCas(employeeId: string): void {
    if (!this.canReadCas()) {
      this.detailCas.set([]);
      return;
    }
    this.detailCasLoading.set(true);
    this.detailCasError.set(null);
    this.api.get<CasRecord[]>(`/employees/${employeeId}/cas-records`).subscribe({
      next: (records) => {
        this.detailCas.set(records);
        this.detailCasLoading.set(false);
      },
      error: (error: unknown) => {
        this.detailCasLoading.set(false);
        this.detailCas.set([]);
        this.detailCasError.set(
          apiErrorMessage(error, 'No se pudo cargar el historial CAS del funcionario.'),
        );
      },
    });
  }

  protected loadDetailSchedules(employeeId: string): void {
    if (!this.canReadSchedules()) {
      this.detailSchedules.set([]);
      return;
    }
    this.detailSchedulesLoading.set(true);
    this.detailSchedulesError.set(null);
    this.api.get<EmployeeScheduleAssignment[]>(`/employees/${employeeId}/schedules`).subscribe({
      next: (assignments) => {
        this.detailSchedules.set(assignments);
        this.detailSchedulesLoading.set(false);
      },
      error: (error: unknown) => {
        this.detailSchedulesLoading.set(false);
        this.detailSchedules.set([]);
        this.detailSchedulesError.set(
          apiErrorMessage(error, 'No se pudieron cargar los horarios del funcionario.'),
        );
      },
    });
  }

  protected loadScheduleOptions(): void {
    this.api.get<WorkSchedule[]>('/schedules').subscribe({
      next: (schedules) => this.scheduleOptions.set(schedules.filter((item) => item.active)),
      error: () => this.scheduleOptions.set([]),
    });
  }

  protected assignSchedule(): void {
    const employee = this.detailEmployee();
    if (!employee || this.scheduleAssignSubmitting() || !this.canWriteSchedules()) {
      return;
    }
    const scheduleId = this.scheduleAssignForm.scheduleId;
    const validFrom = this.scheduleAssignForm.validFrom;
    const replaceOverlapping = this.scheduleAssignForm.replaceOverlapping;
    if (!scheduleId || !validFrom) {
      this.detailSchedulesError.set('Seleccione un horario y la fecha de inicio de vigencia.');
      return;
    }
    this.scheduleAssignSubmitting.set(true);
    this.detailSchedulesError.set(null);
    this.detailSchedulesSuccess.set(null);
    this.api
      .post<EmployeeScheduleAssignment>(`/employees/${employee.id}/schedules`, {
        scheduleId,
        validFrom,
        validTo: this.scheduleAssignForm.validTo || null,
        notes: this.scheduleAssignForm.notes.trim() || null,
        replaceOverlapping,
      } satisfies CreateScheduleAssignmentRequest)
      .subscribe({
        next: () => {
          this.scheduleAssignSubmitting.set(false);
          this.scheduleAssignForm = emptyScheduleAssignForm();
          this.detailSchedulesSuccess.set(
            replaceOverlapping
              ? 'Horario registrado; las asignaciones anteriores se cerraron el día previo al inicio de vigencia.'
              : 'Asignación de horario registrada.',
          );
          this.loadDetailSchedules(employee.id);
        },
        error: (error: unknown) => {
          this.scheduleAssignSubmitting.set(false);
          this.detailSchedulesError.set(
            apiErrorMessage(error, 'No se pudo asignar el horario al funcionario.'),
          );
        },
      });
  }

  protected statusLabel(status: EmploymentStatus): string {
    return status === 'ACTIVO' ? 'Activo' : 'Inactivo';
  }

  protected formatDateTime(value: string): string {
    return new Date(value).toLocaleString('es-BO');
  }

  protected formatCreatedAt(value: string): string {
    return new Date(value).toLocaleDateString('es-BO');
  }

  private parseLaborRelation(): {
    laborRelationType: LaborRelationType;
    itemNumber: number | null;
    eventualMonths: number | null;
    contractRelationType: ContractRelationType | null;
  } | null {
    const laborRelationType = this.form.laborRelationType;
    if (!laborRelationType) {
      this.formError.set('Seleccione la relación laboral del funcionario.');
      return null;
    }
    if (laborRelationType === 'ITEM') {
      const itemText = String(this.form.itemNumber ?? '').trim();
      const itemNumber = Number(itemText);
      if (!/^\d+$/.test(itemText) || !Number.isInteger(itemNumber) || itemNumber < 1) {
        this.formError.set('Para relación laboral Item indique un número de ítem entero positivo.');
        return null;
      }
      return {
        laborRelationType,
        itemNumber,
        eventualMonths: null,
        contractRelationType: null,
      };
    }
    if (laborRelationType === 'EVENTUAL') {
      const monthsText = String(this.form.eventualMonths ?? '').trim();
      const eventualMonths = Number(monthsText);
      if (
        !/^\d+$/.test(monthsText) ||
        !Number.isInteger(eventualMonths) ||
        eventualMonths < 1 ||
        eventualMonths >= 12
      ) {
        this.formError.set(
          'Para relación laboral Eventual indique un tiempo en meses entero entre 1 y 11; no puede ser 12 o más.',
        );
        return null;
      }
      return {
        laborRelationType,
        itemNumber: null,
        eventualMonths,
        contractRelationType: null,
      };
    }
    const contractRelationType = this.form.contractRelationType;
    if (!contractRelationType) {
      this.formError.set(
        'Para relación laboral Contrato seleccione Relación Estatutaria o Relación Administrativa/Civil.',
      );
      return null;
    }
    return {
      laborRelationType,
      itemNumber: null,
      eventualMonths: null,
      contractRelationType,
    };
  }

  private isEmployeeNotLinked(error: unknown): boolean {
    if (typeof error !== 'object' || error === null || !('error' in error)) {
      return false;
    }
    const payload = (error as { error?: unknown }).error;
    if (typeof payload !== 'object' || payload === null || !('error' in payload)) {
      return false;
    }
    const nested = (payload as { error?: unknown }).error;
    return (
      typeof nested === 'object' &&
      nested !== null &&
      'code' in nested &&
      (nested as { code?: unknown }).code === 'EMPLOYEE_NOT_LINKED'
    );
  }
}
