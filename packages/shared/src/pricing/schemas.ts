// Esquemas de precios: aumentos masivos, precio después de una compra e historial
// (docs/api/precios.md, sección 3). Requests estrictos (campo desconocido → 400); respuestas no
// estrictas. Dinero y porcentajes viajan como string (ADR 002).
import { z } from 'zod';
import { toDecimal } from '../decimal';
import {
  BULK_PRICE_SKIP_REASONS,
  BULK_UPDATE_SCOPES,
  BULK_UPDATE_TARGETS,
  PRICE_CHANGE_SOURCES,
  PURCHASE_PRICE_MODES,
  SALE_UNITS,
} from '../enums';
import { MarginSourceSchema } from '../catalog/products';
import {
  DateOnlySchema,
  MoneyInputSchema,
  PaginationQueryShape,
  QueryIdSchema,
} from '../common/schemas';
import { ClientRequestIdSchema } from '../sales/schemas';
import {
  MAX_BULK_PRICE_PERCENT,
  MAX_BULK_PRICE_PRODUCTS,
  MAX_PURCHASE_PRICE_UPDATE_ITEMS,
} from './constants';

// --- Campos y enums ---------------------------------------------------------------------------

export const BulkUpdateScopeSchema = z.enum(BULK_UPDATE_SCOPES);
export const BulkUpdateTargetSchema = z.enum(BULK_UPDATE_TARGETS);
export const PriceChangeSourceSchema = z.enum(PRICE_CHANGE_SOURCES);
export const PurchasePriceModeSchema = z.enum(PURCHASE_PRICE_MODES);
export const BulkPriceSkipReasonSchema = z.enum(BULK_PRICE_SKIP_REASONS);

/** Porcentaje del aumento: mayor que 0 (solo aumentos, PA-23) y hasta 100 inclusive (H-75 a). */
export const BulkPercentInputSchema = z
  .string('Tiene que ser un texto con el porcentaje.')
  .regex(/^\d{1,3}(\.\d{1,2})?$/, {
    error: 'Ingresá un porcentaje válido (hasta 2 decimales).',
    abort: true,
  })
  .refine((v) => toDecimal(v).gt(0), {
    error: 'El porcentaje tiene que ser mayor que 0.',
    abort: true,
  })
  .refine(
    (v) => toDecimal(v).lte(MAX_BULK_PRICE_PERCENT),
    'Máximo 100 % por aumento. Si necesitás más, hacé dos aumentos.',
  );

/** Huella de la vista previa: SHA-256 en hexadecimal (ADR 007). */
export const PreviewHashSchema = z
  .string('Tiene que ser un texto.')
  .regex(/^[0-9a-f]{64}$/, 'La huella no es válida.');

const IdSchema = z.number().int().positive().max(2_147_483_647);
const UserRefSchema = z.object({ id: z.number().int(), fullName: z.string() });
const NamedRefSchema = z.object({ id: z.number().int(), name: z.string() });

// --- Requests ------------------------------------------------------------------------------------

/**
 * Qué productos entran y qué sube (3.2). Unión por `scope`, con objetos estrictos: SUPPLIER pide
 * `supplierId` y rechaza `categoryId`/`subcategoryId`; CATEGORY pide `categoryId` (con
 * `subcategoryId` opcional) y rechaza `supplierId`. Cada error cae en el campo que corresponde.
 */
function selectionVariants<E extends z.ZodRawShape>(id: z.ZodType<number>, extra: E) {
  const common = { target: BulkUpdateTargetSchema, percent: BulkPercentInputSchema, ...extra };
  return z.discriminatedUnion('scope', [
    z.strictObject({ scope: z.literal('SUPPLIER'), supplierId: id, ...common }),
    z.strictObject({
      scope: z.literal('CATEGORY'),
      categoryId: id,
      subcategoryId: id.optional(),
      ...common,
    }),
  ]);
}

/** Vista previa (query string): los ids llegan como texto. Nunca recibe exclusiones. */
export const BulkPricePreviewQuerySchema = selectionVariants(QueryIdSchema, {});
export type BulkPricePreviewQuery = z.infer<typeof BulkPricePreviewQuerySchema>;

