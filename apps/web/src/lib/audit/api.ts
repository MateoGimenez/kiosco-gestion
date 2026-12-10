// Pedidos del visor de auditoría (docs/api/copias-y-auditoria.md 4). Solo el dueño.
import type { AuditLogDetail, AuditLogListResponse } from '@kiosco/shared';
import { api } from '../api';
import { toQuery } from '../catalog/api';

export const auditKeys = {
  all: ['audit-logs'] as const,
  list: (query: Record<string, string | number | undefined>) =>
    ['audit-logs', 'list', query] as const,
  detail: (id: number) => ['audit-logs', 'detail', id] as const,
};

export const auditApi = {
  list: (params: Record<string, string | number | undefined>, signal?: AbortSignal) =>
    api.get<AuditLogListResponse>(`/api/audit-logs${toQuery(params)}`, signal),
  detail: (id: number, signal?: AbortSignal) =>
    api.get<AuditLogDetail>(`/api/audit-logs/${id}`, signal),
};
