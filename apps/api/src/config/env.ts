import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Carga el .env de la raíz del monorepo si existe. No se versiona.
const envPath = fileURLToPath(new URL('../../../../.env', import.meta.url));
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

function parsePort(raw: string | undefined): number {
  const value = Number(raw ?? '3000');
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error('PORT debe ser un entero entre 1 y 65535');
  }
  return value;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} debe ser un entero positivo`);
  }
  return value;
}

export interface AppConfig {
  port: number;
  nodeEnv: string;
  databaseUrl: string | undefined;
  jwtSecret: string | undefined;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
}

export const config: AppConfig = {
  port: parsePort(process.env['PORT']),
  nodeEnv: process.env['NODE_ENV'] ?? 'development',
  databaseUrl: process.env['DATABASE_URL']?.trim() || undefined,
  jwtSecret: process.env['JWT_SECRET']?.trim() || undefined,
  accessTokenTtlSeconds: parsePositiveInt(
    process.env['JWT_ACCESS_TTL_SECONDS'],
    900,
    'JWT_ACCESS_TTL_SECONDS',
  ),
  refreshTokenTtlSeconds: parsePositiveInt(
    process.env['REFRESH_TOKEN_TTL_SECONDS'],
    7 * 24 * 60 * 60,
    'REFRESH_TOKEN_TTL_SECONDS',
  ),
};
