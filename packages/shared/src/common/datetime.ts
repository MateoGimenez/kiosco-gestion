// Fechas y horas en hora de Buenos Aires (ADR 002, punto 8). Se arman con `Intl`, sin depender de la
// zona del sistema operativo ni de la configuración regional del navegador o de Node.
import { DEFAULT_TIME_ZONE } from '../money/business-date';

export interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

// Crear un `Intl.DateTimeFormat` es caro (decenas de microsegundos): con 20.000 filas de Excel se reusa uno por zona.
const formatters = new Map<string, Intl.DateTimeFormat>();
function wallClockFormat(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, format);
  }
  return format;
}

/** Instante (UTC) -> reloj de pared de Buenos Aires: `2026-11-03T05:30:00.000Z` -> 03/11/2026 02:30. */
export function toBuenosAiresWallClock(
  instant: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): WallClock {
  if (Number.isNaN(instant.getTime())) throw new RangeError('La fecha no es válida.');
  const parts = wallClockFormat(timeZone).formatToParts(instant);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

const two = (n: number): string => String(n).padStart(2, '0');

/** "18/11/2026, 10:30" a partir de una fecha ISO en UTC (hora de Buenos Aires, 24 h). */
export function formatDateTime(iso: string): string {
  const w = toBuenosAiresWallClock(new Date(iso));
  return `${two(w.day)}/${two(w.month)}/${w.year}, ${two(w.hour)}:${two(w.minute)}`;
}

/** "2026-11-02" -> "02/11/2026" (un día de trabajo o una fecha de comprobante, sin zona horaria). */
export function formatDateOnly(value: string): string {
  const [y, m, d] = value.split('-');
  return `${d}/${m}/${y}`;
}
