// Validación y lectura de las carpetas de copias (docs/api/primer-uso.md sección 5 y 4.6).
import { access, lstat, mkdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path';
import { ERROR_CODES } from '@kiosco/shared';
import { AppError } from '../../errors';

export type FolderField = 'backupDir' | 'backupExtraDir';
export type FolderReason =
  | 'NOT_ABSOLUTE'
  | 'FORBIDDEN_LOCATION'
  | 'SAME_AS_MAIN'
  | 'DIFFERENT_DRIVE'
  | 'IS_LINK'
  | 'NOT_WRITABLE';

export interface FolderCheckDeps {
  /** Carpeta de copias de la instalación (BACKUP_DIR), si no se pide otra. */
  envDir: string | null;
  tmpDir: string | null;
  uploadsDir: string;
  /** Unidad de una ruta (por defecto, la raíz: en Windows, la letra). Los tests la reemplazan. */
  volumeOf?: (path: string) => string;
}

const defaultVolumeOf = (path: string) => parsePath(path).root.toLowerCase();

function invalid(field: FolderField, reason: FolderReason): AppError {
  return new AppError(
    422,
    ERROR_CODES.BACKUP_FOLDER_INVALID,
    'Esa carpeta no se puede usar para las copias.',
    { field, reason },
  );
}

/** Carpetas del sistema donde nunca van las copias (siempre se comparan sin distinguir mayúsculas). */
const FORBIDDEN_PREFIXES = ['c:\\windows', 'c:\\program files', 'c:\\programdata'];
const APPDATA = /^[a-z]:\\users\\[^\\]+\\appdata(\\|$)/;

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function sameOrInside(a: string, b: string): boolean {
  return isInside(a, b) || isInside(b, a);
}

/** Pone la ruta en una forma comparable (absoluta, sin `..`; en Windows, en minúsculas). */
function canonical(path: string): string {
  const abs = resolve(path);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

function isForbidden(path: string, deps: FolderCheckDeps): boolean {
  const abs = resolve(path);
  const lower = abs.toLowerCase().replaceAll('/', '\\');
  if (abs === parsePath(abs).root) return true; // la raíz de la unidad
  if (
    FORBIDDEN_PREFIXES.some(
      (p) =>
        lower === p ||
        lower.startsWith(`${p}\\`) ||
        (p === 'c:\\program files' && lower.startsWith(p)),
    )
  ) {
    return true;
  }
  if (APPDATA.test(lower)) return true;
  const c = canonical(abs);
  if (isInside(c, canonical(deps.uploadsDir))) return true;
  if (deps.tmpDir && isInside(c, canonical(deps.tmpDir))) return true;
  return false;
}

/** Ningún tramo de la ruta que ya existe puede ser un enlace o junction. */
async function hasLink(path: string): Promise<boolean> {
  const abs = resolve(path);
  const { root } = parsePath(abs);
  const parts = relative(root, abs).split(sep).filter(Boolean);
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) return true;
    } catch {
      return false; // desde acá no existe: nada más que mirar
    }
  }
  return false;
}

async function writable(path: string): Promise<boolean> {
  const probe = join(path, `.prueba-${process.pid}-${Date.now()}.tmp`);
  try {
    await mkdir(path, { recursive: true });
    await writeFile(probe, 'ok');
    await unlink(probe);
    return true;
  } catch {
    return false;
  }
}

/** ¿La unidad de la carpeta está conectada ahora? (el pendrive puede no estar). */
export async function isDriveConnected(path: string): Promise<boolean> {
  try {
    await access(parsePath(resolve(path)).root);
    return true;
  } catch {
    return false;
  }
}

/**
 * Revisa las carpetas en el orden del contrato. Las dos son opcionales (`null` = la de la instalación / sin segunda
 * copia). Lanza `422 BACKUP_FOLDER_INVALID` con `details.field` y `details.reason`.
 */
export async function validateBackupFolders(
  input: { backupDir: string | null; backupExtraDir: string | null },
  deps: FolderCheckDeps,
): Promise<void> {
  const volumeOf = deps.volumeOf ?? defaultVolumeOf;
  const mainDir = input.backupDir ?? deps.envDir;

  const checkCommon = async (field: FolderField, path: string): Promise<void> => {
    // NOT_ABSOLUTE ya lo cubre el esquema de entrada; se repite acá por si se llama desde otro lado.
    if (!isAbsolute(path)) throw invalid(field, 'NOT_ABSOLUTE');
    if (isForbidden(path, deps)) throw invalid(field, 'FORBIDDEN_LOCATION');
  };

  if (input.backupDir !== null) {
    await checkCommon('backupDir', input.backupDir);
    if (deps.tmpDir && volumeOf(resolve(input.backupDir)) !== volumeOf(resolve(deps.tmpDir))) {
      throw invalid('backupDir', 'DIFFERENT_DRIVE');
    }
    if (await hasLink(input.backupDir)) throw invalid('backupDir', 'IS_LINK');
    if (!(await writable(resolve(input.backupDir)))) throw invalid('backupDir', 'NOT_WRITABLE');
  }
  if (input.backupExtraDir !== null) {
    const extra = input.backupExtraDir;
    await checkCommon('backupExtraDir', extra);
    if (mainDir && sameOrInside(canonical(extra), canonical(mainDir))) {
      throw invalid('backupExtraDir', 'SAME_AS_MAIN');
    }
    if (await hasLink(extra)) throw invalid('backupExtraDir', 'IS_LINK');
    // Si el pendrive no está conectado se acepta: la copia principal igual se hace.
    if ((await isDriveConnected(extra)) && !(await writable(resolve(extra)))) {
      throw invalid('backupExtraDir', 'NOT_WRITABLE');
    }
  }
}
