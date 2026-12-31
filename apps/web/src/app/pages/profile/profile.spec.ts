import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Employee } from '@rrhh/contracts';
import { ProfilePage } from './profile';

function employeeFixture(overrides: Partial<Employee> = {}): Employee {
  return {
    id: 'emp-0001',
    userId: 'user-1',
    institutionalId: 'FUN-001',
    ci: '4567890LP',
    firstName: 'Ana',
    lastName: 'Pérez',
    email: 'ana@agemed.test',
    phone: '70001234',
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
      employeeId: 'emp-0001',
      supervisorId: 'emp-sup-1',
      supervisorName: 'Luis Gómez',
      validFrom: '2023-01-01',
      validTo: null,
      notes: null,
      createdAt: '2023-01-01T00:00:00.000Z',
    },
    createdAt: '2020-01-02T00:00:00.000Z',
    updatedAt: '2020-01-02T00:00:00.000Z',
    ...overrides,
  };
}

async function setup() {
  await TestBed.configureTestingModule({
    imports: [ProfilePage],
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  }).compileComponents();
  const httpMock = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(ProfilePage);
  fixture.detectChanges();
  return { fixture, httpMock };
}

describe('ProfilePage', () => {
  it('muestra los datos personales, laborales y el superior inmediato vigente', async () => {
    const { fixture, httpMock } = await setup();
    try {
      const request = httpMock.expectOne('/api/employees/me');
      expect(request.request.method).toBe('GET');
      request.flush(employeeFixture());
      await fixture.whenStable();
      fixture.detectChanges();

      const content = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(content).toContain('Mi perfil');
      expect(content).toContain('Ana Pérez');
      expect(content).toContain('4567890LP');
      expect(content).toContain('Unidad de Pruebas');
      expect(content).toContain('Analista');
      expect(content).toContain('Item N° 10');
      expect(content).toContain('Activo');
      expect(content).toContain('Luis Gómez');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('avisa cuando el usuario no tiene ficha de funcionario vinculada', async () => {
    const { fixture, httpMock } = await setup();
    try {
      httpMock.expectOne('/api/employees/me').flush(
        {
          error: {
            code: 'EMPLOYEE_NOT_LINKED',
            message: 'El usuario no tiene un funcionario vinculado',
          },
        },
        { status: 403, statusText: 'Forbidden' },
      );
      await fixture.whenStable();
      fixture.detectChanges();

      const content = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(content).toContain('no tiene una ficha de funcionario vinculada');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });

  it('indica cuando no existe superior inmediato asignado', async () => {
    const { fixture, httpMock } = await setup();
    try {
      httpMock.expectOne('/api/employees/me').flush(
        employeeFixture({ currentSupervisor: null }),
      );
      await fixture.whenStable();
      fixture.detectChanges();

      const content = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(content).toContain('Sin superior asignado');
      expect(content).toContain('enviar boletas');
      httpMock.verify();
    } finally {
      httpMock.verify();
    }
  });
});
