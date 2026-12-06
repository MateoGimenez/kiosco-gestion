// Servicio de reportes (docs/api/reportes.md, sección 5). Una función por reporte que devuelve el modelo de
// la respuesta; las usan la pantalla (JSON) y la exportación a Excel: por eso los totales coinciden siempre.
// Los importes salen de la base como texto y se suman con `Decimal` (nunca con `number`).
import {
  ERROR_CODES,
  SHIFTS,
  CashDifferencesResponseSchema,
  IdleProductsResponseSchema,
  MiscSalesResponseSchema,
  ProfitReportResponseSchema,
  SalesReportResponseSchema,
  StockValuationResponseSchema,
  SupplierDebtResponseSchema,
  TopProductsResponseSchema,
  markupPercent,
  type CashDifferencesExportQuery,
  type CashDifferencesResponse,
  type CashSessionRef,
  type Decimal,
  type DifferenceSummary,
  type IdleProductsExportQuery,
  type IdleProductsResponse,
  type MiscSalesExportQuery,
  type MiscSalesResponse,
  type ProfitAmounts,
  type ProfitReportQuery,
  type ProfitReportResponse,
  type SalesAmounts,
  type SalesReportQuery,
  type SalesReportResponse,
  type Shift,
  type StockValuationExportQuery,
  type StockValuationResponse,
  type SupplierDebtQuery,
  type SupplierDebtResponse,
  type TopProductsExportQuery,
  type TopProductsResponse,
} from '@kiosco/shared';
import { AppError, parseResponse } from '../../errors';
import { compareByName, dec, escapeLike, money, qty } from '../../lib/db';
import { fieldsError } from '../../lib/owner-fields';
import { todayInBuenosAires } from '../../lib/dates';
import type { ReportContext } from './reports.tx';
import * as sql from './reports.sql';

/** Qué parte de la lista se pide. En la exportación, todo (hasta el tope + 1, para detectar que se pasó). */
export interface Paging {
  page: number;
  pageSize: number;
  offset: number;
  limit: number;
}

export function pagingOf(q: { page: number; pageSize: number }): Paging {
  return {
    page: q.page,
    pageSize: q.pageSize,
    offset: (q.page - 1) * q.pageSize,
    limit: q.pageSize,
  };
}

/** Todas las filas hasta `maxRows` (+ 1 para saber si se pasó). */
export function exportPaging(maxRows: number): Paging {
  return { page: 1, pageSize: maxRows + 1, offset: 0, limit: maxRows + 1 };
}

const ZERO = '0';
const sum = (values: string[]): Decimal => values.reduce((acc, v) => acc.plus(dec(v)), dec(ZERO));

const userRef = (id: number, fullName: string) => ({ id, fullName });

/** Total de una lista paginada: de la primera fila; si la página está vacía, se pide la primera fila para saberlo. */
async function totalOf<R extends { total_rows: number }>(
  rows: R[],
  slice: sql.Slice,
  refetch: (slice: sql.Slice) => Promise<R[]>,
): Promise<number> {
  if (rows[0]) return rows[0].total_rows;
  if (slice.offset === 0) return 0;
  return (await refetch({ offset: 0, limit: 1 }))[0]?.total_rows ?? 0;
}

// --- 5.1 Ventas ---------------------------------------------------------------------------------

function toSalesAmounts(row: sql.AmountsRow | undefined): SalesAmounts {
  const r = row ?? { n: 0, subtotal: ZERO, discount: ZERO, surcharge: ZERO, total: ZERO };
  return {
    salesCount: r.n,
    subtotal: money(r.subtotal),
    discountAmount: money(r.discount),
    amountDue: dec(r.subtotal).minus(dec(r.discount)).toFixed(2),
    surchargeAmount: money(r.surcharge),
    total: money(r.total),
  };
}

function toCashSessionRef(r: sql.CashSessionRow): CashSessionRef {
  return {
    id: r.id,
    shift: r.shift,
    businessDate: r.business_date,
    status: r.status,
    openedAt: r.opened_at.toISOString(),
    openedBy: userRef(r.opened_by_id, r.opened_by_name),
    closedAt: r.closed_at ? r.closed_at.toISOString() : null,
    closedBy:
      r.closed_by_id !== null && r.closed_by_name !== null
        ? userRef(r.closed_by_id, r.closed_by_name)
        : null,
  };
}

