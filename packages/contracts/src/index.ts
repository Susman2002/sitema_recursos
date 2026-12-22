/**
 * Contratos HTTP compartidos entre la API Express y la aplicación Angular.
 * Cualquier cambio aquí debe reflejarse en docs/api/.
 */

export type DatabaseStatus = 'up' | 'down' | 'not_configured';

export type HealthStatus = 'ok' | 'degraded';

export interface HealthResponse {
  status: HealthStatus;
  service: 'rrhh-api';
  timestamp: string;
  database: {
    status: DatabaseStatus;
  };
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}
