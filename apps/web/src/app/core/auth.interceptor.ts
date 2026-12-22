import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

const ANONYMOUS_AUTH_PATHS = ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout'];

/**
 * Adjunta el access token en memoria a las llamadas /api y, ante un 401,
 * renueva una sola vez la sesión con la cookie HttpOnly y reintenta la petición.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api')) {
    return next(req);
  }

  const auth = inject(AuthService);
  const router = inject(Router);
  const anonymous = ANONYMOUS_AUTH_PATHS.some(
    (path) => req.url === path || req.url.startsWith(`${path}?`),
  );

  const prepare = (accessToken: string | null) =>
    req.clone({
      withCredentials: true,
      setHeaders:
        accessToken && !anonymous ? { Authorization: `Bearer ${accessToken}` } : {},
    });

  return next(prepare(auth.accessToken())).pipe(
    catchError((error: unknown) => {
      if (anonymous || !(error instanceof HttpErrorResponse) || error.status !== 401) {
        return throwError(() => error);
      }
      return auth.refreshSession().pipe(
        switchMap((newToken) => {
          if (!newToken) {
            void router.navigate(['/login']);
            return throwError(() => error);
          }
          return next(prepare(newToken));
        }),
      );
    }),
  );
};
