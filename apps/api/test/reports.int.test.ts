// Etapa 7: reportes (docs/api/reportes.md, secciones 5, 9 y 14) con los datos de ejemplo de la sección 9.
// Los datos se arman una sola vez: estos tests solo LEEN. Los que cambian datos están en reports-changes.int.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { COST_KEYS, findKeys, PASSWORD } from './catalog-helpers';
import { buildTestApp, clientFor, sessionCookie } from './helpers';
import { LoginLimiter } from '../src/modules/auth/login-limiter';
import { testConfig } from './helpers';
import { setupReportsWorld, type ReportsWorld } from './reports-helpers';
import { todayInBuenosAires } from '../src/lib/dates';

const prisma = createTestPrisma();
let w: ReportsWorld;
beforeAll(async () => {
  await resetDatabase(prisma);
  w = await setupReportsWorld(prisma);
});
afterAll(() => prisma.$disconnect());

const RANGE = 'from=2026-11-02&to=2026-11-03';
const get = (path: string, cookie = w.owner) => w.client.get(path, cookie);

describe('Fechas con año anterior a 2000', () => {
  it('from=0000-01-01 y asOf=0000-01-01: 400 (PostgreSQL no tiene año 0), en JSON y en la exportación', async () => {
    const r = await get('/api/reports/sales?from=0000-01-01&to=2026-11-03');
    expect(r.status).toBe(400);
    expect(r.body.error.details.fields[0]).toMatchObject({ path: 'from' });
    expect((await get('/api/reports/sales/export?from=0000-01-01&to=2026-11-03')).status).toBe(400);
    expect((await get('/api/reports/supplier-debt?asOf=0000-01-01')).status).toBe(400);
    expect((await get('/api/reports/sales?from=1999-12-31&to=2026-11-03')).status).toBe(400);
  });
});

describe('A. Ventas por día de trabajo, turno, caja y medio de pago (REP-01)', () => {
  it('totales, anuladas, por día, por turno, por caja y por medio de pago (9.3 A)', async () => {
    const res = await get(`/api/reports/sales?${RANGE}`);
    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({
      report: 'sales',
      from: '2026-11-02',
      to: '2026-11-03',
      asOf: null,
      businessDayCutoff: '06:00',
    });
    expect(res.body.totals).toEqual({
      salesCount: 4,
      subtotal: '11275.00',
      discountAmount: '363.00',
      amountDue: '10912.00',
      surchargeAmount: '242.00',
      total: '11154.00',
    });
    // La anulada se informa aparte y no suma.
    expect(res.body.voided).toEqual({ salesCount: 1, total: '2420.00' });
    // V3 (martes 02:30) cuenta en el lunes.
    expect(res.body.byDay).toMatchObject([
      {
        businessDate: '2026-11-02',
        salesCount: 3,
        amountDue: '7645.00',
        surchargeAmount: '242.00',
        total: '7887.00',
      },
      {
        businessDate: '2026-11-03',
        salesCount: 1,
        amountDue: '3267.00',
        surchargeAmount: '0.00',
        total: '3267.00',
      },
    ]);
    expect(res.body.byShift).toMatchObject([
      {
        shift: 'MORNING',
        salesCount: 3,
        amountDue: '6897.00',
        surchargeAmount: '242.00',
        total: '7139.00',
      },
      { shift: 'AFTERNOON', salesCount: 0, total: '0.00' },
      { shift: 'NIGHT', salesCount: 1, amountDue: '4015.00', total: '4015.00' },
    ]);
    expect(
      res.body.byCashSession.map(
        (c: {
          cashSession: { id: number };
          amountDue: string;
          surchargeAmount: string;
          total: string;
        }) => [c.cashSession.id, c.amountDue, c.surchargeAmount, c.total],
      ),
    ).toEqual([
      [w.cash.c1, '3630.00', '242.00', '3872.00'],
      [w.cash.c2, '4015.00', '0.00', '4015.00'],
      [w.cash.c3, '3267.00', '0.00', '3267.00'],
    ]);
    // La caja #2 se ve con quien la abrió y quien la cerró.
    expect(res.body.byCashSession[1].cashSession).toMatchObject({
      status: 'CLOSED',
      businessDate: '2026-11-02',
      openedBy: { fullName: 'Beto' },
      closedBy: { fullName: 'Lucía' },
    });
    expect(
      res.body.byPaymentMethod.map(
        (m: {
          paymentMethod: { kind: string };
          paymentCount: number;
          amount: string;
          surchargeAmount: string;
          chargedAmount: string;
        }) => [m.paymentMethod.kind, m.paymentCount, m.amount, m.surchargeAmount, m.chargedAmount],
      ),
    ).toEqual([
      ['CASH', 2, '4477.00', '0.00', '4477.00'],
      ['DEBIT_CARD', 1, '4015.00', '0.00', '4015.00'],
      ['CREDIT_CARD', 1, '2420.00', '242.00', '2662.00'],
      ['QR', 0, '0.00', '0.00', '0.00'],
      ['TRANSFER', 0, '0.00', '0.00', '0.00'],
    ]);
  });

  it('cuadres: Σ por día = Σ por turno = Σ por caja = totales; medios de pago = totales', async () => {
    const { body } = await get(`/api/reports/sales?${RANGE}`);
    const sum = (rows: Record<string, string | number>[], key: string) =>
      rows.reduce((acc, r) => acc + Number(r[key]), 0);
    for (const list of [body.byDay, body.byShift, body.byCashSession]) {
      for (const key of [
        'salesCount',
        'subtotal',
        'discountAmount',
        'amountDue',
        'surchargeAmount',
        'total',
      ]) {
        expect(sum(list, key)).toBe(Number(body.totals[key]));
      }
    }
    expect(sum(body.byPaymentMethod, 'amount')).toBe(Number(body.totals.amountDue));
    expect(sum(body.byPaymentMethod, 'surchargeAmount')).toBe(Number(body.totals.surchargeAmount));
    expect(sum(body.byPaymentMethod, 'chargedAmount')).toBe(Number(body.totals.total));
  });

  it('con shift=NIGHT solo cuenta la caja #2', async () => {
    const { body } = await get(`/api/reports/sales?${RANGE}&shift=NIGHT`);
    expect(body.totals.amountDue).toBe('4015.00');
    expect(body.byCashSession).toHaveLength(1);
    expect(body.byCashSession[0].cashSession.id).toBe(w.cash.c2);
  });

  it('con un solo día (03/11) no aparece V3: es del 02/11', async () => {
    const { body } = await get('/api/reports/sales?from=2026-11-03&to=2026-11-03');
    expect(body.totals).toMatchObject({ salesCount: 1, amountDue: '3267.00' });
    expect(body.byDay).toHaveLength(1);
  });

  it('un rango sin ventas da todo en cero (200), con los 3 turnos y los 5 medios', async () => {
    const { status, body } = await get('/api/reports/sales?from=2026-01-01&to=2026-01-31');
    expect(status).toBe(200);
    expect(body.totals.salesCount).toBe(0);
    expect(body.byDay).toEqual([]);
    expect(body.byShift).toHaveLength(3);
    expect(body.byPaymentMethod).toHaveLength(5);
  });
});

