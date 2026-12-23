import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import type { VacationActor } from './vacation-access.js';
import { VacationRequestsService } from './vacation-requests.service.js';

function toActor(req: Parameters<RequestHandler>[0]): VacationActor {
  const auth = getAuth(req);
  return { userId: auth.id, employeeId: auth.employeeId, permissions: auth.permissions };
}

export function createVacationRequestsRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new VacationRequestsService(pool);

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
          vacationType: req.query.vacationType,
        }),
      );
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
    '/',
    requirePermission('vacation-requests.write'),
    asyncHandler(async (req, res) => {
      res.status(201).json(await service.create(toActor(req), req.body));
    }),
  );

  router.patch(
    '/:id',
    requirePermission('vacation-requests.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.updateDraft(toActor(req), id, req.body));
    }),
  );

  router.delete(
    '/:id',
    requirePermission('vacation-requests.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      await service.deleteDraft(toActor(req), id);
      res.status(204).send();
    }),
  );

  router.post(
    '/:id/submit',
    requirePermission('vacation-requests.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.submit(toActor(req), id));
    }),
  );

  router.post(
    '/:id/approve',
    requirePermission('vacation-requests.approve'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.approve(toActor(req), id, req.body));
    }),
  );

  router.post(
    '/:id/reject',
    requirePermission('vacation-requests.approve'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.rejectBySupervisor(toActor(req), id, req.body));
    }),
  );

  router.post(
    '/:id/consolidate',
    requirePermission('vacation-requests.consolidate'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.consolidate(toActor(req), id));
    }),
  );

  router.post(
    '/:id/reject-rrhh',
    requirePermission('vacation-requests.consolidate'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.rejectByRrhh(toActor(req), id, req.body));
    }),
  );

  return router;
}
