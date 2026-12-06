// Rango de días de trabajo de los reportes por período (docs/api/reportes.md, 2.1).
import { z } from 'zod';
import { DateOnlySchema } from '../common/schemas';
import { MAX_REPORT_RANGE_DAYS } from './constants';

/** Se mezcla en las queries de los reportes por período. */
export const ReportRangeShape = {
  from: DateOnlySchema,
  to: DateOnlySchema,
};

const DAY_MS = 86_400_000;

/** Días de trabajo del rango, con los dos extremos: 2026-11-02 a 2026-11-03 son 2. */
export function reportRangeDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  return Math.round((end - start) / DAY_MS) + 1;
}

export const REPORT_RANGE_TOO_LONG_MESSAGE = `El rango puede ser de hasta ${MAX_REPORT_RANGE_DAYS} días. Elegí fechas más cercanas o exportá por partes.`;
export const REPORT_RANGE_ORDER_MESSAGE = 'La fecha final no puede ser anterior a la inicial.';

/** Controla `from <= to` y el largo máximo; el error va en `to`. Se aplica DESPUÉS de armar el objeto. */
export function withReportRange<T extends z.ZodType<{ from: string; to: string }>>(schema: T): T {
  return schema.superRefine((value, ctx) => {
    const { from, to } = value;
    // Si una de las dos fechas no es válida, ya hay un error propio de ese campo.
    if (!DateOnlySchema.safeParse(from).success || !DateOnlySchema.safeParse(to).success) return;
    if (from > to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: REPORT_RANGE_ORDER_MESSAGE });
    } else if (reportRangeDays(from, to) > MAX_REPORT_RANGE_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: REPORT_RANGE_TOO_LONG_MESSAGE });
    }
  }) as T;
}
