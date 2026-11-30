// Datos de ejemplo de docs/api/precios.md, sección 10 (paso de redondeo $ 10, IVA de venta 21 %).
import type {
  BulkPricePreview,
  BulkPricePreviewItem,
  BulkPriceUpdateDetail,
  PriceChangeItem,
} from '../lib/pricing/types';
import type { CostChange } from '@kiosco/shared';

const HASH = 'a'.repeat(64);
const HASH_2 = 'b'.repeat(64);

function previewItem(
  over: Partial<BulkPricePreviewItem> & Pick<BulkPricePreviewItem, 'productId' | 'name'>,
): BulkPricePreviewItem {
  return {
    barcode: null,
    saleUnit: 'UNIT',
    category: { id: 2, name: 'Golosinas' },
    subcategory: { id: 4, name: 'Chocolates' },
    defaultSupplier: { id: 3, name: 'Distribuidora Sur' },
    vatRatePercent: '21.00',
    effectiveMarginPercent: '50.00',
    marginSource: 'SUBCATEGORY',
    before: { netCostPrice: '1000.00', costPrice: '1210.00', salePrice: '1820.00' },
    after: { netCostPrice: '1100.00', costPrice: '1331.00', salePrice: '2000.00' },
    suggestedPrice: '2000.00',
    keepsPrice: false,
    salePriceChangePercent: '9.89',
    realMarginPercentBefore: '24.28',
    realMarginPercentAfter: '50.26',
    isBelowCost: false,
    ...over,
  };
}

export const ITEM_A = previewItem({ productId: 51, name: 'Chocolate Águila 100 g' });
export const ITEM_B = previewItem({
  productId: 52,
  name: 'Alfajor triple',
  before: { netCostPrice: '500.00', costPrice: '605.00', salePrice: '790.00' },
  after: { netCostPrice: '550.00', costPrice: '665.50', salePrice: '870.00' },
  suggestedPrice: '870.00',
  salePriceChangePercent: '10.13',
  realMarginPercentBefore: '30.58',
  realMarginPercentAfter: '30.73',
});
export const ITEM_C = previewItem({
  productId: 53,
  name: 'Caramelos masticables',
  subcategory: { id: 5, name: 'Caramelos' },
  before: { netCostPrice: '1000.00', costPrice: '1210.00', salePrice: '1700.00' },
  after: { netCostPrice: '1100.00', costPrice: '1331.00', salePrice: '1870.00' },
  suggestedPrice: '1870.00',
  salePriceChangePercent: '10.00',
  realMarginPercentAfter: '40.50',
});
/** H-72 a: precio a mano más alto que el sugerido: el costo sube y el precio queda. */
export const ITEM_D = previewItem({
  productId: 54,
  name: 'Chicle importado',
  subcategory: { id: 5, name: 'Caramelos' },
  before: { netCostPrice: '1000.00', costPrice: '1210.00', salePrice: '2500.00' },
  after: { netCostPrice: '1100.00', costPrice: '1331.00', salePrice: '2500.00' },
  suggestedPrice: '1870.00',
  keepsPrice: true,
  salePriceChangePercent: '0.00',
  realMarginPercentAfter: '87.83',
});
/** Producto nuevo que aparece en una segunda vista previa. */
export const ITEM_H = previewItem({ productId: 58, name: 'Garrapiñada' });
/** Ejemplo 2: queda a pérdida al subir 10 % sobre el precio. */
export const ITEM_G = previewItem({
  productId: 57,
  name: 'Gomitas',
  subcategory: { id: 5, name: 'Caramelos' },
  before: { netCostPrice: '1000.00', costPrice: '1210.00', salePrice: '1000.00' },
  after: { netCostPrice: '1000.00', costPrice: '1210.00', salePrice: '1100.00' },
  suggestedPrice: null,
  salePriceChangePercent: '10.00',
  realMarginPercentBefore: '-18.18',
  realMarginPercentAfter: '-9.09',
  isBelowCost: true,
});

/** Ejemplo 1: 10 % sobre costo, proveedor 3. E se saltea por no tener costo. */
export const PREVIEW_COST: BulkPricePreview = {
  scope: 'SUPPLIER',
  supplier: { id: 3, name: 'Distribuidora Sur', isActive: true },
  category: null,
  subcategory: null,
  target: 'COST',
  percent: '10.00',
  priceRoundingStep: '10.00',
  items: [ITEM_A, ITEM_B, ITEM_C, ITEM_D],
  skipped: [{ productId: 55, name: 'Bombón sin costo', reason: 'NO_COST' }],
  affectedCount: 4,
  keepsPriceCount: 1,
  belowCostCount: 0,
  previewHash: HASH,
};

/** Vista previa que se pide después de un `409`: C ya no está y se suma H. */
export const PREVIEW_COST_2: BulkPricePreview = {
  ...PREVIEW_COST,
  items: [ITEM_A, ITEM_B, ITEM_D, ITEM_H],
  skipped: [],
  previewHash: HASH_2,
};

