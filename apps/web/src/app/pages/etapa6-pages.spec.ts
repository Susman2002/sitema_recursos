import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Type } from '@angular/core';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  type ParamMap,
} from '@angular/router';
import type {
  AuthUser,
  PermissionCode,
  VacationBalanceSummary,
  VacationProgrammingOverview,
  VacationReprogrammingRequest,
  VacationRequest,
  VacationRequestHistory,
} from '@rrhh/contracts';
import { vi } from 'vitest';
import { AuthService } from '../core/auth.service';
import { RequestDetailPage } from './requests/request-detail';
import { RequestListPage } from './requests/request-list';
import { ReprogrammingListPage } from './requests/reprogramming-list';

const OWN_EMPLOYEE_ID = 'emp-own-0001';
const REQUEST_ID = 'req-0001';
const REPROGRAMMING_ID = 'reprog-0001';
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

function routeStub(options: { id?: string; query?: Record<string, string> }): Partial<ActivatedRoute> {
  const paramMap: ParamMap = convertToParamMap(options.id ? { id: options.id } : {});
  const queryParamMap: ParamMap = convertToParamMap(options.query ?? {});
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

function balanceFixture(): VacationBalanceSummary {
  return {
    employeeId: OWN_EMPLOYEE_ID,
    institutionalId: 'SIS-002',
    employeeName: 'Funcionaria de Pruebas',
    year: YEAR,
    asOfDate: `${YEAR}-01-15`,
    recognizedDays: '22.5',
    reservedDays: '2',
    consumedDays: '0',
    availableDays: '20.5',
    futureAccrualDays: '0',
    accrualEngineEnabled: false,
    aCuentaUsedDays: '0',
    aCuentaLimitDays: '5',
    aCuentaAvailableDays: '5',
    pendingReprogrammingObligations: 0,
    ledgerMovementCount: 2,
    warnings: [],
  };
}

function requestFixture(overrides: Partial<VacationRequest> = {}): VacationRequest {
  return {
    id: REQUEST_ID,
    employeeId: 'emp-subordinate-1',
    institutionalId: 'SIS-010',
    ci: '4567890LP',
    employeeName: 'Funcionario Subordinado',
    departmentName: 'Unidad de Pruebas',
    position: 'Analista',
    laborRelationType: 'ITEM',
    itemNumber: 10,
    eventualMonths: null,
    contractRelationType: null,
    vacationType: 'VACACION_PROGRAMADA',
    year: YEAR,
    days: '2',
    justification: 'Vacaciones programadas',
    startDate: `${YEAR}-03-09`,
    endDate: `${YEAR}-03-10`,
    portion: 'DIA_COMPLETO',
    minutes: null,
    dayMoment: null,
    firstMarkTime: null,
    secondMarkTime: null,
    modality: null,
    ruleSnapshot: { mode: 'RANGE' },
    status: 'ELABORADO',
    createdAt: `${YEAR}-01-10T10:00:00.000Z`,
    createdBy: 'user-func',
    updatedAt: `${YEAR}-01-10T10:00:00.000Z`,
    submittedAt: `${YEAR}-01-11T09:00:00.000Z`,
    supervisorDecisionAt: null,
    supervisorDecisionBy: null,
    supervisorDecisionByName: null,
    supervisorDecisionReason: null,
    rrhhDecisionAt: null,
    rrhhDecisionBy: null,
    rrhhDecisionByName: null,
    rrhhDecisionReason: null,
    reservation: {
      id: 'res-0001',
      requestId: REQUEST_ID,
      employeeId: 'emp-subordinate-1',
      year: YEAR,
      reservedDays: '2',
      status: 'ACTIVA',
      createdAt: `${YEAR}-01-11T09:00:00.000Z`,
      createdBy: 'user-1',
      releasedAt: null,
      releasedBy: null,
      releaseReason: null,
      consumedAt: null,
      consumedBy: null,
    },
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
        actorUserId: 'user-func',
        actorName: 'Funcionario Subordinado',
        actorKind: 'USUARIO',
        reason: null,
        changedAt: `${YEAR}-01-10T10:00:00.000Z`,
        metadata: null,
      },
      {
        id: 2,
        requestId: REQUEST_ID,
        fromStatus: 'BORRADOR',
        toStatus: 'ELABORADO',
        actorUserId: 'user-func',
        actorName: 'Funcionario Subordinado',
        actorKind: 'USUARIO',
        reason: null,
        changedAt: `${YEAR}-01-11T09:00:00.000Z`,
        metadata: { reservationId: 'res-0001' },
      },
    ],
    reservation: requestFixture().reservation,
    reprogrammingObligation: null,
    movements: [
      {
        id: 10,
        employeeId: 'emp-subordinate-1',
        year: YEAR,
        movementType: 'RESERVA',
        amountDays: '2',
        reason: 'Reserva por envío de boleta',
        effectiveDate: `${YEAR}-01-11`,
        occurredAt: `${YEAR}-01-11T09:00:00.000Z`,
        actorUserId: 'user-func',
        actorName: 'Funcionario Subordinado',
        actorKind: 'USUARIO',
        referenceType: 'VACATION_REQUEST',
        referenceId: REQUEST_ID,
        idempotencyKey: 'reserva-req-0001',
        metadata: null,
      },
    ],
    balance: balanceFixture(),
    ...overrides,
  };
}

