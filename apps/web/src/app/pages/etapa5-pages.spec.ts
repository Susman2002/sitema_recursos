import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Type } from '@angular/core';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
  type ParamMap,
} from '@angular/router';
import type {
  AuthUser,
  Employee,
  PermissionCode,
  VacationBalanceSummary,
  VacationRequest,
  VacationRequestActiveBlock,
  VacationRequestAttachment,
  VacationRequestHistory,
  VacationRequestPreview,
  VacationRequestRules,
  VacationRequestUsage,
} from '@rrhh/contracts';
import { vi } from 'vitest';
import { AuthService } from '../core/auth.service';
import { RequestDashboardPage } from './requests/request-dashboard';
import { RequestDetailPage } from './requests/request-detail';
import { RequestFormPage } from './requests/request-form';
import { RequestListPage } from './requests/request-list';

const OWN_EMPLOYEE_ID = 'emp-own-0001';
const REQUEST_ID = 'req-0001';
const YEAR = new Date().getFullYear();

function authUser(employeeId: string | null, permissions: PermissionCode[]): AuthUser {
  return {
    id: 'user-1',
    username: 'usuario',
    email: 'usuario@agemed.test',
    firstName: 'Usuario',
    lastName: 'Pruebas',
    roles: ['FUNCIONARIO'],
    permissions,
    employeeId,
  };
}

function authWith(user: AuthUser): Partial<AuthService> {
  return {
    user: signal(user),
    hasPermission: (permission: PermissionCode) => user.permissions.includes(permission),
  };
}

function routeStub(options: { id?: string; type?: string }): Partial<ActivatedRoute> {
  const paramMap: ParamMap = convertToParamMap(options.id ? { id: options.id } : {});
  const queryParamMap: ParamMap = convertToParamMap(options.type ? { type: options.type } : {});
  return {
    snapshot: { paramMap, queryParamMap } as ActivatedRoute['snapshot'],
  };
}

async function setup<T>(
  component: Type<T>,
  user: AuthUser,
  route: Partial<ActivatedRoute> = routeStub({}),
): Promise<{ fixture: ComponentFixture<T>; httpMock: HttpTestingController }> {
  await TestBed.configureTestingModule({
    imports: [component],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      { provide: AuthService, useValue: authWith(user) },
      { provide: ActivatedRoute, useValue: route },
    ],
  }).compileComponents();
  const httpMock = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  return { fixture, httpMock };
}

function text(fixture: ComponentFixture<unknown>): string {
  return (fixture.nativeElement as HTMLElement).textContent ?? '';
}

function employeeFixture(overrides: Partial<Employee> = {}): Employee {
  return {
    id: OWN_EMPLOYEE_ID,
    userId: 'user-1',
    institutionalId: 'SIS-002',
    ci: '4567890LP',
    firstName: 'Funcionaria',
    lastName: 'de Pruebas',
    email: 'funcionaria@agemed.test',
    phone: null,
    departmentId: 'dept-0001',
    departmentName: 'Unidad de Pruebas',
    position: 'Analista',
    hireDate: '2020-01-02',
    recognizedSeniorityDate: '2020-01-02',
    employmentStatus: 'ACTIVO',
    laborRelationType: 'ITEM',
    itemNumber: 10,
    eventualMonths: null,
    contractRelationType: null,
    currentSupervisor: {
      id: 'sup-0001',
      employeeId: OWN_EMPLOYEE_ID,
      supervisorId: 'emp-sup-0001',
      supervisorName: 'Superior de Pruebas',
      validFrom: '2020-01-01',
      validTo: null,
      notes: null,
      createdAt: `${YEAR}-01-01T00:00:00.000Z`,
    },
    createdAt: `${YEAR}-01-01T00:00:00.000Z`,
    updatedAt: `${YEAR}-01-01T00:00:00.000Z`,
    ...overrides,
  };
}

