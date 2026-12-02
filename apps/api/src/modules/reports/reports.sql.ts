// Consultas de los reportes (ADR 008, punto 1). Todas con `$queryRaw` y plantillas con parámetros: lo que
// manda la pantalla va siempre como PARÁMETRO; lo único que se arma como texto son fragmentos fijos del
// código (`Prisma.raw` de constantes y el mapa de órdenes). Importes sumados en `numeric` (exacto) y devueltos
// como texto (`::text`), cantidades y conteos como `int`, fechas como texto `YYYY-MM-DD`.
//
// Mediciones de `base-datos` (un año de datos): ganancia por categoría SIN `ROLLUP`, más vendidos con las
// ventas distintas solo de la página y sin movimiento con UNA agregación por producto (no `LATERAL`).
import { type ProfitGroupBy, type Shift, type TopProductsSortBy } from '@kiosco/shared';
import { Prisma } from '../../generated/client';
import { SQL_NAME_ORDER, type Tx } from '../../lib/db';
import { productConditions } from '../products/products.queries';

/** Cuántas filas se piden (y desde cuál). */
export interface Slice {
  offset: number;
  limit: number;
}

const NAME_ORDER = Prisma.raw(SQL_NAME_ORDER);
const SUPPLIER_NAME_ORDER = Prisma.raw('f_unaccent(lower(sup.name)) COLLATE "C"');
const USER_NAME_ORDER = Prisma.raw('f_unaccent(lower(u.full_name)) COLLATE "C"');

/** Ventas del rango por su día de trabajo guardado (nunca desde `created_at`). */
const saleInRange = (from: string, to: string) =>
  Prisma.sql`s.business_date BETWEEN ${from}::date AND ${to}::date`;
const COMPLETED = Prisma.sql`s.status = 'COMPLETED'`;

// --- 5.1 Ventas ---------------------------------------------------------------------------------

export interface AmountsRow {
  n: number;
  subtotal: string;
  discount: string;
  surcharge: string;
  total: string;
}

const AMOUNT_COLUMNS = Prisma.sql`count(*)::int AS n,
  coalesce(sum(s.subtotal), 0)::text AS subtotal,
  coalesce(sum(s.discount_amount), 0)::text AS discount,
  coalesce(sum(s.surcharge_amount), 0)::text AS surcharge,
  coalesce(sum(s.total), 0)::text AS total`;

function shiftCondition(shift: Shift | undefined): Prisma.Sql {
  return shift ? Prisma.sql`AND cs.shift = ${shift}::shift` : Prisma.empty;
}

/** Totales por estado (completadas y anuladas) en una sola pasada. */
export function salesByStatus(db: Tx, from: string, to: string, shift: Shift | undefined) {
  return db.$queryRaw<(AmountsRow & { status: string })[]>`
    SELECT s.status::text AS status, ${AMOUNT_COLUMNS}
    FROM sales s JOIN cash_sessions cs ON cs.id = s.cash_session_id
    WHERE ${saleInRange(from, to)} ${shiftCondition(shift)}
    GROUP BY s.status`;
}

export function salesByDay(db: Tx, from: string, to: string, shift: Shift | undefined) {
  return db.$queryRaw<(AmountsRow & { business_date: string })[]>`
    SELECT s.business_date::text AS business_date, ${AMOUNT_COLUMNS}
    FROM sales s JOIN cash_sessions cs ON cs.id = s.cash_session_id
    WHERE ${saleInRange(from, to)} AND ${COMPLETED} ${shiftCondition(shift)}
    GROUP BY s.business_date ORDER BY s.business_date`;
}

export function salesByShift(db: Tx, from: string, to: string, shift: Shift | undefined) {
  return db.$queryRaw<(AmountsRow & { shift: Shift })[]>`
    SELECT cs.shift::text AS shift, ${AMOUNT_COLUMNS}
    FROM sales s JOIN cash_sessions cs ON cs.id = s.cash_session_id
    WHERE ${saleInRange(from, to)} AND ${COMPLETED} ${shiftCondition(shift)}
    GROUP BY cs.shift`;
}

