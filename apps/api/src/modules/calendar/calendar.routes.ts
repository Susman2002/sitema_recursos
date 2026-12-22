import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import { CalendarService } from './calendar.service.js';

export function createCalendarRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();
  const service = new CalendarService(pool);

  router.use(authenticate);

  router.get(
    '/years',
    requirePermission('calendar.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.listYears());
    }),
  );

  router.post(
    '/years',
    requirePermission('calendar.write'),
    asyncHandler(async (req, res) => {
      const year = await service.createYear(getAuth(req).id, req.body);
      res.status(201).json(year);
    }),
  );

  router.patch(
    '/years/:id',
    requirePermission('calendar.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const year = await service.updateYear(getAuth(req).id, id, req.body);
      res.status(200).json(year);
    }),
  );

  router.get(
    '/holidays',
    requirePermission('calendar.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.listHolidays(req.query.year));
    }),
  );

  router.post(
    '/holidays/import',
    requirePermission('calendar.write'),
    asyncHandler(async (req, res) => {
      const holidays = await service.importHolidays(getAuth(req).id, req.body);
      res.status(201).json(holidays);
    }),
  );

  router.post(
    '/holidays',
    requirePermission('calendar.write'),
    asyncHandler(async (req, res) => {
      const holiday = await service.createHoliday(getAuth(req).id, req.body);
      res.status(201).json(holiday);
    }),
  );

  router.patch(
    '/holidays/:id',
    requirePermission('calendar.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const holiday = await service.updateHoliday(getAuth(req).id, id, req.body);
      res.status(200).json(holiday);
    }),
  );

  router.delete(
    '/holidays/:id',
    requirePermission('calendar.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      await service.deleteHoliday(getAuth(req).id, id);
      res.status(204).send();
    }),
  );

  router.get(
    '/day',
    requirePermission('calendar.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.getDay(req.query.date));
    }),
  );

  router.get(
    '/range-check',
    requirePermission('calendar.read'),
    asyncHandler(async (req, res) => {
      res
        .status(200)
        .json(await service.checkRange(req.query.startDate, req.query.endDate, req.query.requestType));
    }),
  );

  router.get(
    '/settings',
    requirePermission('calendar.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.getSettings());
    }),
  );

  router.patch(
    '/settings',
    requirePermission('calendar.write'),
    asyncHandler(async (req, res) => {
      const settings = await service.updateSettings(getAuth(req).id, req.body);
      res.status(200).json(settings);
    }),
  );

  return router;
}
