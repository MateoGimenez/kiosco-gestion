// Etapa 7: reportes y Excel (plan 4.7, "Cómo probarlo" y `docs/api/reportes.md` 13 y 14).
// Los datos se arman por la base de pruebas con fechas de MARZO 2026 (días de trabajo 02/03 y 03/03),
// lejos de "hoy", para no mezclarse con lo que cargan los demás specs. Nombres propios con "Reportes E2E".
//
// Datos (días de trabajo 02/03/2026 y 03/03/2026):
//   S1  lun 02/03 10:00  Vendedora: 1 alfajor $ 1.210                     (efectivo)
//   S2  lun 02/03 11:00  Vendedora: 1 alfajor $ 1.210 + Varios $ 300 "Bolsa" (crédito, recargo 10 % = 151)
//   S3  mar 03/03 09:00  Vendedor:  Varios $ 700 "Pila AA"                 (efectivo)
//   Vendido (sin recargo) 3.420 · Recargo 151 · Cobrado 3.571 · Ganancia 2 x (1.000 - 700) = 600.
//   Proveedor: saldo inicial +10.000 (01/03) y pago -4.000 (03/03): al 02/03 debemos 10.000; hoy, 6.000.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Download, Page } from '@playwright/test';
import readXlsxFile from 'read-excel-file/node';
import { users } from './credentials';
import { db, disconnectDb } from './db';
import { expect, test } from './fixtures';
import { closeOpenCashViaApi, loginAs } from './helpers';

const SELLER_A = 'Vendedora Reportes E2E';
const SELLER_B = 'Vendedor Reportes E2E';
const PRODUCT = { name: 'Alfajor Reportes E2E', barcode: '7790000004011' };
const SUPPLIER = 'Proveedor Reportes E2E';
const FROM = '2026-03-02';
const TO = '2026-03-03';

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

/** "$ 3.420" (el espacio puede ser común o fino) como expresión regular exacta. */
const money = (text: string) => new RegExp(`^${text.replace('$', '\\$').replace(/ /g, '\\s')}$`);

/** Convierte "$ 3.420" o "$ 1.510,50" en número. */
function moneyToNumber(text: string): number {
  const cleaned = text.replace(/[^\d,-]/g, '').replace(',', '.');
  return Number(cleaned);
}

async function setRange(page: Page, from: string, to: string): Promise<void> {
  await page.getByLabel('Desde').fill(from);
  await page.getByLabel('Hasta').fill(to);
}

/** Valor mostrado en una tarjeta de totales (`<dt>` + `<dd>`). */
async function totalOf(page: Page, label: string): Promise<string> {
  const card = page
    .locator('dl.rtotals > div')
    .filter({ has: page.getByText(label, { exact: true }) });
  return (await card.locator('dd').innerText()).trim();
}

/** Baja el Excel con el botón de la pantalla y lo lee: `{ nombre del archivo, hojas }`. */
async function downloadWorkbook(
  page: Page,
): Promise<{ fileName: string; sheets: Record<string, unknown[][]> }> {
  const downloadPromise: Promise<Download> = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar a Excel' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  const sheets = await readXlsxFile(await readFile(path));
  return {
    fileName: download.suggestedFilename(),
    sheets: Object.fromEntries(sheets.map((s) => [s.sheet, s.data])),
  };
}

function rowOf(rows: unknown[][], label: string): unknown[] {
  const row = rows.find((r) => r[0] === label);
  if (!row) throw new Error(`No hay una fila "${label}"`);
  return row;
}

interface SaleSeed {
  userId: number;
  cashSessionId: number;
  createdAt: string;
  businessDate: string;
  payment: { kind: 'CASH' | 'CREDIT_CARD'; amount: string; surcharge: string; percent: string };
  total: string;
  items: { productId: number; description?: string; price: string; net: string; cost: string }[];
}

