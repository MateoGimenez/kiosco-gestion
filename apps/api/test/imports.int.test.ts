// Importación de productos desde Excel, por la API (docs/api/importacion-productos.md 13): planilla de 13.2 sobre el
// catálogo de 13.1 y los casos 1 a 34 de 13.3.
import { randomUUID } from 'node:crypto';
import { zipSync } from 'fflate';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LoginLimiter } from '../src/modules/auth/login-limiter';
import { importGate } from '../src/modules/imports/import.reader';
import { exportGate } from '../src/modules/reports/reports.export';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { PASSWORD, setupWorld, type World } from './catalog-helpers';
import {
  LOCAL_HOST,
  REMOTE_HOST,
  buildTestApp,
  clientFor,
  sessionCookie,
  testConfig,
} from './helpers';
import { IMPORT_PRODUCT_IDS, seedImportCatalog } from './import-catalog';
import { HEADER_ROW, SHEET_13_2, makeXlsx, type TestCell } from './import-fixtures';
import { readWorkbook } from './reports-helpers';

const prisma = createTestPrisma();
let w: World;
let app: ReturnType<typeof buildTestApp>;
let remoteApp: ReturnType<typeof buildTestApp>;
let remoteManager: string;

beforeEach(async () => {
  await resetDatabase(prisma);
  w = await setupWorld(prisma);
  await seedImportCatalog(prisma);
  const limiter = new LoginLimiter(testConfig().login);
  app = buildTestApp('local', { prisma, loginLimiter: limiter });
  remoteApp = buildTestApp('remote', { prisma, loginLimiter: limiter });
  const login = await clientFor(remoteApp, 'remote').post('/api/auth/login', {
    username: 'encargado',
    password: PASSWORD,
  });
  remoteManager = sessionCookie(login);
});
afterAll(() => prisma.$disconnect());

// --- Ayudas ----------------------------------------------------------------------------------------------------

type Upload = {
  file?: Buffer | null;
  name?: string;
  payload?: unknown;
  rawPayload?: string;
  headers?: boolean;
};

function send(path: string, cookie: string, up: Upload = {}, remote = false) {
  const host = remote ? REMOTE_HOST : LOCAL_HOST;
  const t = request(remote ? remoteApp : app)
    .post(path)
    .set('Host', host)
    .set('Cookie', cookie);
  if (up.headers !== false)
    t.set('X-Kiosco', '1').set('Origin', `${remote ? 'https' : 'http'}://${host}`);
  if (up.payload !== undefined) t.field('payload', JSON.stringify(up.payload));
  if (up.rawPayload !== undefined) t.field('payload', up.rawPayload);
  if (up.file) t.attach('file', up.file, up.name ?? 'productos.xlsx');
  return t;
}
const preview = (file: Buffer | null, cookie = w.owner, remote = false) =>
  send('/api/product-imports/preview', cookie, { file }, remote);

interface ConfirmOptions {
  hash: string;
  id?: string;
  margins?: { name: string; marginPercent: string }[];
  belowCost?: boolean;
}
const confirm = (file: Buffer, o: ConfirmOptions, cookie = w.owner, remote = false) =>
  send(
    '/api/product-imports',
    cookie,
    {
      file,
      payload: {
        previewHash: o.hash,
        clientRequestId: o.id ?? randomUUID(),
        newCategoryMargins: o.margins ?? [],
        ...(o.belowCost === undefined ? {} : { confirmBelowCost: o.belowCost }),
      },
    },
    remote,
  );

const QUESOS = [{ name: 'Quesos', marginPercent: '35' }];

/** Cuenta lo que una importación podría tocar. */
async function counts() {
  const [products, movements, priceChanges, categories, subcategories, audits] = await Promise.all([
    prisma.product.count(),
    prisma.stockMovement.count(),
    prisma.priceChange.count(),
    prisma.category.count(),
    prisma.subcategory.count(),
    prisma.auditLog.count({
      where: { action: { in: ['PRODUCT_IMPORT', 'CATEGORY_CREATE', 'SUBCATEGORY_CREATE'] } },
    }),
  ]);
  return { products, movements, priceChanges, categories, subcategories, audits };
}

const product = (id: number) => prisma.product.findUniqueOrThrow({ where: { id } });
const D = (v: { toFixed(n: number): string }, n = 2) => v.toFixed(n);

/** Una fila para el producto 12 (Coca-Cola), con lo que se quiera pisar (índice de columna -> valor). */
const colaRow = (over: Record<number, TestCell> = {}): TestCell[] => {
  const row: TestCell[] = [
    '7790895000997',
    'Coca-Cola 500 ml',
    'Bebidas',
    'Gaseosas',
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ];
  for (const [i, v] of Object.entries(over)) row[Number(i)] = v;
  return row;
};

/** Vista previa y confirmación de una planilla chica; devuelve las dos respuestas. */
async function importRows(rows: TestCell[][], o: Partial<ConfirmOptions> = {}, cookie = w.owner) {
  const file = await makeXlsx(rows);
  const pre = await preview(file, cookie);
  expect(pre.status, JSON.stringify(pre.body)).toBe(200);
  const res = await confirm(file, { hash: pre.body.previewHash, ...o }, cookie);
  return { pre, res, file };
}

// --- La planilla de 13.2 ------------------------------------------------------------------------------------------

describe('vista previa de la planilla de 13.2 (dueño)', () => {
  it('trae los totales, las categorías nuevas y los avisos del contrato, y NO cambia la base', async () => {
    const before = await counts();
    const res = await preview(await makeXlsx());
    expect(res.status).toBe(200);
    expect(res.body.fileName).toBe('productos.xlsx');
    expect(res.body.previewHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.totals).toEqual({
      rows: 16,
      create: 5,
      update: 2,
      unchanged: 1,
      error: 8,
      withWarnings: expect.any(Number),
      initialStockRows: 4,
      priceDown: 0,
    });
    expect(res.body.newCategories).toEqual([{ name: 'Quesos', rowNumbers: [6] }]);
    expect(res.body.newSubcategories).toEqual([
      { categoryName: 'Bebidas', name: 'Aguas', isInNewCategory: false },
      { categoryName: 'Golosinas', name: 'Caramelos', isInNewCategory: false },
      { categoryName: 'Quesos', name: 'Cremosos', isInNewCategory: true },
      { categoryName: 'Golosinas', name: 'Snacks', isInNewCategory: false },
      { categoryName: 'Almacén', name: 'Yerbas', isInNewCategory: false },
    ]);
    expect(res.body.belowCostRowNumbers).toEqual([17]);
    expect(res.body.priceDownRowNumbers).toEqual([]);
    expect(res.body.rows).toHaveLength(16);
    const byNumber = Object.fromEntries(
      res.body.rows.map((r: { rowNumber: number }) => [r.rowNumber, r]),
    );
    expect(byNumber[2].action).toBe('UPDATE');
    expect(byNumber[2].warnings.map((x: { code: string }) => x.code)).toContain(
      'WARN_STOCK_IGNORED',
    );
    expect(byNumber[7].matchedBy).toBe('NAME');
    expect(byNumber[8].errors[0]).toMatchObject({
      code: 'ROW_DUPLICATE_IN_FILE',
      details: { rowNumbers: [8, 9] },
    });
    expect(typeof byNumber[8].errors[0].message).toBe('string');
    expect(await counts()).toEqual(before);
  });

  it('la huella es la misma al volver a pedir la vista previa del mismo archivo', async () => {
    const file = await makeXlsx();
    expect((await preview(file)).body.previewHash).toBe((await preview(file)).body.previewHash);
  });
});

