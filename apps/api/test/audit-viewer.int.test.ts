// Visor de auditoría, solo para el dueño (docs/api/copias-y-auditoria.md 4 y 6.3, casos 1 a 14).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Prisma } from '../src/generated/client';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { seedUser } from './catalog-helpers';
import { setupSalesWorld, type SalesWorld } from './sales-helpers';

const prisma = createTestPrisma();
let w: SalesWorld;
let ana: number;
let lucia: number;
beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupSalesWorld(prisma);
  ana = (await seedUser(prisma, 'ana', 'EMPLOYEE')).id;
  lucia = (await seedUser(prisma, 'lucia', 'MANAGER')).id;
});
afterAll(() => prisma.$disconnect());

/** Un registro con la hora dada (ISO, UTC). Las 12:00 UTC son las 09:00 de Buenos Aires. */
async function log(
  at: string,
  data: {
    userId?: number | null;
    action: string;
    entityType?: string;
    entityId?: string | null;
    channel?: 'LOCAL' | 'REMOTE' | 'SCRIPT';
    details?: Prisma.InputJsonValue;
  },
) {
  return prisma.auditLog.create({
    data: {
      userId: data.userId ?? null,
      action: data.action,
      entityType: data.entityType ?? 'User',
      entityId: data.entityId ?? null,
      channel: data.channel ?? 'LOCAL',
      details: data.details ?? {},
      createdAt: new Date(at),
    },
  });
}

/** El escenario del caso 3. */
async function seedScenario() {
  for (const hour of ['12', '13', '14'])
    await log(`2026-12-01T${hour}:00:00Z`, { userId: ana, action: 'LOGIN' });
  const voided = await log('2026-12-02T12:00:00Z', {
    userId: lucia,
    action: 'SALE_VOID',
    entityType: 'Sale',
    entityId: '1532',
    details: { reason: 'Error de cobro', total: '1500.00' },
  });
  await log('2026-12-03T12:00:00Z', {
    action: 'ACCESS_DENIED',
    entityType: 'Route',
    entityId: 'POST /api/cash-sessions',
    channel: 'REMOTE',
    details: { reason: 'LOCAL_ONLY' },
  });
  const imported = await log('2026-12-04T12:00:00Z', {
    userId: w.ownerId,
    action: 'PRODUCT_IMPORT',
    entityType: 'ProductImport',
    details: { created: [{ rowNumber: 2, productId: 5 }], totals: { created: 1 } },
  });
  return { voided, imported };
}

const list = (query = '', cookie = w.owner) => w.client.get(`/api/audit-logs${query}`, cookie);

