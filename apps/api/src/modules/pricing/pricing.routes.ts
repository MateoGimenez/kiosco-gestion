// Rutas de precios (docs/api/precios.md sección 1): aumentos masivos e historial de precios.
// Solo encargado y dueño (el rol se mira antes que la puerta); todas son `access: 'any'` (ADR 003).
// IMPORTANTE: `/api/bulk-price-updates/preview` se registra ANTES que `/:id` (si no, "preview" se tomaría como id).
// `POST /api/purchases/:id/price-updates` está en el router de compras.
import { Router } from 'express';
import {
  BulkPricePreviewQuerySchema,
  BulkPriceUpdateListQuerySchema,
  CreateBulkPriceUpdateRequestSchema,
  IdParamSchema,
  PriceChangeListQuerySchema,
} from '@kiosco/shared';
import type { AppContext } from '../../context';
import { defineRoute } from '../../middleware/route';
import {
  createBulkPriceUpdate,
  getBulkPriceUpdate,
  listBulkPriceUpdates,
  previewBulkPriceUpdate,
} from './bulk.service';
import { listPriceChanges } from './price-changes.service';

const MANAGERS = ['OWNER', 'MANAGER'] as const;

export function createPricingRouter(ctx: AppContext): Router {
  const router = Router();

  defineRoute(
    ctx,
    router,
    'get',
    '/api/bulk-price-updates/preview',
    { auth: 'session', access: 'any', roles: MANAGERS },
    async (req, res) => {
      res.json(await previewBulkPriceUpdate(ctx, BulkPricePreviewQuerySchema.parse(req.query)));
    },
  );

  defineRoute(
    ctx,
    router,
    'post',
    '/api/bulk-price-updates',
    { auth: 'session', access: 'any', roles: MANAGERS },
    async (req, res) => {
      const input = CreateBulkPriceUpdateRequestSchema.parse(req.body);
      const result = await createBulkPriceUpdate(ctx, req, input);
      res.status(result.status).json(result.body);
    },
  );

  defineRoute(
    ctx,
    router,
    'get',
    '/api/bulk-price-updates',
    { auth: 'session', access: 'any', roles: MANAGERS },
    async (req, res) => {
      res.json(await listBulkPriceUpdates(ctx, BulkPriceUpdateListQuerySchema.parse(req.query)));
    },
  );

  defineRoute(
    ctx,
    router,
    'get',
    '/api/bulk-price-updates/:id',
    { auth: 'session', access: 'any', roles: MANAGERS },
    async (req, res) => {
      res.json(await getBulkPriceUpdate(ctx, IdParamSchema.parse(req.params).id));
    },
  );

  defineRoute(
    ctx,
    router,
    'get',
    '/api/products/:id/price-changes',
    { auth: 'session', access: 'any', roles: MANAGERS },
    async (req, res) => {
      const { id } = IdParamSchema.parse(req.params);
      res.json(await listPriceChanges(ctx, id, PriceChangeListQuerySchema.parse(req.query)));
    },
  );

  return router;
}