export interface CashSessionRow {
  id: number;
  shift: Shift;
  business_date: string;
  status: 'OPEN' | 'CLOSED';
  opened_at: Date;
  closed_at: Date | null;
  opened_by_id: number;
  opened_by_name: string;
  closed_by_id: number | null;
  closed_by_name: string | null;
}

export function salesByCashSession(db: Tx, from: string, to: string, shift: Shift | undefined) {
  return db.$queryRaw<(AmountsRow & CashSessionRow)[]>`
    SELECT cs.id, cs.shift::text AS shift, cs.business_date::text AS business_date, cs.status::text AS status,
           cs.opened_at, cs.closed_at, cs.opened_by_id, uo.full_name AS opened_by_name,
           cs.closed_by_id, uc.full_name AS closed_by_name, ${AMOUNT_COLUMNS}
    FROM sales s
    JOIN cash_sessions cs ON cs.id = s.cash_session_id
    JOIN users uo ON uo.id = cs.opened_by_id
    LEFT JOIN users uc ON uc.id = cs.closed_by_id
    WHERE ${saleInRange(from, to)} AND ${COMPLETED} ${shiftCondition(shift)}
    GROUP BY cs.id, uo.id, uc.id
    ORDER BY cs.opened_at, cs.id`;
}

export interface PaymentMethodRow {
  id: number;
  kind: string;
  name: string;
  payments: number;
  amount: string;
  surcharge: string;
}

/** Los medios de pago (todos, también los desactivados) con ceros si no se usaron. */
export function salesByPaymentMethod(db: Tx, from: string, to: string, shift: Shift | undefined) {
  return db.$queryRaw<PaymentMethodRow[]>`
    SELECT pm.id, pm.kind::text AS kind, pm.name, count(sp.id)::int AS payments,
           coalesce(sum(sp.amount), 0)::text AS amount,
           coalesce(sum(sp.surcharge_amount), 0)::text AS surcharge
    FROM payment_methods pm
    LEFT JOIN (
      SELECT sp.id, sp.payment_method_id, sp.amount, sp.surcharge_amount
      FROM sale_payments sp
      JOIN sales s ON s.id = sp.sale_id
      JOIN cash_sessions cs ON cs.id = s.cash_session_id
      WHERE ${saleInRange(from, to)} AND ${COMPLETED} ${shiftCondition(shift)}
    ) sp ON sp.payment_method_id = pm.id
    GROUP BY pm.id
    ORDER BY pm.sort_order, pm.id`;
}

// --- 5.2 Más vendidos ---------------------------------------------------------------------------

export interface TopProductsFilters {
  from: string;
  to: string;
  categoryId?: number | undefined;
  subcategoryId?: number | undefined;
}

function topFilters(f: TopProductsFilters): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (f.categoryId !== undefined) parts.push(Prisma.sql`AND sc.category_id = ${f.categoryId}`);
  if (f.subcategoryId !== undefined)
    parts.push(Prisma.sql`AND p.subcategory_id = ${f.subcategoryId}`);
  return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
}

/** Mapa FIJO del orden (H-79 c): nunca se pega lo que manda la pantalla. */
const TOP_ORDER: Record<TopProductsSortBy, Prisma.Sql> = {
  amount: Prisma.sql`sum(si.line_total) DESC, sum(si.quantity) DESC, ${NAME_ORDER}, p.id`,
  quantity: Prisma.sql`sum(si.quantity) DESC, sum(si.line_total) DESC, ${NAME_ORDER}, p.id`,
};

export interface TopProductRow {
  rank: number;
  id: number;
  name: string;
  barcode: string | null;
  sale_unit: 'UNIT' | 'KG';
  is_active: boolean;
  category_name: string;
  subcategory_name: string;
  quantity: string;
  amount: string;
  total_rows: number;
  total_amount: string;
}

