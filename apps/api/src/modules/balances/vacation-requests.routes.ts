import type { Pool } from 'pg';
import express, { Router, type RequestHandler } from 'express';
import { REQUEST_ATTACHMENT_MAX_BYTES, REQUEST_ATTACHMENT_MIME_TYPES } from '@rrhh/contracts';
import { asyncHandler } from '../../shared/http.js';
import { requiredUuid } from '../../shared/validation.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import type { VacationActor } from './vacation-access.js';
import { VacationRequestsService } from './vacation-requests.service.js';

function toActor(req: Parameters<RequestHandler>[0]): VacationActor {
  const auth = getAuth(req);
  return { userId: auth.id, employeeId: auth.employeeId, permissions: auth.permissions };
}

function contentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

const allowedAttachmentMimeTypes = new Set<string>(REQUEST_ATTACHMENT_MIME_TYPES);

const requireAttachmentContentType: RequestHandler = (req, res, next) => {
  const header = req.headers['content-type'];
  const contentType = typeof header === 'string' ? header.split(';')[0]?.trim().toLowerCase() : '';
  if (!contentType || !allowedAttachmentMimeTypes.has(contentType)) {
    res.status(415).json({
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'El documento adjunto debe ser PDF, PNG o JPEG',
      },
    });
    return;
  }
  next();
};

export function createVacationRequestsRouter(
  pool: Pool,
  authenticate: RequestHandler,
  now: () => Date = () => new Date(),
): Router {
  const router = Router();
  const service = new VacationRequestsService(pool, now);

  // Verificación pública por token de QR: sin autenticación, divulgación mínima.
  router.get(
    '/verify/:token',
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.verifyByToken(req.params.token));
    }),
  );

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
    '/rules',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (_req, res) => {
      res.status(200).json(await service.getRules());
    }),
  );

  router.get(
    '/active-blocks',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.listActiveBlocks(toActor(req), req.query.employeeId));
    }),
  );

  router.get(
    '/usage',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      res.status(200).json(
        await service.getUsage(toActor(req), {
          employeeId: req.query.employeeId,
          year: req.query.year,
          month: req.query.month,
        }),
      );
    }),
  );

  router.post(
    '/preview',
    requirePermission('vacation-requests.write'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.preview(toActor(req), req.body));
    }),
  );

  router.get(
    '/approver-inbox',
    requirePermission('vacation-requests.approve'),
    asyncHandler(async (req, res) => {
      res.status(200).json(
        await service.listApproverInbox(toActor(req), {
          year: req.query.year,
          vacationType: req.query.vacationType,
        }),
      );
    }),
  );

  router.get(
    '/approver-decisions',
    requirePermission('vacation-requests.approve'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.listApproverDecisions(toActor(req)));
    }),
  );

  router.get(
    '/rrhh-inbox',
    requirePermission('vacation-requests.consolidate'),
    asyncHandler(async (req, res) => {
      res.status(200).json(
        await service.listRrhhInbox(toActor(req), {
          year: req.query.year,
          vacationType: req.query.vacationType,
        }),
      );
    }),
  );

  router.post(
    '/auto-reject',
    requirePermission('vacation-requests.consolidate'),
    asyncHandler(async (req, res) => {
      res.status(200).json(await service.runAutoReject(toActor(req).userId));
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

  router.get(
    '/:id/history',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      res.status(200).json(await service.getHistory(toActor(req), id));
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
    '/:id/attachments',
    requirePermission('vacation-requests.write'),
    requireAttachmentContentType,
    express.raw({
      type: [...REQUEST_ATTACHMENT_MIME_TYPES],
      limit: REQUEST_ATTACHMENT_MAX_BYTES,
    }),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const fileName = typeof req.query.filename === 'string' ? req.query.filename : undefined;
      const attachment = await service.uploadAttachment(
        toActor(req),
        id,
        fileName,
        req.headers['content-type'],
        req.body,
      );
      res.status(201).json(attachment);
    }),
  );

  router.get(
    '/:id/attachments/:attachmentId',
    requirePermission('vacation-balances.read'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const attachmentId = requiredUuid(req.params.attachmentId, 'attachmentId');
      const file = await service.downloadAttachment(toActor(req), id, attachmentId);
      res.status(200);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Length', String(file.sizeBytes));
      res.setHeader('Content-Disposition', contentDisposition(file.fileName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(Buffer.from(file.content));
    }),
  );

  router.delete(
    '/:id/attachments/:attachmentId',
    requirePermission('vacation-requests.write'),
    asyncHandler(async (req, res) => {
      const id = requiredUuid(req.params.id, 'id');
      const attachmentId = requiredUuid(req.params.attachmentId, 'attachmentId');
      await service.deleteAttachment(toActor(req), id, attachmentId);
      res.status(204).send();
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
