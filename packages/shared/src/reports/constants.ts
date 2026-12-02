// Constantes de los reportes (docs/api/reportes.md, sección 4).

/** Reportes que se pueden ver y exportar. `restock` usa la ruta `GET /api/stock/restock` para la pantalla. */
export const REPORT_KINDS = [
  'sales',
  'top-products',
  'idle-products',
  'profit',
  'stock-valuation',
  'cash-differences',
  'supplier-debt',
  'restock',
  'miscellaneous-sales',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** H-81 a: hasta un año de días de trabajo por pedido (los dos extremos incluidos). */
export const MAX_REPORT_RANGE_DAYS = 366;

/** Filas de datos por archivo de Excel, sumando todas las hojas (ADR 008 punto 6). */
export const REPORT_EXPORT_MAX_ROWS = 20000;

/** H-79 c: orden de "Más vendidos". */
export const TOP_PRODUCTS_SORT_BY = ['amount', 'quantity'] as const;
export type TopProductsSortBy = (typeof TOP_PRODUCTS_SORT_BY)[number];

/** Agrupación de la ganancia por período. */
export const PROFIT_GROUP_BY = ['day', 'month'] as const;
export type ProfitGroupBy = (typeof PROFIT_GROUP_BY)[number];

/** Roles que pueden ver cada reporte (también su exportación). Ganancia y stock valorizado, solo el dueño. */
export const REPORT_OWNER_ONLY: readonly ReportKind[] = ['profit', 'stock-valuation'];