describe('B. Más vendidos (REP-02, H-79 c)', () => {
  it('por importe (por defecto): gaseosa, queso, alfajor; "Varios" aparte (9.3 B)', async () => {
    const res = await get(`/api/reports/top-products?${RANGE}`);
    expect(res.status).toBe(200);
    expect(
      res.body.items.map(
        (i: {
          rank: number;
          product: { name: string };
          quantity: string;
          amount: string;
          salesCount: number;
        }) => [i.rank, i.product.name, i.quantity, i.amount, i.salesCount],
      ),
    ).toEqual([
      [1, 'Gaseosa 500 ml', '2.000', '4598.00', 2],
      [2, 'Queso de máquina por kg', '0.500', '3315.00', 1],
      [3, 'Alfajor triple', '2.000', '2299.00', 2],
    ]);
    expect(res.body.totals).toEqual({ productCount: 3, amount: '10212.00' });
    expect(res.body.miscellaneous).toEqual({ lineCount: 1, amount: '700.00' });
    // 10.212 + 700 = amountDue de A.
    expect(Number(res.body.totals.amount) + Number(res.body.miscellaneous.amount)).toBe(10912);
    expect(res.body.items[0]).toMatchObject({
      categoryName: 'Bebidas',
      subcategoryName: 'Gaseosas',
    });
  });

  it('sortBy=quantity: el empate (2 y 2) lo desempata el importe; después el queso (0,500)', async () => {
    const { body } = await get(`/api/reports/top-products?${RANGE}&sortBy=quantity`);
    expect(body.items.map((i: { product: { name: string } }) => i.product.name)).toEqual([
      'Gaseosa 500 ml',
      'Alfajor triple',
      'Queso de máquina por kg',
    ]);
  });

  it('sortBy desconocido o fuera de la lista: 400 (mapa fijo, nada se pega al SQL)', async () => {
    expect((await get(`/api/reports/top-products?${RANGE}&sortBy=name`)).status).toBe(400);
    expect(
      (await get(`/api/reports/top-products?${RANGE}&sortBy=amount;DROP TABLE sales`)).status,
    ).toBe(400);
  });

  it('paginación: los totales no cambian y `rank` sigue en la segunda página', async () => {
    const p1 = await get(`/api/reports/top-products?${RANGE}&pageSize=2&page=1`);
    const p2 = await get(`/api/reports/top-products?${RANGE}&pageSize=2&page=2`);
    expect(p1.body.items).toHaveLength(2);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.items[0].rank).toBe(3);
    expect(p2.body.totals).toEqual(p1.body.totals);
    expect(p2.body.total).toBe(3);
    // Una página fuera de rango: lista vacía, pero con los mismos totales.
    const p9 = await get(`/api/reports/top-products?${RANGE}&pageSize=2&page=9`);
    expect(p9.body.items).toEqual([]);
    expect(p9.body.totals).toEqual(p1.body.totals);
  });

  it('filtros: categoría y subcategoría; una subcategoría de otra categoría da lista vacía (200)', async () => {
    const bebidas = await get(
      `/api/reports/top-products?${RANGE}&categoryId=${w.categories.bebidas}`,
    );
    expect(bebidas.body.items).toHaveLength(1);
    expect(bebidas.body.totals).toEqual({ productCount: 1, amount: '4598.00' });
    // "Varios" no depende de la categoría.
    expect(bebidas.body.miscellaneous.amount).toBe('700.00');
    const cruzado = await get(
      `/api/reports/top-products?${RANGE}&categoryId=${w.categories.bebidas}&subcategoryId=${w.subcategories.alfajores}`,
    );
    expect(cruzado.status).toBe(200);
    expect(cruzado.body.items).toEqual([]);
    expect((await get(`/api/reports/top-products?${RANGE}&categoryId=99999`)).body.items).toEqual(
      [],
    );
  });
});