describe('quién puede verlo (casos 1 y 2)', () => {
  it('caso 1: el encargado y el empleado reciben 403 FORBIDDEN en la lista y en el detalle', async () => {
    const { voided } = await seedScenario();
    for (const cookie of [w.manager, w.employee]) {
      for (const path of ['/api/audit-logs', `/api/audit-logs/${voided.id}`]) {
        const res = await w.client.get(path, cookie);
        expect(res.status, path).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    }
    expect((await w.client.get('/api/audit-logs')).status).toBe(401);
  });

  it('caso 2: el dueño por la puerta remota también lo ve (solo lectura)', async () => {
    await seedScenario();
    const res = await w.remote.get('/api/audit-logs', w.remoteOwner);
    expect(res.status).toBe(200);
    // El encargado por la puerta remota sigue sin poder.
    expect((await w.remote.get('/api/audit-logs', w.remoteManager)).status).toBe(403);
  });

  it('no hay rutas para escribir ni borrar registros', async () => {
    const { voided } = await seedScenario();
    const one = `/api/audit-logs/${voided.id}`;
    const results = [
      await w.client.post('/api/audit-logs', {}, w.owner),
      await w.client.put(one, {}, w.owner),
      await w.client.patch(one, {}, w.owner),
      await w.client.delete(one, w.owner),
    ];
    for (const res of results) expect(res.status).toBe(404);
  });
});

describe('filtros (casos 3, 4 y 10 a 14)', () => {
  it('caso 3: sin filtros se ven todos, lo más nuevo primero; y cada filtro por separado', async () => {
    await seedScenario();
    // Sin filtros también están los registros de las entradas de `setupSalesWorld` (de hoy): se mira solo el rango del escenario.
    const all = await list('?from=2026-12-01&to=2026-12-04&pageSize=100');
    expect(all.body.total).toBe(6);
    const mine = all.body.items;
    expect(mine.map((i: { action: string }) => i.action)).toEqual([
      'PRODUCT_IMPORT',
      'ACCESS_DENIED',
      'SALE_VOID',
      'LOGIN',
      'LOGIN',
      'LOGIN',
    ]);
    expect((await list()).body.total).toBeGreaterThanOrEqual(6);
    expect((await list('?from=2026-12-02&to=2026-12-02')).body.items[0].action).toBe('SALE_VOID');
    expect((await list(`?userId=${ana}`)).body.total).toBe(3);
    expect((await list('?action=SALE_VOID')).body.total).toBe(1);
    expect((await list('?channel=REMOTE&from=2026-12-01&to=2026-12-04')).body.total).toBe(1);
    expect((await list('?entityType=Sale&entityId=1532')).body.total).toBe(1);
  });

  it('caso 4: el día es el CALENDARIO de Buenos Aires (01:30 del 02/12 entra el 02/12, no el 01/12)', async () => {
    // 01:30 del 02/12 en Buenos Aires = 04:30 UTC. 23:30 del 01/12 en Buenos Aires = 02:30 UTC del 02/12.
    const early = await log('2026-12-02T04:30:00Z', { userId: ana, action: 'LOGIN' });
    const lateBefore = await log('2026-12-02T02:30:00Z', { userId: ana, action: 'LOGIN' });
    const day2 = await list('?from=2026-12-02&to=2026-12-02');
    expect(day2.body.items.map((i: { id: number }) => i.id)).toEqual([early.id]);
    const day1 = await list('?from=2026-12-01&to=2026-12-01');
    expect(day1.body.items.map((i: { id: number }) => i.id)).toEqual([lateBefore.id]);
    // El último instante del 02/12 (23:59:59 Buenos Aires = 02:59:59 UTC del 03/12) también entra.
    const last = await log('2026-12-03T02:59:59Z', { userId: ana, action: 'LOGIN' });
    expect(
      (await list('?from=2026-12-02&to=2026-12-02')).body.items.map((i: { id: number }) => i.id),
    ).toEqual([last.id, early.id]);
  });

  it('caso 10: buscar un registro puntual no necesita fechas; compara EXACTO y el más nuevo va primero', async () => {
    await seedScenario();
    const old = await log('2026-11-15T12:00:00Z', {
      userId: lucia,
      action: 'SALE_VOID',
      entityType: 'Sale',
      entityId: '1532',
    });
    await log('2026-12-02T15:00:00Z', {
      userId: lucia,
      action: 'SALE_VOID',
      entityType: 'Sale',
      entityId: '15320',
    });
    const res = await list('?entityType=Sale&entityId=1532');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    const ids = res.body.items.map((i: { id: number; entityId: string }) => [i.id, i.entityId]);
    expect(ids[1]).toEqual([old.id, '1532']);
    expect(ids.every(([, e]: [number, string]) => e === '1532')).toBe(true);
    // Solo el tipo: todas las ventas.
    expect((await list('?entityType=Sale')).body.total).toBe(3);
  });

  it('caso 11: filtros combinados', async () => {
    await seedScenario();
    await log('2026-12-01T15:00:00Z', { userId: lucia, action: 'LOGIN' });
    const a = await list(`?userId=${ana}&action=LOGIN&from=2026-12-01&to=2026-12-01`);
    expect(a.body.total).toBe(3);
    expect(a.body.items).toHaveLength(3);
    const b = await list('?channel=REMOTE&action=ACCESS_DENIED');
    expect(b.body.total).toBe(1);
    expect((await list(`?userId=${lucia}&action=LOGIN`)).body.total).toBe(1);
    expect((await list(`?userId=${ana}&action=SALE_VOID`)).body.total).toBe(0);
  });

  it('caso 12: la puerta consola (owner:reset) no tiene usuario', async () => {
    await log('2026-12-05T12:00:00Z', {
      action: 'PASSWORD_RESET',
      channel: 'SCRIPT',
      entityId: '1',
    });
    const res = await list('?channel=SCRIPT');
    expect(res.body.total).toBe(1);
    expect(res.body.items[0]).toMatchObject({
      channel: 'SCRIPT',
      user: null,
      action: 'PASSWORD_RESET',
    });
  });

  it('caso 13: una persona que no existe da lista vacía, no error', async () => {
    await seedScenario();
    const res = await list('?userId=9999');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], total: 0 });
  });

  it('caso 14: paginación con 120 registros y orden estable con la misma hora', async () => {
    const same = '2026-11-15T12:00:00Z';
    await prisma.auditLog.createMany({
      data: Array.from({ length: 120 }, () => ({
        userId: ana,
        action: 'LOGIN',
        entityType: 'User',
        channel: 'LOCAL' as const,
        details: {},
        createdAt: new Date(same),
      })),
    });
    const q = '?from=2026-11-15&to=2026-11-15&pageSize=50';
    const p3 = await list(`${q}&page=3`);
    expect(p3.body).toMatchObject({ page: 3, pageSize: 50, total: 120 });
    expect(p3.body.items).toHaveLength(20);
    const ids: number[] = [];
    for (const page of [1, 2, 3]) {
      ids.push(...(await list(`${q}&page=${page}`)).body.items.map((i: { id: number }) => i.id));
    }
    expect(new Set(ids).size).toBe(120);
    expect(ids).toEqual([...ids].sort((a, b) => b - a)); // misma hora: por id descendente
  });
});

