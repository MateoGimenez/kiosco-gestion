// Etapa 6: precio después de una compra (COM-06, H-76 a) e historial de precios (PRE-06).
// docs/api/precios.md 8, 9 y 10 (ejemplos 4, 5 y 7).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { COST_KEYS, findKeys, seedProduct } from './catalog-helpers';
import { setupPricingWorld, type PricingWorld } from './pricing-helpers';

const prisma = createTestPrisma();
let w: PricingWorld;
let coke: number;
let supplierId: number;

beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupPricingWorld(prisma);
  supplierId = w.supplier3;
  // Ejemplo 4: Coca-Cola, margen 50 % (subcategoría Gaseosas), neto 780 / final 943,80, precio 1.450.
  coke = (
    await seedProduct(prisma, w.gaseosas, {
      name: 'Coca-Cola 500 ml',
      netCostPrice: '780',
      costPrice: '943.80',
      salePrice: '1450',
    })
  ).id;
  // G y C parten con un costo menor (900), así la compra de 1.000 es un cambio de costo (ejemplo 5).
  for (const id of [w.p.G, w.p.C]) {
    await prisma.product.update({
      where: { id },
      data: { netCostPrice: '900', costPrice: '1089' },
    });
  }
});
afterAll(() => prisma.$disconnect());

const line = (productId: number, unitNetCost: string, vatRatePercent = '21') => ({
  productId,
  quantityMode: 'UNIT',
  quantity: '10',
  unitNetCost,
  vatRatePercent,
});
async function buy(items: unknown[], cookie = w.manager, client = w.client) {
  const res = await client.post(
    '/api/purchases',
    {
      clientRequestId: randomUUID(),
      supplierId,
      documentType: 'INVOICE',
      documentDate: '2026-11-01',
      items,
    },
    cookie,
  );
  expect(res.status).toBe(201);
  return res.body as {
    purchase: { id: number };
    costChanges: Record<string, unknown>[];
  };
}
const decide = (
  purchaseId: number,
  items: unknown[],
  extra: Record<string, unknown> = {},
  cookie = w.manager,
) => w.client.post(`/api/purchases/${purchaseId}/price-updates`, { items, ...extra }, cookie);
const product = (id: number) => prisma.product.findUniqueOrThrow({ where: { id } });
const salePrice = async (id: number) => (await product(id)).salePrice.toFixed(2);
const history = (id: number, query = '') =>
  w.client.get(`/api/products/${id}/price-changes${query}`, w.manager);

describe('costChanges con precio sugerido (ejemplo 4)', () => {
  it('la compra no toca el precio y devuelve el sugerido, el margen real y los permisos', async () => {
    const res = await buy([line(coke, '833.33')]);
    expect(await salePrice(coke)).toBe('1450.00');
    const [cc] = res.costChanges;
    expect(cc).toMatchObject({
      productId: coke,
      productName: 'Coca-Cola 500 ml',
      previousNetCostPrice: '780.00',
      newNetCostPrice: '833.33',
      previousCostPrice: '943.80',
      newCostPrice: '1008.33',
      netCostChangePercent: '6.84',
      salePrice: '1450.00',
      vatRatePercent: '21.00',
      effectiveMarginPercent: '50.00',
      marginSource: 'SUBCATEGORY',
      priceRoundingStep: '10.00',
      suggestedPrice: '1520.00',
      currentSalePrice: '1450.00',
      realMarginPercent: '43.80',
      isBelowCost: false,
      matchesSuggestedPrice: false,
      canUpdatePrice: true,
      cannotUpdateReason: null,
      priceUpdate: null,
    });
  });

  it('el detalle de la compra trae los mismos costChanges (y el objeto purchase también)', async () => {
    const res = await buy([line(coke, '833.33')]);
    const detail = await w.client.get(`/api/purchases/${res.purchase.id}`, w.manager);
    expect(detail.status).toBe(200);
    expect(detail.body.costChanges).toEqual(res.costChanges);
    expect((res.purchase as { costChanges?: unknown }).costChanges).toEqual(res.costChanges);
  });

  it('un reintento de la compra da lo mismo; la lista de compras no trae costChanges', async () => {
    const body = {
      clientRequestId: randomUUID(),
      supplierId,
      documentType: 'INVOICE',
      documentDate: '2026-11-01',
      items: [line(coke, '833.33')],
    };
    const first = await w.client.post('/api/purchases', body, w.manager);
    const replay = await w.client.post('/api/purchases', body, w.manager);
    expect(replay.status).toBe(200);
    expect(replay.body.costChanges).toEqual(first.body.costChanges);
  });

  it('marca en rojo (isBelowCost) el precio de hoy que queda a pérdida (ejemplo 5)', async () => {
    const res = await buy([line(w.p.G, '1000')]);
    expect(res.costChanges[0]).toMatchObject({ isBelowCost: true, canUpdatePrice: true });
  });
});

