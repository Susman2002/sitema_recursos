import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  type ParamMap,
} from '@angular/router';
import type { VacationRequestVerification } from '@rrhh/contracts';
import { VerifyPage } from './verify';

const TOKEN = 'a'.repeat(48);
const YEAR = new Date().getFullYear();

function verificationFixture(
  overrides: Partial<VacationRequestVerification> = {},
): VacationRequestVerification {
  return {
    correlativoAnual: `0042/${YEAR}`,
    vacationType: 'VACACION_PROGRAMADA',
    year: YEAR,
    status: 'APROBADO',
    employeeName: 'Funcionaria de Pruebas',
    departmentName: 'Unidad de Pruebas',
    startDate: `${YEAR}-03-02`,
    endDate: `${YEAR}-03-06`,
    days: '5',
    minutes: null,
    portion: 'DIA_COMPLETO',
    submittedAt: `${YEAR}-02-20T09:00:00.000Z`,
    supervisorDecisionAt: `${YEAR}-02-21T10:30:00.000Z`,
    supervisorDecisionByName: 'Superior de Pruebas',
    supervisorDecisionReason: null,
    rrhhDecisionAt: null,
    rrhhDecisionByName: null,
    rrhhDecisionReason: null,
    ...overrides,
  };
}

async function setup(
  token = TOKEN,
): Promise<{ fixture: ComponentFixture<VerifyPage>; httpMock: HttpTestingController }> {
  const paramMap: ParamMap = convertToParamMap({ token });
  await TestBed.configureTestingModule({
    imports: [VerifyPage],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            paramMap,
            queryParamMap: convertToParamMap({}),
          } as ActivatedRoute['snapshot'],
        },
      },
    ],
  }).compileComponents();
  const httpMock = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(VerifyPage);
  fixture.detectChanges();
  return { fixture, httpMock };
}

function text(fixture: ComponentFixture<unknown>): string {
  return (fixture.nativeElement as HTMLElement).textContent ?? '';
}

describe('Página pública de verificación de boleta', () => {
  it('muestra los datos mínimos de trazabilidad al escanear el QR', async () => {
    const { fixture, httpMock } = await setup();
    try {
      httpMock
        .expectOne(`/api/vacation-requests/verify/${TOKEN}`)
        .flush(verificationFixture());

      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).toContain('Verificación de boleta');
      expect(content).toContain('Aprobado');
      expect(content).toContain(`0042/${YEAR}`);
      expect(content).toContain('Funcionaria de Pruebas');
      expect(content).toContain('Unidad de Pruebas');
      expect(content).toContain('Vacación programada');
      expect(content).toContain('Enviada al superior');
      expect(content).toContain('Jefe inmediato');
      expect(content).toContain('Superior de Pruebas');
      expect(content).toContain('no contiene datos personales en claro');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('muestra el motivo de rechazo del superior cuando existe', async () => {
    const { fixture, httpMock } = await setup();
    try {
      httpMock
        .expectOne(`/api/vacation-requests/verify/${TOKEN}`)
        .flush(
          verificationFixture({
            status: 'RECHAZADO',
            supervisorDecisionReason: 'No hay disponibilidad en las fechas',
          }),
        );

      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).toContain('Rechazado');
      expect(content).toContain('No hay disponibilidad en las fechas');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('informa cuando el código de verificación no es válido', async () => {
    const { fixture, httpMock } = await setup();
    try {
      httpMock.expectOne(`/api/vacation-requests/verify/${TOKEN}`).flush(
        {
          error: {
            code: 'VERIFICATION_NOT_FOUND',
            message: 'Código de verificación no encontrado',
          },
        },
        { status: 404, statusText: 'Not Found' },
      );

      await fixture.whenStable();
      fixture.detectChanges();
      const content = text(fixture);
      expect(content).toContain('Código de verificación no encontrado');
      expect(content).toContain('Ir al inicio');
      expect(content).not.toContain('Funcionaria de Pruebas');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });
});
