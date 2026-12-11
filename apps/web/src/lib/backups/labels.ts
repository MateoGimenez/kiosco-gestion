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
  BACKUP_KEY_MISSING: 'Las copias no se están haciendo: falta configurar la clave para cifrarlas.',
  BACKUP_KEY_INVALID: 'Las copias no se están haciendo: la clave para cifrarlas no es válida.',
  BACKUP_ENCRYPT_FAILED: 'La copia se hizo, pero no se pudo cifrar, así que no se guardó.',
  BACKUP_DISK_FULL: 'Queda poco espacio en el disco.',
  BACKUP_DUMP_FAILED: 'La base de datos no pudo copiarse.',
  BACKUP_VERIFY_FAILED: 'La copia se hizo, pero no se pudo comprobar que esté bien.',
  BACKUP_TIMEOUT: 'La copia tardó demasiado y se cortó.',
  BACKUP_ATTACHMENTS_FAILED: 'La base se copió, pero faltaron algunos archivos adjuntos.',
  BACKUP_INTERRUPTED: 'La copia se interrumpió (se apagó el sistema).',
};

/** Tamaño legible: "30 MB", "1,2 GB". */
export function sizeText(bytes: number): string {
  const fmt = (n: number) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 }).format(n);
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
      if (status.errorCode === 'BACKUP_KEY_MISSING' || status.errorCode === 'BACKUP_KEY_INVALID') {
        return {
          tone: 'bad',
          text: 'Las copias de seguridad están frenadas: falta la clave para cifrarlas (o no es válida). No se está guardando ninguna copia. Avisale a quien instaló el sistema.',
        };
      }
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

/** Aviso H-87 a, solo para el dueño: hace más de un mes que no se prueba restaurar una copia. */
export const RESTORE_TEST_DUE_TEXT =
  'Hace más de un mes que no se prueba restaurar una copia. Hacé la prueba con tu clave: está explicado en el manual.';

export const ENCRYPTION_TEXT =
  'Las copias se guardan cifradas. Solo se pueden abrir con la clave privada que guarda el dueño fuera de la PC. Si se pierden las dos copias de esa clave, ninguna copia se puede abrir.';

export const KEY_MISSING_TEXT = 'Falta la clave para cifrar: no se están haciendo copias.';

export const KEY_CHECK_TEXT = 'Tiene que coincidir con la anotada en la hoja de la clave.';

export const KEY_SECOND_COPY_TEXT =
  'Cada 6 meses, hacé la prueba con la segunda copia de la clave (la que está en el otro lugar).';

export const RESTORE_HOWTO_TEXT = 'Cómo hacer la prueba: manual de instalación, guía 10.';

/** "05/12/2026 · salió bien", "… · falló: avisale a quien instaló el sistema" o "Nunca se probó". */
export function restoreTestText(test: BackupStatus['lastRestoreTest']): string {
  if (!test) return 'Nunca se probó';
  const date = formatDateTime(test.at).split(',')[0];
  return test.result === 'OK'
    ? `${date} · salió bien`
    : `${date} · falló: avisale a quien instaló el sistema`;
}
