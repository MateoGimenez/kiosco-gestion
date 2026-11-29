// La huella de la vista previa (docs/api/precios.md 4.5, ADR 007): este test FIJA el texto exacto que
// se hashea. Si cambia la forma, se sube `"v"` y se actualiza este test a propósito.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  computePreviewHash,
  hashBulkRequest,
  previewHashText,
  type PreviewHashInput,
} from '../src/modules/pricing/preview-hash';

// Ejemplo 1 de precios.md (proveedor 3, 10 % sobre costo), con los ítems desordenados a propósito.
const input: PreviewHashInput = {
  scope: 'SUPPLIER',
  supplierId: 3,
  categoryId: null,
  subcategoryId: null,
  target: 'COST',
  percent: '10',
  priceRoundingStep: '10',
  items: [
    {
      productId: 52,
      beforeNetCostPrice: '500',
      beforeCostPrice: '605',
      beforeSalePrice: '790',
      marginPercent: '30',
      vatRatePercent: '21',
      afterNetCostPrice: '550',
      afterCostPrice: '665.5',
      afterSalePrice: '870',
    },
    {
      productId: 51,
      beforeNetCostPrice: '1000.00',
      beforeCostPrice: '1210.00',
      beforeSalePrice: '1820.00',
      marginPercent: '50.00',
      vatRatePercent: '21.00',
      afterNetCostPrice: '1100.00',
      afterCostPrice: '1331.00',
      afterSalePrice: '2000.00',
    },
  ],
  skipped: [
    { productId: 55, reason: 'NO_COST' },
    { productId: 54, reason: 'NO_CHANGE' },
  ],
};

const EXPECTED_TEXT =
  '{"v":1,"scope":"SUPPLIER","supplierId":3,"categoryId":null,"subcategoryId":null,"target":"COST",' +
  '"percent":"10.00","priceRoundingStep":"10.00",' +
  '"items":[[51,"1000.00","1210.00","1820.00","50.00","21.00","1100.00","1331.00","2000.00"],' +
  '[52,"500.00","605.00","790.00","30.00","21.00","550.00","665.50","870.00"]],' +
  '"skipped":[[54,"NO_CHANGE"],[55,"NO_COST"]]}';

describe('previewHashText', () => {
  it('arma siempre el mismo texto: orden de claves, 2 decimales, null y productId ascendente', () => {
    expect(previewHashText(input)).toBe(EXPECTED_TEXT);
  });

  it('la huella es el SHA-256 en hexadecimal de ese texto', () => {
    const hash = computePreviewHash(input);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(createHash('sha256').update(EXPECTED_TEXT).digest('hex'));
  });

  it('la subcategoría entra en la huella (null si no se eligió)', () => {
    const category: PreviewHashInput = {
      ...input,
      scope: 'CATEGORY',
      supplierId: null,
      categoryId: 2,
    };
    const withSub = { ...category, subcategoryId: 5 };
    expect(previewHashText(category)).toContain('"categoryId":2,"subcategoryId":null');
    expect(previewHashText(withSub)).toContain('"categoryId":2,"subcategoryId":5');
    expect(computePreviewHash(category)).not.toBe(computePreviewHash(withSub));
  });

  it('cambia con cualquier valor que cambie el resultado', () => {
    const base = computePreviewHash(input);
    const other = (patch: Partial<PreviewHashInput['items'][number]>) =>
      computePreviewHash({
        ...input,
        items: input.items.map((i) => (i.productId === 51 ? { ...i, ...patch } : i)),
      });
    expect(other({ beforeSalePrice: '1900' })).not.toBe(base);
    expect(other({ marginPercent: '45' })).not.toBe(base);
    expect(other({ vatRatePercent: '10.5' })).not.toBe(base);
    expect(computePreviewHash({ ...input, priceRoundingStep: '50' })).not.toBe(base);
    expect(computePreviewHash({ ...input, skipped: [] })).not.toBe(base);
  });
});

describe('hashBulkRequest', () => {
  const req = {
    clientRequestId: '4d1e2f3a-5b6c-4d7e-8f9a-0b1c2d3e4f5a',
    scope: 'SUPPLIER' as const,
    supplierId: 3,
    categoryId: null,
    subcategoryId: null,
    target: 'COST' as const,
    percent: '10',
    previewHash: 'a'.repeat(64),
    excludedProductIds: [54, 51],
    confirmBelowCost: false,
  };
  it('no depende del orden de los destildados ni del formato del porcentaje', () => {
    expect(hashBulkRequest(req)).toBe(
      hashBulkRequest({ ...req, excludedProductIds: [51, 54], percent: '10.00' }),
    );
  });
  it('otros destildados o confirmar la pérdida es otro pedido', () => {
    expect(hashBulkRequest(req)).not.toBe(hashBulkRequest({ ...req, excludedProductIds: [51] }));
    expect(hashBulkRequest(req)).not.toBe(hashBulkRequest({ ...req, confirmBelowCost: true }));
  });
});
