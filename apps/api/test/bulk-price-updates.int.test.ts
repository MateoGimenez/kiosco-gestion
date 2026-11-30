// Etapa 6: aumentos masivos (docs/api/precios.md secciones 4 a 7 y 10; ADR 007).
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bulkPriceLimits } from '../src/modules/pricing/bulk.service';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { COST_KEYS, findKeys } from './catalog-helpers';
import { setupPricingWorld, type PricingWorld } from './pricing-helpers';

const prisma = createTestPrisma();
let w: PricingWorld;

beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupPricingWorld(prisma);
});
afterEach(() => {
  bulkPriceLimits.maxProducts = 2000;
});
afterAll(() => prisma.$disconnect());

const previewUrl = (q: Record<string, string | number>) =>
  `/api/bulk-price-updates/preview?${new URLSearchParams(
    Object.entries(q).map(([k, v]): [string, string] => [k, String(v)]),
  ).toString()}`;
const preview = (q: Record<string, string | number>, cookie = w.manager) =>
  w.client.get(previewUrl(q), cookie);
const ex1 = () => ({ scope: 'SUPPLIER', supplierId: w.supplier3, target: 'COST', percent: '10' });
const ex2 = () => ({
  scope: 'CATEGORY',
  categoryId: w.golosinas,
  target: 'SALE_PRICE',
  percent: '10',
});
const confirm = (body: Record<string, unknown>, cookie = w.manager) =>
  w.client.post('/api/bulk-price-updates', body, cookie);
/** Vista previa + confirmación con la huella que devolvió. */
async function applyBody(q: Record<string, string | number>, extra: Record<string, unknown> = {}) {
  const res = await preview(q);
  expect(res.status).toBe(200);
  return {
    ...q,
    clientRequestId: randomUUID(),
    previewHash: res.body.previewHash as string,
    ...extra,
  };
}
const product = (id: number) => prisma.product.findUniqueOrThrow({ where: { id } });
const snapshot = async () => ({
  products: await prisma.product.findMany({ orderBy: { id: 'asc' } }),
  changes: await prisma.priceChange.count(),
  bulks: await prisma.bulkPriceUpdate.count(),
  audits: await prisma.auditLog.count(),
});
const price = async (id: number) => (await product(id)).salePrice.toFixed(2);

describe('permisos', () => {
  it('el empleado recibe 403 en las 6 rutas, sin costos en la respuesta', async () => {
    const responses = [
      await w.client.get(previewUrl(ex1()), w.employee),
      await w.client.post(
        '/api/bulk-price-updates',
        { ...ex1(), clientRequestId: randomUUID(), previewHash: 'a'.repeat(64) },
        w.employee,
      ),
      await w.client.get('/api/bulk-price-updates', w.employee),
      await w.client.get('/api/bulk-price-updates/1', w.employee),
      await w.client.post(
        '/api/purchases/1/price-updates',
        { items: [{ productId: 1, mode: 'MANUAL', salePrice: '1' }] },
        w.employee,
      ),
      await w.client.get(`/api/products/${w.p.A}/price-changes`, w.employee),
    ];
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(findKeys(res.body, [...COST_KEYS, 'previewHash', 'items'])).toEqual([]);
    }
  });

  it('el rol se mira antes que la validación: el empleado con un cuerpo roto también recibe 403', async () => {
    expect((await w.client.post('/api/bulk-price-updates', {}, w.employee)).status).toBe(403);
  });

  it('sin sesión, 401', async () => {
    expect((await w.client.get(previewUrl(ex1()))).status).toBe(401);
  });

  it('encargado y dueño pueden, también desde afuera (ADR 003)', async () => {
    expect((await preview(ex1(), w.owner)).status).toBe(200);
    expect((await w.remote.get(previewUrl(ex1()), w.remoteManager)).status).toBe(200);
    const body = await applyBody(ex1());
    const res = await w.remote.post('/api/bulk-price-updates', body, w.remoteManager);
    expect(res.status).toBe(201);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BULK_PRICE_UPDATE' },
    });
    expect(audit.channel).toBe('REMOTE');
  });
});

