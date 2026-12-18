// Acceso por red (docs/api/primer-uso.md 4.4 y 4.5, ADR 009 sección 12) con la escucha REAL de la puerta local:
// prender y apagar sin reiniciar, vuelta atrás si falla, y los controles de "desde esta PC".
import { createServer, type Server } from 'node:http';
import pino from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { LocalListener } from '../src/listener';
import { classifyNetworks, NetworkState, readNics, type NicAddress } from '../src/network-state';
import type { PrismaClient } from '../src/generated/client';
import { PASSWORD, seedUser } from './catalog-helpers';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { testConfig } from './helpers';

const prisma = createTestPrisma();
const found = classifyNetworks(readNics());
const lanIp = found.addresses.find((a) => !a.includes(':'));
/** IP de una tablet inventada dentro de la primera red aceptada de la PC (.77 de esa red). */
const FAKE_TABLET_IP = (found.networks.find((n) => !n.includes(':')) ?? '192.168.1.0/24')
  .split('/')[0]!
  .replace(/\.\d+$/, '.77');

let port: number;
let listener: LocalListener;
let network: NetworkState;
/** Placas que ve la API en este momento (los tests las cambian). */
let nicsNow: NicAddress[] = [];
let failTx = false;
let blocker: Server | undefined;

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const p = (s.address() as { port: number }).port;
  await new Promise((r) => s.close(r));
  return p;
}

/** Prisma que puede fallar al abrir una transacción (para probar la vuelta atrás). */
const flaky = new Proxy(prisma, {
  get(target, prop, receiver) {
    if (prop === '$transaction' && failTx)
      return () => Promise.reject(new Error('fallo de prueba'));
    return Reflect.get(target, prop, receiver) as unknown;
  },
}) as PrismaClient;

beforeAll(() => {
  // Los pedidos de la propia PC y de la placa de red de la PC tienen que pasar por la escucha real.
  return undefined;
});
beforeEach(async () => {
  await resetDatabase(prisma);
  failTx = false;
  port = await freePort();
  const config = testConfig({ NETWORK_ACCESS_MODE: 'settings', LOCAL_PORT: String(port) });
  nicsNow = readNics();
  network = NetworkState.fromConfig(config, false, () => nicsNow);
  const holder: { listener: LocalListener | null } = { listener: null };
  const logger = pino({ level: 'silent' });
  const app = createApp({
    channel: 'local',
    logger,
    config,
    prisma: flaky,
    network,
    listenerHolder: holder,
    // En algunos equipos (contenedores) la IP de origen hacia la propia placa no es la de la placa: se simula una
    // tablet del local del local para todo lo que no viene del loopback.
    remoteAddressOverride: (req) =>
      /^(::ffff:)?127\./.test(req.socket.remoteAddress ?? '') || req.socket.remoteAddress === '::1'
        ? req.socket.remoteAddress
        : FAKE_TABLET_IP,
  });
  listener = new LocalListener(app, port, logger);
  holder.listener = listener;
  await listener.start('127.0.0.1');
  await seedUser(prisma, 'dueno', 'OWNER');
  await seedUser(prisma, 'empleado', 'EMPLOYEE');
});
afterEach(async () => {
  await Promise.all(listener.closeAll());
  await new Promise((r) => (blocker ? blocker.close(r) : r(null)));
  blocker = undefined;
});
afterAll(() => prisma.$disconnect());

