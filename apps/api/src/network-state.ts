// Redes y nombres de Host que valen como "el local" en este momento (ADR 003 punto 2 y ADR 009 sección 12).
// Con NETWORK_ACCESS_MODE=env (desarrollo, tests) salen de LOCAL_CIDRS y LOCAL_ALLOWED_HOSTS y no cambian nunca.
// Con NETWORK_ACCESS_MODE=settings (PC instalada) se calculan con las placas de red de la PC y se recalculan cada 60 s;
// con el acceso apagado solo cuenta la propia PC (loopback).
import { networkInterfaces } from 'node:os';
import ipaddr from 'ipaddr.js';
import type { AppConfig } from './config';
import { parseCidrs, isLocalAddress, normalizeIp, type ParsedCidr } from './network';

/** Una dirección de una placa de red (lo que da `os.networkInterfaces()`, sin las internas). */
export interface NicAddress {
  address: string;
  /** Dirección y prefijo, como `192.168.1.34/24`. */
  cidr: string | null;
  family: 'IPv4' | 'IPv6';
  internal: boolean;
}

export const LOOPBACK_CIDRS = ['127.0.0.1/32', '::1/128'];
export const LOOPBACK_HOSTS = ['127.0.0.1', '::1'];

/** Redes privadas que se aceptan y el prefijo mínimo de la red de una placa (RFC 1918 hasta /16 y ULA hasta /48). */
const ACCEPTED: { base: string; baseBits: number; minPrefix: number }[] = [
  { base: '10.0.0.0', baseBits: 8, minPrefix: 16 },
  { base: '172.16.0.0', baseBits: 12, minPrefix: 16 },
  { base: '192.168.0.0', baseBits: 16, minPrefix: 16 },
  { base: 'fc00::', baseBits: 7, minPrefix: 48 },
];
/** Tailscale nunca cuenta como "el local" (ADR 003 punto 3). */
const TAILSCALE: [string, number][] = [
  ['100.64.0.0', 10],
  ['fd7a:115c:a1e0::', 48],
];

export interface ClassifiedNetworks {
  /** Redes aceptadas (`192.168.1.0/24`), sin repetir. */
  networks: string[];
  /** Las IP de las placas que están en esas redes. */
  addresses: string[];
  /** Cada IP de placa con su red (para dejar solo las de las redes confirmadas). */
  pairs: { network: string; address: string }[];
  /** Redes de la PC que no se aceptan (muy grandes, no privadas, Tailscale, link-local IPv4), para el aviso. */
  ignored: string[];
}

function networkOf(addr: ipaddr.IPv4 | ipaddr.IPv6, bits: number): string {
  const base =
    addr.kind() === 'ipv4'
      ? ipaddr.IPv4.networkAddressFromCIDR(`${addr.toString()}/${bits}`)
      : ipaddr.IPv6.networkAddressFromCIDR(`${addr.toString()}/${bits}`);
  return `${base.toString()}/${bits}`;
}

/** Función pura: de las placas de la PC a las redes que cuentan como "el local". */
export function classifyNetworks(nics: readonly NicAddress[]): ClassifiedNetworks {
  const networks = new Set<string>();
  const addresses = new Set<string>();
  const pairs: { network: string; address: string }[] = [];
  const ignored = new Set<string>();
  for (const nic of nics) {
    if (nic.internal || !nic.cidr || !ipaddr.isValidCIDR(nic.cidr)) continue;
    const [addr, bits] = ipaddr.parseCIDR(nic.cidr);
    // Las direcciones link-local de IPv6 (fe80::) están en cada placa: no se avisa de ellas.
    if (addr.kind() === 'ipv6' && addr.range() === 'linkLocal') continue;
    const net = networkOf(addr, bits);
    const isTailscale = TAILSCALE.some(
      ([base, b]) =>
        ipaddr.parse(base).kind() === addr.kind() && addr.match([ipaddr.parse(base), b]),
    );
    const rule = ACCEPTED.find(
      (r) =>
        ipaddr.parse(r.base).kind() === addr.kind() &&
        addr.match([ipaddr.parse(r.base), r.baseBits]),
    );
    if (isTailscale || !rule || bits < rule.minPrefix) {
      ignored.add(net);
      continue;
    }
    networks.add(net);
    addresses.add(addr.toString());
    pairs.push({ network: net, address: addr.toString() });
  }
  return { networks: [...networks], addresses: [...addresses], pairs, ignored: [...ignored] };
}

/** Las placas reales de la PC. */
export function readNics(): NicAddress[] {
  const out: NicAddress[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) {
      out.push({
        address: n.address,
        cidr: n.cidr,
        family: n.family === 'IPv4' ? 'IPv4' : 'IPv6',
        internal: n.internal,
      });
    }
  }
  return out;
}