describe('validación (400)', () => {
  it.each(['0', '-5', '100.01', '150', '10.555', 'abc'])(
    'porcentaje %s en la vista previa',
    async (percent) => {
      expect((await preview({ ...ex1(), percent })).status).toBe(400);
    },
  );

  it.each(['0', '-5', '100.01', '150'])('porcentaje %s en la confirmación', async (percent) => {
    const body = await applyBody(ex1());
    const res = await confirm({ ...body, percent });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('un precio, un costo o una lista de productos en el cuerpo → 400', async () => {
    const body = await applyBody(ex1());
    for (const extra of [{ salePrice: '1' }, { netCostPrice: '1' }, { items: [] }, { after: {} }]) {
      expect((await confirm({ ...body, ...extra })).status).toBe(400);
    }
  });

  it('excludedProductIds en la vista previa → 400; repetidos → 400', async () => {
    expect((await preview({ ...ex1(), excludedProductIds: w.p.D })).status).toBe(400);
    const body = await applyBody(ex1());
    expect((await confirm({ ...body, excludedProductIds: [w.p.D, w.p.D] })).status).toBe(400);
  });

  it('subcategoryId con scope SUPPLIER, o supplierId con CATEGORY → 400', async () => {
    expect((await preview({ ...ex1(), subcategoryId: w.caramelos })).status).toBe(400);
    expect((await preview({ ...ex2(), supplierId: w.supplier3 })).status).toBe(400);
  });

  it('percent 100 → 200 (G pasa a 2.000)', async () => {
    const res = await preview({ ...ex2(), percent: '100' });
    expect(res.status).toBe(200);
    const g = res.body.items.find((i: { productId: number }) => i.productId === w.p.G);
    expect(g.after.salePrice).toBe('2000.00');
  });
});

describe('vista previa', () => {
  it('ejemplo 1: A, B, C y D, con E saltado y F, G y "Varios" fuera', async () => {
    const res = await preview(ex1());
    expect(res.status).toBe(200);
    const b = res.body;
    expect(b).toMatchObject({
      scope: 'SUPPLIER',
      supplier: { id: w.supplier3, name: 'Distribuidora Sur', isActive: true },
      category: null,
      subcategory: null,
      target: 'COST',
      percent: '10.00',
      priceRoundingStep: '10.00',
      affectedCount: 4,
      keepsPriceCount: 1,
      belowCostCount: 0,
    });
    expect(b.previewHash).toMatch(/^[0-9a-f]{64}$/);
    // Orden por nombre.
    expect(b.items.map((i: { productId: number }) => i.productId)).toEqual([
      w.p.B, // Alfajor triple
      w.p.C, // Caramelos masticables
      w.p.D, // Chicle importado
      w.p.A, // Chocolate Águila
    ]);
    const byId = Object.fromEntries(b.items.map((i: { productId: number }) => [i.productId, i]));
    expect(byId[w.p.A]).toMatchObject({
      marginSource: 'SUBCATEGORY',
      effectiveMarginPercent: '50.00',
      before: { netCostPrice: '1000.00', costPrice: '1210.00', salePrice: '1820.00' },
      after: { netCostPrice: '1100.00', costPrice: '1331.00', salePrice: '2000.00' },
      suggestedPrice: '2000.00',
      keepsPrice: false,
      realMarginPercentAfter: '50.26',
      isBelowCost: false,
    });
    expect(byId[w.p.B]).toMatchObject({
      marginSource: 'PRODUCT',
      after: { netCostPrice: '550.00', costPrice: '665.50', salePrice: '870.00' },
      realMarginPercentBefore: '30.58',
      realMarginPercentAfter: '30.73',
      salePriceChangePercent: '10.13',
    });
    expect(byId[w.p.C]).toMatchObject({
      marginSource: 'CATEGORY',
      after: { salePrice: '1870.00' },
      realMarginPercentAfter: '40.50',
    });
    expect(byId[w.p.D]).toMatchObject({
      keepsPrice: true,
      suggestedPrice: '1870.00',
      after: { netCostPrice: '1100.00', costPrice: '1331.00', salePrice: '2500.00' },
      salePriceChangePercent: '0.00',
      realMarginPercentAfter: '87.83',
    });
    expect(b.skipped).toEqual([{ productId: w.p.E, name: 'Bombón sin costo', reason: 'NO_COST' }]);
  });

  it('no cambia nada: ni productos, ni cambios de precio, ni aumentos, ni auditoría', async () => {
    const before = await snapshot();
    expect((await preview(ex1())).status).toBe(200);
    expect((await preview(ex2())).status).toBe(200);
    expect(await snapshot()).toEqual(before);
  });

  it('es determinista: la misma huella dos veces; cambia con otro alcance', async () => {
    const h1 = (await preview(ex1())).body.previewHash;
    expect((await preview(ex1())).body.previewHash).toBe(h1);
    expect((await preview({ ...ex1(), percent: '11' })).body.previewHash).not.toBe(h1);
  });

  it('"preview" no se toma como un id de /:id', async () => {
    expect((await preview(ex1())).status).toBe(200);
    expect((await w.client.get('/api/bulk-price-updates/preview', w.manager)).status).toBe(400);
  });

  it('referencias que no existen → 422', async () => {
    expect((await preview({ ...ex1(), supplierId: 9999 })).body.error.code).toBe(
      'SUPPLIER_NOT_FOUND',
    );
    expect((await preview({ ...ex2(), categoryId: 9999 })).body.error.code).toBe(
      'CATEGORY_NOT_FOUND',
    );
    const notFound = await preview({ ...ex2(), subcategoryId: 9999 });
    expect(notFound.status).toBe(422);
    expect(notFound.body.error.code).toBe('SUBCATEGORY_NOT_FOUND');
    const other = await preview({ ...ex2(), subcategoryId: w.gaseosas });
    expect(other.status).toBe(422);
    expect(other.body.error.code).toBe('SUBCATEGORY_NOT_IN_CATEGORY');
  });

  it('ejemplo 2 (precio, categoría): 6 productos, G a pérdida; F y "Varios" no aparecen', async () => {
    const b = (await preview(ex2())).body;
    expect(b).toMatchObject({ affectedCount: 6, keepsPriceCount: 0, belowCostCount: 1 });
    const after = Object.fromEntries(
      b.items.map((i: { productId: number; after: { salePrice: string } }) => [
        i.productId,
        i.after.salePrice,
      ]),
    );
    expect(after).toEqual({
      [w.p.A]: '2010.00',
      [w.p.B]: '870.00',
      [w.p.C]: '1870.00',
      [w.p.D]: '2750.00',
      [w.p.E]: '330.00',
      [w.p.G]: '1100.00',
    });
    const g = b.items.find((i: { productId: number }) => i.productId === w.p.G);
    expect(g).toMatchObject({
      isBelowCost: true,
      realMarginPercentAfter: '-9.09',
      suggestedPrice: null,
    });
    expect(b.items.every((i: { keepsPrice: boolean }) => !i.keepsPrice)).toBe(true);
  });

  it('con subcategoría (Caramelos): solo C, D y G, con otra huella que la categoría entera', async () => {
    const all = (await preview(ex2())).body;
    const sub = (await preview({ ...ex2(), subcategoryId: w.caramelos })).body;
    expect(sub.subcategory).toEqual({ id: w.caramelos, name: 'Caramelos' });
    expect(sub.affectedCount).toBe(3);
    expect(sub.belowCostCount).toBe(1);
    expect(sub.items.map((i: { productId: number }) => i.productId).sort()).toEqual(
      [w.p.C, w.p.D, w.p.G].sort(),
    );
    expect(sub.previewHash).not.toBe(all.previewHash);
  });

  it('un proveedor desactivado se puede usar como filtro', async () => {
    await prisma.supplier.update({ where: { id: w.supplier4 }, data: { isActive: false } });
    const b = (await preview({ ...ex1(), supplierId: w.supplier4 })).body;
    expect(b.supplier).toMatchObject({ id: w.supplier4, isActive: false });
    expect(b.items.map((i: { productId: number }) => i.productId)).toEqual([w.p.G]);
  });

  it('más de 2000 productos → 422 con max (tope bajado en el test)', async () => {
    bulkPriceLimits.maxProducts = 3;
    const res = await preview(ex1());
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('BULK_UPDATE_TOO_MANY_PRODUCTS');
    expect(res.body.error.details).toEqual({ max: 3 });
  });

  it('un valor nuevo que no entra en 9 enteros → 422 con los productos', async () => {
    await prisma.product.update({ where: { id: w.p.A }, data: { salePrice: '900000000' } });
    const res = await preview({ ...ex2(), percent: '100' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('BULK_UPDATE_AMOUNT_OUT_OF_RANGE');
    expect(res.body.error.details.productIds).toEqual([w.p.A]);
  });

  it('el alcance sin productos activos da 200 con items vacío', async () => {
    const empty = await prisma.category.create({ data: { name: 'Vacía', marginPercent: '10' } });
    const res = await preview({
      scope: 'CATEGORY',
      categoryId: empty.id,
      target: 'COST',
      percent: '5',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], skipped: [], affectedCount: 0 });
  });
});

describe('confirmar', () => {
  it('ejemplo 1: coincide con la vista previa, crea 4 PriceChange, 1 aumento y 1 auditoría', async () => {
    const pre = (await preview(ex1())).body;
    const res = await confirm({
      ...ex1(),
      clientRequestId: randomUUID(),
      previewHash: pre.previewHash,
    });
    expect(res.status).toBe(201);
    expect(res.body.isReplay).toBe(false);
    const bulk = res.body.bulkPriceUpdate;
    expect(bulk).toMatchObject({
      scope: 'SUPPLIER',
      supplier: { id: w.supplier3, name: 'Distribuidora Sur' },
      category: null,
      subcategory: null,
      target: 'COST',
      percent: '10.00',
      priceRoundingStep: '10.00',
      productsAffected: 4,
      productsExcluded: 0,
    });
    expect(bulk.items).toHaveLength(4);

    // Los productos quedan con el `after` de la vista previa.
    for (const item of pre.items) {
      const p = await product(item.productId);
      expect(p.netCostPrice.toFixed(2)).toBe(item.after.netCostPrice);
      expect(p.costPrice.toFixed(2)).toBe(item.after.costPrice);
      expect(p.salePrice.toFixed(2)).toBe(item.after.salePrice);
    }
    // H-72 a: D conserva su precio a mano; el margen propio de B no cambia.
    const d = await product(w.p.D);
    expect(d.salePrice.toFixed(2)).toBe('2500.00');
    expect(d.netCostPrice.toFixed(2)).toBe('1100.00');
    expect((await product(w.p.B)).marginPercent?.toFixed(2)).toBe('30.00');
    // E, F, G y "Varios" no se tocan.
    expect(await price(w.p.E)).toBe('300.00');
    expect(await price(w.p.F)).toBe('1820.00');
    expect(await price(w.p.G)).toBe('1000.00');
    expect((await product(w.p.F)).netCostPrice.toFixed(2)).toBe('1000.00');

    const changes = await prisma.priceChange.findMany({ orderBy: { productId: 'asc' } });
    expect(changes).toHaveLength(4);
    expect(
      changes.every((c) => c.source === 'BULK_UPDATE' && c.bulkPriceUpdateId === bulk.id),
    ).toBe(true);
    expect(changes.every((c) => c.userId === w.managerId)).toBe(true);
    const dChange = changes.find((c) => c.productId === w.p.D)!;
    expect(dChange.oldSalePrice.toFixed(2)).toBe('2500.00');
    expect(dChange.newSalePrice.toFixed(2)).toBe('2500.00');
    expect(dChange.newNetCostPrice.toFixed(2)).toBe('1100.00');
    const bChange = changes.find((c) => c.productId === w.p.B)!;
    expect(bChange.oldMarginPercent?.toFixed(2)).toBe('30.00');
    expect(bChange.newMarginPercent?.toFixed(2)).toBe('30.00');

    expect(await prisma.bulkPriceUpdate.count()).toBe(1);
    const stored = await prisma.bulkPriceUpdate.findFirstOrThrow();
    expect(stored.previewHash).toBe(pre.previewHash);
    expect(stored.requestHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(res.body)).not.toContain(stored.requestHash);

    const audits = await prisma.auditLog.findMany({ where: { action: 'BULK_PRICE_UPDATE' } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      entityType: 'BulkPriceUpdate',
      entityId: String(bulk.id),
      userId: w.managerId,
    });
    expect(audits[0]!.details).toMatchObject({
      scope: 'SUPPLIER',
      supplierId: w.supplier3,
      categoryId: null,
      subcategoryId: null,
      target: 'COST',
      percent: '10.00',
      priceRoundingStep: '10.00',
      productsAffected: 4,
      productsExcluded: 0,
      excludedProductIds: [],
      keepsPriceProductIds: [w.p.D],
      belowCostProductIds: [],
      confirmedBelowCost: false,
      previewHash: pre.previewHash,
    });
  });

  it('una venta ya hecha no cambia: el aumento solo toca productos', async () => {
    // La foto del precio vive en SaleItem; acá se comprueba que ninguna otra tabla de dinero se toca.
    const before = await prisma.sale.count();
    await confirm(await applyBody(ex1()));
    expect(await prisma.sale.count()).toBe(before);
  });

  it('destildar (H-74 c): D queda exactamente como estaba, con la misma huella', async () => {
    const body = await applyBody(ex1(), { excludedProductIds: [w.p.D] });
    const res = await confirm(body);
    expect(res.status).toBe(201);
    expect(res.body.bulkPriceUpdate).toMatchObject({ productsAffected: 3, productsExcluded: 1 });
    expect(
      res.body.bulkPriceUpdate.items.map((i: { productId: number }) => i.productId).sort(),
    ).toEqual([w.p.A, w.p.B, w.p.C].sort());
    const d = await product(w.p.D);
    expect([d.netCostPrice.toFixed(2), d.costPrice.toFixed(2), d.salePrice.toFixed(2)]).toEqual([
      '1000.00',
      '1210.00',
      '2500.00',
    ]);
    expect(await prisma.priceChange.count({ where: { productId: w.p.D } })).toBe(0);
    expect(await prisma.priceChange.count()).toBe(3);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BULK_PRICE_UPDATE' },
    });
    expect(audit.details).toMatchObject({
      excludedProductIds: [w.p.D],
      keepsPriceProductIds: [],
      productsAffected: 3,
      productsExcluded: 1,
    });
    // El detalle no lista al destildado y la lista muestra "N sin tildar".
    const detail = await w.client.get(
      `/api/bulk-price-updates/${res.body.bulkPriceUpdate.id}`,
      w.manager,
    );
    expect(detail.body.items).toHaveLength(3);
    expect(detail.body.productsExcluded).toBe(1);
  });

  it('exclusiones que no valen → 422 con los ids que fallan y no cambia nada', async () => {
    const cases: [number[], number[]][] = [
      [[w.p.E], [w.p.E]], // está en skipped
      [[w.p.F], [w.p.F]], // desactivado
      [[w.p.G], [w.p.G]], // de otro proveedor
      [[9999], [9999]], // no existe
      [[w.p.D, w.p.G], [w.p.G]],
      [[w.p.misc], [w.p.misc]],
    ];
    const before = await snapshot();
    for (const [excludedProductIds, failing] of cases) {
      const res = await confirm(await applyBody(ex1(), { excludedProductIds }));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('BULK_UPDATE_EXCLUDED_NOT_IN_SCOPE');
      expect(res.body.error.details.productIds).toEqual(failing);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('ids de destildados ordenados de menor a mayor en el error', async () => {
    const res = await confirm(await applyBody(ex1(), { excludedProductIds: [9999, w.p.F, w.p.G] }));
    expect(res.body.error.details.productIds).toEqual([w.p.F, w.p.G, 9999].sort((a, b) => a - b));
  });

  it('destildar todos → 422 BULK_UPDATE_NO_PRODUCTS', async () => {
    const all = [w.p.A, w.p.B, w.p.C, w.p.D];
    const res = await confirm(await applyBody(ex1(), { excludedProductIds: all }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('BULK_UPDATE_NO_PRODUCTS');
    expect(await prisma.bulkPriceUpdate.count()).toBe(0);
  });

  it('una vista previa vacía no se puede confirmar', async () => {
    const empty = await prisma.category.create({ data: { name: 'Vacía', marginPercent: '10' } });
    const res = await confirm(
      await applyBody({ scope: 'CATEGORY', categoryId: empty.id, target: 'COST', percent: '5' }),
    );
    expect(res.body.error.code).toBe('BULK_UPDATE_NO_PRODUCTS');
  });

  it('ejemplo 2: G a pérdida sin confirmar → 422 con la lista y nada cambia; con confirmBelowCost → 201', async () => {
    const before = await snapshot();
    const res = await confirm(await applyBody(ex2()));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PRICE_BELOW_COST');
    expect(res.body.error.details.items).toEqual([
      {
        productId: w.p.G,
        name: 'Gomitas',
        salePrice: '1100.00',
        costPrice: '1210.00',
        realMarginPercent: '-9.09',
      },
    ]);
    expect(await snapshot()).toEqual(before);

    const ok = await confirm(await applyBody(ex2(), { confirmBelowCost: true }));
    expect(ok.status).toBe(201);
    expect(await price(w.p.G)).toBe('1100.00');
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BULK_PRICE_UPDATE' },
    });
    expect(audit.details).toMatchObject({ belowCostProductIds: [w.p.G], confirmedBelowCost: true });
  });

  it('destildar el que queda a pérdida: se confirma sin confirmBelowCost y G sigue en 1.000', async () => {
    const res = await confirm(await applyBody(ex2(), { excludedProductIds: [w.p.G] }));
    expect(res.status).toBe(201);
    expect(res.body.bulkPriceUpdate).toMatchObject({ productsAffected: 5, productsExcluded: 1 });
    expect(await price(w.p.G)).toBe('1000.00');
    expect(await price(w.p.A)).toBe('2010.00');
    expect((await product(w.p.A)).netCostPrice.toFixed(2)).toBe('1000.00'); // sobre precio: costos igual
  });

  it('con subcategoría: se guarda subcategoryId en el aumento y en la auditoría', async () => {
    const q = { ...ex2(), subcategoryId: w.caramelos };
    const res = await confirm(await applyBody(q, { confirmBelowCost: true }));
    expect(res.status).toBe(201);
    expect(res.body.bulkPriceUpdate.subcategory).toEqual({ id: w.caramelos, name: 'Caramelos' });
    expect(await price(w.p.A)).toBe('1820.00'); // Chocolates no entra
    const stored = await prisma.bulkPriceUpdate.findFirstOrThrow();
    expect(stored.subcategoryId).toBe(w.caramelos);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BULK_PRICE_UPDATE' },
    });
    expect(audit.details).toMatchObject({ categoryId: w.golosinas, subcategoryId: w.caramelos });
  });

  it('la huella de una subcategoría no sirve para confirmar la categoría entera → 409', async () => {
    const sub = await preview({ ...ex2(), subcategoryId: w.caramelos });
    const before = await snapshot();
    const res = await confirm({
      ...ex2(),
      clientRequestId: randomUUID(),
      previewHash: sub.body.previewHash,
      confirmBelowCost: true,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BULK_PREVIEW_OUTDATED');
    expect(await snapshot()).toEqual(before);
  });

  it('referencias que no existen al confirmar → 422', async () => {
    const body = await applyBody(ex1());
    expect((await confirm({ ...body, supplierId: 9999 })).body.error.code).toBe(
      'SUPPLIER_NOT_FOUND',
    );
    const cat = await applyBody(ex2());
    expect((await confirm({ ...cat, subcategoryId: w.gaseosas })).body.error.code).toBe(
      'SUBCATEGORY_NOT_IN_CATEGORY',
    );
  });

  it('un reintento con el mismo id y el mismo cuerpo → 200 isReplay, sin filas nuevas', async () => {
    const body = await applyBody(ex1(), { excludedProductIds: [w.p.D, w.p.C] });
    const first = await confirm(body);
    expect(first.status).toBe(201);
    const counts = await snapshot();
    const replay = await confirm({ ...body, excludedProductIds: [w.p.C, w.p.D] });
    expect(replay.status).toBe(200);
    expect(replay.body.isReplay).toBe(true);
    expect(replay.body.bulkPriceUpdate.id).toBe(first.body.bulkPriceUpdate.id);
    expect(replay.body.bulkPriceUpdate.items).toEqual(first.body.bulkPriceUpdate.items);
    expect(await snapshot()).toEqual(counts);
  });

  it('el mismo id con otros destildados u otro usuario → 409 BULK_UPDATE_REQUEST_ID_REUSED', async () => {
    const body = await applyBody(ex1(), { excludedProductIds: [w.p.D] });
    const first = await confirm(body);
    const other = await confirm({ ...body, excludedProductIds: [] });
    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe('BULK_UPDATE_REQUEST_ID_REUSED');
    expect(other.body.error.details.bulkPriceUpdateId).toBe(first.body.bulkPriceUpdate.id);
    expect(typeof other.body.error.details.createdAt).toBe('string');
    expect((await confirm(body, w.owner)).status).toBe(409);
  });

  it('un pedido rechazado no consume el clientRequestId', async () => {
    const body = await applyBody(ex2());
    expect((await confirm(body)).status).toBe(422); // pérdida sin confirmar
    expect((await confirm({ ...body, excludedProductIds: [w.p.G] })).status).toBe(201);
  });

  it('ejemplo 6: la huella desactualizada da 409 sin cambios parciales; nunca se aplica dos veces', async () => {
    const h1 = (await applyBody(ex1())).previewHash;
    // 2) alguien cambia el precio de A a mano.
    await prisma.product.update({ where: { id: w.p.A }, data: { salePrice: '1900' } });
    const before = await snapshot();
    const stale = await confirm({ ...ex1(), clientRequestId: randomUUID(), previewHash: h1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('BULK_PREVIEW_OUTDATED');
    expect(await snapshot()).toEqual(before);
    for (const id of [w.p.B, w.p.C, w.p.D]) {
      expect((await product(id)).netCostPrice.toFixed(2)).not.toBe('1100.00');
    }
    // 3) vista previa nueva: A pasa de 1.900 a 2.000.
    const fresh = await preview(ex1());
    const a = fresh.body.items.find((i: { productId: number }) => i.productId === w.p.A);
    expect(a.before.salePrice).toBe('1900.00');
    const body = { ...ex1(), clientRequestId: randomUUID(), previewHash: fresh.body.previewHash };
    expect((await confirm(body)).status).toBe(201);
    // 4) mismo pedido → replay; otro clientRequestId con la misma huella → 409.
    expect((await confirm(body)).body.isReplay).toBe(true);
    const again = await confirm({ ...body, clientRequestId: randomUUID() });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('BULK_PREVIEW_OUTDATED');
    expect(await prisma.bulkPriceUpdate.count()).toBe(1);
    expect(await prisma.priceChange.count()).toBe(4);
  });

  it.each([
    [
      'se desactiva C',
      () => prisma.product.update({ where: { id: w.p.C }, data: { isActive: false } }),
    ],
    [
      'se asigna otro producto al proveedor',
      () =>
        prisma.product.update({ where: { id: w.p.G }, data: { defaultSupplierId: w.supplier3 } }),
    ],
    [
      'se cambia el margen de Chocolates',
      () =>
        prisma.subcategory.update({ where: { id: w.chocolates }, data: { marginPercent: '55' } }),
    ],
    [
      'se cambia el paso de redondeo',
      () => prisma.setting.update({ where: { id: 1 }, data: { priceRoundingStep: '50' } }),
    ],
    [
      'se cambia el margen propio de un producto',
      () => prisma.product.update({ where: { id: w.p.D }, data: { marginPercent: '10' } }),
    ],
    [
      'se cambia el IVA de venta',
      () => prisma.product.update({ where: { id: w.p.A }, data: { vatRatePercent: '10.5' } }),
    ],
  ])('entre la vista previa y la confirmación %s → 409', async (_name, change) => {
    const body = await applyBody(ex1());
    await change();
    const before = await snapshot();
    const res = await confirm(body);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BULK_PREVIEW_OUTDATED');
    expect(await snapshot()).toEqual(before);
  });

  it('con un tope bajado, la confirmación también da 422 BULK_UPDATE_TOO_MANY_PRODUCTS', async () => {
    const body = await applyBody(ex1());
    bulkPriceLimits.maxProducts = 3;
    const res = await confirm(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('BULK_UPDATE_TOO_MANY_PRODUCTS');
    expect(res.body.error.details).toEqual({ max: 3 });
  });

  it('dos confirmaciones a la vez con distinto id: una gana y la otra recibe 409', async () => {
    const q = ex1();
    const hash = (await preview(q)).body.previewHash;
    const mk = () => confirm({ ...q, clientRequestId: randomUUID(), previewHash: hash });
    const [r1, r2] = await Promise.all([mk(), mk()]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect(await prisma.bulkPriceUpdate.count()).toBe(1);
    expect(await prisma.priceChange.count()).toBe(4);
  });

  it('dos confirmaciones a la vez con el MISMO id y cuerpo: una 201 y la otra 200 isReplay, sube una sola vez', async () => {
    const body = await applyBody(ex1());
    const [r1, r2] = await Promise.all([confirm(body), confirm(body)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 201]);
    const created = r1.status === 201 ? r1 : r2;
    const replay = r1.status === 200 ? r1 : r2;
    expect(created.body.isReplay).toBe(false);
    expect(replay.body.isReplay).toBe(true);
    expect(replay.body.bulkPriceUpdate.id).toBe(created.body.bulkPriceUpdate.id);
    expect(await prisma.bulkPriceUpdate.count()).toBe(1);
    expect(await prisma.priceChange.count()).toBe(4);
    expect(await price(w.p.A)).toBe('2000.00');
  });
});

describe('aumentos anteriores', () => {
  it('lista (más nuevo primero, con filtros) y detalle por nombre; 404 si no existe', async () => {
    const first = await confirm(await applyBody(ex1()));
    const second = await confirm(await applyBody(ex2(), { confirmBelowCost: true }));
    const list = await w.client.get('/api/bulk-price-updates', w.manager);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((i: { id: number }) => i.id)).toEqual([
      second.body.bulkPriceUpdate.id,
      first.body.bulkPriceUpdate.id,
    ]);
    expect(list.body.items[0]).not.toHaveProperty('items');
    expect(
      (await w.client.get('/api/bulk-price-updates?scope=SUPPLIER', w.manager)).body.total,
    ).toBe(1);
    expect(
      (await w.client.get(`/api/bulk-price-updates?categoryId=${w.golosinas}`, w.manager)).body
        .total,
    ).toBe(1);
    expect(
      (await w.client.get('/api/bulk-price-updates?from=2999-01-01', w.manager)).body.total,
    ).toBe(0);
    expect((await w.client.get('/api/bulk-price-updates?foo=1', w.manager)).status).toBe(400);

    const detail = await w.client.get(
      `/api/bulk-price-updates/${first.body.bulkPriceUpdate.id}`,
      w.owner,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.items.map((i: { productName: string }) => i.productName)).toEqual([
      'Alfajor triple',
      'Caramelos masticables',
      'Chicle importado',
      'Chocolate Águila 100 g',
    ]);
    expect(detail.body.items[0]).toMatchObject({
      before: { netCostPrice: '500.00', costPrice: '605.00', salePrice: '790.00' },
      after: { netCostPrice: '550.00', costPrice: '665.50', salePrice: '870.00' },
    });
    expect((await w.client.get('/api/bulk-price-updates/9999', w.manager)).status).toBe(404);
    expect((await w.client.get('/api/bulk-price-updates/abc', w.manager)).status).toBe(400);
  });
});