describe('confirmación de 13.2', () => {
  it('casos 1 y 2: sin márgenes y sin confirmar la pérdida no se guarda nada', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    const before = await counts();

    const noMargins = await confirm(file, { hash: pre.previewHash });
    expect(noMargins.status).toBe(422);
    expect(noMargins.body.error).toMatchObject({
      code: 'IMPORT_NEW_CATEGORY_MARGINS_MISMATCH',
      details: { missing: ['Quesos'], unexpected: [] },
    });

    const noConfirm = await confirm(file, { hash: pre.previewHash, margins: QUESOS });
    expect(noConfirm.status).toBe(422);
    expect(noConfirm.body.error.code).toBe('PRICE_BELOW_COST');
    expect(noConfirm.body.error.details.items).toHaveLength(1);
    expect(noConfirm.body.error.details.items[0]).toMatchObject({
      rowNumber: 17,
      productId: null,
      name: 'Maní salado',
      salePrice: '700.00',
      costPrice: '968.00',
    });
    expect(await counts()).toEqual(before);
  });

  it('confirmar con el margen de Quesos y la pérdida confirmada importa todo lo que no tiene errores (H-85 a)', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    const res = await confirm(file, { hash: pre.previewHash, margins: QUESOS, belowCost: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      isReplay: false,
      totals: {
        created: 5,
        updated: 2,
        unchanged: 1,
        skippedWithErrors: 8,
        initialStockMovements: 4,
        newCategories: 1,
        newSubcategories: 5,
      },
      skippedRowNumbers: [8, 9, 11, 12, 13, 14, 15, 16],
    });
    expect(res.body.newCategories).toEqual([
      { categoryId: expect.any(Number), name: 'Quesos', marginPercent: '35.00' },
    ]);
    expect(res.body.createdProducts.map((c: { rowNumber: number }) => c.rowNumber)).toEqual([
      4, 5, 6, 10, 17,
    ]);
    expect(res.body.updatedProducts.map((c: { rowNumber: number }) => c.rowNumber)).toEqual([2, 7]);

    // Productos nuevos, en orden de fila.
    const created = await prisma.product.findMany({
      where: { id: { gt: 70 } },
      orderBy: { id: 'asc' },
    });
    expect(created.map((p) => p.name)).toEqual([
      'Agua Villavicencio 1,5 L',
      'Yerba Playadito 1 kg',
      'Queso cremoso',
      'Caramelos sueltos',
      'Maní salado',
    ]);
    expect(created.map((p) => D(p.stockQuantity, 3))).toEqual([
      '24.000',
      '8.000',
      '3.250',
      '500.000',
      '0.000',
    ]);
    expect(created[4]).toMatchObject({ barcode: '7791234000103' });
    expect(created[3]!.barcode).toBeNull();
    // Costo final con el IVA de la fila (agua: 700 x 1,21).
    expect(D(created[0]!.costPrice)).toBe('847.00');
    expect(D(created[0]!.salePrice)).toBe('1250.00');
    expect(D(created[0]!.minStock, 3)).toBe('12.000');
    expect(D(created[1]!.unitsPerPack!, 3)).toBe('10.000');
    expect(created.every((p) => p.marginPercent === null)).toBe(true);

    const movements = await prisma.stockMovement.findMany({ orderBy: { id: 'asc' } });
    expect(movements).toHaveLength(4);
    for (const m of movements) {
      expect(m).toMatchObject({
        type: 'ADJUSTMENT',
        adjustmentReason: 'INITIAL_LOAD',
        userId: w.ownerId,
      });
      expect(D(m.quantity, 3)).toBe(D(m.stockAfter, 3));
    }
    expect(movements.map((m) => D(m.quantity, 3))).toEqual(['24.000', '8.000', '3.250', '500.000']);

    // Producto 12: precios y bulto cambian; el stock NO.
    const cola = await product(IMPORT_PRODUCT_IDS.cola);
    expect(D(cola.netCostPrice)).toBe('850.00');
    expect(D(cola.costPrice)).toBe('1028.50');
    expect(D(cola.salePrice)).toBe('1500.00');
    expect(D(cola.unitsPerPack!, 3)).toBe('6.000');
    expect(D(cola.stockQuantity, 3)).toBe('10.000');
    expect(await prisma.stockMovement.count({ where: { productId: cola.id } })).toBe(0);
    // Producto 60: por nombre, solo el precio. Producto 51 no cambia.
    expect(D((await product(60)).salePrice)).toBe('3200.00');
    expect(D((await product(60)).stockQuantity, 3)).toBe('0.000');
    expect(D((await product(51)).salePrice)).toBe('1820.00');

    // Historial de precios: un PriceChange IMPORT por 12 y 60; ninguno para 51 ni para los nuevos.
    const changes = await prisma.priceChange.findMany({ orderBy: { productId: 'asc' } });
    expect(
      changes.map((c) => [c.productId, c.source, c.userId, c.purchaseId, c.bulkPriceUpdateId]),
    ).toEqual([
      [12, 'IMPORT', w.ownerId, null, null],
      [60, 'IMPORT', w.ownerId, null, null],
    ]);
    expect(changes[0]).toMatchObject({ oldMarginPercent: null, newMarginPercent: null });
    expect([D(changes[0]!.oldNetCostPrice), D(changes[0]!.newNetCostPrice)]).toEqual([
      '800.00',
      '850.00',
    ]);
    expect([D(changes[0]!.oldCostPrice), D(changes[0]!.newCostPrice)]).toEqual([
      '968.00',
      '1028.50',
    ]);
    expect([D(changes[0]!.oldSalePrice), D(changes[0]!.newSalePrice)]).toEqual([
      '1450.00',
      '1500.00',
    ]);
    expect(changes[1]!.createdAt.getTime()).toBe(changes[0]!.createdAt.getTime()); // la misma hora de transacción

    // Categorías y subcategorías.
    const quesos = await prisma.category.findFirstOrThrow({ where: { name: 'Quesos' } });
    expect(D(quesos.marginPercent)).toBe('35.00');
    const newSubs = await prisma.subcategory.findMany({
      where: { name: { in: ['Aguas', 'Yerbas', 'Cremosos', 'Caramelos', 'Snacks'] } },
    });
    expect(newSubs).toHaveLength(5);
    expect(newSubs.every((s) => s.marginPercent === null)).toBe(true);

    // Auditoría: un PRODUCT_IMPORT con el resumen, un CATEGORY_CREATE con el margen y 5 SUBCATEGORY_CREATE.
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'PRODUCT_IMPORT' } });
    expect(audit).toMatchObject({
      userId: w.ownerId,
      entityType: 'ProductImport',
      entityId: null,
      channel: 'LOCAL',
    });
    const d = audit.details as Record<string, unknown> & {
      updated: {
        rowNumber: number;
        productId: number;
        matchedBy: string;
        changes: Record<string, unknown>;
      }[];
      newCategories: unknown;
      belowCostProductIds: number[];
      newSubcategoryIds: number[];
      fileSha256: string;
    };
    expect(d).toMatchObject({
      previewHash: pre.previewHash,
      fileName: 'productos.xlsx',
      totals: { created: 5, updated: 2 },
      skippedRowNumbers: [8, 9, 11, 12, 13, 14, 15, 16],
      priceDownProductIds: [],
    });
    expect(d.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(d.newCategories).toEqual([
      { categoryId: quesos.id, name: 'Quesos', marginPercent: '35.00' },
    ]);
    expect(d.updated.find((u: { rowNumber: number }) => u.rowNumber === 7)).toMatchObject({
      matchedBy: 'NAME',
      productId: 60,
    });
    expect(
      d.updated.find((u: { rowNumber: number }) => u.rowNumber === 2)?.changes.salePrice,
    ).toEqual(['1450.00', '1500.00']);
    expect(d.belowCostProductIds).toHaveLength(1);
    expect(d.newSubcategoryIds).toHaveLength(5);
    expect(JSON.stringify(d)).not.toContain('Turrón'); // nunca el contenido de las filas con error
    const catLog = await prisma.auditLog.findFirstOrThrow({ where: { action: 'CATEGORY_CREATE' } });
    expect(catLog).toMatchObject({ userId: w.ownerId, entityId: String(quesos.id) });
    expect(catLog.details).toMatchObject({
      after: { name: 'Quesos', marginPercent: '35.00' },
      viaImport: true,
    });
    expect(await prisma.auditLog.count({ where: { action: 'SUBCATEGORY_CREATE' } })).toBe(5);
    // No hay un PRODUCT_CREATE por cada fila.
    expect(await prisma.auditLog.count({ where: { action: 'PRODUCT_CREATE' } })).toBe(0);
  });

  it('caso 3: si otro usuario cambia el precio del producto 12 entre la vista previa y la confirmación, 409 y nada se guarda', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    await prisma.product.update({ where: { id: 12 }, data: { salePrice: '1480' } });
    const before = await counts();
    const res = await confirm(file, { hash: pre.previewHash, margins: QUESOS, belowCost: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IMPORT_PREVIEW_OUTDATED');
    expect(await counts()).toEqual(before);
    expect(D((await product(12)).salePrice)).toBe('1480.00');
  });

  it('una categoría creada a mano entre medio también cambia la huella (409)', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    await prisma.category.create({ data: { name: 'quesos', marginPercent: '30' } });
    const res = await confirm(file, { hash: pre.previewHash, margins: QUESOS, belowCost: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IMPORT_PREVIEW_OUTDATED');
  });

  it('caso 4: confirmar dos veces con el mismo clientRequestId devuelve lo ya hecho (200, isReplay)', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    const id = randomUUID();
    const first = await confirm(file, {
      hash: pre.previewHash,
      id,
      margins: QUESOS,
      belowCost: true,
    });
    expect(first.status).toBe(201);
    const after = await counts();
    const again = await confirm(file, {
      hash: pre.previewHash,
      id,
      margins: QUESOS,
      belowCost: true,
    });
    expect(again.status).toBe(200);
    expect(again.body.isReplay).toBe(true);
    expect(again.body.auditLogId).toBe(first.body.auditLogId);
    expect(again.body.importedAt).toBe(first.body.importedAt);
    expect(again.body.totals).toEqual(first.body.totals);
    expect(again.body.createdProducts).toEqual(first.body.createdProducts);
    expect(again.body.updatedProducts).toEqual(first.body.updatedProducts);
    expect(again.body.newCategories).toEqual(first.body.newCategories);
    expect(again.body.skippedRowNumbers).toEqual(first.body.skippedRowNumbers);
    expect(await counts()).toEqual(after); // sin productos duplicados
    // Los márgenes se comparan normalizados: "quesos" y "35.00" son lo mismo.
    const same = await confirm(file, {
      hash: pre.previewHash,
      id,
      margins: [{ name: 'QUESOS', marginPercent: '35.00' }],
      belowCost: true,
    });
    expect(same.status).toBe(200);
  });

  it('caso 5: la misma planilla con OTRO clientRequestId y la huella vieja es 409; la nueva vista previa deja todo sin cambios y no hay nada para hacer', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    expect(
      (await confirm(file, { hash: pre.previewHash, margins: QUESOS, belowCost: true })).status,
    ).toBe(201);
    const second = await confirm(file, { hash: pre.previewHash, margins: QUESOS, belowCost: true });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('IMPORT_PREVIEW_OUTDATED');

    const again = await preview(file);
    const actions = Object.fromEntries(
      again.body.rows.map((r: { rowNumber: number; action: string }) => [r.rowNumber, r.action]),
    );
    for (const n of [2, 3, 4, 5, 6, 7, 10, 17]) expect(actions[n], `fila ${n}`).toBe('UNCHANGED');
    for (const n of [8, 9, 11, 12, 13, 14, 15, 16]) expect(actions[n], `fila ${n}`).toBe('ERROR');
    // La fila 17 quedó a pérdida y la planilla ya no cambia nada: solo el aviso informativo.
    const row17 = again.body.rows.find((r: { rowNumber: number }) => r.rowNumber === 17);
    expect(row17.warnings.map((x: { code: string }) => x.code)).toEqual([
      'WARN_ALREADY_BELOW_COST',
    ]);
    expect(row17.isBelowCost).toBe(false);
    expect(again.body.belowCostRowNumbers).toEqual([]);
    expect(
      again.body.rows
        .find((r: { rowNumber: number }) => r.rowNumber === 2)
        .warnings.map((x: { code: string }) => x.code),
    ).toContain('WARN_STOCK_IGNORED');
    const nothing = await confirm(file, { hash: again.body.previewHash });
    expect(nothing.status).toBe(422);
    expect(nothing.body.error.code).toBe('IMPORT_NOTHING_TO_DO');
  });

  it('caso 6: el encargado no puede cargar margen propio (error de la fila); el dueño sí', async () => {
    const rows = SHEET_13_2.map((r, i) => (i === 3 ? r.map((c, j) => (j === 8 ? 35 : c)) : r)); // fila 5
    const file = await makeXlsx(rows);
    const manager = await preview(file, w.manager);
    const row5 = manager.body.rows.find((r: { rowNumber: number }) => r.rowNumber === 5);
    expect(row5).toMatchObject({
      action: 'ERROR',
      errors: [{ code: 'ROW_MARGIN_OWNER_ONLY', column: 'marginPercent' }],
    });
    expect(manager.body.totals).toMatchObject({ create: 4, error: 9 });
    const owner = await preview(file, w.owner);
    expect(owner.body.rows.find((r: { rowNumber: number }) => r.rowNumber === 5).action).toBe(
      'CREATE',
    );
    const done = await confirm(file, {
      hash: owner.body.previewHash,
      margins: QUESOS,
      belowCost: true,
    });
    expect(done.status).toBe(201);
    expect(
      D(
        (await prisma.product.findFirstOrThrow({ where: { name: 'Yerba Playadito 1 kg' } }))
          .marginPercent!,
      ),
    ).toBe('35.00');
  });

  it('caso 32: el encargado puede confirmar con margen inicial para la categoría nueva (queda a su nombre)', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file, w.manager);
    const res = await confirm(
      file,
      { hash: pre.previewHash, margins: QUESOS, belowCost: true },
      w.manager,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'CATEGORY_CREATE' } });
    expect(log.userId).toBe(w.managerId);
    expect(log.details).toMatchObject({ after: { marginPercent: '35.00' } });
    const priceChange = await prisma.priceChange.findFirstOrThrow({ where: { productId: 12 } });
    expect(priceChange.userId).toBe(w.managerId);
  });

  it('caso 33: margen inválido es 400; un margen para una categoría que no es nueva es 422 con "unexpected"', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    for (const marginPercent of ['-5', '10.555']) {
      const res = await confirm(file, {
        hash: pre.previewHash,
        margins: [{ name: 'Quesos', marginPercent }],
      });
      expect(res.status, marginPercent).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const extra = await confirm(file, {
      hash: pre.previewHash,
      margins: [...QUESOS, { name: 'Lácteos', marginPercent: '30' }],
      belowCost: true,
    });
    expect(extra.status).toBe(422);
    expect(extra.body.error).toMatchObject({
      code: 'IMPORT_NEW_CATEGORY_MARGINS_MISMATCH',
      details: { missing: [], unexpected: ['Lácteos'] },
    });
  });

  it('caso 34: después del 201, repetir el id con margen 40 es 409; con margen 35 es 200 y Quesos sigue en 35,00', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    const id = randomUUID();
    expect(
      (await confirm(file, { hash: pre.previewHash, id, margins: QUESOS, belowCost: true })).status,
    ).toBe(201);
    const other = await confirm(file, {
      hash: pre.previewHash,
      id,
      margins: [{ name: 'Quesos', marginPercent: '40' }],
      belowCost: true,
    });
    expect(other.status).toBe(409);
    expect(other.body.error).toMatchObject({
      code: 'IMPORT_REQUEST_ID_REUSED',
      details: { importedAt: expect.any(String) },
    });
    expect(
      D((await prisma.category.findFirstOrThrow({ where: { name: 'Quesos' } })).marginPercent),
    ).toBe('35.00');
    expect(
      (await confirm(file, { hash: pre.previewHash, id, margins: QUESOS, belowCost: true })).status,
    ).toBe(200);
    // Otro usuario, o otro archivo, con el mismo id: rechazado.
    expect(
      (
        await confirm(
          file,
          { hash: pre.previewHash, id, margins: QUESOS, belowCost: true },
          w.manager,
        )
      ).status,
    ).toBe(409);
    const otherFile = await makeXlsx(SHEET_13_2.slice(0, 3));
    expect(
      (await confirm(otherFile, { hash: pre.previewHash, id, margins: QUESOS, belowCost: true }))
        .status,
    ).toBe(409);
  });

  it('una confirmación rechazada no gasta el id: se puede reintentar con el mismo después de completar el margen', async () => {
    const file = await makeXlsx();
    const { body: pre } = await preview(file);
    const id = randomUUID();
    expect((await confirm(file, { hash: pre.previewHash, id })).status).toBe(422);
    expect(
      (await confirm(file, { hash: pre.previewHash, id, margins: QUESOS, belowCost: true })).status,
    ).toBe(201);
  });
});

