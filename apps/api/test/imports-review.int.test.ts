// Hallazgos del code-review de QA de la Etapa 8 sobre la importación de productos (puntos 1 a 4).
// Cada prueba se escribió ANTES del arreglo y falló sin él.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LoginLimiter } from '../src/modules/auth/login-limiter';
import type { PrismaClient } from '../src/generated/client';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { PASSWORD, setupWorld, type World } from './catalog-helpers';
import { LOCAL_HOST, buildTestApp, testConfig } from './helpers';
import { seedImportCatalog } from './import-catalog';
import { HEADER_ROW, makeXlsx, type TestCell } from './import-fixtures';

const prisma = createTestPrisma();
let w: World;

beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupWorld(prisma);
  await seedImportCatalog(prisma);
});
afterAll(() => prisma.$disconnect());

type AppOf = ReturnType<typeof buildTestApp>;
const appWith = (db: unknown): AppOf =>
  buildTestApp('local', {
    prisma: db as PrismaClient,
    loginLimiter: new LoginLimiter(testConfig().login),
  });

function post(app: AppOf, path: string, file: Buffer, payload?: unknown) {
  const t = request(app)
    .post(path)
    .set('Host', LOCAL_HOST)
    .set('Cookie', w.owner)
    .set('X-Kiosco', '1')
    .set('Origin', `http://${LOCAL_HOST}`);
  if (payload !== undefined) t.field('payload', JSON.stringify(payload));
  return t.attach('file', file, 'productos.xlsx');
}
const previewOf = async (app: AppOf, file: Buffer) =>
  (await post(app, '/api/product-imports/preview', file)).body.previewHash as string;
const confirmOf = (app: AppOf, file: Buffer, hash: string, extra: Record<string, unknown> = {}) =>
  post(app, '/api/product-imports', file, {
    previewHash: hash,
    clientRequestId: randomUUID(),
    newCategoryMargins: [],
    ...extra,
  });

/** Dos productos nuevos (uno con stock inicial), en una categoría que ya existe. */
const twoNew = (): TestCell[][] => [
  ['7790000000001', 'Alfa', 'Bebidas', 'Gaseosas', 'Unidad', 21, 100, 200, null, 1, null, 5],
  ['7790000000002', 'Beta', 'Bebidas', 'Gaseosas', 'Unidad', 21, 100, 200, null, 1, null, 9],
];

/** Un cliente de Prisma que deja pasar todo, salvo lo que se le pida pisar. */
function wrapPrisma(over: {
  auditFindFirst?: (real: () => Promise<unknown>, n: number) => Promise<unknown>;
  txWrap?: (tx: Record<string, unknown>) => Record<string, unknown>;
}): unknown {
  let findCalls = 0;
  const wrapDelegate = (target: object, overrides: Record<string, unknown>) =>
    new Proxy(target, {
      get: (t, p) => (p in overrides ? overrides[p as string] : bind(Reflect.get(t, p, t), t)),
    });
  const bind = (v: unknown, t: object) =>
    typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
  return new Proxy(prisma, {
    get(t, p) {
      if (p === 'auditLog' && over.auditFindFirst) {
        const real = t.auditLog;
        return wrapDelegate(real, {
          findFirst: (args: unknown) => {
            findCalls += 1;
            return over.auditFindFirst!(() => real.findFirst(args as never), findCalls);
          },
        });
      }
      if (p === '$transaction' && over.txWrap) {
        return (fn: (tx: never) => Promise<unknown>, opts: unknown) =>
          t.$transaction((tx) => fn(over.txWrap!(tx as never) as never), opts as never);
      }
      return bind(Reflect.get(t, p, t), t);
    },
  });
}

describe('hallazgo 1: el reintento con el mismo id mientras el primero termina', () => {
  it('si la búsqueda del reintento se hizo ANTES de que el primero guardara, igual da 200 isReplay (no 409)', async () => {
    const file = await makeXlsx([...twoNew()]);
    const hash = await previewOf(appWith(prisma), file);
    const id = randomUUID();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // Solo se demora la primera búsqueda de la primera llamada; el resto pasa directo.
    let first = true;
    const slow = appWith(
      wrapPrisma({
        auditFindFirst: async (real) => {
          const out = await real();
          if (first) {
            first = false;
            await gate; // el reintento ya miró, y no había nada
          }
          return out;
        },
      }),
    );
    const retry = confirmOf(slow, file, hash, { clientRequestId: id }).then((r) => r);
    await new Promise((r) => setTimeout(r, 300));
    const original = await confirmOf(appWith(prisma), file, hash, { clientRequestId: id });
    expect(original.status).toBe(201);
    release();
    const second = await retry;
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.isReplay).toBe(true);
    expect(second.body.auditLogId).toBe(original.body.auditLogId);
    expect(await prisma.product.count({ where: { name: 'Alfa' } })).toBe(1);
  });
});

