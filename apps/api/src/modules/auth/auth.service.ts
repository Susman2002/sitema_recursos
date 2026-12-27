import type { AuthResponse, AuthUser } from '@rrhh/contracts';
import type { Pool } from 'pg';
import {
  generateRefreshToken,
  hashRefreshToken,
} from '../../auth/cookies.js';
import { signAccessToken } from '../../auth/jwt.js';
import { assertPasswordPolicy, hashPassword, verifyPassword } from '../../auth/password.js';
import { withTransaction } from '../../database/pool.js';
import { AppError, badRequest, unauthorized } from '../../shared/errors.js';
import {
  requireObject,
  requiredString,
  requiredUsername,
} from '../../shared/validation.js';
import { recordAudit } from '../audit/audit.service.js';
import { findAuthUserById, findAuthUserByUsername, toAuthUser } from './auth.repository.js';

export interface AuthServiceOptions {
  pool: Pool;
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  cookieSecure?: boolean;
  now?: () => Date;
}

export interface IssuedSession {
  response: AuthResponse;
  refreshToken: string;
}

class LoginThrottle {
  private readonly attempts = new Map<string, { failures: number; firstFailureAt: number }>();

  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly nowMs: () => number,
  ) {}

  isBlocked(key: string): boolean {
    const entry = this.attempts.get(key);
    if (!entry) {
      return false;
    }
    if (this.nowMs() - entry.firstFailureAt > this.windowMs) {
      this.attempts.delete(key);
      return false;
    }
    return entry.failures >= this.maxFailures;
  }

  registerFailure(key: string): void {
    const current = this.nowMs();
    const entry = this.attempts.get(key);
    if (!entry || current - entry.firstFailureAt > this.windowMs) {
      this.attempts.set(key, { failures: 1, firstFailureAt: current });
      return;
    }
    entry.failures += 1;
  }

  clear(key: string): void {
    this.attempts.delete(key);
  }
}

let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword('dummy-password-for-timing-only');
  return dummyHashPromise;
}

interface RefreshTokenRow {
  id: string;
  user_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  active: boolean;
}

type RefreshOutcome =
  | { kind: 'ok'; refreshToken: string }
  | { kind: 'invalid' }
  | { kind: 'expired' }
  | { kind: 'inactive' }
  | { kind: 'reuse'; userId: string };

export class AuthService {
  private readonly pool: Pool;
  private readonly jwtSecret: string;
  readonly accessTtlSeconds: number;
  readonly refreshTtlSeconds: number;
  readonly cookieSecure: boolean;
  private readonly now: () => Date;
  private readonly throttle: LoginThrottle;

  constructor(options: AuthServiceOptions) {
    this.pool = options.pool;
    this.jwtSecret = options.jwtSecret;
    this.accessTtlSeconds = options.accessTtlSeconds;
    this.refreshTtlSeconds = options.refreshTtlSeconds;
    this.cookieSecure = options.cookieSecure ?? false;
    this.now = options.now ?? (() => new Date());
    this.throttle = new LoginThrottle(5, 5 * 60 * 1000, () => this.now().getTime());
  }

  async login(body: unknown): Promise<IssuedSession> {
    const input = requireObject(body);
    const username = requiredUsername(input.username);
    const password = requiredString(input.password, 'password', { min: 1, max: 128 });

    if (this.throttle.isBlocked(username)) {
      await recordAudit(this.pool, {
        action: 'auth.login',
        entityType: 'user',
        outcome: 'FAILURE',
        detail: { reason: 'too_many_attempts' },
      });
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos fallidos. Intente nuevamente más tarde.');
    }

    const user = await findAuthUserByUsername(this.pool, username);
    if (!user) {
      await verifyPassword(password, await getDummyHash());
      this.throttle.registerFailure(username);
      await recordAudit(this.pool, {
        action: 'auth.login',
        entityType: 'user',
        outcome: 'FAILURE',
        detail: { reason: 'invalid_credentials' },
      });
      throw unauthorized('Credenciales inválidas', 'INVALID_CREDENTIALS');
    }

    const passwordOk = await verifyPassword(password, user.passwordHash);
    if (!passwordOk || !user.active) {
      this.throttle.registerFailure(username);
      await recordAudit(this.pool, {
        actorUserId: user.id,
        action: 'auth.login',
        entityType: 'user',
        entityId: user.id,
        outcome: 'FAILURE',
        detail: { reason: passwordOk ? 'inactive_user' : 'invalid_credentials' },
      });
      throw unauthorized('Credenciales inválidas', 'INVALID_CREDENTIALS');
    }

    this.throttle.clear(username);
    const now = this.now();
    const refreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const expiresAt = new Date(now.getTime() + this.refreshTtlSeconds * 1000);

    await this.pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [user.id, refreshTokenHash, expiresAt],
    );
    await this.pool.query('UPDATE users SET last_login_at = $2 WHERE id = $1', [user.id, now]);
    await recordAudit(this.pool, {
      actorUserId: user.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      outcome: 'SUCCESS',
    });

