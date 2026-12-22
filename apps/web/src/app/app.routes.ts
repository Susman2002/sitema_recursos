import type { Routes } from '@angular/router';
import { authGuard, permissionGuard, publicOnlyGuard } from './core/auth.guards';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login').then((m) => m.Login),
    title: 'Iniciar sesión · RR. HH. AGEMED',
    canActivate: [publicOnlyGuard],
  },
  {
    path: '',
    loadComponent: () => import('./layout/shell/shell').then((m) => m.Shell),
    canActivate: [authGuard],
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/home/home').then((m) => m.Home),
        title: 'Inicio · RR. HH. AGEMED',
      },
      {
        path: 'funcionarios',
        loadComponent: () => import('./pages/employees/employees').then((m) => m.EmployeesPage),
        title: 'Funcionarios · RR. HH. AGEMED',
      },
      {
        path: 'unidades',
        loadComponent: () =>
          import('./pages/departments/departments').then((m) => m.DepartmentsPage),
        title: 'Unidades · RR. HH. AGEMED',
        canActivate: [permissionGuard('departments.read')],
      },
      {
        path: 'jerarquias',
        loadComponent: () => import('./pages/hierarchy/hierarchy').then((m) => m.HierarchyPage),
        title: 'Jerarquías · RR. HH. AGEMED',
        canActivate: [permissionGuard('hierarchy.write')],
      },
      {
        path: 'usuarios',
        loadComponent: () => import('./pages/users/users').then((m) => m.UsersPage),
        title: 'Usuarios y roles · RR. HH. AGEMED',
        canActivate: [permissionGuard('users.manage')],
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