describe('hallazgo 2: el stock inicial va al producto correcto aunque RETURNING venga en otro orden', () => {
  it('con las filas devueltas al revés, cada producto conserva su stock y su movimiento', async () => {
    const file = await makeXlsx([...twoNew()]);
    const hash = await previewOf(appWith(prisma), file);
    const reversing = appWith(
      wrapPrisma({
        txWrap: (tx) =>
          new Proxy(tx, {
            get(t, p) {
              if (p === 'product') {
                const real = t.product as PrismaClient['product'];
                return new Proxy(real, {
                  get: (pt, pp) =>
                    pp === 'createManyAndReturn'
                      ? async (args: never) => [...(await real.createManyAndReturn(args))].reverse()
                      : Reflect.get(pt, pp, pt),
                });
              }
              return Reflect.get(t, p, t);
            },
          }),
      }),
    );
    const res = await confirmOf(reversing, file, hash);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const alfa = await prisma.product.findFirstOrThrow({ where: { name: 'Alfa' } });
    const beta = await prisma.product.findFirstOrThrow({ where: { name: 'Beta' } });
    const byId = new Map(
      (res.body.createdProducts as { productId: number; name: string }[]).map((c) => [
        c.productId,
        c.name,
      ]),
    );
    expect(byId.get(alfa.id)).toBe('Alfa');
    expect(byId.get(beta.id)).toBe('Beta');
    const mAlfa = await prisma.stockMovement.findFirstOrThrow({ where: { productId: alfa.id } });
    const mBeta = await prisma.stockMovement.findFirstOrThrow({ where: { productId: beta.id } });
    expect(mAlfa.quantity.toFixed(0)).toBe('5');
    expect(mBeta.quantity.toFixed(0)).toBe('9');
    expect(alfa.stockQuantity.toFixed(0)).toBe('5');
    expect(beta.stockQuantity.toFixed(0)).toBe('9');
  });
});

describe('hallazgo 3: no toda violación de unicidad es "la vista previa quedó vieja"', () => {
  it('un choque que no cambia la huella (nombre que la base considera repetido) no invita a repetir lo mismo', async () => {
    // Una categoría existente que el plan no ve como repetida de la nueva, pero la base sí: se simula
    // haciendo fallar la creación del producto con un choque de unicidad aunque la planilla no cambió.
    const file = await makeXlsx([...twoNew()]);
    const hash = await previewOf(appWith(prisma), file);
    const failing = appWith(
      wrapPrisma({
        txWrap: (tx) =>
          new Proxy(tx, {
            get(t, p) {
              if (p === 'product') {
                const real = t.product as PrismaClient['product'];
                return new Proxy(real, {
                  get: (pt, pp) =>
                    pp === 'createManyAndReturn'
                      ? async () => {
                          throw Object.assign(new Error('Unique constraint failed'), {
                            code: 'P2002',
                          });
                        }
                      : Reflect.get(pt, pp, pt),
                });
              }
              return Reflect.get(t, p, t);
            },
          }),
      }),
    );
    const res = await confirmOf(failing, file, hash);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.body.error.message).toMatch(/mismo resultado/);
    expect(await prisma.product.count({ where: { name: 'Alfa' } })).toBe(0);
  });

  it('un choque real porque otro usuario creó el mismo código entre medio sigue siendo "vista previa vieja"', async () => {
    const file = await makeXlsx([...twoNew()]);
    const hash = await previewOf(appWith(prisma), file);
    await prisma.product.create({
      data: {
        name: 'Otro',
        barcode: '7790000000001',
        saleUnit: 'UNIT',
        vatRatePercent: '21',
        netCostPrice: '1.00',
        costPrice: '1.21',
        salePrice: '2.00',
        minStock: '0',
        stockQuantity: '0',
        subcategoryId: (await prisma.subcategory.findFirstOrThrow()).id,
      },
    });
    const res = await confirmOf(appWith(prisma), file, hash);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IMPORT_PREVIEW_OUTDATED');
  });
});

describe('hallazgo 4: dos márgenes para la misma categoría nueva', () => {
  it('"Quesos" y "quesos" con márgenes distintos es 400, no se pisan en silencio', async () => {
    const file = await makeXlsx([
      ['7790000000003', 'Queso', 'Quesos', 'Cremosos', 'Unidad', 21, 100, 200, null, 1, null, 1],
    ]);
    const hash = await previewOf(appWith(prisma), file);
    const res = await confirmOf(appWith(prisma), file, hash, {
      newCategoryMargins: [
        { name: 'Quesos', marginPercent: '35' },
        { name: ' quesos ', marginPercent: '50' },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await prisma.category.count({ where: { name: 'Quesos' } })).toBe(0);
  });
});

void HEADER_ROW;
void PASSWORD;
