import type { ApiErrorResponse } from '@rrhh/contracts';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../shared/errors.js';
import { isRecord } from '../shared/validation.js';

export function notFoundHandler(_req: Request, res: Response<ApiErrorResponse>): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Recurso no encontrado',
    },
  });
}

function pgErrorCode(error: unknown): string | undefined {
  if (isRecord(error) && typeof error['code'] === 'string') {
    return error['code'];
  }
  return undefined;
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

  if (error instanceof AppError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
      },
    });
    return;
  }

  if (isRecord(error) && error['type'] === 'entity.parse.failed') {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'El cuerpo de la solicitud no es JSON válido',
      },
    });
    return;
  }

  if (
    isRecord(error) &&
    (error['type'] === 'entity.too.large' ||
      (typeof error['status'] === 'number' && error['status'] === 413))
  ) {
    res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'El archivo supera el tamaño máximo permitido',
      },
    });
    return;
  }

  if (isRecord(error) && typeof error['type'] === 'string' && error['status'] === 415) {
    res.status(415).json({
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Tipo de contenido no soportado',
      },
    });
    return;
  }

  const pgCode = pgErrorCode(error);
  if (pgCode === '23505') {
    res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: 'La operación entra en conflicto con un registro existente',
      },
    });
    return;
  }
  if (pgCode === '23503') {
    res.status(400).json({
      error: {
        code: 'INVALID_REFERENCE',
        message: 'La operación referencia un registro inexistente o en uso',
      },
    });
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
