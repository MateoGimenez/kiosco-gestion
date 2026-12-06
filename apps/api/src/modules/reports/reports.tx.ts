// Transacción de solo lectura de los reportes (ADR 008, punto 1): todo lo de una respuesta sale de la
// misma "foto" de la base (REPEATABLE READ), no puede escribir nada y se corta a los 15 segundos.
import { ERROR_CODES, type ReportKind, type ReportMeta } from '@kiosco/shared';
import { getBusinessDate } from '@kiosco/shared';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { type Tx } from '../../lib/db';
import { minutesToCutoff } from '../settings/settings.service';

/** Tiempo máximo de cada consulta (ADR 008). Es una constante del código, no una variable del .env. */
export const REPORT_STATEMENT_TIMEOUT_MS = 15_000;

/** Lo que reciben las funciones de servicio de cada reporte. */
export interface ReportContext {
  db: Tx;
  /** Nombre del negocio (para el encabezado del Excel). */
  storeName: string;
  /** Hora de corte actual, en minutos. */
  cutoffMinutes: number;
  now: Date;
  /** `meta` de la respuesta de este reporte. */
  meta: ReportMeta;
}

export interface ReportScope {
  from?: string | undefined;
  to?: string | undefined;
  asOf?: string | undefined;
}

/** PostgreSQL cortó la consulta por `statement_timeout` (SQLSTATE 57014). */
export function isStatementTimeout(err: unknown): boolean {
  const e = err as {
    code?: string;
    message?: string;
    meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
  } | null;
  if (!e) return false;
  if (e.code === '57014' || e.meta?.driverAdapterError?.cause?.originalCode === '57014')
    return true;
  return /statement timeout|canceling statement/i.test(e.message ?? '');
}

/**
 * Corre `fn` dentro de una transacción de solo lectura con tiempo máximo. Si la consulta tarda más,
 * responde 503 REPORT_TIMEOUT. `timeoutMs` solo se cambia en los tests.
 */
export async function runReadOnly<T>(
  ctx: AppContext,
  fn: (tx: Tx) => Promise<T>,
  timeoutMs: number = REPORT_STATEMENT_TIMEOUT_MS,
): Promise<T> {
  try {
    return await ctx.prisma.$transaction(
      async (tx) => {
        // Primero lo que cambia el modo de la transacción (antes de cualquier consulta).
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        // `SET` no admite parámetros: `set_config` sí (el tercer argumento `true` = solo esta transacción).
        await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(timeoutMs)}, true)`;
        return fn(tx);
      },
      {
        isolationLevel: 'RepeatableRead',
        // El límite de Prisma tiene que ser MAYOR que el de PostgreSQL: así el que corta es la base.
        timeout: timeoutMs + 10_000,
        maxWait: 10_000,
      },
    );
  } catch (err) {
    if (isStatementTimeout(err)) {
      throw new AppError(
        503,
        ERROR_CODES.REPORT_TIMEOUT,
        'El reporte tardó demasiado. Probá con un rango más corto.',
      );
    }
    throw err;
  }
}

/** Arma el contexto de un reporte (lee la configuración dentro de la misma transacción). */
export async function runReport<T>(
  ctx: AppContext,
  kind: ReportKind,
  scope: ReportScope,
  fn: (rc: ReportContext) => Promise<T>,
  timeoutMs?: number,
): Promise<T> {
  return runReadOnly(
    ctx,
    async (db) => {
      const setting = await db.setting.findUnique({
        where: { id: 1 },
        select: { storeName: true, businessDayCutoffMinutes: true },
      });
      if (!setting) throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Falta la configuración.');
      const now = new Date();
      const meta: ReportMeta = {
        report: kind,
        from: scope.from ?? null,
        to: scope.to ?? null,
        asOf: scope.asOf ?? null,
        generatedAt: now.toISOString(),
        currentBusinessDate: getBusinessDate(now, setting.businessDayCutoffMinutes),
        businessDayCutoff: minutesToCutoff(setting.businessDayCutoffMinutes),
      };
      return fn({
        db,
        storeName: setting.storeName,
        cutoffMinutes: setting.businessDayCutoffMinutes,
        now,
        meta,
      });
    },
    timeoutMs,
  );
}