export interface NetworkSnapshot {
  ranges: ParsedCidr[];
  hosts: ReadonlySet<string>;
  /** Redes que valen como "el local" sin contar el loopback (modo `settings`: las confirmadas; en `env`, las del .env). */
  networks: string[];
  /** Modo `settings`: todas las redes aceptables detectadas ahora (confirmadas o no). */
  detected: string[];
  /** Modo `settings`: detectadas que el dueño todavía no confirmó (no cuentan). */
  pending: string[];
  ignored: string[];
  /** IP de la PC en esas redes. */
  addresses: string[];
}

const hostKey = (host: string): string => {
  const lower = host.toLowerCase();
  return ipaddr.isValid(lower) ? (normalizeIp(lower) ?? lower) : lower;
};

export interface NetworkStateOptions {
  mode: 'env' | 'settings';
  /** Solo con `settings`: ¿está prendido el acceso desde otros dispositivos? */
  enabled?: boolean;
  /** Solo con `settings`: redes que el dueño confirmó al prender el acceso. Solo esas cuentan. */
  confirmed?: readonly string[];
  /** Solo con `env`: LOCAL_CIDRS y LOCAL_ALLOWED_HOSTS. */
  envCidrs?: readonly string[];
  envHosts?: readonly string[];
  /** Fuente de las placas (los tests la reemplazan). */
  nics?: () => NicAddress[];
}

export class NetworkState {
  readonly mode: 'env' | 'settings';
  private enabledValue: boolean;
  private confirmedValue: string[];
  private snap: NetworkSnapshot;
  private timer: NodeJS.Timeout | null = null;
  private readonly nics: () => NicAddress[];
  private readonly envCidrs: readonly string[];
  private readonly envHosts: readonly string[];

  constructor(options: NetworkStateOptions) {
    this.mode = options.mode;
    this.enabledValue = options.enabled ?? false;
    this.confirmedValue = [...(options.confirmed ?? [])];
    this.nics = options.nics ?? readNics;
    this.envCidrs = options.envCidrs ?? LOOPBACK_CIDRS;
    this.envHosts = options.envHosts ?? ['localhost', ...LOOPBACK_HOSTS];
    this.snap = this.compute();
  }

  /** Estado fijo a partir de la configuración (`LOCAL_CIDRS` y `LOCAL_ALLOWED_HOSTS`). */
  static fromConfig(
    config: AppConfig,
    enabled = false,
    nics?: () => NicAddress[],
    confirmed: readonly string[] = [],
  ): NetworkState {
    return new NetworkState({
      mode: config.network.mode,
      enabled,
      confirmed,
      envCidrs: config.network.localCidrs,
      envHosts: config.network.localAllowedHosts,
      ...(nics ? { nics } : {}),
    });
  }

  get enabled(): boolean {
    return this.enabledValue;
  }

  get snapshot(): NetworkSnapshot {
    return this.snap;
  }

  /** ¿La IP del socket está en las redes del local de ahora? */
  isLocalAddress(address: string | undefined | null): boolean {
    return isLocalAddress(address, this.snap.ranges);
  }

  /** ¿El nombre del `Host` está permitido para la puerta local? */
  allowsHost(host: string): boolean {
    return this.snap.hosts.has(hostKey(host));
  }

  get confirmed(): readonly string[] {
    return this.confirmedValue;
  }

  /** Prende o apaga el acceso con las redes confirmadas (al apagar, la lista se borra). */
  setEnabled(enabled: boolean, confirmed: readonly string[] = []): void {
    this.enabledValue = enabled;
    this.confirmedValue = enabled ? [...confirmed] : [];
    this.refresh();
  }

  /** Vuelve a leer las placas (cambio de IP por DHCP o de WiFi). */
  refresh(): void {
    this.snap = this.compute();
  }

  /** Recalcula cada 60 s (solo tiene efecto en modo `settings`). */
  start(intervalMs = 60_000): void {
    this.stop();
    if (this.mode !== 'settings') return;
    this.timer = setInterval(() => this.refresh(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private compute(): NetworkSnapshot {
    if (this.mode === 'env') {
      return {
        ranges: parseCidrs(this.envCidrs),
        hosts: new Set(this.envHosts.map(hostKey)),
        networks: this.envCidrs.filter((c) => !LOOPBACK_CIDRS.includes(c)),
        detected: [],
        pending: [],
        ignored: [],
        addresses: [],
      };
    }
    const found = classifyNetworks(this.nics());
    // Solo cuentan las redes que el dueño confirmó al prender (una red nueva, como una VPN o WSL, espera su confirmación).
    const on = this.enabledValue;
    const confirmed = on ? this.confirmedValue : [];
    const addresses = found.pairs
      .filter((p) => confirmed.includes(p.network))
      .map((p) => p.address);
    return {
      ranges: parseCidrs([...LOOPBACK_CIDRS, ...confirmed]),
      hosts: new Set([...LOOPBACK_HOSTS, ...addresses].map(hostKey)),
      networks: confirmed,
      detected: found.networks,
      pending: found.networks.filter((n) => !confirmed.includes(n)),
      ignored: found.ignored,
      addresses,
    };
  }
}