describe('C. Sin movimiento (REP-02, PA-34)', () => {
  it('activos: chicle (nunca) primero, después galletitas (30/10); no aparecen los vendidos ni "Varios"', async () => {
    const res = await get(`/api/reports/idle-products?${RANGE}`);
    expect(res.status).toBe(200);
    expect(
      res.body.items.map((i: { product: { name: string }; lastSoldDate: string | null }) => [
        i.product.name,
        i.lastSoldDate,
      ]),
    ).toEqual([
      ['Chicle menta', null],
      ['Galletitas', '2026-10-30'],
    ]);
    expect(res.body.items[0]).toMatchObject({ stockQuantity: '-4.000', categoryName: 'Golosinas' });
  });

  it('con includeInactive=true se suma el jugo viejo (desactivado, nunca vendido)', async () => {
    const { body } = await get(`/api/reports/idle-products?${RANGE}&includeInactive=true`);
    expect(body.items.map((i: { product: { name: string } }) => i.product.name)).toEqual([
      'Chicle menta',
      'Jugo viejo',
      'Galletitas',
    ]);
    expect(body.items[1].product.isActive).toBe(false);
  });

  it('un rango donde se vendieron las galletitas (30/10) las saca de la lista', async () => {
    const { body } = await get('/api/reports/idle-products?from=2026-10-30&to=2026-10-30');
    expect(body.items.map((i: { product: { name: string } }) => i.product.name)).not.toContain(
      'Galletitas',
    );
  });

  it('filtro de proveedor habitual: ninguno lo tiene -> vacío (200)', async () => {
    const { status, body } = await get(
      `/api/reports/idle-products?${RANGE}&supplierId=${w.suppliers.sur}`,
    );
    expect(status).toBe(200);
    expect(body.items).toEqual([]);
  });
});

