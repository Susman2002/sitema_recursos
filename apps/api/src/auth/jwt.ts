import { createHmac, timingSafeEqual } from 'node:crypto';
import { unauthorized } from '../shared/errors.js';

export interface AccessTokenPayload {
  sub: string;
  ver: number;
  iat: number;
  exp: number;
}

interface JwtHeader {
  alg: string;
  typ: string;
}

function base64UrlEncode(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function sign(data: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(data).digest();
}

export function signAccessToken(
  userId: string,
  tokenVersion: number,
  secret: string,
  ttlSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): { token: string; expiresIn: number } {
  if (!secret) {
    throw new Error('JWT secret no configurado');
  }
  const header: JwtHeader = { alg: 'HS256', typ: 'JWT' };
  const payload: AccessTokenPayload = {
    sub: userId,
    ver: tokenVersion,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = base64UrlEncode(sign(`${encodedHeader}.${encodedPayload}`, secret));
  return {
    token: `${encodedHeader}.${encodedPayload}.${signature}`,
    expiresIn: ttlSeconds,
  };
}

export function verifyAccessToken(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): AccessTokenPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw unauthorized('Token de acceso inválido', 'TOKEN_INVALID');
  }
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    throw unauthorized('Token de acceso inválido', 'TOKEN_INVALID');
  }

  let header: JwtHeader;
  let payload: Partial<AccessTokenPayload>;
  try {
    header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8')) as JwtHeader;
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as Partial<AccessTokenPayload>;
  } catch {
    throw unauthorized('Token de acceso inválido', 'TOKEN_INVALID');
  }

  if (header.alg !== 'HS256' || header.typ !== 'JWT') {
    throw unauthorized('Token de acceso inválido', 'TOKEN_INVALID');
  }

  const expectedSignature = sign(`${encodedHeader}.${encodedPayload}`, secret);
  let providedSignature: Buffer;
  try {
    providedSignature = Buffer.from(encodedSignature, 'base64url');
  } catch {
    throw unauthorized('Token de acceso inválido', 'TOKEN_INVALID');
  }
  if (
    providedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(providedSignature, expectedSignature)
  ) {
    throw unauthorized('Token de acceso inválido', 'TOKEN_INVALID');
  }

  if (
    typeof payload.sub !== 'string' ||
    typeof payload.ver !== 'number' ||
    !Number.isInteger(payload.ver) ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number'
  ) {
    throw unauthorized('Token de acceso inválido', 'TOKEN_INVALID');
  }

  if (payload.exp <= nowSeconds) {
    throw unauthorized('Token de acceso expirado', 'TOKEN_EXPIRED');
  }

  return {
    sub: payload.sub,
    ver: payload.ver,
    iat: payload.iat,
    exp: payload.exp,
  };
}
