import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import { InitialBalancesService } from './initial-balances.service.js';

export function createInitialBalancesRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new InitialBalancesService(pool);

  router.use(authenticate);

  router.get(
    '/',
    requirePermission('initial-balances.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.overview(req.query.year));
    }),
  );

  router.post(
    '/preview',
    requirePermission('initial-balances.write'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.preview(req.body));
    }),
  );

  router.post(
    '/commit',
    requirePermission('initial-balances.write'),
    asyncHandler(async (req, res) => {
      const result = await service.commit(getAuth(req).id, req.body);
      res.status(201).json(result);
    }),
  );

  router.get(
    '/reconciliation',
    requirePermission('initial-balances.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.reconciliation(req.query.year));
    }),
  );

  return router;
}
