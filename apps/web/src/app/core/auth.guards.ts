import { inject } from '@angular/core';
import type { CanActivateFn } from '@angular/router';
import { Router } from '@angular/router';
import type { PermissionCode } from '@rrhh/contracts';
import { AuthService } from './auth.service';

/** Ayuda de UX: la autorización real siempre se valida en el backend. */
export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isAuthenticated() ? true : router.createUrlTree(['/login']);
};

export const publicOnlyGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isAuthenticated() ? router.createUrlTree(['/']) : true;
};

export const permissionGuard =
  (...permissions: PermissionCode[]): CanActivateFn =>
  () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (!auth.isAuthenticated()) {
      return router.createUrlTree(['/login']);
    }
    return permissions.some((permission) => auth.hasPermission(permission))
      ? true
      : router.createUrlTree(['/']);
  };
