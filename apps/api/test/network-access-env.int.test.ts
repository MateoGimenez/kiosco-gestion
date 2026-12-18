// Con NETWORK_ACCESS_MODE=env (desarrollo y tests) el acceso por red no se maneja desde la API; y los controles de
// "desde esta PC" de carpetas de copias y datos de ejemplo (docs/api/primer-uso.md 4.5 a 4.7).
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DemoManager } from '../src/modules/setup/demo.manager';
import { PASSWORD, seedUser } from './catalog-helpers';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { buildTestApp, clientFor, sessionCookie } from './helpers';

const prisma = createTestPrisma();
let root: string;
let ownerCookie: string;
let employeeCookie: string;

const config = () => ({
  UPLOADS_DIR: join(root, 'data', 'uploads'),
  BACKUP_TMP_DIR: join(root, 'data', 'backup-tmp'),
});

/** Cliente de la puerta local; `ip` simula otro equipo del local. */
function client(ip?: string, extra: Record<string, string> = {}, demo?: DemoManager) {
  return clientFor(
    buildTestApp('local', {
      prisma,
      configOverrides: { ...config(), ...extra },
      ...(ip ? { remoteAddressOverride: () => ip } : {}),
      ...(demo ? { demo } : {}),
    }),
    'local',
  );
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'kiosco-folders-api-'));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  await seedUser(prisma, 'dueno', 'OWNER');
  await seedUser(prisma, 'empleado', 'EMPLOYEE');
  const c = client();
  ownerCookie = sessionCookie(
    await c.post('/api/auth/login', { username: 'dueno', password: PASSWORD }),
  );
  employeeCookie = sessionCookie(
    await c.post('/api/auth/login', { username: 'empleado', password: PASSWORD }),
  );
});

describe('acceso por red con NETWORK_ACCESS_MODE=env', () => {
  it('GET: no se maneja desde acá', async () => {
    const res = await client().get('/api/settings/network-access', ownerCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      managed: false,
      enabled: null,
      addresses: [],
      networks: [],
      pendingNetworks: [],
      ignoredNetworks: [],
      canChange: false,
    });
  });

  it('PUT: 409 NETWORK_ACCESS_NOT_MANAGED', async () => {
    const res = await client().put('/api/settings/network-access', { enabled: true }, ownerCookie);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NETWORK_ACCESS_NOT_MANAGED');
  });

  it('PUT desde otro equipo: 403 THIS_PC_ONLY y queda ACCESS_DENIED', async () => {
    const res = await client('192.168.1.5').put(
      '/api/settings/network-access',
      { enabled: true },
      ownerCookie,
    );
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('THIS_PC_ONLY');
    const log = await prisma.auditLog.findMany({ where: { action: 'ACCESS_DENIED' } });
    expect(log).toHaveLength(1);
    expect(log[0]!.details).toEqual({ reason: 'THIS_PC_ONLY' });
  });

  it('por la puerta remota: LOCAL_ONLY (la ruta es solo local)', async () => {
    const remote = clientFor(
      buildTestApp('remote', { prisma, configOverrides: config() }),
      'remote',
    );
    const login = await remote.post('/api/auth/login', { username: 'dueno', password: PASSWORD });
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const res = await remote.put('/api/settings/network-access', { enabled: true }, cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('LOCAL_ONLY');
  });
});

