// Etapa 6: precios (plan 4.6, "Cómo probarlo" pasos 1 a 4).
// Un circuito en orden (serial): aumento masivo por proveedor con un producto destildado y su historial,
// y una compra con costo mayor, con el aviso, "Usar el sugerido" y el precio nuevo en la ficha.
// Los productos son propios de este archivo (`SEED_PRICING`) y se crean por la base de pruebas.
import type { Page } from '@playwright/test';
import { SEED_CATALOG, SEED_PRICING, users } from './credentials';
import { db, disconnectDb } from './db';
import { expect, test } from './fixtures';
import { closeOpenCashViaApi, loginAs } from './helpers';

const {
  bulkSupplier,
  cookies,
  nougat,
  gum,
  purchaseSupplier,
  soda,
  category,
  candyA,
  candyB,
  bar,
} = SEED_PRICING;

/** "$ 1.700" (el espacio puede ser común o fino). */
const money = (text: string) => new RegExp(text.replace('$', '\\$').replace(/ /g, '\\s'));

async function productByBarcode(barcode: string) {
  return db().product.findUniqueOrThrow({ where: { barcode } });
}

async function salePrice(barcode: string): Promise<string> {
  return (await productByBarcode(barcode)).salePrice.toFixed(2);
}

async function addProductLine(page: Page, barcode: string): Promise<void> {
  await page.getByLabel('Buscar el producto por código de barras o nombre').fill(barcode);
  await page.keyboard.press('Enter');
}

test.describe.configure({ mode: 'serial' });

