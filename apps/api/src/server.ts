import { createApp } from './app.js';
import { config } from './config/env.js';
import { checkDatabase } from './database/health.js';

const app = createApp({
  checkDatabase: () => checkDatabase(config.databaseUrl),
});

const server = app.listen(config.port, () => {
  console.log(`[api] RRHH API en http://localhost:${config.port} (${config.nodeEnv})`);
});

function shutdown(signal: string): void {
  console.log(`[api] ${signal} recibido; cerrando servidor.`);
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
