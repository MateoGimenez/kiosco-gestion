// Etapa 6, QA: compra con 3 productos de costo nuevo; decidir el precio de 2 no debe cerrar el tercero
// ni los ya decididos (H-76 a). Reproduce lo visto en "Compra guardada" (Chocolate, Gomitas, Alfajor).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { setupPricingWorld, type PricingWorld } from './pricing-helpers';

const prisma = createTestPrisma();
let w: PricingWorld;

beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupPricingWorld(prisma);
});
afterAll(() => prisma.$disconnect());

const line = (productId: number, unitNetCost: string) => ({
  productId,
  quantityMode: 'UNIT',
  quantity: '10',
  unitNetCost,
  vatRatePercent: '21',
});

describe('compra con 3 productos con costo nuevo: decidir 2 deja el tercero decidible', () => {
  it('canUpdatePrice sigue en true para los 3 y el POST del tercero funciona', async () => {
    // A (Chocolate) y G (Gomitas) parten en neto 1.000; B (Alfajor) en 500.
    const bought = await w.client.post(
      '/api/purchases',
      {
        clientRequestId: randomUUID(),
        supplierId: w.supplier3,
        documentType: 'INVOICE',
        documentDate: '2026-11-01',
        items: [line(w.p.A, '1200'), line(w.p.G, '1200'), line(w.p.B, '600')],
      },
      w.manager,
    );
    expect(bought.status).toBe(201);
    expect(bought.body.costChanges).toHaveLength(3);
    const purchaseId = bought.body.purchase.id as number;

    // Chocolate: sugerido (1.200 x 1,50 x 1,21 = 2.178 -> 2.180); Alfajor: a mano.
    const first = await w.client.post(
      `/api/purchases/${purchaseId}/price-updates`,
      {
        items: [
          { productId: w.p.A, mode: 'SUGGESTED', salePrice: '2180' },
          { productId: w.p.B, mode: 'MANUAL', salePrice: '1000' },
        ],
      },
      w.manager,
    );
    expect(first.status).toBe(200);
    const flags = (costChanges: { productId: number; canUpdatePrice: boolean }[]) =>
      Object.fromEntries(costChanges.map((c) => [c.productId, c.canUpdatePrice]));
    expect(flags(first.body.costChanges)).toEqual({
      [w.p.A]: true,
      [w.p.G]: true,
      [w.p.B]: true,
    });

    const detail = await w.client.get(`/api/purchases/${purchaseId}`, w.manager);
    expect(flags(detail.body.costChanges)).toEqual({
      [w.p.A]: true,
      [w.p.G]: true,
      [w.p.B]: true,
    });
    const gomitas = detail.body.costChanges.find(
      (c: { productId: number }) => c.productId === w.p.G,
    );
    expect(gomitas).toMatchObject({ cannotUpdateReason: null, priceUpdate: null });

    // El tercero (Gomitas, que quedó en "Dejar igual") se puede decidir después.
    const third = await w.client.post(
      `/api/purchases/${purchaseId}/price-updates`,
      { items: [{ productId: w.p.G, mode: 'MANUAL', salePrice: '1700' }] },
      w.manager,
    );
    expect(third.status).toBe(200);
    expect(third.body.results[0]).toMatchObject({ productId: w.p.G, changed: true });
  });
});