export async function salesReport(
  rc: ReportContext,
  q: SalesReportQuery,
): Promise<SalesReportResponse> {
  const { db } = rc;
  const byStatus = await sql.salesByStatus(db, q.from, q.to, q.shift);
  const byDay = await sql.salesByDay(db, q.from, q.to, q.shift);
  const byShift = await sql.salesByShift(db, q.from, q.to, q.shift);
  const byCash = await sql.salesByCashSession(db, q.from, q.to, q.shift);
  const byMethod = await sql.salesByPaymentMethod(db, q.from, q.to, q.shift);
  const voided = byStatus.find((r) => r.status === 'VOIDED');

  return parseResponse(SalesReportResponseSchema, {
    meta: rc.meta,
    totals: toSalesAmounts(byStatus.find((r) => r.status === 'COMPLETED')),
    voided: { salesCount: voided?.n ?? 0, total: money(voided?.total ?? ZERO) },
    byDay: byDay.map((r) => ({ businessDate: r.business_date, ...toSalesAmounts(r) })),
    byShift: SHIFTS.map((shift) => ({
      shift,
      ...toSalesAmounts(byShift.find((r) => r.shift === shift)),
    })),
    byCashSession: byCash.map((r) => ({ cashSession: toCashSessionRef(r), ...toSalesAmounts(r) })),
    byPaymentMethod: byMethod.map((r) => ({
      paymentMethod: { id: r.id, kind: r.kind, name: r.name },
      paymentCount: r.payments,
      amount: money(r.amount),
      surchargeAmount: money(r.surcharge),
      chargedAmount: dec(r.amount).plus(dec(r.surcharge)).toFixed(2),
    })),
  });
}

// --- 5.2 Más vendidos ---------------------------------------------------------------------------

export async function topProductsReport(
  rc: ReportContext,
  q: TopProductsExportQuery,
  paging: Paging,
): Promise<TopProductsResponse> {
  const { db } = rc;
  const filters = {
    from: q.from,
    to: q.to,
    categoryId: q.categoryId,
    subcategoryId: q.subcategoryId,
  };
  const rows = await sql.topProductsPage(db, filters, q.sortBy, paging);
  const totals = rows[0]
    ? { product_count: rows[0].total_rows, amount: rows[0].total_amount }
    : await sql.topProductsTotals(db, filters);
  const salesCount = await sql.distinctSalesCount(
    db,
    q.from,
    q.to,
    rows.map((r) => r.id),
  );
  const misc = await sql.miscellaneousTotals(db, q.from, q.to);

  return parseResponse(TopProductsResponseSchema, {
    meta: rc.meta,
    items: rows.map((r) => ({
      rank: r.rank,
      product: {
        id: r.id,
        name: r.name,
        barcode: r.barcode,
        saleUnit: r.sale_unit,
        isActive: r.is_active,
      },
      categoryName: r.category_name,
      subcategoryName: r.subcategory_name,
      quantity: qty(r.quantity),
      amount: money(r.amount),
      salesCount: salesCount.get(r.id) ?? 0,
    })),
    page: paging.page,
    pageSize: paging.pageSize,
    total: totals.product_count,
    totals: { productCount: totals.product_count, amount: money(totals.amount) },
    miscellaneous: { lineCount: misc.line_count, amount: money(misc.amount) },
  });
}

// --- 5.3 Sin movimiento -------------------------------------------------------------------------

export async function idleProductsReport(
  rc: ReportContext,
  q: IdleProductsExportQuery,
  paging: Paging,
): Promise<IdleProductsResponse> {
  const filters: sql.IdleFilters = {
    from: q.from,
    to: q.to,
    categoryId: q.categoryId,
    subcategoryId: q.subcategoryId,
    supplierId: q.supplierId,
    includeInactive: q.includeInactive,
  };
  const rows = await sql.idleProductsPage(rc.db, filters, paging);
  const total = await totalOf(rows, paging, (s) => sql.idleProductsPage(rc.db, filters, s));
  return parseResponse(IdleProductsResponseSchema, {
    meta: rc.meta,
    items: rows.map((r) => ({
      product: {
        id: r.id,
        name: r.name,
        barcode: r.barcode,
        saleUnit: r.sale_unit,
        isActive: r.is_active,
      },
      categoryName: r.category_name,
      subcategoryName: r.subcategory_name,
      defaultSupplier:
        r.supplier_id !== null && r.supplier_name !== null
          ? { id: r.supplier_id, name: r.supplier_name }
          : null,
      stockQuantity: qty(r.stock_quantity),
      lastSoldDate: r.last_sold,
      createdAt: r.created_at.toISOString(),
    })),
    page: paging.page,
    pageSize: paging.pageSize,
    total,
  });
}

