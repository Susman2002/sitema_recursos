import type { DatabaseStatus } from '@rrhh/contracts';
import { Pool } from 'pg';

/**
 * Comprueba la conectividad con PostgreSQL ejecutando SELECT 1.
 * No registra la cadena de conexión ni credenciales.
 */
export async function checkDatabase(
  databaseUrl: string | undefined,
  timeoutMs = 2000,
): Promise<DatabaseStatus> {
  if (!databaseUrl) {
    return 'not_configured';
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: timeoutMs,
    query_timeout: timeoutMs,
  });

  try {
    await pool.query('SELECT 1');
    return 'up';
  } catch {
    return 'down';
  } finally {
    await pool.end().catch(() => undefined);
  }
}
