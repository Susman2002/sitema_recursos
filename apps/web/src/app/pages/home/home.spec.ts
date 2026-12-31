import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type {
  AuthUser,
  PermissionCode,
  VacationBalanceSummary,
  VacationRequest,
  VacationRequestUsage,
} from '@rrhh/contracts';
import { AuthService } from '../../core/auth.service';
import { Home } from './home';

const YEAR = new Date().getFullYear();

function authUser(
  roles: AuthUser['roles'],
  employeeId: string | null,
  permissions: PermissionCode[],
): AuthUser {
  return {
    id: 'user-1',
    username: 'usuario',
    email: 'usuario@agemed.test',
    firstName: 'Ana',
    lastName: 'Pérez',
    roles,
    permissions,
    employeeId,
  };
}

function balanceFixture(): VacationBalanceSummary {
  return {
    employeeId: 'emp-0001',
    institutionalId: 'FUN-001',
    employeeName: 'Ana Pérez',
    year: YEAR,
    asOfDate: `${YEAR}-01-15`,
    recognizedDays: '15',
    reservedDays: '0',
    consumedDays: '2.5',
    availableDays: '12.5',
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
    employeeId: 'emp-0001',
    institutionalId: 'FUN-001',
    employeeName: 'Ana Pérez',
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

function requestFixture(overrides: Partial<VacationRequest> = {}): VacationRequest {
  return {
    id: 'req-0001',
    employeeId: 'emp-0001',
    institutionalId: 'FUN-001',
    ci: '4567890LP',
    employeeName: 'Ana Pérez',
    departmentName: 'Unidad de Pruebas',
    position: 'Analista',
    laborRelationType: 'ITEM',
    itemNumber: 10,
    eventualMonths: null,
    contractRelationType: null,
    vacationType: 'VACACION_PROGRAMADA',
    year: YEAR,
    days: '2',
    justification: 'Viaje familiar',
    startDate: `${YEAR}-02-02`,
    endDate: `${YEAR}-02-03`,
    portion: 'DIA_COMPLETO',
    minutes: null,
    dayMoment: null,
    firstMarkTime: null,
    secondMarkTime: null,
    modality: null,
    ruleSnapshot: null,
    status: 'ELABORADO',
    createdAt: `${YEAR}-01-10T10:00:00.000Z`,
    createdBy: 'user-1',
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
    reservation: null,
    reprogrammingObligation: null,
    attachments: [],
    correlativoAnual: null,
    qrToken: null,
    ...overrides,
  };
}

interface HomeAuthStub {
  user: AuthUser | null;
  hasPermission: (permission: PermissionCode) => boolean;
}

async function setup(user: HomeAuthStub | null = null) {
  const authStub = user ?? {
    user: null,
    hasPermission: () => false,
  };
  await TestBed.configureTestingModule({
    imports: [Home],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          user: computed(() => authStub.user),
          hasPermission: (permission: PermissionCode) => authStub.hasPermission(permission),
        },
      },
    ],
  }).compileComponents();
  const httpMock = TestBed.inject(HttpTestingController);
  return { httpMock };
}

