// Nombre de los archivos de copia (ADR 006 6.3): `kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.age` (un .dump cifrado con `age`), con la hora de Buenos Aires.
// SOLO los archivos que cumplen la expresión exacta son copias válidas: la fecha de la última copia sale del nombre y
// la limpieza nunca toca otra cosa (ni `.partial`, ni "Copia de ...", ni lo que alguien haya dejado en la carpeta).
import {
  BACKUP_REASON_FILE_TAGS,
  BACKUP_REASONS,
  toBuenosAiresWallClock,
  type BackupReason,
} from '@kiosco/shared';

export const BACKUP_FILE_PATTERN =
  /^kiosco_(\d{8})-(\d{6})_(cierre|arranque|control|manual)\.dump\.age$/;

const TAG_TO_REASON = Object.fromEntries(
  BACKUP_REASONS.map((r) => [BACKUP_REASON_FILE_TAGS[r], r]),
) as Record<string, BackupReason>;

const two = (n: number) => String(n).padStart(2, '0');

/** Hora de Buenos Aires de un instante, con segundos: la parte de la fecha y la de la hora del nombre. */
function wallParts(instant: Date): { date: string; time: string } {
  const w = toBuenosAiresWallClock(instant);
  // Los segundos no vienen en el reloj de pared compartido: son los mismos en todas las zonas (minutos enteros de offset).
  const seconds = instant.getUTCSeconds();
  return {
    date: `${w.year}${two(w.month)}${two(w.day)}`,
    time: `${two(w.hour)}${two(w.minute)}${two(seconds)}`,
  };
}

/** `kiosco_20261206-213512_cierre.dump.age` para el instante dado. */
export function formatBackupFileName(instant: Date, reason: BackupReason): string {
  const { date, time } = wallParts(instant);
  return `kiosco_${date}-${time}_${BACKUP_REASON_FILE_TAGS[reason]}.dump.age`;
}

/** Nombre del volcado en claro (temporal) de una copia: el mismo sin el `.age` final. */
export function plainDumpName(backupName: string): string {
  return backupName.replace(/\.age$/, '');
}

export interface ParsedBackupName {
  fileName: string;
  /** `YYYY-MM-DD` (día de calendario de Buenos Aires, el del nombre). */
  date: string;
  /** `HHMMSS`. */
  time: string;
  reason: BackupReason;
  /** El instante real (la hora del nombre está en Buenos Aires, UTC-03:00 todo el año). */
  createdAt: Date;
  /** Para ordenar de más vieja a más nueva. */
  sortKey: string;
}

/** Interpreta un nombre; `null` si no es una copia válida (incluye fechas que no existen). */
export function parseBackupFileName(fileName: string): ParsedBackupName | null {
  const m = BACKUP_FILE_PATTERN.exec(fileName);
  if (!m) return null;
  const [, d, t, tag] = m as unknown as [string, string, string, string];
  const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const createdAt = new Date(
    `${date}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}.000-03:00`,
  );
  if (Number.isNaN(createdAt.getTime())) return null;
  // `new Date` corrige "31 de noviembre"; se compara para descartar fechas imposibles.
  const back = wallParts(createdAt);
  if (back.date !== d || back.time !== t) return null;
  const reason = TAG_TO_REASON[tag];
  if (!reason) return null;
  return { fileName, date, time: t, reason, createdAt, sortKey: `${d}${t}` };
}

/** Fecha de calendario de Buenos Aires de un instante (`YYYY-MM-DD`). */
export function buenosAiresDate(instant: Date): string {
  const { date } = wallParts(instant);
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
}

/** Cantidad de días de calendario entre dos fechas `YYYY-MM-DD` (`a - b`). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}
