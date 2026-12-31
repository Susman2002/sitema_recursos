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
    path: 'verificar/:token',
    loadComponent: () => import('./pages/verify/verify').then((m) => m.VerifyPage),
    title: 'Verificación de boleta - RR. HH. AGEMED',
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
        path: 'perfil',
        loadComponent: () => import('./pages/profile/profile').then((m) => m.ProfilePage),
        title: 'Mi perfil · RR. HH. AGEMED',
      },
      {
        path: 'funcionarios',
        loadComponent: () => import('./pages/employees/employees').then((m) => m.EmployeesPage),
        title: 'Funcionarios · RR. HH. AGEMED',
        canActivate: [permissionGuard('employees.read', 'employees.read.scope')],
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
        path: 'horarios',
        loadComponent: () => import('./pages/schedules/schedules').then((m) => m.SchedulesPage),
        title: 'Horarios · RR. HH. AGEMED',
        canActivate: [permissionGuard('schedules.read')],
      },
      {
        path: 'parametros',
        loadComponent: () => import('./pages/parameters/parameters').then((m) => m.ParametersPage),
        title: 'Parámetros de vacaciones · RR. HH. AGEMED',
        canActivate: [permissionGuard('vacation-rules.read')],
      },
      {
        path: 'calendario',
        loadComponent: () => import('./pages/calendar/calendar').then((m) => m.CalendarPage),
        title: 'Calendario laboral · RR. HH. AGEMED',
        canActivate: [permissionGuard('calendar.read')],
      },
      {
        path: 'saldos-iniciales',
        loadComponent: () =>
          import('./pages/initial-balances/initial-balances').then((m) => m.InitialBalancesPage),
        title: 'Saldos iniciales · RR. HH. AGEMED',
        canActivate: [permissionGuard('initial-balances.read')],
      },
      {
        path: 'solicitudes',
        loadComponent: () =>
          import('./pages/requests/request-dashboard').then((m) => m.RequestDashboardPage),
        title: 'Mis saldos y boletas · RR. HH. AGEMED',
        canActivate: [permissionGuard('vacation-balances.read')],
      },
      {
        path: 'solicitudes/lista',
        loadComponent: () =>
          import('./pages/requests/request-list').then((m) => m.RequestListPage),
        title: 'Mis solicitudes · RR. HH. AGEMED',
        canActivate: [permissionGuard('vacation-balances.read')],
      },
      {
        path: 'solicitudes/nueva',
        loadComponent: () =>
          import('./pages/requests/request-form').then((m) => m.RequestFormPage),
        title: 'Nueva boleta · RR. HH. AGEMED',
        canActivate: [permissionGuard('vacation-requests.write')],
      },
      {
        path: 'solicitudes/reprogramaciones',
        loadComponent: () =>
          import('./pages/requests/reprogramming-list').then((m) => m.ReprogrammingListPage),
        title: 'Reprogramación de vacaciones - RR. HH. AGEMED',
        canActivate: [permissionGuard('vacation-balances.read')],
      },
      {
        path: 'solicitudes/:id/editar',
        loadComponent: () =>
          import('./pages/requests/request-form').then((m) => m.RequestFormPage),
        title: 'Editar borrador · RR. HH. AGEMED',
        canActivate: [permissionGuard('vacation-requests.write')],
      },
      {
        path: 'solicitudes/:id',
        loadComponent: () =>
          import('./pages/requests/request-detail').then((m) => m.RequestDetailPage),
        title: 'Detalle de boleta · RR. HH. AGEMED',
        canActivate: [permissionGuard('vacation-balances.read')],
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
