import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import { DepartmentsService } from './departments.service.js';

export function createDepartmentsRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new DepartmentsService(pool);

  router.use(authenticate);

  router.get(
    '/',
    requirePermission('departments.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.list());
    }),
  );

  router.post(
    '/',
    requirePermission('departments.write'),
    asyncHandler(async (req, res) => {
      const department = await service.create(getAuth(req).id, req.body);
      res.status(201).json(department);
    }),
  );

  router.patch(
    '/:id',
    requirePermission('departments.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const department = await service.update(getAuth(req).id, id, req.body);
      res.status(200).json(department);
    }),
  );

  return router;
}
