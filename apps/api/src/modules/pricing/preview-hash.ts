// Huella de la vista previa de un aumento masivo (docs/api/precios.md 4.5, ADR 007).
// UNA sola función para la vista previa y la confirmación. El texto que se hashea tiene que armarse
// siempre igual (orden, decimales, null): un test lo fija. Si se cambia la forma, se sube `v`.
import { createHash } from 'node:crypto';
import type { BulkPriceSkipReason, BulkUpdateScope, BulkUpdateTarget } from '@kiosco/shared';
import { money } from '../../lib/db';

export interface PreviewHashItem {
  productId: number;
  /** Antes: costo neto, costo final y precio. */
  beforeNetCostPrice: string;
  beforeCostPrice: string;
  beforeSalePrice: string;
  /** Margen que se usa (producto, subcategoría o categoría) y IVA de venta. */
  marginPercent: string;
  vatRatePercent: string;
  /** Después: costo neto, costo final y precio. */
  afterNetCostPrice: string;
  afterCostPrice: string;
  afterSalePrice: string;
}

export interface PreviewHashInput {
  scope: BulkUpdateScope;
  supplierId: number | null;
  categoryId: number | null;
  subcategoryId: number | null;
  target: BulkUpdateTarget;
  percent: string;
  priceRoundingStep: string;
  items: PreviewHashItem[];
  skipped: { productId: number; reason: BulkPriceSkipReason }[];
}

/**
 * Texto JSON que se hashea: `{"v":1,"scope",...,"items":[[...]],"skipped":[[...]]}`. Importes con 2
 * decimales como texto, ids como números, `null` para lo que no viene; items y skipped por
 * `productId` ascendente. Los destildados NO entran: la huella describe todo el alcance.
 */
export function previewHashText(input: PreviewHashInput): string {
  const byId = <T extends { productId: number }>(list: T[]) =>
    [...list].sort((a, b) => a.productId - b.productId);
  return JSON.stringify({
    v: 1,
    scope: input.scope,
    supplierId: input.supplierId,
    categoryId: input.categoryId,
    subcategoryId: input.subcategoryId,
    target: input.target,
    percent: money(input.percent),
    priceRoundingStep: money(input.priceRoundingStep),
    items: byId(input.items).map((i) => [
      i.productId,
      money(i.beforeNetCostPrice),
      money(i.beforeCostPrice),
      money(i.beforeSalePrice),
      money(i.marginPercent),
      money(i.vatRatePercent),
      money(i.afterNetCostPrice),
      money(i.afterCostPrice),
      money(i.afterSalePrice),
    ]),
    skipped: byId(input.skipped).map((s) => [s.productId, s.reason]),
  });
}

/** SHA-256 en hexadecimal (64 caracteres) del texto de arriba. */
export function computePreviewHash(input: PreviewHashInput): string {
  return createHash('sha256').update(previewHashText(input)).digest('hex');
}

/** Huella del PEDIDO de confirmación (`requestHash`, 6.2): sirve para los reintentos; nunca se devuelve. */
export function hashBulkRequest(input: {
  clientRequestId: string;
  scope: BulkUpdateScope;
  supplierId: number | null;
  categoryId: number | null;
  subcategoryId: number | null;
  target: BulkUpdateTarget;
  percent: string;
  previewHash: string;
  excludedProductIds: number[];
  confirmBelowCost: boolean;
}): string {
  const canonical = {
    clientRequestId: input.clientRequestId,
    scope: input.scope,
    supplierId: input.supplierId,
    categoryId: input.categoryId,
    subcategoryId: input.subcategoryId,
    target: input.target,
    percent: money(input.percent),
    previewHash: input.previewHash,
    excludedProductIds: [...input.excludedProductIds].sort((a, b) => a - b),
    confirmBelowCost: input.confirmBelowCost,
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
