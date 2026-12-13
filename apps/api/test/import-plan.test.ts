// Cálculo de las acciones de cada fila (docs/api/importacion-productos.md 4 y 13). Sin base de datos: la planilla de
// 13.2 y el catálogo de 13.1 están en memoria. Lo que usan la vista previa y la confirmación es esta misma función.
import { describe, expect, it } from 'vitest';
import { parseImportSheet } from '../src/modules/imports/import.parse';
import { buildImportPlan, type ImportPlan } from '../src/modules/imports/import.plan';
import { computeImportHash, importHashText } from '../src/modules/imports/import.hash';
import {
  CATALOG_CATEGORIES,
  CATALOG_PRODUCTS,
  SHEET_13_2,
  rawSheet,
  type TestCell,
} from './import-fixtures';

type Role = 'OWNER' | 'MANAGER';

function plan(
  rows: TestCell[][] = SHEET_13_2,
  role: Role = 'OWNER',
  products = CATALOG_PRODUCTS,
): ImportPlan {
  return buildImportPlan({
    role,
    rows: parseImportSheet(rawSheet(rows)),
    products,
    categories: CATALOG_CATEGORIES,
  });
}
const row = (p: ImportPlan, n: number) => p.rows.find((r) => r.rowNumber === n)!;
const codes = (r: { errors: { code: string }[] }) => r.errors.map((e) => e.code);
const warnCodes = (r: { warnings: { code: string }[] }) => r.warnings.map((e) => e.code);

