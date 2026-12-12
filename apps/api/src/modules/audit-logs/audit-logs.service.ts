// Visor de auditoría, solo para el dueño (docs/api/copias-y-auditoria.md 4). Solo lectura: una transacción de solo
// lectura con `statement_timeout` (como los reportes), consultas con Prisma (sin SQL a mano) y SIN `details` en la lista.
import {
  AuditLogDetailSchema,
  AuditLogListResponseSchema,
  ERROR_CODES,
  type AuditLogDetail,
  type AuditLogListItem,
  type AuditLogListQuery,
  type AuditLogListResponse,
} from '@kiosco/shared';
import type { AppContext } from '../../context';
import { AppError, parseResponse } from '../../errors';
import { Prisma } from '../../generated/client';
import { createdAtDayRange } from '../../lib/dates';
import { runReadOnly } from '../reports/reports.tx';

const USER_SELECT = {
  select: { id: true, username: true, fullName: true, isActive: true },
} as const;

const LIST_SELECT = {
  id: true,
  createdAt: true,
  action: true,
  entityType: true,
  entityId: true,
  channel: true,
  ipAddress: true,
  user: USER_SELECT,
} as const;

/**
 * Claves de `details` que nunca se devuelven (4.4): contraseñas, hashes, tokens, secretos y cookies. Es una segunda
 * barrera: la auditoría nunca los guarda. Por defecto se oculta todo lo que MENCIONE esas palabras (así un campo
 * nuevo como `ownerPassword` o `apiToken` queda oculto sin tocar nada); solo se muestran, por nombre EXACTO, los
 * que se sabe que no son secretos: `previewHash` y `fileSha256` (huellas de archivos) y `mustChangePassword`
 * (un sí/no que dice si hay que cambiar la contraseña, no la contraseña).
 */
const SENSITIVE_KEY = /password|passwd|hash|token|secret|cookie|authorization|credential/i;
const ALLOWED_KEYS = new Set(['previewHash', 'fileSha256', 'mustChangePassword']);

export function sanitizeAuditDetails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeAuditDetails);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key) && !ALLOWED_KEYS.has(key)) continue;
      out[key] = sanitizeAuditDetails(inner);
    }
    return out;
  }
  return value;
}

type ListRow = Prisma.AuditLogGetPayload<{ select: typeof LIST_SELECT }>;

function toListItem(row: ListRow, hasDetails: boolean): AuditLogListItem {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    channel: row.channel,
    ipAddress: row.ipAddress,
    user: row.user,
    hasDetails,
  };
}

function buildWhere(query: AuditLogListQuery): Prisma.AuditLogWhereInput {
  return {
    // Día CALENDARIO de Buenos Aires (no de trabajo), con los dos extremos incluidos.
    ...createdAtDayRange(query.from, query.to),
    ...(query.userId !== undefined ? { userId: query.userId } : {}),
    ...(query.action !== undefined ? { action: query.action } : {}),
    ...(query.channel !== undefined ? { channel: query.channel } : {}),
    ...(query.entityType !== undefined ? { entityType: query.entityType } : {}),
    // Comparación EXACTA con el texto guardado: "1532" no encuentra "15320".
    ...(query.entityId !== undefined ? { entityId: query.entityId } : {}),
  };
}

/** `details` real: algo guardado que no es `{}` (el valor por defecto de `writeAudit`). */
const HAS_DETAILS: Prisma.AuditLogWhereInput = {
  AND: [{ details: { not: Prisma.DbNull } }, { details: { not: {} } }],
};

export async function listAuditLogs(
  ctx: AppContext,
  query: AuditLogListQuery,
  timeoutMs?: number,
): Promise<AuditLogListResponse> {
  const where = buildWhere(query);
  const result = await runReadOnly(
    ctx,
    async (tx) => {
      // Una consulta por vez: dentro de una transacción comparten la misma conexión.
      const rows = await tx.auditLog.findMany({
        where,
        select: LIST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      const total = await tx.auditLog.count({ where });
      // Qué registros tienen detalle, sin traer el JSON (pueden ser muy grandes, como PRODUCT_IMPORT).
      const withDetails =
        rows.length === 0
          ? []
          : await tx.auditLog.findMany({
              where: { id: { in: rows.map((r) => r.id) }, ...HAS_DETAILS },
              select: { id: true },
            });
      return { rows, total, withDetails: new Set(withDetails.map((r) => r.id)) };
    },
    timeoutMs,
  );
  return parseResponse(AuditLogListResponseSchema, {
    items: result.rows.map((r) => toListItem(r, result.withDetails.has(r.id))),
    page: query.page,
    pageSize: query.pageSize,
    total: result.total,
  });
}

export async function getAuditLog(ctx: AppContext, id: number): Promise<AuditLogDetail> {
  const row = await runReadOnly(ctx, (tx) =>
    tx.auditLog.findUnique({ where: { id }, select: { ...LIST_SELECT, details: true } }),
  );
  if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'El registro no existe.');
  const { details, ...rest } = row;
  const clean = details === null ? null : sanitizeAuditDetails(details);
  const asObject =
    clean !== null && typeof clean === 'object' && !Array.isArray(clean)
      ? (clean as Record<string, unknown>)
      : clean === null
        ? null
        : { value: clean };
  const hasDetails = asObject !== null && Object.keys(details as object).length > 0;
  return parseResponse(AuditLogDetailSchema, {
    ...toListItem(rest, hasDetails),
    details: asObject,
  });
}
