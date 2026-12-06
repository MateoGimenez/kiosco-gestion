// Esquemas de los reportes (docs/api/reportes.md, secciones 4 y 5). Queries ESTRICTAS (parámetro
// desconocido -> 400); respuestas no estrictas. Dinero, cantidades y porcentajes viajan como string.
// Los reportes que ve el encargado no tienen ningún campo de costo, ganancia ni valor de stock.
import { z } from 'zod';
import { PAYMENT_METHOD_KINDS, SALE_UNITS } from '../enums';
import {
  DateOnlySchema,
  PaginatedSchema,
  PaginationQueryShape,
  QueryBooleanSchema,
  QueryIdSchema,
} from '../common/schemas';
import { ShiftSchema, CashSessionStatusSchema } from '../cash/schemas';
import { StockListQuerySchema } from '../catalog/stock';
import { PROFIT_GROUP_BY, REPORT_KINDS, TOP_PRODUCTS_SORT_BY } from './constants';
import { ReportRangeShape, withReportRange } from './range';

const Money = z.string();
const Quantity = z.string();
const Percent = z.string();
const UserRefSchema = z.object({ id: z.number().int(), fullName: z.string() });
const CountSchema = z.number().int();
const SaleUnitSchema = z.enum(SALE_UNITS);
const PaymentMethodKindSchema = z.enum(PAYMENT_METHOD_KINDS);

export const ReportKindSchema = z.enum(REPORT_KINDS);
export const TopProductsSortBySchema = z.enum(TOP_PRODUCTS_SORT_BY);
export const ProfitGroupBySchema = z.enum(PROFIT_GROUP_BY);

// --- Comunes de las respuestas ------------------------------------------------------------------

export const ReportMetaSchema = z.object({
  report: ReportKindSchema,
  /** `null` en los reportes "foto". */
  from: z.string().nullable(),
  to: z.string().nullable(),
  /** Solo la deuda con proveedores: la fecha de corte usada (hoy si no se mandó). `null` en los demás. */
  asOf: z.string().nullable(),
  /** ISO UTC. */
  generatedAt: z.string(),
  currentBusinessDate: z.string(),
  /** "HH:MM". Informativo: los registros viejos conservan su día. */
  businessDayCutoff: z.string(),
});
export type ReportMeta = z.infer<typeof ReportMetaSchema>;

export const CashSessionRefSchema = z.object({
  id: z.number().int(),
  shift: ShiftSchema,
  businessDate: z.string(),
  status: CashSessionStatusSchema,
  openedAt: z.string(),
  openedBy: UserRefSchema,
  closedAt: z.string().nullable(),
  closedBy: UserRefSchema.nullable(),
});
export type CashSessionRef = z.infer<typeof CashSessionRefSchema>;

export const ProductRefSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  barcode: z.string().nullable(),
  saleUnit: SaleUnitSchema,
  isActive: z.boolean(),
});
export type ProductRef = z.infer<typeof ProductRefSchema>;

// --- 5.1 Ventas ---------------------------------------------------------------------------------

const SalesReportQueryBase = z.strictObject({ ...ReportRangeShape, shift: ShiftSchema.optional() });
export const SalesReportQuerySchema = withReportRange(SalesReportQueryBase);
export type SalesReportQuery = z.infer<typeof SalesReportQuerySchema>;
export const SalesReportExportQuerySchema = SalesReportQuerySchema;

export const SalesAmountsSchema = z.object({
  salesCount: CountSchema,
  subtotal: Money,
  discountAmount: Money,
  /** Vendido sin recargo = subtotal − descuento. */
  amountDue: Money,
  /** Recargo de crédito, APARTE (PA-31). */
  surchargeAmount: Money,
  /** Cobrado = amountDue + surchargeAmount. */
  total: Money,
});
export type SalesAmounts = z.infer<typeof SalesAmountsSchema>;

export const SalesReportResponseSchema = z.object({
  meta: ReportMetaSchema,
  totals: SalesAmountsSchema,
  voided: z.object({ salesCount: CountSchema, total: Money }),
  byDay: z.array(SalesAmountsSchema.extend({ businessDate: z.string() })),
  byShift: z.array(SalesAmountsSchema.extend({ shift: ShiftSchema })),
  byCashSession: z.array(SalesAmountsSchema.extend({ cashSession: CashSessionRefSchema })),
  byPaymentMethod: z.array(
    z.object({
      paymentMethod: z.object({
        id: z.number().int(),
        kind: PaymentMethodKindSchema,
        name: z.string(),
      }),
      paymentCount: CountSchema,
      amount: Money,
      surchargeAmount: Money,
      chargedAmount: Money,
    }),
  ),
});
export type SalesReportResponse = z.infer<typeof SalesReportResponseSchema>;

