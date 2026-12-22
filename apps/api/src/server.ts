import { createApp } from './app.js';
import { config } from './config/env.js';
import { checkDatabase } from './database/health.js';
import { createPool } from './database/pool.js';

if (!config.jwtSecret || config.jwtSecret.length < 32) {
  console.error('[api] JWT_SECRET no configurado o demasiado corto (mínimo 32 caracteres). Revise .env');
  process.exit(1);
}

const pool = config.databaseUrl ? createPool(config.databaseUrl) : null;
pool?.on('error', (error) => {
  console.error('[db] Error en conexión inactiva:', error.message);
});

const app = createApp({
  checkDatabase: () => checkDatabase(config.databaseUrl),
  pool,
  jwtSecret: config.jwtSecret,
  accessTokenTtlSeconds: config.accessTokenTtlSeconds,
  refreshTokenTtlSeconds: config.refreshTokenTtlSeconds,
  cookieSecure: config.nodeEnv === 'production',
});

const server = app.listen(config.port, () => {
  console.log(`[api] RRHH API en http://localhost:${config.port} (${config.nodeEnv})`);
});

function shutdown(signal: string): void {
  console.log(`[api] ${signal} recibido; cerrando servidor.`);
  server.close(() => {
    if (!pool) {
      process.exit(0);
      return;
    }
    pool
      .end()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
