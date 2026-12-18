// Etapa 9 (acceso remoto con Tailscale): rechazo de Funnel, encabezados de proxy en la puerta local,
// usuario de Tailscale en la auditoría. Contrato: docs/api/acceso-remoto.md (I-8 a I-14). Base `kiosco_test`.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../src/generated/client';
import { hashPassword } from '../src/modules/auth/password';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { buildTestApp, clientFor, sessionCookie } from './helpers';

const prisma: PrismaClient = createTestPrisma();
const PASSWORD = 'clave-segura-1';

async function seedUser(username: string, role: 'OWNER' | 'MANAGER' | 'EMPLOYEE') {
  return prisma.user.create({
    data: {
      username,
      fullName: `Usuario ${username}`,
      role,
      passwordHash: await hashPassword(PASSWORD, 4),
    },
  });
}

const denied = () =>
  prisma.auditLog.findMany({ where: { action: 'ACCESS_DENIED' }, orderBy: { id: 'asc' } });

beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe('I-8: equipo de Tailscale directo a la puerta local', () => {
  it.each(['100.101.102.103', 'fd7a:115c:a1e0::5'])(
    '%s a login y a health: 403 NETWORK_NOT_ALLOWED y se audita',
    async (address) => {
      const app = buildTestApp('local', { prisma, remoteAddressOverride: () => address });
      const door = clientFor(app, 'local');
      const login = await door.post('/api/auth/login', { username: 'x', password: 'y' });
      expect(login.status).toBe(403);
      expect(login.body.error.code).toBe('NETWORK_NOT_ALLOWED');
      const health = await door.get('/api/health');
      expect(health.status).toBe(403);
      expect(health.body.error.code).toBe('NETWORK_NOT_ALLOWED');
      const rows = await denied();
      expect(rows).toHaveLength(1); // 1 fila por minuto por IP
      expect(rows[0]).toMatchObject({ channel: 'LOCAL' });
    },
  );
});

describe('I-9: tailscale serve apuntado por error a la puerta local', () => {
  it('Host del nombre *.ts.net con socket local: 403 HOST_NOT_ALLOWED', async () => {
    const app = buildTestApp('local', { prisma, remoteAddressOverride: () => '127.0.0.1' });
    const res = await clientFor(app, 'local')
      .get('/api/health')
      .set('Host', 'kiosco.tail1234.ts.net');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('HOST_NOT_ALLOWED');
  });

  it('Host: localhost (cliente que no es navegador) + X-Forwarded-Proto: 403 NETWORK_NOT_ALLOWED', async () => {
    const app = buildTestApp('local', { prisma, remoteAddressOverride: () => '127.0.0.1' });
    const res = await clientFor(app, 'local').get('/api/health').set('X-Forwarded-Proto', 'https');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NETWORK_NOT_ALLOWED');
    const [row] = await denied();
    expect(row).toMatchObject({ channel: 'LOCAL', ipAddress: '127.0.0.1' });
    expect(row!.details).toMatchObject({ reason: 'PROXY_HEADERS', headers: ['x-forwarded-proto'] });
  });
});

describe('B6: encabezados de proxy o de Tailscale en la puerta local', () => {
  const headers: [string, string][] = [
    ['X-Forwarded-Host', 'kiosco.tail1234.ts.net'],
    ['X-Forwarded-Proto', 'https'],
    ['X-Forwarded-For', '100.101.102.103'],
    ['Forwarded', 'for=100.101.102.103;proto=https'],
    ['X-Forwarded-Port', '443'],
    ['X_Forwarded_Server', 'serve'],
    ['Tailscale-User-Login', 'dueno@example.com'],
    ['tailscale-funnel-request', '?1'],
    ['Tailscale_Funnel_Request', '?1'],
    ['TAILSCALE-App-Capabilities', '{}'],
  ];

  it.each(headers)('%s: 403 NETWORK_NOT_ALLOWED y ACCESS_DENIED', async (name, value) => {
    const door = clientFor(buildTestApp('local', { prisma }), 'local');
    const res = await door.get('/api/health').set(name, value);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NETWORK_NOT_ALLOWED');
    expect(await denied()).toHaveLength(1);
  });

  it('también rechaza un login (POST) y audita una sola fila por minuto', async () => {
    const door = clientFor(buildTestApp('local', { prisma }), 'local');
    for (let i = 0; i < 3; i++) {
      const res = await door
        .post('/api/auth/login', { username: 'x', password: 'y' })
        .set('X-Forwarded-For', '1.2.3.4');
      expect(res.status).toBe(403);
    }
    expect(await denied()).toHaveLength(1);
  });

  it('sin esos encabezados la puerta local sigue andando', async () => {
    const door = clientFor(buildTestApp('local', { prisma }), 'local');
    expect((await door.get('/api/health')).status).toBe(200);
    expect(await denied()).toHaveLength(0);
  });
});