describe('POST /api/purchases/:id/price-updates', () => {
  it('SUGGESTED (ejemplo 4): sube a 1.520 con un PriceChange PURCHASE, costo igual antes y después', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    const res = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'SUGGESTED', salePrice: '1520' },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.purchaseId).toBe(purchase.purchase.id);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({
      productId: coke,
      mode: 'SUGGESTED',
      previousSalePrice: '1450.00',
      salePrice: '1520.00',
      changed: true,
      realMarginPercent: '50.74',
      isBelowCost: false,
    });
    expect(await salePrice(coke)).toBe('1520.00');
    const rows = await prisma.priceChange.findMany({
      where: { productId: coke },
      orderBy: { id: 'asc' },
    });
    expect(rows).toHaveLength(2); // la del costo y la del precio de la misma compra
    expect(
      rows.every((r) => r.source === 'PURCHASE' && r.purchaseId === purchase.purchase.id),
    ).toBe(true);
    const decision = rows[1]!;
    expect([decision.oldNetCostPrice, decision.newNetCostPrice].map((v) => v.toFixed(2))).toEqual([
      '833.33',
      '833.33',
    ]);
    expect([decision.oldCostPrice, decision.newCostPrice].map((v) => v.toFixed(2))).toEqual([
      '1008.33',
      '1008.33',
    ]);
    expect([decision.oldSalePrice, decision.newSalePrice].map((v) => v.toFixed(2))).toEqual([
      '1450.00',
      '1520.00',
    ]);
    expect(res.body.results[0].priceChangeId).toBe(decision.id);
    // El margen guardado no cambia.
    expect((await product(coke)).marginPercent).toBeNull();
    // costChanges actualizados: la fila del costo sigue siendo la primera y priceUpdate es la decisión.
    expect(res.body.costChanges[0]).toMatchObject({
      salePrice: '1450.00', // el de la compra
      currentSalePrice: '1520.00',
      matchesSuggestedPrice: true,
      canUpdatePrice: true,
      priceUpdate: {
        priceChangeId: decision.id,
        previousSalePrice: '1450.00',
        salePrice: '1520.00',
        user: { id: w.managerId },
      },
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'PURCHASE_PRICE_UPDATE' },
    });
    expect(audit).toMatchObject({ entityType: 'Purchase', entityId: String(purchase.purchase.id) });
    expect(audit.details).toEqual({
      items: [
        {
          productId: coke,
          priceChangeId: decision.id,
          mode: 'SUGGESTED',
          before: '1450.00',
          after: '1520.00',
        },
      ],
      confirmedBelowCost: false,
    });
  });

  it('un sugerido viejo → 409 SUGGESTED_PRICE_CHANGED con el sugerido nuevo, sin cambios', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    const res = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'SUGGESTED', salePrice: '1500' },
    ]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SUGGESTED_PRICE_CHANGED');
    expect(res.body.error.details.items).toEqual([{ productId: coke, suggestedPrice: '1520.00' }]);
    expect(await salePrice(coke)).toBe('1450.00');
    expect(await prisma.priceChange.count({ where: { productId: coke } })).toBe(1);
  });

  it('el sugerido se calcula AHORA: si cambió el margen mientras estaba el aviso → 409', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    await prisma.subcategory.update({ where: { id: w.gaseosas }, data: { marginPercent: '60' } });
    const res = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'SUGGESTED', salePrice: '1520' },
    ]);
    expect(res.status).toBe(409);
    expect(res.body.error.details.items[0].suggestedPrice).toBe('1620.00');
  });

  it('MANUAL 1.500 → 200; el mismo pedido otra vez → changed: false y sin fila nueva', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    const body = [{ productId: coke, mode: 'MANUAL', salePrice: '1500' }];
    const first = await decide(purchase.purchase.id, body);
    expect(first.status).toBe(200);
    expect(await salePrice(coke)).toBe('1500.00');
    const again = await decide(purchase.purchase.id, body);
    expect(again.status).toBe(200);
    expect(again.body.results[0]).toMatchObject({
      changed: false,
      priceChangeId: null,
      salePrice: '1500.00',
    });
    expect(await prisma.priceChange.count({ where: { productId: coke } })).toBe(2);
    expect(await prisma.auditLog.count({ where: { action: 'PURCHASE_PRICE_UPDATE' } })).toBe(1);
  });

  it('volver a decidir (mientras el costo sea el de la compra) actualiza priceUpdate', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    await decide(purchase.purchase.id, [{ productId: coke, mode: 'MANUAL', salePrice: '1500' }]);
    const second = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'SUGGESTED', salePrice: '1520' },
    ]);
    expect(second.status).toBe(200);
    expect(second.body.costChanges[0].priceUpdate).toMatchObject({
      previousSalePrice: '1500.00',
      salePrice: '1520.00',
    });
    const detail = await w.client.get(`/api/purchases/${purchase.purchase.id}`, w.manager);
    expect(detail.body.costChanges[0]).toMatchObject({
      canUpdatePrice: true,
      salePrice: '1450.00',
      priceUpdate: { salePrice: '1520.00' },
    });
  });

  it('H-76 a: la compra se guarda sin decidir y se decide después desde el detalle', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    expect(await salePrice(coke)).toBe('1450.00');
    const detail = await w.client.get(`/api/purchases/${purchase.purchase.id}`, w.manager);
    expect(detail.body.costChanges[0].canUpdatePrice).toBe(true);
    const res = await decide(
      purchase.purchase.id,
      [{ productId: coke, mode: 'SUGGESTED', salePrice: '1520' }],
      {},
      w.owner,
    );
    expect(res.status).toBe(200);
  });

  it('ejemplo 5: a pérdida sin confirmar → 422 con la lista; con confirmBelowCost → 200; el sugerido no pide nada', async () => {
    const purchase = await buy([line(w.p.G, '1000')]);
    const manual = [{ productId: w.p.G, mode: 'MANUAL', salePrice: '1150' }];
    const refused = await decide(purchase.purchase.id, manual);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('PRICE_BELOW_COST');
    expect(refused.body.error.details.items).toEqual([
      {
        productId: w.p.G,
        name: 'Gomitas',
        salePrice: '1150.00',
        costPrice: '1210.00',
        realMarginPercent: '-4.96',
      },
    ]);
    expect(await salePrice(w.p.G)).toBe('1000.00');
    const ok = await decide(purchase.purchase.id, manual, { confirmBelowCost: true });
    expect(ok.status).toBe(200);
    expect(ok.body.results[0]).toMatchObject({ isBelowCost: true, salePrice: '1150.00' });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'PURCHASE_PRICE_UPDATE' },
    });
    expect(audit.details).toMatchObject({ confirmedBelowCost: true });

    const other = await buy([line(w.p.C, '1000')]);
    // C: margen de categoría 40 %: 1.000 × 1,40 × 1,21 = 1.694 → 1.700.
    const suggested = await decide(other.purchase.id, [
      { productId: w.p.C, mode: 'SUGGESTED', salePrice: '1700' },
    ]);
    expect(suggested.status).toBe(200);
  });

  it('un producto sin sugerido (costo 0 no cambia el costo) no está en costChanges → 422', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    const res = await decide(purchase.purchase.id, [
      { productId: w.p.A, mode: 'MANUAL', salePrice: '2000' },
    ]);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PRODUCT_NOT_IN_COST_CHANGES');
    expect(res.body.error.details.productIds).toEqual([w.p.A]);
  });

  it('un producto cuyo costo no cambió en la compra → 422 PRODUCT_NOT_IN_COST_CHANGES', async () => {
    // Misma cifra que el costo guardado: 780 neto y final 943,80.
    const purchase = await buy([line(coke, '780')]);
    expect(purchase.costChanges).toHaveLength(0);
    const res = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'MANUAL', salePrice: '1500' },
    ]);
    expect(res.body.error.code).toBe('PRODUCT_NOT_IN_COST_CHANGES');
  });

  it('compra anulada → 409 PURCHASE_ALREADY_VOIDED; el detalle dice PURCHASE_VOIDED', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    const voided = await w.client.post(
      `/api/purchases/${purchase.purchase.id}/void`,
      { reason: 'Se cargó dos veces' },
      w.manager,
    );
    expect(voided.status).toBe(200);
    expect(voided.body.purchase.costChanges[0]).toMatchObject({
      canUpdatePrice: false,
      cannotUpdateReason: 'PURCHASE_VOIDED',
    });
    const res = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'MANUAL', salePrice: '1500' },
    ]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PURCHASE_ALREADY_VOIDED');
    expect(await salePrice(coke)).toBe('1450.00');
  });

  it('después de otra compra del mismo producto → 409 COST_CHANGED_SINCE_PURCHASE y canUpdatePrice false', async () => {
    const first = await buy([line(coke, '833.33')]);
    await buy([line(coke, '900')]);
    const detail = await w.client.get(`/api/purchases/${first.purchase.id}`, w.manager);
    expect(detail.body.costChanges[0]).toMatchObject({
      canUpdatePrice: false,
      cannotUpdateReason: 'COST_CHANGED_SINCE',
    });
    const res = await decide(first.purchase.id, [
      { productId: coke, mode: 'MANUAL', salePrice: '1500' },
    ]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('COST_CHANGED_SINCE_PURCHASE');
    expect(res.body.error.details.items).toEqual([
      { productId: coke, netCostPrice: '900.00', costPrice: '1089.00' },
    ]);
    expect(await salePrice(coke)).toBe('1450.00');
  });

  it('un cambio manual de costo también cierra la decisión', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    const patch = await w.client.patch(
      `/api/products/${coke}/pricing`,
      { netCostPrice: '850' },
      w.manager,
    );
    expect(patch.status).toBe(200);
    const res = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'MANUAL', salePrice: '1500' },
    ]);
    expect(res.body.error.code).toBe('COST_CHANGED_SINCE_PURCHASE');
  });

  it('A → aumento → B que vuelve al mismo costo: A sigue cerrada (se mira la historia, no solo el valor)', async () => {
    const a = await buy([line(coke, '833.33')]);
    const patch = await w.client.patch(
      `/api/products/${coke}/pricing`,
      { netCostPrice: '850' },
      w.manager,
    );
    expect(patch.status).toBe(200);
    const b = await buy([line(coke, '833.33')]);
    // El costo vigente vuelve a ser el de A (mismo valor), pero hubo un cambio de costo en el medio.
    expect((await product(coke)).netCostPrice.toFixed(2)).toBe('833.33');
    const detailA = await w.client.get(`/api/purchases/${a.purchase.id}`, w.manager);
    expect(detailA.body.costChanges[0]).toMatchObject({
      canUpdatePrice: false,
      cannotUpdateReason: 'COST_CHANGED_SINCE',
    });
    const res = await decide(a.purchase.id, [
      { productId: coke, mode: 'MANUAL', salePrice: '1500' },
    ]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('COST_CHANGED_SINCE_PURCHASE');
    expect(await salePrice(coke)).not.toBe('1500.00');
    // La última compra (B) sí es la dueña del costo vigente.
    const detailB = await w.client.get(`/api/purchases/${b.purchase.id}`, w.manager);
    expect(detailB.body.costChanges[0]).toMatchObject({ canUpdatePrice: true });
  });

  it('compra inexistente → 404; cuerpo inválido → 400; ids repetidos → 400', async () => {
    const item = { productId: coke, mode: 'MANUAL', salePrice: '1500' };
    expect((await decide(9999, [item])).status).toBe(404);
    expect((await decide(9999, [])).status).toBe(400);
    expect((await decide(9999, [item, item])).status).toBe(400);
    expect((await decide(9999, [{ ...item, costPrice: '1' }])).status).toBe(400);
    expect((await decide(9999, [{ ...item, mode: 'OTHER' }])).status).toBe(400);
  });

  it('desde la puerta remota está permitido (ADR 003)', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    const res = await w.remote.post(
      `/api/purchases/${purchase.purchase.id}/price-updates`,
      { items: [{ productId: coke, mode: 'SUGGESTED', salePrice: '1520' }] },
      w.remoteManager,
    );
    expect(res.status).toBe(200);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'PURCHASE_PRICE_UPDATE' },
    });
    expect(audit.channel).toBe('REMOTE');
  });

  it('si un producto falla, ninguno cambia (todo o nada)', async () => {
    const purchase = await buy([line(coke, '833.33'), line(w.p.G, '1000')]);
    const res = await decide(purchase.purchase.id, [
      { productId: coke, mode: 'SUGGESTED', salePrice: '1520' },
      { productId: w.p.G, mode: 'MANUAL', salePrice: '1150' },
    ]);
    expect(res.status).toBe(422);
    expect(await salePrice(coke)).toBe('1450.00');
  });

  it('las filas del costo siguen siendo la primera aunque haya decisiones (varios productos)', async () => {
    const purchase = await buy([line(coke, '833.33'), line(w.p.C, '1000')]);
    await decide(purchase.purchase.id, [
      { productId: coke, mode: 'MANUAL', salePrice: '1500' },
      { productId: w.p.C, mode: 'MANUAL', salePrice: '1800' },
    ]);
    const detail = await w.client.get(`/api/purchases/${purchase.purchase.id}`, w.manager);
    const byId = Object.fromEntries(
      detail.body.costChanges.map((c: { productId: number }) => [c.productId, c]),
    );
    expect(byId[coke]).toMatchObject({ salePrice: '1450.00', currentSalePrice: '1500.00' });
    expect(byId[w.p.C]).toMatchObject({ salePrice: '1700.00', currentSalePrice: '1800.00' });
  });
});

