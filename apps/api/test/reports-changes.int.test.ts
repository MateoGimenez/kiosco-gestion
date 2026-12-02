// Etapa 7: casos de reportes que necesitan CAMBIAR datos (por eso cada test arma su propio mundo de 9.2):
// "Varios" por vendedor (H-77 b), costo congelado, hora de corte, categoría actual, deuda con movimientos
// cargados después, líneas sin costo y la inyección de fórmulas.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import {
  createMiscSale,
  createSale,
  getExport,
  readWorkbook,
  setupReportsWorld,
  unzipXlsx,
  type ReportsWorld,
} from './reports-helpers';

const prisma = createTestPrisma();
let w: ReportsWorld;
beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupReportsWorld(prisma);
});
afterAll(() => prisma.$disconnect());

const RANGE = 'from=2026-11-02&to=2026-11-03';
const get = (path: string, cookie = w.owner) => w.client.get(path, cookie);

/** Dos líneas más de Ana (H): $ 300 "Bolsa" y $ 250 sin descripción, en la caja #3. */
async function addAnaMisc() {
  await createMiscSale(prisma, w, {
    userId: w.userIds.ana,
    price: '300',
    description: 'Bolsa',
    createdAt: '2026-11-03T13:00:00.000Z',
    businessDate: '2026-11-03',
    cashSessionId: w.cash.c3,
  });
  await createMiscSale(prisma, w, {
    userId: w.userIds.ana,
    price: '250',
    createdAt: '2026-11-03T14:00:00.000Z',
    businessDate: '2026-11-03',
    cashSessionId: w.cash.c3,
  });
}