/** Pedido a la escucha real, con el `Host` y el `Origin` de quien entra por `host`. */
function api(host: string) {
  const base = `http://${host}:${port}`;
  const headers = (cookie?: string, mutating = false) => ({
    Host: `${host}:${port}`,
    ...(mutating ? { 'X-Kiosco': '1', Origin: base } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
  });
  return {
    get: (path: string, cookie?: string) => request(base).get(path).set(headers(cookie)),
    post: (path: string, body: object, cookie?: string) =>
      request(base).post(path).set(headers(cookie, true)).send(body),
    put: (path: string, body: object, cookie?: string) =>
      request(base).put(path).set(headers(cookie, true)).send(body),
  };
}

async function loginAs(host: string, username = 'dueno'): Promise<string> {
  const res = await api(host).post('/api/auth/login', { username, password: PASSWORD });
  expect(res.status).toBe(200);
  return (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
}

/** Estado HTTP de un pedido o, si no se pudo conectar, el código del error (ECONNREFUSED...). */
async function outcome(req: PromiseLike<{ status: number }>): Promise<number | string | undefined> {
  try {
    return (await req).status;
  } catch (err) {
    // superagent envuelve el error: el código de red va en el mensaje.
    return /ECONNREFUSED/.test(String((err as Error).message)) ? 'ECONNREFUSED' : 'ERROR';
  }
}

const settingsRow = () => prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
const audits = (action: string) => prisma.auditLog.findMany({ where: { action } });

describe('GET /api/settings/network-access', () => {
  it('apagado: managed, sin direcciones, y avisa de las redes ignoradas', async () => {
    const cookie = await loginAs('127.0.0.1');
    const res = await api('127.0.0.1').get('/api/settings/network-access', cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      managed: true,
      enabled: false,
      addresses: [],
      networks: [],
      canChange: true,
    });
    expect(Array.isArray(res.body.ignoredNetworks)).toBe(true);
  });

  it('solo el dueño', async () => {
    const cookie = await loginAs('127.0.0.1', 'empleado');
    expect((await api('127.0.0.1').get('/api/settings/network-access', cookie)).status).toBe(403);
  });

  it('con Host: localhost la app real no responde (403 HOST_NOT_ALLOWED)', async () => {
    const res = await api('localhost').get('/api/health');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('HOST_NOT_ALLOWED');
  });
});

describe('PUT /api/settings/network-access', () => {
  it('prende y apaga sin reiniciar: escucha en la placa de red y la deja de escuchar', async () => {
    const cookie = await loginAs('127.0.0.1');
    if (lanIp) {
      const before = await outcome(api(lanIp).get('/api/health'));
      expect(before).toBe('ECONNREFUSED');
    }

    const on = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: true },
      cookie,
    );
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect(on.body.canChange).toBe(true);
    expect((await settingsRow()).networkAccessEnabled).toBe(true);
    expect(listener.bind).toBe('0.0.0.0');
    const log = await audits('NETWORK_ACCESS_CHANGED');
    expect(log).toHaveLength(1);
    expect(log[0]!.details).toMatchObject({
      before: { enabled: false },
      after: { enabled: true },
    });
    if (lanIp) {
      expect(on.body.addresses).toContain(`http://${lanIp}:${port}`);
      expect(on.body.networks.length).toBeGreaterThan(0);
      expect((await api(lanIp).get('/api/health')).status).toBe(200);
      // Desde la red del local: puede ver, pero no cambiar.
      const lanCookie = await loginAs(lanIp);
      const view = await api(lanIp).get('/api/settings/network-access', lanCookie);
      expect(view.body.canChange).toBe(false);
      const denied = await api(lanIp).put(
        '/api/settings/network-access',
        { enabled: false },
        lanCookie,
      );
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('THIS_PC_ONLY');
      const denial = await audits('ACCESS_DENIED');
      expect(denial.some((a) => (a.details as { reason?: string }).reason === 'THIS_PC_ONLY')).toBe(
        true,
      );
      expect((await settingsRow()).networkAccessEnabled).toBe(true);
    }

    const off = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: false },
      cookie,
    );
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ enabled: false, addresses: [] });
    expect(listener.bind).toBe('127.0.0.1');
    expect((await settingsRow()).networkAccessEnabled).toBe(false);
    expect(await audits('NETWORK_ACCESS_CHANGED')).toHaveLength(2);
    if (lanIp) {
      const after = await outcome(api(lanIp).get('/api/health'));
      expect(after).toBe('ECONNREFUSED');
    }
  });

  it('el mismo valor: 200 sin auditar', async () => {
    const cookie = await loginAs('127.0.0.1');
    const res = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: false },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(await audits('NETWORK_ACCESS_CHANGED')).toHaveLength(0);
  });

  it('si no se puede abrir la nueva escucha: 503 NETWORK_LISTEN_FAILED y todo sigue como estaba', async () => {
    const cookie = await loginAs('127.0.0.1');
    blocker = createServer();
    await new Promise<void>((resolve, reject) => {
      blocker!.once('error', reject);
      blocker!.listen(port, '127.0.0.2', resolve);
    });
    const res = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: true },
      cookie,
    );
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NETWORK_LISTEN_FAILED');
    expect(network.enabled).toBe(false);
    expect(listener.bind).toBe('127.0.0.1');
    expect((await settingsRow()).networkAccessEnabled).toBe(false);
    expect((await api('127.0.0.1').get('/api/health')).status).toBe(200);
  });

  it('si falla el guardado, vuelve a la escucha anterior', async () => {
    const cookie = await loginAs('127.0.0.1');
    failTx = true;
    const res = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: true },
      cookie,
    );
    failTx = false;
    expect(res.status).toBe(500);
    expect(network.enabled).toBe(false);
    expect(listener.bind).toBe('127.0.0.1');
    expect((await settingsRow()).networkAccessEnabled).toBe(false);
    expect((await api('127.0.0.1').get('/api/health')).status).toBe(200);
  });

  it('el empleado no puede; el cuerpo tiene que ser { enabled: boolean }', async () => {
    const emp = await loginAs('127.0.0.1', 'empleado');
    expect(
      (await api('127.0.0.1').put('/api/settings/network-access', { enabled: true }, emp)).status,
    ).toBe(403);
    const cookie = await loginAs('127.0.0.1');
    expect(
      (await api('127.0.0.1').put('/api/settings/network-access', { enabled: 'si' }, cookie))
        .status,
    ).toBe(400);
  });
});

