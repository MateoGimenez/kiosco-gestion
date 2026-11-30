// Pedidos de aumentos masivos e historial de precios (docs/api/precios.md, secciones 5 a 9).
import { api } from '../api';
import { toQuery } from '../catalog/api';
import type { Paginated } from '../catalog/types';
import type {
  BulkConfirmBody,
  BulkPricePreview,
  BulkPriceUpdateDetail,
  BulkPriceUpdateListItem,
  BulkSelection,
  CreateBulkPriceUpdateResponse,
  PriceChangeItem,
} from './types';

export const pricingKeys = {
  bulkAll: ['bulk-price-updates'] as const,
  bulkList: (page: number) => ['bulk-price-updates', 'list', page] as const,
  bulkDetail: (id: number) => ['bulk-price-updates', 'detail', id] as const,
  history: (productId: number, page: number) => ['price-history', productId, page] as const,
  historyAll: ['price-history'] as const,
};

/** Parámetros de la vista previa: solo el filtro, nunca exclusiones. */
function previewQuery(selection: BulkSelection): string {
  return toQuery({
    scope: selection.scope,
    supplierId: selection.scope === 'SUPPLIER' ? selection.supplierId : undefined,
    categoryId: selection.scope === 'CATEGORY' ? selection.categoryId : undefined,
    subcategoryId: selection.scope === 'CATEGORY' ? selection.subcategoryId : undefined,
    target: selection.target,
    percent: selection.percent,
  });
}

export const bulkApi = {
  preview: (selection: BulkSelection, signal?: AbortSignal) =>
    api.get<BulkPricePreview>(`/api/bulk-price-updates/preview${previewQuery(selection)}`, signal),
  create: (body: BulkConfirmBody) =>
    api.post<CreateBulkPriceUpdateResponse>('/api/bulk-price-updates', body),
  list: (page: number, signal?: AbortSignal) =>
    api.get<Paginated<BulkPriceUpdateListItem>>(
      `/api/bulk-price-updates${toQuery({ page, pageSize: 25 })}`,
      signal,
    ),
  get: (id: number, signal?: AbortSignal) =>
    api.get<BulkPriceUpdateDetail>(`/api/bulk-price-updates/${id}`, signal),
};

export const priceHistoryApi = {
  list: (productId: number, page: number, signal?: AbortSignal) =>
    api.get<Paginated<PriceChangeItem>>(
      `/api/products/${productId}/price-changes${toQuery({ page, pageSize: 10 })}`,
      signal,
    ),
};
