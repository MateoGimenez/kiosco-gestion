// Textos de las copias de seguridad (docs/api/copias-y-auditoria.md 2.2 y 5). Nunca se muestra el código técnico.
import {
  formatDateTime,
  toBuenosAiresWallClock,
  type BackupErrorCode,
  type BackupStatus,
} from '@kiosco/shared';

const two = (n: number) => String(n).padStart(2, '0');

function dayKey(date: Date): string {
  const w = toBuenosAiresWallClock(date);
  return `${w.year}-${two(w.month)}-${two(w.day)}`;
}

/** "hoy 21:35", "ayer 08:10" o "04/12/2026, 21:35". */
export function whenText(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const w = toBuenosAiresWallClock(date);
  const time = `${two(w.hour)}:${two(w.minute)}`;
  if (dayKey(date) === dayKey(now)) return `hoy ${time}`;
  if (dayKey(date) === dayKey(new Date(now.getTime() - 86_400_000))) return `ayer ${time}`;
  return formatDateTime(iso);
}

/** Solo la hora, "21:35". */
export function hourText(iso: string): string {
  const w = toBuenosAiresWallClock(new Date(iso));
  return `${two(w.hour)}:${two(w.minute)}`;
}

/** Qué pasó, en palabras simples, según el código del último intento fallido. */
export const BACKUP_ERROR_HINTS: Record<BackupErrorCode, string> = {
  BACKUP_DISABLED: 'Las copias no están activadas en esta instalación.',
  BACKUP_CONFIG_INVALID: 'La configuración de las copias no es válida.',
  BACKUP_DIR_NOT_WRITABLE: 'No se puede escribir en la carpeta de copias.',
  BACKUP_TOOL_NOT_FOUND: 'Falta una herramienta de PostgreSQL en la PC.',
  BACKUP_TOOL_VERSION: 'La herramienta de copias es más vieja que la base de datos.',
  BACKUP_DISK_FULL: 'Queda poco espacio en el disco.',
  BACKUP_DUMP_FAILED: 'La base de datos no pudo copiarse.',
  BACKUP_VERIFY_FAILED: 'La copia se hizo, pero no se pudo comprobar que esté bien.',
  BACKUP_TIMEOUT: 'La copia tardó demasiado y se cortó.',
  BACKUP_ATTACHMENTS_FAILED: 'La base se copió, pero faltaron algunos archivos adjuntos.',
  BACKUP_INTERRUPTED: 'La copia se interrumpió (se apagó el sistema).',
};

/** Tamaño legible: "30 MB", "1,2 GB". */
export function sizeText(bytes: number): string {
  const fmt = (n: number) =>
    new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(n);
  if (bytes >= 1024 ** 3) return `${fmt(bytes / 1024 ** 3)} GB`;
  if (bytes >= 1024 ** 2) return `${fmt(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${fmt(bytes / 1024)} KB`;
  return `${fmt(bytes)} bytes`;
}

export interface BackupAlert {
  tone: 'bad' | 'warn';
  text: string;
}

/** Aviso general para encargado y dueño; `null` si no hay nada que avisar (OK y "haciendo una copia"). */
export function backupAlert(status: BackupStatus): BackupAlert | null {
  switch (status.state) {
    case 'NOT_CONFIGURED':
      return {
        tone: 'bad',
        text: 'Las copias de seguridad no están funcionando. Avisale a quien instaló el sistema.',
      };
    case 'FAILED':
      return {
        tone: 'bad',
        text: `La última copia de seguridad falló${
          status.lastAttempt ? ` (${whenText(status.lastAttempt.finishedAt)})` : ''
        }. Avisale a quien instaló el sistema.`,
      };
    case 'STALE':
      return { tone: 'warn', text: `La última copia tiene más de ${status.maxAgeHours} horas.` };
    default:
      return null;
  }
}