describe('D. Ganancia sobre el neto (REP-03, solo dueño)', () => {
  it('totales, por categoría, por día y por mes (9.3 D)', async () => {
    const res = await get(`/api/reports/profit?${RANGE}`);
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({
      lineCount: 5,
      netSales: '8700.00',
      netCost: '6400.00',
      profit: '2300.00',
      markupPercent: '35.94',
    });
    expect(
      res.body.byCategory.map(
        (c: {
          category: { name: string };
          netSales: string;
          netCost: string;
          profit: string;
          markupPercent: string;
        }) => [c.category.name, c.netSales, c.netCost, c.profit, c.markupPercent],
      ),
    ).toEqual([
      ['Almacén', '3000.00', '2000.00', '1000.00', '50.00'],
      ['Bebidas', '3800.00', '3000.00', '800.00', '26.67'],
      ['Golosinas', '1900.00', '1400.00', '500.00', '35.71'],
    ]);
    expect(res.body.byCategory[1].subcategories).toMatchObject([
      { subcategory: { name: 'Gaseosas' }, profit: '800.00' },
    ]);
    expect(
      res.body.byPeriod.map(
        (p: {
          period: string;
          netSales: string;
          netCost: string;
          profit: string;
          markupPercent: string;
        }) => [p.period, p.netSales, p.netCost, p.profit, p.markupPercent],
      ),
    ).toEqual([
      ['2026-11-02', '6000.00', '4200.00', '1800.00', '42.86'],
      ['2026-11-03', '2700.00', '2200.00', '500.00', '22.73'],
    ]);
    const month = await get(`/api/reports/profit?${RANGE}&groupBy=month`);
    expect(month.body.byPeriod).toHaveLength(1);
    expect(month.body.byPeriod[0]).toMatchObject({ period: '2026-11', profit: '2300.00' });
  });

  it('el recargo y "Varios" van aparte y NO suman; sin líneas sin costo en el rango', async () => {
    const { body } = await get(`/api/reports/profit?${RANGE}`);
    expect(body.miscellaneous).toEqual({ lineCount: 1, amount: '700.00', netSales: '578.51' });
    expect(body.surchargeAmount).toBe('242.00');
    expect(body.withoutCost).toEqual({ lineCount: 0, netSales: '0.00' });
    // Si el recargo sumara daría 2.542; con la anulada (V4), 2.900.
    expect(body.totals.profit).not.toBe('2542.00');
    expect(body.totals.profit).not.toBe('2900.00');
  });

  it('el ejemplo de requisitos: $ 1.210 con IVA 21 % y costo neto $ 700 -> $ 300 (Golosinas el 02/11)', async () => {
    const { body } = await get(
      `/api/reports/profit?from=2026-11-02&to=2026-11-02&categoryId=${w.categories.golosinas}`,
    );
    expect(body.totals.profit).toBe('300.00');
    expect(body.totals.netSales).toBe('1000.00');
  });

  it('con categoryId de Bebidas: ganancia 800; "Varios" y recargo siguen siendo del rango completo', async () => {
    const { body } = await get(`/api/reports/profit?${RANGE}&categoryId=${w.categories.bebidas}`);
    expect(body.totals.profit).toBe('800.00');
    expect(body.byCategory).toHaveLength(1);
    expect(body.miscellaneous.amount).toBe('700.00');
    expect(body.surchargeAmount).toBe('242.00');
  });

  it('coincide con la suma de los grossProfit del detalle de las ventas (V1, V2, V3 y V5)', async () => {
    let total = 0;
    for (const id of [w.sales.v1, w.sales.v2, w.sales.v3, w.sales.v5]) {
      const sale = await get(`/api/sales/${id}`);
      expect(sale.status).toBe(200);
      total += Number(sale.body.grossProfit);
    }
    expect(total).toBe(2300);
  });

  it('un rango sin ventas: todo en cero y margen null', async () => {
    const { body } = await get('/api/reports/profit?from=2026-01-01&to=2026-01-02');
    expect(body.totals).toEqual({
      lineCount: 0,
      netSales: '0.00',
      netCost: '0.00',
      profit: '0.00',
      markupPercent: null,
    });
    expect(body.byCategory).toEqual([]);
  });
});