/**
 * Una pasada: sumas por producto, puesto en TODA la lista (`row_number` antes de paginar), totales con
 * `count(*) OVER ()` y la página. Las ventas distintas se cuentan aparte, solo para los de la página.
 */
export function topProductsPage(
  db: Tx,
  f: TopProductsFilters,
  sortBy: TopProductsSortBy,
  slice: Slice,
) {
  return db.$queryRaw<TopProductRow[]>`
    SELECT t.rank::int AS rank, p.id, p.name, p.barcode, p.sale_unit::text AS sale_unit, p.is_active,
           c.name AS category_name, sc.name AS subcategory_name,
           t.quantity::text AS quantity, t.amount::text AS amount,
           t.total_rows::int AS total_rows, t.total_amount::text AS total_amount
    FROM (
      SELECT p.id, sum(si.quantity) AS quantity, sum(si.line_total) AS amount,
             row_number() OVER (ORDER BY ${TOP_ORDER[sortBy]}) AS rank,
             count(*) OVER () AS total_rows,
             sum(sum(si.line_total)) OVER () AS total_amount
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN products p ON p.id = si.product_id
      JOIN subcategories sc ON sc.id = p.subcategory_id
      WHERE ${saleInRange(f.from, f.to)} AND ${COMPLETED} AND NOT p.is_miscellaneous ${topFilters(f)}
      GROUP BY p.id
      ORDER BY rank
      LIMIT ${slice.limit} OFFSET ${slice.offset}
    ) t
    JOIN products p ON p.id = t.id
    JOIN subcategories sc ON sc.id = p.subcategory_id
    JOIN categories c ON c.id = sc.category_id
    ORDER BY t.rank`;
}

/** Totales cuando la página no trae filas (página fuera de rango o lista vacía). */
export async function topProductsTotals(db: Tx, f: TopProductsFilters) {
  const rows = await db.$queryRaw<{ product_count: number; amount: string }[]>`
    SELECT count(*)::int AS product_count, coalesce(sum(x.amount), 0)::text AS amount
    FROM (
      SELECT sum(si.line_total) AS amount
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN products p ON p.id = si.product_id
      JOIN subcategories sc ON sc.id = p.subcategory_id
      WHERE ${saleInRange(f.from, f.to)} AND ${COMPLETED} AND NOT p.is_miscellaneous ${topFilters(f)}
      GROUP BY p.id
    ) x`;
  return rows[0]!;
}

/** En cuántas ventas distintas aparece cada producto (solo los de la página). */
export async function distinctSalesCount(db: Tx, from: string, to: string, productIds: number[]) {
  if (productIds.length === 0) return new Map<number, number>();
  const rows = await db.$queryRaw<{ product_id: number; sales: number }[]>`
    SELECT si.product_id, count(DISTINCT si.sale_id)::int AS sales
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    WHERE si.product_id IN (${Prisma.join(productIds)}) AND ${saleInRange(from, to)} AND ${COMPLETED}
    GROUP BY si.product_id`;
  return new Map(rows.map((r) => [r.product_id, r.sales]));
}

/** "Varios" del rango, aparte (no depende de la categoría). */
export async function miscellaneousTotals(db: Tx, from: string, to: string) {
  const rows = await db.$queryRaw<{ line_count: number; amount: string; net_sales: string }[]>`
    SELECT count(*)::int AS line_count, coalesce(sum(si.line_total), 0)::text AS amount,
           coalesce(sum(si.line_net_total), 0)::text AS net_sales
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    WHERE ${saleInRange(from, to)} AND ${COMPLETED} AND p.is_miscellaneous`;
  return rows[0]!;
}

// --- 5.3 Sin movimiento -------------------------------------------------------------------------

export interface IdleFilters {
  from: string;
  to: string;
  categoryId?: number | undefined;
  subcategoryId?: number | undefined;
  supplierId?: number | undefined;
  includeInactive: boolean;
}

