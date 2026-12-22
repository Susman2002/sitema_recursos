import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type {
  AuthResponse,
  AuthUser,
  ChangePasswordRequest,
  LoginRequest,
  PermissionCode,
  RoleCode,
} from '@rrhh/contracts';
import { Observable, catchError, finalize, map, of, shareReplay, tap } from 'rxjs';

/**
 * Sesión de la aplicación.
 * - El access token se conserva únicamente en memoria (signal), nunca en localStorage.
 * - El refresh token viaja en cookie HttpOnly + SameSite=Strict emitida por la API.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly currentUser = signal<AuthUser | null>(null);
  private readonly token = signal<string | null>(null);
  private refreshInFlight$: Observable<string | null> | null = null;

  readonly user = this.currentUser.asReadonly();
  readonly accessToken = this.token.asReadonly();

  /** Intenta recuperar la sesión usando la cookie de renovación. */
  restoreSession(): Observable<string | null> {
    return this.refreshSession();
  }

  login(credentials: LoginRequest): Observable<AuthUser> {
    return this.http.post<AuthResponse>('/api/auth/login', credentials).pipe(
      tap((response) => this.applySession(response)),
      map((response) => response.user),
    );
  }

  refreshSession(): Observable<string | null> {
    if (this.refreshInFlight$) {
      return this.refreshInFlight$;
    }
    const request$ = this.http.post<AuthResponse>('/api/auth/refresh', {}).pipe(
      tap((response) => this.applySession(response)),
      map((response) => response.accessToken),
      catchError(() => {
        this.clearSession();
        return of(null);
      }),
      finalize(() => {
        this.refreshInFlight$ = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    this.refreshInFlight$ = request$;
    return request$;
  }

  logout(): Observable<void> {
    return this.http.post<void>('/api/auth/logout', {}).pipe(
      catchError(() => of(undefined)),
      finalize(() => {
        this.clearSession();
        void this.router.navigate(['/login']);
      }),
      map(() => undefined),
    );
  }

  changePassword(payload: ChangePasswordRequest): Observable<void> {
    return this.http.post<void>('/api/auth/change-password', payload).pipe(
      tap(() => {
        this.clearSession();
        void this.router.navigate(['/login']);
      }),
    );
  }

  isAuthenticated(): boolean {
    return this.currentUser() !== null && this.token() !== null;
  }

  hasRole(role: RoleCode): boolean {
    return this.currentUser()?.roles.includes(role) ?? false;
  }

  hasPermission(permission: PermissionCode): boolean {
    return this.currentUser()?.permissions.includes(permission) ?? false;
  }

  private applySession(response: AuthResponse): void {
    this.token.set(response.accessToken);
    this.currentUser.set(response.user);
  }

  private clearSession(): void {
    this.token.set(null);
    this.currentUser.set(null);
  }
}
