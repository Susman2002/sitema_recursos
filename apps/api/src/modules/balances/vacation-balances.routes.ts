import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import { assertCanViewEmployee, type VacationActor } from './vacation-access.js';
import { VacationBalancesService } from './vacation-balances.service.js';

function toActor(req: Parameters<RequestHandler>[0]): VacationActor {
  const auth = getAuth(req);
  return { userId: auth.id, employeeId: auth.employeeId, permissions: auth.permissions };
}

export function createVacationBalancesRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new VacationBalancesService(pool);

  router.use(authenticate);

  router.get(
    '/employees/:employeeId/summary',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      const employeeId = requiredUuid(req.params.employeeId, 'employeeId');
      await assertCanViewEmployee(pool, toActor(req), employeeId);
      res
        .status(200)
        .json(await service.getSummary(employeeId, req.query.year, req.query.asOfDate));
    }),
  );

  router.get(
    '/employees/:employeeId/movements',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      const employeeId = requiredUuid(req.params.employeeId, 'employeeId');
      await assertCanViewEmployee(pool, toActor(req), employeeId);
      res.status(200).json(await service.listMovements(employeeId, req.query.year));
    }),
  );

  router.post(
    '/adjustments',
    requirePermission('vacation-balances.adjust'),
    asyncHandler(async (req, res) => {
      const result = await service.registerAdjustment(getAuth(req).id, req.body);
      res.status(result.idempotent ? 200 : 201).json(result);
    }),
  );

  router.post(
    '/year-closures',
    requirePermission('vacation-balances.carryover'),
    asyncHandler(async (req, res) => {
      const closure = await service.closeYear(getAuth(req).id, req.body);
      res.status(closure.reused ? 200 : 201).json(closure);
    }),
  );

  router.get(
    '/year-closures',
    requirePermission('vacation-balances.carryover'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.listYearClosures(req.query.fromYear));
    }),
  );

  router.get(
    '/reprogramming-obligations',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(
        await service.listObligations(toActor(req), {
          employeeId: req.query.employeeId,
          year: req.query.year,
          status: req.query.status,
        }),
      );
    }),
  );

  return router;
}
