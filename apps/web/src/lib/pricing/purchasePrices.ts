// Decisión de precios después de una compra (docs/api/precios.md 8 y 14.3), sin React.
// Dinero siempre con Decimal: nunca Number() sobre un importe.
import {
  Decimal,
  MoneyInputSchema,
  isBelowCost,
  type CostChange,
  type PurchasePriceUpdateItemInput,
} from '@kiosco/shared';
import { ApiError } from '../api';
import { toApiNumber } from '../catalog/decimalInput';
import { checkMoney } from '../catalog/validation';

export type PriceChoice = 'KEEP' | 'SUGGESTED' | 'MANUAL';

/** Lo que eligió la persona para un producto. "Dejar igual" es lo que está marcado al abrir. */
export interface PriceDraft {
  choice: PriceChoice;
  manualText: string;
}

export const KEEP_DRAFT: PriceDraft = { choice: 'KEEP', manualText: '' };

/** Sugerido que se usa: el que el servidor avisó que cambió, si hubo uno; si no, el de la fila. */
export function effectiveSuggested(
  change: Pick<CostChange, 'productId' | 'suggestedPrice'>,
  overrides: Readonly<Record<number, string>>,
): string | null {
  return overrides[change.productId] ?? change.suggestedPrice;
}

export interface RowPlan {
  /** Lo que se manda al servidor; `null` si la fila no cambia el precio. */
  item: PurchasePriceUpdateItemInput | null;
  /** Precio nuevo (para el margen en vivo), si hay uno válido. */
  newPrice: Decimal | null;
  error?: string;
}

/** Qué pasa con una fila según su elección. */
export function planRow(
  change: CostChange,
  draft: PriceDraft,
  overrides: Readonly<Record<number, string>>,
): RowPlan {
  if (!change.canUpdatePrice || draft.choice === 'KEEP') return { item: null, newPrice: null };
  const current = new Decimal(change.currentSalePrice);

  if (draft.choice === 'SUGGESTED') {
    const suggested = effectiveSuggested(change, overrides);
    if (suggested === null || new Decimal(suggested).eq(current)) {
      return { item: null, newPrice: null };
    }
    return {
      item: { productId: change.productId, mode: 'SUGGESTED', salePrice: suggested },
      newPrice: new Decimal(suggested),
    };
  }

  const check = checkMoney(draft.manualText, 'El precio');
  if (draft.manualText.trim() === '')
    return { item: null, newPrice: null, error: 'Escribí el precio.' };
  if (check.value === null)
    return { item: null, newPrice: null, error: check.error ?? 'El precio no es válido.' };
  const text = toApiNumber(check.value);
  const valid = MoneyInputSchema.safeParse(text);
  if (!valid.success) {
    return {
      item: null,
      newPrice: null,
      error: valid.error.issues[0]?.message ?? 'El precio no es válido.',
    };
  }
  if (check.value.eq(current)) return { item: null, newPrice: check.value };
  return {
    item: { productId: change.productId, mode: 'MANUAL', salePrice: text },
    newPrice: check.value,
  };
}

/** ¿Un precio queda a pérdida con el costo nuevo de la compra? (misma regla que el servidor). */
export function priceIsBelowCost(change: CostChange, price: Decimal): boolean {
  return isBelowCost(price, change.newNetCostPrice, change.newCostPrice, change.vatRatePercent);
}

/** Sugeridos nuevos que mandó el `409 SUGGESTED_PRICE_CHANGED`: producto → precio. */
export function changedSuggestions(error: unknown): Record<number, string> | null {
  if (!(error instanceof ApiError) || error.code !== 'SUGGESTED_PRICE_CHANGED') return null;
  const items = error.details?.items;
  if (!Array.isArray(items)) return {};
  const result: Record<number, string> = {};
  for (const item of items as { productId?: unknown; suggestedPrice?: unknown }[]) {
    if (typeof item.productId === 'number' && typeof item.suggestedPrice === 'string') {
      result[item.productId] = item.suggestedPrice;
    }
  }
  return result;
}
