import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AuthUser, PermissionCode } from '@rrhh/contracts';
import { vi } from 'vitest';
import { AuthService } from '../../core/auth.service';
import { Shell } from './shell';

function userWith(permissions: PermissionCode[], roles: AuthUser['roles'] = ['FUNCIONARIO']): AuthUser {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    username: 'demo',
    email: 'demo@agemed.test',
    firstName: 'Demo',
    lastName: 'Prueba',
    roles,
    permissions,
    employeeId: null,
  };
}

function setup(
  permissions: PermissionCode[],
  roles: AuthUser['roles'] = ['FUNCIONARIO'],
): HTMLElement {
  TestBed.resetTestingModule();
  const currentUser = signal<AuthUser | null>(userWith(permissions, roles));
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
  it('muestra la barra lateral con marca, usuario y navegación con iconos', () => {
    const element = setup([]);
    const sidebar = element.querySelector('aside.shell__sidebar');
    expect(sidebar).not.toBeNull();
    const text = sidebar?.textContent ?? '';
    expect(text).toContain('AGEMED');
    expect(text).toContain('Demo Prueba');
    expect(text).toContain('demo');
    expect(text).toContain('demo@agemed.test');
    expect(text).toContain('Cambiar contraseña');
    expect(text).toContain('Salir');
    expect(sidebar?.querySelector('nav a i.pi') ?? null).not.toBeNull();
  });

  it('oculta enlaces administrativos cuando el usuario no tiene permisos', () => {
    const element = setup([]);
    const links = Array.from(element.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(links).toContain('Inicio');
    expect(links).toContain('Mi perfil');
    expect(links).not.toContain('Funcionarios');
    expect(links).not.toContain('Unidades');
    expect(links).not.toContain('Jerarquías');
    expect(links).not.toContain('Horarios');
    expect(links).not.toContain('Parámetros');
    expect(links).not.toContain('Calendario');
    expect(links).not.toContain('Saldos iniciales');
    expect(links).not.toContain('Usuarios y roles');
  });

  it('muestra los enlaces administrativos según los permisos del backend', () => {
    const element = setup([
      'departments.read',
      'hierarchy.write',
      'schedules.read',
      'vacation-rules.read',
      'calendar.read',
      'initial-balances.read',
      'users.manage',
    ]);
    const links = Array.from(element.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(links).toContain('Unidades');
    expect(links).toContain('Jerarquías');
    expect(links).toContain('Horarios');
    expect(links).toContain('Parámetros');
    expect(links).toContain('Calendario');
    expect(links).toContain('Saldos iniciales');
    expect(links).toContain('Usuarios y roles');
  });

  it('el calendario está disponible para quien solo tiene calendar.read', () => {
    const element = setup(['calendar.read']);
    const links = Array.from(element.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(links).toContain('Calendario');
    expect(links).not.toContain('Horarios');
    expect(links).not.toContain('Parámetros');
    expect(links).not.toContain('Saldos iniciales');
  });

  it('muestra Funcionarios solo con permiso de lectura de funcionarios', () => {
    const withRead = setup(['employees.read']);
    const readLinks = Array.from(withRead.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(readLinks).toContain('Funcionarios');

    const withScope = setup(['employees.read.scope']);
    const scopeLinks = Array.from(withScope.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(scopeLinks).toContain('Funcionarios');
  });

  it('oculta Unidades al aprobador aunque tenga departments.read', () => {
    const approver = setup(
      [
        'departments.read',
        'employees.read.scope',
        'vacation-balances.read',
        'vacation-requests.approve',
      ],
      ['APROBADOR'],
    );
    const approverLinks = Array.from(approver.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(approverLinks).not.toContain('Unidades');
    expect(approverLinks).toContain('Funcionarios');
    expect(approverLinks).toContain('Saldos y boletas');

    const rrhh = setup(['departments.read', 'employees.read'], ['RRHH']);
    const rrhhLinks = Array.from(rrhh.querySelectorAll('nav a')).map((link) =>
      (link.textContent ?? '').trim(),
    );
    expect(rrhhLinks).toContain('Unidades');
  });
});