describe('I-10 e I-11: Funnel', () => {
  it.each(['Tailscale-Funnel-Request', 'Tailscale_Funnel_Request', 'tailscale-funnel-request'])(
    'por la remota, %s: 403 NETWORK_NOT_ALLOWED, reason FUNNEL y una sola fila para dos pedidos',
    async (name) => {
      const door = clientFor(buildTestApp('remote', { prisma }), 'remote');
      const health = await door.get('/api/health').set(name, '?1');
      expect(health.status).toBe(403);
      expect(health.body.error.code).toBe('NETWORK_NOT_ALLOWED');
      expect(health.body.error.message).toBe('El acceso desde internet no está permitido.');
      const login = await door
        .post('/api/auth/login', { username: 'x', password: 'y' })
        .set(name, '?1');
      expect(login.status).toBe(403);
      expect(login.body.error.code).toBe('NETWORK_NOT_ALLOWED');
      const rows = await denied();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ channel: 'REMOTE' });
      expect(rows[0]!.details).toEqual({ reason: 'FUNNEL' });
    },
  );

  it('el rechazo de Funnel va antes del control de Host', async () => {
    const door = clientFor(buildTestApp('remote', { prisma }), 'remote');
    const res = await door
      .get('/api/health')
      .set('Host', 'malo.example.com')
      .set('Tailscale-Funnel-Request', '?1');
    expect(res.body.error.code).toBe('NETWORK_NOT_ALLOWED');
  });

  it('por la remota, sin ese encabezado y con los de tailscale serve: 200', async () => {
    const door = clientFor(buildTestApp('remote', { prisma }), 'remote');
    const res = await door
      .get('/api/health')
      .set('X-Forwarded-For', '100.101.102.103')
      .set('X-Forwarded-Proto', 'https')
      .set('X-Forwarded-Host', 'kiosco.tail1234.ts.net')
      .set('Tailscale-User-Login', 'dueno@example.com');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', access: 'REMOTE' });
  });
});

describe('I-13: usuario de Tailscale en ACCESS_DENIED', () => {
  async function ownerOnRemote() {
    await seedUser('dueno', 'OWNER');
    const door = clientFor(buildTestApp('remote', { prisma }), 'remote');
    const res = await door.post('/api/auth/login', { username: 'dueno', password: PASSWORD });
    expect(res.status).toBe(200);
    return { door, cookie: sessionCookie(res) };
  }

  it('una ruta "local" (crear usuario) guarda details.tailscaleUser', async () => {
    const { door, cookie } = await ownerOnRemote();
    const res = await door
      .post(
        '/api/users',
        { username: 'nuevo', fullName: 'Nuevo', role: 'MANAGER', password: 'clave-inicial-1' },
        cookie,
      )
      .set('Tailscale-User-Login', 'dueno@example.com');
    expect(res.status).toBe(403);
    const [row] = await denied();
    expect(row!.details).toEqual({ reason: 'LOCAL_ONLY', tailscaleUser: 'dueno@example.com' });
  });

  it('subir de rol (servicio de usuarios) guarda details.tailscaleUser', async () => {
    const { door, cookie } = await ownerOnRemote();
    const employee = await seedUser('juan', 'EMPLOYEE');
    const up = await door
      .patch(`/api/users/${employee.id}`, { role: 'MANAGER' }, cookie)
      .set('Tailscale-User-Login', 'dueno@example.com');
    expect(up.status).toBe(403);
    expect(up.body.error.code).toBe('LOCAL_ONLY');
    const [row] = await denied();
    expect(row!.details).toEqual({
      reason: 'LOCAL_ONLY',
      change: 'ROLE_UP',
      tailscaleUser: 'dueno@example.com',
    });
  });

  it('hora de corte (servicio de configuración) guarda details.tailscaleUser', async () => {
    const { door, cookie } = await ownerOnRemote();
    const cutoff = await door
      .patch('/api/settings', { businessDayCutoff: '05:00' }, cookie)
      .set('Tailscale-User-Login', 'dueno@example.com');
    expect(cutoff.status).toBe(403);
    const [row] = await denied();
    expect(row!.details).toEqual({
      reason: 'LOCAL_ONLY',
      change: 'BUSINESS_DAY_CUTOFF',
      tailscaleUser: 'dueno@example.com',
    });
  });

  it('también toma Tailscale_User_Login (guion bajo), solo para anotar', async () => {
    const { door, cookie } = await ownerOnRemote();
    await door
      .post(
        '/api/users',
        { username: 'n', fullName: 'N', role: 'MANAGER', password: 'clave-inicial-1' },
        cookie,
      )
      .set('Tailscale_User_Login', 'dueno@example.com');
    const [row] = await denied();
    expect(row!.details).toEqual({ reason: 'LOCAL_ONLY', tailscaleUser: 'dueno@example.com' });
  });

  it('sin el encabezado, no hay tailscaleUser', async () => {
    const { door, cookie } = await ownerOnRemote();
    await door.post(
      '/api/users',
      { username: 'n', fullName: 'N', role: 'MANAGER', password: 'clave-inicial-1' },
      cookie,
    );
    const [row] = await denied();
    expect(row!.details).toEqual({ reason: 'LOCAL_ONLY' });
  });
});

describe('I-14: IP de auditoría del login remoto', () => {
  it.each([
    ['100.101.102.103', '100.101.102.103'],
    ['fd7a:115c:a1e0::5', 'fd7a:115c:a1e0::5'],
    ['6.6.6.6, 100.101.102.103', '100.101.102.103'],
  ])('X-Forwarded-For %s -> ipAddress %s, sigue siendo remoto', async (forwarded, expected) => {
    await seedUser('maria', 'MANAGER');
    const door = clientFor(buildTestApp('remote', { prisma }), 'remote');
    const res = await door
      .post('/api/auth/login', { username: 'maria', password: PASSWORD })
      .set('X-Forwarded-For', forwarded);
    expect(res.status).toBe(200);
    expect(res.body.access).toBe('REMOTE');
    const [audit] = await prisma.auditLog.findMany({ where: { action: 'LOGIN' } });
    expect(audit).toMatchObject({ channel: 'REMOTE', ipAddress: expected });
  });
});
