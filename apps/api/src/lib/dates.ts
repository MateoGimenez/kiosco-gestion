// Fechas sin hora (día de trabajo) y su relación con las columnas `date` de la base.
import { getBusinessDate } from '@kiosco/shared';

/** `YYYY-MM-DD` -> Date a medianoche UTC (así Prisma guarda el mismo día en una columna `date`). */
export function dateOnlyToDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Columna `date` de Prisma -> `YYYY-MM-DD`. */
export function dateToDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Fecha calendario de hoy en Buenos Aires (`YYYY-MM-DD`), SIN hora de corte: es la que se usa para
 * "no futura" en facturas, pagos y saldos (H-61), a diferencia del día de trabajo de la caja.
 */
export function todayInBuenosAires(now = new Date()): string {
  return getBusinessDate(now, 0);
}

const BUENOS_AIRES_OFFSET = '-03:00'; // Argentina no usa horario de verano.

/**
 * Filtro `createdAt` para un rango de días CALENDARIO de Buenos Aires, ambos incluidos
 * (`from` desde las 00:00 y `to` hasta el fin de ese día). Sin ninguno de los dos, no filtra.
 */
export function createdAtDayRange(
  from?: string,
  to?: string,
): { createdAt?: { gte?: Date; lt?: Date } } {
  if (!from && !to) return {};
  const start = (day: string) => new Date(`${day}T00:00:00.000${BUENOS_AIRES_OFFSET}`);
  return {
    createdAt: {
      ...(from ? { gte: start(from) } : {}),
      ...(to ? { lt: new Date(start(to).getTime() + 86_400_000) } : {}),
    },
  };
}
