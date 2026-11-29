// Tipos de aumentos masivos, historial de precios y precios después de una compra.
// Salen de los esquemas Zod de @kiosco/shared (docs/api/precios.md); acá no se duplica ninguno.
import type {
  BulkUpdateScope,
  BulkUpdateTarget,
  CreateBulkPriceUpdateRequest,
} from '@kiosco/shared';

export type {
  BelowCostItem,
  BulkPriceSkipReason,
  BulkPriceSkippedItem,
  BulkPricePreview,
  BulkPricePreviewItem,
  BulkPriceUpdateDetail,
  BulkPriceUpdateItem,
  BulkPriceUpdateListItem,
  BulkUpdateScope,
  BulkUpdateTarget,
  CreateBulkPriceUpdateRequest,
  CreateBulkPriceUpdateResponse,
  PriceChangeItem,
  PriceChangeSource,
  PriceChangedField,
  PriceSnapshot,
  PurchasePriceUpdateRequest,
  PurchasePriceUpdateResponse,
  PurchasePriceUpdateItemInput,
} from '@kiosco/shared';

/** Qué productos entran y qué sube: lo mismo que lleva la vista previa y la confirmación. */
export type BulkSelection =
  | { scope: 'SUPPLIER'; supplierId: number; target: BulkUpdateTarget; percent: string }
  | {
      scope: 'CATEGORY';
      categoryId: number;
      subcategoryId?: number;
      target: BulkUpdateTarget;
      percent: string;
    };

/** Cuerpo de la confirmación (nunca lleva precios). */
export type BulkConfirmBody = CreateBulkPriceUpdateRequest;
