import { TestBed } from '@angular/core/testing';
import type { ActivatedRouteSnapshot, RouterStateSnapshot, UrlTree } from '@angular/router';
import { provideRouter, Router } from '@angular/router';
import { authGuard, permissionGuard, publicOnlyGuard } from './auth.guards';
import { AuthService } from './auth.service';

interface AuthStub {
  isAuthenticated: boolean;
  permissions: string[];
}

function setup(stub: AuthStub): Router {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          isAuthenticated: () => stub.isAuthenticated,
          hasPermission: (permission: string) => stub.permissions.includes(permission),
        },
      },
    ],
  });
  return TestBed.inject(Router);
}

const dummyRoute = {} as ActivatedRouteSnapshot;
const dummyState = {} as RouterStateSnapshot;

describe('authGuard y publicOnlyGuard', () => {
  it('authGuard redirige a /login cuando no hay sesión', () => {
    const router = setup({ isAuthenticated: false, permissions: [] });
    const result = TestBed.runInInjectionContext(() => authGuard(dummyRoute, dummyState));
    expect(router.serializeUrl(result as UrlTree)).toBe('/login');
  });

  it('authGuard permite el acceso con sesión activa', () => {
    setup({ isAuthenticated: true, permissions: [] });
    const result = TestBed.runInInjectionContext(() => authGuard(dummyRoute, dummyState));
    expect(result).toBe(true);
  });

  it('publicOnlyGuard redirige al inicio si ya existe sesión', () => {
    const router = setup({ isAuthenticated: true, permissions: [] });
    const result = TestBed.runInInjectionContext(() => publicOnlyGuard(dummyRoute, dummyState));
    expect(router.serializeUrl(result as UrlTree)).toBe('/');
  });

  it('permissionGuard permite solo con el permiso requerido', () => {
    const router = setup({ isAuthenticated: true, permissions: ['employees.read'] });
    const allowed = TestBed.runInInjectionContext(() =>
      permissionGuard('employees.read')(dummyRoute, dummyState),
    );
    expect(allowed).toBe(true);

    const denied = TestBed.runInInjectionContext(() =>
      permissionGuard('users.manage')(dummyRoute, dummyState),
    );
    expect(router.serializeUrl(denied as UrlTree)).toBe('/');
  });

  it('permissionGuard permite cuando se cumple al menos uno de varios permisos', () => {
    setup({ isAuthenticated: true, permissions: ['employees.read.scope'] });
    const allowed = TestBed.runInInjectionContext(() =>
      permissionGuard('employees.read', 'employees.read.scope')(dummyRoute, dummyState),
    );
    expect(allowed).toBe(true);

    const router = setup({ isAuthenticated: true, permissions: ['calendar.read'] });
    const denied = TestBed.runInInjectionContext(() =>
      permissionGuard('employees.read', 'employees.read.scope')(dummyRoute, dummyState),
    );
    expect(router.serializeUrl(denied as UrlTree)).toBe('/');
  });
});
