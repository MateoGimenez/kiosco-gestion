// Acceso desde otros dispositivos del local (docs/api/primer-uso.md 4.4 y 4.5, ADR 009 sección 12).
import type { Request } from 'express';
import { ERROR_CODES, type NetworkAccess } from '@kiosco/shared';
import { auditContext, writeAudit } from '../../audit';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { ListenError } from '../../listener';
import { isFromThisPc } from './this-pc';

/** Dirección de escucha según el acceso por red. */
export const BIND_ON = '0.0.0.0';
export const BIND_OFF = '127.0.0.1';

export function describeNetworkAccess(ctx: AppContext, req: Request): NetworkAccess {
  const managed = ctx.network.mode === 'settings';
  if (!managed) {
    return {
      managed: false,
      enabled: null,
      addresses: [],
      networks: [],
      ignoredNetworks: [],
      canChange: false,
    };
  }
  const snap = ctx.network.snapshot;
  const port = ctx.config.local.port;
  // Para las tablets: las IPv4 (las direcciones IPv6 no se escriben a mano).
  const v4 = snap.addresses.filter((a) => !a.includes(':'));
  return {
    managed: true,
    enabled: ctx.network.enabled,
    addresses: (ctx.network.enabled ? v4 : []).map((a) => `http://${a}:${port}`),
    networks: snap.networks,
    ignoredNetworks: snap.ignored,
    canChange: isFromThisPc(req),
  };
}

/** Los cambios se hacen de a uno. */
const queues = new WeakMap<object, Promise<unknown>>();
function serialized<T>(key: object, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(task, task);
  queues.set(
    key,
    run.catch(() => undefined),
  );
  return run;
}

function listenFailed(): AppError {
  return new AppError(
    503,
    ERROR_CODES.NETWORK_LISTEN_FAILED,
    'No se pudo abrir el acceso para otros equipos. Todo sigue como estaba.',
  );
}

export function updateNetworkAccess(
  ctx: AppContext,
  req: Request,
  enabled: boolean,
): Promise<NetworkAccess> {
  return serialized(ctx.listenerHolder, async () => {
    if (ctx.network.mode !== 'settings') {
      throw new AppError(
        409,
        ERROR_CODES.NETWORK_ACCESS_NOT_MANAGED,
        'El acceso desde otros dispositivos no se maneja desde acá en esta instalación.',
      );
    }
    const previous = ctx.network.enabled;
    if (previous === enabled) return describeNetworkAccess(ctx, req);
    const listener = ctx.listenerHolder.listener;
    if (!listener) throw listenFailed();

    // (1) y (2): cierra la escucha actual y abre la nueva; si falla, `rebind` vuelve a la anterior.
    try {
      await listener.rebind(enabled ? BIND_ON : BIND_OFF);
    } catch (err) {
      if (err instanceof ListenError) throw listenFailed();
      throw err;
    }
    ctx.network.setEnabled(enabled);
    // (4): se guarda y se audita en una misma transacción; si falla, se vuelve a la escucha anterior.
    const audit = auditContext(req);
    try {
      await ctx.prisma.$transaction(async (tx) => {
        await tx.setting.update({
          where: { id: 1 },
          data: { networkAccessEnabled: enabled, updatedById: req.user?.id ?? null },
        });
        await writeAudit(tx, {
          userId: req.user?.id ?? null,
          action: 'NETWORK_ACCESS_CHANGED',
          entityType: 'Setting',
          entityId: 1,
          details: {
            before: { enabled: previous },
            after: { enabled },
            networks: ctx.network.snapshot.networks,
          },
          channel: audit.channel,
          ipAddress: audit.ipAddress,
        });
      });
    } catch (err) {
      ctx.network.setEnabled(previous);
      await listener
        .rebind(previous ? BIND_ON : BIND_OFF)
        .catch((e: unknown) =>
          ctx.logger.error({ err: e }, 'No se pudo volver a la escucha anterior'),
        );
      throw err;
    }
    return describeNetworkAccess(ctx, req);
  });
}
