import type { DatabaseStatus, HealthResponse } from '@rrhh/contracts';
import express, { type Express } from 'express';
import type { Pool } from 'pg';
import { createAuthenticate } from './modules/auth/auth.middleware.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { createAuditRouter } from './modules/audit/audit.routes.js';
import { createInitialBalancesRouter } from './modules/balances/initial-balances.routes.js';
import { createVacationBalancesRouter } from './modules/balances/vacation-balances.routes.js';
import { createVacationReprogrammingRouter } from './modules/balances/vacation-reprogramming.routes.js';
import { createVacationRequestsRouter } from './modules/balances/vacation-requests.routes.js';
import { createCalendarRouter } from './modules/calendar/calendar.routes.js';
import { createDepartmentsRouter } from './modules/organization/departments.routes.js';
import { createEmployeesRouter } from './modules/organization/employees.routes.js';
import { createSchedulesRouter } from './modules/organization/schedules.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createVacationRulesRouter } from './modules/vacation/vacation-rules.routes.js';
import { errorHandler, notFoundHandler } from './middlewares/errors.js';
import { requestLogger } from './middlewares/request-logger.js';

export interface AppDependencies {
  checkDatabase: () => Promise<DatabaseStatus>;
  pool?: Pool | null;
  jwtSecret?: string;
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
  cookieSecure?: boolean;
  now?: () => Date;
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

  if (deps.pool && deps.jwtSecret) {
    const pool = deps.pool;
    const authenticate = createAuthenticate(pool, deps.jwtSecret);
    const authService = new AuthService({
      pool,
      jwtSecret: deps.jwtSecret,
      accessTtlSeconds: deps.accessTokenTtlSeconds ?? 900,
      refreshTtlSeconds: deps.refreshTokenTtlSeconds ?? 7 * 24 * 60 * 60,
      cookieSecure: deps.cookieSecure,
      now: deps.now,
    });
    app.use('/api/auth', createAuthRouter(authService, authenticate));
    app.use('/api/users', createUsersRouter(pool, authenticate));
    app.use('/api/departments', createDepartmentsRouter(pool, authenticate));
    app.use('/api/employees', createEmployeesRouter(pool, authenticate));
    app.use('/api/schedules', createSchedulesRouter(pool, authenticate));
    app.use('/api/vacation-rules', createVacationRulesRouter(pool, authenticate));
    app.use('/api/calendar', createCalendarRouter(pool, authenticate));
    app.use('/api/initial-balances', createInitialBalancesRouter(pool, authenticate));
    app.use('/api/vacation-balances', createVacationBalancesRouter(pool, authenticate));
    app.use(
      '/api/vacation-requests',
      createVacationRequestsRouter(pool, authenticate, deps.now),
    );
    app.use(
      '/api/vacation-reprogrammings',
      createVacationReprogrammingRouter(pool, authenticate, deps.now),
    );
    app.use('/api/audit-logs', createAuditRouter(pool, authenticate));
  } else {
    const prefixes = [
      '/api/auth',
      '/api/users',
      '/api/departments',
      '/api/employees',
      '/api/schedules',
      '/api/vacation-rules',
      '/api/calendar',
      '/api/initial-balances',
      '/api/vacation-balances',
      '/api/vacation-requests',
      '/api/vacation-reprogrammings',
      '/api/audit-logs',
    ];
    for (const prefix of prefixes) {
      app.use(prefix, (_req, res) => {
        res.status(503).json({
          error: {
            code: 'DATABASE_UNAVAILABLE',
            message: 'Servicio no disponible: base de datos o autenticación no configurada',
          },
        });
      });
    }
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