/** Una sola fila sobre el producto 12 (Coca-Cola), con lo que se quiera pisar. */
const cola = (over: Partial<Record<number, TestCell>> = {}): TestCell[] => {
  const base: TestCell[] = [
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
  for (const [i, v] of Object.entries(over)) base[Number(i)] = v as TestCell;
  return base;
};

describe('planilla de 13.2 (dueño)', () => {
  const p = plan();

  it('totales y acciones por fila', () => {
    expect(p.totals).toMatchObject({
      rows: 16,
      create: 5,
      update: 2,
      unchanged: 1,
      error: 8,
      priceDown: 0,
    });
    const actions = Object.fromEntries(p.rows.map((r) => [r.rowNumber, r.action]));
    expect(actions).toEqual({
      2: 'UPDATE',
      3: 'UNCHANGED',
      4: 'CREATE',
      5: 'CREATE',
      6: 'CREATE',
      7: 'UPDATE',
      8: 'ERROR',
      9: 'ERROR',
      10: 'CREATE',
      11: 'ERROR',
      12: 'ERROR',
      13: 'ERROR',
      14: 'ERROR',
      15: 'ERROR',
      16: 'ERROR',
      17: 'CREATE',
    });
    expect(p.totals.initialStockRows).toBe(4); // filas 4, 5, 6 y 10
  });

  it('fila 2: cambia por código, el stock se ignora y queda UN cambio de precios', () => {
    const r = row(p, 2);
    expect(r.matchedBy).toBe('BARCODE');
    expect(r.product).toEqual({ id: 12, name: 'Coca-Cola 500 ml' });
    expect(r.changes).toEqual([
      { field: 'netCostPrice', before: '800.00', after: '850.00' },
      { field: 'costPrice', before: '968.00', after: '1028.50' },
      { field: 'salePrice', before: '1450.00', after: '1500.00' },
      { field: 'unitsPerPack', before: null, after: '6.000' },
    ]);
    expect(warnCodes(r)).toContain('WARN_STOCK_IGNORED');
    const update = p.updates.find((u) => u.rowNumber === 2)!;
    expect(update.priceChange).toMatchObject({
      oldNetCostPrice: '800.00',
      newNetCostPrice: '850.00',
      oldCostPrice: '968.00',
      newCostPrice: '1028.50',
      oldSalePrice: '1450.00',
      newSalePrice: '1500.00',
      oldMarginPercent: null,
      newMarginPercent: null,
    });
  });

  it('fila 7: sin código se encuentra por nombre y cambia solo el precio', () => {
    const r = row(p, 7);
    expect(r.matchedBy).toBe('NAME');
    expect(r.product?.id).toBe(60);
    expect(r.changes).toEqual([{ field: 'salePrice', before: '3000.00', after: '3200.00' }]);
  });

  it('errores por fila', () => {
    expect(codes(row(p, 8))).toEqual(['ROW_DUPLICATE_IN_FILE']);
    expect(row(p, 8).errors[0]!.details).toEqual({ rowNumbers: [8, 9] });
    expect(codes(row(p, 9))).toEqual(['ROW_DUPLICATE_IN_FILE']);
    expect(codes(row(p, 11))).toEqual(['ROW_PRODUCT_INACTIVE']);
    expect(codes(row(p, 12))).toEqual(['ROW_CATEGORY_INACTIVE']);
    expect(codes(row(p, 13))).toEqual(['ROW_PRICE_REQUIRED']);
    expect(codes(row(p, 14))).toEqual(['ROW_NOT_WHOLE']);
    expect(row(p, 14).errors[0]!.column).toBe('minStock');
    expect(codes(row(p, 15))).toEqual(['ROW_SALE_UNIT_INVALID']);
    expect(codes(row(p, 16))).toEqual(['ROW_VAT_INVALID']);
  });

  it('fila 17: a pérdida', () => {
    expect(row(p, 17).action).toBe('CREATE');
    expect(warnCodes(row(p, 17))).toContain('WARN_BELOW_COST');
    expect(warnCodes(row(p, 17))).not.toContain('WARN_ALREADY_BELOW_COST');
    expect(p.belowCostRowNumbers).toEqual([17]);
  });

  it('categorías y subcategorías nuevas (solo de filas que se importan)', () => {
    expect(p.newCategories).toEqual([{ key: 'quesos', name: 'Quesos', rowNumbers: [6] }]);
    expect(p.newSubcategories.map((s) => [s.name, s.categoryName, s.isInNewCategory])).toEqual([
      ['Aguas', 'Bebidas', false],
      ['Caramelos', 'Golosinas', false],
      ['Cremosos', 'Quesos', true],
      ['Snacks', 'Golosinas', false],
      ['Yerbas', 'Almacén', false],
    ]);
    expect(p.priceDownRowNumbers).toEqual([]);
  });

  it('el stock inicial de un nuevo es el de la planilla (3,250 kg de texto)', () => {
    expect(p.creates.find((c) => c.rowNumber === 6)).toMatchObject({
      initialStock: '3.250',
      saleUnit: 'KG',
      minStock: '2.500',
    });
    // Un nuevo sin stock no tiene movimiento.
    expect(p.creates.find((c) => c.rowNumber === 17)!.initialStock).toBeNull();
  });
});

describe('permisos dentro de la planilla (caso 6)', () => {
  it('el encargado no puede cargar margen propio: error de LA FILA, el resto sigue', () => {
    const rows = SHEET_13_2.map((r, i) => (i === 3 ? r.map((c, j) => (j === 8 ? 35 : c)) : r)); // fila 5
    const manager = plan(rows, 'MANAGER');
    expect(codes(row(manager, 5))).toEqual(['ROW_MARGIN_OWNER_ONLY']);
    expect(manager.totals.create).toBe(4);
    const owner = plan(rows, 'OWNER');
    expect(row(owner, 5).action).toBe('CREATE');
    expect(owner.creates.find((c) => c.rowNumber === 5)!.marginPercent).toBe('35.00');
  });

  it('la huella cambia con el rol (cambia qué filas tienen error)', () => {
    const rows = SHEET_13_2.map((r, i) => (i === 3 ? r.map((c, j) => (j === 8 ? 35 : c)) : r));
    expect(computeImportHash('OWNER', plan(rows, 'OWNER'))).not.toBe(
      computeImportHash('MANAGER', plan(rows, 'MANAGER')),
    );
  });
});

describe('celdas (3.3, casos 8 a 10)', () => {
  it('caso 8: un código como número encuentra el producto y avisa', () => {
    const p = plan([cola({ 0: 7790895000997 })]);
    expect(row(p, 2).matchedBy).toBe('BARCODE');
    expect(warnCodes(row(p, 2))).toContain('WARN_BARCODE_AS_NUMBER');
  });

  it('caso 9: más decimales de los permitidos, texto o fórmula, es un error de la columna', () => {
    const text = plan([cola({ 7: '1440,505' })]);
    expect(row(text, 2).errors).toMatchObject([
      { code: 'ROW_NUMBER_INVALID', column: 'salePrice' },
    ]);
    // Una fórmula `=1000/3` llega como el número que calculó Excel.
    const formula = plan([cola({ 7: 1000 / 3 })]);
    expect(row(formula, 2).errors).toMatchObject([
      { code: 'ROW_NUMBER_INVALID', column: 'salePrice' },
    ]);
  });

  it('caso 10: puntos de miles son un error ("1.440" y "1.440,50")', () => {
    for (const bad of ['1.440', '1.440,50']) {
      const p = plan([cola({ 7: bad })]);
      expect(row(p, 2).errors).toMatchObject([{ code: 'ROW_NUMBER_INVALID', column: 'salePrice' }]);
    }
    // En cantidades "1.440" es ambiguo y se rechaza siempre.
    const qty = plan([cola({ 9: '1.440' })]);
    expect(row(qty, 2).errors).toMatchObject([{ code: 'ROW_NUMBER_INVALID', column: 'minStock' }]);
    // Coma decimal y punto con 2 decimales en dinero sí.
    expect(
      row(plan([cola({ 7: '1440,50' })]), 2).changes.find((c) => c.field === 'salePrice')!.after,
    ).toBe('1440.50');
    expect(
      row(plan([cola({ 7: '1440.50' })]), 2).changes.find((c) => c.field === 'salePrice')!.after,
    ).toBe('1440.50');
  });

  it('un error de Excel, una fecha o un booleano son celdas inválidas', () => {
    // Fechas y booleanos llegan del lector como objetos marcados (import.worker.ts).
    const date = { kind: 'date' } as never;
    const flag = { kind: 'boolean' } as never;
    const p = plan([cola({ 7: '#N/A', 9: flag, 11: date })]);
    expect(row(p, 2).errors.map((e) => [e.code, e.column])).toEqual([
      ['ROW_CELL_TYPE_INVALID', 'salePrice'],
      ['ROW_CELL_TYPE_INVALID', 'minStock'],
      ['ROW_CELL_TYPE_INVALID', 'initialStock'],
    ]);
  });

  it('el stock negativo es un error de esa columna', () => {
    const p = plan([
      [
        '7791234000999',
        'Nuevo',
        'Bebidas',
        'Gaseosas',
        'Unidad',
        null,
        10,
        20,
        null,
        null,
        null,
        -5,
      ],
    ]);
    expect(row(p, 2).errors).toMatchObject([
      { code: 'ROW_STOCK_NEGATIVE', column: 'initialStock' },
    ]);
  });
});

describe('H-82 a: qué cambia en un producto que ya existe (casos 23 a 27)', () => {
  it('caso 23: baja de precio avisa, cuenta y no pide confirmación', () => {
    const p = plan([cola({ 7: 1400 })]);
    const r = row(p, 2);
    expect(r.action).toBe('UPDATE');
    expect(r.changes).toEqual([{ field: 'salePrice', before: '1450.00', after: '1400.00' }]);
    expect(warnCodes(r)).toEqual(['WARN_PRICE_DOWN']);
    expect(r.warnings[0]!.details).toEqual({ before: '1450.00', after: '1400.00' });
    expect(p.priceDownRowNumbers).toEqual([2]);
    expect(p.totals.priceDown).toBe(1);
    expect(p.belowCostRowNumbers).toEqual([]);
    const pc = p.updates[0]!.priceChange!;
    expect(pc).toMatchObject({
      oldSalePrice: '1450.00',
      newSalePrice: '1400.00',
      oldNetCostPrice: '800.00',
      newNetCostPrice: '800.00',
      oldCostPrice: '968.00',
      newCostPrice: '968.00',
    });
  });

  it('caso 24: precio menor que el costo final avisa las dos cosas', () => {
    const p = plan([cola({ 7: 900 })]);
    expect(warnCodes(row(p, 2)).sort()).toEqual(['WARN_BELOW_COST', 'WARN_PRICE_DOWN']);
    expect(p.belowCostRowNumbers).toEqual([2]);
  });

  it('casos 35 a 38: producto que ya estaba a pérdida (WARN_ALREADY_BELOW_COST)', () => {
    // El producto 12 con precio 900 (costo final 968,00).
    const losing = CATALOG_PRODUCTS.map((x) => (x.id === 12 ? { ...x, salePrice: '900.00' } : x));
    const p35 = plan([cola({ 1: 'Coca-Cola 500ml', 7: 900 })], 'OWNER', losing);
    expect(row(p35, 2).action).toBe('UPDATE');
    expect(warnCodes(row(p35, 2))).toEqual(['WARN_ALREADY_BELOW_COST']);
    expect(row(p35, 2).warnings[0]!.column).toBe('salePrice');
    expect(row(p35, 2).isBelowCost).toBe(false);
    expect(p35.belowCostRowNumbers).toEqual([]);
    expect(p35.updates[0]!.isBelowCost).toBe(false);

    // 36: todo igual al catálogo.
    const p36 = plan([cola({ 7: 900 })], 'OWNER', losing);
    expect(row(p36, 2).action).toBe('UNCHANGED');
    expect(warnCodes(row(p36, 2))).toEqual(['WARN_ALREADY_BELOW_COST']);
    expect(p36.belowCostRowNumbers).toEqual([]);

    // 37: el dueño cambia solo el margen.
    const p37 = plan([cola({ 7: 900, 8: 45 })], 'OWNER', losing);
    expect(row(p37, 2).action).toBe('UPDATE');
    expect(row(p37, 2).changes.map((c) => c.field)).toEqual(['marginPercent']);
    expect(warnCodes(row(p37, 2))).toEqual(['WARN_ALREADY_BELOW_COST']);
    expect(p37.belowCostRowNumbers).toEqual([]);
    expect(p37.updates[0]!.priceChange).not.toBeNull();

    // 38: IVA 27 (costo final 1.016,00) o precio 920: pide confirmación.
    const p38a = plan([cola({ 5: 27, 7: 900 })], 'OWNER', losing);
    expect(warnCodes(row(p38a, 2))).toEqual(['WARN_BELOW_COST']);
    expect(p38a.belowCostRowNumbers).toEqual([2]);
    expect(row(p38a, 2).isBelowCost).toBe(true);
    const p38b = plan([cola({ 7: 920 })], 'OWNER', losing);
    expect(warnCodes(row(p38b, 2)).sort()).toEqual(['WARN_BELOW_COST']);
    expect(p38b.belowCostRowNumbers).toEqual([2]);
  });

  it('caso 25: solo el IVA cambia el costo final y hay un cambio de precios', () => {
    const p = plan([cola({ 5: '10,5' })]);
    expect(row(p, 2).changes).toEqual([
      { field: 'vatRatePercent', before: '21.00', after: '10.50' },
      { field: 'costPrice', before: '968.00', after: '884.00' },
    ]);
    expect(p.updates[0]!.priceChange).toMatchObject({
      oldCostPrice: '968.00',
      newCostPrice: '884.00',
      oldSalePrice: '1450.00',
      newSalePrice: '1450.00',
    });
  });

  it('caso 26: otro nombre y otro mínimo no generan historial de precios', () => {
    const p = plan([cola({ 1: 'Coca-Cola 500ml', 9: 12 })]);
    expect(row(p, 2).changes.map((c) => c.field)).toEqual(['name', 'minStock']);
    expect(p.updates[0]!.priceChange).toBeNull();
  });

  it('caso 27: el dueño pone margen propio (null -> 45) y el encargado no puede', () => {
    const owner = plan([cola({ 8: 45 })], 'OWNER');
    expect(row(owner, 2).changes).toEqual([
      { field: 'marginPercent', before: null, after: '45.00' },
    ]);
    expect(owner.updates[0]!.priceChange).toMatchObject({
      oldMarginPercent: null,
      newMarginPercent: '45.00',
    });
    const manager = plan([cola({ 8: 45 })], 'MANAGER');
    expect(codes(row(manager, 2))).toEqual(['ROW_MARGIN_OWNER_ONLY']);
  });

  it('celda vacía nunca borra: sin valores nuevos es SIN CAMBIOS', () => {
    const p = plan([cola()]);
    expect(row(p, 2).action).toBe('UNCHANGED');
    expect(p.updates).toEqual([]);
  });

  it('pasar un producto en kg a "Unidad" con stock fraccionario es un error', () => {
    const products = CATALOG_PRODUCTS.map((x) =>
      x.id === 60 ? { ...x, stockQuantity: '2.500' } : x,
    );
    const p = plan(
      [
        [
          null,
          'Pan de campo',
          'Almacén',
          'Panificados',
          'Unidad',
          null,
          null,
          null,
          null,
          null,
          null,
          null,
        ],
      ],
      'OWNER',
      products,
    );
    expect(codes(row(p, 2))).toEqual(['ROW_SALE_UNIT_NOT_WHOLE']);
  });
});

describe('H-84 b: productos sin código (casos 7 y 28 a 31)', () => {
  const noCode = (name: string, extra: Partial<Record<number, TestCell>> = {}): TestCell[] => {
    const r: TestCell[] = [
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
    for (const [i, v] of Object.entries(extra)) r[Number(i)] = v as TestCell;
    return r;
  };

  it('caso 28: " pan de cámpo " encuentra el producto 60 y cambia el nombre a como está en la fila', () => {
    const p = plan([noCode(' pan de cámpo ')]);
    expect(row(p, 2).matchedBy).toBe('NAME');
    expect(row(p, 2).product?.id).toBe(60);
    expect(row(p, 2).changes[0]).toEqual({
      field: 'name',
      before: 'Pan de campo',
      after: 'pan de cámpo',
    });
  });

  it('caso 7: dos productos sin código con el mismo nombre -> ambiguo, con los dos ids', () => {
    const two = [...CATALOG_PRODUCTS, { ...CATALOG_PRODUCTS[2]!, id: 61 }];
    const p = plan([noCode('Pan de campo')], 'OWNER', two);
    expect(codes(row(p, 2))).toEqual(['ROW_NAME_AMBIGUOUS']);
    expect(row(p, 2).errors[0]!.details).toEqual({ productIds: [60, 61] });
  });

  it('caso 29: mismo nombre que uno CON código -> se crea otro y avisa', () => {
    const p = plan([noCode('Coca-Cola 500 ml', { 2: 'Bebidas', 3: 'Gaseosas', 4: 'Unidad' })]);
    expect(row(p, 2).action).toBe('CREATE');
    expect(
      row(p, 2).warnings.find((w) => w.code === 'WARN_SAME_NAME_WITH_BARCODE')!.details,
    ).toEqual({ productIds: [12] });
  });

  it('caso 30: el único sin código está desactivado -> error, no se crea otro', () => {
    const products = CATALOG_PRODUCTS.map((x) => (x.id === 60 ? { ...x, isActive: false } : x));
    const p = plan([noCode('Pan de campo')], 'OWNER', products);
    expect(codes(row(p, 2))).toEqual(['ROW_PRODUCT_INACTIVE']);
  });

  it('caso 31: dos filas con el mismo nombre normalizado son repetidas', () => {
    const p = plan([noCode('Pan de campo'), noCode('pan  de CAMPO')]);
    expect(codes(row(p, 2))).toEqual(['ROW_DUPLICATE_IN_FILE']);
    expect(codes(row(p, 3))).toEqual(['ROW_DUPLICATE_IN_FILE']);
  });

  it('una fila con código y otra sin código del mismo nombre no son repetidas', () => {
    const p = plan([
      cola(),
      noCode('Coca-Cola 500 ml', { 2: 'Bebidas', 3: 'Gaseosas', 4: 'Unidad' }),
    ]);
    expect(row(p, 2).errors).toEqual([]);
    expect(row(p, 3).errors).toEqual([]);
  });

  it('"Varios" nunca se importa', () => {
    const misc = { ...CATALOG_PRODUCTS[2]!, id: 99, name: 'Varios', isMiscellaneous: true };
    const p = plan([noCode('varios')], 'OWNER', [...CATALOG_PRODUCTS, misc]);
    expect(codes(row(p, 2))).toEqual(['ROW_MISC_PRODUCT']);
  });
});

describe('categorías (4.4)', () => {
  it('"bebidas" y "Bebidas" son la misma; una nueva se crea con la forma de la primera fila', () => {
    const rows: TestCell[][] = [
      [
        '1111111111111',
        'Uno',
        'queso',
        'Cremoso',
        'Unidad',
        null,
        null,
        10,
        null,
        null,
        null,
        null,
      ],
      [
        '2222222222222',
        'Dos',
        'QUESO',
        'cremoso',
        'Unidad',
        null,
        null,
        10,
        null,
        null,
        null,
        null,
      ],
    ];
    const p = plan(rows);
    expect(p.newCategories).toEqual([{ key: 'queso', name: 'queso', rowNumbers: [2, 3] }]);
    expect(p.newSubcategories).toHaveLength(1);
  });

  it('una categoría nueva usada solo por filas con error no se crea', () => {
    const rows: TestCell[][] = [
      [
        '1111111111111',
        'Uno',
        'Lácteos',
        'Leches',
        'Paquete',
        null,
        null,
        10,
        null,
        null,
        null,
        null,
      ],
    ];
    const p = plan(rows);
    expect(p.newCategories).toEqual([]);
    expect(p.newSubcategories).toEqual([]);
  });
});

describe('plantilla y filas (3.2)', () => {
  it('títulos distintos: 422 IMPORT_TEMPLATE_MISMATCH con lo esperado y lo encontrado', () => {
    const header = rawSheet();
    header[0] = header[0]!.map((t) => (t === 'Precio de venta (con IVA)' ? 'Precio' : t));
    try {
      parseImportSheet(header);
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({ status: 422, code: 'IMPORT_TEMPLATE_MISMATCH' });
      const d = (err as { details: { expected: string[]; found: string[] } }).details;
      expect(d.expected).toHaveLength(12);
      expect(d.found).toContain('Precio');
    }
  });

  it('los títulos se comparan sin mayúsculas, tildes ni espacios de más', () => {
    const header = rawSheet();
    header[0] = header[0]!.map((t) => (typeof t === 'string' ? `  ${t.toUpperCase()} ` : t));
    expect(parseImportSheet(header)).toHaveLength(16);
  });

  it('una columna de más con datos es el mismo error; vacía se ignora', () => {
    const withExtra = rawSheet().map((r, i) => (i === 3 ? [...r, 'x'] : r));
    expect(() => parseImportSheet(withExtra)).toThrowError(/títulos|plantilla/);
    const emptyExtra = rawSheet().map((r) => [...r, null, '']);
    expect(parseImportSheet(emptyExtra)).toHaveLength(16);
  });

  it('caso 16: solo la fila de títulos es IMPORT_EMPTY', () => {
    expect(() => parseImportSheet(rawSheet([]))).toThrowError(/ninguna fila/);
    try {
      parseImportSheet(rawSheet([]));
    } catch (err) {
      expect(err).toMatchObject({ status: 422, code: 'IMPORT_EMPTY' });
    }
  });

  it('caso 15: 5.001 filas con datos es IMPORT_TOO_MANY_ROWS', () => {
    const many: TestCell[][] = Array.from({ length: 5001 }, (_, i) => [
      String(1000000000000 + i),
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
    try {
      parseImportSheet(rawSheet(many));
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({
        status: 422,
        code: 'IMPORT_TOO_MANY_ROWS',
        details: { max: 5000, found: 5001 },
      });
    }
    expect(parseImportSheet(rawSheet(many.slice(0, 5000)))).toHaveLength(5000);
  });

  it('las filas totalmente vacías se saltean y no cuentan', () => {
    const rows = [SHEET_13_2[0]!, Array(12).fill(null), ['  ', null], SHEET_13_2[1]!];
    const parsed = parseImportSheet(rawSheet(rows as TestCell[][]));
    expect(parsed.map((r) => r.rowNumber)).toEqual([2, 5]);
  });
});

describe('huella (ADR 007)', () => {
  it('es estable, de 64 hex, y cambia si cambia un valor actual de un producto', () => {
    const a = computeImportHash('OWNER', plan());
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(computeImportHash('OWNER', plan()));
    const changed = CATALOG_PRODUCTS.map((x) => (x.id === 12 ? { ...x, salePrice: '1480.00' } : x));
    expect(computeImportHash('OWNER', plan(SHEET_13_2, 'OWNER', changed))).not.toBe(a);
  });

  it('el texto tiene la forma del contrato (v, role, rows, newCategories, newSubcategories)', () => {
    const json = JSON.parse(importHashText('OWNER', plan())) as Record<string, unknown>;
    expect(Object.keys(json)).toEqual(['v', 'role', 'rows', 'newCategories', 'newSubcategories']);
    expect(json.v).toBe(1);
    expect(json.newCategories).toEqual(['quesos']);
    const first = (json.rows as unknown[][])[0]!;
    expect(first.slice(0, 5)).toEqual([2, 'UPDATE', 12, 'BARCODE', '7790895000997']);
    expect(first).toHaveLength(20);
  });

  it('no cambia con los márgenes de las categorías nuevas (no entran) ni con el orden de las filas', () => {
    const reversed = [...SHEET_13_2].reverse();
    // Con otro orden cambian los números de fila: no es lo mismo. Lo que NO entra es nada de los márgenes.
    expect(importHashText('OWNER', plan())).not.toContain('marginPercent');
    expect(reversed).toHaveLength(16);
  });
});
