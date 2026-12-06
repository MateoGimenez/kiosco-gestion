// Exportación de los reportes a Excel (docs/api/reportes.md, sección 6; ADR 008). Usa la MISMA función de
// servicio que la pantalla, así los totales del archivo son los de la pantalla. Una exportación a la vez en
// todo el servidor, tope de filas y errores siempre en JSON (nunca un archivo a medias).
import type { Request } from 'express';
import {
  AUDIT_ACTIONS,
  CashDifferencesExportQuerySchema,
  ERROR_CODES,
  IdleProductsExportQuerySchema,
  MiscSalesExportQuerySchema,
  ProfitReportExportQuerySchema,
  REPORT_EXPORT_MAX_ROWS,
  RestockExportQuerySchema,
  SalesReportExportQuerySchema,
  StockValuationExportQuerySchema,
  SupplierDebtExportQuerySchema,
  TopProductsExportQuerySchema,
  reportFileName,
  type CashDifferencesExportQuery,
  type IdleProductsExportQuery,
  type MiscSalesExportQuery,
  type ProfitReportQuery,
  type ReportKind,
  type RestockExportQuery,
  type SalesReportQuery,
  type StockValuationExportQuery,
  type SupplierDebtQuery,
  type TopProductsExportQuery,
} from '@kiosco/shared';
import type { ZodType } from 'zod';
import { auditContext, writeAudit } from '../../audit';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { todayInBuenosAires } from '../../lib/dates';
import type { Tx } from '../../lib/db';
import { listRestock } from '../stock/stock.service';
import {
  SHIFT_LABELS,
  cashDifferencesSheets,
  countDataRows,
  idleProductsSheets,
  miscSalesSheets,
  periodSubtitle,
  profitSheets,
  restockSheets,
  salesSheets,
  snapshotSubtitle,
  stockValuationSheets,
  supplierDebtSheets,
  supplierDebtSubtitle,
  topProductsSheets,
  writeWorkbook,
  type SheetSpec,
} from './reports.xlsx';
import {
  cashDifferencesReport,
  exportPaging,
  idleProductsReport,
  miscSalesReport,
  profitReport,
  resolveAsOf,
  salesReport,
  stockValuationReport,
  supplierDebtReport,
  topProductsReport,
} from './reports.service';
import { REPORT_BUSY_RETRY_SECONDS } from './reports.gate';
import { runReport, type ReportContext } from './reports.tx';

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Deja pasar a los demás pedidos (ADR 008, punto 6: exportar no puede frenar el mostrador). Se llama entre las
 * etapas síncronas más largas (armar el modelo, armar las celdas), así ninguna se suma a la anterior.
 */
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Una exportación por vez en todo el servidor (ADR 008, punto 6). */
export class ExportGate {
  private busy = false;
  tryAcquire(): boolean {
    if (this.busy) return false;
    this.busy = true;
    return true;
  }
  release(): void {
    this.busy = false;
  }
}
export const exportGate = new ExportGate();

export interface ExportResult {
  buffer: Buffer;
  fileName: string;
  rowCount: number;
}

interface Plan {
  storeName: string;
  sheets: SheetSpec[];
  fileName: string;
  /** Filtros ya normalizados (para la auditoría). */
  filters: Record<string, unknown>;
}

/** Nombres de los filtros por id (para la fila 3 del archivo). Un id que no existe no es error. */
async function filterNames(
  db: Tx,
  ids: { categoryId?: number; subcategoryId?: number; supplierId?: number; userId?: number },
) {
  // Una consulta por vez: dentro de una transacción comparten la misma conexión.
  const category =
    ids.categoryId !== undefined
      ? await db.category.findUnique({ where: { id: ids.categoryId }, select: { name: true } })
      : null;
  const subcategory =
    ids.subcategoryId !== undefined
      ? await db.subcategory.findUnique({
          where: { id: ids.subcategoryId },
          select: { name: true },
        })
      : null;
  const supplier =
    ids.supplierId !== undefined
      ? await db.supplier.findUnique({ where: { id: ids.supplierId }, select: { name: true } })
      : null;
  const user =
    ids.userId !== undefined
      ? await db.user.findUnique({ where: { id: ids.userId }, select: { fullName: true } })
      : null;
  return {
    category: category?.name ?? (ids.categoryId !== undefined ? `#${ids.categoryId}` : null),
    subcategory:
      subcategory?.name ?? (ids.subcategoryId !== undefined ? `#${ids.subcategoryId}` : null),
    supplier: supplier?.name ?? (ids.supplierId !== undefined ? `#${ids.supplierId}` : null),
    user: user?.fullName ?? (ids.userId !== undefined ? `#${ids.userId}` : null),
  };
}

const label = (name: string, value: string | null) => (value ? [`${name}: ${value}`] : []);

