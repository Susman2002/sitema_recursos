import type { NextFunction, Request, Response } from 'express';

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = Date.now();
  res.on('finish', () => {
    const elapsedMs = Date.now() - startedAt;
    const pathOnly = req.originalUrl.split('?')[0];
    console.log(`[api] ${req.method} ${pathOnly} ${res.statusCode} ${elapsedMs}ms`);
  });
  next();
}
