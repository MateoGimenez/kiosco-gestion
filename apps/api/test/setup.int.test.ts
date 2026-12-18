// Primer uso (docs/api/primer-uso.md 4.1 a 4.3 y 10): estado, par de claves, terminar el asistente, y los controles de
// "desde esta PC". Con age y PostgreSQL reales.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { realAgeBinDir } from './backup-helpers';
import { PASSWORD, seedUser } from './catalog-helpers';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { buildTestApp, clientFor, sessionCookie, type BuildOptions } from './helpers';
import type { Channel } from '../src/channel';
import { SetupState } from '../src/modules/setup/setup.state';

const prisma = createTestPrisma();
const KEY_FROM_SETTINGS = 'age1pq1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq0aaaa';
let root: string;
let ageBin: string;
let logs: string[];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'kiosco-setup-'));
  ageBin = realAgeBinDir();
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  logs = [];
});

/** App con un registro capturado (para comprobar que la clave privada no aparece) y una IP de socket simulada. */
function appFor(opts: { channel?: Channel; ip?: string; options?: BuildOptions } = {}) {
  const channel = opts.channel ?? 'local';
  const logger = pino({ level: 'trace' }, { write: (m: string) => void logs.push(m) });
  const app = buildTestApp(channel, {
    prisma,
    logger,
    configOverrides: {
      AGE_BIN_DIR: ageBin,
      UPLOADS_DIR: join(root, 'data', 'uploads'),
      BACKUP_TMP_DIR: join(root, 'data', 'backup-tmp'),
      ...opts.options?.configOverrides,
    },
    ...(opts.ip ? { remoteAddressOverride: () => opts.ip } : {}),
    ...(opts.options?.setup ? { setup: opts.options.setup } : {}),
    ...(opts.options?.demo ? { demo: opts.options.demo } : {}),
  });
  return clientFor(app, channel);
}

const validBody = (recipient: string | null, over: Record<string, unknown> = {}) => ({
  storeName: 'Kiosco Don Pepe',
  owner: { username: 'pepe', fullName: 'José Pérez', password: 'unaClaveLarga' },
  backupDir: null,
  backupExtraDir: null,
  recipient,
  ...over,
});

describe('GET /api/setup/status', () => {
  it('sin dueño, desde esta PC: hace falta el asistente', async () => {
    const res = await appFor().get('/api/setup/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      needsSetup: true,
      fromThisPc: true,
      hasBackupKey: false,
      isDemo: false,
    });
  });

  it('desde otro equipo del local: fromThisPc false y hasBackupKey null', async () => {
    const res = await appFor({ ip: '192.168.1.5' }).get('/api/setup/status');
    expect(res.body).toEqual({
      needsSetup: true,
      fromThisPc: false,
      hasBackupKey: null,
      isDemo: false,
    });
  });

  it('por la puerta remota nunca es "esta PC"', async () => {
    const res = await appFor({ channel: 'remote' }).get('/api/setup/status');
    expect(res.status).toBe(200);
    expect(res.body.fromThisPc).toBe(false);
    expect(res.body.hasBackupKey).toBeNull();
  });

  it('con un dueño (aunque esté desactivado) ya no hace falta', async () => {
    const owner = await seedUser(prisma, 'dueno', 'OWNER');
    await prisma.user.update({ where: { id: owner.id }, data: { isActive: false } });
    expect((await appFor().get('/api/setup/status')).body.needsSetup).toBe(false);
  });

  it('hasBackupKey refleja la clave de settings', async () => {
    await prisma.setting.update({
      where: { id: 1 },
      data: { backupAgeRecipient: KEY_FROM_SETTINGS },
    });
    expect((await appFor().get('/api/setup/status')).body.hasBackupKey).toBe(true);
  });
});