/** Arma las hojas del reporte pedido, dentro de la transacción de solo lectura. */
async function buildPlan(
  ctx: AppContext,
  rc: ReportContext,
  kind: ReportKind,
  query: unknown,
  maxRows: number,
): Promise<Plan> {
  const paging = exportPaging(maxRows);
  const { meta } = rc;
  const range = (q: { from: string; to: string }, filters: string[]) =>
    periodSubtitle({ from: q.from, to: q.to, cutoff: meta.businessDayCutoff, filters });
  const today = todayInBuenosAires(rc.now);

  switch (kind) {
    case 'sales': {
      const q = query as SalesReportQuery;
      const r = await salesReport(rc, q);
      await yieldToEventLoop();
      return {
        storeName: rc.storeName,
        sheets: salesSheets(r, range(q, label('Turno', q.shift ? SHIFT_LABELS[q.shift] : null))),
        fileName: reportFileName(kind, q),
        filters: q,
      };
    }
    case 'top-products': {
      const q = query as TopProductsExportQuery;
      const names = await filterNames(rc.db, q);
      const r = await topProductsReport(rc, q, paging);
      await yieldToEventLoop();
      const filters = [
        ...label('Categoría', names.category),
        ...label('Subcategoría', names.subcategory),
        `Ordenado por: ${q.sortBy === 'amount' ? 'Importe' : 'Cantidad'}`,
      ];
      return {
        storeName: rc.storeName,
        sheets: topProductsSheets(r, range(q, filters)),
        fileName: reportFileName(kind, q),
        filters: q,
      };
    }
    case 'idle-products': {
      const q = query as IdleProductsExportQuery;
      const names = await filterNames(rc.db, q);
      const r = await idleProductsReport(rc, q, paging);
      await yieldToEventLoop();
      const filters = [
        ...label('Categoría', names.category),
        ...label('Subcategoría', names.subcategory),
        ...label('Proveedor', names.supplier),
        ...(q.includeInactive ? ['Incluye desactivados'] : []),
      ];
      return {
        storeName: rc.storeName,
        sheets: idleProductsSheets(r, range(q, filters)),
        fileName: reportFileName(kind, q),
        filters: q,
      };
    }
    case 'profit': {
      const q = query as ProfitReportQuery;
      const names = await filterNames(rc.db, q);
      const r = await profitReport(rc, q);
      await yieldToEventLoop();
      return {
        storeName: rc.storeName,
        sheets: profitSheets(
          r,
          range(q, [
            ...label('Categoría', names.category),
            `Agrupado por: ${q.groupBy === 'month' ? 'mes' : 'día'}`,
          ]),
          q.groupBy,
        ),
        fileName: reportFileName(kind, q),
        filters: q,
      };
    }
    case 'stock-valuation': {
      const q = query as StockValuationExportQuery;
      const names = await filterNames(rc.db, q);
      const r = await stockValuationReport(rc, q, paging, { withNegativeList: maxRows + 1 });
      await yieldToEventLoop();
      const filters = [
        ...label('Categoría', names.category),
        ...label('Búsqueda', q.search ?? null),
      ];
      return {
        storeName: rc.storeName,
        sheets: stockValuationSheets(r, snapshotSubtitle(rc.now, filters)),
        fileName: reportFileName(kind, { asOf: today }),
        filters: q,
      };
    }
    case 'cash-differences': {
      const q = query as CashDifferencesExportQuery;
      const names = await filterNames(rc.db, q);
      const r = await cashDifferencesReport(rc, q, paging);
      await yieldToEventLoop();
      const filters = [
        ...label('Turno', q.shift ? SHIFT_LABELS[q.shift] : null),
        ...label('Abrió', names.user),
        ...(q.onlyWithDifference ? ['Solo con diferencia'] : []),
      ];
      return {
        storeName: rc.storeName,
        sheets: cashDifferencesSheets(r, range(q, filters)),
        fileName: reportFileName(kind, q),
        filters: q,
      };
    }
    case 'supplier-debt': {
      const q = query as SupplierDebtQuery;
      const r = await supplierDebtReport(rc, q);
      await yieldToEventLoop();
      const asOf = meta.asOf ?? today;
      const filters = [
        ...(q.includeZero ? ['Incluye saldo 0'] : []),
        ...label('Búsqueda', q.search ?? null),
      ];
      return {
        storeName: rc.storeName,
        sheets: supplierDebtSheets(r, supplierDebtSubtitle(asOf, filters)),
        fileName: reportFileName(kind, { asOf }),
        filters: q,
      };
    }
    case 'restock': {
      const q = query as RestockExportQuery;
      const names = await filterNames(rc.db, q);
      // La misma función que `GET /api/stock/restock`, pidiendo todas las filas.
      const r = await listRestock(ctx, { ...q, page: 1, pageSize: maxRows + 1 }, rc.db);
      await yieldToEventLoop();
      const filters = [
        ...label('Categoría', names.category),
        ...label('Subcategoría', names.subcategory),
        ...label('Proveedor', names.supplier),
        ...label('Búsqueda', q.search ?? null),
      ];
      return {
        storeName: rc.storeName,
        sheets: restockSheets(r.items, snapshotSubtitle(rc.now, filters)),
        fileName: reportFileName(kind, { asOf: today }),
        filters: q,
      };
    }
    case 'miscellaneous-sales': {
      const q = query as MiscSalesExportQuery;
      const names = await filterNames(rc.db, q);
      const r = await miscSalesReport(rc, q, paging);
      await yieldToEventLoop();
      return {
        storeName: rc.storeName,
        sheets: miscSalesSheets(r, range(q, label('Vendedor', names.user))),
        fileName: reportFileName(kind, q),
        filters: q,
      };
    }
  }
}