function rulesFixture(overrides: Partial<VacationRequestRules> = {}): VacationRequestRules {
  return {
    permitAnnualLimitDays: '2',
    twoHoursMonthlyLimitMinutes: 120,
    twoHoursAllowedMinutes: [30, 60, 90, 120],
    twoHoursMinimumAnticipationHours: 24,
    aCuentaAnnualLimitDays: '5',
    aCuentaMinimumAnticipationHours: 24,
    markToleranceMinutes: 5,
    attachmentMaxBytes: 2_097_152,
    attachmentMimeTypes: ['application/pdf', 'image/png', 'image/jpeg'],
    halfDayPendingScheduleTypes: ['ESTUDIANTIL_DOCENCIA'],
    holidayInVacationRangePolicy: null,
    notes: ['Política de feriado dentro de vacaciones: EXCLUIR (el feriado no descuenta saldo).'],
    ...overrides,
  };
}

function balanceFixture(): VacationBalanceSummary {
  return {
    employeeId: OWN_EMPLOYEE_ID,
    institutionalId: 'SIS-002',
    employeeName: 'Funcionaria de Pruebas',
    year: YEAR,
    asOfDate: `${YEAR}-01-15`,
    recognizedDays: '22.5',
    reservedDays: '0',
    consumedDays: '2',
    availableDays: '20.5',
    futureAccrualDays: '0',
    accrualEngineEnabled: false,
    aCuentaUsedDays: '0',
    aCuentaLimitDays: '5',
    aCuentaAvailableDays: '5',
    pendingReprogrammingObligations: 0,
    ledgerMovementCount: 1,
    warnings: [],
  };
}

function usageFixture(): VacationRequestUsage {
  return {
    employeeId: OWN_EMPLOYEE_ID,
    institutionalId: 'SIS-002',
    employeeName: 'Funcionaria de Pruebas',
    year: YEAR,
    month: `${YEAR}-01`,
    permitUsedDays: '1',
    permitLimitDays: '2',
    permitAvailableDays: '1',
    aCuentaUsedDays: '0',
    aCuentaLimitDays: '5',
    aCuentaAvailableDays: '5',
    twoHoursUsedMinutes: 60,
    twoHoursLimitMinutes: 120,
    twoHoursAvailableMinutes: 60,
    statusCounts: {
      BORRADOR: 0,
      ELABORADO: 1,
      APROBADO: 0,
      RECHAZADO: 0,
      CONSOLIDADO: 0,
      RECHAZADO_RRHH: 0,
    },
    activeRequests: [],
  };
}

function attachmentFixture(): VacationRequestAttachment {
  return {
    id: 'att-0001',
    requestId: REQUEST_ID,
    fileName: 'respaldo.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 128,
    sha256: 'a'.repeat(64),
    createdAt: `${YEAR}-01-10T10:00:00.000Z`,
    createdBy: 'user-1',
  };
}

function requestFixture(overrides: Partial<VacationRequest> = {}): VacationRequest {
  return {
    id: REQUEST_ID,
    employeeId: OWN_EMPLOYEE_ID,
    institutionalId: 'SIS-002',
    ci: '4567890LP',
    employeeName: 'Funcionaria de Pruebas',
    departmentName: 'Unidad de Pruebas',
    position: 'Analista',
    laborRelationType: 'ITEM',
    itemNumber: 10,
    eventualMonths: null,
    contractRelationType: null,
    vacationType: 'PERMISO_CON_GOCE',
    year: YEAR,
    days: '1',
    justification: 'Trámite personal',
    startDate: `${YEAR}-01-12`,
    endDate: `${YEAR}-01-12`,
    portion: 'DIA_COMPLETO',
    minutes: null,
    dayMoment: null,
    firstMarkTime: null,
    secondMarkTime: null,
    modality: null,
    ruleSnapshot: { mode: 'SINGLE_DAY', markToleranceMinutes: 5 },
    status: 'BORRADOR',
    createdAt: `${YEAR}-01-10T10:00:00.000Z`,
    createdBy: 'user-1',
    updatedAt: `${YEAR}-01-10T10:00:00.000Z`,
    submittedAt: null,
    supervisorDecisionAt: null,
    supervisorDecisionBy: null,
    supervisorDecisionByName: null,
    supervisorDecisionReason: null,
    rrhhDecisionAt: null,
    rrhhDecisionBy: null,
    rrhhDecisionByName: null,
    rrhhDecisionReason: null,
    reservation: null,
    reprogrammingObligation: null,
    attachments: [],
    correlativoAnual: null,
    qrToken: null,
    ...overrides,
  };
}