export interface IdleRow {
  id: number;
  name: string;
  barcode: string | null;
  sale_unit: 'UNIT' | 'KG';
  is_active: boolean;
  category_name: string;
  subcategory_name: string;
  supplier_id: number | null;
  supplier_name: string | null;
  stock_quantity: string;
  last_sold: string | null;
  created_at: Date;
  total_rows: number;
}

/**
 * Una sola agregación por producto (última venta y "vendió en el rango"), sin `LATERAL`: tarda lo mismo
 * con un rango de 1 día que con uno de un año.
 */
export function idleProductsPage(db: Tx, f: IdleFilters, slice: Slice) {
  const parts: Prisma.Sql[] = [];
  if (!f.includeInactive) parts.push(Prisma.sql`AND p.is_active`);
  if (f.categoryId !== undefined) parts.push(Prisma.sql`AND sc.category_id = ${f.categoryId}`);
  if (f.subcategoryId !== undefined)
    parts.push(Prisma.sql`AND p.subcategory_id = ${f.subcategoryId}`);
  if (f.supplierId !== undefined)
    parts.push(Prisma.sql`AND p.default_supplier_id = ${f.supplierId}`);
  const extra = parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
  return db.$queryRaw<IdleRow[]>`
    SELECT p.id, p.name, p.barcode, p.sale_unit::text AS sale_unit, p.is_active,
           c.name AS category_name, sc.name AS subcategory_name,
           sup.id AS supplier_id, sup.name AS supplier_name,
           p.stock_quantity::text AS stock_quantity, l.last_sold::text AS last_sold, p.created_at,
           count(*) OVER ()::int AS total_rows
    FROM products p
    JOIN subcategories sc ON sc.id = p.subcategory_id
    JOIN categories c ON c.id = sc.category_id
    LEFT JOIN suppliers sup ON sup.id = p.default_supplier_id
    LEFT JOIN (
      SELECT si.product_id, max(s.business_date) AS last_sold,
             bool_or(s.business_date BETWEEN ${f.from}::date AND ${f.to}::date) AS in_range
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE ${COMPLETED}
      GROUP BY si.product_id
    ) l ON l.product_id = p.id
    WHERE NOT p.is_miscellaneous AND coalesce(NOT l.in_range, true) ${extra}
    ORDER BY l.last_sold NULLS FIRST, ${NAME_ORDER}, p.id
    LIMIT ${slice.limit} OFFSET ${slice.offset}`;
}

// --- 5.4 Ganancia -------------------------------------------------------------------------------

export interface ProfitSubcategoryRow {
  category_id: number;
  category_name: string;
  subcategory_id: number;
  subcategory_name: string;
  lines: number;
  net_sales: string;
  net_cost: string;
  profit: string;
  no_cost_lines: number;
  no_cost_net_sales: string;
}

/**
 * Por subcategoría (sin `ROLLUP`: la categoría y el total se suman en la API con `Decimal`). La ganancia de
 * cada línea se redondea a centavos ANTES de sumar (`round(numeric, 2)` redondea la mitad lejos del cero: es R-1).
 */
export function profitBySubcategory(
  db: Tx,
  from: string,
  to: string,
  categoryId: number | undefined,
) {
  const category = categoryId !== undefined ? Prisma.sql`AND c.id = ${categoryId}` : Prisma.empty;
  return db.$queryRaw<ProfitSubcategoryRow[]>`
    SELECT c.id AS category_id, c.name AS category_name, sc.id AS subcategory_id, sc.name AS subcategory_name,
           count(*)::int AS lines,
           sum(si.line_net_total)::text AS net_sales,
           sum(round(si.quantity * si.unit_net_cost, 2))::text AS net_cost,
           sum(round(si.line_net_total - si.quantity * si.unit_net_cost, 2))::text AS profit,
           (count(*) FILTER (WHERE si.unit_net_cost = 0))::int AS no_cost_lines,
           coalesce(sum(si.line_net_total) FILTER (WHERE si.unit_net_cost = 0), 0)::text AS no_cost_net_sales
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    JOIN subcategories sc ON sc.id = p.subcategory_id
    JOIN categories c ON c.id = sc.category_id
    WHERE ${saleInRange(from, to)} AND ${COMPLETED} AND NOT p.is_miscellaneous ${category}
    GROUP BY c.id, sc.id`;
}