test.describe('precios: aumento masivo y precio después de una compra', () => {
  test.beforeAll(async () => {
    await closeOpenCashViaApi(users.owner());
    const subcategory = await db().subcategory.findFirstOrThrow({
      where: { name: SEED_CATALOG.subcategory },
    });
    const supplier = await db().supplier.create({ data: { name: bulkSupplier.name } });
    const other = await db().supplier.create({ data: { name: purchaseSupplier.name } });
    const base = { subcategoryId: subcategory.id, saleUnit: 'UNIT' as const, vatRatePercent: '21' };
    const make = (
      product: { name: string; barcode: string },
      cost: [string, string],
      price: string,
      defaultSupplierId: number,
    ) =>
      db().product.create({
        data: {
          ...base,
          name: product.name,
          barcode: product.barcode,
          netCostPrice: cost[0],
          costPrice: cost[1],
          salePrice: price,
          stockQuantity: '10',
          defaultSupplierId,
        },
      });
    await make(cookies, ['1000', '1210'], '1500', supplier.id);
    await make(nougat, ['500', '605'], '800', supplier.id);
    await make(gum, ['2000', '2420'], '3000', supplier.id);
    await make(soda, ['700', '847'], '1200', other.id);

    // Categoría propia (margen 30 %) con dos subcategorías, para el aumento sobre el precio.
    const own = await db().category.create({ data: { name: category.name, marginPercent: '30' } });
    const candy = await db().subcategory.create({
      data: { categoryId: own.id, name: category.candy },
    });
    const chocolate = await db().subcategory.create({
      data: { categoryId: own.id, name: category.chocolate },
    });
    const sell = (
      product: { name: string; barcode: string },
      subcategoryId: number,
      price: string,
    ) =>
      db().product.create({
        data: {
          ...base,
          subcategoryId,
          name: product.name,
          barcode: product.barcode,
          netCostPrice: '100',
          costPrice: '121',
          salePrice: price,
          stockQuantity: '10',
        },
      });
    await sell(candyA, candy.id, '1000');
    await sell(candyB, candy.id, '1234');
    await sell(bar, chocolate.id, '800');
  });

  test.afterAll(async () => {
    await disconnectDb();
  });

  test('aumento del 8 % sobre el costo del proveedor con un producto destildado', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/pricing/aumento-masivo');
    await expect(page.getByRole('heading', { level: 1, name: 'Aumento masivo' })).toBeVisible();

    await page.getByLabel('Proveedor', { exact: true }).selectOption({ label: bulkSupplier.name });
    await page.getByRole('radio', { name: /^El costo/ }).check();
    await page.getByLabel('Porcentaje de aumento (%)').fill('8');
    await page.getByRole('button', { name: 'Ver vista previa' }).click();

    // La vista previa no guarda nada: los tres productos siguen como estaban.
    await expect(page.getByRole('heading', { name: 'Vista previa' })).toBeVisible();
    const list = page.getByRole('list', { name: 'Productos que cambian' });
    await expect(list.getByRole('listitem').filter({ hasText: cookies.name })).toContainText(
      money('$ 1.700'),
    );
    await expect(list.getByRole('listitem').filter({ hasText: nougat.name })).toContainText(
      money('$ 850'),
    );
    await expect(page.getByRole('status', { name: 'Resumen del aumento' })).toContainText('3 de 3');
    expect(await salePrice(cookies.barcode)).toBe('1500.00');

    // Se destilda uno: el resumen pasa a "2 de 3" y el botón dice 2 productos.
    await list.getByRole('checkbox', { name: `Incluir ${gum.name}` }).uncheck();
    await expect(page.getByRole('status', { name: 'Resumen del aumento' })).toContainText('2 de 3');
    await expect(list.getByRole('listitem').filter({ hasText: gum.name })).toContainText(
      'No cambia',
    );
    await page.getByRole('button', { name: 'Aplicar aumento a 2 productos' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('1 producto sin tildar no cambia');
    await dialog.getByRole('button', { name: 'Aplicar aumento' }).click();
    await expect(page.getByText('Listo: se actualizaron 2 productos')).toBeVisible();

    // Lo guardado: los tildados suben, el destildado queda y no tiene ningún cambio.
    const c = await productByBarcode(cookies.barcode);
    expect([c.netCostPrice, c.costPrice, c.salePrice].map((v) => v?.toFixed(2))).toEqual([
      '1080.00',
      '1306.80',
      '1700.00',
    ]);
    expect(await salePrice(nougat.barcode)).toBe('850.00');
    const g = await productByBarcode(gum.barcode);
    expect([g.netCostPrice, g.costPrice, g.salePrice].map((v) => v?.toFixed(2))).toEqual([
      '2000.00',
      '2420.00',
      '3000.00',
    ]);
    expect(await db().priceChange.count({ where: { productId: g.id } })).toBe(0);
    expect(await db().priceChange.count({ where: { source: 'BULK_UPDATE' } })).toBe(2);
    const bulk = await db().bulkPriceUpdate.findFirstOrThrow();
    expect([bulk.productsAffected, bulk.productsExcluded]).toEqual([2, 1]);
  });

  test('el producto cambiado muestra el aumento en su historial y el destildado no tiene cambios', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    const changed = await productByBarcode(cookies.barcode);
    await page.goto(`/productos/${changed.id}`);
    await expect(page.getByRole('region', { name: 'Venta' })).toContainText('1.700');
    const history = page.getByRole('list', { name: 'Cambios de precio' });
    await expect(history.getByRole('listitem').filter({ hasText: 'Aumento n.º' })).toHaveCount(1);
    await expect(history).toContainText('+8 % sobre el costo');
    await expect(history).toContainText(money('$ 1.500'));

    const untouched = await productByBarcode(gum.barcode);
    await page.goto(`/productos/${untouched.id}`);
    await expect(page.getByRole('region', { name: 'Venta' })).toContainText('3.000');
    await expect(page.getByText('Todavía no hay cambios de precio.')).toBeVisible();
  });

  test('una compra con costo mayor avisa, acepta el sugerido y deja el precio nuevo en la ficha', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/compras/nueva');
    await page.getByLabel('Proveedor').selectOption({ label: purchaseSupplier.name });
    await addProductLine(page, soda.barcode);
    const line = page.getByRole('listitem', { name: new RegExp(`^Línea 1: ${soda.name}`) });
    await line.getByRole('radio', { name: 'Por unidad' }).check();
    await line.getByLabel('Cantidad').fill('4');
    await line.getByLabel('Costo sin IVA por unidad').fill('833,33');
    await page.getByRole('button', { name: 'Guardar la compra' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Compra guardada' })).toBeVisible();

    // La compra no toca el precio; avisa el costo nuevo con el sugerido: 833,33 x 1,30 x 1,21 -> $ 1.320.
    expect(await salePrice(soda.barcode)).toBe('1200.00');
    const decisions = page.getByRole('list', { name: 'Productos con costo nuevo' });
    const row = decisions.getByRole('listitem').filter({ hasText: soda.name });
    await expect(row).toContainText(money('$ 1.320'));
    await row.getByRole('radio', { name: /Usar el sugerido/ }).check();
    await page.getByRole('button', { name: 'Guardar 1 precio' }).click();

    await expect.poll(() => salePrice(soda.barcode)).toBe('1320.00');
    const product = await productByBarcode(soda.barcode);
    const rows = await db().priceChange.findMany({
      where: { productId: product.id },
      orderBy: { id: 'asc' },
    });
    expect(rows.map((r) => r.source)).toEqual(['PURCHASE', 'PURCHASE']); // el costo y el precio

    // El precio nuevo se ve en la ficha, con las dos filas de la compra en el historial.
    await page.goto(`/productos/${product.id}`);
    await expect(page.getByRole('region', { name: 'Venta' })).toContainText('1.320');
    const history = page.getByRole('list', { name: 'Cambios de precio' });
    await expect(history.getByRole('listitem').filter({ hasText: 'Compra n.º' })).toHaveCount(2);
  });

  test('otra compra: se cierra el aviso sin decidir y el precio se elige después desde el detalle', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/compras/nueva');
    await page.getByLabel('Proveedor').selectOption({ label: purchaseSupplier.name });
    await addProductLine(page, soda.barcode);
    const line = page.getByRole('listitem', { name: new RegExp(`^Línea 1: ${soda.name}`) });
    await line.getByRole('radio', { name: 'Por unidad' }).check();
    await line.getByLabel('Cantidad').fill('2');
    await line.getByLabel('Costo sin IVA por unidad').fill('900');
    await page.getByRole('button', { name: 'Guardar la compra' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Compra guardada' })).toBeVisible();

    // Se cierra el aviso sin decidir: el precio queda como estaba (H-76 a).
    await page.getByRole('button', { name: 'Cerrar sin cambiar precios' }).click();
    await expect(page.getByText('Los precios quedaron como estaban.')).toBeVisible();
    expect(await salePrice(soda.barcode)).toBe('1320.00');

    // Desde el detalle de la compra el aviso sigue ahí: 900 x 1,30 x 1,21 = 1.415,70 -> $ 1.420.
    await page.getByRole('link', { name: 'Ver la compra' }).click();
    const decisions = page.getByRole('list', { name: 'Productos con costo nuevo' });
    const row = decisions.getByRole('listitem').filter({ hasText: soda.name });
    await expect(row).toContainText(money('$ 1.420'));
    await row.getByRole('radio', { name: 'Otro precio' }).check();
    await row.getByLabel(`Precio de venta de ${soda.name}`).fill('1450');
    await page.getByRole('button', { name: 'Guardar 1 precio' }).click();
    await expect.poll(() => salePrice(soda.barcode)).toBe('1450.00');
  });

  test('aumento del 10 % sobre el precio por categoría y después solo por subcategoría, con redondeo a $ 10', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    const byCategory = async (subcategory: string | null, expected: string) => {
      await page.goto('/pricing/aumento-masivo');
      await page.getByRole('radio', { name: 'Por categoría' }).check();
      await page.getByLabel('Categoría', { exact: true }).selectOption({ label: category.name });
      if (subcategory) {
        await page.getByLabel('Subcategoría (opcional)').selectOption({ label: subcategory });
      }
      await page.getByRole('radio', { name: /^El precio/ }).check();
      await page.getByLabel('Porcentaje de aumento (%)').fill('10');
      await page.getByRole('button', { name: 'Ver vista previa' }).click();
      await expect(page.getByRole('heading', { name: 'Vista previa' })).toBeVisible();
      await expect(page.getByRole('status', { name: 'Resumen del aumento' })).toContainText(
        expected,
      );
      await page.getByRole('button', { name: /^Aplicar aumento a / }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Aplicar aumento' }).click();
    };

    // Toda la categoría: 1.000 -> 1.100; 1.234 -> 1.357,40 -> 1.360; 800 -> 880.
    await byCategory(null, '3 de 3');
    await expect(page.getByText('Listo: se actualizaron 3 productos')).toBeVisible();
    expect(await salePrice(candyA.barcode)).toBe('1100.00');
    expect(await salePrice(candyB.barcode)).toBe('1360.00');
    expect(await salePrice(bar.barcode)).toBe('880.00');

    // Solo Caramelos: 1.100 -> 1.210; 1.360 -> 1.496 -> 1.500; la barra no entra.
    await byCategory(category.candy, '2 de 2');
    await expect(page.getByText('Listo: se actualizaron 2 productos')).toBeVisible();
    expect(await salePrice(candyA.barcode)).toBe('1210.00');
    expect(await salePrice(candyB.barcode)).toBe('1500.00');
    expect(await salePrice(bar.barcode)).toBe('880.00');
    const bulks = await db().bulkPriceUpdate.findMany({
      where: { target: 'SALE_PRICE' },
      orderBy: { id: 'asc' },
    });
    expect(bulks.map((b) => b.subcategoryId === null)).toEqual([true, false]);
  });
});