async function createSale(
  seed: SaleSeed,
  paymentMethodId: number,
  productName: (id: number) => string,
) {
  const subtotal = seed.items.reduce((sum, i) => sum + Number(i.price), 0);
  await db().sale.create({
    data: {
      cashSessionId: seed.cashSessionId,
      userId: seed.userId,
      clientRequestId: randomUUID(),
      requestHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
      businessDate: day(seed.businessDate),
      status: 'COMPLETED',
      subtotal: subtotal.toFixed(2),
      discountAmount: '0',
      surchargeAmount: seed.payment.surcharge,
      total: seed.total,
      createdAt: new Date(seed.createdAt),
      items: {
        create: seed.items.map((i) => ({
          productId: i.productId,
          productName: productName(i.productId),
          customDescription: i.description ?? null,
          saleUnit: 'UNIT' as const,
          quantity: '1',
          unitPrice: i.price,
          unitNetCost: i.cost === '0' ? '0' : i.cost,
          unitCost: i.cost === '0' ? '0' : (Number(i.cost) * 1.21).toFixed(2),
          vatRatePercent: '21',
          lineSubtotal: i.price,
          discountAmount: '0',
          lineTotal: i.price,
          lineNetTotal: i.net,
        })),
      },
      payments: {
        create: [
          {
            paymentMethodId,
            amount: seed.payment.amount,
            surchargeBase: seed.payment.amount,
            surchargePercent: seed.payment.percent,
            surchargeAmount: seed.payment.surcharge,
          },
        ],
      },
    },
  });
}

test.describe.configure({ mode: 'serial' });

