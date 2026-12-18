// Primeros controles de cada pedido (ADR 003, punto 5): puerta + red, y Host.
import type { Request, RequestHandler } from 'express';
import { ERROR_CODES } from '@kiosco/shared';
import { auditContext, writeAuditThrottled } from '../audit';
import type { AppContext } from '../context';
import { AppError } from '../errors';
import { auditIp, hostnameOf, isLocalAddress, parseCidrs } from '../network';

/** Encabezados que agrega un proxy (`tailscale serve`): una pantalla o tablet del local nunca los manda. */
const PROXY_HEADERS = ['x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'forwarded'];

/** Nombre de encabezado normalizado: minúsculas y `_` como `-` (así lo trata Tailscale). */
function normalizedName(name: string): string {
  return name.toLowerCase().replaceAll('_', '-');
}

/**
 * Nombres (saneados y acotados, para la auditoría) de los encabezados de proxy o de Tailscale
 * que trae el pedido. Se usan SOLO para rechazar, nunca para dar permisos (ADR 009, hallazgo M1).
 */
function proxyHeadersOf(req: Request): string[] {
  const found: string[] = [];
  for (const raw of Object.keys(req.headers)) {
    const name = normalizedName(raw);
    if (PROXY_HEADERS.includes(name) || name.startsWith('tailscale-')) {
      found.push(name.replace(/[^a-z0-9-]/g, '?').slice(0, 40));
    }
  }
  return found.slice(0, 10);
}

/** ¿El pedido viene marcado como Funnel (internet)? Cualquier valor; `_` vale como `-`. */
function isFunnelRequest(req: Request): boolean {
  return Object.keys(req.headers).some((raw) => normalizedName(raw) === 'tailscale-funnel-request');
}

/**
 * Fija `req.access` según la PUERTA (nunca por encabezados). En la puerta local, además,
 * la IP real del socket tiene que estar en LOCAL_CIDRS: si no, 403 NETWORK_NOT_ALLOWED y
 * se audita como ACCESS_DENIED. No se "degrada" a remoto.
 *
 * Los encabezados solo sirven para RECHAZAR:
 * - Remota: `Tailscale-Funnel-Request` (pedido llegado desde internet por Funnel) -> 403.
 * - Local: cualquier `X-Forwarded-*`, `Forwarded` o `Tailscale-*` -> 403. El mostrador, las tablets
 *   y el proxy de desarrollo no los mandan; `tailscale serve` apuntado por error a la puerta local
 *   sí, y un cliente que no es navegador podría poner `Host: localhost` y pasar como local.
 */
export function classifyAccess(ctx: AppContext): RequestHandler {
  const ranges = parseCidrs(ctx.config.network.localCidrs);
  return async (req, _res, next) => {
    req.access = ctx.channel;
    req.socketAddress = ctx.remoteAddressOverride
      ? ctx.remoteAddressOverride(req)
      : req.socket.remoteAddress;

    if (ctx.channel === 'remote') {
      if (!isFunnelRequest(req)) {
        next();
        return;
      }
      const audit = auditContext(req);
      await writeAuditThrottled(ctx, 'funnel', {
        action: 'ACCESS_DENIED',
        entityType: 'Route',
        entityId: `${req.method} ${req.path}`,
        details: { reason: 'FUNNEL' },
        channel: 'REMOTE',
        ipAddress: audit.ipAddress,
      });
      next(
        new AppError(
          403,
          ERROR_CODES.NETWORK_NOT_ALLOWED,
          'El acceso desde internet no está permitido.',
        ),
      );
      return;
    }

    if (isLocalAddress(req.socketAddress, ranges)) {
      const proxied = proxyHeadersOf(req);
      if (proxied.length === 0) {
        next();
        return;
      }
      const ipAddress = auditIp('local', req.socketAddress, undefined);
      await writeAuditThrottled(ctx, `proxy-headers:${ipAddress ?? 'desconocida'}`, {
        action: 'ACCESS_DENIED',
        entityType: 'Route',
        entityId: `${req.method} ${req.path}`,
        details: { reason: 'PROXY_HEADERS', headers: proxied },
        channel: 'LOCAL',
        ipAddress,
      });
      next(
        new AppError(
          403,
          ERROR_CODES.NETWORK_NOT_ALLOWED,
          'Este pedido no parece venir directo desde la red del local.',
        ),
      );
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
  const allowed = new Set(ctx.config.network.localAllowedHosts);
  const remoteHost = ctx.config.network.remoteHost;
  return (req, _res, next) => {
    const host = hostnameOf(req.headers.host);
    const ok = host !== null && (ctx.channel === 'local' ? allowed.has(host) : host === remoteHost);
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