describe('Home', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('muestra API y base de datos conectadas cuando el health es ok', async () => {
    const { httpMock } = await setup();
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    const request = httpMock.expectOne('/api/health');
    request.flush({
      status: 'ok',
      service: 'rrhh-api',
      timestamp: '2026-12-21T00:00:00.000Z',
      database: { status: 'up' },
    });

    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('OK');
    expect(text).toContain('CONECTADA');
  });

  it('muestra error cuando no se puede contactar con la API', async () => {
    const { httpMock } = await setup();
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    const request = httpMock.expectOne('/api/health');
    request.flush(
      { error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } },
      { status: 500, statusText: 'Server Error' },
    );

    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('No se pudo contactar con la API.');
  });

  it('para FUNCIONARIO muestra solo saldos disponibles y el estado de su boleta emitida', async () => {
    const { httpMock } = await setup({
      user: authUser(
        ['FUNCIONARIO'],
        'emp-0001',
        ['vacation-balances.read', 'vacation-requests.write'],
      ),
      hasPermission: (permission) =>
        ['vacation-balances.read', 'vacation-requests.write'].includes(permission),
    });
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    httpMock
      .expectOne(`/api/vacation-balances/employees/emp-0001/summary?year=${YEAR}`)
      .flush(balanceFixture());
    httpMock
      .expectOne(`/api/vacation-requests/usage?employeeId=emp-0001&year=${YEAR}`)
      .flush(usageFixture());
    httpMock
      .expectOne(`/api/vacation-requests?year=${YEAR}`)
      .flush([
        requestFixture(),
        requestFixture({
          id: 'req-draft',
          status: 'BORRADOR',
          submittedAt: null,
        }),
      ]);
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Mis saldos disponibles');
    expect(text).toContain('12.5 días');
    expect(text).toContain('Vacación a cuenta');
    expect(text).toContain('5 días');
    expect(text).toContain('Dos horas administrativas');
    expect(text).toContain('1 h');
    expect(text).toContain('Estado de mi boleta');
    expect(text).toContain('Elaborado');
    expect(text).not.toContain('Estado del sistema');
    expect(text).toContain('Bienvenido/a, Ana Pérez');
    expect(text).toContain('Que tengas un excelente día');
    httpMock.expectNone('/api/health');
  });

  it('para FUNCIONARIO sin funcionario vinculado no consulta saldos', async () => {
    const { httpMock } = await setup({
      user: authUser(['FUNCIONARIO'], null, ['vacation-balances.read']),
      hasPermission: (permission) => permission === 'vacation-balances.read',
    });
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('no tiene un funcionario vinculado');
    httpMock.expectNone('/api/health');
  });

  it('para APROBADOR muestra bienvenida, pendientes e historial sin datos de sesión ni estado del sistema', async () => {
    const permissions: PermissionCode[] = [
      'vacation-balances.read',
      'vacation-requests.approve',
    ];
    const { httpMock } = await setup({
      user: authUser(['APROBADOR'], 'emp-sup-0001', permissions),
      hasPermission: (permission) => permissions.includes(permission),
    });
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    httpMock.expectOne('/api/vacation-requests/approver-inbox').flush([
      requestFixture({ id: 'req-pend-1', employeeName: 'Subordinado Primero' }),
      requestFixture({
        id: 'req-pend-2',
        employeeName: 'Subordinado Segundo',
        vacationType: 'DOS_HORAS_ADMINISTRATIVAS',
        days: null,
        minutes: 60,
        portion: null,
      }),
    ]);
    httpMock.expectOne('/api/vacation-requests/approver-decisions').flush([
      requestFixture({
        id: 'req-dec-1',
        employeeName: 'Subordinado Rechazado',
        status: 'RECHAZADO',
        supervisorDecisionAt: `${YEAR}-01-12T09:00:00.000Z`,
        supervisorDecisionReason: 'No hay disponibilidad en las fechas',
      }),
      requestFixture({
        id: 'req-dec-2',
        employeeName: 'Subordinado Aprobado',
        status: 'APROBADO',
        supervisorDecisionAt: `${YEAR}-01-13T09:00:00.000Z`,
        supervisorDecisionReason: null,
      }),
    ]);
    httpMock.expectNone('/api/health');

    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const content = element.textContent ?? '';

    expect(content).toContain('Hola, Ana Pérez');
    expect(content).toContain('Bienvenido/a al panel');
    expect(content).toContain('Solicitudes de tus subordinados');
    expect(content).toContain('2 solicitud(es)');
    expect(content).toContain('Subordinado Primero');
    expect(content).toContain('Subordinado Segundo');
    // Sin datos de sesión ni estado del sistema
    expect(content).not.toContain('Datos de la sesión');
    expect(content).not.toContain('Sesión iniciada como');
    expect(content).not.toContain('Estado del sistema');
    expect(content).not.toContain('Bienvenido/a, Ana Pérez');

    // Historial de decisiones del aprobador
    expect(content).toContain('Últimas boletas que aprobaste o rechazaste');
    expect(content).toContain('Subordinado Rechazado');
    expect(content).toContain('No hay disponibilidad en las fechas');
    expect(content).toContain('Subordinado Aprobado');
    expect(content).toContain('Rechazado');
    expect(content).toContain('Aprobado');
    expect(content).toContain('Fecha de decisión');

    // La bienvenida es lo primero que se ve
    expect(content.indexOf('Hola, Ana Pérez')).toBeLessThan(
      content.indexOf('Solicitudes de tus subordinados'),
    );
    expect(content.indexOf('Solicitudes de tus subordinados')).toBeLessThan(
      content.indexOf('Últimas boletas que aprobaste o rechazaste'),
    );

    const hrefs = Array.from(element.querySelectorAll('a')).map(
      (anchor) => anchor.getAttribute('href') ?? '',
    );
    expect(hrefs.some((href) => href.includes('/solicitudes/req-pend-1'))).toBe(true);
    expect(hrefs.some((href) => href.includes('/solicitudes/req-dec-1'))).toBe(true);
    expect(
      hrefs.some((href) => href.includes('/solicitudes/lista') && href.includes('tab=aprobar')),
    ).toBe(true);
  });

  it('para APROBADOR sin datos informa que todo está al día y no hay decisiones', async () => {
    const permissions: PermissionCode[] = [
      'vacation-balances.read',
      'vacation-requests.approve',
    ];
    const { httpMock } = await setup({
      user: authUser(['APROBADOR'], 'emp-sup-0001', permissions),
      hasPermission: (permission) => permissions.includes(permission),
    });
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    httpMock.expectOne('/api/vacation-requests/approver-inbox').flush([]);
    httpMock.expectOne('/api/vacation-requests/approver-decisions').flush([]);
    httpMock.expectNone('/api/health');

    await fixture.whenStable();
    fixture.detectChanges();
    const content = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(content).toContain('Hola, Ana Pérez');
    expect(content).toContain(
      'No tienes solicitudes de tus subordinados pendientes de revisión. Todo al día.',
    );
    expect(content).toContain('Aún no has aprobado ni rechazado boletas.');
    expect(content).not.toContain('Estado del sistema');
  });

  it('para RR. HH. sin permiso de aprobación no consulta la bandeja del aprobador', async () => {
    const permissions: PermissionCode[] = ['vacation-balances.read', 'vacation-requests.consolidate'];
    const { httpMock } = await setup({
      user: authUser(['RRHH'], 'emp-rrhh-0001', permissions),
      hasPermission: (permission) => permissions.includes(permission),
    });
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    httpMock.expectOne('/api/health').flush({
      status: 'ok',
      service: 'rrhh-api',
      timestamp: '2026-12-31T00:00:00.000Z',
      database: { status: 'up' },
    });
    httpMock.expectNone('/api/vacation-requests/approver-inbox');
    httpMock.expectNone('/api/vacation-requests/approver-decisions');

    await fixture.whenStable();
    fixture.detectChanges();
    const content = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(content).toContain('Bienvenido/a, Ana Pérez');
    expect(content).not.toContain('Solicitudes de tus subordinados');
    // RR. HH. conserva su vista con estado del sistema
    expect(content).toContain('Estado del sistema');
  });
});
