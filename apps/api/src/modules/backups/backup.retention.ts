// Retención H-18 b (ADR 006 6.4), como FUNCIONES PURAS (sin leer el disco) para probarlas con fechas concretas.
//  - Fechas de hoy-6 a hoy (7 días): se guardan todas.
//  - De hoy-29 a hoy-7: se guarda la más nueva de cada día.
//  - Hoy-30 o antes: se borran.
// Protecciones contra un reloj mal puesto:
//  - nunca se borra la copia más nueva;
//  - si la más nueva es de más de 1 día en el futuro, NO se borra nada y se avisa (`clockWarning`);
//  - nunca quedan menos de 7 copias en total (si la regla dejaría menos, se conservan las más nuevas de las que iba a
//    borrar). Esa regla solo corre cuando la copia más nueva es "de hoy" (hoy ± 1 día), o sea, justo después de escribir
//    una copia nueva, que es el único momento en que se aplica la retención; ver la nota sobre el caso 3 del contrato.
import { BACKUP_KEEP_ALL_DAYS, BACKUP_KEEP_DAILY_DAYS, BACKUP_MIN_COPIES } from '@kiosco/shared';
import {
  buenosAiresDate,
  daysBetween,
  parseBackupFileName,
  type ParsedBackupName,
} from './backup.naming';

export interface RetentionResult {
  /** Nombres de archivo a borrar (solo copias válidas). */
  toDelete: string[];
  /** La copia más nueva es del futuro: no se borró nada. */
  clockWarning: boolean;
}

/** `files`: nombres de lo que hay en `bases\` (se ignora todo lo que no sea una copia válida). `now`: el instante actual. */
export function selectBackupsToDelete(files: readonly string[], now: Date): RetentionResult {
  const valid = files
    .map(parseBackupFileName)
    .filter((p): p is ParsedBackupName => p !== null)
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  if (valid.length === 0) return { toDelete: [], clockWarning: false };

  const today = buenosAiresDate(now);
  const newest = valid[valid.length - 1]!;
  const newestAge = daysBetween(today, newest.date); // negativo = del futuro

  if (newestAge < -1) return { toDelete: [], clockWarning: true };

  // Más nueva de cada fecha.
  const newestOfDate = new Map<string, string>();
  for (const f of valid) newestOfDate.set(f.date, f.fileName); // `valid` está de más vieja a más nueva

  const doomed: ParsedBackupName[] = [];
  const kept: ParsedBackupName[] = [];
  for (const f of valid) {
    const age = daysBetween(today, f.date);
    let keep: boolean;
    if (age < BACKUP_KEEP_ALL_DAYS) keep = true;
    else if (age < BACKUP_KEEP_DAILY_DAYS) keep = newestOfDate.get(f.date) === f.fileName;
    else keep = false;
    if (f.fileName === newest.fileName) keep = true;
    (keep ? kept : doomed).push(f);
  }

  // Piso de copias: solo justo después de escribir una copia nueva (la más nueva es de hoy, ±1 día).
  if (newestAge <= 1 && kept.length < BACKUP_MIN_COPIES) {
    // Se rescatan las más nuevas de las que iban a borrarse.
    const rescue = [...doomed].reverse().slice(0, BACKUP_MIN_COPIES - kept.length);
    const rescued = new Set(rescue.map((f) => f.fileName));
    return {
      toDelete: doomed.filter((f) => !rescued.has(f.fileName)).map((f) => f.fileName),
      clockWarning: false,
    };
  }
  return { toDelete: doomed.map((f) => f.fileName), clockWarning: false };
}

/** Carpetas `adjuntos-borrados\AAAA-MM-DD` de hoy-30 o antes: se borran (ADR 006 6.4 punto 6). */
export function selectDeletedAttachmentDirsToDelete(
  dirNames: readonly string[],
  now: Date,
): string[] {
  const today = buenosAiresDate(now);
  return dirNames.filter(
    (name) =>
      /^\d{4}-\d{2}-\d{2}$/.test(name) && daysBetween(today, name) >= BACKUP_KEEP_DAILY_DAYS,
  );
}

/** ¿La copia más nueva tiene más de `maxAgeHours`? (o no hay ninguna). */
export function isBackupStale(
  newestCreatedAt: Date | null,
  now: Date,
  maxAgeHours: number,
): boolean {
  if (!newestCreatedAt) return true;
  return now.getTime() - newestCreatedAt.getTime() > maxAgeHours * 3_600_000;
}
