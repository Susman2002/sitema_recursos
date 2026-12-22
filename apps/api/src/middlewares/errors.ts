import type { ApiErrorResponse } from '@rrhh/contracts';
import type { NextFunction, Request, Response } from 'express';

export function notFoundHandler(_req: Request, res: Response<ApiErrorResponse>): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Recurso no encontrado',
    },
  });
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response<ApiErrorResponse>,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  // Solo se registra el mensaje técnico; nunca cuerpos, tokens ni credenciales.
  console.error(
    '[api] Error no controlado:',
    error instanceof Error ? error.message : 'error desconocido',
  );

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Error interno del servidor',
    },
  });
}
