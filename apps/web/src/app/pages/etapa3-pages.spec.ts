import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Type } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { PermissionCode } from '@rrhh/contracts';
import { vi } from 'vitest';
import { AuthService } from '../core/auth.service';
import { CalendarPage } from './calendar/calendar';
import { InitialBalancesPage } from './initial-balances/initial-balances';
import { ParametersPage } from './parameters/parameters';
import { SchedulesPage } from './schedules/schedules';

function authWith(permissions: PermissionCode[]): Partial<AuthService> {
  return {
    hasPermission: (permission: PermissionCode) => permissions.includes(permission),
  };
}

async function setup<T>(
  component: Type<T>,
  permissions: PermissionCode[],
): Promise<{ fixture: ComponentFixture<T>; httpMock: HttpTestingController }> {
  await TestBed.configureTestingModule({
    imports: [component],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: authWith(permissions) },
    ],
  }).compileComponents();
  const httpMock = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  return { fixture, httpMock };
}

describe('Páginas de Etapa 3', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Horarios muestra el catálogo y oculta acciones de escritura sin permiso', async () => {
    const { fixture, httpMock } = await setup(SchedulesPage, ['schedules.read']);
    try {
      const request = httpMock.expectOne('/api/schedules');
      expect(request.request.method).toBe('GET');
      request.flush([]);
      await fixture.whenStable();
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('Horarios de trabajo');
      expect(text).toContain('No hay horarios registrados');
      expect(text).not.toContain('Nuevo horario');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Parámetros carga escalas, tasas y mantiene el motor desactivado', async () => {
    const { fixture, httpMock } = await setup(ParametersPage, ['vacation-rules.read']);
    try {
      httpMock.expectOne('/api/vacation-rules/entitlements').flush([
        {
          id: 'v1',
          versionNumber: 1,
          effectiveFrom: '2000-01-01',
          status: 'PENDING_RRHH',
          sourceReference: 'AGENTS.md §6',
          notes: null,
          createdAt: '2026-12-22T00:00:00.000Z',
          ranges: [{ id: 'r1', minYears: 2, maxYears: 5, annualDays: '20.0000' }],
        },
      ]);
      httpMock.expectOne('/api/vacation-rules/accrual').flush({
        engineEnabled: false,
        enginePendingReason: 'Pendiente de confirmación (#2).',
        precisionNote: 'Cálculo con precisión decimal.',
        warnings: ['0.0835 × 240 = 20.04'],
        versions: [
          {
            id: 'a1',
            versionNumber: 1,
            effectiveFrom: '2027-01-01',
            status: 'PENDING_RRHH',
            sourceReference: 'Propuesta',
            notes: null,
            createdAt: '2026-12-22T00:00:00.000Z',
            rates: [{ annualEntitlementDays: '20.00', dailyRate: '0.0835' }],
          },
        ],
      });
      await fixture.whenStable();
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('Parámetros de vacaciones');
      expect(text).toContain('Fronteras exactas');
      expect(text).toContain('Pendiente RR. HH.');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Calendario informa política sin definir y no bloquea la consulta de lectura', async () => {
    const { fixture, httpMock } = await setup(CalendarPage, ['calendar.read']);
    try {
      httpMock.expectOne('/api/calendar/settings').flush({
        holidayInVacationRangePolicy: null,
        holidayPolicyPending: true,
        accrualEngineEnabled: false,
        updatedAt: null,
        notes: ['Política pendiente (#1).'],
      });
      httpMock.expectOne('/api/calendar/years').flush([]);
      await fixture.whenStable();
      fixture.detectChanges();
      const element = fixture.nativeElement as HTMLElement;
      const text = element.textContent ?? '';
      expect(text).toContain('Calendario laboral y feriados');
      expect(text).toContain('Sin definir (pendiente #1)');
      expect(text).not.toContain('Nueva gestión');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Saldos iniciales muestra conciliación y oculta la importación sin permiso de escritura', async () => {
    const { fixture, httpMock } = await setup(InitialBalancesPage, ['initial-balances.read']);
    try {
      httpMock
        .expectOne((request) => request.url.startsWith('/api/initial-balances?'))
        .flush({ year: new Date().getFullYear(), imports: [], balances: [] });
      httpMock
        .expectOne((request) => request.url.startsWith('/api/initial-balances/reconciliation?'))
        .flush({
          year: new Date().getFullYear(),
          format: 'TECHNICAL_PROVISIONAL_V1',
          formatPending: true,
          planillaTotalBalanceDays: '0',
          planillaTotalCarriedOverDays: '0',
          ledgerTotalDays: '0',
          ledgerCarriedOverDays: '0',
          ledgerNewDays: '0',
          differenceDays: '0',
          reconciled: true,
          importCount: 0,
          balanceCount: 0,
          imports: [],
          rows: [],
          warnings: ['Formato técnico provisional (#10).'],
        });
      await fixture.whenStable();
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('Saldos iniciales');
      expect(text).toContain('No hay importaciones de saldos iniciales');
      expect(text).toContain('Conciliado');
      expect(text).not.toContain('Nueva importación');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });
});
