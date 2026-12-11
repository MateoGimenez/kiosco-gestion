// Filtros del visor de auditoría y su paso por la URL (H-86 b). La URL es la fuente de verdad:
// volver atrás o recargar conserva los filtros.
import {
  AUDIT_ACTIONS,
  AUDIT_CHANNELS,
  AUDIT_RECORD_SEARCH_TYPES,
  AuditLogListQuerySchema,
  type AuditChannel,
  type AuditEntityType,
} from '@kiosco/shared';
import { addDays, calendarToday } from '../reports/range';

const ACTION_VALUES = new Set<string>(Object.values(AUDIT_ACTIONS));
const RECORD_TYPES = new Set<string>(AUDIT_RECORD_SEARCH_TYPES.map((t) => t.entityType));

/** Marca de la URL para "Todas las fechas" (sin `from` ni `to`). */
export const ALL_DATES = 'all';
export const DEFAULT_RANGE_DAYS = 7;

export interface AuditFilters {
  /** `null` en las dos = todas las fechas. */
  from: string | null;
  to: string | null;
  userId: string;
  action: string;
  channel: string;
  entityType: string;
  entityId: string;
  page: number;
}

/** Últimos 7 días contando hoy (calendario de Buenos Aires). */
export function defaultRange(today: string = calendarToday()): { from: string; to: string } {
  return { from: addDays(today, -(DEFAULT_RANGE_DAYS - 1)), to: today };
}

/** Lee los filtros de la URL; lo desconocido se ignora. Sin fechas en la URL, rige el rango por defecto. */
export function filtersFromParams(params: URLSearchParams, today?: string): AuditFilters {
  const channel = params.get('channel') ?? '';
  const action = params.get('action') ?? '';
  const entityType = params.get('entityType') ?? '';
  const entityId = params.get('entityId') ?? '';
  const userId = params.get('userId') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const allDates = params.get('dates') === ALL_DATES;
  const from = params.get('from');
  const to = params.get('to');
  const range =
    from && to ? { from, to } : allDates ? { from: null, to: null } : defaultRange(today);
  const validRecord = RECORD_TYPES.has(entityType) && /^[1-9]\d{0,9}$/.test(entityId);
  return {
    ...range,
    userId: /^[1-9]\d{0,9}$/.test(userId) ? userId : '',
    action: ACTION_VALUES.has(action) ? action : '',
    channel: (AUDIT_CHANNELS as readonly string[]).includes(channel) ? channel : '',
    entityType: validRecord ? entityType : '',
    entityId: validRecord ? entityId : '',
    page,
  };
}

/** Pedido a la API con esos filtros (solo lo que está puesto). */
export function toRequest(filters: AuditFilters): Record<string, string | number | undefined> {
  return {
    page: filters.page,
    pageSize: 50,
    from: filters.from ?? undefined,
    to: filters.to ?? undefined,
    userId: filters.userId || undefined,
    action: filters.action || undefined,
    channel: filters.channel || undefined,
    entityType: filters.entityType || undefined,
    entityId: filters.entityId || undefined,
  };
}

/** Controla el pedido con el esquema compartido (el del servidor). Devuelve el mensaje o `null`. */
export function checkFilters(filters: AuditFilters): string | null {
  const { page: _page, pageSize: _size, ...rest } = toRequest(filters);
  const query = Object.fromEntries(
    Object.entries(rest)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  );
  const result = AuditLogListQuerySchema.safeParse(query);
  if (result.success) return null;
  return result.error.issues[0]?.message ?? 'Revisá los filtros.';
}

export interface AuditFilterChange {
  from?: string | null;
  to?: string | null;
  /** Pone "Todas las fechas". */
  allDates?: boolean;
  userId?: string;
  action?: string;
  channel?: string;
  entityType?: string;
  entityId?: string;
  page?: number;
}

/** Aplica un cambio a la URL. Cambiar un filtro vuelve a la página 1. */
export function applyChange(prev: URLSearchParams, change: AuditFilterChange): URLSearchParams {
  const next = new URLSearchParams(prev);
  const set = (key: string, value: string | undefined) => {
    if (value === undefined) return;
    if (value === '') next.delete(key);
    else next.set(key, value);
  };
  set('userId', change.userId);
  set('action', change.action);
  set('channel', change.channel);
  if (change.entityType !== undefined || change.entityId !== undefined) {
    set('entityType', change.entityType ?? '');
    set('entityId', change.entityId ?? '');
  }
  if (change.allDates) {
    next.delete('from');
    next.delete('to');
    next.set('dates', ALL_DATES);
  } else if (change.from !== undefined || change.to !== undefined) {
    next.delete('dates');
    if (change.from) next.set('from', change.from);
    if (change.to) next.set('to', change.to);
  }
  if (change.page !== undefined && change.page > 1) next.set('page', String(change.page));
  else next.delete('page');
  return next;
}

export const CHANNEL_OPTIONS: readonly AuditChannel[] = AUDIT_CHANNELS;

/** "venta 1532" → "Historial de la venta 1532". */
const RECORD_PHRASES: Record<string, string> = {
  Sale: 'de la venta',
  Purchase: 'de la compra',
  Product: 'del producto',
  CashSession: 'de la caja',
  Supplier: 'del proveedor',
  User: 'del usuario',
  Category: 'de la categoría',
  Subcategory: 'de la subcategoría',
  BulkPriceUpdate: 'del aumento de precios',
};
export function recordHistoryTitle(entityType: string, entityId: string): string {
  return `Historial ${RECORD_PHRASES[entityType] ?? 'del registro'} ${entityId}`;
}

/** Nombre en español de cada tipo de registro. */
export const ENTITY_LABELS: Record<AuditEntityType, string> = {
  Backup: 'Copia de seguridad',
  BulkPriceUpdate: 'Aumento de precios',
  CashMovement: 'Movimiento de caja',
  CashSession: 'Caja',
  Category: 'Categoría',
  PaymentMethod: 'Medio de pago',
  Product: 'Producto',
  ProductImport: 'Importación de productos',
  Purchase: 'Compra',
  Report: 'Reporte',
  Route: 'Pantalla',
  Sale: 'Venta',
  Setting: 'Configuración',
  Subcategory: 'Subcategoría',
  Supplier: 'Proveedor',
  User: 'Usuario',
};

export function entityLabel(entityType: string): string {
  return (ENTITY_LABELS as Record<string, string>)[entityType] ?? entityType;
}

/** Pantalla de un registro, si hay una. */
export function entityLink(entityType: string, entityId: string | null): string | null {
  if (!entityId || !/^\d+$/.test(entityId)) return null;
  switch (entityType) {
    case 'Sale':
      return `/ventas/${entityId}`;
    case 'Purchase':
      return `/compras/${entityId}`;
    case 'Product':
      return `/productos/${entityId}`;
    case 'CashSession':
      return `/caja/${entityId}`;
    case 'Supplier':
      return `/proveedores/${entityId}`;
    case 'User':
      return `/usuarios/${entityId}`;
    case 'BulkPriceUpdate':
      return `/pricing/aumentos/${entityId}`;
    default:
      return null;
  }
}

/** Accesos rechazados: se resaltan en la lista. */
export const DENIED_ACTIONS: ReadonlySet<string> = new Set([
  'ACCESS_DENIED',
  'LOGIN_FAILED',
  'LOGIN_LOCKED',
]);
