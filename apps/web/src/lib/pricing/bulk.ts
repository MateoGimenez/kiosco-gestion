// Lógica de la pantalla de aumento masivo, sin React (se prueba aparte).
import { BulkPercentInputSchema } from '@kiosco/shared';
import { ApiError } from '../api';
import { normalizeDecimalInput } from '../catalog/decimalInput';
import type { BelowCostItem, BulkPricePreview, BulkPricePreviewItem } from './types';

export interface PercentCheck {
  /** Texto para mandar a la API ("8", "8.5"), o `null` si no sirve. */
  value: string | null;
  error?: string;
}

/** Lee el porcentaje escrito ("8", "8,5") y lo valida con el mismo esquema que el servidor. */
export function checkBulkPercent(text: string): PercentCheck {
  if (text.trim() === '') return { value: null, error: 'Escribí el porcentaje del aumento.' };
  const normalized = normalizeDecimalInput(text);
  if (normalized === null || normalized.startsWith('-')) {
    return {
      value: null,
      error: normalized?.startsWith('-')
        ? 'Solo se hacen aumentos: el porcentaje tiene que ser mayor que 0.'
        : 'Escribí solo números. Por ejemplo: 8 o 12,5.',
    };
  }
  const parsed = BulkPercentInputSchema.safeParse(normalized);
  if (!parsed.success) {
    return { value: null, error: parsed.error.issues[0]?.message ?? 'El porcentaje no es válido.' };
  }
  return { value: normalized };
}

export interface BulkSummary {
  /** Total de productos que cambiarían (M). */
  total: number;
  /** Los que están tildados (N). */
  selected: number;
  /** Tildados que quedan a pérdida. */
  belowCost: number;
  /** Tildados cuyo precio queda como estaba. */
  keepsPrice: number;
}

/** Resumen en vivo: solo cuentan los productos tildados. */
export function summarizeBulk(
  items: readonly BulkPricePreviewItem[],
  excluded: ReadonlySet<number>,
): BulkSummary {
  let selected = 0;
  let belowCost = 0;
  let keepsPrice = 0;
  for (const item of items) {
    if (excluded.has(item.productId)) continue;
    selected += 1;
    if (item.isBelowCost) belowCost += 1;
    if (item.keepsPrice) keepsPrice += 1;
  }
  return { total: items.length, selected, belowCost, keepsPrice };
}

/** De los destildados, los que siguen en la vista previa nueva (los que se sumaron quedan tildados). */
export function keepExcluded(
  excluded: ReadonlySet<number>,
  preview: Pick<BulkPricePreview, 'items'>,
): Set<number> {
  const stillThere = new Set(preview.items.map((item) => item.productId));
  return new Set([...excluded].filter((id) => stillThere.has(id)));
}

/** Los ids destildados en orden, para mandarlos al servidor (nunca los tildados). */
export function excludedIds(excluded: ReadonlySet<number>): number[] {
  return [...excluded].sort((a, b) => a - b);
}

/** Productos tildados que quedan a pérdida, con la forma de la lista del `422 PRICE_BELOW_COST`. */
export function belowCostOfSelection(
  items: readonly BulkPricePreviewItem[],
  excluded: ReadonlySet<number>,
): BelowCostItem[] {
  return items
    .filter((item) => item.isBelowCost && !excluded.has(item.productId))
    .map((item) => ({
      productId: item.productId,
      name: item.name,
      salePrice: item.after.salePrice,
      costPrice: item.after.costPrice,
      realMarginPercent: item.realMarginPercentAfter,
    }));
}

/** ¿El error pide recargar la vista previa (los datos cambiaron o un destildado ya no está)? */
export function needsPreviewReload(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === 'BULK_PREVIEW_OUTDATED' || error.code === 'BULK_UPDATE_EXCLUDED_NOT_IN_SCOPE')
  );
}
