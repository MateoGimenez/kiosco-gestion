// Rutas de reportes (docs/api/reportes.md, sección 1). Todas son GET, `access: 'any'` (el dueño y el
// encargado ven reportes desde afuera, ADR 003 punto 6). Empleado: 403 en todas. Ganancia y stock
// valorizado (y sus exportaciones): solo el dueño. Cada reporte es su propia ruta con su esquema de query.
import { Router } from 'express';
import {
  CashDifferencesQuerySchema,
  ERROR_CODES,
  IdleProductsQuerySchema,
  MiscSalesQuerySchema,
  ProfitReportQuerySchema,
  REPORT_KINDS,
  REPORT_OWNER_ONLY,
  SalesReportQuerySchema,
  StockValuationQuerySchema,
  SupplierDebtQuerySchema,
  TopProductsQuerySchema,
  type ReportKind,
  type UserRole,
} from '@kiosco/shared';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { defineRoute } from '../../middleware/route';
import { XLSX_CONTENT_TYPE, exportReport } from './reports.export';
import {
  cashDifferencesReport,
  idleProductsReport,
  miscSalesReport,
  pagingOf,
  profitReport,
  resolveAsOf,
  salesReport,
  stockValuationReport,
  supplierDebtReport,
  topProductsReport,
} from './reports.service';
import { runReport } from './reports.tx';

const MANAGERS: readonly UserRole[] = ['OWNER', 'MANAGER'];
const OWNER_ONLY: readonly UserRole[] = ['OWNER'];
const rolesOf = (kind: ReportKind): readonly UserRole[] =>
  REPORT_OWNER_ONLY.includes(kind) ? OWNER_ONLY : MANAGERS;

export function createReportsRouter(ctx: AppContext): Router {
  const router = Router();

  const json = (
    kind: ReportKind,
    handler: (query: unknown) => {
      scope: { from?: string; to?: string; asOf?: string };
      run: Parameters<typeof runReport>[3];
    },
  ) =>
    defineRoute(
      ctx,
      router,
      'get',
      `/api/reports/${kind}`,
      { auth: 'session', access: 'any', roles: rolesOf(kind) },
      async (req, res) => {
        const { scope, run } = handler(req.query);
        res.json(await runReport(ctx, kind, scope, run));
      },
    );

  json('sales', (raw) => {
    const q = SalesReportQuerySchema.parse(raw);
    return { scope: { from: q.from, to: q.to }, run: (rc) => salesReport(rc, q) };
  });
  json('top-products', (raw) => {
    const q = TopProductsQuerySchema.parse(raw);
    return {
      scope: { from: q.from, to: q.to },
      run: (rc) => topProductsReport(rc, q, pagingOf(q)),
    };
  });
  json('idle-products', (raw) => {
    const q = IdleProductsQuerySchema.parse(raw);
    return {
      scope: { from: q.from, to: q.to },
      run: (rc) => idleProductsReport(rc, q, pagingOf(q)),
    };
  });
  json('profit', (raw) => {
    const q = ProfitReportQuerySchema.parse(raw);
    return { scope: { from: q.from, to: q.to }, run: (rc) => profitReport(rc, q) };
  });
  json('stock-valuation', (raw) => {
    const q = StockValuationQuerySchema.parse(raw);
    return { scope: {}, run: (rc) => stockValuationReport(rc, q, pagingOf(q)) };
  });
  json('cash-differences', (raw) => {
    const q = CashDifferencesQuerySchema.parse(raw);
    return {
      scope: { from: q.from, to: q.to },
      run: (rc) => cashDifferencesReport(rc, q, pagingOf(q)),
    };
  });
  json('supplier-debt', (raw) => {
    const q = SupplierDebtQuerySchema.parse(raw);
    return { scope: { asOf: resolveAsOf(q) }, run: (rc) => supplierDebtReport(rc, q) };
  });
  json('miscellaneous-sales', (raw) => {
    const q = MiscSalesQuerySchema.parse(raw);
    return {
      scope: { from: q.from, to: q.to },
      run: (rc) => miscSalesReport(rc, q, pagingOf(q)),
    };
  });

  // Las 9 exportaciones (`restock` solo existe como exportación: la pantalla usa GET /api/stock/restock).
  for (const kind of REPORT_KINDS) {
    defineRoute(
      ctx,
      router,
      'get',
      `/api/reports/${kind}/export`,
      { auth: 'session', access: 'any', roles: rolesOf(kind) },
      async (req, res) => {
        try {
          const file = await exportReport(ctx, req, kind, req.query as Record<string, unknown>);
          res
            .status(200)
            .set({
              'Content-Type': XLSX_CONTENT_TYPE,
              'Content-Disposition': `attachment; filename="${file.fileName}"`,
              'Content-Length': String(file.buffer.length),
            })
            .send(file.buffer);
        } catch (err) {
          if (err instanceof AppError && err.code === ERROR_CODES.SERVER_BUSY) {
            res.set('Retry-After', '5');
          }
          throw err;
        }
      },
    );
  }

  return router;
}
