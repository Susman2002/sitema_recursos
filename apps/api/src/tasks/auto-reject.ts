import { config } from '../config/env.js';
import { createPool } from '../database/pool.js';
import { VacationRequestsService } from '../modules/balances/vacation-requests.service.js';

/**
 * Tarea programable de rechazo automático de boletas ELABORADO.
 * Permanece desactivada mientras `auto_reject_elaborado_enabled` sea false o
 * `auto_reject_elaborado_timeout_hours` sea null (pendiente #4).
 */
async function main(): Promise<void> {
  if (!config.databaseUrl) {
    console.error('[auto-reject] DATABASE_URL no configurada en .env');
    process.exitCode = 1;
    return;
  }
  const pool = createPool(config.databaseUrl);
  try {
    const service = new VacationRequestsService(pool);
    const result = await service.runAutoReject(null);
    console.log(JSON.stringify(result));
  } finally {
    await pool.end();
  }
}

await main();
