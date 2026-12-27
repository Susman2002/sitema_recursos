import type { AuthUser } from '@rrhh/contracts';
import { Router, type RequestHandler } from 'express';
import {
  clearRefreshCookieOptions,
  parseCookies,
  REFRESH_COOKIE_NAME,
  refreshCookieOptions,
} from '../../auth/cookies.js';
import { asyncHandler } from '../../shared/http.js';
import { getAuth } from './auth.middleware.js';
import type { AuthService } from './auth.service.js';

function readRefreshCookie(req: Parameters<RequestHandler>[0]): string | undefined {
  return parseCookies(req.headers.cookie)[REFRESH_COOKIE_NAME];
}

export function createAuthRouter(service: AuthService, authenticate: RequestHandler): Router {
  const router = Router();

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const session = await service.login(req.body);
      res.cookie(
        REFRESH_COOKIE_NAME,
        session.refreshToken,
        refreshCookieOptions(service.refreshTtlSeconds, service.cookieSecure),
      );
      res.status(200).json(session.response);
    }),
  );

  router.post(
    '/refresh',
    asyncHandler(async (req, res) => {
      const session = await service.refresh(readRefreshCookie(req));
      res.cookie(
        REFRESH_COOKIE_NAME,
        session.refreshToken,
        refreshCookieOptions(service.refreshTtlSeconds, service.cookieSecure),
      );
      res.status(200).json(session.response);
    }),
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      await service.logout(readRefreshCookie(req));
      res.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions(service.cookieSecure));
      res.status(204).send();
    }),
  );

  router.get('/me', authenticate, (req, res) => {
    const { id, username, email, firstName, lastName, roles, permissions, employeeId } =
      getAuth(req);
    const user: AuthUser = {
      id,
      username,
      email,
      firstName,
      lastName,
      roles,
      permissions,
      employeeId,
    };
    res.status(200).json(user);
  });

  router.post(
    '/change-password',
    authenticate,
    asyncHandler(async (req, res) => {
      await service.changePassword(getAuth(req).id, req.body);
      res.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions(service.cookieSecure));
      res.status(204).send();
    }),
  );

  return router;
}
