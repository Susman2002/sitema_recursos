import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import { VacationRulesService } from './vacation-rules.service.js';

export function createVacationRulesRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new VacationRulesService(pool);

  router.use(authenticate);

  router.get(
    '/entitlements',
    requirePermission('vacation-rules.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.listEntitlementVersions());
    }),
  );

  router.post(
    '/entitlements',
    requirePermission('vacation-rules.write'),
    asyncHandler(async (req, res) => {
      const version = await service.createEntitlementVersion(getAuth(req).id, req.body);
      res.status(201).json(version);
    }),
  );

  router.post(
    '/entitlements/evaluate',
    requirePermission('vacation-rules.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.evaluateEntitlement(req.body));
    }),
  );

  router.get(
    '/accrual',
    requirePermission('vacation-rules.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.getAccrualOverview());
    }),
  );

  router.post(
    '/accrual',
    requirePermission('vacation-rules.write'),
    asyncHandler(async (req, res) => {
      const version = await service.createAccrualVersion(getAuth(req).id, req.body);
      res.status(201).json(version);
    }),
  );

  router.post(
    '/accrual/simulate',
    requirePermission('vacation-rules.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.simulateAccrual(req.body));
    }),
  );

  return router;
}
