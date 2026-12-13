// Rutas de la importación de productos (docs/api/importacion-productos.md 1): encargado y dueño, también desde afuera.
import { Router } from 'express';
import {
  ConfirmProductImportPayloadSchema,
  ERROR_CODES,
  IMPORT_TEMPLATE_FILE_NAME,
} from '@kiosco/shared';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { defineRoute } from '../../middleware/route';
import { REPORT_BUSY_RETRY_SECONDS } from '../reports/reports.gate';
import { exportGate, XLSX_CONTENT_TYPE } from '../reports/reports.export';
import { confirmProductImport, previewProductImport } from './import.service';
import { readImportUpload } from './import.multipart';
import { IMPORT_BUSY_RETRY_SECONDS } from './import.reader';
import { buildImportTemplate } from './import.template';

const MANAGERS = ['OWNER', 'MANAGER'] as const;

function parsePayload(text: string | null) {
  let json: unknown;
  try {
    json = JSON.parse(text ?? '');
  } catch {
    throw new AppError(
      400,
      ERROR_CODES.VALIDATION_ERROR,
      'El campo "payload" no es un JSON válido.',
      {
        fields: [{ path: 'payload', message: 'No es un JSON válido.' }],
      },
    );
  }
  return ConfirmProductImportPayloadSchema.parse(json);
}

export function createImportsRouter(ctx: AppContext): Router {
  const router = Router();

  defineRoute(
    ctx,
    router,
    'get',
    '/api/product-imports/template',
    { auth: 'session', access: 'any', roles: MANAGERS },
    async (_req, res) => {
      // Comparte el turno de "una exportación a la vez" (ADR 008).
      if (!exportGate.tryAcquire()) {
        res.set('Retry-After', String(REPORT_BUSY_RETRY_SECONDS));
        throw new AppError(
          503,
          ERROR_CODES.SERVER_BUSY,
          'Se está armando otro Excel. Probá de nuevo en unos segundos.',
          {
            retryAfterSeconds: REPORT_BUSY_RETRY_SECONDS,
          },
        );
      }
      try {
        const buffer = await buildImportTemplate(ctx);
        res
          .status(200)
          .set({
            'Content-Type': XLSX_CONTENT_TYPE,
            'Content-Disposition': `attachment; filename="${IMPORT_TEMPLATE_FILE_NAME}"`,
            'Content-Length': String(buffer.length),
            'Cache-Control': 'no-store',
          })
          .send(buffer);
      } finally {
        exportGate.release();
      }
    },
  );

  defineRoute(
    ctx,
    router,
    'post',
    '/api/product-imports/preview',
    { auth: 'session', access: 'any', roles: MANAGERS, body: 'multipart' },
    async (req, res) => {
      const upload = await readImportUpload(req, { allowPayload: false });
      try {
        res.json(await previewProductImport(ctx, req, upload));
      } catch (err) {
        if (err instanceof AppError && err.code === ERROR_CODES.SERVER_BUSY) {
          res.set('Retry-After', String(IMPORT_BUSY_RETRY_SECONDS));
        }
        throw err;
      }
    },
  );

  defineRoute(
    ctx,
    router,
    'post',
    '/api/product-imports',
    { auth: 'session', access: 'any', roles: MANAGERS, body: 'multipart' },
    async (req, res) => {
      const upload = await readImportUpload(req, { allowPayload: true });
      const payload = parsePayload(upload.payloadText);
      try {
        const { status, result } = await confirmProductImport(ctx, req, upload, payload);
        res.status(status).json(result);
      } catch (err) {
        if (err instanceof AppError && err.code === ERROR_CODES.SERVER_BUSY) {
          res.set('Retry-After', String(IMPORT_BUSY_RETRY_SECONDS));
        }
        throw err;
      }
    },
  );

  return router;
}