describe('H. "Varios" y resumen por vendedor (REP-08, H-77 b)', () => {
  it('una línea: V3, día 02/11, Beto, "Pila AA", 700; byUser con Beto (9.3 H)', async () => {
    const res = await get(`/api/reports/miscellaneous-sales?${RANGE}`);
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      {
        saleId: w.sales.v3,
        saleItemId: expect.any(Number),
        businessDate: '2026-11-02',
        createdAt: '2026-11-03T05:30:00.000Z',
        cashSession: { id: w.cash.c2, shift: 'NIGHT' },
        user: { id: w.userIds.beto, fullName: 'Beto' },
        customDescription: 'Pila AA',
        quantity: '1.000',
        unitPrice: '700.00',
        lineSubtotal: '700.00',
        discountAmount: '0.00',
        lineTotal: '700.00',
      },
    ]);
    expect(res.body.totals).toEqual({ lineCount: 1, amount: '700.00' });
    expect(res.body.voided).toEqual({ lineCount: 0, amount: '0.00' });
    expect(res.body.byUser).toEqual([
      { user: { id: w.userIds.beto, fullName: 'Beto' }, lineCount: 1, amount: '700.00' },
    ]);
  });

  it('con dos líneas más de Ana: byUser por importe (Beto 700 antes que Ana 550) y totales = Σ byUser', async () => {
    await addAnaMisc();
    const { body } = await get(`/api/reports/miscellaneous-sales?${RANGE}`);
    expect(body.byUser).toMatchObject([
      { user: { fullName: 'Beto' }, lineCount: 1, amount: '700.00' },
      { user: { fullName: 'Ana' }, lineCount: 2, amount: '550.00' },
    ]);
    expect(body.totals).toEqual({ lineCount: 3, amount: '1250.00' });
    // Σ byUser = totals (cantidad e importe).
    expect(body.byUser.reduce((n: number, u: { lineCount: number }) => n + u.lineCount, 0)).toBe(
      body.totals.lineCount,
    );
    expect(body.byUser.reduce((n: number, u: { amount: string }) => n + Number(u.amount), 0)).toBe(
      1250,
    );
    // La lista va por fecha y hora.
    expect(
      body.items.map((i: { customDescription: string | null }) => i.customDescription),
    ).toEqual(['Pila AA', 'Bolsa', null]);
  });

  it('con pageSize=1, byUser y totals no cambian (son del rango completo)', async () => {
    await addAnaMisc();
    const full = (await get(`/api/reports/miscellaneous-sales?${RANGE}`)).body;
    const page = (await get(`/api/reports/miscellaneous-sales?${RANGE}&pageSize=1&page=2`)).body;
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
    expect(page.byUser).toEqual(full.byUser);
    expect(page.totals).toEqual(full.totals);
  });

  it('userId deja una sola persona en la lista, en totals y en byUser; quien no vendió Varios: todo vacío', async () => {
    await addAnaMisc();
    const ana = (await get(`/api/reports/miscellaneous-sales?${RANGE}&userId=${w.userIds.ana}`))
      .body;
    expect(ana.items).toHaveLength(2);
    expect(ana.totals).toEqual({ lineCount: 2, amount: '550.00' });
    expect(ana.byUser).toHaveLength(1);
    const lucia = (await get(`/api/reports/miscellaneous-sales?${RANGE}&userId=${w.userIds.lucia}`))
      .body;
    expect(lucia.items).toEqual([]);
    expect(lucia.byUser).toEqual([]);
    expect(lucia.totals).toEqual({ lineCount: 0, amount: '0.00' });
  });

  it('una línea de Varios de una venta ANULADA de Ana va en `voided` y no suma en byUser', async () => {
    await createMiscSale(prisma, w, {
      userId: w.userIds.ana,
      price: '900',
      description: 'Error',
      createdAt: '2026-11-03T13:00:00.000Z',
      businessDate: '2026-11-03',
      cashSessionId: w.cash.c3,
      voided: true,
    });
    const { body } = await get(`/api/reports/miscellaneous-sales?${RANGE}`);
    expect(body.voided).toEqual({ lineCount: 1, amount: '900.00' });
    expect(body.totals).toEqual({ lineCount: 1, amount: '700.00' });
    expect(body.byUser).toHaveLength(1);
    expect(body.items).toHaveLength(1);
  });

  it('la hoja "Por vendedor" del Excel es la misma de la pantalla', async () => {
    await addAnaMisc();
    const res = await getExport(
      w.client,
      `/api/reports/miscellaneous-sales/export?${RANGE}`,
      w.owner,
    );
    const sheet = (await readWorkbook(res.buffer))['Por vendedor']!;
    expect(sheet.slice(6)).toEqual([
      ['Beto', 1, 700],
      ['Ana', 2, 550],
      ['Total', 3, 1250],
    ]);
  });
});

describe('Inyección de fórmulas (ADR 008 punto 5, 9.3 I)', () => {
  const PAYLOADS = [
    '=HYPERLINK("http://x","clic")',
    '+5491123456789',
    '-50 % promo',
    '@SUMA(A1)',
    '＝1+1',
  ];

  it('los textos peligrosos salen como TEXTO con apóstrofo y el XML no tiene fórmulas', async () => {
    for (const [i, description] of PAYLOADS.entries()) {
      await createMiscSale(prisma, w, {
        userId: w.userIds.ana,
        price: '100',
        description,
        createdAt: `2026-11-03T1${i}:00:00.000Z`,
        businessDate: '2026-11-03',
        cashSessionId: w.cash.c3,
      });
    }
    const res = await getExport(
      w.client,
      `/api/reports/miscellaneous-sales/export?${RANGE}`,
      w.owner,
    );
    expect(res.status).toBe(200);
    const sheet = (await readWorkbook(res.buffer))['Ventas de Varios']!;
    const descriptions = sheet.slice(6, 12).map((r) => r[5]);
    // "Pila AA" (V3, la más vieja) queda igual; el resto lleva el apóstrofo adelante.
    expect(descriptions).toEqual(['Pila AA', ...PAYLOADS.map((p) => `'${p}`)]);
    // Ninguna es una fórmula: ni en el XML de las hojas ni como celda de tipo fórmula.
    const xml = unzipXlsx(res.buffer);
    for (const [name, content] of Object.entries(xml)) {
      if (name.startsWith('xl/worksheets/')) expect(content, name).not.toMatch(/<f[ >/]/);
    }
    // En el XML, los textos son cadenas (hoja de textos compartidos) y empiezan con el apóstrofo.
    const strings = xml['xl/sharedStrings.xml']!;
    for (const p of PAYLOADS) expect(strings).toContain(`<t>'${p}</t>`);
    expect(strings).toContain('<t>Pila AA</t>');
  });
});