// --- 5.4 Ganancia -------------------------------------------------------------------------------

interface ProfitSums {
  lineCount: number;
  netSales: Decimal;
  netCost: Decimal;
  profit: Decimal;
}

const emptySums = (): ProfitSums => ({
  lineCount: 0,
  netSales: dec(ZERO),
  netCost: dec(ZERO),
  profit: dec(ZERO),
});

function addSums(
  acc: ProfitSums,
  r: { lines: number; net_sales: string; net_cost: string; profit: string },
) {
  acc.lineCount += r.lines;
  acc.netSales = acc.netSales.plus(dec(r.net_sales));
  acc.netCost = acc.netCost.plus(dec(r.net_cost));
  acc.profit = acc.profit.plus(dec(r.profit));
}

function toProfitAmounts(s: ProfitSums): ProfitAmounts {
  return {
    lineCount: s.lineCount,
    netSales: s.netSales.toFixed(2),
    netCost: s.netCost.toFixed(2),
    profit: s.profit.toFixed(2),
    markupPercent: markupPercent(s.profit, s.netCost),
  };
}

/** Ganancia descendente; con empate, nombre e id (mismo orden sin acentos que el resto de las listas). */
function byProfitDesc<T extends { sums: ProfitSums; name: string; id: number }>(
  a: T,
  b: T,
): number {
  const diff = b.sums.profit.comparedTo(a.sums.profit);
  return diff !== 0 ? diff : compareByName(a, b);
}

export async function profitReport(
  rc: ReportContext,
  q: ProfitReportQuery,
): Promise<ProfitReportResponse> {
  const { db } = rc;
  const subRows = await sql.profitBySubcategory(db, q.from, q.to, q.categoryId);
  const periodRows = await sql.profitByPeriod(db, q.from, q.to, q.groupBy, q.categoryId);
  const misc = await sql.miscellaneousTotals(db, q.from, q.to);
  const surcharge = await sql.surchargeTotal(db, q.from, q.to);

  // La categoría y el total se suman acá, con Decimal, desde las subcategorías (sin ROLLUP en SQL).
  const total = emptySums();
  let noCostLines = 0;
  let noCostNet = dec(ZERO);
  const categories = new Map<
    number,
    {
      id: number;
      name: string;
      sums: ProfitSums;
      subs: { id: number; name: string; sums: ProfitSums }[];
    }
  >();
  for (const r of subRows) {
    const sums = emptySums();
    addSums(sums, r);
    addSums(total, r);
    noCostLines += r.no_cost_lines;
    noCostNet = noCostNet.plus(dec(r.no_cost_net_sales));
    let cat = categories.get(r.category_id);
    if (!cat) {
      cat = { id: r.category_id, name: r.category_name, sums: emptySums(), subs: [] };
      categories.set(r.category_id, cat);
    }
    addSums(cat.sums, r);
    cat.subs.push({ id: r.subcategory_id, name: r.subcategory_name, sums });
  }

  return parseResponse(ProfitReportResponseSchema, {
    meta: rc.meta,
    totals: toProfitAmounts(total),
    byCategory: [...categories.values()].sort(byProfitDesc).map((c) => ({
      category: { id: c.id, name: c.name },
      ...toProfitAmounts(c.sums),
      subcategories: c.subs.sort(byProfitDesc).map((s) => ({
        subcategory: { id: s.id, name: s.name },
        ...toProfitAmounts(s.sums),
      })),
    })),
    byPeriod: periodRows.map((r) => {
      const sums = emptySums();
      addSums(sums, r);
      return { period: r.period, ...toProfitAmounts(sums) };
    }),
    miscellaneous: {
      lineCount: misc.line_count,
      amount: money(misc.amount),
      netSales: money(misc.net_sales),
    },
    surchargeAmount: money(surcharge),
    withoutCost: { lineCount: noCostLines, netSales: noCostNet.toFixed(2) },
  });
}

// --- 5.5 Stock valorizado -----------------------------------------------------------------------

/** Para el Excel: además de la respuesta, los productos con stock negativo (hoja aparte, no restan). */
export type StockValuationFull = StockValuationResponse & {
  negativeItems?: {
    name: string;
    saleUnit: 'UNIT' | 'KG';
    categoryName: string;
    stockQuantity: string;
    netCostPrice: string;
  }[];
};