/** Fragmentos FIJOS del período (nunca texto de la pantalla). */
const PERIOD_EXPRESSION: Record<ProfitGroupBy, Prisma.Sql> = {
  day: Prisma.sql`s.business_date::text`,
  month: Prisma.sql`to_char(s.business_date, 'YYYY-MM')`,
};

export interface ProfitPeriodRow {
  period: string;
  lines: number;
  net_sales: string;
  net_cost: string;
  profit: string;
}

export function profitByPeriod(
  db: Tx,
  from: string,
  to: string,
  groupBy: ProfitGroupBy,
  categoryId: number | undefined,
) {
  const category =
    categoryId !== undefined ? Prisma.sql`AND sc.category_id = ${categoryId}` : Prisma.empty;
  const period = PERIOD_EXPRESSION[groupBy];
  return db.$queryRaw<ProfitPeriodRow[]>`
    SELECT ${period} AS period, count(*)::int AS lines,
           sum(si.line_net_total)::text AS net_sales,
           sum(round(si.quantity * si.unit_net_cost, 2))::text AS net_cost,
           sum(round(si.line_net_total - si.quantity * si.unit_net_cost, 2))::text AS profit
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    JOIN subcategories sc ON sc.id = p.subcategory_id
    WHERE ${saleInRange(from, to)} AND ${COMPLETED} AND NOT p.is_miscellaneous ${category}
    GROUP BY 1 ORDER BY 1`;
}

/** Recargo cobrado en el rango (aparte: no suma a la ganancia, PA-31). */
export async function surchargeTotal(db: Tx, from: string, to: string): Promise<string> {
  const rows = await db.$queryRaw<{ surcharge: string }[]>`
    SELECT coalesce(sum(s.surcharge_amount), 0)::text AS surcharge
    FROM sales s WHERE ${saleInRange(from, to)} AND ${COMPLETED}`;
  return rows[0]!.surcharge;
}

// --- 5.5 Stock valorizado -----------------------------------------------------------------------

export interface StockValuationFilters {
  search?: string | undefined;
  categoryId?: number | undefined;
}

const VALUE_EXPRESSION = Prisma.sql`round(p.stock_quantity * p.net_cost_price, 2)`;

/** Con stock mayor que 0 y sin "Varios" (activos y desactivados). Tablas: `products p`, `subcategories s`. */
function stockCondition(f: StockValuationFilters, negative: boolean): Prisma.Sql {
  return productConditions({
    search: f.search,
    categoryId: f.categoryId,
    extra: [
      negative
        ? Prisma.sql`(NOT p.is_miscellaneous AND p.stock_quantity < 0)`
        : Prisma.sql`(NOT p.is_miscellaneous AND p.stock_quantity > 0)`,
    ],
  });
}

export interface StockValuationRow {
  id: number;
  name: string;
  barcode: string | null;
  sale_unit: 'UNIT' | 'KG';
  is_active: boolean;
  category_name: string;
  subcategory_name: string;
  stock_quantity: string;
  net_cost_price: string;
  value: string;
}

export function stockValuationPage(db: Tx, f: StockValuationFilters, slice: Slice) {
  return db.$queryRaw<StockValuationRow[]>`
    SELECT p.id, p.name, p.barcode, p.sale_unit::text AS sale_unit, p.is_active,
           c.name AS category_name, s.name AS subcategory_name,
           p.stock_quantity::text AS stock_quantity, p.net_cost_price::text AS net_cost_price,
           ${VALUE_EXPRESSION}::text AS value
    FROM products p
    JOIN subcategories s ON s.id = p.subcategory_id
    JOIN categories c ON c.id = s.category_id
    WHERE ${stockCondition(f, false)}
    ORDER BY ${VALUE_EXPRESSION} DESC, ${NAME_ORDER}, p.id
    LIMIT ${slice.limit} OFFSET ${slice.offset}`;
}

