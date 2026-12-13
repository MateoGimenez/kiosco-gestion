// Etapa 8: importar productos desde Excel y visor de auditoría (plan 4.8, "Cómo probarlo" pasos 5 a 8).
// Un circuito en orden (serial): el dueño baja la plantilla, sube una planilla con filas nuevas, que cambian (con una baja
// de precio), una sin código que se encuentra por nombre, una con error y una categoría nueva con su margen; confirma, ve
// los productos y el historial con origen "Importación"; después busca lo importado en el visor de auditoría. El encargado
// no ve "Auditoría" ni abre la ruta. Los datos son propios de este archivo (`SEED_IMPORT`).
import { readFile } from 'node:fs/promises';
import writeXlsxFile from 'write-excel-file/node';
import { IMPORT_TEMPLATE_COLUMNS } from '@kiosco/shared';
import type { Page } from '@playwright/test';
import { SEED_IMPORT, users } from './credentials';
import { db, disconnectDb } from './db';
import { expect, test } from './fixtures';
import { loginAs } from './helpers';

const s = SEED_IMPORT;

type Cell = string | number | null;

/** Planilla del circuito: 6 filas (2 cambian, 1 por nombre, 2 nuevas y 1 con error). */
const SHEET: Cell[][] = [
  // Cambia: el precio SUBE (1.500 -> 1.700). El stock de la planilla (99) se ignora.
  [
    s.priceUp.barcode,
    s.priceUp.name,
    s.category,
    s.subcategory,
    'Unidad',
    21,
    1000,
    1700,
    null,
    null,
    null,
    99,
  ],
  // Cambia: el precio BAJA (1.500 -> 1.300).
  [
    s.priceDown.barcode,
    s.priceDown.name,
    s.category,
    s.subcategory,
    'Unidad',
    21,
    1000,
    1300,
    null,
    null,
    null,
    null,
  ],
  // Sin código y en minúsculas: se encuentra por nombre; solo cambia el precio (3.000 -> 3.200) y el nombre.
  [
    null,
    s.byName.name.toLowerCase(),
    s.category,
    s.subcategory,
    'Kg',
    null,
    null,
    3200,
    null,
    null,
    null,
    null,
  ],
  // Nuevo en una categoría que ya existe.
  [
    s.newInExisting.barcode,
    s.newInExisting.name,
    s.category,
    s.subcategory,
    'Unidad',
    21,
    200,
    500,
    null,
    2,
    null,
    20,
  ],
  // Nuevo en una categoría nueva (pide margen) y con stock inicial fraccionario.
  [
    s.newInNewCategory.barcode,
    s.newInNewCategory.name,
    s.newCategory,
    s.newSubcategory,
    'Kg',
    21,
    6000,
    11000,
    null,
    null,
    null,
    3.25,
  ],
  // Con error a propósito: unidad "Paquete".
  [
    s.wrongUnit.barcode,
    s.wrongUnit.name,
    s.category,
    s.subcategory,
    'Paquete',
    21,
    400,
    700,
    null,
    null,
    null,
    null,
  ],
];

async function buildSheet(rows: Cell[][]): Promise<Buffer> {
  // Los códigos de barras van como TEXTO (como pide la plantilla); los números, como número.
  const cell = (v: Cell) =>
    v === null ? null : { type: typeof v === 'number' ? Number : String, value: v };
  const data = [[...IMPORT_TEMPLATE_COLUMNS], ...rows].map((r) => r.map(cell));
  return writeXlsxFile(data as never, { sheet: 'Productos' }).toBuffer();
}