function historyFixture(overrides: Partial<VacationRequestHistory> = {}): VacationRequestHistory {
  return {
    requestId: REQUEST_ID,
    statusHistory: [
      {
        id: 1,
        requestId: REQUEST_ID,
        fromStatus: null,
        toStatus: 'BORRADOR',
        actorUserId: 'user-1',
        actorName: 'Usuario Pruebas',
        actorKind: 'USUARIO',
        reason: null,
        changedAt: `${YEAR}-01-10T10:00:00.000Z`,
        metadata: null,
      },
    ],
    reservation: null,
    reprogrammingObligation: null,
    movements: [],
    balance: balanceFixture(),
    ...overrides,
  };
}

function blockFixture(): VacationRequestActiveBlock {
  return {
    requestId: 'req-active-9',
    vacationType: 'PERMISO_CON_GOCE',
    status: 'ELABORADO',
    days: '1',
    startDate: `${YEAR}-01-12`,
    endDate: `${YEAR}-01-12`,
    minutes: null,
    submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
  };
}

function previewFixture(overrides: Partial<VacationRequestPreview> = {}): VacationRequestPreview {
  return {
    employeeId: OWN_EMPLOYEE_ID,
    institutionalId: 'SIS-002',
    ci: '4567890LP',
    employeeName: 'Funcionaria de Pruebas',
    departmentName: 'Unidad de Pruebas',
    position: 'Analista',
    laborRelationType: 'ITEM',
    itemNumber: 10,
    eventualMonths: null,
    contractRelationType: null,
    vacationType: 'PERMISO_CON_GOCE',
    year: YEAR,
    startDate: `${YEAR}-01-12`,
    endDate: `${YEAR}-01-12`,
    portion: 'DIA_COMPLETO',
    computedDays: '1',
    minutes: null,
    dayMoment: null,
    firstMarkTime: null,
    secondMarkTime: null,
    modality: null,
    justification: 'Trámite personal',
    justificationRequired: false,
    attachmentRequired: true,
    markToleranceMinutes: 5,
    holidayPolicy: null,
    holidayPolicyApplied: 'NOT_APPLICABLE',
    holidaysInRange: [],
    blockingActiveRequest: null,
    warnings: [],
    valid: true,
    errors: [],
    ...overrides,
  };
}