/** Esquema de la query de cada exportación (sin `page` ni `pageSize`, estrictos). */
const EXPORT_SCHEMAS: Record<ReportKind, ZodType> = {
  sales: SalesReportExportQuerySchema,
  'top-products': TopProductsExportQuerySchema,
  'idle-products': IdleProductsExportQuerySchema,
  profit: ProfitReportExportQuerySchema,
  'stock-valuation': StockValuationExportQuerySchema,
  'cash-differences': CashDifferencesExportQuerySchema,
  'supplier-debt': SupplierDebtExportQuerySchema,
  restock: RestockExportQuerySchema,
  'miscellaneous-sales': MiscSalesExportQuerySchema,
};

/** Qué fechas mandan el `meta` de cada reporte (los "foto" no tienen rango). */
function scopeOf(kind: ReportKind, query: unknown) {
  if (kind === 'stock-valuation' || kind === 'restock') return {};
  if (kind === 'supplier-debt') return { asOf: resolveAsOf(query as SupplierDebtQuery) };
  const q = query as { from: string; to: string };
  return { from: q.from, to: q.to };
}

/**
 * Auditoría `REPORT_EXPORT` (decidida el 2026-12-02): toda exportación deja una fila con usuario, reporte,
 * filtros, cantidad de filas, puerta e IP. NUNCA se guardan importes ni contenido del archivo. Si escribir
 * falla, se loguea el error y el archivo se entrega igual.
 */
export async function auditReportExport(
  ctx: AppContext,
  req: Request,
  kind: ReportKind,
  filters: Record<string, unknown>,
  rowCount: number,
): Promise<void> {
  const audit = auditContext(req);
  try {
    await writeAudit(ctx.prisma, {
      userId: req.user?.id ?? null,
      action: AUDIT_ACTIONS.REPORT_EXPORT,
      entityType: 'Report',
      entityId: kind,
      details: JSON.parse(JSON.stringify({ report: kind, filters, rowCount })),
      channel: audit.channel,
      ipAddress: audit.ipAddress,
    });
  } catch (err) {
    ctx.logger.error({ err }, 'No se pudo auditar REPORT_EXPORT');
  }
}

/** Exporta un reporte. Lanza `AppError` (400, 422, 503) en JSON; nunca devuelve un archivo a medias. */
export async function exportReport(
  ctx: AppContext,
  req: Request,
  kind: ReportKind,
  rawQuery: Record<string, unknown>,
): Promise<ExportResult> {
  const maxRows = ctx.reportExportMaxRows ?? REPORT_EXPORT_MAX_ROWS;
  // Se valida el pedido ANTES de ocupar el lugar: un pedido inválido no tiene que dar "ocupado".
  const query = EXPORT_SCHEMAS[kind].parse(rawQuery);
  const scope = scopeOf(kind, query);
  if (!exportGate.tryAcquire()) {
    throw new AppError(
      503,
      ERROR_CODES.SERVER_BUSY,
      'Se está armando otro Excel. Probá de nuevo en unos segundos.',
      { retryAfterSeconds: REPORT_BUSY_RETRY_SECONDS },
    );
  }
  try {
    const plan = await runReport(ctx, kind, scope, (rc) =>
      buildPlan(ctx, rc, kind, query, maxRows),
    );
    const rowCount = countDataRows(plan.sheets);
    if (rowCount > maxRows) {
      throw new AppError(
        422,
        ERROR_CODES.REPORT_TOO_LARGE,
        `El Excel tendría más de ${maxRows.toLocaleString('es-AR')} filas. Elegí un rango más corto o más filtros.`,
        { maxRows },
      );
    }
    const buffer = await writeWorkbook({
      storeName: plan.storeName,
      generatedBy: req.user!.fullName,
      generatedAt: new Date(),
      sheets: plan.sheets,
    });
    await auditReportExport(ctx, req, kind, plan.filters, rowCount);
    return { buffer, fileName: plan.fileName, rowCount };
  } finally {
    exportGate.release();
  }
}