// --- 5.2 Más vendidos ---------------------------------------------------------------------------

const TopProductsQueryBase = z.strictObject({
  ...ReportRangeShape,
  categoryId: QueryIdSchema.optional(),
  subcategoryId: QueryIdSchema.optional(),
  sortBy: TopProductsSortBySchema.default('amount'),
  ...PaginationQueryShape,
});
export const TopProductsQuerySchema = withReportRange(TopProductsQueryBase);
export type TopProductsQuery = z.infer<typeof TopProductsQuerySchema>;
export const TopProductsExportQuerySchema = withReportRange(
  TopProductsQueryBase.omit({ page: true, pageSize: true }),
);
export type TopProductsExportQuery = z.infer<typeof TopProductsExportQuerySchema>;

export const TopProductItemSchema = z.object({
  rank: z.number().int(),
  product: ProductRefSchema,
  categoryName: z.string(),
  subcategoryName: z.string(),
  quantity: Quantity,
  amount: Money,
  salesCount: CountSchema,
});
export type TopProductItem = z.infer<typeof TopProductItemSchema>;

export const TopProductsResponseSchema = PaginatedSchema(TopProductItemSchema).extend({
  meta: ReportMetaSchema,
  totals: z.object({ productCount: CountSchema, amount: Money }),
  miscellaneous: z.object({ lineCount: CountSchema, amount: Money }),
});
export type TopProductsResponse = z.infer<typeof TopProductsResponseSchema>;

// --- 5.3 Sin movimiento -------------------------------------------------------------------------

const IdleProductsQueryBase = z.strictObject({
  ...ReportRangeShape,
  categoryId: QueryIdSchema.optional(),
  subcategoryId: QueryIdSchema.optional(),
  supplierId: QueryIdSchema.optional(),
  includeInactive: QueryBooleanSchema.default(false),
  ...PaginationQueryShape,
});
export const IdleProductsQuerySchema = withReportRange(IdleProductsQueryBase);
export type IdleProductsQuery = z.infer<typeof IdleProductsQuerySchema>;
export const IdleProductsExportQuerySchema = withReportRange(
  IdleProductsQueryBase.omit({ page: true, pageSize: true }),
);
export type IdleProductsExportQuery = z.infer<typeof IdleProductsExportQuerySchema>;

export const IdleProductItemSchema = z.object({
  product: ProductRefSchema,
  categoryName: z.string(),
  subcategoryName: z.string(),
  defaultSupplier: z.object({ id: z.number().int(), name: z.string() }).nullable(),
  stockQuantity: Quantity,
  /** YYYY-MM-DD (día de trabajo). `null` = nunca se vendió. */
  lastSoldDate: z.string().nullable(),
  createdAt: z.string(),
});
export type IdleProductItem = z.infer<typeof IdleProductItemSchema>;

export const IdleProductsResponseSchema = PaginatedSchema(IdleProductItemSchema).extend({
  meta: ReportMetaSchema,
});
export type IdleProductsResponse = z.infer<typeof IdleProductsResponseSchema>;

// --- 5.4 Ganancia (solo dueño) ------------------------------------------------------------------

const ProfitReportQueryBase = z.strictObject({
  ...ReportRangeShape,
  groupBy: ProfitGroupBySchema.default('day'),
  categoryId: QueryIdSchema.optional(),
});
export const ProfitReportQuerySchema = withReportRange(ProfitReportQueryBase);
export type ProfitReportQuery = z.infer<typeof ProfitReportQuerySchema>;
export const ProfitReportExportQuerySchema = ProfitReportQuerySchema;

export const ProfitAmountsSchema = z.object({
  lineCount: CountSchema,
  /** Σ lineNetTotal (sin IVA, después del descuento). */
  netSales: Money,
  /** Σ R-1(cantidad × costo neto congelado). */
  netCost: Money,
  /** Σ lineProfit; puede ser negativo. */
  profit: Money,
  /** profit ÷ netCost × 100; `null` si netCost = 0. */
  markupPercent: Percent.nullable(),
});
export type ProfitAmounts = z.infer<typeof ProfitAmountsSchema>;