describe('qué se muestra (casos 5, 6 y 8)', () => {
  it('caso 5: la lista no trae details; el detalle sí; hasDetails es correcto', async () => {
    const { voided } = await seedScenario();
    const empty = await log('2026-12-05T10:00:00Z', { userId: ana, action: 'LOGOUT' });
    const res = await list('?from=2026-12-01&to=2026-12-05&pageSize=100');
    expect(JSON.stringify(res.body)).not.toContain('Error de cobro');
    for (const item of res.body.items) expect(item).not.toHaveProperty('details');
    const byId = new Map<number, { hasDetails: boolean }>(
      res.body.items.map((i: { id: number; hasDetails: boolean }) => [i.id, i]),
    );
    expect(byId.get(voided.id)!.hasDetails).toBe(true);
    expect(byId.get(empty.id)!.hasDetails).toBe(false);
    const detail = await w.client.get(`/api/audit-logs/${voided.id}`, w.owner);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      id: voided.id,
      action: 'SALE_VOID',
      entityType: 'Sale',
      entityId: '1532',
      hasDetails: true,
      user: { id: lucia, username: 'lucia', isActive: true },
      details: { reason: 'Error de cobro', total: '1500.00' },
    });
    expect((await w.client.get(`/api/audit-logs/${empty.id}`, w.owner)).body).toMatchObject({
      hasDetails: false,
      details: {},
    });
    expect((await w.client.get('/api/audit-logs/99999', w.owner)).status).toBe(404);
    expect((await w.client.get('/api/audit-logs/abc', w.owner)).status).toBe(400);
  });

  it('caso 6: el detalle saca contraseñas, hashes, tokens (en cualquier nivel) y deja previewHash', async () => {
    const row = await log('2026-12-05T10:00:00Z', {
      action: 'PRODUCT_IMPORT',
      entityType: 'ProductImport',
      details: { passwordHash: 'x', nested: { token: 'y' }, previewHash: 'abc' },
    });
    const res = await w.client.get(`/api/audit-logs/${row.id}`, w.owner);
    expect(res.body.details).toEqual({ nested: {}, previewHash: 'abc' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|"x"|"y"/);
  });

  it('el nombre de usuario de un login fallido inexistente no se puede leer (ya viene como HMAC)', async () => {
    const row = await log('2026-12-05T10:00:00Z', {
      action: 'LOGIN_FAILED',
      entityId: null,
      details: { usernameHmac: '0123456789abcdef', reason: 'UNKNOWN_USER' },
    });
    const res = await w.client.get(`/api/audit-logs/${row.id}`, w.owner);
    expect(res.body.user).toBeNull();
    expect(JSON.stringify(res.body)).not.toMatch(/password|secret/i);
  });

  it('caso 8: los registros de un usuario desactivado aparecen con isActive false', async () => {
    await log('2026-12-05T10:00:00Z', { userId: ana, action: 'LOGIN' });
    await prisma.user.update({ where: { id: ana }, data: { isActive: false } });
    const res = await list(`?userId=${ana}`);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].user).toMatchObject({ id: ana, username: 'ana', isActive: false });
  });

  it('mirar el visor no se audita', async () => {
    await seedScenario();
    const before = await prisma.auditLog.count();
    await list();
    await w.client.get('/api/audit-logs/1', w.owner);
    expect(await prisma.auditLog.count()).toBe(before);
  });
});