function reprogrammingFixture(
  overrides: Partial<VacationReprogrammingRequest> = {},
): VacationReprogrammingRequest {
  return {
    id: REPROGRAMMING_ID,
    employeeId: OWN_EMPLOYEE_ID,
    institutionalId: 'SIS-002',
    employeeName: 'Funcionaria de Pruebas',
    year: YEAR,
    currentStartDate: `${YEAR}-06-01`,
    currentEndDate: `${YEAR}-06-02`,
    newStartDate: `${YEAR}-06-08`,
    newEndDate: `${YEAR}-06-09`,
    reason: 'Viaje familiar reprogramado',
    relatedRequestId: null,
    relatedRequestType: null,
    relatedRequestStatus: null,
    relatedObligationStatus: null,
    status: 'PENDIENTE',
    createdBy: 'user-1',
    createdByName: 'Funcionaria de Pruebas',
    createdAt: `${YEAR}-05-01T10:00:00.000Z`,
    reviewedBy: null,
    reviewedByName: null,
    reviewedAt: null,
    reviewReason: null,
    appliedVersionId: null,
    appliedVersionNumber: null,
    ...overrides,
  };
}

function programmingFixture(
  overrides: Partial<VacationProgrammingOverview> = {},
): VacationProgrammingOverview {
  return {
    employeeId: OWN_EMPLOYEE_ID,
    institutionalId: 'SIS-002',
    employeeName: 'Funcionaria de Pruebas',
    year: YEAR,
    current: {
      id: 'ver-0002',
      employeeId: OWN_EMPLOYEE_ID,
      institutionalId: 'SIS-002',
      employeeName: 'Funcionaria de Pruebas',
      year: YEAR,
      versionNumber: 2,
      startDate: `${YEAR}-06-08`,
      endDate: `${YEAR}-06-09`,
      source: 'REPROGRAMACION',
      reprogrammingRequestId: REPROGRAMMING_ID,
      createdBy: 'user-rrhh',
      createdByName: 'Usuario RRHH',
      createdAt: `${YEAR}-05-02T10:00:00.000Z`,
    },
    versions: [
      {
        id: 'ver-0002',
        employeeId: OWN_EMPLOYEE_ID,
        institutionalId: 'SIS-002',
        employeeName: 'Funcionaria de Pruebas',
        year: YEAR,
        versionNumber: 2,
        startDate: `${YEAR}-06-08`,
        endDate: `${YEAR}-06-09`,
        source: 'REPROGRAMACION',
        reprogrammingRequestId: REPROGRAMMING_ID,
        createdBy: 'user-rrhh',
        createdByName: 'Usuario RRHH',
        createdAt: `${YEAR}-05-02T10:00:00.000Z`,
      },
      {
        id: 'ver-0001',
        employeeId: OWN_EMPLOYEE_ID,
        institutionalId: 'SIS-002',
        employeeName: 'Funcionaria de Pruebas',
        year: YEAR,
        versionNumber: 1,
        startDate: `${YEAR}-06-01`,
        endDate: `${YEAR}-06-02`,
        source: 'PROGRAMACION_ANTERIOR',
        reprogrammingRequestId: REPROGRAMMING_ID,
        createdBy: 'user-rrhh',
        createdByName: 'Usuario RRHH',
        createdAt: `${YEAR}-05-02T10:00:00.000Z`,
      },
    ],
    ...overrides,
  };
}

