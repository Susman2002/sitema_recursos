import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
  CasRecord,
  Employee,
  PermissionCode,
} from '@rrhh/contracts';
import { AuthService } from '../../core/auth.service';
import { EmployeesPage } from './employees';

const DEPARTMENT_ID = 'dept-0001';
const EMPLOYEE_ID = 'emp-0001';

const ALL_PERMISSIONS: PermissionCode[] = [
  'employees.read',
  'employees.write',
  'schedules.read',
  'schedules.write',
  'vacation-rules.read',
];

function authWith(permissions: PermissionCode[]): Partial<AuthService> {
  return {
    hasPermission: (permission: PermissionCode) => permissions.includes(permission),
  };
}

function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function localYesterday(): string {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
}

function employeeFixture(overrides: Partial<Employee> = {}): Employee {
  return {
    id: EMPLOYEE_ID,
    userId: null,
    institutionalId: 'FUN-001',
    ci: '4567890LP',
    firstName: 'Ana María',
    lastName: 'Quispe Rojas',
    email: 'ana.quispe@agemed.test',
    phone: '70010001',
    departmentId: DEPARTMENT_ID,
    departmentName: 'Unidad de Pruebas',
    position: 'Analista',
    hireDate: '2020-01-02',
    recognizedSeniorityDate: '2020-01-02',
    employmentStatus: 'ACTIVO',
    laborRelationType: 'ITEM',
    itemNumber: 10,
    eventualMonths: null,
    contractRelationType: null,
    currentSupervisor: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function casFixture(): CasRecord[] {
  return [
    {
      id: 'cas-2-5',
      employeeId: EMPLOYEE_ID,
      institutionalId: 'FUN-001',
      employeeName: 'Ana María Quispe Rojas',
      recognizedSeniorityDate: '2020-01-02',
      effectiveDate: '2022-01-02',
      endDate: '2025-01-01',
      asOfDate: '2026-12-27',
      completedYears: 6,
      minYears: 2,
      maxYears: 5,
      tierLabel: 'CAS 2 a 5',
      annualDays: '20',
      status: 'VIGENTE',
      versionId: 'version-1',
      versionNumber: 1,
      ruleStatus: 'PENDING_RRHH',
      warnings: ['Escala pendiente de confirmación (#12).'],
    },
    {
      id: 'cas-1-2',
      employeeId: EMPLOYEE_ID,
      institutionalId: 'FUN-001',
      employeeName: 'Ana María Quispe Rojas',
      recognizedSeniorityDate: '2020-01-02',
      effectiveDate: '2021-01-02',
      endDate: '2022-01-01',
      asOfDate: '2026-12-27',
      completedYears: 6,
      minYears: 1,
      maxYears: 2,
      tierLabel: 'CAS 1 a 2',
      annualDays: '15',
      status: 'FINALIZADO',
      versionId: 'version-1',
      versionNumber: 1,
      ruleStatus: 'PENDING_RRHH',
      warnings: ['Escala pendiente de confirmación (#12).'],
    },
  ];
}

interface EmployeesPageInternals {
  form: {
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
    employmentStatus: 'ACTIVO' | 'INACTIVO';
    laborRelationType: 'ITEM' | 'EVENTUAL' | 'CONTRATO' | '';
    itemNumber: string;
    eventualMonths: string;
    contractRelationType: 'ESTATUTARIA' | 'ADMINISTRATIVA_CIVIL' | '';
    role: 'RRHH' | 'APROBADOR' | 'FUNCIONARIO';
    temporaryPassword: string;
  };
  success: () => string | null;
  scheduleAssignForm: {
    scheduleId: string;
    validFrom: string;
    validTo: string;
    notes: string;
    replaceOverlapping: boolean;
  };
  formError: () => string | null;
  detailSchedulesSuccess: () => string | null;
  filteredEmployees: () => Employee[];
  openCreate(): void;
  openEdit(employee: Employee): void;
  openDetail(employee: Employee): void;
  save(): void;
  assignSchedule(): void;
  onPhoneInput(event: Event): void;
  onSearchChange(value: string): void;
  onDepartmentFilterChange(event: Event): void;
  clearFilters(): void;
  sanitizePhone(value: string): string;
  maxSeniorityDate(): string;
}

async function setup(
  initialEmployees: Employee[] = [],
  permissions: PermissionCode[] = ALL_PERMISSIONS,
): Promise<{
  fixture: ComponentFixture<EmployeesPage>;
  httpMock: HttpTestingController;
  component: EmployeesPageInternals;
}> {
  await TestBed.configureTestingModule({
    imports: [EmployeesPage],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: authWith(permissions) },
    ],
  }).compileComponents();
  const httpMock = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(EmployeesPage);
  fixture.detectChanges();
  if (permissions.includes('employees.write')) {
    httpMock.expectOne('/api/departments').flush([
      {
        id: DEPARTMENT_ID,
        code: 'U-01',
        name: 'Unidad de Pruebas',
        parentId: null,
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  }
  const employeesPath = permissions.includes('employees.read')
    ? '/api/employees'
    : '/api/employees/mine/subordinates';
  httpMock.expectOne(employeesPath).flush(initialEmployees);
  await fixture.whenStable();
  fixture.detectChanges();
  return {
    fixture,
    httpMock,
    component: fixture.componentInstance as unknown as EmployeesPageInternals,
  };
}

describe('EmployeesPage', () => {
  it('para el aprobador carga solo sus subordinados y ofrece solo lectura', async () => {
    const subordinate = employeeFixture({
      id: 'emp-sub-0001',
      institutionalId: 'FUN-009',
      firstName: 'Subordinado',
      lastName: 'Ejemplo',
    });
    const { fixture, httpMock } = await setup([subordinate], ['employees.read.scope']);
    try {
      const content = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(content).toContain('Solo los funcionarios bajo tu mando');
      expect(content).toContain('Consulta de solo lectura');
      expect(content).toContain('Ejemplo, Subordinado');
      expect(content).toContain('Ver');
      expect(content).not.toContain('Nuevo funcionario');
      expect(content).not.toContain('Editar');
      // verify() falla si se pidieron /api/employees o /api/departments
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('filtra por nombre, CI y departamento y ordena por fecha de creación descendente', async () => {
    const older = employeeFixture({
      id: 'emp-older',
      institutionalId: 'FUN-010',
      ci: '1111111',
      firstName: 'Carlos',
      lastName: 'Antiguo',
      departmentId: 'dept-a',
      departmentName: 'Unidad A',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    const newer = employeeFixture({
      id: 'emp-newer',
      institutionalId: 'FUN-011',
      ci: '2222222LP',
      firstName: 'Lucía',
      lastName: 'Reciente',
      departmentId: 'dept-b',
      departmentName: 'Unidad B',
      createdAt: '2026-12-20T00:00:00.000Z',
    });
    const middle = employeeFixture({
      id: 'emp-middle',
      institutionalId: 'FUN-012',
      ci: '3333333',
      firstName: 'Pedro',
      lastName: 'Medio',
      departmentId: 'dept-a',
      departmentName: 'Unidad A',
      createdAt: '2026-06-15T00:00:00.000Z',
    });
    const { fixture, httpMock, component } = await setup([older, newer, middle]);
    try {
      expect(component.filteredEmployees().map((employee) => employee.id)).toEqual([
        'emp-newer',
        'emp-middle',
        'emp-older',
      ]);

      component.onSearchChange('lucía');
      fixture.detectChanges();
      expect(component.filteredEmployees().map((employee) => employee.id)).toEqual(['emp-newer']);

      component.onSearchChange('2222222lp');
      expect(component.filteredEmployees().map((employee) => employee.id)).toEqual(['emp-newer']);

      component.onSearchChange('unidad a');
      expect(component.filteredEmployees().map((employee) => employee.id)).toEqual([
        'emp-middle',
        'emp-older',
      ]);

      component.clearFilters();
      expect(component.filteredEmployees().map((employee) => employee.id)).toEqual([
        'emp-newer',
        'emp-middle',
        'emp-older',
      ]);

      component.onDepartmentFilterChange({ target: { value: 'dept-a' } } as unknown as Event);
      expect(component.filteredEmployees().map((employee) => employee.id)).toEqual([
        'emp-middle',
        'emp-older',
      ]);
      fixture.detectChanges();
      expect(document.body.textContent).toContain('2 de 3 funcionarios');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('valida nombres, teléfono, correo y antigüedad y crea sin fecha de ingreso', async () => {
    const { fixture, httpMock, component } = await setup();
    try {
      component.openCreate();
      fixture.detectChanges();

      const bodyText = document.body.textContent ?? '';
      expect(bodyText).not.toContain('Fecha de ingreso');
      expect(bodyText).toContain('Fecha reconocida de antigüedad');
      const seniorityInput = document.querySelector<HTMLInputElement>('#emp-seniority-date');
      expect(seniorityInput?.getAttribute('max')).toBe(localYesterday());
      expect(component.maxSeniorityDate()).toBe(localYesterday());

      const roleSelect = document.querySelector<HTMLSelectElement>('#emp-role');
      expect(roleSelect).not.toBeNull();
      expect(Array.from(roleSelect?.options ?? []).map((option) => option.value)).toEqual([
        'RRHH',
        'APROBADOR',
        'FUNCIONARIO',
      ]);
      expect(document.querySelector('#emp-temporary-password')).not.toBeNull();

      const phoneInput = document.createElement('input');
      phoneInput.value = '70a01234567';
      component.onPhoneInput({ target: phoneInput } as unknown as Event);
      expect(component.form.phone).toBe('70012345');
      expect(phoneInput.value).toBe('70012345');
      expect(component.sanitizePhone('123456789')).toBe('12345678');

      Object.assign(component.form, {
        institutionalId: 'FUN-002',
        ci: '4567890lp',
        firstName: 'Ana 1',
        lastName: 'Pérez',
        email: 'ana.perez@agemed.test',
        phone: '70001234',
        position: 'Analista',
        recognizedSeniorityDate: '2024-01-10',
        laborRelationType: 'ITEM',
        itemNumber: '10',
        role: 'RRHH',
        temporaryPassword: 'Temporal-2026!',
      });

      component.form.ci = 'AB123456';
      component.save();
      expect(component.formError()).toBe(
        'El CI debe tener entre 6 y 10 caracteres, solo números y letras al final (nunca al inicio).',
      );
      component.form.ci = '1234567L1';
      component.save();
      expect(component.formError()).toBe(
        'El CI debe tener entre 6 y 10 caracteres, solo números y letras al final (nunca al inicio).',
      );
      component.form.ci = '4567890lp';

      component.save();
      expect(component.formError()).toBe('Los nombres solo pueden contener letras y espacios.');
      httpMock.expectNone('/api/employees');

      component.form.firstName = 'Ana María';
      component.form.lastName = 'Pérez 2';
      component.save();
      expect(component.formError()).toBe('Los apellidos solo pueden contener letras y espacios.');

      component.form.lastName = 'Pérez Gutiérrez';
      component.form.email = 'correo-sin-arroba';
      component.save();
      expect(component.formError()).toBe('El correo electrónico no tiene un formato válido.');

      component.form.email = 'ana.perez@agemed.test';
      component.form.phone = '123456789';
      component.save();
      expect(component.formError()).toBe(
        'El teléfono solo puede contener números y un máximo de 8 dígitos.',
      );

      component.form.phone = '70001234';
      component.form.recognizedSeniorityDate = localToday();
      component.save();
      expect(component.formError()).toBe(
        'La fecha reconocida de antigüedad debe ser anterior al día de hoy.',
      );

      component.form.recognizedSeniorityDate = '2024-01-10';
      component.form.institutionalId = 'FUN 002';
      component.save();
      expect(component.formError()).toContain('identificador institucional');

      component.form.institutionalId = 'FUN-002';
      component.form.temporaryPassword = 'corta';
      component.save();
      expect(component.formError()).toBe(
        'La contraseña temporal debe tener entre 8 y 128 caracteres.',
      );

      component.form.temporaryPassword = 'Temporal-2026!';
      component.save();
      const create = httpMock.expectOne('/api/employees');
      expect(create.request.method).toBe('POST');
      expect(create.request.body).toEqual({
        institutionalId: 'FUN-002',
        ci: '4567890LP',
        firstName: 'Ana María',
        lastName: 'Pérez Gutiérrez',
        email: 'ana.perez@agemed.test',
        phone: '70001234',
        departmentId: DEPARTMENT_ID,
        position: 'Analista',
        recognizedSeniorityDate: '2024-01-10',
        employmentStatus: 'ACTIVO',
        laborRelationType: 'ITEM',
        itemNumber: 10,
        eventualMonths: null,
        contractRelationType: null,
        role: 'RRHH',
        temporaryPassword: 'Temporal-2026!',
      });
      expect(create.request.body).not.toHaveProperty('hireDate');
      create.flush(employeeFixture());
      fixture.detectChanges();
      expect(component.success()).toContain('FUN-002');
      httpMock.expectOne('/api/employees').flush([]);
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('valida relación laboral Item, Eventual y Contrato', async () => {
    const { fixture, httpMock, component } = await setup();
    try {
      component.openCreate();
      fixture.detectChanges();
      Object.assign(component.form, {
        institutionalId: 'FUN-003',
        ci: '4567891',
        firstName: 'Luis',
        lastName: 'Prueba',
        position: 'Analista',
        recognizedSeniorityDate: '2024-01-10',
        role: 'FUNCIONARIO',
        temporaryPassword: 'Temporal-2026!',
      });

      component.save();
      expect(component.formError()).toBe('Seleccione la relación laboral del funcionario.');

      component.form.laborRelationType = 'ITEM';
      component.form.itemNumber = '0';
      component.save();
      expect(component.formError()).toContain('entero positivo');

      component.form.laborRelationType = 'EVENTUAL';
      component.form.eventualMonths = '12';
      component.save();
      expect(component.formError()).toContain('entre 1 y 11');

      component.form.laborRelationType = 'CONTRATO';
      component.form.contractRelationType = '';
      component.save();
      expect(component.formError()).toContain('Relación Estatutaria');

      component.form.contractRelationType = 'ESTATUTARIA';
      component.save();
      const create = httpMock.expectOne('/api/employees');
      expect(create.request.method).toBe('POST');
      expect(create.request.body).toMatchObject({
        institutionalId: 'FUN-003',
        ci: '4567891',
        laborRelationType: 'CONTRATO',
        itemNumber: null,
        eventualMonths: null,
        contractRelationType: 'ESTATUTARIA',
      });
      create.flush(
        employeeFixture({
          laborRelationType: 'CONTRATO',
          itemNumber: null,
          contractRelationType: 'ESTATUTARIA',
        }),
      );
      httpMock.expectOne('/api/employees').flush([]);
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('guarda Item y Eventual cuando los inputs numéricos entregan números', async () => {
    const { fixture, httpMock, component } = await setup();
    try {
      component.openCreate();
      fixture.detectChanges();
      Object.assign(component.form, {
        institutionalId: 'FUN-004',
        ci: '4567892',
        firstName: 'Luis',
        lastName: 'Prueba',
        position: 'Analista',
        recognizedSeniorityDate: '2024-01-10',
        laborRelationType: 'ITEM',
        itemNumber: 10,
        role: 'FUNCIONARIO',
        temporaryPassword: 'Temporal-2026!',
      });

      component.save();
      const itemCreate = httpMock.expectOne('/api/employees');
      expect(itemCreate.request.body).toMatchObject({
        laborRelationType: 'ITEM',
        itemNumber: 10,
        eventualMonths: null,
        contractRelationType: null,
      });
      itemCreate.flush(employeeFixture({ laborRelationType: 'ITEM', itemNumber: 10 }));
      httpMock.expectOne('/api/employees').flush([]);

      component.openCreate();
      fixture.detectChanges();
      Object.assign(component.form, {
        institutionalId: 'FUN-005',
        ci: '4567893',
        firstName: 'Luis',
        lastName: 'Prueba',
        position: 'Analista',
        recognizedSeniorityDate: '2024-01-10',
        laborRelationType: 'EVENTUAL',
        eventualMonths: 6,
        role: 'FUNCIONARIO',
        temporaryPassword: 'Temporal-2026!',
      });

      component.save();
      const eventualCreate = httpMock.expectOne('/api/employees');
      expect(eventualCreate.request.body).toMatchObject({
        laborRelationType: 'EVENTUAL',
        itemNumber: null,
        eventualMonths: 6,
        contractRelationType: null,
      });
      eventualCreate.flush(employeeFixture({ laborRelationType: 'EVENTUAL', eventualMonths: 6 }));
      httpMock.expectOne('/api/employees').flush([]);
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('no muestra rol ni contraseña temporal al editar un funcionario', async () => {
    const { fixture, httpMock, component } = await setup();
    try {
      component.openEdit(employeeFixture());
      fixture.detectChanges();
      expect(document.querySelector('#emp-role')).toBeNull();
      expect(document.querySelector('#emp-temporary-password')).toBeNull();
    } finally {
      httpMock.verify();
    }
  });

  it('muestra el historial CAS automático y envía reemplazo de horario predeterminado', async () => {
    const { fixture, httpMock, component } = await setup();
    try {
      const employee = employeeFixture();
      component.openDetail(employee);
      fixture.detectChanges();

      httpMock.expectOne(`/api/employees/${EMPLOYEE_ID}/history`).flush([]);
      httpMock.expectOne(`/api/employees/${EMPLOYEE_ID}/supervisors`).flush([]);
      httpMock.expectOne(`/api/employees/${EMPLOYEE_ID}/cas-records`).flush(casFixture());
      httpMock.expectOne(`/api/employees/${EMPLOYEE_ID}/schedules`).flush([]);
      httpMock.expectOne('/api/schedules').flush([]);
      await fixture.whenStable();
      fixture.detectChanges();

      const bodyText = document.body.textContent ?? '';
      expect(bodyText).not.toContain('Ingreso:');
      expect(bodyText).not.toContain('Registrar CAS');
      expect(bodyText).not.toContain('Referencia de respaldo');
      expect(bodyText).toContain('CI: 4567890LP');
      expect(bodyText).toContain('Identificador institucional: FUN-001');
      expect(bodyText).toContain('Historial CAS de antigüedad');
      expect(bodyText).toContain('Se calcula automáticamente');
      expect(bodyText).toContain('CAS 2 a 5');
      expect(bodyText).toContain('CAS 1 a 2');
      expect(bodyText).toContain('Vigente');
      expect(bodyText).toContain('Finalizado');
      expect(bodyText).toContain('Escala v1 (Pendiente RR. HH.)');
      expect(bodyText).toContain('Item N° 10');
      const replaceCheckbox = document.querySelector<HTMLInputElement>('#detail-schedule-replace');
      expect(replaceCheckbox?.checked).toBe(true);

      component.scheduleAssignForm = {
        scheduleId: 'schedule-0001',
        validFrom: '2026-12-27',
        validTo: '',
        notes: 'Cambio de horario',
        replaceOverlapping: true,
      };
      component.assignSchedule();
      const assign = httpMock.expectOne(`/api/employees/${EMPLOYEE_ID}/schedules`);
      expect(assign.request.method).toBe('POST');
      expect(assign.request.body).toEqual({
        scheduleId: 'schedule-0001',
        validFrom: '2026-12-27',
        validTo: null,
        notes: 'Cambio de horario',
        replaceOverlapping: true,
      });
      assign.flush({
        id: 'assign-0001',
        employeeId: EMPLOYEE_ID,
        employeeName: 'Ana María Quispe Rojas',
        institutionalId: 'FUN-001',
        scheduleId: 'schedule-0001',
        scheduleCode: 'H-01',
        scheduleName: 'Continuo',
        scheduleType: 'CONTINUO',
        validFrom: '2026-12-27',
        validTo: null,
        notes: 'Cambio de horario',
        createdAt: '2026-12-27T00:00:00.000Z',
      });
      fixture.detectChanges();
      httpMock.expectOne(`/api/employees/${EMPLOYEE_ID}/schedules`).flush([]);
      expect(component.detailSchedulesSuccess()).toContain('cerraron');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });
});
