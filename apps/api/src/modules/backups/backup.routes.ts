// `GET /api/backups/status` (docs/api/copias-y-auditoria.md 2.4). Solo lectura. No hay rutas para hacer, descargar,
// borrar ni restaurar copias (ADR 006 secciones 6.2 y 7).
import { Router } from 'express';
import { BackupStatusPublicSchema, BackupStatusSchema } from '@kiosco/shared';
import type { AppContext } from '../../context';
import { parseResponse } from '../../errors';
import { defineRoute } from '../../middleware/route';

export function createBackupsRouter(ctx: AppContext): Router {
  const router = Router();

  defineRoute(
    ctx,
    router,
    'get',
    '/api/backups/status',
    { auth: 'session', access: 'any' },
    async (req, res) => {
      // Encargado y dueño: todo el estado. Empleado: solo el resultado (la pantalla de cierre).
      if (req.user!.role === 'EMPLOYEE') {
        res.json(parseResponse(BackupStatusPublicSchema, await ctx.backups.getStatus('PUBLIC')));
        return;
      }
      res.json(
        parseResponse(
          BackupStatusSchema,
          await ctx.backups.getStatus('FULL', { isOwner: req.user!.role === 'OWNER' }),
        ),
      );
    },
  );

  return router;
}