/** Ids destildados (H-74 c): enteros positivos, sin repetidos, hasta 2000. */
export const ExcludedProductIdsSchema = z
  .array(IdSchema)
  .max(MAX_BULK_PRICE_PRODUCTS, `Hasta ${MAX_BULK_PRICE_PRODUCTS} productos.`)
  .refine((ids) => new Set(ids).size === ids.length, 'No repitas productos.');

/** Confirmar el aumento: los mismos parámetros que la vista previa y la huella. Nunca precios. */
export const CreateBulkPriceUpdateRequestSchema = selectionVariants(IdSchema, {
  clientRequestId: ClientRequestIdSchema,
  previewHash: PreviewHashSchema,
  excludedProductIds: ExcludedProductIdsSchema.default([]),
  confirmBelowCost: z.boolean().optional(),
});
export type CreateBulkPriceUpdateRequest = z.infer<typeof CreateBulkPriceUpdateRequestSchema>;

export const BulkPriceUpdateListQuerySchema = z
  .strictObject({
    ...PaginationQueryShape,
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
    scope: BulkUpdateScopeSchema.optional(),
    supplierId: QueryIdSchema.optional(),
    categoryId: QueryIdSchema.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'],
    message: 'La fecha final no puede ser anterior a la inicial.',
  });
export type BulkPriceUpdateListQuery = z.infer<typeof BulkPriceUpdateListQuerySchema>;

export const PurchasePriceUpdateItemInputSchema = z.strictObject({
  productId: IdSchema,
  mode: PurchasePriceModeSchema,
  /** SUGGESTED: el sugerido que mostró la pantalla (se compara). MANUAL: el precio elegido. */
  salePrice: MoneyInputSchema,
});
export type PurchasePriceUpdateItemInput = z.infer<typeof PurchasePriceUpdateItemInputSchema>;

export const PurchasePriceUpdateRequestSchema = z.strictObject({
  items: z
    .array(PurchasePriceUpdateItemInputSchema)
    .min(1, 'Elegí al menos un precio.')
    .max(MAX_PURCHASE_PRICE_UPDATE_ITEMS)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, {
      message: 'No repitas productos.',
    }),
  confirmBelowCost: z.boolean().optional(),
});
export type PurchasePriceUpdateRequest = z.infer<typeof PurchasePriceUpdateRequestSchema>;

export const PriceChangeListQuerySchema = z
  .strictObject({
    ...PaginationQueryShape,
    source: PriceChangeSourceSchema.optional(),
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'],
    message: 'La fecha final no puede ser anterior a la inicial.',
  });
export type PriceChangeListQuery = z.infer<typeof PriceChangeListQuerySchema>;

// --- Respuestas ------------------------------------------------------------------------------------

/** Costo neto, costo final y precio de venta en un momento. */
export const PriceSnapshotSchema = z.object({
  netCostPrice: z.string(),
  costPrice: z.string(),
  salePrice: z.string(),
});
export type PriceSnapshot = z.infer<typeof PriceSnapshotSchema>;

export const BulkPricePreviewItemSchema = z.object({
  productId: z.number().int(),
  name: z.string(),
  barcode: z.string().nullable(),
  saleUnit: z.enum(SALE_UNITS),
  category: NamedRefSchema,
  subcategory: NamedRefSchema,
  defaultSupplier: NamedRefSchema.nullable(),
  vatRatePercent: z.string(),
  effectiveMarginPercent: z.string(),
  marginSource: MarginSourceSchema,
  before: PriceSnapshotSchema,
  after: PriceSnapshotSchema,
  suggestedPrice: z.string().nullable(),
  keepsPrice: z.boolean(),
  salePriceChangePercent: z.string().nullable(),
  realMarginPercentBefore: z.string().nullable(),
  realMarginPercentAfter: z.string().nullable(),
  isBelowCost: z.boolean(),
});
export type BulkPricePreviewItem = z.infer<typeof BulkPricePreviewItemSchema>;

export const BulkPriceSkippedItemSchema = z.object({
  productId: z.number().int(),
  name: z.string(),
  reason: BulkPriceSkipReasonSchema,
});
export type BulkPriceSkippedItem = z.infer<typeof BulkPriceSkippedItemSchema>;

