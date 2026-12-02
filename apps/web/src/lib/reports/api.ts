// Pedidos de los reportes (docs/api/reportes.md). Los importes llegan como texto: no se convierten a número.
import type {
  CashDifferencesResponse,
  IdleProductsResponse,
  MiscSalesResponse,
  ProfitReportResponse,
  ReportKind,
  SalesReportResponse,
  StockValuationResponse,
  SupplierDebtResponse,
  TopProductsResponse,
} from '@kiosco/shared';
import { api, apiDownload } from '../api';
import { toQuery } from '../catalog/api';

export type QueryParams = Record<string, string | number | undefined | null>;

export const reportKeys = {
  all: ['reports'] as const,
  report: (kind: ReportKind, params: QueryParams) => ['reports', kind, params] as const,
};

function get<T>(path: string, params: QueryParams, signal?: AbortSignal) {
  return api.get<T>(`${path}${toQuery(params)}`, signal);
}

export const reportsApi = {
  sales: (p: QueryParams, s?: AbortSignal) => get<SalesReportResponse>('/api/reports/sales', p, s),
  topProducts: (p: QueryParams, s?: AbortSignal) =>
    get<TopProductsResponse>('/api/reports/top-products', p, s),
  idleProducts: (p: QueryParams, s?: AbortSignal) =>
    get<IdleProductsResponse>('/api/reports/idle-products', p, s),
  profit: (p: QueryParams, s?: AbortSignal) =>
    get<ProfitReportResponse>('/api/reports/profit', p, s),
  stockValuation: (p: QueryParams, s?: AbortSignal) =>
    get<StockValuationResponse>('/api/reports/stock-valuation', p, s),
  cashDifferences: (p: QueryParams, s?: AbortSignal) =>
    get<CashDifferencesResponse>('/api/reports/cash-differences', p, s),
  supplierDebt: (p: QueryParams, s?: AbortSignal) =>
    get<SupplierDebtResponse>('/api/reports/supplier-debt', p, s),
  miscSales: (p: QueryParams, s?: AbortSignal) =>
    get<MiscSalesResponse>('/api/reports/miscellaneous-sales', p, s),
};

/** Ruta de la exportación: los mismos filtros del reporte, sin `page` ni `pageSize`. */
export function exportPath(kind: ReportKind, params: QueryParams): string {
  const { page: _page, pageSize: _pageSize, ...filters } = params;
  return `/api/reports/${kind}/export${toQuery(filters)}`;
}

/** Espera antes de liberar la URL temporal del archivo (ms). */
export const REVOKE_DELAY_MS = 60_000;

/** Baja el .xlsx y lo guarda con el nombre que manda el servidor (o el de respaldo). */
export async function downloadExcel(path: string, fallbackName: string): Promise<string> {
  const { blob, fileName } = await apiDownload(path);
  const name = fileName ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Firefox y Safari arrancan la descarga de forma asincrónica: si se revoca la URL
  // enseguida, el archivo puede no bajarse. Se libera pasado un rato.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  return name;
}