/** Abre la ficha de un producto por su nombre exacto. */
async function openProduct(page: Page, name: string): Promise<void> {
  await page.goto('/productos');
  await page.getByLabel('Buscar por código de barras o nombre').fill(name);
  await page.getByRole('button', { name: 'Buscar' }).click();
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test.describe('importación de productos desde Excel y auditoría', () => {
  let priceDownProductId = 0;

  test.beforeAll(async () => {
    const category = await db().category.create({
      data: { name: s.category, marginPercent: '30' },
    });
    const subcategory = await db().subcategory.create({
      data: { categoryId: category.id, name: s.subcategory },
    });
    const base = { subcategoryId: subcategory.id, vatRatePercent: '21' };
    for (const [product, stock] of [
      [s.priceUp, '10'],
      [s.priceDown, '12'],
    ] as const) {
      const created = await db().product.create({
        data: {
          ...base,
          name: product.name,
          barcode: product.barcode,
          saleUnit: 'UNIT',
          netCostPrice: '1000',
          costPrice: '1210',
          salePrice: '1500',
          stockQuantity: stock,
        },
      });
      if (product === s.priceDown) priceDownProductId = created.id;
    }
    await db().product.create({
      data: {
        ...base,
        name: s.byName.name,
        saleUnit: 'KG',
        netCostPrice: '1500',
        costPrice: '1815',
        salePrice: '3000',
        stockQuantity: s.byName.stock,
      },
    });
  });

  test.afterAll(async () => {
    await disconnectDb();
  });

  test('el dueño baja la plantilla, ve la vista previa con la baja de precio, el error y el margen de la categoría nueva, e importa', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/productos');
    await page.getByRole('link', { name: 'Importar desde Excel' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Importar productos' })).toBeVisible();

    // Plantilla: un .xlsx que baja de verdad.
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Descargar plantilla' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    const templatePath = await download.path();
    const head = (await readFile(templatePath)).subarray(0, 2).toString('latin1');
    expect(head).toBe('PK'); // un .xlsx es un zip

    // Subir la planilla: la vista previa no guarda nada.
    await page.getByLabel(/^Elegir planilla de Excel/).setInputFiles({
      name: 'productos-e2e.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await buildSheet(SHEET),
    });
    await expect(page.getByRole('heading', { name: 'Vista previa' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /Se van a crear/ })).toContainText(
      /crear\s*2\s*productos, cambiar\s*3, sin cambios\s*0, con errores\s*1/,
    );
    expect(
      await db().product.count({
        where: { name: { in: [s.newInExisting.name, s.newInNewCategory.name] } },
      }),
    ).toBe(0);

    // La baja de precio se ve a la vista, con su filtro, y no pide confirmación aparte.
    await expect(page.getByText('1 producto baja de precio')).toBeVisible();
    await page.getByRole('button', { name: 'Ver cuáles' }).click();
    const rows = page.getByRole('list', { name: 'Filas de la planilla' });
    await expect(rows.locator(':scope > li')).toHaveCount(1);
    await expect(rows).toContainText(s.priceDown.name);
    await page.getByRole('radio', { name: /^Todos/ }).check();

    // El producto sin código se encontró por nombre; la fila con error dice por qué.
    await expect(rows).toContainText(/encontrado por nombre/i);
    await expect(rows).toContainText(/Unidad de venta/);

    // La categoría nueva pide margen: sin él no se puede importar.
    const margin = page.getByLabel(new RegExp(`^${s.newCategory} —`));
    await expect(margin).toBeVisible();
    await page.getByRole('button', { name: /^Importar 5 productos/ }).click();
    await expect(
      page.getByText('Escribí el margen de cada categoría nueva.').first(),
    ).toBeVisible();
    await margin.fill('35');
    await page.getByRole('button', { name: /^Importar 5 productos/ }).click();

    // Resultado: lo que se hizo y la fila que quedó afuera, con su mensaje.
    await expect(page.getByRole('heading', { name: 'Importación lista' })).toBeVisible();
    await expect(page.locator('.imp-result__main')).toContainText(
      /Se crearon 2 productos y se cambiaron 3\./,
    );
    await expect(page.getByText(new RegExp(`Categoría nueva: ${s.newCategory}`))).toBeVisible();
    await expect(page.getByRole('heading', { name: '1 fila no se importó' })).toBeVisible();
    await expect(page.locator('.imp-skipped')).toContainText(s.wrongUnit.name);

    // Lo guardado: la categoría nueva con el margen, los productos nuevos y el stock de los que ya existían.
    const category = await db().category.findFirstOrThrow({ where: { name: s.newCategory } });
    expect(category.marginPercent?.toFixed(2)).toBe('35.00');
    const cheese = await db().product.findUniqueOrThrow({
      where: { barcode: s.newInNewCategory.barcode },
    });
    expect(cheese.stockQuantity.toFixed(3)).toBe('3.250');
    expect(cheese.salePrice.toFixed(2)).toBe('11000.00');
    expect(await db().product.count({ where: { barcode: s.wrongUnit.barcode } })).toBe(0);
    const up = await db().product.findUniqueOrThrow({ where: { barcode: s.priceUp.barcode } });
    expect(up.salePrice.toFixed(2)).toBe('1700.00');
    expect(up.stockQuantity.toFixed(3)).toBe('10.000'); // el stock de la planilla (99) se ignoró
  });

  test('en la ficha del producto con la baja: historial "Importación" con el antes y el después, y el stock no cambió', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await openProduct(page, s.priceDown.name);
    const history = page.getByRole('list', { name: 'Cambios de precio' });
    await expect(history.getByRole('listitem').filter({ hasText: 'Importación' })).toHaveCount(1);
    await expect(history).toContainText(/\$\s1\.500/);
    await expect(history).toContainText(/\$\s1\.300/);
    await expect(page.getByRole('region', { name: 'Stock' })).toContainText(/12/);

    // El producto sin código se actualizó por nombre (cambió el precio y quedó con el nombre de la planilla).
    const byName = await db().product.findFirstOrThrow({
      where: { barcode: null, name: s.byName.name.toLowerCase() },
    });
    expect(byName.salePrice.toFixed(2)).toBe('3200.00');
    expect(byName.stockQuantity.toFixed(3)).toBe(`${s.byName.stock}.000`);

    // El historial en la base: origen IMPORT.
    const changes = await db().priceChange.findMany({ where: { productId: priceDownProductId } });
    expect(changes).toHaveLength(1);
    expect(changes[0]?.source).toBe('IMPORT');
  });

  test('volver a subir la misma planilla: lo importado es "sin cambios" y solo queda la fila con error', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page.goto('/productos/importar');
    await page.getByLabel(/^Elegir planilla de Excel/).setInputFiles({
      name: 'productos-e2e.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await buildSheet(SHEET),
    });
    await expect(page.getByRole('status').filter({ hasText: /Se van a crear/ })).toContainText(
      /crear\s*0\s*productos, cambiar\s*0, sin cambios\s*5, con errores\s*1/,
    );
    await expect(page.getByText('No hay nada para importar')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Importar 0 productos/ })).toBeDisabled();
  });

  test('el dueño filtra la auditoría, busca un registro puntual y abre la importación para ver qué cambió', async ({
    page,
  }) => {
    await loginAs(page, users.owner());
    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('button', { name: /Sistema/ })
      .click();
    await page.getByRole('link', { name: 'Auditoría' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Auditoría' })).toBeVisible();

    // Por tipo de acción: la importación recién hecha es una sola.
    await page.getByLabel('Tipo de acción').selectOption({ label: 'Importación de productos' });
    const list = page.getByRole('list', { name: 'Registros de auditoría' });
    await expect(list.getByRole('listitem')).toHaveCount(1); // el encabezado está oculto para lectores de pantalla
    await expect(list).toContainText('Importación de productos');
    await expect(list).toContainText('Dora Dueña');
    await expect(page.getByText(/· 1 registro$/)).toBeVisible();

    // Por persona: el encargado no hizo ninguna importación.
    await page.getByLabel('Persona').selectOption({ label: 'Marta Encargada' });
    await expect(page.getByText('No hay registros con estos filtros')).toBeVisible();
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    // Se espera a que los filtros estén de verdad limpios (botón apagado) antes de elegir otros: así no se pisan.
    await expect(page.getByRole('button', { name: 'Limpiar filtros' })).toBeDisabled();

    // Por puerta: la importación entró por la puerta local; por "Remota" no hay ninguna.
    await page.getByLabel('Tipo de acción').selectOption({ label: 'Importación de productos' });
    await page.getByLabel('Puerta').selectOption({ label: 'Remota' });
    await expect(page.getByText('No hay registros con estos filtros')).toBeVisible();
    await page.getByLabel('Puerta').selectOption({ label: 'Local' });
    await expect(list).toContainText('Importación de productos');

    // Registro puntual (sin fechas: todo su historial): la categoría que creó la importación. La importación en sí
    // es un solo registro (ProductImport) y no se busca por número: se la encuentra por tipo de acción.
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    // Se espera a que los filtros estén de verdad limpios (botón apagado) antes de elegir otros: así no se pisan.
    await expect(page.getByRole('button', { name: 'Limpiar filtros' })).toBeDisabled();
    const newCategory = await db().category.findFirstOrThrow({ where: { name: s.newCategory } });
    const search = page.getByRole('form', { name: 'Búsqueda de un registro' });
    await search.getByLabel('Buscar un registro').selectOption({ label: 'Categoría' });
    await search.getByLabel('Número').fill(String(newCategory.id));
    await search.getByRole('button', { name: 'Buscar' }).click();
    await expect(page.getByText(/^Todas las fechas · 1 registro$/)).toBeVisible();
    await expect(list).toContainText(`Categoría ${newCategory.id}`);
    await expect(list).toContainText('Categoría creada');
    await expect(list).not.toContainText('Importación de productos');

    // Detalle de la importación: qué cambió.
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    // Se espera a que los filtros estén de verdad limpios (botón apagado) antes de elegir otros: así no se pisan.
    await expect(page.getByRole('button', { name: 'Limpiar filtros' })).toBeDisabled();
    await page.getByLabel('Tipo de acción').selectOption({ label: 'Importación de productos' });
    await expect(page.getByText(/· 1 registro$/)).toBeVisible();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await list.getByRole('link', { name: /Ver el detalle: Importación de productos/ }).click();
    await expect(
      page.getByRole('heading', { name: /Importación de productos/ }).first(),
    ).toBeVisible();
    await expect(page.locator('main')).toContainText(s.priceDown.name);
  });

  test('el encargado no ve "Auditoría" en el menú Sistema ni abre la ruta', async ({ page }) => {
    await loginAs(page, users.manager());
    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('button', { name: /Sistema/ })
      .click();
    await expect(page.getByRole('link', { name: 'Copias' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Auditoría' })).toHaveCount(0);
    await page.goto('/auditoria');
    await expect(page.getByText('No tenés permiso para ver esta pantalla')).toBeVisible();
    // Y la API tampoco se lo da.
    const response = await page.request.get('/api/audit-logs');
    expect(response.status()).toBe(403);
  });
});
