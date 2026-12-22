import type { DatabaseStatus, HealthResponse } from '@rrhh/contracts';
import express, { type Express } from 'express';
import { errorHandler, notFoundHandler } from './middlewares/errors.js';
import { requestLogger } from './middlewares/request-logger.js';

export interface AppDependencies {
  checkDatabase: () => Promise<DatabaseStatus>;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(requestLogger);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res, next) => {
    try {
      const database = await deps.checkDatabase();
      const payload: HealthResponse = {
        status: database === 'up' ? 'ok' : 'degraded',
        service: 'rrhh-api',
        timestamp: new Date().toISOString(),
        database: { status: database },
      };
      res.status(200).json(payload);
    } catch (error) {
      next(error);
    }
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