// --- H-82 a: qué cambia en un producto que ya existe (casos 23 a 27) -------------------------------------------------

describe('H-82 a: cambios en productos que ya existen', () => {
  it('caso 23: una baja de precio se ve en la vista previa y se confirma SIN casilla extra; queda en el historial', async () => {
    const file = await makeXlsx([colaRow({ 7: 1400 })]);
    const pre = await preview(file);
    expect(pre.body.totals).toMatchObject({ update: 1, priceDown: 1 });
    expect(pre.body.priceDownRowNumbers).toEqual([2]);
    const row = pre.body.rows[0];
    expect(row.changes).toEqual([{ field: 'salePrice', before: '1450.00', after: '1400.00' }]);
    expect(row.warnings).toHaveLength(1);
    expect(row.warnings[0]).toMatchObject({
      code: 'WARN_PRICE_DOWN',
      details: { before: '1450.00', after: '1400.00' },
    });
    const res = await confirm(file, { hash: pre.body.previewHash });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const pc = await prisma.priceChange.findMany();
    expect(pc).toHaveLength(1);
    expect(pc[0]).toMatchObject({ productId: 12, source: 'IMPORT' });
    expect([D(pc[0]!.oldSalePrice), D(pc[0]!.newSalePrice)]).toEqual(['1450.00', '1400.00']);
    expect([D(pc[0]!.oldNetCostPrice), D(pc[0]!.newNetCostPrice)]).toEqual(['800.00', '800.00']);
    expect([D(pc[0]!.oldCostPrice), D(pc[0]!.newCostPrice)]).toEqual(['968.00', '968.00']);
    expect(D((await product(12)).stockQuantity, 3)).toBe('10.000');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'PRODUCT_IMPORT' } });
    expect((audit.details as { priceDownProductIds: number[] }).priceDownProductIds).toEqual([12]);
  });

  it('caso 24: con precio 900 (menor que el costo) hay aviso de baja Y de pérdida; sin confirmBelowCost, 422 con rowNumber 2', async () => {
    const file = await makeXlsx([colaRow({ 7: 900 })]);
    const pre = await preview(file);
    expect(pre.body.rows[0].warnings.map((x: { code: string }) => x.code).sort()).toEqual([
      'WARN_BELOW_COST',
      'WARN_PRICE_DOWN',
    ]);
    const denied = await confirm(file, { hash: pre.body.previewHash });
    expect(denied.status).toBe(422);
    expect(denied.body.error.code).toBe('PRICE_BELOW_COST');
    expect(denied.body.error.details.items[0]).toMatchObject({
      rowNumber: 2,
      productId: 12,
      salePrice: '900.00',
    });
    expect(D((await product(12)).salePrice)).toBe('1450.00');
    expect((await confirm(file, { hash: pre.body.previewHash, belowCost: true })).status).toBe(201);
    expect(D((await product(12)).salePrice)).toBe('900.00');
  });

  it('caso 25: cambiar solo el IVA recalcula el costo final y deja UN cambio de precios', async () => {
    const { res } = await importRows([colaRow({ 5: '10,5' })]);
    expect(res.status).toBe(201);
    const p = await product(12);
    expect([D(p.vatRatePercent), D(p.netCostPrice), D(p.costPrice), D(p.salePrice)]).toEqual([
      '10.50',
      '800.00',
      '884.00',
      '1450.00',
    ]);
    const pc = await prisma.priceChange.findMany();
    expect(pc).toHaveLength(1);
    expect([
      D(pc[0]!.oldCostPrice),
      D(pc[0]!.newCostPrice),
      D(pc[0]!.oldSalePrice),
      D(pc[0]!.newSalePrice),
    ]).toEqual(['968.00', '884.00', '1450.00', '1450.00']);
  });

  it('caso 26: otro nombre y otro mínimo no generan historial de precios, pero quedan en la auditoría', async () => {
    const { res } = await importRows([colaRow({ 1: 'Coca-Cola 500ml', 9: 12 })]);
    expect(res.status).toBe(201);
    const p = await product(12);
    expect(p.name).toBe('Coca-Cola 500ml');
    expect(D(p.minStock, 3)).toBe('12.000');
    expect(await prisma.priceChange.count()).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'PRODUCT_IMPORT' } });
    const updated = (audit.details as { updated: { changes: Record<string, unknown[]> }[] })
      .updated;
    expect(updated[0]!.changes).toEqual({
      name: ['Coca-Cola 500 ml', 'Coca-Cola 500ml'],
      minStock: ['6.000', '12.000'],
    });
  });

  it('caso 27: el dueño pone margen propio 45 (null -> 45,00, con historial); el encargado recibe ROW_MARGIN_OWNER_ONLY', async () => {
    const { res } = await importRows([colaRow({ 8: 45 })], {}, w.owner);
    expect(res.status).toBe(201);
    expect(D((await product(12)).marginPercent!)).toBe('45.00');
    const pc = await prisma.priceChange.findMany();
    expect(pc).toHaveLength(1);
    expect(pc[0]!.oldMarginPercent).toBeNull();
    expect(D(pc[0]!.newMarginPercent!)).toBe('45.00');
    expect([D(pc[0]!.oldSalePrice), D(pc[0]!.newSalePrice)]).toEqual(['1450.00', '1450.00']);

    const manager = await preview(await makeXlsx([colaRow({ 8: 30 })]), w.manager);
    expect(manager.body.rows[0].errors[0].code).toBe('ROW_MARGIN_OWNER_ONLY');
  });

  it('una celda vacía nunca borra: el código, las unidades por bulto y el margen no se pueden quitar con la planilla', async () => {
    await prisma.product.update({
      where: { id: 12 },
      data: { unitsPerPack: '6', marginPercent: '40' },
    });
    const pre = await preview(await makeXlsx([colaRow()]));
    expect(pre.body.rows[0].action).toBe('UNCHANGED');
    expect(pre.body.totals.unchanged).toBe(1);
  });

  it('un producto desactivado no se reactiva ni se cambia (por código)', async () => {
    const pre = await preview(
      await makeXlsx([
        [
          '7790000000070',
          'Alfajor viejo',
          'Golosinas',
          'Chocolates',
          'Unidad',
          21,
          300,
          600,
          null,
          null,
          null,
          null,
        ],
      ]),
    );
    expect(pre.body.rows[0]).toMatchObject({
      action: 'ERROR',
      errors: [{ code: 'ROW_PRODUCT_INACTIVE' }],
    });
    const res = await confirm(
      await makeXlsx([
        [
          '7790000000070',
          'Alfajor viejo',
          'Golosinas',
          'Chocolates',
          'Unidad',
          21,
          300,
          600,
          null,
          null,
          null,
          null,
        ],
      ]),
      { hash: pre.body.previewHash },
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IMPORT_NOTHING_TO_DO');
    expect((await product(70)).isActive).toBe(false);
  });
});

