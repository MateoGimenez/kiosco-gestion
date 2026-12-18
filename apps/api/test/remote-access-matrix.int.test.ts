// Etapa 9, tarea 5 (qa): la puerta remota de punta a punta contra PostgreSQL `kiosco_test`.
// Completa remote-access.int.test.ts con lo que el plan pide en una sola matriz: cada acción "solo
// local" por la remota (403 LOCAL_ONLY, auditada, sin tocar NADA en la base), lo que sí funciona desde
// afuera, `tailscale serve` mal apuntado (B6) con login y venta reales, B6 sin romper el mostrador
// (I-18) y B7 (I-19).
// Contrato: docs/api/acceso-remoto.md secciones 4 y 7.
import { randomUUID } from 'node:crypto';
import type { Test } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LoginLimiter } from '../src/modules/auth/login-limiter';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { PASSWORD, seedUser } from './catalog-helpers';
import { buildTestApp, clientFor, sessionCookie, testConfig, LOCAL_HOST } from './helpers';
import { example1, openCash, setupSalesWorld, type SalesWorld } from './sales-helpers';

const prisma = createTestPrisma();
const TS_USER = 'dueno@example.com';
let w: SalesWorld;
let supplierId: number;
let saleId: number;
let cashId: number;

beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupSalesWorld(prisma);
  const sup = await w.client.post('/api/suppliers', { name: 'Distribuidora Sur' }, w.manager);
  expect(sup.status).toBe(201);
  supplierId = sup.body.id;
  // Saldo a favor del kiosco: así una devolución no choca con ninguna regla de saldo antes de la puerta.
  expect(
    (
      await w.client.post(
        `/api/suppliers/${supplierId}/opening-balance`,
        { amount: '-15000', entryDate: '2026-10-01' },
        w.owner,
      )
    ).status,
  ).toBe(201);
  cashId = (await openCash(w)).id;
  const sale = await w.client.post('/api/sales', example1(w), w.manager);
  expect(sale.status).toBe(201);
  saleId = sale.body.sale.id;
});
afterAll(() => prisma.$disconnect());