describe('E. Stock valorizado (REP-04, solo dueño)', () => {
  it('lista por valor, totales, por categoría; los negativos aparte y sin restar (9.3 E)', async () => {
    const res = await get('/api/reports/stock-valuation');
    expect(res.status).toBe(200);
    expect(
      res.body.items.map(
        (i: {
          product: { name: string; isActive: boolean };
          value: string;
          hasNoCost: boolean;
        }) => [i.product.name, i.value, i.product.isActive, i.hasNoCost],
      ),
    ).toEqual([
      ['Queso de máquina por kg', '9400.00', true, false],
      ['Alfajor triple', '7000.00', true, false],
      ['Gaseosa 500 ml', '4500.00', true, false],
      ['Jugo viejo', '1500.00', false, false],
      ['Galletitas', '0.00', true, true],
    ]);
    expect(res.body.totals).toEqual({
      productCount: 5,
      value: '22400.00',
      activeValue: '20900.00',
      inactiveValue: '1500.00',
    });
    expect(res.body.withoutCost).toEqual({ productCount: 1 });
    expect(res.body.negative).toEqual({ productCount: 1 });
    expect(res.body.totals.value).not.toBe('22000.00'); // los negativos no restan
    expect(
      res.body.byCategory.map(
        (c: { category: { name: string }; productCount: number; value: string }) => [
          c.category.name,
          c.productCount,
          c.value,
        ],
      ),
    ).toEqual([
      ['Almacén', 2, '9400.00'],
      ['Golosinas', 1, '7000.00'],
      ['Bebidas', 2, '6000.00'],
    ]);
    expect(res.body.meta).toMatchObject({ from: null, to: null, asOf: null });
  });

  it('valoriza con el costo NETO (no el final): el alfajor vale 7.000 y no 8.470', async () => {
    const { body } = await get('/api/reports/stock-valuation?search=alfajor');
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ netCostPrice: '700.00', value: '7000.00' });
  });

  it('redondeo: 0,333 kg × $ 4.999,99 = 1.664,99667 -> 1665.00', async () => {
    const queso = w.products.queso;
    await prisma.product.update({
      where: { id: queso },
      data: { stockQuantity: '0.333', netCostPrice: '4999.99', costPrice: '5524.99' },
    });
    try {
      const { body } = await get('/api/reports/stock-valuation?search=queso');
      expect(body.items[0].value).toBe('1665.00');
    } finally {
      await prisma.product.update({
        where: { id: queso },
        data: { stockQuantity: '2.35', netCostPrice: '4000', costPrice: '4420' },
      });
    }
  });

  it('paginación y filtro de categoría: los totales son del filtro, no de la página', async () => {
    const p1 = await get('/api/reports/stock-valuation?pageSize=2&page=1');
    const p2 = await get('/api/reports/stock-valuation?pageSize=2&page=2');
    expect(p1.body.items).toHaveLength(2);
    expect(p2.body.items).toHaveLength(2);
    expect(p2.body.totals).toEqual(p1.body.totals);
    const bebidas = await get(`/api/reports/stock-valuation?categoryId=${w.categories.bebidas}`);
    expect(bebidas.body.totals.value).toBe('6000.00');
  });

  it('no tiene fecha: asOf es un parámetro desconocido (400), también en la exportación', async () => {
    expect((await get('/api/reports/stock-valuation?asOf=2026-11-01')).status).toBe(400);
    expect((await get('/api/reports/stock-valuation/export?asOf=2026-11-01')).status).toBe(400);
  });
});

describe('F. Diferencias de caja (REP-05, H-80 a)', () => {
  it('lista, totales, por turno y por quien abrió (9.3 F)', async () => {
    const res = await get(`/api/reports/cash-differences?${RANGE}`);
    expect(res.status).toBe(200);
    expect(
      res.body.items.map(
        (i: {
          cashSession: { id: number };
          difference: string;
          openingDifference: string | null;
        }) => [i.cashSession.id, i.difference, i.openingDifference],
      ),
    ).toEqual([
      [w.cash.c1, '-100.00', null],
      [w.cash.c2, '50.00', '-3110.00'],
      [w.cash.c3, '0.00', '1950.00'],
    ]);
    expect(res.body.items[1].cashSession).toMatchObject({
      openedBy: { fullName: 'Beto' },
      closedBy: { fullName: 'Lucía' },
    });
    expect(res.body.items[0]).toMatchObject({
      openingCash: '5000.00',
      expectedCash: '6210.00',
      countedCash: '6110.00',
      noteCount: 1,
    });
    expect(res.body.totals).toEqual({
      sessionCount: 3,
      withDifferenceCount: 2,
      shortage: '-100.00',
      surplus: '50.00',
      net: '-50.00',
    });
    expect(res.body.byShift).toMatchObject([
      { shift: 'MORNING', sessionCount: 2, shortage: '-100.00', net: '-100.00' },
      { shift: 'AFTERNOON', sessionCount: 0, net: '0.00' },
      { shift: 'NIGHT', sessionCount: 1, surplus: '50.00', net: '50.00' },
    ]);
    // Por quien ABRIÓ: Ana (2 cajas) y Beto (1). Lucía cerró la #2 pero no abrió ninguna.
    expect(
      res.body.byUser.map(
        (u: { user: { fullName: string }; sessionCount: number; net: string }) => [
          u.user.fullName,
          u.sessionCount,
          u.net,
        ],
      ),
    ).toEqual([
      ['Ana', 2, '-100.00'],
      ['Beto', 1, '50.00'],
    ]);
  });

  it('userId filtra por quien abrió: Beto -> solo la #2; Lucía (que cerró) -> vacío', async () => {
    const beto = await get(`/api/reports/cash-differences?${RANGE}&userId=${w.userIds.beto}`);
    expect(beto.body.items).toHaveLength(1);
    expect(beto.body.items[0].cashSession.id).toBe(w.cash.c2);
    expect(beto.body.byUser).toHaveLength(1);
    const lucia = await get(`/api/reports/cash-differences?${RANGE}&userId=${w.userIds.lucia}`);
    expect(lucia.body.items).toEqual([]);
    expect(lucia.body.totals.sessionCount).toBe(0);
  });

  it('onlyWithDifference=true: solo #1 y #2, y los resúmenes también', async () => {
    const { body } = await get(`/api/reports/cash-differences?${RANGE}&onlyWithDifference=true`);
    expect(body.items).toHaveLength(2);
    expect(body.totals.sessionCount).toBe(2);
  });

  it('una caja abierta no aparece (no tiene diferencia todavía)', async () => {
    const open = await prisma.cashSession.create({
      data: {
        shift: 'AFTERNOON',
        businessDate: new Date('2026-11-03T00:00:00.000Z'),
        openedById: w.userIds.ana,
        openingCash: '1000',
      },
    });
    try {
      const { body } = await get(`/api/reports/cash-differences?${RANGE}`);
      expect(body.totals.sessionCount).toBe(3);
    } finally {
      await prisma.cashSession.delete({ where: { id: open.id } });
    }
  });
});

