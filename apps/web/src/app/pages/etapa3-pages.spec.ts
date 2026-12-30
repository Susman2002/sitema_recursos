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

  it('Calendario informa política sin definir y oculta acciones de escritura sin permiso', async () => {
    const { fixture, httpMock } = await setup(CalendarPage, ['calendar.read']);
    try {
      httpMock.expectOne('/api/calendar/settings').flush({
        holidayInVacationRangePolicy: null,
        holidayPolicyPending: true,
        accrualEngineEnabled: false,
        updatedAt: null,
        notes: ['Política sin definir: los rangos con feriados se bloquean.'],
      });
      httpMock.expectOne('/api/calendar/years').flush([]);
      await fixture.whenStable();
      fixture.detectChanges();
      const element = fixture.nativeElement as HTMLElement;
      const text = element.textContent ?? '';
      expect(text).toContain('Calendario laboral y feriados');
      expect(text).toContain('Sin definir (bloquea rangos con feriados)');
      expect(text).not.toContain('Nueva gestión');
      expect(text).not.toContain('Nuevo feriado');
      expect(text).not.toContain('Importar lista');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('Calendario muestra política EXCLUIR, feriados oficiales y alta manual/importación con escritura', async () => {
    const { fixture, httpMock } = await setup(CalendarPage, ['calendar.read', 'calendar.write']);
    try {
      httpMock.expectOne('/api/calendar/settings').flush({
        holidayInVacationRangePolicy: 'EXCLUIR',
        holidayPolicyPending: false,
        accrualEngineEnabled: false,
        updatedAt: '2026-12-28T00:00:00.000Z',
        notes: ['Política vigente: EXCLUIR (el feriado no descuenta saldo).'],
      });
      httpMock.expectOne('/api/calendar/years').flush([
        {
          id: 'year-2026',
          year: 2026,
          name: 'Gestión 2026',
          notes: 'Feriados nacionales oficiales 2026.',
          active: true,
          holidaysCount: 2,
          createdAt: '2026-12-28T00:00:00.000Z',
          updatedAt: '2026-12-28T00:00:00.000Z',
        },
      ]);
      httpMock.expectOne('/api/calendar/holidays?year=2026').flush([
        {
          id: 'h-1',
          calendarYearId: 'year-2026',
          year: 2026,
          date: '2026-01-01',
          name: 'Año Nuevo',
          isOfficial: true,
          notes: 'DS 2750',
          createdAt: '2026-12-28T00:00:00.000Z',
          updatedAt: '2026-12-28T00:00:00.000Z',
        },
        {
          id: 'h-2',
          calendarYearId: 'year-2026',
          year: 2026,
          date: '2026-01-02',
          name: 'Feriado adicional por Año Nuevo',
          isOfficial: true,
          notes: 'DS 5510',
          createdAt: '2026-12-28T00:00:00.000Z',
          updatedAt: '2026-12-28T00:00:00.000Z',
        },
      ]);
      await fixture.whenStable();
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('EXCLUIR (no descuenta el feriado)');
      expect(text).toContain('Gestión 2026');
      expect(text).toContain('Año Nuevo');
      expect(text).toContain('Feriado adicional por Año Nuevo');
      expect(text).toContain('Oficial');
      expect(text).toContain('Nuevo feriado');
      expect(text).toContain('Importar lista');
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
        .flush(reconciliationFixture(new Date().getFullYear()));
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

  it('Saldos iniciales descarga plantillas y carga archivos Excel/CSV con confirmación', async () => {
    const year = new Date().getFullYear();
    const { fixture, httpMock } = await setup(InitialBalancesPage, [
      'initial-balances.read',
      'initial-balances.write',
    ]);
    try {
      httpMock
        .expectOne((request) => request.url.startsWith('/api/initial-balances?'))
        .flush({ year, imports: [], balances: [] });
      httpMock
        .expectOne((request) => request.url.startsWith('/api/initial-balances/reconciliation?'))
        .flush(reconciliationFixture(year));
      await fixture.whenStable();
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent ?? '').toContain(
        'Nueva importación',
      );

      const component = fixture.componentInstance as unknown as {
        form: {
          year: number | null;
          sourceReference: string;
          authorizationReference: string;
          notes: string;
        };
        openImport(): void;
        downloadTemplate(format: 'xlsx' | 'csv'): void;
        onFileSelected(event: Event): void;
        runPreview(): void;
        commit(): void;
        formError: () => string | null;
        preview: () => { valid: boolean } | null;
        success: () => string | null;
      };

      component.downloadTemplate('xlsx');
      const templateXlsx = httpMock.expectOne('/api/initial-balances/template?format=xlsx');
      expect(templateXlsx.request.method).toBe('GET');
      templateXlsx.flush(
        new Blob(['xlsx'], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      );
      component.downloadTemplate('csv');
      const templateCsv = httpMock.expectOne('/api/initial-balances/template?format=csv');
      templateCsv.flush(new Blob(['csv'], { type: 'text/csv' }));

      component.openImport();
      fixture.detectChanges();
      const badFile = new File(['x'], 'saldos.xls', { type: 'application/vnd.ms-excel' });
      component.onFileSelected({
        target: { files: [badFile], value: 'C:\\fakepath\\saldos.xls' },
      } as unknown as Event);
      expect(component.formError()).toContain('Excel (.xlsx) o CSV (.csv)');

      const file = new File(
        ['institutionalId,balanceDays,carriedOverDays,evidenceReference\nSIS-001,15,5,ACTA-1\n'],
        'saldos.csv',
        { type: 'text/csv' },
      );
      component.onFileSelected({
        target: { files: [file], value: 'C:\\fakepath\\saldos.csv' },
      } as unknown as Event);
      expect(component.form.sourceReference).toBe('saldos.csv');
      fixture.detectChanges();
      component.runPreview();
      const previewRequest = httpMock.expectOne((request) =>
        request.url.startsWith('/api/initial-balances/file/preview?'),
      );
      expect(previewRequest.request.method).toBe('POST');
      const previewUrl = new URL(previewRequest.request.url, 'http://localhost');
      expect(previewUrl.searchParams.get('year')).toBe(String(year));
      expect(previewUrl.searchParams.get('sourceReference')).toBe('saldos.csv');
      expect(previewUrl.searchParams.get('filename')).toBe('saldos.csv');
      expect(previewRequest.request.headers.get('Content-Type')).toBe('text/csv');
      previewRequest.flush({
        format: 'TECHNICAL_PROVISIONAL_V1',
        formatPending: true,
        year,
        sourceReference: 'saldos.csv',
        authorizationReferencePresent: false,
        valid: true,
        rowCount: 1,
        validRowCount: 1,
        totalBalanceDays: '15',
        totalCarriedOverDays: '5',
        computedNewDays: '10',
        errors: [],
        rows: [
          {
            rowIndex: 0,
            institutionalId: 'SIS-001',
            employeeId: 'emp-1',
            employeeName: 'Funcionario Prueba',
            employmentStatus: 'ACTIVO',
            departmentCode: 'COD-1',
            departmentName: 'Unidad Prueba',
            reportedDepartmentCode: 'COD-1',
            reportedDepartmentName: 'Unidad Prueba',
            balanceDays: '15',
            carriedOverDays: '5',
            evidenceReference: 'ACTA-1',
            notes: null,
            valid: true,
          },
        ],
        warnings: ['Formato técnico provisional (#10).'],
      });
      expect(component.preview()?.valid).toBe(true);

      component.form.authorizationReference = 'AUT-001';
      component.commit();
      const commitRequest = httpMock.expectOne((request) =>
        request.url.startsWith('/api/initial-balances/file/commit?'),
      );
      const commitUrl = new URL(commitRequest.request.url, 'http://localhost');
      expect(commitUrl.searchParams.get('authorizationReference')).toBe('AUT-001');
      expect(commitUrl.searchParams.get('filename')).toBe('saldos.csv');
      expect(commitRequest.request.headers.get('Content-Type')).toBe('text/csv');
      commitRequest.flush({
        id: 'imp-1',
        year,
        format: 'TECHNICAL_PROVISIONAL_V1',
        sourceReference: 'saldos.csv',
        authorizationReference: 'AUT-001',
        rowCount: 1,
        totalBalanceDays: '15',
        totalCarriedOverDays: '5',
        importedBy: 'user-1',
        importedByName: 'Usuario Pruebas',
        importedAt: `${year}-01-15T10:00:00.000Z`,
        rows: [
          {
            id: 'bal-1',
            importId: 'imp-1',
            employeeId: 'emp-1',
            institutionalId: 'SIS-001',
            employeeName: 'Funcionario Prueba',
            year,
            balanceDays: '15',
            carriedOverDays: '5',
            evidenceReference: 'ACTA-1',
            notes: null,
            createdAt: `${year}-01-15T10:00:00.000Z`,
          },
        ],
      });
      expect(component.success()).toContain('Importación confirmada');
      httpMock
        .expectOne((request) => request.url.startsWith('/api/initial-balances?'))
        .flush({ year, imports: [], balances: [] });
      httpMock
        .expectOne((request) => request.url.startsWith('/api/initial-balances/reconciliation?'))
        .flush(reconciliationFixture(year));
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });
});

function reconciliationFixture(year: number) {
  return {
    year,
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
  };
}