    return {
      response: this.buildAuthResponse(user.id, user.tokenVersion, toAuthUser(user), now),
      refreshToken,
    };
  }

  async refresh(rawRefreshToken: string | undefined): Promise<IssuedSession> {
    if (!rawRefreshToken) {
      throw unauthorized('Sesión no disponible', 'REFRESH_TOKEN_INVALID');
    }
    const now = this.now();
    const nowDate = now;
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const newRefreshToken = generateRefreshToken();
    const newTokenHash = hashRefreshToken(newRefreshToken);
    const newExpiresAt = new Date(now.getTime() + this.refreshTtlSeconds * 1000);

    const outcome = await withTransaction<RefreshOutcome>(this.pool, async (client) => {
      const result = await client.query<RefreshTokenRow>(
        `SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked_at, u.active
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
         WHERE rt.token_hash = $1
         FOR UPDATE OF rt`,
        [tokenHash],
      );
      const row = result.rows[0];
      if (!row) {
        return { kind: 'invalid' };
      }
      if (row.revoked_at) {
        // Reutilización de un token ya rotado/revocado: cerrar todas las sesiones.
        await client.query(
          'UPDATE refresh_tokens SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL',
          [row.user_id, nowDate],
        );
        return { kind: 'reuse', userId: row.user_id };
      }
      if (new Date(row.expires_at).getTime() <= now.getTime()) {
        await client.query('UPDATE refresh_tokens SET revoked_at = $2 WHERE id = $1', [
          row.id,
          nowDate,
        ]);
        return { kind: 'expired' };
      }
      if (!row.active) {
        await client.query('UPDATE refresh_tokens SET revoked_at = $2 WHERE id = $1', [
          row.id,
          nowDate,
        ]);
        return { kind: 'inactive' };
      }

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [row.user_id, newTokenHash, newExpiresAt],
      );
      const newId = inserted.rows[0]?.id;
      if (!newId) {
        throw new Error('No se pudo crear el token de renovación');
      }
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = $2, replaced_by_id = $3 WHERE id = $1',
        [row.id, nowDate, newId],
      );
      return { kind: 'ok', refreshToken: newRefreshToken };
    });

    if (outcome.kind === 'reuse') {
      await recordAudit(this.pool, {
        actorUserId: outcome.userId,
        action: 'auth.refresh',
        entityType: 'user',
        entityId: outcome.userId,
        outcome: 'DENIED',
        detail: { reason: 'refresh_token_reuse' },
      });
      throw unauthorized('Sesión inválida', 'REFRESH_TOKEN_INVALID');
    }
    if (outcome.kind !== 'ok') {
      throw unauthorized('Sesión expirada o inválida', 'REFRESH_TOKEN_INVALID');
    }

    const tokenHashRow = await this.pool.query<{ user_id: string }>(
      'SELECT user_id FROM refresh_tokens WHERE token_hash = $1',
      [hashRefreshToken(outcome.refreshToken)],
    );
    const userId = tokenHashRow.rows[0]?.user_id;
    const user = userId ? await findAuthUserById(this.pool, userId) : null;
    if (!user || !user.active) {
      throw unauthorized('Sesión inválida', 'REFRESH_TOKEN_INVALID');
    }

    return {
      response: this.buildAuthResponse(user.id, user.tokenVersion, toAuthUser(user), now),
      refreshToken: outcome.refreshToken,
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) {
      return;
    }
    const now = this.now();
    const result = await this.pool.query<{ user_id: string }>(
      `UPDATE refresh_tokens
       SET revoked_at = $2
       WHERE token_hash = $1 AND revoked_at IS NULL
       RETURNING user_id`,
      [hashRefreshToken(rawRefreshToken), now],
    );
    const userId = result.rows[0]?.user_id;
    if (userId) {
      await recordAudit(this.pool, {
        actorUserId: userId,
        action: 'auth.logout',
        entityType: 'user',
        entityId: userId,
        outcome: 'SUCCESS',
      });
    }
  }

  async changePassword(userId: string, body: unknown): Promise<void> {
    const input = requireObject(body);
    const currentPassword = requiredString(input.currentPassword, 'currentPassword', {
      min: 1,
      max: 128,
    });
    let newPassword: string;
    try {
      newPassword = assertPasswordPolicy(input.newPassword);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Contraseña inválida');
    }
    if (newPassword === currentPassword) {
      throw badRequest('La nueva contraseña debe ser distinta de la actual');
    }

    const user = await findAuthUserById(this.pool, userId);
    if (!user || !user.active) {
      throw unauthorized('Sesión inválida', 'TOKEN_INVALID');
    }
    const currentOk = await verifyPassword(currentPassword, user.passwordHash);
    if (!currentOk) {
      await recordAudit(this.pool, {
        actorUserId: userId,
        action: 'auth.change_password',
        entityType: 'user',
        entityId: userId,
        outcome: 'FAILURE',
        detail: { reason: 'current_password_invalid' },
      });
      throw badRequest('La contraseña actual no es correcta', 'CURRENT_PASSWORD_INVALID');
    }

    const newHash = await hashPassword(newPassword);
    const now = this.now();
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE users
         SET password_hash = $2,
             token_version = token_version + 1,
             updated_at = $3,
             updated_by = $1
         WHERE id = $1`,
        [userId, newHash, now],
      );
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL',
        [userId, now],
      );
      await recordAudit(client, {
        actorUserId: userId,
        action: 'auth.change_password',
        entityType: 'user',
        entityId: userId,
        outcome: 'SUCCESS',
        detail: { sessionsRevoked: true },
      });
    });
  }

  private buildAuthResponse(
    userId: string,
    tokenVersion: number,
    user: AuthUser,
    now: Date,
  ): AuthResponse {
    const { token, expiresIn } = signAccessToken(
      userId,
      tokenVersion,
      this.jwtSecret,
      this.accessTtlSeconds,
      Math.floor(now.getTime() / 1000),
    );
    return { accessToken: token, tokenType: 'Bearer', expiresIn, user };
  }
}
