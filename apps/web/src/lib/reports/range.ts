// Fechas del filtro de los reportes por período (docs/api/reportes.md 2.1 y 13 punto 2).
import {
  REPORT_RANGE_ORDER_MESSAGE,
  SalesReportQuerySchema,
  toBuenosAiresWallClock,
} from '@kiosco/shared';

export const RANGE_SHORTCUTS = ['today', 'yesterday', 'week', 'month', 'previousMonth'] as const;
export type RangeShortcut = (typeof RANGE_SHORTCUTS)[number];

export const RANGE_SHORTCUT_LABELS: Record<RangeShortcut, string> = {
  today: 'Hoy',
  yesterday: 'Ayer',
  week: 'Esta semana',
  month: 'Este mes',
  previousMonth: 'Mes anterior',
};

const DAY_MS = 86_400_000;
const two = (n: number) => String(n).padStart(2, '0');

function parse(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}
function format(date: Date): string {
  return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
}

/** Suma (o resta) días a un "YYYY-MM-DD", sin zonas horarias. */
export function addDays(date: string, days: number): string {
  return format(new Date(parse(date).getTime() + days * DAY_MS));
}

/** Desde y hasta de cada atajo, tomando como "hoy" el día de trabajo actual. */
export function shortcutRange(
  shortcut: RangeShortcut,
  today: string,
): { from: string; to: string } {
  const base = parse(today);
  switch (shortcut) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const day = addDays(today, -1);
      return { from: day, to: day };
    }
    case 'week': {
      // Lunes a hoy (getUTCDay: domingo = 0).
      const sinceMonday = (base.getUTCDay() + 6) % 7;
      return { from: addDays(today, -sinceMonday), to: today };
    }
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'previousMonth': {
      const firstOfThisMonth = `${today.slice(0, 7)}-01`;
      const last = addDays(firstOfThisMonth, -1);
      return { from: `${last.slice(0, 7)}-01`, to: last };
    }
  }
}

/**
 * Controla el rango con el esquema compartido (el mismo del servidor): más de 366 días o "desde"
 * posterior a "hasta" se marcan antes de pedir. Devuelve el mensaje, o `null` si está bien.
 */
export function checkReportRange(from: string, to: string): string | null {
  if (!from || !to) return 'Elegí las dos fechas: desde y hasta.';
  const result = SalesReportQuerySchema.safeParse({ from, to });
  if (result.success) return null;
  const issue = result.error.issues.find((i) => i.path[0] === 'to') ?? result.error.issues[0];
  return issue?.message ?? REPORT_RANGE_ORDER_MESSAGE;
}

/** Hoy según el calendario de Buenos Aires (no el día de trabajo): para la deuda "a una fecha". */
export function calendarToday(now: Date = new Date()): string {
  const w = toBuenosAiresWallClock(now);
  return `${w.year}-${two(w.month)}-${two(w.day)}`;
}
