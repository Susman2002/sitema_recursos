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

export interface AppConfig {
  port: number;
  nodeEnv: string;
  databaseUrl: string | undefined;
}

export const config: AppConfig = {
  port: parsePort(process.env['PORT']),
  nodeEnv: process.env['NODE_ENV'] ?? 'development',
  databaseUrl: process.env['DATABASE_URL']?.trim() || undefined,
};
