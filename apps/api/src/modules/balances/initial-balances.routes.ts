import type { Pool } from 'pg';
import express, { Router, type RequestHandler } from 'express';
import {
  INITIAL_BALANCE_CSV_MIME_TYPE,
  INITIAL_BALANCE_FILE_MAX_BYTES,
  INITIAL_BALANCE_FILE_MIME_TYPES,
  INITIAL_BALANCE_XLSX_MIME_TYPE,
} from '@rrhh/contracts';
import { asyncHandler } from '../../shared/http.js';
import { getAuth, requirePermission } from '../auth/auth.middleware.js';
import {
  buildInitialBalanceTemplateCsv,
  buildInitialBalanceTemplateXlsx,
} from './initial-balance-files.js';
import { InitialBalancesService, type InitialBalanceFileMetadata } from './initial-balances.service.js';

function contentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

const allowedFileMimeTypes = new Set<string>(INITIAL_BALANCE_FILE_MIME_TYPES);

const requireFileContentType: RequestHandler = (req, res, next) => {
  const header = req.headers['content-type'];
  const contentType = typeof header === 'string' ? header.split(';')[0]?.trim().toLowerCase() : '';
  if (!contentType || !allowedFileMimeTypes.has(contentType)) {
    res.status(415).json({
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'La planilla debe ser un archivo Excel (.xlsx) o CSV (.csv)',
      },
    });
    return;
  }
  next();
};

const rawFileBody = express.raw({
  type: () => true,
  limit: INITIAL_BALANCE_FILE_MAX_BYTES,
});

function fileMetadataFromQuery(query: Record<string, unknown>): InitialBalanceFileMetadata {
  return {
    year: query.year,
    sourceReference: query.sourceReference,
    authorizationReference: query.authorizationReference,
    notes: query.notes,
    fileName: query.filename,
  };
}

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

  router.get(
    '/template',
    requirePermission('initial-balances.read'),
    asyncHandler(async (req, res) => {
      const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'xlsx';
      if (format !== 'xlsx' && format !== 'csv') {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'El formato de plantilla debe ser xlsx o csv',
          },
        });
        return;
      }
      const isCsv = format === 'csv';
      const content = isCsv ? buildInitialBalanceTemplateCsv() : buildInitialBalanceTemplateXlsx();
      const fileName = `plantilla-saldos-iniciales.${format}`;
      res.status(200);
      res.setHeader('Content-Type', isCsv ? INITIAL_BALANCE_CSV_MIME_TYPE : INITIAL_BALANCE_XLSX_MIME_TYPE);
      res.setHeader('Content-Length', String(content.length));
      res.setHeader('Content-Disposition', contentDisposition(fileName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(content);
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

  router.post(
    '/file/preview',
    requirePermission('initial-balances.write'),
    requireFileContentType,
    rawFileBody,
    asyncHandler(async (req, res) => {
      const contentType = req.headers['content-type'];
      res.status(200).json(
        await service.previewFile(
          fileMetadataFromQuery(req.query as Record<string, unknown>),
          req.body,
          typeof contentType === 'string' ? contentType : undefined,
        ),
      );
    }),
  );

  router.post(
    '/file/commit',
    requirePermission('initial-balances.write'),
    requireFileContentType,
    rawFileBody,
    asyncHandler(async (req, res) => {
      const contentType = req.headers['content-type'];
      const result = await service.commitFile(
        getAuth(req).id,
        fileMetadataFromQuery(req.query as Record<string, unknown>),
        req.body,
        typeof contentType === 'string' ? contentType : undefined,
      );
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
