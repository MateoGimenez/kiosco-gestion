// Textos de los reportes. Los importes llegan como string y se formatean con las funciones de
// @kiosco/shared (es-AR): nunca se pasan por `Number()`.
import { Decimal, formatDateOnly, formatDateTime } from '@kiosco/shared';
import type { Shift } from '@kiosco/shared';

export { formatMoney, formatMoneyWithCents, formatPercent, formatQuantity } from '@kiosco/shared';
export { formatDateOnly, formatDateTime };

/** ¿El importe es menor que cero? (para pintar de rojo, siempre junto con el signo). */
export function isNegative(value: string): boolean {
  const d = new Decimal(value);
  return d.isNegative() && !d.isZero();
}

/** "Del 02/11/2026 al 03/11/2026", o "El 02/11/2026" si es un solo día. */
export function rangeText(from: string, to: string): string {
  return from === to
    ? `El ${formatDateOnly(from)}`
    : `Del ${formatDateOnly(from)} al ${formatDateOnly(to)}`;
}

/** Solo la fecha ("03/11/2026") de un instante ISO, en hora de Buenos Aires. */
export function formatInstantDate(iso: string): string {
  return formatDateTime(iso).slice(0, 10);
}

export const pluralize = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export type { Shift };
