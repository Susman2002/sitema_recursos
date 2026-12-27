export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function badRequest(message: string, code = 'VALIDATION_ERROR'): AppError {
  return new AppError(400, code, message);
}

export function unauthorized(message = 'No autenticado', code = 'UNAUTHORIZED'): AppError {
  return new AppError(401, code, message);
}

export function forbidden(message = 'No tiene permisos para realizar esta acción'): AppError {
  return new AppError(403, 'FORBIDDEN', message);
}

export function notFound(message = 'Recurso no encontrado', code = 'NOT_FOUND'): AppError {
  return new AppError(404, code, message);
}

export function methodNotAllowed(
  message = 'Método no permitido',
  code = 'METHOD_NOT_ALLOWED',
): AppError {
  return new AppError(405, code, message);
}

export function conflict(message: string, code = 'CONFLICT'): AppError {
  return new AppError(409, code, message);
}
