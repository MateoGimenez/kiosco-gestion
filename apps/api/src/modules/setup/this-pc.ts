// "Desde esta PC" (docs/api/primer-uso.md sección 2): puerta local Y socket de loopback. Nunca se mira un encabezado.
import type { Request } from 'express';
import ipaddr from 'ipaddr.js';
import { normalizeIp } from '../../network';

/** Encabezados que pone un proxy (o `tailscale serve`): un pedido que los trae no es de quien está frente a la PC. */
function hasProxyHeaders(headers: Request['headers']): boolean {
  return Object.keys(headers).some(
    (name) =>
      name === 'forwarded' ||
      name === 'x-real-ip' ||
      name.startsWith('x-forwarded-') ||
      name.startsWith('tailscale-'),
  );
}

export function isFromThisPc(req: Pick<Request, 'access' | 'socketAddress' | 'headers'>): boolean {
  if (req.access !== 'local') return false;
  if (hasProxyHeaders(req.headers)) return false;
  const ip = normalizeIp(req.socketAddress);
  if (!ip) return false;
  return ipaddr.parse(ip).range() === 'loopback';
}