describe('Páginas de Etapa 5', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Dashboard muestra saldos simples, dos horas restantes y boleta activa', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(RequestDashboardPage, user);
    try {
      const loadingText = text(fixture);
      expect(loadingText).toContain('Cargando saldo y cupo…');
      expect(loadingText).not.toContain('Sin saldo o cupo disponible');

      httpMock
        .expectOne(
          `/api/vacation-balances/employees/${OWN_EMPLOYEE_ID}/summary?year=${YEAR}`,
        )
        .flush(balanceFixture());
      httpMock
        .expectOne(
          `/api/vacation-requests/usage?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`,
        )
        .flush(usageFixture());
      httpMock
        .expectOne(
          `/api/vacation-requests/active-blocks?employeeId=${OWN_EMPLOYEE_ID}`,
        )
        .flush([blockFixture()]);
      httpMock
        .expectOne(`/api/vacation-requests?year=${YEAR}`)
        .flush([requestFixture({ status: 'ELABORADO' })]);

      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).toContain('Mis saldos y boletas');
      expect(content).toContain('Dos horas administrativas');
      expect(content).toContain('1 h');
      expect(content).toContain('Restantes en enero de');
      expect(content).toContain('2 h al mes, no acumulables');
      expect(content).toContain('Vacación programada');
      expect(content).toContain('20.5 días');
      expect(content).toContain('Permiso con goce de haberes');
      expect(content).toContain('Vacación a cuenta');
      expect(content).toContain('Boleta activa');
      expect(content).toContain('Ver boleta (Elaborado)');
      expect(content).toContain('Últimas solicitudes');
      expect(content).not.toContain('Tolerancia de marcado');
      expect(content).not.toContain('Reglas informativas');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Lista separa borradores, enviadas e historial y avisa la boleta bloqueante', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(RequestListPage, user);
    try {
      httpMock.expectOne('/api/vacation-requests').flush([
        requestFixture(),
        requestFixture({
          id: 'req-0002',
          status: 'ELABORADO',
          submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
        }),
        requestFixture({
          id: 'req-0003',
          status: 'CONSOLIDADO',
          days: '2',
          startDate: `${YEAR}-02-02`,
          endDate: `${YEAR}-02-03`,
          vacationType: 'VACACION_PROGRAMADA',
        }),
      ]);
      httpMock
        .expectOne(
          `/api/vacation-requests/active-blocks?employeeId=${OWN_EMPLOYEE_ID}`,
        )
        .flush([blockFixture()]);

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Mis solicitudes y bandejas');
      expect(content).toContain('Borradores');
      expect(content).toContain('Enviadas');
      expect(content).toContain('Historial');
      expect(content).not.toContain('Por aprobar');
      expect(content).not.toContain('Revisión RR. HH.');
      expect(content).toContain('Día completo');
      expect(content).toContain('Boletas activas');

      const component = fixture.componentInstance as unknown as {
        activeTab: { set(value: string): void };
      };
      component.activeTab.set('enviadas');
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('Elaborado');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Formulario de permiso exige adjunto, bloquea boleta activa y confirma el envío', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestFormPage,
      user,
      routeStub({ type: 'PERMISO_CON_GOCE' }),
    );
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    try {
      httpMock.expectOne('/api/employees/me').flush(employeeFixture());
      httpMock.expectOne('/api/vacation-requests/rules').flush(rulesFixture());
      httpMock
        .expectOne(
          `/api/vacation-requests/active-blocks?employeeId=${OWN_EMPLOYEE_ID}`,
        )
        .flush([]);
      httpMock
        .expectOne(
          `/api/vacation-balances/employees/${OWN_EMPLOYEE_ID}/summary?year=${YEAR}`,
        )
        .flush(balanceFixture());
      httpMock
        .expectOne(
          `/api/vacation-requests/usage?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`,
        )
        .flush(usageFixture());
      fixture.detectChanges();
      expect(text(fixture)).toMatch(/disponible\s+1 de 2 día\(s\)/);

      const component = fixture.componentInstance as unknown as {
        form: {
          controls: Record<string, { setValue(value: unknown): void }>;
        };
        attachments: { set(value: VacationRequestAttachment[]): void };
        activeBlocks: { set(value: VacationRequestActiveBlock[]): void };
        formError: () => string | null;
        confirmVisible: () => boolean;
        openSend(): void;
        saveDraft(): void;
        confirmSubmit(): void;
      };
      component.form.controls['startDate'].setValue(`${YEAR}-01-12`);
      component.form.controls['endDate'].setValue(`${YEAR}-01-12`);
      component.form.controls['justification'].setValue('Trámite personal');

      component.openSend();
      expect(component.formError()).toContain('Guarde primero el borrador');

      component.saveDraft();
      const create = httpMock.expectOne('/api/vacation-requests');
      expect(create.request.method).toBe('POST');
      expect(create.request.body).toMatchObject({
        vacationType: 'PERMISO_CON_GOCE',
        year: YEAR,
        startDate: `${YEAR}-01-12`,
        endDate: `${YEAR}-01-12`,
        portion: 'DIA_COMPLETO',
      });
      create.flush(requestFixture());

      component.openSend();
      expect(component.formError()).toContain('requiere al menos un documento de respaldo');

      component.attachments.set([attachmentFixture()]);
      component.activeBlocks.set([blockFixture()]);
      component.openSend();
      expect(component.formError()).toContain('Ya existe una boleta activa');

      component.activeBlocks.set([]);
      component.openSend();
      const preview = httpMock.expectOne('/api/vacation-requests/preview');
      expect(preview.request.method).toBe('POST');
      preview.flush(previewFixture());
      fixture.detectChanges();
      expect(text(fixture)).toContain('4567890LP');
      expect(component.confirmVisible()).toBe(true);

      component.confirmSubmit();
      const update = httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}`);
      expect(update.request.method).toBe('PATCH');
      update.flush(requestFixture());
      const submit = httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}/submit`);
      expect(submit.request.method).toBe('POST');
      submit.flush(requestFixture({ status: 'ELABORADO', submittedAt: new Date().toISOString() }));

      expect(navigate).toHaveBeenCalledWith(
        ['/solicitudes', REQUEST_ID],
        expect.objectContaining({ state: expect.any(Object) }),
      );
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Formulario muestra el superior destino y bloquea envío sin superior vigente, permitiendo guardar borrador', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestFormPage,
      user,
      routeStub({ type: 'VACACION_PROGRAMADA' }),
    );
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    try {
      httpMock
        .expectOne('/api/employees/me')
        .flush(employeeFixture({ currentSupervisor: null }));
      httpMock.expectOne('/api/vacation-requests/rules').flush(rulesFixture());
      httpMock
        .expectOne(`/api/vacation-requests/active-blocks?employeeId=${OWN_EMPLOYEE_ID}`)
        .flush([]);
      httpMock
        .expectOne(
          `/api/vacation-balances/employees/${OWN_EMPLOYEE_ID}/summary?year=${YEAR}`,
        )
        .flush(balanceFixture());
      httpMock
        .expectOne(`/api/vacation-requests/usage?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`)
        .flush(usageFixture());
      await fixture.whenStable();
      fixture.detectChanges();

      const component = fixture.componentInstance as unknown as {
        form: {
          controls: Record<string, { setValue(value: unknown): void }>;
        };
        formError: () => string | null;
        openSend(): void;
        saveDraft(): void;
      };
      expect(text(fixture)).toContain('Sin superior inmediato vigente');
      expect(text(fixture)).toContain('no enviar boletas');

      component.form.controls['startDate'].setValue(`${YEAR}-01-12`);
      component.form.controls['endDate'].setValue(`${YEAR}-01-12`);
      component.form.controls['justification'].setValue('Trámite personal');
      component.openSend();
      expect(component.formError()).toContain('No tiene un superior inmediato vigente');
      httpMock.expectNone('/api/vacation-requests/preview');

      component.saveDraft();
      const create = httpMock.expectOne('/api/vacation-requests');
      expect(create.request.method).toBe('POST');
      create.flush(requestFixture());
      expect(navigate).toHaveBeenCalledWith(
        ['/solicitudes', REQUEST_ID, 'editar'],
        expect.objectContaining({ replaceUrl: true }),
      );
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Formulario muestra el superior inmediato destino de la boleta', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestFormPage,
      user,
      routeStub({ type: 'VACACION_PROGRAMADA' }),
    );
    try {
      httpMock.expectOne('/api/employees/me').flush(employeeFixture());
      httpMock.expectOne('/api/vacation-requests/rules').flush(rulesFixture());
      httpMock
        .expectOne(`/api/vacation-requests/active-blocks?employeeId=${OWN_EMPLOYEE_ID}`)
        .flush([]);
      httpMock
        .expectOne(
          `/api/vacation-balances/employees/${OWN_EMPLOYEE_ID}/summary?year=${YEAR}`,
        )
        .flush(balanceFixture());
      httpMock
        .expectOne(`/api/vacation-requests/usage?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`)
        .flush(usageFixture());
      await fixture.whenStable();
      fixture.detectChanges();

      const content = text(fixture);
      expect(content).toContain('Destino de la boleta');
      expect(content).toContain('Superior de Pruebas');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Formulario avisa y bloquea envío sin saldo de vacaciones o cupo de dos horas', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestFormPage,
      user,
      routeStub({ type: 'VACACION_PROGRAMADA' }),
    );
    try {
      httpMock.expectOne('/api/employees/me').flush(employeeFixture());
      httpMock.expectOne('/api/vacation-requests/rules').flush(rulesFixture());
      httpMock
        .expectOne(`/api/vacation-requests/active-blocks?employeeId=${OWN_EMPLOYEE_ID}`)
        .flush([]);
      httpMock
        .expectOne(
          `/api/vacation-balances/employees/${OWN_EMPLOYEE_ID}/summary?year=${YEAR}`,
        )
        .flush({
          ...balanceFixture(),
          availableDays: '0',
          reservedDays: '2',
          consumedDays: '20.5',
        });
      httpMock
        .expectOne(`/api/vacation-requests/usage?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`)
        .flush(usageFixture());
      fixture.detectChanges();

      const component = fixture.componentInstance as unknown as {
        form: {
          controls: Record<string, { setValue(value: unknown): void }>;
        };
        balanceWarning: () => string | null;
        formError: () => string | null;
        openSend(): void;
      };
      const initialContent = text(fixture);
      expect(initialContent).toContain('Sin saldo o cupo suficiente');
      expect(initialContent).toContain('No tiene saldo de vacaciones disponible');

      component.form.controls['startDate'].setValue(`${YEAR}-01-12`);
      component.form.controls['endDate'].setValue(`${YEAR}-01-13`);
      component.form.controls['justification'].setValue('Vacaciones de prueba');
      fixture.detectChanges();
      expect(component.balanceWarning()).toContain('No tiene saldo de vacaciones');
      component.openSend();
      expect(component.formError()).toContain('No tiene saldo de vacaciones');
      httpMock.expectNone('/api/vacation-requests/preview');

      component.form.controls['vacationType'].setValue('DOS_HORAS_ADMINISTRATIVAS');
      component.form.controls['startDate'].setValue(`${YEAR}-01-12`);
      component.form.controls['minutes'].setValue(120);
      component.form.controls['firstMarkTime'].setValue('08:00');
      fixture.detectChanges();
      expect(component.balanceWarning()).toContain('No tiene cupo suficiente');
      const twoHoursContent = text(fixture);
      expect(twoHoursContent).toContain('Cupo de dos horas administrativas');
      expect(twoHoursContent).toContain('Sin saldo o cupo suficiente');
      component.openSend();
      expect(component.formError()).toContain('No tiene cupo suficiente');
      httpMock.expectNone('/api/vacation-requests/preview');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Formulario bloquea dos horas administrativas para relación laboral Eventual', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestFormPage,
      user,
      routeStub({ type: 'DOS_HORAS_ADMINISTRATIVAS' }),
    );
    try {
      httpMock.expectOne('/api/employees/me').flush(
        employeeFixture({
          laborRelationType: 'EVENTUAL',
          itemNumber: null,
          eventualMonths: 6,
        }),
      );
      httpMock.expectOne('/api/vacation-requests/rules').flush(rulesFixture());
      httpMock
        .expectOne(`/api/vacation-requests/active-blocks?employeeId=${OWN_EMPLOYEE_ID}`)
        .flush([]);
      httpMock
        .expectOne(
          `/api/vacation-balances/employees/${OWN_EMPLOYEE_ID}/summary?year=${YEAR}`,
        )
        .flush(balanceFixture());
      httpMock
        .expectOne(`/api/vacation-requests/usage?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`)
        .flush(usageFixture());
      await fixture.whenStable();
      fixture.detectChanges();

      const component = fixture.componentInstance as unknown as {
        form: {
          controls: Record<string, { setValue(value: unknown): void }>;
        };
        formError: () => string | null;
        openSend(): void;
      };
      const typeOptions = Array.from<HTMLOptionElement>(
        (fixture.nativeElement as HTMLElement).querySelectorAll('#request-type option'),
      );
      const twoHoursOption = typeOptions.find((option) =>
        (option.textContent ?? '').includes('Dos horas administrativas'),
      );
      expect(twoHoursOption?.disabled).toBe(true);
      const content = text(fixture);
      expect(content).toContain('Relación laboral Eventual');
      expect(content).toContain('no es posible solicitar dos horas administrativas');

      component.openSend();
      expect(component.formError()).toContain('relación laboral Eventual');
      httpMock.expectNone('/api/vacation-requests/preview');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Detalle de borrador muestra cabecera completa y vista previa como aprobador', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestDetailPage,
      user,
      routeStub({ id: REQUEST_ID }),
    );
    try {
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}`)
        .flush(requestFixture({ attachments: [attachmentFixture()] }));
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(historyFixture());
      await fixture.whenStable();
      fixture.detectChanges();

      const content = text(fixture);
      expect(content).toContain('Cabecera del funcionario');
      expect(content).toContain('Funcionaria de Pruebas');
      expect(content).toContain('4567890LP');
      expect(content).not.toContain('SIS-002');
      expect(content).toContain('Unidad de Pruebas');
      expect(content).toContain('Analista');
      expect(content).toContain('Item N° 10');
      expect(content).toContain(`${YEAR}-01-12`);
      expect(content).toContain('Trámite personal');
      expect(content).toContain('Vista previa como aprobador');
      expect(content).not.toContain('Resumen de reglas aplicadas al envío');
      expect(content).not.toContain('Reserva, obligaciones y decisiones');
      expect(content).toContain('Historial de estados');
      expect(content).toContain('Boleta creada como');
      expect(content).toContain('Registrado por Usuario Pruebas');
      expect(
        (fixture.nativeElement as HTMLElement).querySelectorAll('.status-timeline__item').length,
      ).toBe(1);

      const previewButton = Array.from<HTMLButtonElement>(
        (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
      ).find((button) => (button.textContent ?? '').includes('Vista previa como aprobador'));
      expect(previewButton).toBeTruthy();
      previewButton!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const bodyText = document.body.textContent ?? '';
      expect(bodyText).toContain('Esta es la vista que verá el inmediato superior');
      expect(bodyText).toContain('4567890LP');
      expect(bodyText).not.toContain('SIS-002');
      expect(bodyText).toContain('Unidad de Pruebas');
      expect(bodyText).toContain('Item N° 10');
      expect(bodyText).toContain('Trámite personal');
      expect(bodyText).toContain('respaldo.pdf');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Detalle de boleta emitida muestra correlativo y QR de verificación', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestDetailPage,
      user,
      routeStub({ id: REQUEST_ID }),
    );
    try {
      const qrToken = 'a'.repeat(48);
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}`)
        .flush(
          requestFixture({
            status: 'ELABORADO',
            submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
            correlativoAnual: `0042/${YEAR}`,
            qrToken,
          }),
        );
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(historyFixture());

      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).toContain(`0042/${YEAR}`);
      expect(content).toContain('Código de verificación');
      expect(content).toContain('Escanea el código para verificar');

      const html = fixture.nativeElement as HTMLElement;
      expect(html.querySelector('.qr-block__image svg')).toBeTruthy();
      const link = html.querySelector<HTMLAnchorElement>('.qr-block__info a');
      expect(link?.getAttribute('href')).toContain(`/verificar/${qrToken}`);
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Detalle de borrador no muestra QR ni correlativo', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(
      RequestDetailPage,
      user,
      routeStub({ id: REQUEST_ID }),
    );
    try {
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}`)
        .flush(requestFixture({ status: 'BORRADOR' }));
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(historyFixture());

      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).not.toContain('Código de verificación');
      expect((fixture.nativeElement as HTMLElement).querySelector('.qr-block')).toBeNull();
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Detalle permite aprobar o rechazar solo al superior asignado', async () => {
    const user = authUser('emp-supervisor-9', [
      'vacation-balances.read',
      'vacation-requests.approve',
    ]);
    const { fixture, httpMock } = await setup(
      RequestDetailPage,
      user,
      routeStub({ id: REQUEST_ID }),
    );
    try {
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}`)
        .flush(
          requestFixture({
            employeeId: OWN_EMPLOYEE_ID,
            status: 'ELABORADO',
            submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
          }),
        );
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(historyFixture());

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Permiso con goce de haberes');
      expect(content).toContain('Funcionaria de Pruebas');
      expect(content).toContain('Unidad de Pruebas');
      expect(content).toContain('Analista');
      expect(content).toContain('Item N° 10');
      expect(content).toContain('Aprobar');
      expect(content).toContain('Rechazar');

      const component = fixture.componentInstance as unknown as {
        openAction(action: string): void;
        actionReason: { set(value: string): void };
        actionError: () => string | null;
        confirmAction(): void;
      };
      component.openAction('reject');
      component.actionReason.set('No cumple requisitos');
      component.confirmAction();
      const reject = httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}/reject`);
      expect(reject.request.method).toBe('POST');
      expect(reject.request.body).toEqual({ reason: 'No cumple requisitos' });
      reject.flush(
        requestFixture({
          employeeId: OWN_EMPLOYEE_ID,
          status: 'RECHAZADO',
          submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
          supervisorDecisionAt: `${YEAR}-01-12T09:00:00.000Z`,
          supervisorDecisionBy: 'user-sup',
          supervisorDecisionByName: 'Superior Pruebas',
          supervisorDecisionReason: 'No cumple requisitos',
        }),
      );
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(
          historyFixture({
            statusHistory: [
              ...historyFixture().statusHistory,
              {
                id: 2,
                requestId: REQUEST_ID,
                fromStatus: 'ELABORADO',
                toStatus: 'RECHAZADO',
                actorUserId: 'user-sup',
                actorName: 'Superior Pruebas',
                actorKind: 'USUARIO',
                reason: 'No cumple requisitos',
                changedAt: `${YEAR}-01-12T09:00:00.000Z`,
                metadata: null,
              },
            ],
          }),
        );

      await fixture.whenStable();
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('Rechazado');
      expect(content).toContain('No cumple requisitos');
      expect(content).toContain('El jefe inmediato rechazó la boleta');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Detalle de RR. HH. exige motivo para rechazar y permite consolidar', async () => {
    const user = authUser('emp-rrhh-7', [
      'vacation-balances.read',
      'vacation-requests.consolidate',
    ]);
    const { fixture, httpMock } = await setup(
      RequestDetailPage,
      user,
      routeStub({ id: REQUEST_ID }),
    );
    try {
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}`)
        .flush(
          requestFixture({
            employeeId: OWN_EMPLOYEE_ID,
            status: 'APROBADO',
            submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
            supervisorDecisionAt: `${YEAR}-01-12T09:00:00.000Z`,
            supervisorDecisionBy: 'user-sup',
          }),
        );
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(historyFixture());

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Consolidar');
      expect(content).toContain('Rechazar RR. HH.');

      const component = fixture.componentInstance as unknown as {
        openAction(action: string): void;
        actionReason: { set(value: string): void };
        actionError: () => string | null;
        confirmAction(): void;
      };
      component.openAction('reject-rrhh');
      component.confirmAction();
      expect(component.actionError()).toContain('motivo obligatorio');
      expect(httpMock.match(`/api/vacation-requests/${REQUEST_ID}/reject-rrhh`).length).toBe(0);

      component.actionReason.set('Documentación insuficiente');
      component.confirmAction();
      const reject = httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}/reject-rrhh`);
      expect(reject.request.body).toEqual({ reason: 'Documentación insuficiente' });
      reject.flush(
        requestFixture({
          employeeId: OWN_EMPLOYEE_ID,
          status: 'RECHAZADO_RRHH',
          submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
          supervisorDecisionAt: `${YEAR}-01-12T09:00:00.000Z`,
          supervisorDecisionBy: 'user-sup',
          rrhhDecisionAt: `${YEAR}-01-13T09:00:00.000Z`,
          rrhhDecisionBy: 'user-rrhh',
          rrhhDecisionReason: 'Documentación insuficiente',
        }),
      );
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(
          historyFixture({
            statusHistory: [
              ...historyFixture().statusHistory,
              {
                id: 2,
                requestId: REQUEST_ID,
                fromStatus: 'APROBADO',
                toStatus: 'RECHAZADO_RRHH',
                actorUserId: 'user-rrhh',
                actorName: 'Usuario RRHH',
                actorKind: 'USUARIO',
                reason: 'Documentación insuficiente',
                changedAt: `${YEAR}-01-13T09:00:00.000Z`,
                metadata: null,
              },
            ],
          }),
        );

      await fixture.whenStable();
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('Rechazado por RR. HH.');
      expect(content).toContain('Documentación insuficiente');
      expect(content).toContain('RR. HH. rechazó la boleta');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });
});
