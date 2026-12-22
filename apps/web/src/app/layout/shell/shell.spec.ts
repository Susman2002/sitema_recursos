import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AuthUser, PermissionCode } from '@rrhh/contracts';
import { vi } from 'vitest';
import { AuthService } from '../../core/auth.service';
import { Shell } from './shell';

function userWith(permissions: PermissionCode[]): AuthUser {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'demo@agemed.test',
    firstName: 'Demo',
    lastName: 'Prueba',
    roles: ['FUNCIONARIO'],
    permissions,
    employeeId: null,
  };
}

function setup(permissions: PermissionCode[]): HTMLElement {
  const currentUser = signal<AuthUser | null>(userWith(permissions));
  TestBed.configureTestingModule({
    imports: [Shell],
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          user: currentUser.asReadonly(),
          hasPermission: (permission: PermissionCode) => permissions.includes(permission),
          logout: vi.fn(),
          changePassword: vi.fn(),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(Shell);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('Shell', () => {
  it('oculta enlaces administrativos cuando el usuario no tiene permisos', () => {
    const element = setup([]);
    const links = Array.from(element.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(links).toContain('Inicio');
    expect(links).toContain('Funcionarios');
    expect(links).not.toContain('Unidades');
    expect(links).not.toContain('Jerarquías');
    expect(links).not.toContain('Usuarios y roles');
  });

  it('muestra los enlaces administrativos según los permisos del backend', () => {
    const element = setup(['departments.read', 'hierarchy.write', 'users.manage']);
    const links = Array.from(element.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(links).toContain('Unidades');
    expect(links).toContain('Jerarquías');
    expect(links).toContain('Usuarios y roles');
  });
});
