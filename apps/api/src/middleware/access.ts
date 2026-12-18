// Primeros controles de cada pedido (ADR 003, punto 5): puerta + red, y Host.
import type { Request, RequestHandler } from 'express';
import { ERROR_CODES } from '@kiosco/shared';
import { writeAuditThrottled } from '../audit';
import type { AppContext } from '../context';
import { AppError } from '../errors';
import { auditIp, hostnameOf } from '../network';

/**
 * Fija `req.access` según la PUERTA (nunca por encabezados). En la puerta local, además,
 * la IP real del socket tiene que estar en LOCAL_CIDRS: si no, 403 NETWORK_NOT_ALLOWED y
 * se audita como ACCESS_DENIED. No se "degrada" a remoto.
 */
export function classifyAccess(ctx: AppContext): RequestHandler {
  return async (req, _res, next) => {
    req.access = ctx.channel;
    req.socketAddress = ctx.remoteAddressOverride
      ? ctx.remoteAddressOverride(req)
      : req.socket.remoteAddress;

    // Las redes se leen en cada pedido: pueden cambiar (acceso por red prendido, otra IP por DHCP).
    if (ctx.channel === 'remote' || ctx.network.isLocalAddress(req.socketAddress)) {
      next();
      return;
    }
    // Fuera de las redes del local. Se audita como máximo 1 vez por minuto por IP (el resto, al log).
    const ipAddress = auditIp('local', req.socketAddress, undefined);
    await writeAuditThrottled(ctx, `ip:${ipAddress ?? 'desconocida'}`, {
      action: 'ACCESS_DENIED',
      entityType: 'Route',
      entityId: `${req.method} ${req.path}`,
      details: { reason: 'NETWORK_NOT_ALLOWED' },
      channel: 'LOCAL',
      ipAddress,
    });
    next(
      new AppError(
        403,
        ERROR_CODES.NETWORK_NOT_ALLOWED,
        'Este equipo no está en la red del local.',
      ),
    );
  };
}

/** Control de `Host` contra "DNS rebinding". Los rechazos van solo al log. */
export function validateHost(ctx: AppContext): RequestHandler {
  const remoteHost = ctx.config.network.remoteHost;
  return (req, _res, next) => {
    const host = hostnameOf(req.headers.host);
    const ok =
      host !== null &&
      (ctx.channel === 'local' ? ctx.network.allowsHost(host) : host === remoteHost);
    if (ok) {
      next();
      return;
    }
    ctx.logger.warn({ host: req.headers.host, channel: ctx.channel }, 'Host no permitido');
    next(
      new AppError(
        403,
        ERROR_CODES.HOST_NOT_ALLOWED,
        'El nombre con el que entraste no está permitido.',
      ),
    );
  };
}

/** Origen esperado para el CSRF según la puerta (ADR 003, punto 5, capa 3). */
export function expectedOrigin(ctx: AppContext, req: Request): string | null {
  if (ctx.channel === 'remote')
    return ctx.config.network.remoteHost ? `https://${ctx.config.network.remoteHost}` : null;
  return req.headers.host ? `http://${req.headers.host.toLowerCase()}` : null;
}
