import type { AuthUser, PermissionCode } from '@rrhh/contracts';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { verifyAccessToken } from '../../auth/jwt.js';
import type { Db } from '../../database/pool.js';
import { forbidden, unauthorized } from '../../shared/errors.js';
import { findAuthUserById, toAuthUser } from './auth.repository.js';

export interface AuthContext extends AuthUser {
  tokenVersion: number;
}

declare global {
  // Express amplía el objeto Request mediante augmentación de tipos.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function createAuthenticate(db: Db, jwtSecret: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    void (async () => {
      const header = req.headers.authorization;
      if (!header || !header.startsWith('Bearer ')) {
        throw unauthorized('Token de acceso requerido', 'TOKEN_REQUIRED');
      }
      const token = header.slice('Bearer '.length).trim();
      if (!token) {
        throw unauthorized('Token de acceso requerido', 'TOKEN_REQUIRED');
      }
      const payload = verifyAccessToken(token, jwtSecret);
      const user = await findAuthUserById(db, payload.sub);
      if (!user || !user.active || user.tokenVersion !== payload.ver) {
        throw unauthorized('Sesión inválida o revocada', 'TOKEN_INVALID');
      }
      req.auth = { ...toAuthUser(user), tokenVersion: user.tokenVersion };
      next();
    })().catch(next);
  };
}

export function requirePermission(permission: PermissionCode): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(unauthorized('Token de acceso requerido', 'TOKEN_REQUIRED'));
      return;
    }
    if (!req.auth.permissions.includes(permission)) {
      next(forbidden());
      return;
    }
    next();
  };
}

export function getAuth(req: Request): AuthContext {
  if (!req.auth) {
    throw unauthorized('Token de acceso requerido', 'TOKEN_REQUIRED');
  }
  return req.auth;
}