test.describe('reportes: filtros, Excel y permisos', () => {
  test.beforeAll(async () => {
    await closeOpenCashViaApi(users.owner());
    const prisma = db();

    const mkUser = (username: string, fullName: string) =>
      prisma.user.create({
        data: { username, fullName, role: 'EMPLOYEE', passwordHash: 'no-se-usa-para-entrar' },
      });
    const sellerA = await mkUser('vendedora.reportes.e2e', SELLER_A);
    const sellerB = await mkUser('vendedor.reportes.e2e', SELLER_B);

    const subcategory = await prisma.subcategory.findFirstOrThrow({ where: { name: 'Gaseosas' } });
    const product = await prisma.product.create({
      data: {
        name: PRODUCT.name,
        barcode: PRODUCT.barcode,
        subcategoryId: subcategory.id,
        saleUnit: 'UNIT',
        vatRatePercent: '21',
        netCostPrice: '700',
        costPrice: '847',
        salePrice: '1210',
        stockQuantity: '10',
      },
    });
    const misc = await prisma.product.findFirstOrThrow({ where: { isMiscellaneous: true } });
    const methods = await prisma.paymentMethod.findMany();
    const method = (kind: string) => methods.find((m) => m.kind === kind)!.id;

    // Desde la etapa 8 la base NO deja insertar ventas en una caja cerrada (trigger CASH_SESSION_NOT_OPEN, y solo
    // puede haber una caja abierta a la vez): se abre la caja, se cargan sus ventas y recién entonces se cierra.
    const withSession = async (
      openedById: number,
      closedById: number,
      shift: 'MORNING' | 'AFTERNOON',
      date: string,
      counted: string,
      fill: (cashSessionId: number) => Promise<void>,
    ) => {
      const open = await prisma.cashSession.create({
        data: {
          shift,
          businessDate: day(date),
          openedById,
          openedAt: new Date(`${date}T11:00:00.000Z`),
          openingCash: '1000',
          status: 'OPEN',
        },
      });
      await fill(open.id);
      await prisma.cashSession.update({
        where: { id: open.id },
        data: {
          status: 'CLOSED',
          closedById,
          closedAt: new Date(`${date}T20:00:00.000Z`),
          countedCash: counted,
          expectedCash: '1000',
          difference: String(Number(counted) - 1000),
        },
      });
    };

    const alfajor = (price = '1210') => ({
      productId: product.id,
      price,
      net: '1000.00',
      cost: '700',
    });
    const names = new Map([
      [product.id, PRODUCT.name],
      [misc.id, 'Varios'],
    ]);
    const nameOf = (id: number) => names.get(id)!;
    const miscLine = (price: string, description: string) => ({
      productId: misc.id,
      description,
      price,
      net: (Number(price) / 1.21).toFixed(2),
      cost: '0',
    });

    await withSession(sellerA.id, sellerA.id, 'MORNING', FROM, '1000', async (cashMonday) => {
      await createSale(
        {
          userId: sellerA.id,
          cashSessionId: cashMonday,
          createdAt: '2026-03-02T13:00:00.000Z',
          businessDate: FROM,
          payment: { kind: 'CASH', amount: '1210', surcharge: '0', percent: '0' },
          total: '1210',
          items: [alfajor()],
        },
        method('CASH'),
        nameOf,
      );
      await createSale(
        {
          userId: sellerA.id,
          cashSessionId: cashMonday,
          createdAt: '2026-03-02T14:00:00.000Z',
          businessDate: FROM,
          payment: { kind: 'CREDIT_CARD', amount: '1510', surcharge: '151', percent: '10' },
          total: '1661',
          items: [alfajor(), miscLine('300', 'Bolsa')],
        },
        method('CREDIT_CARD'),
        nameOf,
      );
    });
    await withSession(sellerB.id, sellerA.id, 'MORNING', TO, '1050', async (cashTuesday) => {
      await createSale(
        {
          userId: sellerB.id,
          cashSessionId: cashTuesday,
          createdAt: '2026-03-03T12:00:00.000Z',
          businessDate: TO,
          payment: { kind: 'CASH', amount: '700', surcharge: '0', percent: '0' },
          total: '700',
          items: [miscLine('700', 'Pila AA')],
        },
        method('CASH'),
        nameOf,
      );
    });

    const supplier = await prisma.supplier.create({ data: { name: SUPPLIER } });
    const owner = await prisma.user.findFirstOrThrow({
      where: { username: users.owner().username },
    });
    await prisma.supplierAccountEntry.create({
      data: {
        supplierId: supplier.id,
        type: 'OPENING_BALANCE',
        amount: '10000',
        entryDate: day('2026-03-01'),
        userId: owner.id,
      },
    });
    await prisma.supplierAccountEntry.create({
      data: {
        supplierId: supplier.id,
        type: 'PAYMENT',
        amount: '-4000',
        entryDate: day('2026-03-03'),
        userId: owner.id,
        paymentSource: 'BANK_TRANSFER',
      },
    });
  });

  test.afterAll(async () => {
    await disconnectDb();
  });

  test('encargado: filtra Ventas, baja el Excel y los totales coinciden con la pantalla', async ({
    page,
  }) => {
    await loginAs(page, users.manager());
    await page.getByRole('link', { name: 'Reportes' }).first().click();
    await expect(page.getByRole('heading', { name: 'Reportes', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: /^Ventas Lo vendido/ }).click();
    await expect(page.getByRole('heading', { name: 'Ventas', level: 1 })).toBeVisible();

    await setRange(page, FROM, TO);
    await expect(page.getByText(/Cada día de trabajo empieza a las 06:00/)).toBeVisible();
    await expect(page.locator('dl.rtotals dd').first()).toHaveText(money('$ 3.420'));
    expect(await totalOf(page, 'Vendido')).toMatch(money('$ 3.420'));
    expect(await totalOf(page, 'Recargo de crédito')).toMatch(money('$ 151'));
    expect(await totalOf(page, 'Cobrado')).toMatch(money('$ 3.571'));
    expect(await totalOf(page, 'Ventas')).toBe('3');

    // Por día: lunes con 2 ventas y martes con 1.
    const byDay = page.getByRole('region', { name: 'Ventas por día de trabajo' });
    await expect(byDay.getByRole('row')).toHaveCount(1 + 2 + 1); // encabezado + 2 días + total

    const { fileName, sheets } = await downloadWorkbook(page);
    expect(fileName).toBe(`ventas-${FROM}-al-${TO}.xlsx`);
    await expect(page.getByText(`Listo, se bajó ${fileName}.`)).toBeVisible();

    const resumen = sheets['Resumen']!;
    expect(rowOf(resumen, 'Vendido sin recargo')[1]).toBe(3420);
    expect(rowOf(resumen, 'Recargo de crédito')[1]).toBe(151);
    expect(rowOf(resumen, 'Cobrado')[1]).toBe(3571);
    // Los mismos números que se ven en la pantalla.
    expect(rowOf(resumen, 'Vendido sin recargo')[1]).toBe(
      moneyToNumber(await totalOf(page, 'Vendido')),
    );
    expect(rowOf(resumen, 'Recargo de crédito')[1]).toBe(
      moneyToNumber(await totalOf(page, 'Recargo de crédito')),
    );
    expect(rowOf(resumen, 'Cobrado')[1]).toBe(moneyToNumber(await totalOf(page, 'Cobrado')));
    const porDia = sheets['Por día']!;
    expect(porDia.slice(6, 9).map((r) => r.slice(1))).toEqual([
      [2, 2720, 151, 2871],
      [1, 700, 0, 700],
      [3, 3420, 151, 3571],
    ]);
    expect(String(porDia[2]![0])).toContain('Días de trabajo del 02/03/2026 al 03/03/2026');
  });

  test('un rango de más de 366 días avisa y no pide nada', async ({ page }) => {
    await loginAs(page, users.manager());
    await page.goto('/reportes/ventas');
    await setRange(page, '2025-01-01', '2026-03-03');
    await expect(page.getByRole('alert').filter({ hasText: 'hasta 366 días' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Exportar a Excel' })).toBeDisabled();
  });

  test('encargado: no ve Ganancia ni Stock valorizado en el menú ni entrando por la dirección', async ({
    page,
  }) => {
    await loginAs(page, users.manager());
    await page.goto('/reportes');
    await expect(page.getByRole('link', { name: /^Ventas Lo vendido/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Ganancia/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Stock valorizado/ })).toHaveCount(0);
    await expect(page.getByText('Solo dueño')).toHaveCount(0);

    for (const path of ['/reportes/ganancia', '/reportes/stock-valorizado']) {
      await page.goto(path);
      await expect(
        page.getByRole('heading', { name: 'No tenés permiso para ver esta pantalla' }),
      ).toBeVisible();
    }

    // El servidor también lo corta (el encargado no se salta el menú con un pedido directo).
    const status = await page.evaluate(async () => {
      const res = await fetch('/api/reports/profit?from=2026-03-02&to=2026-03-03', {
        headers: { 'X-Kiosco': '1' },
      });
      return res.status;
    });
    expect(status).toBe(403);
  });

  test('dueño: Ganancia muestra el total y el recargo y "Varios" quedan aparte', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/reportes');
    await page.getByRole('link', { name: /^Ganancia/ }).click();
    await expect(page.getByRole('heading', { name: 'Ganancia', level: 1 })).toBeVisible();
    await setRange(page, FROM, TO);
    // 2 alfajores: neto 1.000 - costo 700 = 300 cada uno.
    await expect(page.getByText(/Recargo de crédito.*no suma a la ganancia/)).toBeVisible();
    expect(await totalOf(page, 'Ganancia')).toMatch(/^\$\s600(,00)?$/);
    expect(await totalOf(page, 'Costo')).toMatch(/^\$\s1\.400(,00)?$/);
  });

  test('deuda con proveedores: "Saldos al" una fecha pasada, y el Excel sale a esa fecha', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/reportes/deuda-proveedores');
    const row = page.getByRole('row').filter({ hasText: SUPPLIER });
    // Hoy: 10.000 - 4.000.
    await expect(row).toContainText(/\$\s6\.000/);

    await page.getByLabel('Saldos al').fill('2026-03-02');
    await expect(
      page.getByRole('heading', { name: 'Deuda con proveedores al 02/03/2026' }),
    ).toBeVisible();
    await expect(page.getByText('Movimientos con fecha hasta ese día, incluido.')).toBeVisible();
    await expect(row).toContainText(/\$\s10\.000/);
    expect(await totalOf(page, 'Le debemos')).toMatch(/^\$\s10\.000(,00)?$/);

    const { fileName, sheets } = await downloadWorkbook(page);
    expect(fileName).toBe('deuda-proveedores-2026-03-02.xlsx');
    const sheet = sheets['Deuda']!;
    expect(sheet[2]![0]).toBe(
      'Saldos al 02/03/2026 (movimientos con fecha hasta ese día, incluido)',
    );
    expect(rowOf(sheet, SUPPLIER)[2]).toBe(10000);
    expect(rowOf(sheet, 'Le debemos')[2]).toBe(10000);
    expect(rowOf(sheet, 'Neto')[2]).toBe(10000);

    // El saldo a esa fecha es el de la cuenta corriente del proveedor a ese día (saldo inicial, sin el pago del 03/03).
    const supplier = await db().supplier.findFirstOrThrow({ where: { name: SUPPLIER } });
    const entries = await db().supplierAccountEntry.findMany({
      where: { supplierId: supplier.id, entryDate: { lte: day('2026-03-02') } },
    });
    expect(entries.reduce((sum, e) => sum + Number(e.amount), 0)).toBe(10000);

    // Volver a hoy: el saldo actual.
    await page.getByRole('button', { name: 'Volver a hoy' }).click();
    await expect(
      page.getByRole('heading', { name: 'Deuda con proveedores', exact: true }),
    ).toBeVisible();
    await expect(row).toContainText(/\$\s6\.000/);
  });

  test('"Varios": resumen Por vendedor (importe primero), filtro por vendedor y hoja del Excel', async ({
    page,
  }) => {
    await loginAs(page, users.manager());
    await page.goto('/reportes/ventas-varios');
    await setRange(page, FROM, TO);

    const byUser = page.getByRole('region', { name: 'Ventas de Varios por vendedor' });
    await expect(byUser.getByRole('row')).toHaveCount(1 + 2 + 1);
    // El que más importe tiene, primero: Vendedor 700 y después Vendedora 300 (aunque ambos tienen 1).
    await expect(byUser.getByRole('row').nth(1)).toContainText(SELLER_B);
    await expect(byUser.getByRole('row').nth(1)).toContainText(/\$\s700/);
    await expect(byUser.getByRole('row').nth(2)).toContainText(SELLER_A);
    await expect(byUser.getByRole('row').nth(2)).toContainText(/\$\s300/);
    // Total del resumen = total del reporte.
    await expect(byUser.getByRole('row').nth(3)).toContainText(/Total\s*2\s*\$\s1\.000/);
    expect(await totalOf(page, 'Cobrado como Varios')).toMatch(/^\$\s1\.000(,00)?$/);
    expect(await totalOf(page, 'Cantidad')).toBe('2');

    const { fileName, sheets } = await downloadWorkbook(page);
    expect(fileName).toBe(`ventas-varios-${FROM}-al-${TO}.xlsx`);
    const porVendedor = sheets['Por vendedor']!;
    expect(porVendedor[6]).toEqual([SELLER_B, 1, 700]);
    expect(porVendedor[7]).toEqual([SELLER_A, 1, 300]);
    expect(rowOf(porVendedor, 'Total').slice(1)).toEqual([2, 1000]);

    // El filtro de vendedor deja solo sus líneas, y el total.
    await page.getByLabel('Vendedor', { exact: true }).selectOption({ label: SELLER_A });
    await expect(
      page.getByRole('region', { name: 'Líneas de Varios' }).getByRole('row'),
    ).toHaveCount(2);
    await expect(page.getByRole('region', { name: 'Líneas de Varios' })).toContainText('Bolsa');
    await expect(page.getByRole('region', { name: 'Líneas de Varios' })).not.toContainText(
      'Pila AA',
    );
    expect(await totalOf(page, 'Cobrado como Varios')).toMatch(/^\$\s300(,00)?$/);
  });
});
