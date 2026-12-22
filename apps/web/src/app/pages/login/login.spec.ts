import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { AuthResponse } from '@rrhh/contracts';
import { vi } from 'vitest';
import { authInterceptor } from '../../core/auth.interceptor';
import { AuthService } from '../../core/auth.service';
import { Login } from './login';

const AUTH_RESPONSE: AuthResponse = {
  accessToken: 'token-login',
  tokenType: 'Bearer',
  expiresIn: 900,
  user: {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'funcionario@agemed.test',
    firstName: 'María José',
    lastName: 'Flores Gutiérrez',
    roles: ['FUNCIONARIO'],
    permissions: [],
    employeeId: null,
  },
};

function fillInput(element: HTMLElement, selector: string, value: string): void {
  const input = element.querySelector(selector) as HTMLInputElement | null;
  if (!input) {
    throw new Error(`No se encontró el campo ${selector}`);
  }
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Login', () => {
  let httpMock: HttpTestingController;
  let navigateByUrl: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    navigateByUrl = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
  });

  it('muestra el título institucional y valida campos vacíos sin llamar a la API', async () => {
    const fixture = TestBed.createComponent(Login);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toContain(
      'Sistema de Gestión de Recursos Humanos',
    );
    const button = element.querySelector('button');
    expect(button).not.toBeNull();
    button?.click();
    fixture.detectChanges();
    expect(element.textContent).toContain('Ingrese su correo electrónico y contraseña.');
  });

  it('envía credenciales, guarda la sesión y navega al inicio', async () => {
    const fixture = TestBed.createComponent(Login);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    fillInput(element, '#login-email', '  funcionario@agemed.test ');
    fillInput(element, '#login-password', 'Clave-Prueba-2026!');
    await fixture.whenStable();
    element.querySelector('button')?.click();

    const request = httpMock.expectOne('/api/auth/login');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      email: 'funcionario@agemed.test',
      password: 'Clave-Prueba-2026!',
    });
    request.flush(AUTH_RESPONSE);

    expect(navigateByUrl).toHaveBeenCalledWith('/');
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
  });

  it('muestra el mensaje de error de la API cuando las credenciales son inválidas', async () => {
    const fixture = TestBed.createComponent(Login);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    fillInput(element, '#login-email', 'funcionario@agemed.test');
    fillInput(element, '#login-password', 'Mala-Clave-2026');
    await fixture.whenStable();
    element.querySelector('button')?.click();
    fixture.detectChanges();

    const request = httpMock.expectOne('/api/auth/login');
    request.flush(
      { error: { code: 'INVALID_CREDENTIALS', message: 'Credenciales inválidas' } },
      { status: 401, statusText: 'Unauthorized' },
    );
    fixture.detectChanges();

    expect(element.textContent).toContain('Credenciales inválidas');
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
  });
});