export async function stockValuationReport(
  rc: ReportContext,
  q: StockValuationExportQuery,
  paging: Paging,
  options: { withNegativeList?: number } = {},
): Promise<StockValuationFull> {
  const { db } = rc;
  const filters = { search: q.search, categoryId: q.categoryId };
  const rows = await sql.stockValuationPage(db, filters, paging);
  const totals = await sql.stockValuationTotals(db, filters);
  const byCategory = await sql.stockValuationByCategory(db, filters);
  const negativeCount = await sql.negativeStockCount(db, filters);
  const negativeItems =
    options.withNegativeList !== undefined
      ? await sql.negativeStockList(db, filters, options.withNegativeList)
      : undefined;

  const response = parseResponse(StockValuationResponseSchema, {
    meta: rc.meta,
    items: rows.map((r) => ({
      product: {
        id: r.id,
        name: r.name,
        barcode: r.barcode,
        saleUnit: r.sale_unit,
        isActive: r.is_active,
      },
      categoryName: r.category_name,
      subcategoryName: r.subcategory_name,
      stockQuantity: qty(r.stock_quantity),
      netCostPrice: money(r.net_cost_price),
      value: money(r.value),
      hasNoCost: dec(r.net_cost_price).isZero(),
    })),
    page: paging.page,
    pageSize: paging.pageSize,
    total: totals.product_count,
    totals: {
      productCount: totals.product_count,
      value: money(totals.value),
      activeValue: money(totals.active_value),
      inactiveValue: money(totals.inactive_value),
    },
    byCategory: byCategory.map((c) => ({
      category: { id: c.id, name: c.name },
      productCount: c.product_count,
      value: money(c.value),
    })),
    withoutCost: { productCount: totals.without_cost },
    negative: { productCount: negativeCount },
  });
  return negativeItems
    ? {
        ...response,
        negativeItems: negativeItems.map((r) => ({
          name: r.name,
          saleUnit: r.sale_unit,
          categoryName: r.category_name,
          stockQuantity: qty(r.stock_quantity),
          netCostPrice: money(r.net_cost_price),
        })),
      }
    : response;
}

// --- 5.6 Diferencias de caja --------------------------------------------------------------------

function toDifferenceSummary(r: sql.DifferenceSummaryRow | undefined): DifferenceSummary {
  const shortage = dec(r?.shortage ?? ZERO);
  const surplus = dec(r?.surplus ?? ZERO);
  return {
    sessionCount: r?.n ?? 0,
    withDifferenceCount: r?.with_diff ?? 0,
    shortage: shortage.toFixed(2),
    surplus: surplus.toFixed(2),
    net: shortage.plus(surplus).toFixed(2),
  };
}

export async function cashDifferencesReport(
  rc: ReportContext,
  q: CashDifferencesExportQuery,
  paging: Paging,
): Promise<CashDifferencesResponse> {
  const { db } = rc;
  const filters: sql.CashDifferencesFilters = {
    from: q.from,
    to: q.to,
    shift: q.shift,
    userId: q.userId,
    onlyWithDifference: q.onlyWithDifference,
  };
  const rows = await sql.cashDifferencesPage(db, filters, paging);
  const total = await totalOf(rows, paging, (s) => sql.cashDifferencesPage(db, filters, s));
  const summaries = await sql.cashDifferenceSummaries(db, filters);

  const totals = summaries.find((r) => r.g_shift === 1 && r.g_user === 1);
  const shiftRows = summaries.filter((r) => r.g_shift === 0);
  const userRows = summaries.filter((r) => r.g_user === 0 && r.opened_by_id !== null);
  const names = new Map(
    (
      await sql.userNames(
        db,
        userRows.map((r) => r.opened_by_id as number),
      )
    ).map((u) => [u.id, u.full_name]),
  );
  const byUser = userRows
    .map((r) => ({
      user: userRef(r.opened_by_id as number, names.get(r.opened_by_id as number) ?? ''),
      ...toDifferenceSummary(r),
    }))
    // El mayor faltante primero (neto ascendente); con empate, nombre e id.
    .sort(
      (a, b) =>
        dec(a.net).comparedTo(dec(b.net)) ||
        compareByName(
          { name: a.user.fullName, id: a.user.id },
          { name: b.user.fullName, id: b.user.id },
        ),
    );

  return parseResponse(CashDifferencesResponseSchema, {
    meta: rc.meta,
    items: rows.map((r) => ({
      cashSession: toCashSessionRef(r),
      openingCash: money(r.opening_cash),
      expectedCash: money(r.expected_cash),
      countedCash: money(r.counted_cash),
      difference: money(r.difference),
      openingDifference: r.opening_difference === null ? null : money(r.opening_difference),
      noteCount: r.note_count,
    })),
    page: paging.page,
    pageSize: paging.pageSize,
    total,
    totals: toDifferenceSummary(totals),
    byShift: SHIFTS.map((shift: Shift) => ({
      shift,
      ...toDifferenceSummary(shiftRows.find((r) => r.shift === shift)),
    })),
    byUser,
  });
}