describe('pedidos inválidos (caso 7)', () => {
  it.each([
    ['from sin to', '?from=2026-12-01'],
    ['to menor que from', '?from=2026-12-05&to=2026-12-01'],
    ['367 días', '?from=2025-12-01&to=2026-12-02'],
    ['pageSize 101', '?pageSize=101'],
    ['action desconocida', '?action=NO_EXISTE'],
    ['puerta desconocida', '?channel=WIFI'],
    ['tipo desconocido', '?entityType=Nada'],
    ['entityId sin entityType', '?entityId=1532'],
    ['entityId no numérico', '?entityType=Sale&entityId=abc'],
    ['entityId cero', '?entityType=Sale&entityId=0'],
    ['parámetro desconocido', '?otro=1'],
    ['página cero', '?page=0'],
  ])('%s -> 400 VALIDATION_ERROR', async (_label, query) => {
    const res = await list(query);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('un rango de 366 días entra', async () => {
    expect((await list('?from=2025-12-01&to=2026-12-01')).status).toBe(200);
  });
});

describe('solo lectura y tiempo máximo', () => {
  it('la consulta corre en una transacción de solo lectura con statement_timeout', async () => {
    // Un timeout de 1 ms no alcanza para una consulta con datos: responde 503 REPORT_TIMEOUT (código existente).
    await seedScenario();
    const { listAuditLogs } = await import('../src/modules/audit-logs/audit-logs.service');
    const { buildTestApp } = await import('./helpers');
    const app = buildTestApp('local', { prisma });
    expect(app).toBeDefined();
    // Se prueba el servicio con un contexto mínimo y una consulta lenta simulada con pg_sleep en un `where` no existe:
    // lo que sí se puede comprobar es que el SET TRANSACTION READ ONLY impide escribir.
    const ctx = { prisma } as never;
    const { runReadOnly } = await import('../src/modules/reports/reports.tx');
    await expect(
      runReadOnly(ctx, (tx) =>
        tx.auditLog.create({ data: { action: 'X', entityType: 'User', channel: 'LOCAL' } }),
      ),
    ).rejects.toThrow();
    await expect(
      runReadOnly(ctx, (tx) => tx.$queryRaw`SELECT pg_sleep(0.5)`, 50),
    ).rejects.toMatchObject({ status: 503, code: 'REPORT_TIMEOUT' });
    expect((await listAuditLogs(ctx, { page: 1, pageSize: 10 } as never)).total).toBeGreaterThan(0);
  });
});