const fakeNic = (cidr: string): NicAddress => ({
  address: cidr.split('/')[0]!,
  cidr,
  family: 'IPv4',
  internal: false,
});

describe('redes confirmadas (seguridad M1)', () => {
  it('apagado, las redes detectadas aparecen como pendientes y ninguna cuenta', async () => {
    nicsNow = [fakeNic('192.168.1.34/24')];
    network.refresh();
    const cookie = await loginAs('127.0.0.1');
    const res = await api('127.0.0.1').get('/api/settings/network-access', cookie);
    expect(res.body).toMatchObject({
      enabled: false,
      networks: [],
      pendingNetworks: ['192.168.1.0/24'],
    });
  });

  it('una red que no está entre las detectadas: 422 NETWORK_CIDRS_NOT_DETECTED y no cambia nada', async () => {
    nicsNow = [fakeNic('192.168.1.34/24')];
    const cookie = await loginAs('127.0.0.1');
    const res = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: true, cidrs: ['10.9.8.0/24'] },
      cookie,
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NETWORK_CIDRS_NOT_DETECTED');
    expect(network.enabled).toBe(false);
    expect(listener.bind).toBe('127.0.0.1');
    expect((await settingsRow()).networkAccessCidrs).toEqual([]);
  });

  it('confirma una red; una nueva queda pendiente hasta que se confirma; al apagar se borra la lista', async () => {
    nicsNow = [fakeNic('192.168.1.34/24'), fakeNic('172.20.0.1/16')];
    const cookie = await loginAs('127.0.0.1');
    const on = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: true, cidrs: ['192.168.1.0/24'] },
      cookie,
    );
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({
      enabled: true,
      networks: ['192.168.1.0/24'],
      pendingNetworks: ['172.20.0.0/16'],
      addresses: [`http://192.168.1.34:${port}`],
    });
    expect((await settingsRow()).networkAccessCidrs).toEqual(['192.168.1.0/24']);
    expect(network.isLocalAddress('172.20.4.4')).toBe(false);
    expect(network.allowsHost('172.20.0.1')).toBe(false);

    // Aparece otra red (por ejemplo, una VPN): no entra sola.
    nicsNow = [...nicsNow, fakeNic('192.168.77.5/24')];
    network.refresh();
    const view = await api('127.0.0.1').get('/api/settings/network-access', cookie);
    expect(view.body.pendingNetworks.sort()).toEqual(['172.20.0.0/16', '192.168.77.0/24']);
    expect(network.isLocalAddress('192.168.77.9')).toBe(false);

    // El dueño la confirma: no se toca la escucha, solo la lista.
    const more = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: true, cidrs: ['192.168.1.0/24', '192.168.77.0/24'] },
      cookie,
    );
    expect(more.status).toBe(200);
    expect(more.body.networks.sort()).toEqual(['192.168.1.0/24', '192.168.77.0/24']);
    expect(network.isLocalAddress('192.168.77.9')).toBe(true);
    expect(listener.bind).toBe('0.0.0.0');
    const log = await audits('NETWORK_ACCESS_CHANGED');
    expect(log).toHaveLength(2);
    expect(log[1]!.details).toMatchObject({
      before: { enabled: true, cidrs: ['192.168.1.0/24'] },
      after: { enabled: true },
    });

    const off = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: false },
      cookie,
    );
    expect(off.body).toMatchObject({ enabled: false, networks: [] });
    expect((await settingsRow()).networkAccessCidrs).toEqual([]);
    expect(network.isLocalAddress('192.168.1.9')).toBe(false);
  });

  it('sin cidrs se confirman todas las detectadas; apagar no admite cidrs', async () => {
    nicsNow = [fakeNic('192.168.1.34/24')];
    const cookie = await loginAs('127.0.0.1');
    const on = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: true },
      cookie,
    );
    expect(on.body.networks).toEqual(['192.168.1.0/24']);
    const bad = await api('127.0.0.1').put(
      '/api/settings/network-access',
      { enabled: false, cidrs: ['192.168.1.0/24'] },
      cookie,
    );
    expect(bad.status).toBe(422);
  });
});
