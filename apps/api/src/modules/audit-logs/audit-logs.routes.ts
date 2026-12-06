// Rutas del visor de auditoría (docs/api/copias-y-auditoria.md 4.3): solo el dueño, también desde afuera, solo lectura.
import { Router } from 'express';
import { AuditLogListQuerySchema, IdParamSchema } from '@kiosco/shared';
import type { AppContext } from '../../context';
import { defineRoute } from '../../middleware/route';
import { getAuditLog, listAuditLogs } from './audit-logs.service';

export function createAuditLogsRouter(ctx: AppContext): Router {
  const router = Router();

  defineRoute(
    ctx,
    router,
    'get',
    '/api/audit-logs',
    { auth: 'session', access: 'any', roles: ['OWNER'] },
    async (req, res) => {
      res.json(await listAuditLogs(ctx, AuditLogListQuerySchema.parse(req.query)));
    },
  );

  defineRoute(
    ctx,
    router,
    'get',
    '/api/audit-logs/:id',
    { auth: 'session', access: 'any', roles: ['OWNER'] },
    async (req, res) => {
      const { id } = IdParamSchema.parse(req.params);
      res.json(await getAuditLog(ctx, id));
    },
  );

  return router;
}
