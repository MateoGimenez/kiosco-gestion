// Proceso de ejemplo (ADR 009 sección 13): entorno armado a mano, uno solo a la vez, se cierra con el padre.
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import pino from 'pino';
import { DemoManager, pickFreePort } from '../src/modules/setup/demo.manager';
import { createServer } from 'node:net';

const entry = join(__dirname, 'fixtures', 'demo-child.mjs');
const SECRETS = {
  DATABASE_URL: 'postgresql://kiosco_app:CLAVE_REAL_APP@127.0.0.1:5491/kiosco',
  BACKUP_DATABASE_URL: 'postgresql://kiosco_backup:CLAVE_REAL_BACKUP@127.0.0.1:5491/kiosco',
  JWT_SECRET: 'jwt-real-del-padre-jwt-real-del-padre',
  KIOSCO_ENV_FILE: '/algun/kiosco.env',
  BACKUP_DIR: '/copias',
};
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const [k, v] of Object.entries(SECRETS)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  return () => {
    for (const k of Object.keys(SECRETS)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
});

let manager: DemoManager | undefined;
afterEach(async () => {
  await manager?.stop();
  manager = undefined;
});

const make = (over: Partial<ConstructorParameters<typeof DemoManager>[0]> = {}) =>
  new DemoManager({
    logger: pino({ level: 'silent' }),
    databaseUrl: 'postgresql://kiosco_demo:CLAVE_DEMO@127.0.0.1:5491/kiosco_demo',
    preferredPort: null,
    uploadsDir: '/datos/demo/uploads',
    nodeEnv: 'production',
    bcryptCost: 12,
    logLevel: 'info',
    entry,
    healthTimeoutMs: 10_000,
    ...over,
  });

function getJson(port: number, path: string): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, headers: { host: `localhost:${port}` } },
      (res) => {
        let body = '';
        res.on('data', (c: Buffer) => (body += c.toString()));
        res.on('end', () => resolve(JSON.parse(body) as Record<string, string>));
      },
    );
    req.once('error', reject);
    req.end();
  });
}

describe('DemoManager', () => {
  it('el entorno del hijo se arma a mano: sin las contraseñas ni el JWT del padre', async () => {
    manager = make();
    const { url, startedNow } = await manager.start();
    expect(startedNow).toBe(true);
    const port = Number(new URL(url).port);
    expect(url).toBe(`http://localhost:${port}/`);
    const env = await getJson(port, '/env');
    expect(env.KIOSCO_DEMO).toBe('true');
    expect(env.DATABASE_URL).toContain('kiosco_demo');
    expect(env.DATABASE_URL).not.toContain('CLAVE_REAL_APP');
    expect(env.LOCAL_BIND).toBe('127.0.0.1');
    expect(env.LOCAL_PORT).toBe(String(port));
    expect(env.LOCAL_CIDRS).toBe('127.0.0.1/32,::1/128');
    expect(env.LOCAL_ALLOWED_HOSTS).toBe('localhost');
    expect(env.NETWORK_ACCESS_MODE).toBe('env');
    expect(env.UPLOADS_DIR).toBe('/datos/demo/uploads');
    expect(env.JWT_SECRET).toBeDefined();
    expect(env.JWT_SECRET).not.toBe(SECRETS.JWT_SECRET);
    expect(env.JWT_SECRET!.length).toBeGreaterThanOrEqual(48);
    for (const forbidden of [
      'BACKUP_DATABASE_URL',
      'KIOSCO_ENV_FILE',
      'BACKUP_DIR',
      'BACKUP_TMP_DIR',
    ]) {
      expect(env[forbidden], forbidden).toBeUndefined();
    }
    expect(JSON.stringify(env)).not.toContain('CLAVE_REAL');
  });

  it('uno solo a la vez: el segundo start devuelve la misma dirección', async () => {
    manager = make();
    const a = await manager.start();
    const b = await manager.start();
    expect(b.url).toBe(a.url);
    expect(b.startedNow).toBe(false);
    const [c, d] = await Promise.all([manager.start(), manager.start()]);
    expect(c.url).toBe(a.url);
    expect(d.url).toBe(a.url);
  });

  it('si el puerto preferido está ocupado, toma otro libre', async () => {
    const busy = createServer();
    await new Promise<void>((r) => busy.listen(0, '127.0.0.1', r));
    const busyPort = (busy.address() as { port: number }).port;
    try {
      expect(await pickFreePort(busyPort)).not.toBe(busyPort);
      manager = make({ preferredPort: busyPort });
      const { url } = await manager.start();
      expect(Number(new URL(url).port)).not.toBe(busyPort);
    } finally {
      await new Promise((r) => busy.close(r));
    }
  });

  it('stop() cierra el hijo y un start nuevo lo arranca de nuevo', async () => {
    manager = make();
    const first = await manager.start();
    await manager.stop();
    expect(manager.running).toBe(false);
    const second = await manager.start();
    expect(second.startedNow).toBe(true);
    expect(await getJson(Number(new URL(second.url).port), '/env')).toBeDefined();
    expect(first.url).toMatch(/^http:\/\/localhost:\d+\/$/);
  });

  it('si el hijo no responde, DEMO_START_FAILED y no queda nada vivo', async () => {
    manager = make({ entry: join(__dirname, 'fixtures', 'no-existe.mjs'), healthTimeoutMs: 3000 });
    await expect(manager.start()).rejects.toMatchObject({
      status: 503,
      code: 'DEMO_START_FAILED',
    });
    expect(manager.running).toBe(false);
  });

  it('available es false sin DEMO_DATABASE_URL', () => {
    expect(make({ databaseUrl: null }).available).toBe(false);
  });
});