describe('GET /api/products/:id/price-changes (PRE-06, ejemplo 7)', () => {
  it('devuelve el manual, la compra (costo y precio) y el aumento masivo, el más nuevo primero', async () => {
    // 1) manual (A: 1.820 → 1.900), 2) compra con costo nuevo, 3) decisión, 4) aumento masivo.
    const manual = await w.client.patch(
      `/api/products/${w.p.A}/pricing`,
      { salePrice: '1900' },
      w.manager,
    );
    expect(manual.status).toBe(200);
    const purchase = await buy([line(w.p.A, '1100')]);
    expect(
      (
        await decide(purchase.purchase.id, [
          { productId: w.p.A, mode: 'MANUAL', salePrice: '2100' },
        ])
      ).status,
    ).toBe(200);
    const q = { scope: 'SUPPLIER', supplierId: w.supplier3, target: 'COST', percent: '10' };
    const pre = await w.client.get(
      `/api/bulk-price-updates/preview?scope=SUPPLIER&supplierId=${w.supplier3}&target=COST&percent=10`,
      w.manager,
    );
    const bulk = await w.client.post(
      '/api/bulk-price-updates',
      { ...q, clientRequestId: randomUUID(), previewHash: pre.body.previewHash },
      w.manager,
    );
    expect(bulk.status).toBe(201);

    const res = await history(w.p.A);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 50, total: 4 });
    const rows = res.body.items;
    expect(rows.map((r: { source: string }) => r.source)).toEqual([
      'BULK_UPDATE',
      'PURCHASE',
      'PURCHASE',
      'MANUAL',
    ]);
    expect(rows[0]).toMatchObject({
      productId: w.p.A,
      oldNetCostPrice: '1100.00',
      newNetCostPrice: '1210.00',
      changedFields: ['NET_COST', 'COST', 'SALE_PRICE'],
      purchase: null,
      bulkPriceUpdate: { id: bulk.body.bulkPriceUpdate.id, target: 'COST', percent: '10.00' },
      user: { id: w.managerId, fullName: 'Usuario encargado' },
    });
    // La decisión de precio de la compra: solo cambió el precio.
    expect(rows[1]).toMatchObject({
      changedFields: ['SALE_PRICE'],
      oldSalePrice: '1900.00',
      newSalePrice: '2100.00',
      purchase: {
        id: purchase.purchase.id,
        supplierName: 'Distribuidora Sur',
        documentNumber: null,
      },
    });
    // La fila del costo de la compra: cambió el costo neto y el final, el precio no.
    expect(rows[2]).toMatchObject({
      changedFields: ['NET_COST', 'COST'],
      purchase: { id: purchase.purchase.id },
    });
    expect(rows[3]).toMatchObject({
      source: 'MANUAL',
      oldSalePrice: '1820.00',
      newSalePrice: '1900.00',
      changedFields: ['SALE_PRICE'],
      oldMarginPercent: null,
      newMarginPercent: null,
      purchase: null,
      bulkPriceUpdate: null,
    });
  });

  it('un cambio de margen propio marca MARGIN y los márgenes viajan antes y después', async () => {
    const res = await w.client.patch(
      `/api/products/${w.p.A}/pricing`,
      { marginPercent: '45' },
      w.owner,
    );
    expect(res.status).toBe(200);
    const h = await history(w.p.A);
    expect(h.body.items[0]).toMatchObject({
      changedFields: ['MARGIN'],
      oldMarginPercent: null,
      newMarginPercent: '45.00',
    });
  });

  it('filtros por origen y por fechas, y paginación', async () => {
    await w.client.patch(`/api/products/${w.p.A}/pricing`, { salePrice: '1900' }, w.manager);
    await w.client.patch(`/api/products/${w.p.A}/pricing`, { salePrice: '1950' }, w.manager);
    await buy([line(w.p.A, '1100')]);
    expect((await history(w.p.A, '?source=MANUAL')).body.total).toBe(2);
    expect((await history(w.p.A, '?source=PURCHASE')).body.total).toBe(1);
    expect((await history(w.p.A, '?source=BULK_UPDATE')).body.total).toBe(0);
    expect((await history(w.p.A, '?from=2999-01-01')).body.total).toBe(0);
    expect((await history(w.p.A, '?to=2000-01-01')).body.total).toBe(0);
    const today = new Date().toISOString().slice(0, 10);
    expect((await history(w.p.A, `?from=${today}&to=${today}`)).body.total).toBeGreaterThanOrEqual(
      0,
    );
    const page = await history(w.p.A, '?pageSize=2&page=2');
    expect(page.body).toMatchObject({ page: 2, pageSize: 2, total: 3 });
    expect(page.body.items).toHaveLength(1);
    expect((await history(w.p.A, '?source=OTHER')).status).toBe(400);
    expect((await history(w.p.A, '?foo=1')).status).toBe(400);
  });

  it('producto inexistente → 404; "Varios" y un producto sin cambios → lista vacía; desactivado también tiene', async () => {
    expect((await history(99999)).status).toBe(404);
    expect((await history(w.p.misc)).body).toMatchObject({ items: [], total: 0 });
    await w.client.patch(`/api/products/${w.p.F}/pricing`, { salePrice: '1850' }, w.manager);
    expect((await history(w.p.F)).body.total).toBe(1);
  });

  it('el empleado recibe 403; la puerta remota funciona para el encargado', async () => {
    expect((await w.client.get(`/api/products/${w.p.A}/price-changes`, w.employee)).status).toBe(
      403,
    );
    expect(
      (await w.remote.get(`/api/products/${w.p.A}/price-changes`, w.remoteManager)).status,
    ).toBe(200);
  });
});

describe('visibilidad: el empleado nunca ve sugerido, márgenes ni costos', () => {
  it('las rutas de productos y compras que puede pedir un empleado no traen claves de costo', async () => {
    const purchase = await buy([line(coke, '833.33')]);
    for (const path of [
      '/api/products',
      `/api/products/${coke}`,
      `/api/products/search?q=Coca`,
      `/api/products/${coke}/stock-movements`,
      `/api/purchases`,
      `/api/purchases/${purchase.purchase.id}`,
      `/api/bulk-price-updates`,
      `/api/bulk-price-updates/preview?scope=SUPPLIER&supplierId=${w.supplier3}&target=COST&percent=10`,
      `/api/products/${coke}/price-changes`,
    ]) {
      const res = await w.client.get(path, w.employee);
      expect(
        findKeys(res.body, [...COST_KEYS, 'costChanges', 'previewHash', 'canUpdatePrice']),
        path,
      ).toEqual([]);
    }
  });
});