describe('carpetas de copias', () => {
  it('GET: la de la instalación mientras settings esté vacía', async () => {
    const res = await client().get('/api/settings/backup-folders', ownerCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      backupDir: '',
      backupDirIsDefault: true,
      backupExtraDir: null,
      extraDirAvailable: null,
      canChange: true,
    });
  });

  it('GET: desde otro equipo se puede ver pero no cambiar; el empleado no ve nada', async () => {
    const res = await client('192.168.1.5').get('/api/settings/backup-folders', ownerCookie);
    expect(res.body.canChange).toBe(false);
    expect((await client().get('/api/settings/backup-folders', employeeCookie)).status).toBe(403);
  });

  it('PUT: guarda, audita y la lectura devuelve lo nuevo; null vuelve a la de la instalación', async () => {
    const dir = join(root, 'copias-a');
    const extra = join(root, 'pendrive-a');
    const res = await client().put(
      '/api/settings/backup-folders',
      { backupDir: dir, backupExtraDir: extra },
      ownerCookie,
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      backupDir: dir,
      backupDirIsDefault: false,
      backupExtraDir: extra,
      extraDirAvailable: true,
    });
    // Validar no crea carpetas: se crean cuando las copias se preparan.
    await expect(readdir(dir)).rejects.toThrow();
    const row = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
    expect(row.backupDir).toBe(dir);
    const log = await prisma.auditLog.findMany({ where: { action: 'BACKUP_FOLDERS_CHANGED' } });
    expect(log).toHaveLength(1);
    expect(log[0]!.details).toEqual({
      before: { backupDir: null, backupExtraDir: null },
      after: { backupDir: dir, backupExtraDir: extra },
    });
    const reset = await client().put(
      '/api/settings/backup-folders',
      { backupDir: null, backupExtraDir: null },
      ownerCookie,
    );
    expect(reset.body).toMatchObject({ backupDirIsDefault: true, backupExtraDir: null });
  });

  it('PUT: desde otro equipo 403 THIS_PC_ONLY; empleado 403 FORBIDDEN; carpeta mala 422; cuerpo malo 400', async () => {
    const body = { backupDir: join(root, 'x'), backupExtraDir: null };
    const other = await client('192.168.1.5').put(
      '/api/settings/backup-folders',
      body,
      ownerCookie,
    );
    expect(other.body.error.code).toBe('THIS_PC_ONLY');
    const emp = await client().put('/api/settings/backup-folders', body, employeeCookie);
    expect(emp.body.error.code).toBe('FORBIDDEN');
    const bad = await client().put(
      '/api/settings/backup-folders',
      { backupDir: join(root, 'data', 'backup-tmp'), backupExtraDir: null },
      ownerCookie,
    );
    expect(bad.status).toBe(422);
    expect(bad.body.error.details).toEqual({ field: 'backupDir', reason: 'FORBIDDEN_LOCATION' });
    const relative = await client().put(
      '/api/settings/backup-folders',
      { backupDir: 'relativa', backupExtraDir: null },
      ownerCookie,
    );
    expect(relative.status).toBe(400);
    expect((await prisma.setting.findUniqueOrThrow({ where: { id: 1 } })).backupDir).toBeNull();
  });
});

describe('POST /api/demo/start', () => {
  it('sin DEMO_DATABASE_URL: 409 DEMO_NOT_AVAILABLE', async () => {
    const res = await client().post('/api/demo/start', undefined, ownerCookie);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DEMO_NOT_AVAILABLE');
  });

  it('desde otro equipo 403 THIS_PC_ONLY; el empleado 403 FORBIDDEN', async () => {
    const other = await client('192.168.1.5').post('/api/demo/start', undefined, ownerCookie);
    expect(other.body.error.code).toBe('THIS_PC_ONLY');
    const emp = await client().post('/api/demo/start', undefined, employeeCookie);
    expect(emp.body.error.code).toBe('FORBIDDEN');
  });

  it('con una base de ejemplo: devuelve http://localhost:<puerto>/ y el segundo pedido, la misma', async () => {
    const demo = new DemoManager({
      logger: pino({ level: 'silent' }),
      databaseUrl: 'postgresql://kiosco_demo:x@127.0.0.1:5491/kiosco_demo',
      preferredPort: null,
      uploadsDir: join(root, 'demo', 'uploads'),
      nodeEnv: 'test',
      bcryptCost: 4,
      logLevel: 'silent',
      entry: join(__dirname, 'fixtures', 'demo-child.mjs'),
      healthTimeoutMs: 10_000,
    });
    try {
      const c = client(undefined, {}, demo);
      const first = await c.post('/api/demo/start', undefined, ownerCookie);
      expect(first.status).toBe(200);
      expect(first.body.url).toMatch(/^http:\/\/localhost:\d+\/$/);
      expect(first.body.startedNow).toBe(true);
      const second = await c.post('/api/demo/start', undefined, ownerCookie);
      expect(second.body).toEqual({ url: first.body.url, startedNow: false });
    } finally {
      await demo.stop();
    }
  });
});
