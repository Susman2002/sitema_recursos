import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import { UsersService } from './users.service.js';

export function createUsersRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new UsersService(pool);

  router.use(authenticate);
  router.use(requirePermission('users.manage'));

  router.get(
    '/roles',
    asyncHandler(async (_req, res) => {
      const roles = await service.listRoles();
      res.status(200).json(roles);
    }),
  );

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const users = await service.listUsers();
      res.status(200).json(users);
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const user = await service.getById(id);
      res.status(200).json(user);
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const user = await service.createUser(getAuth(req).id, req.body);
      res.status(201).json(user);
    }),
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const user = await service.updateUser(getAuth(req).id, id, req.body);
      res.status(200).json(user);
    }),
  );

  return router;
}
