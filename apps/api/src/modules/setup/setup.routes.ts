// Rutas de primer uso, acceso por red, carpetas de copias y datos de ejemplo (docs/api/primer-uso.md).
import { Router } from 'express';
import {
  BackupFoldersSchema,
  BackupKeyPairSchema,
  DemoStartResponseSchema,
  ERROR_CODES,
  NetworkAccessSchema,
  NetworkAccessUpdateSchema,
  SessionResponseSchema,
  SetupStatusSchema,
} from '@kiosco/shared';
import type { AppContext } from '../../context';
import { AppError, parseResponse } from '../../errors';
import { defineRoute } from '../../middleware/route';
import { startSession } from '../auth/session';
import { getBackupFolders, updateBackupFolders } from './backup-folders.service';
import { describeNetworkAccess, updateNetworkAccess } from './network-access.service';
import { ApiBackupFoldersUpdateSchema, ApiSetupCompleteSchema } from './setup.schemas';
import { completeSetup, createBackupKey, getSetupStatus } from './setup.service';

export function createSetupRouter(ctx: AppContext): Router {
  const router = Router();

  defineRoute(
    ctx,
    router,
    'get',
    '/api/setup/status',
    { auth: 'public', access: 'any' },
    async (req, res) => {
      res.json(parseResponse(SetupStatusSchema, await getSetupStatus(ctx, req)));
    },
  );

  defineRoute(
    ctx,
    router,
    'post',
    '/api/setup/backup-key',
    { auth: 'public', access: 'local', thisPc: 'hide', notInDemo: true },
    async (_req, res) => {
      res.json(parseResponse(BackupKeyPairSchema, await createBackupKey(ctx)));
    },
  );

  defineRoute(
    ctx,
    router,
    'post',
    '/api/setup/complete',
    { auth: 'public', access: 'local', thisPc: 'hide', notInDemo: true },
    async (req, res) => {
      const input = ApiSetupCompleteSchema.parse(req.body);
      const done = await completeSetup(ctx, req, input);
      startSession(ctx, res, done.user, done.session);
      res.status(201).json(parseResponse(SessionResponseSchema, done.body));
    },
  );

  defineRoute(
    ctx,
    router,
    'get',
    '/api/settings/network-access',
    { auth: 'session', access: 'any', roles: ['OWNER'], notInDemo: true },
    (req, res) => {
      res.json(parseResponse(NetworkAccessSchema, describeNetworkAccess(ctx, req)));
    },
  );

  defineRoute(
    ctx,
    router,
    'put',
    '/api/settings/network-access',
    { auth: 'session', access: 'local', roles: ['OWNER'], thisPc: 'deny', notInDemo: true },
    async (req, res) => {
      const input = NetworkAccessUpdateSchema.parse(req.body);
      const body = await updateNetworkAccess(ctx, req, input.enabled, input.cidrs);
      // Al apagar el acceso, las conexiones de otros equipos se cortan (la de esta respuesta es de la propia PC).
      if (!input.enabled) {
        res.once('finish', () => ctx.listenerHolder.listener?.cutNonLoopbackConnections());
      }
      res.json(parseResponse(NetworkAccessSchema, body));
    },
  );

  defineRoute(
    ctx,
    router,
    'get',
    '/api/settings/backup-folders',
    { auth: 'session', access: 'any', roles: ['OWNER'], notInDemo: true },
    async (req, res) => {
      res.json(parseResponse(BackupFoldersSchema, await getBackupFolders(ctx, req)));
    },
  );

  defineRoute(
    ctx,
    router,
    'put',
    '/api/settings/backup-folders',
    { auth: 'session', access: 'local', roles: ['OWNER'], thisPc: 'deny', notInDemo: true },
    async (req, res) => {
      const input = ApiBackupFoldersUpdateSchema.parse(req.body);
      res.json(parseResponse(BackupFoldersSchema, await updateBackupFolders(ctx, req, input)));
    },
  );

  defineRoute(
    ctx,
    router,
    'post',
    '/api/demo/start',
    { auth: 'session', access: 'local', roles: ['OWNER'], thisPc: 'deny', notInDemo: true },
    async (_req, res) => {
      if (!ctx.demo.available) {
        throw new AppError(
          409,
          ERROR_CODES.DEMO_NOT_AVAILABLE,
          'Los datos de ejemplo no están instalados en esta PC.',
        );
      }
      const started = await ctx.demo.start();
      ctx.logger.info({ startedNow: started.startedNow }, 'Datos de ejemplo pedidos');
      res.json(parseResponse(DemoStartResponseSchema, started));
    },
  );

  return router;
}