describe('POST /api/setup/backup-key', () => {
  it('desde esta PC devuelve el par; la privada corresponde a la pública y no queda en el registro', async () => {
    const client = appFor();
    const res = await client.post('/api/setup/backup-key');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const { publicKey, privateKey, publicKeyTail, createdAt } = res.body;
    expect(publicKey).toMatch(/^age1pq1[a-z0-9]+$/);
    expect(privateKey).toMatch(/^AGE-SECRET-KEY-PQ-1[A-Z0-9]+$/);
    expect(publicKeyTail).toBe(publicKey.slice(-8));
    expect(new Date(createdAt).toISOString()).toBe(createdAt);
    const derived = execFileSync(join(ageBin, 'age-keygen'), ['-y', '-'], {
      input: `${privateKey}\n`,
      encoding: 'utf8',
    }).trim();
    expect(derived).toBe(publicKey);
    const all = logs.join('\n');
    expect(all).not.toContain(privateKey);
    expect(all).not.toContain('AGE-SECRET-KEY');
    expect(all).toContain(publicKey.slice(-8));
  });

  it('desde otro equipo, por la puerta remota o con un dueño existente: 404', async () => {
    expect((await appFor({ ip: '192.168.1.5' }).post('/api/setup/backup-key')).status).toBe(404);
    expect((await appFor({ channel: 'remote' }).post('/api/setup/backup-key')).status).toBe(404);
    await seedUser(prisma, 'dueno', 'OWNER');
    expect((await appFor().post('/api/setup/backup-key')).status).toBe(404);
  });

  it('si settings ya tiene clave: 404', async () => {
    await prisma.setting.update({
      where: { id: 1 },
      data: { backupAgeRecipient: KEY_FROM_SETTINGS },
    });
    expect((await appFor().post('/api/setup/backup-key')).status).toBe(404);
  });

  it('la sexta llamada en 10 minutos da 429 SETUP_RATE_LIMITED con Retry-After', async () => {
    const client = appFor({ options: { setup: new SetupState() } });
    for (let i = 0; i < 5; i += 1) {
      expect((await client.post('/api/setup/backup-key')).status).toBe(200);
    }
    const sixth = await client.post('/api/setup/backup-key');
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('SETUP_RATE_LIMITED');
    expect(sixth.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('sin age-keygen: 503 BACKUP_TOOL_NOT_FOUND', async () => {
    const client = appFor({ options: { configOverrides: { AGE_BIN_DIR: join(root, 'no-hay') } } });
    const res = await client.post('/api/setup/backup-key');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('BACKUP_TOOL_NOT_FOUND');
  });
});

describe('POST /api/setup/complete', () => {
  async function generate(client: ReturnType<typeof appFor>): Promise<string> {
    return (await client.post('/api/setup/backup-key')).body.publicKey as string;
  }

  it('con una clave que no generó la API: 409 SETUP_KEY_NOT_GENERATED', async () => {
    const client = appFor();
    await generate(client);
    const res = await client.post('/api/setup/complete', validBody(KEY_FROM_SETTINGS));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SETUP_KEY_NOT_GENERATED');
    const none = await client.post('/api/setup/complete', validBody(null));
    expect(none.body.error.code).toBe('SETUP_KEY_NOT_GENERATED');
    expect(await prisma.user.count()).toBe(0);
  });

  it('con la clave generada: crea al dueño, guarda todo, audita y deja la sesión iniciada', async () => {
    const client = appFor();
    const recipient = await generate(client);
    const backupExtraDir = join(root, 'pendrive');
    const res = await client.post(
      '/api/setup/complete',
      validBody(recipient, { backupDir: join(root, 'copias'), backupExtraDir }),
    );
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      username: 'pepe',
      fullName: 'José Pérez',
      role: 'OWNER',
      mustChangePassword: false,
    });
    expect(res.body.access).toBe('LOCAL');
    const cookie = sessionCookie(res);
    expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(/HttpOnly/i);

    const user = await prisma.user.findUniqueOrThrow({ where: { username: 'pepe' } });
    expect(user.role).toBe('OWNER');
    expect(user.mustChangePassword).toBe(false);
    expect(user.passwordHash).not.toContain('unaClaveLarga');
    const settings = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
    expect(settings).toMatchObject({
      storeName: 'Kiosco Don Pepe',
      backupDir: join(root, 'copias'),
      backupExtraDir,
      backupAgeRecipient: recipient,
      updatedById: user.id,
    });
    const audits = await prisma.auditLog.findMany({ orderBy: { id: 'asc' } });
    expect(audits.map((a) => a.action)).toEqual(['USER_CREATE', 'SETUP_COMPLETE', 'LOGIN']);
    const setup = audits[1]!;
    expect(setup.entityType).toBe('Setting');
    expect(setup.channel).toBe('LOCAL');
    expect(setup.details).toEqual({
      storeName: 'Kiosco Don Pepe',
      backupDirIsDefault: false,
      hasExtraDir: true,
      recipientTail: recipient.slice(-8),
    });
    // Nada sensible en la auditoría: ni la clave entera ni la contraseña ni las rutas.
    const text = JSON.stringify(audits);
    expect(text).not.toContain(recipient);
    expect(text).not.toContain('unaClaveLarga');
    expect(text).not.toContain(root);

    // La sesión sirve.
    const me = await client.get('/api/auth/me', cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('pepe');
    // Y la contraseña sirve para entrar de nuevo.
    expect(
      (await client.post('/api/auth/login', { username: 'pepe', password: 'unaClaveLarga' }))
        .status,
    ).toBe(200);
  });

  it('terminado el asistente, la clave pendiente se borra y un segundo complete da 404', async () => {
    const client = appFor();
    const recipient = await generate(client);
    expect((await client.post('/api/setup/complete', validBody(recipient))).status).toBe(201);
    const again = await client.post(
      '/api/setup/complete',
      validBody(recipient, {
        owner: { username: 'otro', fullName: 'Otro', password: 'otraClave123' },
      }),
    );
    expect(again.status).toBe(404);
    expect(await prisma.user.count({ where: { role: 'OWNER' } })).toBe(1);
  });

  it('dos asistentes a la vez: uno 201 y el otro 404, un solo dueño', async () => {
    const client = appFor();
    const recipient = await generate(client);
    const [a, b] = await Promise.all([
      client.post('/api/setup/complete', validBody(recipient)),
      client.post(
        '/api/setup/complete',
        validBody(recipient, {
          owner: { username: 'maria', fullName: 'María', password: 'otraClave123' },
        }),
      ),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 404]);
    expect(await prisma.user.count({ where: { role: 'OWNER' } })).toBe(1);
  });

  it('desde otro equipo o por la puerta remota: 404 (aunque el cuerpo sea inválido)', async () => {
    expect(
      (await appFor({ ip: '192.168.1.5' }).post('/api/setup/complete', validBody(null))).status,
    ).toBe(404);
    expect((await appFor({ channel: 'remote' }).post('/api/setup/complete', {})).status).toBe(404);
    expect((await appFor({ ip: '192.168.1.5' }).post('/api/setup/complete', {})).status).toBe(404);
  });

  it('cuerpo inválido o con campos de más: 400', async () => {
    const client = appFor();
    expect((await client.post('/api/setup/complete', { storeName: '' })).status).toBe(400);
    const extra = await client.post('/api/setup/complete', { ...validBody(null), extra: true });
    expect(extra.status).toBe(400);
    const shortPassword = await client.post(
      '/api/setup/complete',
      validBody(null, { owner: { username: 'pepe', fullName: 'Pepe', password: 'corta' } }),
    );
    expect(shortPassword.status).toBe(400);
  });

  it('carpeta dentro de UPLOADS_DIR: 422 BACKUP_FOLDER_INVALID con el motivo', async () => {
    const client = appFor();
    const recipient = await generate(client);
    const res = await client.post(
      '/api/setup/complete',
      validBody(recipient, { backupDir: join(root, 'data', 'uploads', 'copias') }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('BACKUP_FOLDER_INVALID');
    expect(res.body.error.details).toEqual({ field: 'backupDir', reason: 'FORBIDDEN_LOCATION' });
    expect(await prisma.user.count()).toBe(0);
  });

  it('pendrive igual a la carpeta principal: 422 SAME_AS_MAIN', async () => {
    const client = appFor();
    const recipient = await generate(client);
    const dir = join(root, 'misma');
    const res = await client.post(
      '/api/setup/complete',
      validBody(recipient, { backupDir: dir, backupExtraDir: dir }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual({ field: 'backupExtraDir', reason: 'SAME_AS_MAIN' });
  });

  it('nombre de usuario repetido (de un empleado): 409 USERNAME_TAKEN y no queda nada a medias', async () => {
    await seedUser(prisma, 'pepe', 'EMPLOYEE');
    const client = appFor();
    const recipient = await generate(client);
    const res = await client.post('/api/setup/complete', validBody(recipient));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
    expect(res.body.error.details.field).toBe('username');
    const settings = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
    expect(settings.storeName).toBe('Kiosco');
    expect(settings.backupAgeRecipient).toBeNull();
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('si settings ya tiene clave: con recipient 409 SETUP_BACKUP_KEY_ALREADY_SET; con null anda y no la toca', async () => {
    await prisma.setting.update({
      where: { id: 1 },
      data: { backupAgeRecipient: KEY_FROM_SETTINGS },
    });
    const client = appFor();
    const withKey = await client.post('/api/setup/complete', validBody(KEY_FROM_SETTINGS));
    expect(withKey.status).toBe(409);
    expect(withKey.body.error.code).toBe('SETUP_BACKUP_KEY_ALREADY_SET');
    const ok = await client.post('/api/setup/complete', validBody(null));
    expect(ok.status).toBe(201);
    const settings = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
    expect(settings.backupAgeRecipient).toBe(KEY_FROM_SETTINGS);
    const audits = await prisma.auditLog.findMany({ where: { action: 'SETUP_COMPLETE' } });
    expect(audits[0]!.details).not.toHaveProperty('recipientTail');
  });
});

describe('"desde esta PC" y los encabezados de proxy (seguridad L6)', () => {
  const headers: [string, string][] = [
    ['X-Forwarded-For', '203.0.113.9'],
    ['Forwarded', 'for=203.0.113.9'],
    ['Tailscale-User-Login', 'alguien@ejemplo.com'],
  ];
  const app = () =>
    buildTestApp('local', {
      prisma,
      configOverrides: { AGE_BIN_DIR: ageBin },
    });

  it.each(headers)('con %s el pedido no cuenta como de esta PC', async (name, value) => {
    const status = await request(app())
      .get('/api/setup/status')
      .set('Host', 'localhost:3000')
      .set(name, value);
    expect(status.body.fromThisPc).toBe(false);
    expect(status.body.hasBackupKey).toBeNull();
    const key = await request(app())
      .post('/api/setup/backup-key')
      .set('Host', 'localhost:3000')
      .set('X-Kiosco', '1')
      .set('Origin', 'http://localhost:3000')
      .set(name, value);
    expect(key.status).toBe(404);
  });
});

describe('modo de ejemplo (KIOSCO_DEMO)', () => {
  const demoOptions = {
    configOverrides: { KIOSCO_DEMO: 'true', LOCAL_ALLOWED_HOSTS: 'localhost' },
  };

  it('status: isDemo, sin asistente y con los usuarios de ejemplo para el login', async () => {
    await seedUser(prisma, 'prueba', 'OWNER');
    await seedUser(prisma, 'empleado', 'EMPLOYEE');
    await seedUser(prisma, 'ana', 'MANAGER');
    const res = await appFor({ options: demoOptions }).get('/api/setup/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ needsSetup: false, isDemo: true, hasBackupKey: null });
    expect(res.body.demoLogins.password).toBe('prueba1234');
    expect(res.body.demoLogins.users.map((u: { username: string }) => u.username)).toEqual([
      'prueba',
      'empleado',
    ]);
  });

  it('la cookie se llama kiosco_demo_sid', async () => {
    await seedUser(prisma, 'prueba', 'OWNER');
    const res = await appFor({ options: demoOptions }).post('/api/auth/login', {
      username: 'prueba',
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies[0]).toMatch(/^kiosco_demo_sid=/);
    expect(cookies.join(';')).not.toMatch(/(^|;|\s)kiosco_sid=/);
  });

  it('las rutas con archivos dan 404 DEMO_NOT_AVAILABLE (seguridad M3)', async () => {
    const app = buildTestApp('local', { prisma, configOverrides: demoOptions.configOverrides });
    const base = (r: request.Test) =>
      r.set('Host', 'localhost:3000').set('X-Kiosco', '1').set('Origin', 'http://localhost:3000');
    for (const [method, path] of [
      ['post', '/api/product-imports/preview'],
      ['post', '/api/product-imports'],
      ['post', '/api/purchases/1/attachments'],
    ] as const) {
      const res = await base(request(app)[method](path)).set(
        'Content-Type',
        'multipart/form-data; boundary=xx',
      );
      expect(res.status, path).toBe(404);
      expect(res.body.error.code).toBe('DEMO_NOT_AVAILABLE');
      expect(res.body.error.message).toContain('no se pueden subir archivos');
    }
    for (const [method, path] of [
      ['get', '/api/purchases/1/attachments/1'],
      ['delete', '/api/purchases/1/attachments/1'],
    ] as const) {
      const res = await base(request(app)[method](path));
      expect(res.status, path).toBe(404);
      expect(res.body.error.code).toBe('DEMO_NOT_AVAILABLE');
    }
  });

  it('las rutas de primer uso, red, carpetas y ejemplo dan 404', async () => {
    const client = appFor({ options: demoOptions });
    await seedUser(prisma, 'prueba', 'OWNER');
    const login = await client.post('/api/auth/login', { username: 'prueba', password: PASSWORD });
    const cookie = login.headers['set-cookie'] as unknown as string[];
    const sid = cookie[0]!.split(';')[0]!;
    expect((await client.post('/api/setup/backup-key')).status).toBe(404);
    expect((await client.post('/api/setup/complete', validBody(null))).status).toBe(404);
    expect((await client.get('/api/settings/network-access', sid)).status).toBe(404);
    expect((await client.put('/api/settings/network-access', { enabled: true }, sid)).status).toBe(
      404,
    );
    expect((await client.get('/api/settings/backup-folders', sid)).status).toBe(404);
    expect(
      (
        await client.put(
          '/api/settings/backup-folders',
          { backupDir: null, backupExtraDir: null },
          sid,
        )
      ).status,
    ).toBe(404);
    expect((await client.post('/api/demo/start', undefined, sid)).status).toBe(404);
  });
});
