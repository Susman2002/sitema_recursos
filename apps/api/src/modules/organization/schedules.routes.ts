import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import { SchedulesService } from './schedules.service.js';

export function createSchedulesRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new SchedulesService(pool);

  router.use(authenticate);

  router.get(
    '/',
    requirePermission('schedules.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.list());
    }),
  );

  router.get(
    '/:id',
    requirePermission('schedules.read'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.getById(id));
    }),
  );

  router.post(
    '/',
    requirePermission('schedules.write'),
    asyncHandler(async (req, res) => {
      const schedule = await service.create(getAuth(req).id, req.body);
      res.status(201).json(schedule);
    }),
  );

  router.patch(
    '/:id',
    requirePermission('schedules.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const schedule = await service.update(getAuth(req).id, id, req.body);
      res.status(200).json(schedule);
    }),
  );

  router.delete(
    '/:id',
    requirePermission('schedules.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      await service.remove(getAuth(req).id, id);
      res.status(204).send();
    }),
  );

  return router;
}