describe('G. Deuda con proveedores (REP-06, H-78 b)', () => {
  const debt = async (query = '', cookie = w.owner) =>
    get(`/api/reports/supplier-debt${query}`, cookie);
  const names = (items: { supplier: { name: string }; balance: string }[]) =>
    items.map((i) => [i.supplier.name, i.balance]);

  it('sin asOf: saldos de hoy, ordenados de mayor a menor (9.3 G)', async () => {
    const res = await debt();
    expect(res.status).toBe(200);
    expect(names(res.body.items)).toEqual([
      ['Distribuidora Sur', '25300.00'],
      ['Viejo proveedor', '2000.00'],
      ['Lácteos Norte', '-15000.00'],
    ]);
    expect(res.body.totals).toEqual({
      supplierCount: 3,
      owed: '27300.00',
      inFavor: '-15000.00',
      net: '12300.00',
    });
    expect(res.body.meta.asOf).toBe(todayInBuenosAires());
    expect(res.body.items[1].supplier).toMatchObject({
      isActive: false,
      whatsappPhone: '1155551234',
    });
  });

  it('includeZero=true suma los de saldo 0, entre el positivo y el negativo', async () => {
    const { body } = await debt('?includeZero=true');
    expect(names(body.items)).toEqual([
      ['Distribuidora Sur', '25300.00'],
      ['Viejo proveedor', '2000.00'],
      ['Golosinas SA', '0.00'],
      ['Lácteos Norte', '-15000.00'],
    ]);
    expect(body.totals.supplierCount).toBe(4);
  });

  it('asOf=2026-11-02 y asOf=2026-11-01', async () => {
    const d2 = await debt('?asOf=2026-11-02');
    expect(names(d2.body.items)).toEqual([
      ['Distribuidora Sur', '30300.00'],
      ['Viejo proveedor', '2000.00'],
      ['Lácteos Norte', '-15000.00'],
    ]);
    expect(d2.body.totals).toMatchObject({ owed: '32300.00', net: '17300.00' });
    expect(d2.body.meta.asOf).toBe('2026-11-02');
    const d1 = await debt('?asOf=2026-11-01');
    expect(names(d1.body.items)).toEqual([
      ['Distribuidora Sur', '40300.00'],
      ['Viejo proveedor', '2000.00'],
    ]);
    expect(d1.body.totals).toMatchObject({ owed: '42300.00', inFavor: '0.00' });
  });

  it('el saldo a una fecha es el balanceAfter de la cuenta corriente (con to=asOf)', async () => {
    const account = await get(`/api/suppliers/${w.suppliers.sur}/account?to=2026-11-02`);
    expect(account.status).toBe(200);
    expect(account.body.items[0].balanceAfter).toBe('30300.00');
    const debt2 = await debt('?asOf=2026-11-02');
    expect(debt2.body.items[0].balance).toBe(account.body.items[0].balanceAfter);
    // El `balance` de la ruta de la cuenta corriente sigue siendo el de hoy.
    expect(account.body.balance).toBe('25300.00');
  });

  it('últimas fechas a una fecha: la compra anulada después de asOf todavía cuenta', async () => {
    const d1 = await debt('?asOf=2026-11-01&includeZero=true');
    const lacteos = d1.body.items.find(
      (i: { supplier: { name: string } }) => i.supplier.name === 'Lácteos Norte',
    );
    expect(lacteos).toMatchObject({
      balance: '0.00',
      lastPurchaseDate: '2026-11-01',
      lastPaymentDate: '2026-11-01',
    });
    const d2 = await debt('?asOf=2026-11-02');
    const lacteos2 = d2.body.items.find(
      (i: { supplier: { name: string } }) => i.supplier.name === 'Lácteos Norte',
    );
    expect(lacteos2.lastPurchaseDate).toBeNull();
    const sur2 = d2.body.items.find(
      (i: { supplier: { name: string } }) => i.supplier.name === 'Distribuidora Sur',
    );
    expect(sur2.lastPaymentDate).toBe('2026-11-02');
    const sur = (await debt()).body.items[0];
    expect(sur.lastPaymentDate).toBe('2026-11-03');
  });

  it('asOf de mañana: 400 con path asOf; formato inválido: 400', async () => {
    const tomorrow = new Date(`${todayInBuenosAires()}T00:00:00.000Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const res = await debt(`?asOf=${tomorrow.toISOString().slice(0, 10)}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.fields[0].path).toBe('asOf');
    expect((await debt('?asOf=02/11/2026')).status).toBe(400);
  });

  it('el encargado también lo ve (REP-06)', async () => {
    expect((await debt('', w.manager)).status).toBe(200);
  });

  it('búsqueda por nombre (sin acentos ni mayúsculas)', async () => {
    const { body } = await debt('?search=lacteos');
    expect(names(body.items)).toEqual([['Lácteos Norte', '-15000.00']]);
  });
});