/** Ejemplo 2: 10 % sobre el precio de Golosinas, con Gomitas a pérdida. */
export const PREVIEW_PRICE_LOSS: BulkPricePreview = {
  scope: 'SUPPLIER',
  supplier: { id: 3, name: 'Distribuidora Sur', isActive: true },
  category: null,
  subcategory: null,
  target: 'SALE_PRICE',
  percent: '10.00',
  priceRoundingStep: '10.00',
  items: [{ ...ITEM_B, after: { ...ITEM_B.before, salePrice: '870.00' } }, ITEM_G],
  skipped: [],
  affectedCount: 2,
  keepsPriceCount: 0,
  belowCostCount: 1,
  previewHash: HASH,
};

export const PREVIEW_EMPTY: BulkPricePreview = {
  ...PREVIEW_COST,
  items: [],
  skipped: [],
  affectedCount: 0,
  keepsPriceCount: 0,
  previewHash: HASH,
};

export const BULK_DETAIL: BulkPriceUpdateDetail = {
  id: 7,
  scope: 'SUPPLIER',
  supplier: { id: 3, name: 'Distribuidora Sur' },
  category: null,
  subcategory: null,
  target: 'COST',
  percent: '10.00',
  priceRoundingStep: '10.00',
  productsAffected: 3,
  productsExcluded: 1,
  user: { id: 4, fullName: 'Lucía Pérez' },
  createdAt: '2026-11-28T13:00:00.000Z',
  items: [
    {
      priceChangeId: 120,
      productId: 51,
      productName: ITEM_A.name,
      before: ITEM_A.before,
      after: ITEM_A.after,
    },
    {
      priceChangeId: 121,
      productId: 52,
      productName: ITEM_B.name,
      before: ITEM_B.before,
      after: ITEM_B.after,
    },
    {
      priceChangeId: 122,
      productId: 54,
      productName: ITEM_D.name,
      before: ITEM_D.before,
      after: ITEM_D.after,
    },
  ],
};

/** Ejemplo 7: historial del producto 51. */
export const HISTORY_ITEMS: PriceChangeItem[] = [
  {
    id: 118,
    productId: 51,
    source: 'BULK_UPDATE',
    oldNetCostPrice: '1000.00',
    newNetCostPrice: '1100.00',
    oldCostPrice: '1210.00',
    newCostPrice: '1331.00',
    oldSalePrice: '1900.00',
    newSalePrice: '2000.00',
    oldMarginPercent: null,
    newMarginPercent: null,
    changedFields: ['NET_COST', 'COST', 'SALE_PRICE'],
    purchase: null,
    bulkPriceUpdate: { id: 7, target: 'COST', percent: '10.00' },
    user: { id: 4, fullName: 'Lucía Pérez' },
    createdAt: '2026-11-28T13:00:00.000Z',
  },
  {
    id: 110,
    productId: 51,
    source: 'PURCHASE',
    oldNetCostPrice: '900.00',
    newNetCostPrice: '1000.00',
    oldCostPrice: '1089.00',
    newCostPrice: '1210.00',
    oldSalePrice: '1900.00',
    newSalePrice: '1900.00',
    oldMarginPercent: null,
    newMarginPercent: null,
    changedFields: ['NET_COST', 'COST'],
    purchase: { id: 21, supplierName: 'Distribuidora Sur', documentNumber: 'A-0001' },
    bulkPriceUpdate: null,
    user: { id: 4, fullName: 'Lucía Pérez' },
    createdAt: '2026-11-26T13:00:00.000Z',
  },
  {
    id: 95,
    productId: 51,
    source: 'MANUAL',
    oldNetCostPrice: '1000.00',
    newNetCostPrice: '1000.00',
    oldCostPrice: '1210.00',
    newCostPrice: '1210.00',
    oldSalePrice: '1820.00',
    newSalePrice: '1900.00',
    oldMarginPercent: null,
    newMarginPercent: '45.00',
    changedFields: ['SALE_PRICE', 'MARGIN'],
    purchase: null,
    bulkPriceUpdate: null,
    user: { id: 1, fullName: 'Pedro Gómez' },
    createdAt: '2026-11-25T13:20:00.000Z',
  },
];

/** Ejemplo 4: la compra deja neto 833,33 / final 1.008,33; sugerido 1.520. */
export const COST_CHANGE_COLA: CostChange = {
  productId: 12,
  productName: 'Gaseosa cola 500 ml',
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
};

/** Ejemplo 5: Gomitas con costo 1.000 + IVA y precio 1.000: el precio de hoy queda a pérdida. */
export const COST_CHANGE_LOSS: CostChange = {
  ...COST_CHANGE_COLA,
  productId: 57,
  productName: 'Gomitas',
  previousNetCostPrice: '900.00',
  newNetCostPrice: '1000.00',
  previousCostPrice: '1089.00',
  newCostPrice: '1210.00',
  netCostChangePercent: '11.11',
  salePrice: '1000.00',
  effectiveMarginPercent: '40.00',
  marginSource: 'CATEGORY',
  suggestedPrice: '1700.00',
  currentSalePrice: '1000.00',
  realMarginPercent: '-17.36',
  isBelowCost: true,
};