// --- H-84 b: sin código de barras (casos 7 y 28 a 31) -----------------------------------------------------------------

describe('H-84 b: productos sin código', () => {
  const panRow = (name: string, over: Record<number, TestCell> = {}): TestCell[] => {
    const row: TestCell[] = [
      null,
      name,
      'Almacén',
      'Panificados',
      'Kg',
      null,
      null,
      3200,
      null,
      null,
      null,
      null,
    ];
    for (const [i, v] of Object.entries(over)) row[Number(i)] = v;
    return row;
  };

  it('caso 28: " pan de cámpo " encuentra el producto 60 y el nombre queda como lo escribió la fila', async () => {
    const { pre, res } = await importRows([panRow(' pan de cámpo ')]);
    expect(pre.body.rows[0]).toMatchObject({ matchedBy: 'NAME', product: { id: 60 } });
    expect(res.status).toBe(201);
    expect((await product(60)).name).toBe('pan de cámpo');
    expect(await prisma.product.count()).toBe(4); // no se creó otro
  });

  it('caso 7: dos productos sin código con el mismo nombre -> ambiguo (con los dos ids)', async () => {
    await prisma.product.create({
      data: {
        name: 'PAN DE CAMPO',
        saleUnit: 'KG',
        netCostPrice: '1',
        costPrice: '1.21',
        salePrice: '2',
        subcategoryId: (await product(60)).subcategoryId,
      },
    });
    const pre = await preview(await makeXlsx([panRow('Pan de campo')]));
    expect(pre.body.rows[0].errors[0]).toMatchObject({
      code: 'ROW_NAME_AMBIGUOUS',
      details: { productIds: [60, 71] },
    });
  });

  it('caso 29: mismo nombre que uno CON código -> se crea otro y avisa', async () => {
    const file = await makeXlsx([
      [
        '',
        'Coca-Cola 500 ml',
        'Bebidas',
        'Gaseosas',
        'Unidad',
        null,
        null,
        1500,
        null,
        null,
        null,
        null,
      ],
    ]);
    const pre = await preview(file);
    expect(pre.body.rows[0].action).toBe('CREATE');
    expect(
      pre.body.rows[0].warnings.find(
        (x: { code: string }) => x.code === 'WARN_SAME_NAME_WITH_BARCODE',
      ).details,
    ).toEqual({ productIds: [12] });
    expect((await confirm(file, { hash: pre.body.previewHash })).status).toBe(201);
    expect(await prisma.product.count({ where: { name: 'Coca-Cola 500 ml' } })).toBe(2);
    expect(D((await product(12)).salePrice)).toBe('1450.00');
  });

  it('caso 30: el único sin código está desactivado -> error y no se crea otro', async () => {
    await prisma.product.update({ where: { id: 60 }, data: { isActive: false } });
    const pre = await preview(await makeXlsx([panRow('Pan de campo')]));
    expect(pre.body.rows[0].errors[0].code).toBe('ROW_PRODUCT_INACTIVE');
  });

  it('caso 31: dos filas sin código "Pan de campo" y "pan de campo" -> las dos repetidas', async () => {
    const pre = await preview(await makeXlsx([panRow('Pan de campo'), panRow('pan de campo')]));
    expect(pre.body.rows.map((r: { errors: { code: string }[] }) => r.errors[0]?.code)).toEqual([
      'ROW_DUPLICATE_IN_FILE',
      'ROW_DUPLICATE_IN_FILE',
    ]);
  });
});

