// Venta a pérdida en lista (docs/api/precios.md 4.4): `422 PRICE_BELOW_COST` con `details.items`.
import { ERROR_CODES, realMargin, type BelowCostItem } from '@kiosco/shared';
import { AppError } from '../../errors';
import { money } from '../../lib/db';

export interface BelowCostCandidate {
  productId: number;
  name: string;
  /** Precio que quedaría. */
  salePrice: string;
  netCostPrice: string;
  costPrice: string;
  vatRatePercent: string;
}

export function toBelowCostItem(c: BelowCostCandidate): BelowCostItem {
  const margin = realMargin(c.salePrice, c.netCostPrice, c.vatRatePercent);
  return {
    productId: c.productId,
    name: c.name,
    salePrice: money(c.salePrice),
    costPrice: money(c.costPrice),
    realMarginPercent: margin ? margin.toFixed(2) : null,
  };
}

export function belowCostError(candidates: BelowCostCandidate[]): AppError {
  return new AppError(
    422,
    ERROR_CODES.PRICE_BELOW_COST,
    'Algún precio queda por debajo del costo. Confirmá si querés guardarlo igual.',
    { items: candidates.map(toBelowCostItem) },
  );
}
