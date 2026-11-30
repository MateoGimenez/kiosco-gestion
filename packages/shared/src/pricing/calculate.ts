// Cálculo del aumento masivo y control de venta a pérdida (docs/api/precios.md 4.1, 4.2 y 4.4).
// Una sola función para la vista previa, la confirmación (el servidor) y los tests. Todo con Decimal.
import { toDecimal, type Decimal, type DecimalInput } from '../decimal';
import type { BulkPriceSkipReason, BulkUpdateTarget } from '../enums';
import { realMargin, suggestedPrice } from '../money/calc';
import { roundPriceUp, roundToCents } from '../money/rounding';

/**
 * Venta a pérdida (4.4): costo neto > 0 Y (precio < costo final O margen real negativo).
 * Con costo 0 nunca. Un precio igual al costo final tiene margen real 0 (el IVA se descuenta): no avisa.
 */
export function isBelowCost(
  salePrice: DecimalInput,
  netCostPrice: DecimalInput,
  costPrice: DecimalInput,
  vatRatePercent: DecimalInput,
): boolean {
  if (toDecimal(netCostPrice).isZero()) return false;
  const margin = realMargin(salePrice, netCostPrice, vatRatePercent);
  return toDecimal(salePrice).lt(toDecimal(costPrice)) || (margin !== null && margin.isNegative());
}

/** Costos y precio de un producto en un momento. */
export interface PriceSnapshotValues {
  netCostPrice: Decimal;
  costPrice: Decimal;
  salePrice: Decimal;
}

export interface BulkPriceItemInput {
  target: BulkUpdateTarget;
  /** Porcentaje del aumento ("10" = 10 %). */
  percent: DecimalInput;
  netCostPrice: DecimalInput;
  costPrice: DecimalInput;
  salePrice: DecimalInput;
  /** IVA de VENTA del producto. */
  vatRatePercent: DecimalInput;
  /** Margen que se usa (producto → subcategoría → categoría, PA-22). */
  effectiveMarginPercent: DecimalInput;
  priceRoundingStep: DecimalInput;
}

export interface BulkPriceItemSkipped {
  skipReason: BulkPriceSkipReason;
}

export interface BulkPriceItemChanged {
  skipReason: null;
  before: PriceSnapshotValues;
  after: PriceSnapshotValues;
  /** COST: el sugerido con el costo nuevo; SALE_PRICE: null. */
  suggestedPrice: Decimal | null;
  /** COST: el sugerido es MENOR que el precio actual, así que el precio queda (H-72 a). */
  keepsPrice: boolean;
  /** El precio que queda es a pérdida con los costos nuevos. */
  isBelowCost: boolean;
  /** (nuevo − anterior) ÷ anterior × 100; null si el precio anterior es 0. */
  salePriceChangePercent: Decimal | null;
  /** Margen real (PA-21) antes y después; null si el costo neto es 0. */
  realMarginPercentBefore: Decimal | null;
  realMarginPercentAfter: Decimal | null;
}

export type BulkPriceItemResult = BulkPriceItemSkipped | BulkPriceItemChanged;

/**
 * Calcula el aumento de UN producto. Orden de 4.1 (sobre costo):
 *  1. costo neto 0 → NO_COST.
 *  2. neto y final nuevos = R-1(valor × factor), con el mismo % en los dos.
 *  3. sugerido = suggestedPrice(neto nuevo, margen, IVA, paso).
 *  4. precio nuevo = el MAYOR entre el sugerido y el actual (H-72 a: el precio nunca baja).
 *  5. todo igual → NO_CHANGE.
 * Sobre precio (4.2): precio nuevo = R-3(precio × factor); precio 0 → ZERO_PRICE; costos sin cambio.
 */
export function calculateBulkPriceItem(input: BulkPriceItemInput): BulkPriceItemResult {
  const net = toDecimal(input.netCostPrice);
  const cost = toDecimal(input.costPrice);
  const price = toDecimal(input.salePrice);
  const vat = toDecimal(input.vatRatePercent);
  const factor = toDecimal(input.percent).div(100).plus(1);
  const before: PriceSnapshotValues = { netCostPrice: net, costPrice: cost, salePrice: price };

  let after: PriceSnapshotValues;
  let suggested: Decimal | null = null;
  let keepsPrice = false;

  if (input.target === 'COST') {
    if (net.isZero()) return { skipReason: 'NO_COST' };
    const newNet = roundToCents(net.times(factor));
    const newCost = roundToCents(cost.times(factor));
    suggested = suggestedPrice(newNet, input.effectiveMarginPercent, vat, input.priceRoundingStep);
    keepsPrice = suggested.lt(price);
    after = {
      netCostPrice: newNet,
      costPrice: newCost,
      salePrice: keepsPrice ? price : suggested.gt(price) ? suggested : price,
    };
  } else {
    if (price.isZero()) return { skipReason: 'ZERO_PRICE' };
    after = {
      netCostPrice: net,
      costPrice: cost,
      salePrice: roundPriceUp(price.times(factor), input.priceRoundingStep),
    };
  }

  if (after.netCostPrice.eq(net) && after.costPrice.eq(cost) && after.salePrice.eq(price)) {
    return { skipReason: 'NO_CHANGE' };
  }

  return {
    skipReason: null,
    before,
    after,
    suggestedPrice: suggested,
    keepsPrice,
    isBelowCost: isBelowCost(after.salePrice, after.netCostPrice, after.costPrice, vat),
    salePriceChangePercent: price.isZero()
      ? null
      : roundToCents(after.salePrice.minus(price).div(price).times(100)),
    realMarginPercentBefore: realMargin(price, net, vat),
    realMarginPercentAfter: realMargin(after.salePrice, after.netCostPrice, vat),
  };
}