describe('Los datos congelados y la hora de corte', () => {
  it('costo congelado: subir el costo del alfajor a $ 800 no cambia la ganancia pasada (2.300)', async () => {
    await prisma.product.update({
      where: { id: w.products.alfajor },
      data: { netCostPrice: '800', costPrice: '968' },
    });
    const { body } = await get(`/api/reports/profit?${RANGE}`);
    expect(body.totals.profit).toBe('2300.00');
  });

  it('cambiar la hora de corte a 03:00 no mueve las ventas ya guardadas (V3 sigue en el 02/11)', async () => {
    const before = (await get(`/api/reports/sales?${RANGE}`)).body;
    await prisma.setting.update({ where: { id: 1 }, data: { businessDayCutoffMinutes: 180 } });
    const after = (await get(`/api/reports/sales?${RANGE}`)).body;
    expect(after.byDay).toEqual(before.byDay);
    expect(after.totals).toEqual(before.totals);
    expect(after.meta.businessDayCutoff).toBe('03:00');
    const day2 = (await get('/api/reports/sales?from=2026-11-02&to=2026-11-02')).body;
    expect(day2.totals.salesCount).toBe(3);
  });

  it('la categoría es la ACTUAL del producto (D8): al mover el alfajor a Bebidas, la ganancia pasada se ve ahí', async () => {
    await prisma.product.update({
      where: { id: w.products.alfajor },
      data: { subcategoryId: w.subcategories.gaseosas },
    });
    const { body } = await get(`/api/reports/profit?${RANGE}`);
    const bebidas = body.byCategory.find(
      (c: { category: { name: string } }) => c.category.name === 'Bebidas',
    );
    expect(bebidas.profit).toBe('1300.00');
    expect(
      body.byCategory.some((c: { category: { name: string } }) => c.category.name === 'Golosinas'),
    ).toBe(false);
  });

  it('el nombre es el ACTUAL del producto, aunque la venta guardó el de entonces', async () => {
    await prisma.product.update({
      where: { id: w.products.alfajor },
      data: { name: 'Alfajor triple XL' },
    });
    const { body } = await get(`/api/reports/top-products?${RANGE}`);
    expect(body.items.map((i: { product: { name: string } }) => i.product.name)).toContain(
      'Alfajor triple XL',
    );
  });
});

describe('Deuda con proveedores: movimientos cargados después con fecha pasada (H-61, H-78 b)', () => {
  it('un pago de $ 300 de Sur con fecha 01/11 cambia el saldo a esa fecha (y el de hoy)', async () => {
    await prisma.supplierAccountEntry.create({
      data: {
        supplierId: w.suppliers.sur,
        type: 'PAYMENT',
        amount: '-300',
        entryDate: new Date('2026-11-01T00:00:00.000Z'),
        paymentSource: 'CASH_OUTSIDE_REGISTER',
        userId: w.ownerId,
      },
    });
    const d1 = (await get('/api/reports/supplier-debt?asOf=2026-11-01')).body;
    expect(d1.items[0]).toMatchObject({
      supplier: { name: 'Distribuidora Sur' },
      balance: '40000.00',
    });
    const now = (await get('/api/reports/supplier-debt')).body;
    expect(now.items[0]).toMatchObject({ balance: '25000.00' });
    // Sigue coincidiendo con la cuenta corriente a esa fecha.
    const account = await get(`/api/suppliers/${w.suppliers.sur}/account?to=2026-11-01`);
    expect(account.body.items[0].balanceAfter).toBe('40000.00');
  });
});