export async function stockValuationTotals(db: Tx, f: StockValuationFilters) {
  const rows = await db.$queryRaw<
    {
      product_count: number;
      value: string;
      active_value: string;
      inactive_value: string;
      without_cost: number;
    }[]
  >`
    SELECT count(*)::int AS product_count,
           coalesce(sum(${VALUE_EXPRESSION}), 0)::text AS value,
           coalesce(sum(${VALUE_EXPRESSION}) FILTER (WHERE p.is_active), 0)::text AS active_value,
           coalesce(sum(${VALUE_EXPRESSION}) FILTER (WHERE NOT p.is_active), 0)::text AS inactive_value,
           (count(*) FILTER (WHERE p.net_cost_price = 0))::int AS without_cost
    FROM products p
    JOIN subcategories s ON s.id = p.subcategory_id
    WHERE ${stockCondition(f, false)}`;
  return rows[0]!;
}

export function stockValuationByCategory(db: Tx, f: StockValuationFilters) {
  return db.$queryRaw<{ id: number; name: string; product_count: number; value: string }[]>`
    SELECT c.id, c.name, count(*)::int AS product_count, sum(${VALUE_EXPRESSION})::text AS value
    FROM products p
    JOIN subcategories s ON s.id = p.subcategory_id
    JOIN categories c ON c.id = s.category_id
    WHERE ${stockCondition(f, false)}
    GROUP BY c.id
    ORDER BY sum(${VALUE_EXPRESSION}) DESC, f_unaccent(lower(c.name)) COLLATE "C", c.id`;
}