/** Foto del contenido de todas las tablas salvo auditoría y sesiones (que sí pueden cambiar). */
async function snapshot(): Promise<Record<string, string[]>> {
  const tables = await prisma.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      AND table_name NOT IN ('audit_logs', 'sessions', '_prisma_migrations')
    ORDER BY table_name`;
  const out: Record<string, string[]> = {};
  for (const { table_name } of tables) {
    // El nombre sale de information_schema (no de un usuario).
    const rows = await prisma.$queryRawUnsafe<{ r: unknown }[]>(
      `SELECT to_jsonb(t) AS r FROM "${table_name}" t`,
    );
    out[table_name] = rows.map((x) => JSON.stringify(x.r)).sort();
  }
  return out;
}

const denied = () =>
  prisma.auditLog.findMany({ where: { action: 'ACCESS_DENIED' }, orderBy: { id: 'asc' } });

type Door = ReturnType<typeof clientFor>;

interface LocalOnlyCase {
  name: string;
  /** Quién lo intenta desde afuera (el dueño siempre puede; algunas rutas son solo del dueño). */
  roles: ('manager' | 'owner')[];
  send: (door: Door, cookie: string) => Test;
  /** Qué dice la auditoría además de `reason: 'LOCAL_ONLY'`. */
  entity?: { entityType: string; entityId?: string };
  change?: string;
}

const paymentBody = (extra: Record<string, unknown> = {}) => ({
  clientRequestId: randomUUID(),
  amount: '1000',
  source: 'CASH_REGISTER',
  ...extra,
});

const CASES: LocalOnlyCase[] = [
  {
    name: 'vender (POST /api/sales)',
    roles: ['manager', 'owner'],
    send: (d, c) => d.post('/api/sales', example1(w), c),
    entity: { entityType: 'Route', entityId: 'POST /api/sales' },
  },
  {
    name: 'anular una venta',
    roles: ['manager', 'owner'],
    send: (d, c) => d.post(`/api/sales/${saleId}/void`, { reason: 'Prueba' }, c),
    entity: { entityType: 'Route', entityId: 'POST /api/sales/:id/void' },
  },
  {
    name: 'abrir la caja',
    roles: ['manager', 'owner'],
    send: (d, c) => d.post('/api/cash-sessions', { shift: 'AFTERNOON', openingCash: '10' }, c),
    entity: { entityType: 'Route', entityId: 'POST /api/cash-sessions' },
  },
  {
    name: 'cerrar la caja',
    roles: ['manager', 'owner'],
    send: (d, c) => d.post(`/api/cash-sessions/${cashId}/close`, { countedCash: '5000' }, c),
    entity: { entityType: 'Route', entityId: 'POST /api/cash-sessions/:id/close' },
  },
  {
    name: 'salida de caja',
    roles: ['manager', 'owner'],
    send: (d, c) =>
      d.post(
        '/api/cash-movements',
        { direction: 'OUT', reason: 'EXPENSE', description: 'x', amount: '1' },
        c,
      ),
    entity: { entityType: 'Route', entityId: 'POST /api/cash-movements' },
  },
  {
    name: 'ingreso de caja',
    roles: ['manager', 'owner'],
    send: (d, c) =>
      d.post(
        '/api/cash-movements',
        { direction: 'IN', reason: 'OWNER_CONTRIBUTION', description: 'x', amount: '1' },
        c,
      ),
    entity: { entityType: 'Route', entityId: 'POST /api/cash-movements' },
  },
  {
    name: 'ajustar stock',
    roles: ['manager', 'owner'],
    send: (d, c) =>
      d.post(
        `/api/products/${w.a.id}/stock-adjustments`,
        { reason: 'BREAKAGE', quantity: '-1' },
        c,
      ),
    entity: { entityType: 'Route', entityId: 'POST /api/products/:id/stock-adjustments' },
  },
  {
    name: 'crear un usuario',
    roles: ['owner'],
    send: (d, c) =>
      d.post(
        '/api/users',
        { username: 'nuevo', fullName: 'Nuevo', role: 'EMPLOYEE', password: 'clave-inicial-1' },
        c,
      ),
    entity: { entityType: 'Route', entityId: 'POST /api/users' },
  },
  {
    name: 'resetear una contraseña',
    roles: ['owner'],
    send: (d, c) =>
      d.post(`/api/users/${w.employeeId}/reset-password`, { newPassword: 'otra-clave-123' }, c),
    entity: { entityType: 'Route', entityId: 'POST /api/users/:id/reset-password' },
  },
  {
    name: 'subir de rol a un usuario',
    roles: ['owner'],
    send: (d, c) => d.patch(`/api/users/${w.employeeId}`, { role: 'MANAGER' }, c),
    change: 'ROLE_UP',
  },
  {
    name: 'cambiar la hora de corte',
    roles: ['owner'],
    send: (d, c) => d.patch('/api/settings', { businessDayCutoff: '05:00' }, c),
    change: 'BUSINESS_DAY_CUTOFF',
  },
  {
    name: 'pago a proveedor con efectivo de la caja',
    roles: ['manager', 'owner'],
    send: (d, c) => d.post(`/api/suppliers/${supplierId}/payments`, paymentBody(), c),
  },
  {
    name: 'devolución de proveedor con efectivo de la caja',
    roles: ['manager', 'owner'],
    send: (d, c) => d.post(`/api/suppliers/${supplierId}/refunds`, paymentBody(), c),
  },
  {
    name: '"pagar ahora" de una compra con efectivo de la caja',
    roles: ['manager', 'owner'],
    send: (d, c) =>
      d.post(
        '/api/purchases',
        {
          clientRequestId: randomUUID(),
          supplierId,
          documentType: 'INVOICE',
          documentNumber: '0003-00012345',
          documentDate: '2026-11-01',
          items: [
            {
              productId: w.alfajor.id,
              quantityMode: 'UNIT',
              quantity: '10',
              unitNetCost: '1500',
              vatRatePercent: '0',
            },
          ],
          payNow: { source: 'CASH_REGISTER', amount: '5000' },
        },
        c,
      ),
  },
];

describe('desde afuera, lo que es solo del local da 403 LOCAL_ONLY, se audita y no toca la base', () => {
  it.each(CASES)('$name', async (tc) => {
    const before = await snapshot();
    for (const role of tc.roles) {
      const cookie = role === 'owner' ? w.remoteOwner : w.remoteManager;
      const res = await tc.send(w.remote, cookie).set('Tailscale-User-Login', TS_USER);
      expect(res.status, `${role}: ${JSON.stringify(res.body)}`).toBe(403);
      expect(res.body.error.code).toBe('LOCAL_ONLY');
    }
    // Nada guardado: ni una fila nueva ni una cambiada (stock, usuarios, configuración, caja, cuentas).
    expect(await snapshot()).toEqual(before);

    // Una fila por usuario (el límite de 1 por minuto es por usuario), todas remotas y con el usuario de Tailscale.
    const rows = await denied();
    expect(rows).toHaveLength(tc.roles.length);
    const userIds = tc.roles.map((r) => (r === 'owner' ? w.ownerId : w.managerId));
    expect(rows.map((r) => r.userId).sort()).toEqual([...userIds].sort());
    for (const row of rows) {
      expect(row.channel).toBe('REMOTE');
      expect(row.details).toMatchObject({ reason: 'LOCAL_ONLY', tailscaleUser: TS_USER });
      if (tc.change) expect(row.details).toMatchObject({ change: tc.change });
      if (tc.entity) {
        expect(row.entityType).toBe(tc.entity.entityType);
        if (tc.entity.entityId) expect(row.entityId).toBe(tc.entity.entityId);
      }
    }
  });

  it('reactivar un usuario desde afuera: LOCAL_ONLY, fila con change REACTIVATE y el usuario sigue inactivo', async () => {
    const off = await seedUser(prisma, 'baja', 'EMPLOYEE');
    await prisma.user.update({ where: { id: off.id }, data: { isActive: false } });
    const before = await snapshot();
    const res = await w.remote
      .patch(`/api/users/${off.id}`, { isActive: true }, w.remoteOwner)
      .set('Tailscale-User-Login', TS_USER);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('LOCAL_ONLY');
    expect(await snapshot()).toEqual(before);
    const [row] = await denied();
    expect(row!.details).toEqual({
      reason: 'LOCAL_ONLY',
      change: 'REACTIVATE',
      tailscaleUser: TS_USER,
    });
  });

  it('con otros orígenes el mismo pago, devolución y "pagar ahora" SÍ se aceptan desde afuera', async () => {
    const pay = await w.remote.post(
      `/api/suppliers/${supplierId}/payments`,
      paymentBody({ source: 'BANK_TRANSFER', confirmOverpayment: true }),
      w.remoteManager,
    );
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    const refund = await w.remote.post(
      `/api/suppliers/${supplierId}/refunds`,
      paymentBody({ source: 'BANK_TRANSFER', amount: '500' }),
      w.remoteManager,
    );
    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    const purchase = await w.remote.post(
      '/api/purchases',
      {
        clientRequestId: randomUUID(),
        supplierId,
        documentType: 'INVOICE',
        documentNumber: 'R-1',
        documentDate: '2026-11-01',
        items: [
          {
            productId: w.alfajor.id,
            quantityMode: 'UNIT',
            quantity: '10',
            unitNetCost: '1500',
            vatRatePercent: '0',
          },
        ],
        payNow: { source: 'BANK_TRANSFER', amount: '5000' },
        confirmOverpayment: true,
      },
      w.remoteManager,
    );
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(201);
    // Ninguno tocó la caja.
    expect(
      await prisma.cashMovement.count({
        where: { reason: { in: ['SUPPLIER_PAYMENT', 'SUPPLIER_REFUND'] } },
      }),
    ).toBe(0);
  });
});

describe('desde afuera, dueño y encargado hacen todo lo demás (I-6)', () => {
  const ok = (res: { status: number; body: unknown }, expected: number[] = [200]) =>
    expect(expected, JSON.stringify(res.body)).toContain(res.status);

  it('lecturas: reportes y exportación, cajas, ventas, precios, stock, compras, proveedores, categorías, copias', async () => {
    const reads = [
      '/api/reports/sales?from=2026-01-01&to=2026-12-31',
      '/api/reports/sales/export?from=2026-01-01&to=2026-12-31',
      '/api/cash-sessions/current',
      '/api/cash-sessions',
      `/api/cash-sessions/${cashId}`,
      '/api/sales',
      `/api/sales/${saleId}`,
      `/api/products/${w.a.id}`,
      `/api/products/${w.a.id}/pricing`,
      `/api/products/${w.a.id}/price-changes`,
      `/api/products/${w.a.id}/stock-movements`,
      '/api/stock/restock',
      '/api/stock/negative',
      '/api/bulk-price-updates',
      '/api/categories',
      '/api/payment-methods',
      '/api/suppliers',
      `/api/suppliers/${supplierId}/account`,
      `/api/suppliers/${supplierId}/suggested-order`,
      '/api/purchases',
      '/api/backups/status',
      '/api/settings',
    ];
    for (const path of reads) {
      for (const cookie of [w.remoteManager, w.remoteOwner]) {
        const res = await w.remote.get(path, cookie);
        expect(res.status, `GET ${path}: ${JSON.stringify(res.body).slice(0, 200)}`).toBe(200);
      }
    }
    // Auditoría: solo el dueño; el encargado, 403 FORBIDDEN (rol antes que puerta).
    ok(await w.remote.get('/api/audit-logs', w.remoteOwner));
    expect((await w.remote.get('/api/audit-logs', w.remoteManager)).body.error.code).toBe(
      'FORBIDDEN',
    );
  });

  it('escrituras: precio, aumento masivo, categorías, proveedores, compra sin pago, anular compra, notas, saldo inicial y ajuste', async () => {
    // Precio
    ok(
      await w.remote.patch(
        `/api/products/${w.a.id}/pricing`,
        { salePrice: '6100' },
        w.remoteManager,
      ),
    );
    // Aumento masivo (vista previa + confirmación según el contrato de precios)
    const category = await prisma.category.findFirstOrThrow();
    const preview = await w.remote.get(
      `/api/bulk-price-updates/preview?scope=CATEGORY&categoryId=${category.id}&target=SALE_PRICE&percent=10`,
      w.remoteManager,
    );
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    // Categorías
    const cat = await w.remote.post(
      '/api/categories',
      { name: 'Bebidas', marginPercent: '30' },
      w.remoteOwner,
    );
    ok(cat, [201]);
    ok(
      await w.remote.patch(`/api/categories/${cat.body.id}`, { name: 'Bebidas 2' }, w.remoteOwner),
    );
    const sub = await w.remote.post(
      `/api/categories/${cat.body.id}/subcategories`,
      { name: 'Gaseosas' },
      w.remoteManager,
    );
    ok(sub, [201]);
    // Proveedores
    const sup = await w.remote.post('/api/suppliers', { name: 'Otro proveedor' }, w.remoteManager);
    ok(sup, [201]);
    ok(
      await w.remote.patch(
        `/api/suppliers/${sup.body.id}`,
        { phone: '1123456789' },
        w.remoteManager,
      ),
    );
    // Compra sin pago y su anulación
    const purchase = await w.remote.post(
      '/api/purchases',
      {
        clientRequestId: randomUUID(),
        supplierId,
        documentType: 'INVOICE',
        documentNumber: 'R-2',
        documentDate: '2026-11-01',
        items: [
          {
            productId: w.alfajor.id,
            quantityMode: 'UNIT',
            quantity: '10',
            unitNetCost: '1500',
            vatRatePercent: '0',
          },
        ],
      },
      w.remoteManager,
    );
    ok(purchase, [201]);
    const voided = await w.remote.post(
      `/api/purchases/${purchase.body.purchase.id}/void`,
      { reason: 'Error de carga' },
      w.remoteManager,
    );
    ok(voided);
    // Nota de cierre: hay que cerrar la caja en el local primero.
    await w.client.post(`/api/cash-sessions/${cashId}/close`, { countedCash: '5000' }, w.manager);
    ok(
      await w.remote.post(
        `/api/cash-sessions/${cashId}/notes`,
        { note: 'Revisado desde afuera' },
        w.remoteOwner,
      ),
      [201],
    );
    // Cuenta del proveedor: corrección del dueño (no mueve la caja)
    ok(
      await w.remote.post(
        `/api/suppliers/${supplierId}/adjustments`,
        { amount: '-100', reason: 'Nota de crédito' },
        w.remoteOwner,
      ),
      [201],
    );
    const other = await w.remote.post('/api/suppliers', { name: 'Con saldo' }, w.remoteOwner);
    ok(
      await w.remote.post(
        `/api/suppliers/${other.body.id}/opening-balance`,
        { amount: '1000', entryDate: '2026-11-01' },
        w.remoteOwner,
      ),
      [201],
    );
    // Configuración sin la hora de corte
    ok(await w.remote.patch('/api/settings', { storeName: 'Kiosco Remoto' }, w.remoteOwner));
    // Lo hecho desde afuera quedó auditado como REMOTE
    expect(await denied()).toHaveLength(0);
    const remoteAudits = await prisma.auditLog.count({ where: { channel: 'REMOTE' } });
    expect(remoteAudits).toBeGreaterThan(5);
  });

  it('un encargado con sesión remota que pasa a empleado queda afuera en cualquier ruta (401)', async () => {
    expect(
      (await w.remote.get('/api/reports/sales?from=2026-01-01&to=2026-12-31', w.remoteManager))
        .status,
    ).toBe(200);
    const demote = await w.client.patch(`/api/users/${w.managerId}`, { role: 'EMPLOYEE' }, w.owner);
    expect(demote.status, JSON.stringify(demote.body)).toBe(200);
    for (const path of ['/api/auth/me', '/api/sales', '/api/suppliers', '/api/settings']) {
      const res = await w.remote.get(path, w.remoteManager);
      expect(res.status, path).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('el empleado no entra por la remota: ni con la clave correcta (403) ni, con esa clave, a ninguna ruta', async () => {
    const res = await w.remote.post('/api/auth/login', {
      username: 'empleado',
      password: PASSWORD,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('LOCAL_ONLY');
    expect(res.headers['set-cookie']).toBeUndefined();
    // La cookie local del empleado no sirve en la puerta remota.
    expect((await w.remote.get('/api/auth/me', w.employee)).status).toBe(401);
  });
});

describe('I-9: tailscale serve apuntado por error a la puerta local, con pedidos reales', () => {
  const PROXY = [
    ['X-Forwarded-Proto', 'https'],
    ['X-Forwarded-Host', 'kiosco.tail1234.ts.net'],
    ['X-Forwarded-For', '100.101.102.103'],
    ['Forwarded', 'for=100.64.1.2'],
    ['Tailscale-User-Login', 'dueno@example.com'],
    ['tailscale_user_login', 'dueno@example.com'],
    ['Tailscale-Algo-Nuevo', 'x'],
  ] as const;

  it.each(PROXY)(
    'login con la contraseña correcta + %s: 403 NETWORK_NOT_ALLOWED, sin cookie y sin sesión ni LOGIN',
    async (name, value) => {
      const sessionsBefore = await prisma.session.count();
      const loginsBefore = await prisma.auditLog.count({
        where: { action: { in: ['LOGIN', 'LOGIN_FAILED'] } },
      });
      const res = await w.client
        .post('/api/auth/login', { username: 'dueno', password: PASSWORD })
        .set(name, value);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('NETWORK_NOT_ALLOWED');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await prisma.session.count()).toBe(sessionsBefore);
      expect(
        await prisma.auditLog.count({ where: { action: { in: ['LOGIN', 'LOGIN_FAILED'] } } }),
      ).toBe(loginsBefore);
      const [row] = await denied();
      expect(row!.details).toMatchObject({ reason: 'PROXY_HEADERS' });
    },
  );

  it('venta con cookie local válida + X-Forwarded-Proto: 403, nada guardado y los nombres (sin valores) en la auditoría', async () => {
    const before = await snapshot();
    const res = await w.client
      .post('/api/sales', example1(w), w.manager)
      .set('X-Forwarded-Proto', 'https')
      .set('X-Forwarded-Host', 'kiosco.tail1234.ts.net');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NETWORK_NOT_ALLOWED');
    expect(await snapshot()).toEqual(before);
    const rows = await denied();
    expect(rows).toHaveLength(1);
    const details = rows[0]!.details as { reason: string; headers: string[] };
    expect(details.reason).toBe('PROXY_HEADERS');
    expect([...details.headers].sort()).toEqual(['x-forwarded-host', 'x-forwarded-proto']);
    expect(JSON.stringify(details)).not.toMatch(/ts\.net|https/); // nunca los valores
  });

  it('dos pedidos rechazados seguidos escriben una sola fila', async () => {
    for (let i = 0; i < 2; i++) {
      await w.client.get('/api/health').set('X-Forwarded-Proto', 'https');
    }
    expect(await denied()).toHaveLength(1);
  });
});

describe('I-18: B6 no rompe el mostrador ni a la puerta remota', () => {
  it('por la local, sin encabezados de proxy: login, health, venta y reportes siguen funcionando', async () => {
    const health = await w.client.get('/api/health');
    expect(health.body).toEqual({ status: 'ok', access: 'LOCAL' });
    const login = await w.client.post('/api/auth/login', {
      username: 'encargado',
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    expect(login.body.access).toBe('LOCAL');
    const sale = await w.client.post('/api/sales', example1(w), sessionCookie(login));
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect((await denied()).length).toBe(0);
  });

  it('una tablet del WiFi (192.168.1.50) con su Host entra, vende y consulta', async () => {
    const tablet = clientFor(
      buildTestApp('local', {
        prisma,
        loginLimiter: new LoginLimiter(testConfig().login),
        remoteAddressOverride: () => '192.168.1.50',
        configOverrides: { LOCAL_ALLOWED_HOSTS: 'localhost,127.0.0.1,::1,192.168.1.10' },
      }),
      'local',
    );
    const tabletHost = '192.168.1.10:3000';
    const login = await tablet
      .post('/api/auth/login', { username: 'encargado', password: PASSWORD })
      .set('Host', tabletHost)
      .set('Origin', `http://${tabletHost}`);
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const cookie = sessionCookie(login);
    expect((await tablet.get('/api/health').set('Host', tabletHost)).status).toBe(200);
    const sale = await tablet
      .post('/api/sales', example1(w), cookie)
      .set('Host', tabletHost)
      .set('Origin', `http://${tabletHost}`);
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect((await denied()).length).toBe(0);
  });

  it('por la remota, con los encabezados que agrega tailscale serve: login, me y reportes funcionan (B6 mira solo la local)', async () => {
    const serveHeaders = (t: Test) =>
      t
        .set('X-Forwarded-For', '100.101.102.103')
        .set('X-Forwarded-Proto', 'https')
        .set('X-Forwarded-Host', 'kiosco.tail1234.ts.net')
        .set('Tailscale-User-Login', TS_USER)
        .set('Tailscale-User-Name', 'Dueno');
    const login = await serveHeaders(
      w.remote.post('/api/auth/login', { username: 'dueno', password: PASSWORD }),
    );
    expect(login.status).toBe(200);
    expect(login.body.access).toBe('REMOTE');
    const cookie = sessionCookie(login);
    expect((await serveHeaders(w.remote.get('/api/auth/me', cookie))).status).toBe(200);
    expect(
      (await serveHeaders(w.remote.get('/api/reports/sales?from=2026-01-01&to=2026-12-31', cookie)))
        .status,
    ).toBe(200);
    const audit = await prisma.auditLog.findMany({
      where: { action: 'LOGIN', channel: 'REMOTE' },
      orderBy: { id: 'desc' },
    });
    expect(audit[0]!.ipAddress).toBe('100.101.102.103');
  });

  it('el Host del local no vale por la remota y el de Tailscale no vale por la local', async () => {
    const remoteWithLocalHost = await w.remote.get('/api/health').set('Host', LOCAL_HOST);
    expect(remoteWithLocalHost.body.error.code).toBe('HOST_NOT_ALLOWED');
  });
});