export const ProfitReportResponseSchema = z.object({
  meta: ReportMetaSchema,
  totals: ProfitAmountsSchema,
  byCategory: z.array(
    ProfitAmountsSchema.extend({
      category: z.object({ id: z.number().int(), name: z.string() }),
      subcategories: z.array(
        ProfitAmountsSchema.extend({
          subcategory: z.object({ id: z.number().int(), name: z.string() }),
        }),
      ),
    }),
  ),
  /** "YYYY-MM-DD" o "YYYY-MM". */
  byPeriod: z.array(ProfitAmountsSchema.extend({ period: z.string() })),
  /** "Varios": NO suma a la ganancia (H-09 a). */
  miscellaneous: z.object({ lineCount: CountSchema, amount: Money, netSales: Money }),
  /** Recargo del rango: NO suma (PA-31). */
  surchargeAmount: Money,
  /** Aviso: líneas de productos con costo 0 (SÍ suman). */
  withoutCost: z.object({ lineCount: CountSchema, netSales: Money }),
});
export type ProfitReportResponse = z.infer<typeof ProfitReportResponseSchema>;

// --- 5.5 Stock valorizado (solo dueño) ----------------------------------------------------------

const StockValuationQueryBase = z.strictObject({
  categoryId: QueryIdSchema.optional(),
  search: z.string().trim().min(1).max(100).optional(),
  ...PaginationQueryShape,
});
export const StockValuationQuerySchema = StockValuationQueryBase;
export type StockValuationQuery = z.infer<typeof StockValuationQuerySchema>;
export const StockValuationExportQuerySchema = StockValuationQueryBase.omit({
  page: true,
  pageSize: true,
});
export type StockValuationExportQuery = z.infer<typeof StockValuationExportQuerySchema>;

export const StockValuationItemSchema = z.object({
  product: ProductRefSchema,
  categoryName: z.string(),
  subcategoryName: z.string(),
  stockQuantity: Quantity,
  netCostPrice: Money,
  value: Money,
  hasNoCost: z.boolean(),
});
export type StockValuationItem = z.infer<typeof StockValuationItemSchema>;

export const StockValuationResponseSchema = PaginatedSchema(StockValuationItemSchema).extend({
  meta: ReportMetaSchema,
  totals: z.object({
    productCount: CountSchema,
    value: Money,
    activeValue: Money,
    inactiveValue: Money,
  }),
  byCategory: z.array(
    z.object({
      category: z.object({ id: z.number().int(), name: z.string() }),
      productCount: CountSchema,
      value: Money,
    }),
  ),
  withoutCost: z.object({ productCount: CountSchema }),
  /** Aparte, NO restan. */
  negative: z.object({ productCount: CountSchema }),
});
export type StockValuationResponse = z.infer<typeof StockValuationResponseSchema>;

// --- 5.6 Diferencias de caja --------------------------------------------------------------------

const CashDifferencesQueryBase = z.strictObject({
  ...ReportRangeShape,
  shift: ShiftSchema.optional(),
  /** Quien ABRIÓ la caja (H-80 a). */
  userId: QueryIdSchema.optional(),
  onlyWithDifference: QueryBooleanSchema.default(false),
  ...PaginationQueryShape,
});
export const CashDifferencesQuerySchema = withReportRange(CashDifferencesQueryBase);
export type CashDifferencesQuery = z.infer<typeof CashDifferencesQuerySchema>;
export const CashDifferencesExportQuerySchema = withReportRange(
  CashDifferencesQueryBase.omit({ page: true, pageSize: true }),
);
export type CashDifferencesExportQuery = z.infer<typeof CashDifferencesExportQuerySchema>;

export const CashDifferenceItemSchema = z.object({
  cashSession: CashSessionRefSchema,
  openingCash: Money,
  expectedCash: Money,
  countedCash: Money,
  /** countedCash − expectedCash. Negativo = faltante. */
  difference: Money,
  openingDifference: Money.nullable(),
  noteCount: CountSchema,
});
export type CashDifferenceItem = z.infer<typeof CashDifferenceItemSchema>;

