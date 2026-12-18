import { Router } from 'express';
import { ERROR_CODES } from '@kiosco/shared';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { defineRoute } from '../../middleware/route';

export function createHealthRouter(ctx: AppContext): Router {
  const router = Router();

  // Sin sesión. No expone versión, entorno ni datos internos. `access` es la puerta por la que entró
  // este pedido (la pantalla de login lo usa para avisar "acceso desde afuera").
  defineRoute(
    ctx,
    router,
    'get',
    '/api/health',
    { auth: 'public', access: 'any' },
    async (req, res) => {
      try {
        await ctx.prisma.$queryRaw`SELECT 1`;
      } catch (err) {
        ctx.logger.error({ err }, 'La base de datos no responde');
        throw new AppError(
          503,
          ERROR_CODES.DATABASE_UNAVAILABLE,
          'No se puede conectar con la base de datos.',
        );
      }
      res
        .set('Cache-Control', 'no-store')
        .json({ status: 'ok', access: req.access === 'remote' ? 'REMOTE' : 'LOCAL' });
    },
  );

  return router;
}