describe('Para reponer (REP-07): la ruta existente y su exportación', () => {
  it('GET /api/stock/restock sigue igual: el chicle (stock -4, mínimo 0)', async () => {
    const res = await get('/api/stock/restock', w.manager);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { name: string }) => i.name)).toEqual(['Chicle menta']);
  });
});

describe('Permisos (matriz y PA-03)', () => {
  const JSON_ROUTES = [
    'sales',
    'top-products',
    'idle-products',
    'profit',
    'stock-valuation',
    'cash-differences',
    'supplier-debt',
    'miscellaneous-sales',
  ];
  const query = (k: string) =>
    ['stock-valuation', 'supplier-debt'].includes(k) ? '' : `?${RANGE}`;
  const OWNER_ONLY = ['profit', 'stock-valuation'];

  it('el empleado recibe 403 en las 8 rutas JSON, en restock y en las 9 exportaciones', async () => {
    for (const k of JSON_ROUTES) {
      expect((await get(`/api/reports/${k}${query(k)}`, w.employee)).status, k).toBe(403);
    }
    for (const k of [...JSON_ROUTES, 'restock']) {
      const q = k === 'restock' ? '' : query(k);
      expect((await get(`/api/reports/${k}/export${q}`, w.employee)).status, `export ${k}`).toBe(
        403,
      );
    }
    expect((await get('/api/stock/restock', w.employee)).status).toBe(403);
  });

  it('el encargado recibe 403 en ganancia y stock valorizado (también en sus exportaciones)', async () => {
    for (const k of OWNER_ONLY) {
      const res = await get(`/api/reports/${k}${query(k)}`, w.manager);
      expect(res.status, k).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(
        (await get(`/api/reports/${k}/export${query(k)}`, w.manager)).status,
        `export ${k}`,
      ).toBe(403);
    }
  });

  it('sin sesión: 401', async () => {
    expect((await w.client.get(`/api/reports/sales?${RANGE}`)).status).toBe(401);
    expect((await w.client.get(`/api/reports/sales/export?${RANGE}`)).status).toBe(401);
  });

  it('el encargado ve los demás (200) y ninguna respuesta suya trae claves de costo, ganancia ni valor', async () => {
    const forbidden = [...COST_KEYS, 'unitCost', 'profit', 'markupPercent', 'value', 'grossProfit'];
    for (const k of JSON_ROUTES.filter((r) => !OWNER_ONLY.includes(r))) {
      const res = await get(`/api/reports/${k}${query(k)}`, w.manager);
      expect(res.status, k).toBe(200);
      expect(findKeys(res.body, forbidden), k).toEqual([]);
    }
    const restock = await get('/api/stock/restock', w.manager);
    expect(findKeys(restock.body, forbidden)).toEqual([]);
  });

  it('por la puerta remota: dueño y encargado reciben 200 (access any)', async () => {
    const limiter = new LoginLimiter(testConfig().login);
    const remote = clientFor(buildTestApp('remote', { prisma, loginLimiter: limiter }), 'remote');
    const login = async (username: string) => {
      const res = await remote.post('/api/auth/login', { username, password: PASSWORD });
      expect(res.status).toBe(200);
      return sessionCookie(res);
    };
    const owner = await login('dueno');
    const manager = await login('encargado');
    expect((await remote.get(`/api/reports/profit?${RANGE}`, owner)).status).toBe(200);
    expect((await remote.get(`/api/reports/sales?${RANGE}`, manager)).status).toBe(200);
    expect((await remote.get(`/api/reports/sales/export?${RANGE}`, manager)).status).toBe(200);
    expect((await remote.get(`/api/reports/profit?${RANGE}`, manager)).status).toBe(403);
  });
});

