// Lista de productos a pérdida del `422 PRICE_BELOW_COST` (forma en lista, precios.md 4.4).
import { ApiError } from '../api';
import type { BelowCostItem } from './types';

/** Lista de productos del `422 PRICE_BELOW_COST` (forma en lista, precios.md 4.4), o `null`. */
export function belowCostList(error: unknown): BelowCostItem[] | null {
  if (!(error instanceof ApiError) || error.code !== 'PRICE_BELOW_COST') return null;
  const items = error.details?.items;
  if (!Array.isArray(items)) return null;
  const valid = items.filter(
    (i): i is BelowCostItem =>
      typeof i === 'object' &&
      i !== null &&
      typeof (i as BelowCostItem).productId === 'number' &&
      typeof (i as BelowCostItem).name === 'string' &&
      typeof (i as BelowCostItem).salePrice === 'string' &&
      typeof (i as BelowCostItem).costPrice === 'string',
  );
  return valid.length > 0 ? valid : null;
}
