import { config } from '../config/env.js';

// Semillas solo para desarrollo. Los datos ficticios de Etapa 2 se agregarán aquí.
if (config.nodeEnv === 'production') {
  console.error('[seed] Bloqueado: las semillas no se ejecutan en producción.');
  process.exit(1);
}

console.log('[seed] Sin semillas definidas en la Etapa 1.');