describe('Validación de las queries', () => {
  const PERIOD = [
    'sales',
    'top-products',
    'idle-products',
    'profit',
    'cash-differences',
    'miscellaneous-sales',
  ];

  it('sin from o sin to: 400; from posterior a to: 400 con path "to"', async () => {
    expect((await get('/api/reports/sales?to=2026-11-03')).status).toBe(400);
    expect((await get('/api/reports/sales?from=2026-11-03')).status).toBe(400);
    expect((await get('/api/reports/sales')).status).toBe(400);
    const res = await get('/api/reports/sales?from=2026-11-03&to=2026-11-02');
    expect(res.status).toBe(400);
    expect(res.body.error.details.fields[0].path).toBe('to');
    expect((await get('/api/reports/sales?from=2026-02-30&to=2026-03-01')).status).toBe(400);
  });

  it('366 días: 200; 367 días: 400, en las 6 rutas por período y en sus exportaciones (H-81 a)', async () => {
    for (const k of PERIOD) {
      expect((await get(`/api/reports/${k}?from=2026-01-01&to=2027-01-01`)).status, k).toBe(200);
      const long = await get(`/api/reports/${k}?from=2026-01-01&to=2027-01-02`);
      expect(long.status, k).toBe(400);
      expect(long.body.error.details.fields[0].path).toBe('to');
      expect(long.body.error.details.fields[0].message).toContain('366');
      expect(
        (await get(`/api/reports/${k}/export?from=2026-01-01&to=2027-01-02`)).status,
        `export ${k}`,
      ).toBe(400);
    }
  });

  it('parámetro desconocido: 400; page/pageSize en una exportación: 400', async () => {
    expect((await get(`/api/reports/sales?${RANGE}&foo=1`)).status).toBe(400);
    expect((await get(`/api/reports/sales/export?${RANGE}&page=1`)).status).toBe(400);
    expect((await get(`/api/reports/top-products/export?${RANGE}&pageSize=10`)).status).toBe(400);
    expect((await get('/api/reports/restock/export?page=1')).status).toBe(400);
    expect((await get('/api/reports/restock/export?asOf=2026-11-01')).status).toBe(400);
  });

  it('ids de filtro inexistentes no son error: la lista sale vacía', async () => {
    expect((await get(`/api/reports/cash-differences?${RANGE}&userId=99999`)).body.items).toEqual(
      [],
    );
    expect(
      (await get(`/api/reports/miscellaneous-sales?${RANGE}&userId=99999`)).body.items,
    ).toEqual([]);
  });
});

describe('Los reportes no cambian datos', () => {
  it('después de pedirlos todos, las tablas quedan iguales', async () => {
    const snapshot = async () => ({
      sales: await prisma.sale.count(),
      saleItems: await prisma.saleItem.count(),
      cash: JSON.stringify(await prisma.cashSession.findMany({ orderBy: { id: 'asc' } })),
      products: JSON.stringify(await prisma.product.findMany({ orderBy: { id: 'asc' } })),
      entries: await prisma.supplierAccountEntry.count(),
      // Las exportaciones SÍ auditan (REPORT_EXPORT); lo demás de la auditoría no se toca.
      audit: await prisma.auditLog.count({
        where: { action: { notIn: ['LOGIN', 'REPORT_EXPORT'] } },
      }),
    });
    const before = await snapshot();
    for (const k of [
      'sales',
      'top-products',
      'idle-products',
      'profit',
      'cash-differences',
      'miscellaneous-sales',
    ]) {
      await get(`/api/reports/${k}?${RANGE}`);
      await get(`/api/reports/${k}/export?${RANGE}`);
    }
    for (const k of ['stock-valuation', 'supplier-debt']) {
      await get(`/api/reports/${k}`);
      await get(`/api/reports/${k}/export`);
    }
    await get('/api/reports/restock/export');
    expect(await snapshot()).toEqual(before);
    // 6 con rango + 2 de foto + restock = 9 exportaciones, una fila de auditoría cada una.
    const exported = await prisma.auditLog.count({ where: { action: 'REPORT_EXPORT' } });
    expect(exported).toBeGreaterThanOrEqual(9);
  });
});
