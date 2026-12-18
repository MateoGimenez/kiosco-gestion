// Validación y lectura de las carpetas de copias (docs/api/primer-uso.md sección 5 y 4.6).
import { realpath as realpathCallback } from 'node:fs';
import { access, lstat, stat, unlink, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path';

import { ERROR_CODES } from '@kiosco/shared';
import { AppError } from '../../errors';

/** `fs.realpath.native` (resuelve nombres cortos y mayúsculas como lo hace Windows). */
const realpathNative = promisify(realpathCallback.native);

export type FolderField = 'backupDir' | 'backupExtraDir';
export type FolderReason =
  | 'NOT_ABSOLUTE'
  | 'INVALID_NAME'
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

/**
 * ¿Se puede escribir ahí? NO crea carpetas: si no existe, se prueba en la carpeta existente más cercana (las carpetas
 * se crean recién al guardar, cuando las copias se preparan).
 */
async function writable(path: string): Promise<boolean> {
  let current = resolve(path);
  for (;;) {
    try {
      if ((await stat(current)).isDirectory()) break;
      return false; // en el camino hay un archivo
    } catch {
      const parent = dirnameOf(current);
      if (parent === current) return false;
      current = parent;
    }
  }
  const probe = join(current, `.prueba-${process.pid}-${Date.now()}.tmp`);
  try {
    await writeFile(probe, 'ok');
    await unlink(probe);
    return true;
  } catch {
    return false;
  }
}

function dirnameOf(path: string): string {
  return resolve(path, '..');
}

/**
 * Ruta real: `realpath.native` del último tramo que existe más lo que falta. Así se comparan las formas reales (mayúsculas,
 * nombres cortos 8.3, unidades con `subst`) y no lo que escribió la persona.
 */
export async function realPath(path: string): Promise<string> {
  const abs = resolve(path);
  const rest: string[] = [];
  let current = abs;
  for (;;) {
    try {
      const real = await realpathNative(current);
      return rest.length ? join(real, ...rest.reverse()) : real;
    } catch {
      const parent = dirnameOf(current);
      if (parent === current) return abs;
      rest.push(current.slice(parent.length).replace(/^[\\/]+/, ''));
      current = parent;
    }
  }
}

/** Nombres de tramos que no se aceptan: con `~` (nombres cortos 8.3) o que terminan en punto o espacio. */
function hasBadSegment(path: string): boolean {
  const { root } = parsePath(resolve(path));
  const parts = relative(root, resolve(path)).split(sep).filter(Boolean);
  const raw = path
    .slice(parsePath(path).root.length)
    .split(/[\\/]+/)
    .filter(Boolean);
  return [...parts, ...raw].some((p) => p.includes('~') || /[. ]$/.test(p));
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

  const checkCommon = async (field: FolderField, path: string): Promise<string> => {
    // NOT_ABSOLUTE ya lo cubre el esquema de entrada; se repite acá por si se llama desde otro lado.
    if (!isAbsolute(path)) throw invalid(field, 'NOT_ABSOLUTE');
    if (hasBadSegment(path)) throw invalid(field, 'INVALID_NAME');
    const real = await realPath(path);
    if (isForbidden(path, deps) || isForbidden(real, deps)) {
      throw invalid(field, 'FORBIDDEN_LOCATION');
    }
    return real;
  };

  if (input.backupDir !== null) {
    const real = await checkCommon('backupDir', input.backupDir);
    if (deps.tmpDir && volumeOf(real) !== volumeOf(await realPath(deps.tmpDir))) {
      throw invalid('backupDir', 'DIFFERENT_DRIVE');
    }
    if (await hasLink(input.backupDir)) throw invalid('backupDir', 'IS_LINK');
    if (!(await writable(input.backupDir))) throw invalid('backupDir', 'NOT_WRITABLE');
  }
  if (input.backupExtraDir !== null) {
    const extra = input.backupExtraDir;
    const realExtra = await checkCommon('backupExtraDir', extra);
    if (mainDir && sameOrInside(canonical(realExtra), canonical(await realPath(mainDir)))) {
      throw invalid('backupExtraDir', 'SAME_AS_MAIN');
    }
    if (await hasLink(extra)) throw invalid('backupExtraDir', 'IS_LINK');
    // Si el pendrive no está conectado se acepta: la copia principal igual se hace.
    if ((await isDriveConnected(extra)) && !(await writable(extra))) {
      throw invalid('backupExtraDir', 'NOT_WRITABLE');
    }
  }
}
