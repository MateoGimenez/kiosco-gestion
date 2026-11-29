// Etapa 6, QA: huecos de precios.md 10 que los otros archivos solo cubrían en unitarios o a medias.
// Ejemplo 3 (8 % sobre costo, "Cómo probarlo" paso 1) y ejemplo 6 punto 6 (destildar + huella vieja).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { seedProduct } from './catalog-helpers';
import { setupPricingWorld, type PricingWorld } from './pricing-helpers';

const prisma = createTestPrisma();
let w: PricingWorld;

beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupPricingWorld(prisma);
});
afterAll(() => prisma.$disconnect());

const qs = (q: Record<string, string | number>) =>
  new URLSearchParams(
    Object.entries(q).map(([k, v]): [string, string] => [k, String(v)]),
  ).toString();
const preview = (q: Record<string, string | number>) =>
  w.client.get(`/api/bulk-price-updates/preview?${qs(q)}`, w.manager);
const confirm = (body: Record<string, unknown>) =>
  w.client.post('/api/bulk-price-updates', body, w.manager);

describe('ejemplo 3: 8 % sobre costo del proveedor (Coca-Cola)', () => {
  it('neto 900, final 1.089, sugerido 1.640 y el precio pasa de 1.520 a 1.640 al confirmar', async () => {
    const coke = await seedProduct(prisma, w.gaseosas, {
      name: 'Coca-Cola 500 ml',
      netCostPrice: '833.33',
      costPrice: '1008.33',
      salePrice: '1520',
      defaultSupplierId: w.supplier4,
    });
    const q = { scope: 'SUPPLIER', supplierId: w.supplier4, target: 'COST', percent: '8' };
    const pre = await preview(q);
    expect(pre.status).toBe(200);
    const item = pre.body.items.find((i: { productId: number }) => i.productId === coke.id);
    expect(item).toMatchObject({
      marginSource: 'SUBCATEGORY',
      effectiveMarginPercent: '50.00',
      before: { netCostPrice: '833.33', costPrice: '1008.33', salePrice: '1520.00' },
      after: { netCostPrice: '900.00', costPrice: '1089.00', salePrice: '1640.00' },
      suggestedPrice: '1640.00',
    });
    const res = await confirm({
      ...q,
      clientRequestId: randomUUID(),
      previewHash: pre.body.previewHash,
    });
    expect(res.status).toBe(201);
    const after = await prisma.product.findUniqueOrThrow({ where: { id: coke.id } });
    expect([after.netCostPrice, after.costPrice, after.salePrice].map((v) => v.toFixed(2))).toEqual(
      ['900.00', '1089.00', '1640.00'],
    );
    const history = await w.client.get(`/api/products/${coke.id}/price-changes`, w.manager);
    expect(history.status).toBe(200);
    expect(history.body.items[0]).toMatchObject({
      source: 'BULK_UPDATE',
      newSalePrice: '1640.00',
    });
  });
});

describe('ejemplo 6 punto 6: destildar no cambia la huella', () => {
  it('con la huella vieja y D destildado → 409; con la huella nueva y D destildado → 201 y D intacto', async () => {
    const q = { scope: 'SUPPLIER', supplierId: w.supplier3, target: 'COST', percent: '10' };
    const h1 = (await preview(q)).body.previewHash as string;
    // Alguien cambia a mano el precio de A.
    await prisma.product.update({ where: { id: w.p.A }, data: { salePrice: '1900' } });
    const stale = await confirm({
      ...q,
      clientRequestId: randomUUID(),
      previewHash: h1,
      excludedProductIds: [w.p.D],
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('BULK_PREVIEW_OUTDATED');
    expect(await prisma.priceChange.count()).toBe(0);
    // La vista previa nueva se pide SIN exclusiones: D sigue en la lista.
    const fresh = await preview(q);
    expect(fresh.body.items.some((i: { productId: number }) => i.productId === w.p.D)).toBe(true);
    const ok = await confirm({
      ...q,
      clientRequestId: randomUUID(),
      previewHash: fresh.body.previewHash,
      excludedProductIds: [w.p.D],
    });
    expect(ok.status).toBe(201);
    const d = await prisma.product.findUniqueOrThrow({ where: { id: w.p.D } });
    expect([d.netCostPrice, d.costPrice, d.salePrice].map((v) => v.toFixed(2))).toEqual([
      '1000.00',
      '1210.00',
      '2500.00',
    ]);
    expect(await prisma.priceChange.count({ where: { productId: w.p.D } })).toBe(0);
  });
});