export const DifferenceSummarySchema = z.object({
  sessionCount: CountSchema,
  withDifferenceCount: CountSchema,
  /** Σ de las diferencias negativas (≤ 0). */
  shortage: Money,
  /** Σ de las positivas. */
  surplus: Money,
  /** shortage + surplus. */
  net: Money,
});
export type DifferenceSummary = z.infer<typeof DifferenceSummarySchema>;

export const CashDifferencesResponseSchema = PaginatedSchema(CashDifferenceItemSchema).extend({
  meta: ReportMetaSchema,
  totals: DifferenceSummarySchema,
  byShift: z.array(DifferenceSummarySchema.extend({ shift: ShiftSchema })),
  /** Por quien abrió la caja; el mayor faltante primero. */
  byUser: z.array(DifferenceSummarySchema.extend({ user: UserRefSchema })),
});
export type CashDifferencesResponse = z.infer<typeof CashDifferencesResponseSchema>;

// --- 5.7 Deuda con proveedores ------------------------------------------------------------------

export const SupplierDebtQuerySchema = z.strictObject({
  /** H-78 b: fecha de corte. Sin ella, hoy. Una fecha futura da 400 (lo controla el servidor). */
  asOf: DateOnlySchema.optional(),
  includeZero: QueryBooleanSchema.default(false),
  search: z.string().trim().min(1).max(100).optional(),
});
export type SupplierDebtQuery = z.infer<typeof SupplierDebtQuerySchema>;
export const SupplierDebtExportQuerySchema = SupplierDebtQuerySchema;

export const SupplierDebtItemSchema = z.object({
  supplier: z.object({
    id: z.number().int(),
    name: z.string(),
    isActive: z.boolean(),
    whatsappPhone: z.string().nullable(),
  }),
  balance: Money,
  lastPurchaseDate: z.string().nullable(),
  lastPaymentDate: z.string().nullable(),
});
export type SupplierDebtItem = z.infer<typeof SupplierDebtItemSchema>;

export const SupplierDebtResponseSchema = z.object({
  meta: ReportMetaSchema,
  items: z.array(SupplierDebtItemSchema),
  totals: z.object({
    supplierCount: CountSchema,
    owed: Money,
    inFavor: Money,
    net: Money,
  }),
});
export type SupplierDebtResponse = z.infer<typeof SupplierDebtResponseSchema>;

// --- 5.8 Para reponer (solo la exportación es nueva) --------------------------------------------

/** Misma query que `GET /api/stock/restock`, sin paginar. */
export const RestockExportQuerySchema = StockListQuerySchema.omit({ page: true, pageSize: true });
export type RestockExportQuery = z.infer<typeof RestockExportQuerySchema>;

// --- 5.9 Ventas de "Varios" ---------------------------------------------------------------------

const MiscSalesQueryBase = z.strictObject({
  ...ReportRangeShape,
  userId: QueryIdSchema.optional(),
  ...PaginationQueryShape,
});
export const MiscSalesQuerySchema = withReportRange(MiscSalesQueryBase);
export type MiscSalesQuery = z.infer<typeof MiscSalesQuerySchema>;
export const MiscSalesExportQuerySchema = withReportRange(
  MiscSalesQueryBase.omit({ page: true, pageSize: true }),
);
export type MiscSalesExportQuery = z.infer<typeof MiscSalesExportQuerySchema>;

export const MiscSaleItemSchema = z.object({
  saleId: z.number().int(),
  saleItemId: z.number().int(),
  businessDate: z.string(),
  createdAt: z.string(),
  cashSession: z.object({ id: z.number().int(), shift: ShiftSchema }),
  /** Quien vendió. */
  user: UserRefSchema,
  customDescription: z.string().nullable(),
  quantity: Quantity,
  unitPrice: Money,
  lineSubtotal: Money,
  discountAmount: Money,
  lineTotal: Money,
});
export type MiscSaleItem = z.infer<typeof MiscSaleItemSchema>;

export const MiscSalesResponseSchema = PaginatedSchema(MiscSaleItemSchema).extend({
  meta: ReportMetaSchema,
  totals: z.object({ lineCount: CountSchema, amount: Money }),
  voided: z.object({ lineCount: CountSchema, amount: Money }),
  /** H-77 b: resumen por vendedor, del rango completo, sin paginar. */
  byUser: z.array(z.object({ user: UserRefSchema, lineCount: CountSchema, amount: Money })),
});
export type MiscSalesResponse = z.infer<typeof MiscSalesResponseSchema>;
