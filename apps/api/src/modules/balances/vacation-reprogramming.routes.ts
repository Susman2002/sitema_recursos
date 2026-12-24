import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import type { VacationActor } from './vacation-access.js';
import { VacationReprogrammingService } from './vacation-reprogramming.service.js';

function toActor(req: Parameters<RequestHandler>[0]): VacationActor {
  const auth = getAuth(req);
  return { userId: auth.id, employeeId: auth.employeeId, permissions: auth.permissions };
}

export function createVacationReprogrammingRouter(
  pool: Pool,
  authenticate: RequestHandler,
  now: () => Date = () => new Date(),
): Router {
  const router = Router();
  const service = new VacationReprogrammingService(pool, now);

  router.use(authenticate);

  router.get(
    '/',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(
        await service.list(toActor(req), {
          employeeId: req.query.employeeId,
          year: req.query.year,
          status: req.query.status,
        }),
      );
    }),
  );

  router.get(
    '/programming',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(
        await service.getProgrammingOverview(toActor(req), {
          employeeId: req.query.employeeId,
          year: req.query.year,
        }),
      );
    }),
  );

  router.post(
    '/',
    requirePermission('vacation-requests.write'),
    asyncHandler(async (req, res) => {
      res.status(201).json(await service.create(toActor(req), req.body));
    }),
  );

  router.get(
    '/:id',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.getById(toActor(req), id));
    }),
  );

  router.post(
    '/:id/approve',
    requirePermission('vacation-requests.consolidate'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.approve(toActor(req), id, req.body));
    }),
  );

  router.post(
    '/:id/reject',
    requirePermission('vacation-requests.consolidate'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.reject(toActor(req), id, req.body));
    }),
  );

  return router;
}
