import { HttpErrorResponse } from '@angular/common/http';

/** Extrae el mensaje uniforme de error de la API sin exponer detalles técnicos. */
export function apiErrorMessage(error: unknown, fallback = 'Ocurrió un error inesperado'): string {
  if (error instanceof HttpErrorResponse) {
    const payload: unknown = error.error;
    if (payload && typeof payload === 'object' && 'error' in payload) {
      const nested = (payload as { error?: unknown }).error;
      if (nested && typeof nested === 'object' && 'message' in nested) {
        const message = (nested as { message?: unknown }).message;
        if (typeof message === 'string' && message.trim().length > 0) {
          return message;
        }
      }
    }
    if (error.status === 0) {
      return 'No se pudo conectar con el servidor.';
    }
  }
  return fallback;
}