export async function negativeStockCount(db: Tx, f: StockValuationFilters): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n
    FROM products p JOIN subcategories s ON s.id = p.subcategory_id
    WHERE ${stockCondition(f, true)}`;
  return rows[0]!.n;
}

export interface NegativeStockRow {
  id: number;
  name: string;
  sale_unit: 'UNIT' | 'KG';
  category_name: string;
  stock_quantity: string;
  net_cost_price: string;
}

/** Solo para el Excel: la hoja "Stock negativo (no resta)". */
export function negativeStockList(db: Tx, f: StockValuationFilters, limit: number) {
  return db.$queryRaw<NegativeStockRow[]>`
    SELECT p.id, p.name, p.sale_unit::text AS sale_unit, c.name AS category_name,
           p.stock_quantity::text AS stock_quantity, p.net_cost_price::text AS net_cost_price
    FROM products p
    JOIN subcategories s ON s.id = p.subcategory_id
    JOIN categories c ON c.id = s.category_id
    WHERE ${stockCondition(f, true)}
    ORDER BY p.stock_quantity, ${NAME_ORDER}, p.id
    LIMIT ${limit}`;
}

// --- 5.6 Diferencias de caja --------------------------------------------------------------------

export interface CashDifferencesFilters {
  from: string;
  to: string;
  shift?: Shift | undefined;
  userId?: number | undefined;
  onlyWithDifference: boolean;
}

/** Cajas CERRADAS con su día de trabajo en el rango; `userId` es quien ABRIÓ (H-80 a). */
function cashConditions(f: CashDifferencesFilters): Prisma.Sql {
  const parts: Prisma.Sql[] = [
    Prisma.sql`cs.status = 'CLOSED'`,
    Prisma.sql`cs.business_date BETWEEN ${f.from}::date AND ${f.to}::date`,
  ];
  if (f.shift) parts.push(Prisma.sql`cs.shift = ${f.shift}::shift`);
  if (f.userId !== undefined) parts.push(Prisma.sql`cs.opened_by_id = ${f.userId}`);
  if (f.onlyWithDifference) parts.push(Prisma.sql`cs.difference <> 0`);
  return Prisma.join(parts, ' AND ');
}

export interface CashDifferenceRow extends CashSessionRow {
  opening_cash: string;
  expected_cash: string;
  counted_cash: string;
  difference: string;
  opening_difference: string | null;
  note_count: number;
  total_rows: number;
}

export function cashDifferencesPage(db: Tx, f: CashDifferencesFilters, slice: Slice) {
  return db.$queryRaw<CashDifferenceRow[]>`
    SELECT cs.id, cs.shift::text AS shift, cs.business_date::text AS business_date, cs.status::text AS status,
           cs.opened_at, cs.closed_at, cs.opened_by_id, uo.full_name AS opened_by_name,
           cs.closed_by_id, uc.full_name AS closed_by_name,
           cs.opening_cash::text AS opening_cash, cs.expected_cash::text AS expected_cash,
           cs.counted_cash::text AS counted_cash, cs.difference::text AS difference,
           cs.opening_difference::text AS opening_difference,
           (SELECT count(*)::int FROM cash_session_notes n WHERE n.cash_session_id = cs.id) AS note_count,
           count(*) OVER ()::int AS total_rows
    FROM cash_sessions cs
    JOIN users uo ON uo.id = cs.opened_by_id
    LEFT JOIN users uc ON uc.id = cs.closed_by_id
    WHERE ${cashConditions(f)}
    ORDER BY cs.opened_at, cs.id
    LIMIT ${slice.limit} OFFSET ${slice.offset}`;
}

export interface DifferenceSummaryRow {
  g_shift: number;
  g_user: number;
  shift: Shift | null;
  opened_by_id: number | null;
  n: number;
  with_diff: number;
  shortage: string;
  surplus: string;
}

/** Total, por turno y por quien abrió, en una sola consulta (`GROUPING SETS`). */
export function cashDifferenceSummaries(db: Tx, f: CashDifferencesFilters) {
  return db.$queryRaw<DifferenceSummaryRow[]>`
    SELECT GROUPING(cs.shift)::int AS g_shift, GROUPING(cs.opened_by_id)::int AS g_user,
           cs.shift::text AS shift, cs.opened_by_id, count(*)::int AS n,
           (count(*) FILTER (WHERE cs.difference <> 0))::int AS with_diff,
           coalesce(sum(cs.difference) FILTER (WHERE cs.difference < 0), 0)::text AS shortage,
           coalesce(sum(cs.difference) FILTER (WHERE cs.difference > 0), 0)::text AS surplus
    FROM cash_sessions cs
    WHERE ${cashConditions(f)}
    GROUP BY GROUPING SETS ((cs.shift), (cs.opened_by_id), ())`;
}

export function userNames(db: Tx, ids: number[]) {
  if (ids.length === 0) return Promise.resolve([] as { id: number; full_name: string }[]);
  return db.$queryRaw<{ id: number; full_name: string }[]>`
    SELECT u.id, u.full_name FROM users u WHERE u.id IN (${Prisma.join(ids)}) ORDER BY ${USER_NAME_ORDER}, u.id`;
}

// --- 5.7 Deuda con proveedores ------------------------------------------------------------------

export interface SupplierDebtRow {
  id: number;
  name: string;
  is_active: boolean;
  phone: string | null;
  balance: string;
  last_purchase: string | null;
  last_payment: string | null;
}

/**
 * Saldo a una fecha (`entry_date <= asOf`, todos los tipos de movimiento) y últimas fechas hasta esa fecha:
 * última compra NO anulada a esa fecha (sin `PURCHASE_VOID` con fecha <= asOf) y último pago.
 */
export function supplierDebt(
  db: Tx,
  asOf: string,
  includeZero: boolean,
  search: string | undefined,
  like: string | undefined,
) {
  const nameFilter = search
    ? Prisma.sql`AND f_unaccent(lower(sup.name)) ILIKE '%' || f_unaccent(lower(${like ?? ''})) || '%'`
    : Prisma.empty;
  const zeroFilter = includeZero ? Prisma.empty : Prisma.sql`AND coalesce(b.balance, 0) <> 0`;
  return db.$queryRaw<SupplierDebtRow[]>`
    SELECT sup.id, sup.name, sup.is_active, sup.phone, coalesce(b.balance, 0)::text AS balance,
           b.last_purchase::text AS last_purchase, b.last_payment::text AS last_payment
    FROM suppliers sup
    LEFT JOIN (
      SELECT e.supplier_id, sum(e.amount) AS balance,
             max(e.entry_date) FILTER (
               WHERE e.type = 'PURCHASE' AND NOT EXISTS (
                 SELECT 1 FROM supplier_account_entries v
                 WHERE v.purchase_id = e.purchase_id AND v.type = 'PURCHASE_VOID' AND v.entry_date <= ${asOf}::date
               )
             ) AS last_purchase,
             max(e.entry_date) FILTER (WHERE e.type = 'PAYMENT') AS last_payment
      FROM supplier_account_entries e
      WHERE e.entry_date <= ${asOf}::date
      GROUP BY e.supplier_id
    ) b ON b.supplier_id = sup.id
    WHERE TRUE ${zeroFilter} ${nameFilter}
    ORDER BY coalesce(b.balance, 0) DESC, ${SUPPLIER_NAME_ORDER}, sup.id`;
}

// --- 5.9 Ventas de "Varios" ---------------------------------------------------------------------

export interface MiscFilters {
  from: string;
  to: string;
  userId?: number | undefined;
}

function miscUser(f: MiscFilters): Prisma.Sql {
  return f.userId !== undefined ? Prisma.sql`AND s.user_id = ${f.userId}` : Prisma.empty;
}

export interface MiscSaleRow {
  sale_id: number;
  sale_item_id: number;
  business_date: string;
  created_at: Date;
  cash_session_id: number;
  shift: Shift;
  user_id: number;
  user_name: string;
  custom_description: string | null;
  quantity: string;
  unit_price: string;
  line_subtotal: string;
  discount_amount: string;
  line_total: string;
  total_rows: number;
}

export function miscSalesPage(db: Tx, f: MiscFilters, slice: Slice) {
  return db.$queryRaw<MiscSaleRow[]>`
    SELECT s.id AS sale_id, si.id AS sale_item_id, s.business_date::text AS business_date, s.created_at,
           cs.id AS cash_session_id, cs.shift::text AS shift, s.user_id, u.full_name AS user_name,
           si.custom_description, si.quantity::text AS quantity, si.unit_price::text AS unit_price,
           si.line_subtotal::text AS line_subtotal, si.discount_amount::text AS discount_amount,
           si.line_total::text AS line_total, count(*) OVER ()::int AS total_rows
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    JOIN cash_sessions cs ON cs.id = s.cash_session_id
    JOIN users u ON u.id = s.user_id
    WHERE ${saleInRange(f.from, f.to)} AND ${COMPLETED} AND p.is_miscellaneous ${miscUser(f)}
    ORDER BY s.created_at, si.id
    LIMIT ${slice.limit} OFFSET ${slice.offset}`;
}

export interface MiscByUserRow {
  status: 'COMPLETED' | 'VOIDED';
  user_id: number;
  user_name: string;
  line_count: number;
  amount: string;
}

/** Por estado y por quien vendió (de acá salen `totals`, `voided` y `byUser`). */
export function miscByStatusAndUser(db: Tx, f: MiscFilters) {
  return db.$queryRaw<MiscByUserRow[]>`
    SELECT s.status::text AS status, s.user_id, u.full_name AS user_name,
           count(*)::int AS line_count, coalesce(sum(si.line_total), 0)::text AS amount
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    JOIN users u ON u.id = s.user_id
    WHERE ${saleInRange(f.from, f.to)} AND p.is_miscellaneous ${miscUser(f)}
    GROUP BY s.status, s.user_id, u.id`;
}
