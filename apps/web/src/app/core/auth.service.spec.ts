import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { AuthResponse, AuthUser } from '@rrhh/contracts';
import { vi } from 'vitest';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';

const DEMO_USER: AuthUser = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'mflores',
  email: 'funcionario@agemed.test',
  firstName: 'María José',
  lastName: 'Flores Gutiérrez',
  roles: ['FUNCIONARIO'],
  permissions: ['employees.read.scope'],
  employeeId: '22222222-2222-4222-8222-222222222222',
};

function authResponse(accessToken: string): AuthResponse {
  return { accessToken, tokenType: 'Bearer', expiresIn: 900, user: DEMO_USER };
}

describe('AuthService e interceptor', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
  });

  it('inicia sesión, guarda el token en memoria y expone permisos', () => {
    let receivedUser = '';
    service.login({ username: DEMO_USER.username, password: 'Clave-Prueba-2026!' }).subscribe((user) => {
      receivedUser = user.username;
    });

    const request = httpMock.expectOne('/api/auth/login');
    expect(request.request.method).toBe('POST');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.body).toEqual({
      username: DEMO_USER.username,
      password: 'Clave-Prueba-2026!',
    });
    request.flush(authResponse('token-1'));

    expect(receivedUser).toBe(DEMO_USER.username);
    expect(service.isAuthenticated()).toBe(true);
    expect(service.accessToken()).toBe('token-1');
    expect(service.hasPermission('employees.read.scope')).toBe(true);
    expect(service.hasPermission('users.manage')).toBe(false);
    expect(service.hasRole('FUNCIONARIO')).toBe(true);
  });

  it('adjunta el token y renueva sesión una sola vez ante un 401', () => {
    service.login({ username: DEMO_USER.username, password: 'Clave-Prueba-2026!' }).subscribe();
    httpMock.expectOne('/api/auth/login').flush(authResponse('token-1'));

    let result: unknown;
    const http = TestBed.inject(HttpClient);
    http.get('/api/employees/me').subscribe((value) => {
      result = value;
    });

    const first = httpMock.expectOne('/api/employees/me');
    expect(first.request.headers.get('Authorization')).toBe('Bearer token-1');
    first.flush(
      { error: { code: 'TOKEN_EXPIRED', message: 'Token expirado' } },
      { status: 401, statusText: 'Unauthorized' },
    );

    const refresh = httpMock.expectOne('/api/auth/refresh');
    expect(refresh.request.method).toBe('POST');
    expect(refresh.request.withCredentials).toBe(true);
    expect(refresh.request.headers.has('Authorization')).toBe(false);
    refresh.flush(authResponse('token-2'));

    const retry = httpMock.expectOne('/api/employees/me');
    expect(retry.request.headers.get('Authorization')).toBe('Bearer token-2');
    retry.flush({ ok: true });

    expect(result).toEqual({ ok: true });
    expect(service.accessToken()).toBe('token-2');
  });

  it('cierra sesión, limpia el estado y navega al login', () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    service.login({ username: DEMO_USER.username, password: 'Clave-Prueba-2026!' }).subscribe();
    httpMock.expectOne('/api/auth/login').flush(authResponse('token-1'));

    service.logout().subscribe();
    const logout = httpMock.expectOne('/api/auth/logout');
    expect(logout.request.method).toBe('POST');
    logout.flush(null, { status: 204, statusText: 'No Content' });

    expect(service.isAuthenticated()).toBe(false);
    expect(service.accessToken()).toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });
});