// --- Archivo y pedido (casos 8 a 20) ---------------------------------------------------------------------------------

describe('el archivo', () => {
  it('caso 8: un código como número (celda numérica) encuentra el producto y avisa', async () => {
    const pre = await preview(await makeXlsx([colaRow({ 0: 7790895000997, 7: 1500 })]));
    expect(pre.body.rows[0]).toMatchObject({ matchedBy: 'BARCODE', product: { id: 12 } });
    expect(pre.body.rows[0].warnings.map((x: { code: string }) => x.code)).toContain(
      'WARN_BARCODE_AS_NUMBER',
    );
  });

  it('casos 9 y 10: decimales de más (texto o fórmula) y puntos de miles son error de la columna H', async () => {
    for (const price of ['1440,505', 1000 / 3, '1.440']) {
      const pre = await preview(await makeXlsx([colaRow({ 7: price })]));
      expect(pre.body.rows[0].errors, String(price)).toMatchObject([
        { code: 'ROW_NUMBER_INVALID', column: 'salePrice' },
      ]);
    }
  });

  it('caso 11: títulos cambiados -> 422 IMPORT_TEMPLATE_MISMATCH con lo esperado y lo encontrado', async () => {
    const header = HEADER_ROW.map((t) => (t === 'Precio de venta (con IVA)' ? 'Precio' : t));
    const res = await preview(await makeXlsx(SHEET_13_2, { header }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IMPORT_TEMPLATE_MISMATCH');
    expect(res.body.error.details.expected).toHaveLength(12);
    expect(res.body.error.details.found).toContain('Precio');
  });

  it('caso 12: un .csv, un .xls o un .txt renombrado a .xlsx -> 400 IMPORT_FILE_TYPE_NOT_ALLOWED', async () => {
    for (const bytes of [
      Buffer.from('a,b,c\n1,2,3\n'),
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]),
      Buffer.from('hola, esto es un texto'),
    ]) {
      const res = await send('/api/product-imports/preview', w.owner, {
        file: bytes,
        name: 'productos.xlsx',
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('IMPORT_FILE_TYPE_NOT_ALLOWED');
    }
  });

  it('caso 35 a 38: un producto que ya estaba a pérdida solo pide confirmación si la fila cambia precio, costo o IVA', async () => {
    await prisma.product.update({
      where: { id: IMPORT_PRODUCT_IDS.cola },
      data: { salePrice: '900.00' },
    });
    // 35: solo el nombre.
    const r35 = await importRows([colaRow({ 1: 'Coca-Cola 500ml', 7: 900 })]);
    expect(r35.pre.body.rows[0].action).toBe('UPDATE');
    expect(r35.pre.body.rows[0].warnings.map((x: { code: string }) => x.code)).toEqual([
      'WARN_ALREADY_BELOW_COST',
    ]);
    expect(r35.pre.body.rows[0].isBelowCost).toBe(false);
    expect(r35.pre.body.belowCostRowNumbers).toEqual([]);
    expect(r35.res.status, JSON.stringify(r35.res.body)).toBe(201);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'PRODUCT_IMPORT' },
      orderBy: { id: 'desc' },
    });
    expect((log.details as { belowCostProductIds: number[] }).belowCostProductIds).toEqual([]);

    // 36: todo igual al catálogo (ya con el nombre nuevo).
    const r36 = await importRows([colaRow({ 1: 'Coca-Cola 500ml', 7: 900 })]);
    expect(r36.pre.body.rows[0].action).toBe('UNCHANGED');
    expect(r36.pre.body.rows[0].warnings.map((x: { code: string }) => x.code)).toEqual([
      'WARN_ALREADY_BELOW_COST',
    ]);
    expect(r36.res.status).toBe(422);
    expect(r36.res.body.error.code).toBe('IMPORT_NOTHING_TO_DO');

    // 37: el dueño cambia solo el margen.
    const r37 = await importRows([colaRow({ 1: 'Coca-Cola 500ml', 7: 900, 8: 45 })]);
    expect(r37.pre.body.rows[0].action).toBe('UPDATE');
    expect(r37.pre.body.rows[0].warnings.map((x: { code: string }) => x.code)).toEqual([
      'WARN_ALREADY_BELOW_COST',
    ]);
    expect(r37.res.status, JSON.stringify(r37.res.body)).toBe(201);
    expect(await prisma.priceChange.count({ where: { source: 'IMPORT' } })).toBe(1);

    // 38: IVA 27 (sigue a pérdida y cambia el costo): pide confirmación.
    const r38 = await importRows([colaRow({ 1: 'Coca-Cola 500ml', 5: 27, 7: 900 })]);
    expect(r38.pre.body.rows[0].warnings.map((x: { code: string }) => x.code)).toEqual([
      'WARN_BELOW_COST',
    ]);
    expect(r38.pre.body.rows[0].isBelowCost).toBe(true);
    expect(r38.pre.body.belowCostRowNumbers).toEqual([2]);
    expect(r38.res.status).toBe(422);
    expect(r38.res.body.error.code).toBe('PRICE_BELOW_COST');
    expect(r38.res.body.error.details.items[0].rowNumber).toBe(2);
    const ok = await confirm(r38.file, { hash: r38.pre.body.previewHash, belowCost: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it('caso 13: un .xlsx de 6 MB -> 400 IMPORT_FILE_TOO_LARGE, antes de leer nada', async () => {
    const big = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(6 * 1024 * 1024, 1),
    ]);
    const res = await send('/api/product-imports/preview', w.owner, { file: big });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'IMPORT_FILE_TOO_LARGE', details: { maxMb: 5 } });
    // La API sigue respondiendo.
    expect((await preview(await makeXlsx())).status).toBe(200);
  });

  it('caso 14: una "bomba zip" -> 422 IMPORT_FILE_UNREADABLE y la API sigue respondiendo', async () => {
    const bomb = Buffer.from(
      zipSync({
        'xl/workbook.xml': new TextEncoder().encode('<workbook/>'),
        'xl/worksheets/sheet1.xml': new Uint8Array(60 * 1024 * 1024),
      }),
    );
    expect(bomb.length).toBeLessThan(200_000);
    const res = await preview(bomb);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IMPORT_FILE_UNREADABLE');
    expect((await preview(await makeXlsx())).status).toBe(200);
    expect(importGate.isBusy).toBe(false);
  });

  it('caso 15: 5.001 filas con datos -> 422 IMPORT_TOO_MANY_ROWS', async () => {
    const many: TestCell[][] = Array.from({ length: 5001 }, (_, i) => [
      String(2000000000000 + i),
      `Producto ${i}`,
      'Bebidas',
      'Gaseosas',
      'Unidad',
      null,
      null,
      10,
      null,
      null,
      null,
      null,
    ]);
    const res = await preview(await makeXlsx(many));
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'IMPORT_TOO_MANY_ROWS',
      details: { max: 5000, found: 5001 },
    });
  });

  it('5.000 filas se leen y se importan (la transacción dura pocos segundos)', async () => {
    const many: TestCell[][] = Array.from({ length: 5000 }, (_, i) => [
      String(2000000000000 + i),
      `Producto ${i}`,
      'Bebidas',
      'Gaseosas',
      'Unidad',
      null,
      100,
      200,
      null,
      null,
      null,
      i % 2 === 0 ? 5 : null,
    ]);
    const file = await makeXlsx(many);
    const pre = await preview(file);
    expect(pre.status).toBe(200);
    expect(pre.body.totals).toMatchObject({ rows: 5000, create: 5000, error: 0 });
    const started = Date.now();
    const res = await confirm(file, { hash: pre.body.previewHash });
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(201);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(await prisma.product.count()).toBe(4 + 5000);
    expect(await prisma.stockMovement.count()).toBe(2500);
    // Y ahora, 5.000 actualizaciones de una vez.
    const updated = many.map((r) => r.map((c, j) => (j === 7 ? 250 : c)));
    const file2 = await makeXlsx(updated);
    const pre2 = await preview(file2);
    expect(pre2.body.totals).toMatchObject({ update: 5000 });
    const res2 = await confirm(file2, { hash: pre2.body.previewHash });
    expect(res2.status).toBe(201);
    expect(await prisma.priceChange.count()).toBe(5000);
  }, 120_000);

  it('caso 16: solo la fila de títulos -> 422 IMPORT_EMPTY', async () => {
    const res = await preview(await makeXlsx([]));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IMPORT_EMPTY');
  });

  it('un archivo vacío, sin la parte file o con dos archivos -> 400 IMPORT_FILE_REQUIRED', async () => {
    const wrongField = await request(app)
      .post('/api/product-imports/preview')
      .set('Host', LOCAL_HOST)
      .set('Cookie', w.owner)
      .set('X-Kiosco', '1')
      .set('Origin', `http://${LOCAL_HOST}`)
      .attach('otro', await makeXlsx(), 'a.xlsx');
    expect(wrongField.status).toBe(400);
    expect(wrongField.body.error.code).toBe('IMPORT_FILE_REQUIRED');
    const empty = await send('/api/product-imports/preview', w.owner, { file: Buffer.alloc(0) });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('IMPORT_FILE_REQUIRED');
    const two = request(app)
      .post('/api/product-imports/preview')
      .set('Host', LOCAL_HOST)
      .set('Cookie', w.owner)
      .set('X-Kiosco', '1')
      .set('Origin', `http://${LOCAL_HOST}`)
      .attach('file', await makeXlsx(), 'a.xlsx')
      .attach('file', await makeXlsx(), 'b.xlsx');
    const res = await two;
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IMPORT_FILE_REQUIRED');
  });

  it('el payload de la confirmación tiene que ser válido (JSON, huella, UUID, sin campos de más)', async () => {
    const file = await makeXlsx();
    const bad = async (extra: Upload) =>
      (await send('/api/product-imports', w.owner, { file, ...extra })).body.error?.code;
    expect(await bad({})).toBe('VALIDATION_ERROR'); // sin payload
    expect(await bad({ rawPayload: '{no es json' })).toBe('VALIDATION_ERROR');
    expect(await bad({ payload: { previewHash: 'x', clientRequestId: randomUUID() } })).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      await bad({ payload: { previewHash: 'a'.repeat(64), clientRequestId: 'no-uuid' } }),
    ).toBe('VALIDATION_ERROR');
    expect(
      await bad({
        payload: { previewHash: 'a'.repeat(64), clientRequestId: randomUUID(), extra: 1 },
      }),
    ).toBe('VALIDATION_ERROR');
    const noFile = await send('/api/product-imports', w.owner, {
      payload: { previewHash: 'a'.repeat(64), clientRequestId: randomUUID() },
    });
    expect(noFile.body.error.code).toBe('IMPORT_FILE_REQUIRED');
  });
});

