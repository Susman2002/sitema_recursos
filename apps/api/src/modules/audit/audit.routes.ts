import type { Pool } from 'pg';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../shared/http.js';
import { optionalLimit } from '../../shared/validation.js';
import { requirePermission } from '../auth/auth.middleware.js';
import { listAuditLogs } from './audit.service.js';

export function createAuditRouter(pool: Pool, authenticate: RequestHandler): Router {
  const router = Router();

  router.get(
    '/',
    authenticate,
    requirePermission('audit.read'),
    asyncHandler(async (req, res) => {
      const limit = optionalLimit(req.query.limit);
      const logs = await listAuditLogs(pool, limit);
      res.status(200).json(logs);
    }),
  );

  return router;
}
