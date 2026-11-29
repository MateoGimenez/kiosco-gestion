import { describe, expect, it } from 'vitest';
import { CostChangeSchema } from '../purchases/schemas';
import {
  BulkPercentInputSchema,
  BulkPricePreviewQuerySchema,
  CreateBulkPriceUpdateRequestSchema,
  PriceChangeListQuerySchema,
  PurchasePriceUpdateRequestSchema,
} from './schemas';

const HASH = 'a'.repeat(64);
const create = {
  clientRequestId: '4d1e2f3a-5b6c-4d7e-8f9a-0b1c2d3e4f5a',
  scope: 'SUPPLIER',
  supplierId: 3,
  target: 'COST',
  percent: '10',
  previewHash: HASH,
};
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

describe('BulkPercentInputSchema (H-75 a)', () => {
  it.each(['8', '100', '0.01', '10.5', '99.99'])('acepta %s', (v) => {
    expect(ok(BulkPercentInputSchema, v)).toBe(true);
  });
  it.each(['0', '0.00', '-5', '10.555', '100.01', '150', '1000', '', 'abc'])('rechaza %s', (v) => {
    expect(ok(BulkPercentInputSchema, v)).toBe(false);
  });
  it('rechaza un número de JSON', () => {
    expect(ok(BulkPercentInputSchema, 10)).toBe(false);
  });
});

describe('CreateBulkPriceUpdateRequestSchema', () => {
  it('acepta el ejemplo y completa los valores por defecto', () => {
    const r = CreateBulkPriceUpdateRequestSchema.safeParse(create);
    expect(r.success).toBe(true);
    expect(r.success && r.data.excludedProductIds).toEqual([]);
  });
  it('acepta categoría con subcategoría opcional y destildados', () => {
    expect(
      ok(CreateBulkPriceUpdateRequestSchema, {
        clientRequestId: create.clientRequestId,
        previewHash: HASH,
        target: 'COST',
        percent: '10',
        scope: 'CATEGORY',
        categoryId: 2,
        subcategoryId: 5,
        excludedProductIds: [54],
        confirmBelowCost: true,
      }),
    ).toBe(true);
  });
  it('subcategoryId con scope SUPPLIER, o supplierId con CATEGORY, es error', () => {
    expect(ok(CreateBulkPriceUpdateRequestSchema, { ...create, subcategoryId: 5 })).toBe(false);
    expect(ok(CreateBulkPriceUpdateRequestSchema, { ...create, categoryId: 2 })).toBe(false);
    expect(
      ok(CreateBulkPriceUpdateRequestSchema, { ...create, scope: 'CATEGORY', categoryId: 2 }),
    ).toBe(false);
  });
  it('faltan campos de cada scope → error', () => {
    const { supplierId: _omit, ...withoutSupplier } = create;
    expect(ok(CreateBulkPriceUpdateRequestSchema, withoutSupplier)).toBe(false);
  });
  it('excludedProductIds: repetidos, 0, negativos o 2001 ids → error; 2000 ids → ok', () => {
    const withEx = (ids: number[]) => ({ ...create, excludedProductIds: ids });
    expect(ok(CreateBulkPriceUpdateRequestSchema, withEx([54, 54]))).toBe(false);
    expect(ok(CreateBulkPriceUpdateRequestSchema, withEx([0]))).toBe(false);
    expect(ok(CreateBulkPriceUpdateRequestSchema, withEx([-1]))).toBe(false);
    const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    expect(ok(CreateBulkPriceUpdateRequestSchema, withEx(ids(2001)))).toBe(false);
    expect(ok(CreateBulkPriceUpdateRequestSchema, withEx(ids(2000)))).toBe(true);
  });
  it('no acepta precios, costos ni listas de productos (estricto)', () => {
    for (const extra of [{ salePrice: '1' }, { netCostPrice: '1' }, { items: [] }]) {
      expect(ok(CreateBulkPriceUpdateRequestSchema, { ...create, ...extra })).toBe(false);
    }
  });
  it('la huella tiene que ser SHA-256 en minúsculas', () => {
    expect(ok(CreateBulkPriceUpdateRequestSchema, { ...create, previewHash: 'A'.repeat(64) })).toBe(
      false,
    );
    expect(ok(CreateBulkPriceUpdateRequestSchema, { ...create, previewHash: 'abc' })).toBe(false);
  });
});

describe('BulkPricePreviewQuerySchema', () => {
  it('convierte los ids de la query', () => {
    const r = BulkPricePreviewQuerySchema.safeParse({
      scope: 'CATEGORY',
      categoryId: '2',
      subcategoryId: '5',
      target: 'SALE_PRICE',
      percent: '10',
    });
    expect(r.success && r.data).toMatchObject({ categoryId: 2, subcategoryId: 5 });
  });
  it('excludedProductIds en la vista previa → error', () => {
    expect(
      ok(BulkPricePreviewQuerySchema, {
        scope: 'SUPPLIER',
        supplierId: '3',
        target: 'COST',
        percent: '8',
        excludedProductIds: '1',
      }),
    ).toBe(false);
  });
  it('subcategoryId con SUPPLIER → error', () => {
    expect(
      ok(BulkPricePreviewQuerySchema, {
        scope: 'SUPPLIER',
        supplierId: '3',
        subcategoryId: '5',
        target: 'COST',
        percent: '8',
      }),
    ).toBe(false);
  });
});

describe('PurchasePriceUpdateRequestSchema', () => {
  const item = (productId: number) => ({ productId, mode: 'SUGGESTED', salePrice: '1520' });
  it('acepta de 1 a 200 ítems', () => {
    expect(ok(PurchasePriceUpdateRequestSchema, { items: [item(12)] })).toBe(true);
    const many = Array.from({ length: 200 }, (_, i) => item(i + 1));
    expect(ok(PurchasePriceUpdateRequestSchema, { items: many })).toBe(true);
  });
  it('rechaza ids repetidos, 0 o 201 ítems, y modos o campos desconocidos', () => {
    expect(ok(PurchasePriceUpdateRequestSchema, { items: [item(1), item(1)] })).toBe(false);
    expect(ok(PurchasePriceUpdateRequestSchema, { items: [] })).toBe(false);
    const many = Array.from({ length: 201 }, (_, i) => item(i + 1));
    expect(ok(PurchasePriceUpdateRequestSchema, { items: many })).toBe(false);
    expect(ok(PurchasePriceUpdateRequestSchema, { items: [{ ...item(1), mode: 'OTHER' }] })).toBe(
      false,
    );
    expect(ok(PurchasePriceUpdateRequestSchema, { items: [{ ...item(1), costPrice: '1' }] })).toBe(
      false,
    );
  });
});

describe('PriceChangeListQuerySchema', () => {
  it('valida origen y fechas', () => {
    expect(ok(PriceChangeListQuerySchema, { source: 'PURCHASE', from: '2026-11-01' })).toBe(true);
    expect(ok(PriceChangeListQuerySchema, { source: 'OTHER' })).toBe(false);
    expect(ok(PriceChangeListQuerySchema, { from: '2026-12-01', to: '2026-11-01' })).toBe(false);
  });
});

describe('CostChangeSchema (ejemplo 4)', () => {
  it('acepta el aviso con sugerido 1.520 y margen real 43,80', () => {
    expect(
      ok(CostChangeSchema, {
        productId: 12,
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
      }),
    ).toBe(true);
  });
});
