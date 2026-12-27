import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { forbidden, methodNotAllowed } from '../../shared/errors.js';
import { requiredDate, requiredUuid } from '../../shared/validation.js';
import {
  getAuth,
  requirePermission,
  type AuthContext,
} from '../auth/auth.middleware.js';
import { CasService } from './cas.service.js';
import { EmployeesService } from './employees.service.js';
import { SchedulesService } from './schedules.service.js';

export function createEmployeesRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new EmployeesService(pool);
  const schedulesService = new SchedulesService(pool);
  const casService = new CasService(pool);

  router.use(authenticate);

  const assertCanRead = async (auth: AuthContext, employeeId: string) => {
    const employee = await service.getById(employeeId);
    if (auth.permissions.includes('employees.read')) {
      return employee;
    }
    if (employee.userId === auth.id) {
      return employee;
    }
    if (auth.permissions.includes('employees.read.scope') && auth.employeeId) {
      const subordinate = await service.isActiveSubordinate(auth.employeeId, employeeId);
      if (subordinate) {
        return employee;
      }
    }
    throw forbidden('No tiene acceso a los datos de este funcionario');
  };

  router.get(
    '/',
    requirePermission('employees.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.list());
    }),
  );

  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.getByUserId(getAuth(req).id));
    }),
  );

  router.get(
    '/mine/subordinates',
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      if (
        !auth.permissions.includes('employees.read.scope') &&
        !auth.permissions.includes('employees.read')
      ) {
        throw forbidden();
      }
      if (!auth.employeeId) {
        res.status(200).json([]);
        return;
      }
      res.status(200).json(await service.listSubordinates(auth.employeeId));
    }),
  );

  router.get(
    '/:id/schedules',
    requirePermission('schedules.read'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await schedulesService.listEmployeeAssignments(id));
    }),
  );

  router.post(
    '/:id/schedules',
    requirePermission('schedules.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const assignment = await schedulesService.assignToEmployee(
        getAuth(req).id,
        id,
        req.body,
      );
      res.status(201).json(assignment);
    }),
  );

  router.patch(
    '/:id/schedules/:assignmentId',
    requirePermission('schedules.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const assignmentId = requiredUuid(req.params.assignmentId, 'assignmentId');
      const assignment = await schedulesService.updateEmployeeAssignment(
        getAuth(req).id,
        id,
        assignmentId,
        req.body,
      );
      res.status(200).json(assignment);
    }),
  );

  router.get(
    '/:id/cas-records',
    requirePermission('vacation-rules.read'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const asOfDate =
        req.query.asOfDate === undefined
          ? undefined
          : requiredDate(req.query.asOfDate, 'asOfDate');
      res.status(200).json(await casService.list(id, asOfDate));
    }),
  );

  router.post(
    '/:id/cas-records',
    requirePermission('vacation-rules.write'),
    asyncHandler(async (req) => {
      requiredUuid(req.params.id, 'id');
      throw methodNotAllowed(
        'El historial CAS se calcula automáticamente según la antigüedad reconocida y no admite registros manuales',
        'CAS_MANUAL_DISABLED',
      );
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await assertCanRead(getAuth(req), id));
    }),
  );

  router.get(
    '/:id/history',
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      await assertCanRead(getAuth(req), id);
      res.status(200).json(await service.getHistory(id));
    }),
  );

  router.get(
    '/:id/supervisors',
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      await assertCanRead(getAuth(req), id);
      res.status(200).json(await service.listSupervisors(id));
    }),
  );

  router.post(
    '/',
    requirePermission('employees.write'),
    asyncHandler(async (req, res) => {
      const employee = await service.create(getAuth(req).id, req.body);
      res.status(201).json(employee);
    }),
  );

  router.patch(
    '/:id',
    requirePermission('employees.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const employee = await service.update(getAuth(req).id, id, req.body);
      res.status(200).json(employee);
    }),
  );

  router.post(
    '/:id/supervisors',
    requirePermission('hierarchy.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const assignment = await service.assignSupervisor(getAuth(req).id, id, req.body);
      res.status(201).json(assignment);
    }),
  );

  router.patch(
    '/:id/supervisors/:assignmentId',
    requirePermission('hierarchy.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const assignmentId = requiredUuid(req.params.assignmentId, 'assignmentId');
      const assignment = await service.updateSupervisorAssignment(
        getAuth(req).id,
        id,
        assignmentId,
        req.body,
      );
      res.status(200).json(assignment);
    }),
  );

  return router;
}
