// Cuentas de los reportes (docs/api/reportes.md, sección 4). Todo en `Decimal`, nunca en `number`.
import { Decimal, toDecimal, type DecimalInput } from '../decimal';
import { roundToCents } from '../money/rounding';

/**
 * Ganancia de una línea de venta: `R-1(lineNetTotal − quantity × unitNetCost)`, con el costo
 * congelado al vender. Es la misma cuenta del detalle de la venta y de los reportes.
 */
export function lineProfit(
  lineNetTotal: DecimalInput,
  quantity: DecimalInput,
  unitNetCost: DecimalInput,
): Decimal {
  return roundToCents(
    toDecimal(lineNetTotal).minus(toDecimal(quantity).times(toDecimal(unitNetCost))),
  );
}

/**
 * Margen sobre el costo: `R-1(ganancia ÷ costo neto × 100)` como texto con 2 decimales
 * ("35.94", "-17.36"). `null` si el costo es 0.
 */
export function markupPercent(profit: DecimalInput, netCost: DecimalInput): string | null {
  const cost = toDecimal(netCost);
  if (cost.isZero()) return null;
  const value = roundToCents(toDecimal(profit).div(cost).times(100));
  // "-0.00" no existe: un margen que redondea a cero se muestra "0.00".
  return (value.isZero() ? new Decimal(0) : value).toFixed(2);
}

/** Valor de un producto en el stock: `R-1(stock × costo neto)`. */
export function stockValue(quantity: DecimalInput, netCostPrice: DecimalInput): Decimal {
  return roundToCents(toDecimal(quantity).times(toDecimal(netCostPrice)));
}
