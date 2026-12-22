import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type {
  CasRecord,
  CreateCasRecordRequest,
  CreateEmployeeRequest,
  CreateScheduleAssignmentRequest,
  Department,
  Employee,
  EmployeeScheduleAssignment,
  EmploymentRecord,
  EmploymentStatus,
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

type AccessMode = 'all' | 'subordinates' | 'self';

interface EmployeeForm {
  id: string | null;
  institutionalId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  departmentId: string;
  position: string;
  hireDate: string;
  recognizedSeniorityDate: string;
  employmentStatus: EmploymentStatus;
}

interface CasForm {
  recognizedSeniorityDate: string;
  effectiveDate: string;
  evidenceReference: string;
  notes: string;
}

interface ScheduleAssignForm {
  scheduleId: string;
  validFrom: string;
  validTo: string;
  notes: string;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptyCasForm(): CasForm {
  return {
    recognizedSeniorityDate: '',
    effectiveDate: todayIso(),
    evidenceReference: '',
    notes: '',
  };
}

function emptyScheduleAssignForm(): ScheduleAssignForm {
  return { scheduleId: '', validFrom: todayIso(), validTo: '', notes: '' };
}

function emptyForm(departmentId = ''): EmployeeForm {
  return {
    id: null,
    institutionalId: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    departmentId,
    position: '',
    hireDate: '',
    recognizedSeniorityDate: '',
    employmentStatus: 'ACTIVO',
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
  protected readonly selfMissing = signal(false);

  protected readonly dialogVisible = signal(false);
  protected readonly submitting = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected form: EmployeeForm = emptyForm();

  protected readonly detailVisible = signal(false);
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal<string | null>(null);
  protected readonly detailEmployee = signal<Employee | null>(null);
  protected readonly detailHistory = signal<EmploymentRecord[]>([]);
  protected readonly detailSupervisors = signal<SupervisorAssignment[]>([]);

  protected readonly detailCas = signal<CasRecord[]>([]);
  protected readonly detailCasLoading = signal(false);
  protected readonly detailCasError = signal<string | null>(null);
  protected readonly detailCasSuccess = signal<string | null>(null);
  protected readonly casSubmitting = signal(false);
  protected casForm: CasForm = emptyCasForm();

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

  protected canWriteCas(): boolean {
    return this.auth.hasPermission('vacation-rules.write');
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
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.employees.set([]);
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
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar los funcionarios.'));
      },
    });
  }

  protected openCreate(): void {
    this.form = emptyForm(this.departments()[0]?.id ?? '');
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected openEdit(employee: Employee): void {
    this.form = {
      id: employee.id,
      institutionalId: employee.institutionalId,
      firstName: employee.firstName,
      lastName: employee.lastName,
      email: employee.email ?? '',
      phone: employee.phone ?? '',
      departmentId: employee.departmentId,
      position: employee.position,
      hireDate: employee.hireDate,
      recognizedSeniorityDate: employee.recognizedSeniorityDate,
      employmentStatus: employee.employmentStatus,
    };
    this.formError.set(null);
    this.dialogVisible.set(true);
  }

  protected save(): void {
    if (this.submitting()) {
      return;
    }
    const institutionalId = this.form.institutionalId.trim().toUpperCase();
    const firstName = this.form.firstName.trim();
    const lastName = this.form.lastName.trim();
    const position = this.form.position.trim();
    const departmentId = this.form.departmentId;
    const hireDate = this.form.hireDate;
    const recognizedSeniorityDate = this.form.recognizedSeniorityDate;
    const editingId = this.form.id;

    if (
      (!editingId && !institutionalId) ||
      !firstName ||
      !lastName ||
      !position ||
      !departmentId ||
      !hireDate ||
      !recognizedSeniorityDate
    ) {
      this.formError.set('Complete los campos obligatorios del funcionario.');
      return;
    }

    const email = this.form.email.trim() || null;
    const phone = this.form.phone.trim() || null;
    this.submitting.set(true);
    this.formError.set(null);

    const request$ = editingId
      ? this.api.patch<Employee>(`/employees/${editingId}`, {
          firstName,
          lastName,
          email,
          phone,
          departmentId,
          position,
          hireDate,
          recognizedSeniorityDate,
          employmentStatus: this.form.employmentStatus,
        } satisfies UpdateEmployeeRequest)
      : this.api.post<Employee>('/employees', {
          institutionalId,
          firstName,
          lastName,
          email,
          phone,
          departmentId,
          position,
          hireDate,
          recognizedSeniorityDate,
          employmentStatus: this.form.employmentStatus,
        } satisfies CreateEmployeeRequest);

    request$.subscribe({
      next: () => {
        this.submitting.set(false);
        this.dialogVisible.set(false);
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
    this.detailCasSuccess.set(null);
    this.detailSchedulesSuccess.set(null);
    this.casForm = emptyCasForm();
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

  protected saveCas(): void {
    const employee = this.detailEmployee();
    if (!employee || this.casSubmitting() || !this.canWriteCas()) {
      return;
    }
    const recognizedSeniorityDate = this.casForm.recognizedSeniorityDate;
    const effectiveDate = this.casForm.effectiveDate;
    const evidenceReference = this.casForm.evidenceReference.trim();
    if (!recognizedSeniorityDate || !effectiveDate || evidenceReference.length < 3) {
      this.detailCasError.set(
        'Indique la fecha reconocida de antigüedad, la fecha efectiva y la referencia de respaldo.',
      );
      return;
    }
    this.casSubmitting.set(true);
    this.detailCasError.set(null);
    this.detailCasSuccess.set(null);
    this.api
      .post<CasRecord>(`/employees/${employee.id}/cas-records`, {
        recognizedSeniorityDate,
        effectiveDate,
        evidenceReference,
        notes: this.casForm.notes.trim() || null,
      } satisfies CreateCasRecordRequest)
      .subscribe({
        next: () => {
          this.casSubmitting.set(false);
          this.casForm = emptyCasForm();
          this.detailCasSuccess.set('Registro CAS guardado; la antigüedad reconocida fue actualizada.');
          this.loadDetailCas(employee.id);
          this.api.get<Employee>(`/employees/${employee.id}`).subscribe({
            next: (updated) => this.detailEmployee.set(updated),
            error: () => undefined,
          });
          this.load();
        },
        error: (error: unknown) => {
          this.casSubmitting.set(false);
          this.detailCasError.set(apiErrorMessage(error, 'No se pudo guardar el registro CAS.'));
        },
      });
  }

  protected assignSchedule(): void {
    const employee = this.detailEmployee();
    if (!employee || this.scheduleAssignSubmitting() || !this.canWriteSchedules()) {
      return;
    }
    const scheduleId = this.scheduleAssignForm.scheduleId;
    const validFrom = this.scheduleAssignForm.validFrom;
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
      } satisfies CreateScheduleAssignmentRequest)
      .subscribe({
        next: () => {
          this.scheduleAssignSubmitting.set(false);
          this.scheduleAssignForm = emptyScheduleAssignForm();
          this.detailSchedulesSuccess.set('Asignación de horario registrada.');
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