// --- 5.7 Deuda con proveedores ------------------------------------------------------------------

/** Fecha de corte: la elegida o hoy (Buenos Aires). Una fecha futura es un 400 con `path: asOf`. */
export function resolveAsOf(q: SupplierDebtQuery, now = new Date()): string {
  const today = todayInBuenosAires(now);
  const asOf = q.asOf ?? today;
  if (asOf > today) {
    throw fieldsError(400, ERROR_CODES.VALIDATION_ERROR, 'Hay datos inválidos.', [
      { path: 'asOf', message: 'La fecha no puede ser posterior a hoy' },
    ]);
  }
  return asOf;
}

export async function supplierDebtReport(
  rc: ReportContext,
  q: SupplierDebtQuery,
): Promise<SupplierDebtResponse> {
  const asOf = rc.meta.asOf;
  if (!asOf) throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Falta la fecha de corte.');
  const rows = await sql.supplierDebt(
    rc.db,
    asOf,
    q.includeZero,
    q.search,
    q.search ? escapeLike(q.search) : undefined,
  );
  const balances = rows.map((r) => dec(r.balance));
  const owed = balances.filter((b) => b.gt(0)).reduce((a, b) => a.plus(b), dec(ZERO));
  const inFavor = balances.filter((b) => b.lt(0)).reduce((a, b) => a.plus(b), dec(ZERO));
  return parseResponse(SupplierDebtResponseSchema, {
    meta: rc.meta,
    items: rows.map((r) => ({
      supplier: {
        id: r.id,
        name: r.name,
        isActive: r.is_active,
        whatsappPhone: r.phone,
      },
      balance: money(r.balance),
      lastPurchaseDate: r.last_purchase,
      lastPaymentDate: r.last_payment,
    })),
    totals: {
      supplierCount: rows.length,
      owed: owed.toFixed(2),
      inFavor: inFavor.toFixed(2),
      net: owed.plus(inFavor).toFixed(2),
    },
  });
}

// --- 5.9 Ventas de "Varios" ---------------------------------------------------------------------

export async function miscSalesReport(
  rc: ReportContext,
  q: MiscSalesExportQuery,
  paging: Paging,
): Promise<MiscSalesResponse> {
  const { db } = rc;
  const filters: sql.MiscFilters = { from: q.from, to: q.to, userId: q.userId };
  const rows = await sql.miscSalesPage(db, filters, paging);
  const total = await totalOf(rows, paging, (s) => sql.miscSalesPage(db, filters, s));
  const grouped = await sql.miscByStatusAndUser(db, filters);

  const completed = grouped.filter((r) => r.status === 'COMPLETED');
  const voided = grouped.filter((r) => r.status === 'VOIDED');
  const byUser = completed
    .map((r) => ({
      user: userRef(r.user_id, r.user_name),
      lineCount: r.line_count,
      amount: money(r.amount),
    }))
    // Importe descendente, después cantidad descendente, nombre e id.
    .sort(
      (a, b) =>
        dec(b.amount).comparedTo(dec(a.amount)) ||
        b.lineCount - a.lineCount ||
        compareByName(
          { name: a.user.fullName, id: a.user.id },
          { name: b.user.fullName, id: b.user.id },
        ),
    );

  return parseResponse(MiscSalesResponseSchema, {
    meta: rc.meta,
    items: rows.map((r) => ({
      saleId: r.sale_id,
      saleItemId: r.sale_item_id,
      businessDate: r.business_date,
      createdAt: r.created_at.toISOString(),
      cashSession: { id: r.cash_session_id, shift: r.shift },
      user: userRef(r.user_id, r.user_name),
      customDescription: r.custom_description,
      quantity: qty(r.quantity),
      unitPrice: money(r.unit_price),
      lineSubtotal: money(r.line_subtotal),
      discountAmount: money(r.discount_amount),
      lineTotal: money(r.line_total),
    })),
    page: paging.page,
    pageSize: paging.pageSize,
    total,
    totals: {
      lineCount: completed.reduce((n, r) => n + r.line_count, 0),
      amount: sum(completed.map((r) => r.amount)).toFixed(2),
    },
    voided: {
      lineCount: voided.reduce((n, r) => n + r.line_count, 0),
      amount: sum(voided.map((r) => r.amount)).toFixed(2),
    },
    byUser,
  });
}