describe('Páginas de Etapa 6', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Bandeja del jefe inmediato consulta el endpoint real y muestra subordinados', async () => {
    const user = authUser('emp-supervisor-9', [
      'vacation-balances.read',
      'vacation-requests.approve',
    ]);
    const { fixture, httpMock } = await setup(RequestListPage, user);
    try {
      httpMock.expectOne('/api/vacation-requests').flush([]);
      httpMock
        .expectOne('/api/vacation-requests/active-blocks?employeeId=emp-supervisor-9')
        .flush([]);
      httpMock
        .expectOne('/api/vacation-requests/approver-inbox')
        .flush([requestFixture()]);
      expect(httpMock.match('/api/vacation-requests/rrhh-inbox').length).toBe(0);

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Por aprobar (1)');
      expect(content).not.toContain('Revisión RR. HH.');

      const component = fixture.componentInstance as unknown as {
        activeTab: { set(value: string): void };
      };
      component.activeTab.set('aprobar');
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('SIS-010');
      expect(content).toContain('Funcionario Subordinado');
      expect(content).toContain('Elaborado');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Bandeja del jefe abre directamente la pestaña indicada en ?tab=', async () => {
    const user = authUser('emp-supervisor-9', [
      'vacation-balances.read',
      'vacation-requests.approve',
    ]);
    const { fixture, httpMock } = await setup(
      RequestListPage,
      user,
      routeStub({ query: { tab: 'aprobar' } }),
    );
    try {
      httpMock.expectOne('/api/vacation-requests').flush([]);
      httpMock
        .expectOne('/api/vacation-requests/active-blocks?employeeId=emp-supervisor-9')
        .flush([]);
      httpMock
        .expectOne('/api/vacation-requests/approver-inbox')
        .flush([requestFixture()]);

      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).toContain('Por aprobar (1)');
      expect(content).toContain('Funcionario Subordinado');
      expect(content).toContain('Elaborado');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Bandeja de RR. HH. consulta el endpoint real de aprobadas', async () => {
    const user = authUser('emp-rrhh-7', [
      'vacation-balances.read',
      'vacation-requests.consolidate',
    ]);
    const { fixture, httpMock } = await setup(RequestListPage, user);
    try {
      httpMock.expectOne('/api/vacation-requests').flush([]);
      httpMock
        .expectOne('/api/vacation-requests/active-blocks?employeeId=emp-rrhh-7')
        .flush([]);
      httpMock
        .expectOne('/api/vacation-requests/rrhh-inbox')
        .flush([requestFixture({ status: 'APROBADO' })]);
      expect(httpMock.match('/api/vacation-requests/approver-inbox').length).toBe(0);

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Revisión RR. HH. (1)');
      expect(content).not.toContain('Por aprobar');

      const component = fixture.componentInstance as unknown as {
        activeTab: { set(value: string): void };
      };
      component.activeTab.set('rrhh');
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('Funcionario Subordinado');
      expect(content).toContain('Aprobado');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Detalle muestra historial, reserva y exige motivo al jefe inmediato', async () => {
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
      httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}`).flush(requestFixture());
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(historyFixture());

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Historial de estados');
      expect(content).toContain('Borrador');
      expect(content).toContain('Elaborado');
      expect(content).toContain('Cambió de');
      expect(content).toContain('Registrado por Funcionario Subordinado');
      expect(
        (fixture.nativeElement as HTMLElement).querySelectorAll('.status-timeline__item').length,
      ).toBe(2);
      expect(content).not.toContain('Resumen de reglas aplicadas al envío');
      expect(content).not.toContain('Reserva, obligaciones y decisiones');
      expect(content).toContain('Movimientos de saldo y reserva');
      expect(content).toContain('Reserva por envío de boleta');

      const component = fixture.componentInstance as unknown as {
        openAction(action: string): void;
        actionReason: { set(value: string): void };
        actionError: () => string | null;
        confirmAction(): void;
      };
      component.openAction('reject');
      component.confirmAction();
      expect(component.actionError()).toContain('motivo obligatorio');
      expect(httpMock.match(`/api/vacation-requests/${REQUEST_ID}/reject`).length).toBe(0);

      component.actionReason.set('Falta de personal');
      component.confirmAction();
      const reject = httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}/reject`);
      expect(reject.request.method).toBe('POST');
      expect(reject.request.body).toEqual({ reason: 'Falta de personal' });
      reject.flush(
        requestFixture({
          status: 'RECHAZADO',
          supervisorDecisionAt: `${YEAR}-01-12T09:00:00.000Z`,
          supervisorDecisionBy: 'user-1',
          supervisorDecisionByName: 'Superior Pruebas',
          supervisorDecisionReason: 'Falta de personal',
          reservation: {
            ...requestFixture().reservation!,
            status: 'LIBERADA',
            releasedAt: `${YEAR}-01-12T09:00:00.000Z`,
            releasedBy: 'user-1',
          },
        }),
      );
      httpMock
        .expectOne(`/api/vacation-requests/${REQUEST_ID}/history`)
        .flush(
          historyFixture({
            statusHistory: [
              ...historyFixture().statusHistory,
              {
                id: 3,
                requestId: REQUEST_ID,
                fromStatus: 'ELABORADO',
                toStatus: 'RECHAZADO',
                actorUserId: 'user-1',
                actorName: 'Superior Pruebas',
                actorKind: 'USUARIO',
                reason: 'Falta de personal',
                changedAt: `${YEAR}-01-12T09:00:00.000Z`,
                metadata: { reservationId: 'res-0001' },
              },
            ],
          }),
        );

      await fixture.whenStable();
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('Rechazado');
      expect(content).toContain('Falta de personal');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Detalle identifica actor SISTEMA en el rechazo automático', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, ['vacation-balances.read']);
    const { fixture, httpMock } = await setup(
      RequestDetailPage,
      user,
      routeStub({ id: REQUEST_ID }),
    );
    try {
      httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}`).flush(
        requestFixture({
          employeeId: OWN_EMPLOYEE_ID,
          status: 'RECHAZADO',
          supervisorDecisionAt: `${YEAR}-01-13T09:00:00.000Z`,
          supervisorDecisionBy: null,
          supervisorDecisionByName: null,
          supervisorDecisionReason:
            'Rechazo automático por falta de respuesta del jefe inmediato',
          reservation: {
            ...requestFixture().reservation!,
            employeeId: OWN_EMPLOYEE_ID,
            status: 'LIBERADA',
            releasedAt: `${YEAR}-01-13T09:00:00.000Z`,
            releasedBy: null,
          },
        }),
      );
      httpMock.expectOne(`/api/vacation-requests/${REQUEST_ID}/history`).flush(
        historyFixture({
          statusHistory: [
            ...historyFixture().statusHistory,
            {
              id: 3,
              requestId: REQUEST_ID,
              fromStatus: 'ELABORADO',
              toStatus: 'RECHAZADO',
              actorUserId: null,
              actorName: null,
              actorKind: 'SISTEMA',
              reason: 'Rechazo automático por falta de respuesta del jefe inmediato',
              changedAt: `${YEAR}-01-13T09:00:00.000Z`,
              metadata: { reservationId: 'res-0001' },
            },
          ],
        }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).toContain('SISTEMA');
      expect(content).toContain('Rechazo automático por falta de respuesta');
      expect(content).not.toContain('Aprobar');
      expect(content).not.toContain('Consolidar');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Funcionario crea reprogramación directa a RR. HH. y consulta versiones', async () => {
    const user = authUser(OWN_EMPLOYEE_ID, [
      'vacation-balances.read',
      'vacation-requests.write',
    ]);
    const { fixture, httpMock } = await setup(ReprogrammingListPage, user);
    try {
      httpMock.expectOne('/api/vacation-reprogrammings').flush([
        reprogrammingFixture({
          status: 'APROBADA',
          reviewedBy: 'user-rrhh',
          reviewedByName: 'Usuario RRHH',
          reviewedAt: `${YEAR}-05-02T10:00:00.000Z`,
          appliedVersionId: 'ver-0002',
          appliedVersionNumber: 2,
        }),
      ]);
      httpMock
        .expectOne(
          `/api/vacation-reprogrammings/programming?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`,
        )
        .flush(programmingFixture());
      httpMock
        .expectOne(
          `/api/vacation-requests?employeeId=${OWN_EMPLOYEE_ID}&vacationType=VACACION_A_CUENTA`,
        )
        .flush([
          requestFixture({
            id: 'req-ac-0001',
            employeeId: OWN_EMPLOYEE_ID,
            vacationType: 'VACACION_A_CUENTA',
            days: '1',
            reprogrammingObligation: {
              id: 'oblig-0001',
              requestId: 'req-ac-0001',
              reservationId: 'res-ac-0001',
              employeeId: OWN_EMPLOYEE_ID,
              institutionalId: 'SIS-002',
              employeeName: 'Funcionaria de Pruebas',
              year: YEAR,
              days: '1',
              origin: 'VACACION_A_CUENTA',
              status: 'PENDIENTE',
              createdAt: `${YEAR}-01-10T10:00:00.000Z`,
              createdBy: 'user-1',
              resolvedAt: null,
              resolvedBy: null,
            },
          }),
        ]);

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Reprogramación de vacaciones');
      expect(content).toContain('Versión 2');
      expect(content).toContain('Historial de versiones de programación');
      expect(content).toContain('PROGRAMACION_ANTERIOR');
      expect(content).toContain('Nueva solicitud de reprogramación');
      expect(content).toContain('Mis solicitudes de reprogramación');
      expect(content).not.toContain('Bandeja de RR. HH.');

      const component = fixture.componentInstance as unknown as {
        currentStartDate: { set(value: string): void };
        currentEndDate: { set(value: string): void };
        newStartDate: { set(value: string): void };
        newEndDate: { set(value: string): void };
        reason: { set(value: string): void };
        relatedRequestId: { set(value: string): void };
        formError: () => string | null;
        submitCreate(): void;
      };
      component.currentStartDate.set(`${YEAR}-06-01`);
      component.currentEndDate.set(`${YEAR}-06-02`);
      component.newStartDate.set(`${YEAR}-06-08`);
      component.newEndDate.set(`${YEAR}-06-09`);
      component.submitCreate();
      expect(component.formError()).toContain('motivo es obligatorio');
      expect(httpMock.match('/api/vacation-reprogrammings').length).toBe(0);

      component.reason.set('Viaje familiar reprogramado');
      component.relatedRequestId.set('req-ac-0001');
      component.submitCreate();
      const create = httpMock.expectOne('/api/vacation-reprogrammings');
      expect(create.request.method).toBe('POST');
      expect(create.request.body).toEqual({
        year: YEAR,
        currentStartDate: `${YEAR}-06-01`,
        currentEndDate: `${YEAR}-06-02`,
        newStartDate: `${YEAR}-06-08`,
        newEndDate: `${YEAR}-06-09`,
        reason: 'Viaje familiar reprogramado',
        relatedRequestId: 'req-ac-0001',
      });
      create.flush(reprogrammingFixture());

      httpMock.expectOne('/api/vacation-reprogrammings').flush([reprogrammingFixture()]);
      httpMock
        .expectOne(
          `/api/vacation-reprogrammings/programming?employeeId=${OWN_EMPLOYEE_ID}&year=${YEAR}`,
        )
        .flush(programmingFixture());
      httpMock
        .expectOne(
          `/api/vacation-requests?employeeId=${OWN_EMPLOYEE_ID}&vacationType=VACACION_A_CUENTA`,
        )
        .flush([]);

      await fixture.whenStable();
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('enviada directamente a RR. HH.');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('RR. HH. revisa reprogramaciones: rechazo exige motivo y aprobación aplica versión', async () => {
    const user = authUser(null, [
      'vacation-balances.read',
      'vacation-requests.consolidate',
    ]);
    const { fixture, httpMock } = await setup(ReprogrammingListPage, user);
    try {
      httpMock
        .expectOne('/api/vacation-reprogrammings')
        .flush([reprogrammingFixture()]);

      await fixture.whenStable();
      fixture.detectChanges();
      let content = text(fixture);
      expect(content).toContain('Bandeja de RR. HH. — reprogramaciones pendientes');
      expect(content).toContain('Funcionaria de Pruebas');
      expect(content).toContain('Viaje familiar reprogramado');
      expect(content).not.toContain('Nueva solicitud de reprogramación');

      const component = fixture.componentInstance as unknown as {
        openDecision(item: VacationReprogrammingRequest, action: string): void;
        decisionReason: { set(value: string): void };
        decisionError: () => string | null;
        confirmDecision(): void;
      };
      component.openDecision(reprogrammingFixture(), 'reject');
      component.confirmDecision();
      expect(component.decisionError()).toContain('motivo obligatorio');
      expect(
        httpMock.match(`/api/vacation-reprogrammings/${REPROGRAMMING_ID}/reject`).length,
      ).toBe(0);

      component.decisionReason.set('No cumple lineamiento institucional');
      component.confirmDecision();
      const reject = httpMock.expectOne(
        `/api/vacation-reprogrammings/${REPROGRAMMING_ID}/reject`,
      );
      expect(reject.request.body).toEqual({ reason: 'No cumple lineamiento institucional' });
      reject.flush(
        reprogrammingFixture({
          status: 'RECHAZADA',
          reviewedBy: 'user-rrhh',
          reviewedByName: 'Usuario RRHH',
          reviewedAt: `${YEAR}-05-03T10:00:00.000Z`,
          reviewReason: 'No cumple lineamiento institucional',
        }),
      );

      const pending2 = reprogrammingFixture({ id: 'reprog-0002' });
      httpMock
        .expectOne('/api/vacation-reprogrammings')
        .flush([
          reprogrammingFixture({
            status: 'RECHAZADA',
            reviewedBy: 'user-rrhh',
            reviewedByName: 'Usuario RRHH',
            reviewedAt: `${YEAR}-05-03T10:00:00.000Z`,
            reviewReason: 'No cumple lineamiento institucional',
          }),
          pending2,
        ]);

      await fixture.whenStable();
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('Rechazada');
      expect(content).toContain('Motivo: No cumple lineamiento institucional');

      component.openDecision(pending2, 'approve');
      component.confirmDecision();
      const approve = httpMock.expectOne(
        '/api/vacation-reprogrammings/reprog-0002/approve',
      );
      expect(approve.request.body).toEqual({ reason: null });
      approve.flush(
        reprogrammingFixture({
          id: 'reprog-0002',
          status: 'APROBADA',
          reviewedBy: 'user-rrhh',
          reviewedByName: 'Usuario RRHH',
          reviewedAt: `${YEAR}-05-04T10:00:00.000Z`,
          appliedVersionId: 'ver-0003',
          appliedVersionNumber: 3,
        }),
      );
      httpMock.expectOne('/api/vacation-reprogrammings').flush([]);

      await fixture.whenStable();
      fixture.detectChanges();
      content = text(fixture);
      expect(content).toContain('Se creó una versión nueva');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });
});
