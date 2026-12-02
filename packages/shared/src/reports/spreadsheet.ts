// Textos y nombres de archivo del Excel (docs/api/reportes.md 6.6 y ADR 008, punto 5).
import type { ReportKind } from './constants';

/**
 * Caracteres de control que el XML no admite: U+0000 a U+001F (menos tabulación, salto de línea y
 * retorno de carro) y U+FFFE / U+FFFF.
 */
// eslint-disable-next-line no-control-regex
const XML_INVALID_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Primeros caracteres que un programa de planillas puede tomar como el comienzo de una fórmula. */
const FORMULA_STARTERS = new Set(['=', '+', '-', '@', '\t', '\r', '＝', '＋', '－', '＠']);

/**
 * Neutraliza un texto para una celda de Excel (inyección de fórmulas, ADR 008 punto 5): saca los
 * caracteres de control que rompen el XML y, si empieza con `=`, `+`, `-`, `@`, tabulación o retorno
 * de carro (o sus versiones de ancho completo), le antepone un apóstrofo.
 */
export function sanitizeSpreadsheetText(text: string): string {
  const clean = text.replace(XML_INVALID_CHARS, '');
  const first = clean.charAt(0);
  return first !== '' && FORMULA_STARTERS.has(first) ? `'${clean}` : clean;
}

const FILE_BASE_NAMES: Record<ReportKind, string> = {
  sales: 'ventas',
  'top-products': 'mas-vendidos',
  'idle-products': 'sin-movimiento',
  profit: 'ganancia',
  'stock-valuation': 'stock-valorizado',
  'cash-differences': 'diferencias-de-caja',
  'supplier-debt': 'deuda-proveedores',
  restock: 'para-reponer',
  'miscellaneous-sales': 'ventas-varios',
};

/**
 * Nombre del archivo: `ventas-2026-11-02-al-2026-11-03.xlsx` (con `from = to`: `ventas-2026-11-02.xlsx`).
 * Los reportes "foto" usan una sola fecha (`asOf`: hoy, o la fecha elegida en la deuda con proveedores).
 */
export function reportFileName(
  kind: ReportKind,
  when: { from: string; to: string } | { asOf: string },
): string {
  const base = FILE_BASE_NAMES[kind];
  if ('asOf' in when) return `${base}-${when.asOf}.xlsx`;
  return when.from === when.to
    ? `${base}-${when.from}.xlsx`
    : `${base}-${when.from}-al-${when.to}.xlsx`;
}