describe('Ganancia: líneas sin costo y ventas a pérdida', () => {
  it('una línea sin costo (costo 0) SÍ suma y se avisa en withoutCost', async () => {
    // Galletitas (costo 0) vendidas el 03/11: venta neta 743,80.
    await createSale(prisma, w, {
      cashSessionId: w.cash.c3,
      userId: w.userIds.ana,
      createdAt: '2026-11-03T15:00:00.000Z',
      businessDate: '2026-11-03',
      subtotal: '900',
      discount: '0',
      surcharge: '0',
      total: '900',
      lines: [
        {
          productId: w.products.galletitas,
          name: 'Galletitas',
          unit: 'UNIT',
          quantity: '1',
          unitPrice: '900',
          unitNetCost: '0',
          unitCost: '0',
          vat: '21',
          lineSubtotal: '900',
          discount: '0',
          lineTotal: '900',
          lineNet: '743.80',
        },
      ],
      payments: [{ kind: 'CASH', amount: '900', base: '900', pct: '0', surcharge: '0' }],
    });
    const { body } = await get(`/api/reports/profit?${RANGE}`);
    expect(body.withoutCost).toEqual({ lineCount: 1, netSales: '743.80' });
    expect(body.totals.profit).toBe('3043.80');
    expect(body.totals.lineCount).toBe(6);
  });

  it('una venta a pérdida da ganancia y margen negativos', async () => {
    // Alfajor vendido a $ 484 (neto 400) con costo congelado de $ 700: pierde $ 300.
    await createSale(prisma, w, {
      cashSessionId: w.cash.c3,
      userId: w.userIds.ana,
      createdAt: '2026-11-03T15:00:00.000Z',
      businessDate: '2026-11-03',
      subtotal: '484',
      discount: '0',
      surcharge: '0',
      total: '484',
      lines: [
        {
          productId: w.products.alfajor,
          name: 'Alfajor triple',
          unit: 'UNIT',
          quantity: '1',
          unitPrice: '484',
          unitNetCost: '700',
          unitCost: '847',
          vat: '21',
          lineSubtotal: '484',
          discount: '0',
          lineTotal: '484',
          lineNet: '400',
        },
      ],
      payments: [{ kind: 'CASH', amount: '484', base: '484', pct: '0', surcharge: '0' }],
    });
    const { body } = await get(
      `/api/reports/profit?from=2026-11-03&to=2026-11-03&categoryId=${w.categories.golosinas}`,
    );
    // V5 alfajor 200 + esta venta -300.
    expect(body.totals.profit).toBe('-100.00');
    expect(body.totals.markupPercent).toBe('-7.14');
  });
});

describe('Más vendidos: ventas distintas', () => {
  it('un producto dos veces en la misma venta cuenta UNA venta (y la cantidad suma las dos líneas)', async () => {
    const line = {
      productId: w.products.alfajor,
      name: 'Alfajor triple',
      unit: 'UNIT' as const,
      quantity: '1',
      unitPrice: '1210',
      unitNetCost: '700',
      unitCost: '847',
      vat: '21',
      lineSubtotal: '1210',
      discount: '0',
      lineTotal: '1210',
      lineNet: '1000',
    };
    await createSale(prisma, w, {
      cashSessionId: w.cash.c3,
      userId: w.userIds.ana,
      createdAt: '2026-11-03T15:00:00.000Z',
      businessDate: '2026-11-03',
      subtotal: '2420',
      discount: '0',
      surcharge: '0',
      total: '2420',
      lines: [line, line],
      payments: [{ kind: 'CASH', amount: '2420', base: '2420', pct: '0', surcharge: '0' }],
    });
    const { body } = await get(`/api/reports/top-products?${RANGE}`);
    const alfajor = body.items.find(
      (i: { product: { name: string } }) => i.product.name === 'Alfajor triple',
    );
    // V1 + V5 + la nueva (dos líneas) = 3 ventas, 4 unidades en total.
    expect(alfajor).toMatchObject({ quantity: '4.000', salesCount: 3 });
    expect(randomUUID()).toBeTruthy();
  });
});