describe('permisos y puertas (casos 17 a 20)', () => {
  it('caso 17: el empleado recibe 403 FORBIDDEN en las tres rutas', async () => {
    const file = await makeXlsx();
    const results = [
      await w.client.get('/api/product-imports/template', w.employee),
      await preview(file, w.employee),
      await confirm(file, { hash: 'a'.repeat(64) }, w.employee),
    ];
    for (const res of results) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    // Sin sesión: 401.
    expect((await w.client.get('/api/product-imports/template')).status).toBe(401);
  });

  it('caso 18: el encargado por la puerta REMOTA usa las tres rutas (stock inicial incluido)', async () => {
    const remote = clientFor(remoteApp, 'remote');
    const template = await remote.get('/api/product-imports/template', remoteManager);
    expect(template.status).toBe(200);
    const file = await makeXlsx();
    const pre = await preview(file, remoteManager, true);
    expect(pre.status).toBe(200);
    const res = await confirm(
      file,
      { hash: pre.body.previewHash, margins: QUESOS, belowCost: true },
      remoteManager,
      true,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.totals.initialStockMovements).toBe(4);
    expect(
      (await prisma.auditLog.findFirstOrThrow({ where: { action: 'PRODUCT_IMPORT' } })).channel,
    ).toBe('REMOTE');
  });

  it('caso 19: sin X-Kiosco u Origin -> 403 CSRF_CHECK_FAILED en las dos rutas de subida', async () => {
    const file = await makeXlsx();
    for (const path of ['/api/product-imports/preview', '/api/product-imports']) {
      const res = await send(path, w.owner, { file, headers: false });
      expect(res.status, path).toBe(403);
      expect(res.body.error.code).toBe('CSRF_CHECK_FAILED');
    }
  });

  it('una subida que no es multipart -> 415', async () => {
    const res = await w.client.post('/api/product-imports/preview', { a: 1 }, w.owner);
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('caso 20: una sola lectura a la vez: si hay otra en curso, 503 SERVER_BUSY con Retry-After', async () => {
    expect(importGate.tryAcquire()).toBe(true);
    try {
      const res = await preview(await makeXlsx());
      expect(res.status).toBe(503);
      expect(res.body.error).toMatchObject({
        code: 'SERVER_BUSY',
        details: { retryAfterSeconds: 5 },
      });
      expect(res.headers['retry-after']).toBe('5');
      const conf = await confirm(await makeXlsx(), { hash: 'a'.repeat(64) });
      expect(conf.status).toBe(503);
    } finally {
      importGate.release();
    }
    expect((await preview(await makeXlsx())).status).toBe(200);
  });

  it('dos vistas previas a la vez: una responde y la otra 503 (o las dos, una detrás de la otra)', async () => {
    const file = await makeXlsx(
      Array.from({ length: 3000 }, (_, i) => [
        String(3000000000000 + i),
        `Otro ${i}`,
        'Bebidas',
        'Gaseosas',
        'Unidad',
        null,
        100,
        200,
        null,
        null,
        null,
        null,
      ]),
    );
    const [a, b] = await Promise.all([preview(file), preview(file)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect([200, 503]).toContain(statuses[1]);
    expect(importGate.isBusy).toBe(false);
  });
});

// --- La plantilla ------------------------------------------------------------------------------------------------------

describe('la plantilla (3.1, caso 21)', () => {
  it('es un .xlsx con tres hojas, los títulos exactos y las categorías activas (sin márgenes)', async () => {
    await prisma.category.create({ data: { name: '=SUMA(A1)', marginPercent: '20' } });
    const res = await request(app)
      .get('/api/product-imports/template')
      .set('Host', LOCAL_HOST)
      .set('Cookie', w.owner)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="plantilla-productos.xlsx"',
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const book = await readWorkbook(res.body as Buffer);
    expect(Object.keys(book)).toEqual(['Productos', 'Instrucciones', 'Categorías']);
    expect(book['Productos']![0]).toEqual(HEADER_ROW);
    const categories = book['Categorías']!;
    expect(categories[0]).toEqual(['Categoría', 'Subcategoría']);
    const names = categories.slice(1).map((r) => r.join('|'));
    expect(names).toContain('Bebidas|Gaseosas');
    expect(names).toContain('Golosinas|Chocolates');
    expect(names.some((n) => n.startsWith('Fiambres'))).toBe(false); // desactivada
    // Caso 21: un nombre que empieza con "=" se escribe con apóstrofo (nunca como fórmula).
    expect(names).toContain("'=SUMA(A1)|");
    expect(JSON.stringify(book)).not.toMatch(/\b40\b|margin/i);
    // La plantilla vuelve a leerse como planilla: solo títulos -> IMPORT_EMPTY (no MISMATCH).
    const back = await preview(res.body as Buffer);
    expect(back.status).toBe(422);
    expect(back.body.error.code).toBe('IMPORT_EMPTY');
  });

  it('comparte el turno de "una exportación a la vez": ocupado -> 503 con Retry-After', async () => {
    expect(exportGate.tryAcquire()).toBe(true);
    try {
      const res = await w.client.get('/api/product-imports/template', w.owner);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('SERVER_BUSY');
      expect(res.headers['retry-after']).toBe('5');
    } finally {
      exportGate.release();
    }
  });

  it('no se audita', async () => {
    const before = await prisma.auditLog.count();
    await w.client.get('/api/product-imports/template', w.owner);
    await preview(await makeXlsx());
    expect(await prisma.auditLog.count()).toBe(before);
  });
});