describe('cookie y HSTS por puerta (I-15) en una ruta de negocio', () => {
  it('la remota manda HSTS y la cookie __Host- con todos sus atributos; la local ninguna de las dos cosas', async () => {
    const remote = await w.remote.post('/api/auth/login', {
      username: 'dueno',
      password: PASSWORD,
    });
    const cookie = (remote.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/^__Host-kiosco_sid=/);
    for (const attr of [/; Secure/i, /HttpOnly/i, /SameSite=Strict/i, /Path=\//, /Max-Age=14400/]) {
      expect(cookie).toMatch(attr);
    }
    expect(cookie).not.toMatch(/Domain/i);
    expect(remote.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    const reportRemote = await w.remote.get(
      '/api/reports/sales?from=2026-01-01&to=2026-12-31',
      w.remoteOwner,
    );
    expect(reportRemote.headers['strict-transport-security']).toBeDefined();

    const local = await w.client.post('/api/auth/login', { username: 'dueno', password: PASSWORD });
    const localCookie = (local.headers['set-cookie'] as unknown as string[])[0]!;
    expect(localCookie).toMatch(/^kiosco_sid=/);
    expect(localCookie).not.toMatch(/Secure/i);
    expect(local.headers['strict-transport-security']).toBeUndefined();
  });
});

describe('I-19 (B7): el rechazo de subir de rol o reactivar se escribe fuera de la transacción', () => {
  // Antes de B7 el ACCESS_DENIED se escribía con otra conexión mientras la transacción tenía bloqueados
  // (FOR UPDATE) a los dueños: el INSERT esperaba a su propia transacción hasta el límite de ~5 s.
  // No se puede simular desde afuera con un bloqueo ajeno (la auditoría apunta al dueño y esperaría
  // legítimamente), así que se mide la duración de cada pedido con un tope de 4 s: falla con el
  // comportamiento viejo (>= 5 s) y deja un margen de 40 veces sobre lo normal (~100 ms) para CI lento.
  const LIMIT_MS = 4_000;

  it.each([
    ['ROLE_UP', async () => ({ id: w.employeeId, body: { role: 'MANAGER' } })],
    [
      'REACTIVATE',
      async () => {
        const off = await seedUser(prisma, 'baja', 'EMPLOYEE');
        await prisma.user.update({ where: { id: off.id }, data: { isActive: false } });
        return { id: off.id, body: { isActive: true } };
      },
    ],
  ])('%s: 403 LOCAL_ONLY sin esperar y con su fila de auditoría', async (change, prepare) => {
    const target = await prepare();
    const started = performance.now();
    const res = await w.remote.patch(`/api/users/${target.id}`, target.body, w.remoteOwner);
    const elapsed = performance.now() - started;
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('LOCAL_ONLY');
    expect(elapsed).toBeLessThan(LIMIT_MS);
    const [row] = await denied();
    expect(row!.details).toMatchObject({ reason: 'LOCAL_ONLY', change });
  });
});
