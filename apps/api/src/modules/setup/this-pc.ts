// "Desde esta PC" (docs/api/primer-uso.md sección 2): puerta local Y socket de loopback. Nunca se mira un encabezado.
import type { Request } from 'express';
import ipaddr from 'ipaddr.js';
import { normalizeIp } from '../../network';

export function isFromThisPc(req: Pick<Request, 'access' | 'socketAddress'>): boolean {
  if (req.access !== 'local') return false;
  const ip = normalizeIp(req.socketAddress);
  if (!ip) return false;
  return ipaddr.parse(ip).range() === 'loopback';
}