export const BulkPricePreviewSchema = z.object({
  scope: BulkUpdateScopeSchema,
  supplier: z.object({ id: z.number().int(), name: z.string(), isActive: z.boolean() }).nullable(),
  category: NamedRefSchema.nullable(),
  subcategory: NamedRefSchema.nullable(),
  target: BulkUpdateTargetSchema,
  percent: z.string(),
  priceRoundingStep: z.string(),
  items: z.array(BulkPricePreviewItemSchema),
  skipped: z.array(BulkPriceSkippedItemSchema),
  affectedCount: z.number().int(),
  keepsPriceCount: z.number().int(),
  belowCostCount: z.number().int(),
  previewHash: z.string(),
});
export type BulkPricePreview = z.infer<typeof BulkPricePreviewSchema>;

export const BulkPriceUpdateItemSchema = z.object({
  priceChangeId: z.number().int(),
  productId: z.number().int(),
  productName: z.string(),
  before: PriceSnapshotSchema,
  after: PriceSnapshotSchema,
});
export type BulkPriceUpdateItem = z.infer<typeof BulkPriceUpdateItemSchema>;

export const BulkPriceUpdateListItemSchema = z.object({
  id: z.number().int(),
  scope: BulkUpdateScopeSchema,
  supplier: NamedRefSchema.nullable(),
  category: NamedRefSchema.nullable(),
  subcategory: NamedRefSchema.nullable(),
  target: BulkUpdateTargetSchema,
  percent: z.string(),
  priceRoundingStep: z.string(),
  productsAffected: z.number().int(),
  productsExcluded: z.number().int(),
  user: UserRefSchema,
  createdAt: z.string(),
});
export type BulkPriceUpdateListItem = z.infer<typeof BulkPriceUpdateListItemSchema>;

export const BulkPriceUpdateDetailSchema = BulkPriceUpdateListItemSchema.extend({
  items: z.array(BulkPriceUpdateItemSchema),
});
export type BulkPriceUpdateDetail = z.infer<typeof BulkPriceUpdateDetailSchema>;

export const BulkPriceUpdatePageSchema = z.object({
  items: z.array(BulkPriceUpdateListItemSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

export const CreateBulkPriceUpdateResponseSchema = z.object({
  bulkPriceUpdate: BulkPriceUpdateDetailSchema,
  isReplay: z.boolean(),
});
export type CreateBulkPriceUpdateResponse = z.infer<typeof CreateBulkPriceUpdateResponseSchema>;

export const PRICE_CHANGED_FIELDS = ['NET_COST', 'COST', 'SALE_PRICE', 'MARGIN'] as const;
export type PriceChangedField = (typeof PRICE_CHANGED_FIELDS)[number];

/** Una fila del historial de precios y costos (PRE-06). */
export const PriceChangeItemSchema = z.object({
  id: z.number().int(),
  productId: z.number().int(),
  source: PriceChangeSourceSchema,
  oldNetCostPrice: z.string(),
  newNetCostPrice: z.string(),
  oldCostPrice: z.string(),
  newCostPrice: z.string(),
  oldSalePrice: z.string(),
  newSalePrice: z.string(),
  oldMarginPercent: z.string().nullable(),
  newMarginPercent: z.string().nullable(),
  changedFields: z.array(z.enum(PRICE_CHANGED_FIELDS)),
  purchase: z
    .object({
      id: z.number().int(),
      supplierName: z.string(),
      documentNumber: z.string().nullable(),
    })
    .nullable(),
  bulkPriceUpdate: z
    .object({ id: z.number().int(), target: BulkUpdateTargetSchema, percent: z.string() })
    .nullable(),
  user: UserRefSchema,
  createdAt: z.string(),
});
export type PriceChangeItem = z.infer<typeof PriceChangeItemSchema>;

export const PriceChangePageSchema = z.object({
  items: z.array(PriceChangeItemSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

/** Un producto de `details.items` de `422 PRICE_BELOW_COST` en forma de lista (4.4). */
export const BelowCostItemSchema = z.object({
  productId: z.number().int(),
  name: z.string(),
  salePrice: z.string(),
  costPrice: z.string(),
  realMarginPercent: z.string().nullable(),
});
export type BelowCostItem = z.infer<typeof BelowCostItemSchema>;
