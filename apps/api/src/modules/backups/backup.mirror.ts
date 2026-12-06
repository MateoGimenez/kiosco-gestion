// Espejo incremental de los adjuntos (ADR 006 6.1): cada archivo de UPLOADS_DIR que todavía no está en
// `BACKUP_DIR\adjuntos\` se copia ahí (a un `.tmp` abierto con `wx` y renombrado). Los que ya están NO se vuelven a
// copiar (los adjuntos nunca cambian: nombre al azar, sin edición, ADR 005). Los que ya no están en UPLOADS_DIR (se
// borraron con H-54 b) se MUEVEN a `adjuntos-borrados\AAAA-MM-DD\`; esas carpetas se borran a los 30 días.
import {
  copyFile as fsCopyFile,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  unlink,
  utimes,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import { STORED_NAME_PATTERN } from '../purchases/attachments.storage';
import { selectDeletedAttachmentDirsToDelete } from './backup.retention';

export const MIRROR_DIR = 'adjuntos';
export const MIRROR_DELETED_DIR = 'adjuntos-borrados';
const TMP_SUFFIX = '.tmp';

/** Operaciones de disco que se pueden reemplazar en los tests (simular un archivo que no se puede leer). */
export interface MirrorFs {
  copyFile: typeof fsCopyFile;
}

export interface MirrorResult {
  copied: number;
  moved: number;
  failed: number;
  fileCount: number;
  totalBytes: number;
  deletedKeptCount: number;
  deletedDirsRemoved: number;
}

async function listNames(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

/** Cuántos archivos hay en el espejo y cuánto pesan (para la pantalla). */
export async function mirrorStats(
  root: string,
): Promise<{ fileCount: number; totalBytes: number; deletedKeptCount: number }> {
  const names = (await listNames(join(root, MIRROR_DIR))).filter((n) =>
    STORED_NAME_PATTERN.test(n),
  );
  let totalBytes = 0;
  for (const name of names) {
    try {
      totalBytes += (await stat(join(root, MIRROR_DIR, name))).size;
    } catch {
      /* se borró mientras se contaba */
    }
  }
  let deletedKeptCount = 0;
  for (const dir of await listNames(join(root, MIRROR_DELETED_DIR))) {
    deletedKeptCount += (await listNames(join(root, MIRROR_DELETED_DIR, dir))).length;
  }
  return { fileCount: names.length, totalBytes, deletedKeptCount };
}

/**
 * Sincroniza `root\adjuntos` con `uploadsDir`. Nunca lanza por un archivo: los que fallan se cuentan en `failed`
 * (y la copia termina con BACKUP_ATTACHMENTS_FAILED, sin correr la retención).
 */
export async function mirrorAttachments(
  uploadsDir: string,
  root: string,
  today: string,
  now: Date,
  logger: Logger,
  fs: MirrorFs = { copyFile: fsCopyFile },
): Promise<MirrorResult> {
  const mirrorDir = join(root, MIRROR_DIR);
  await mkdir(mirrorDir, { recursive: true });
  const result: MirrorResult = {
    copied: 0,
    moved: 0,
    failed: 0,
    fileCount: 0,
    totalBytes: 0,
    deletedKeptCount: 0,
    deletedDirsRemoved: 0,
  };

  const source = (await listNames(uploadsDir)).filter((n) => STORED_NAME_PATTERN.test(n));
  const sourceSet = new Set(source);
  const mirrored = await listNames(mirrorDir);

  // Restos de una copia cortada (temporales): se borran, el siguiente intento los vuelve a hacer.
  for (const name of mirrored) {
    if (name.endsWith(TMP_SUFFIX)) await unlink(join(mirrorDir, name)).catch(() => undefined);
  }
  const mirroredSet = new Set(mirrored.filter((n) => STORED_NAME_PATTERN.test(n)));

  // 1) Lo que falta en el espejo.
  for (const name of source) {
    const from = join(uploadsDir, name);
    const to = join(mirrorDir, name);
    try {
      const info = await stat(from);
      if (mirroredSet.has(name)) {
        const existing = await stat(to).catch(() => null);
        if (existing && existing.size === info.size) continue; // ya está: no se vuelve a copiar
      }
      const tmp = `${to}${TMP_SUFFIX}`;
      // COPYFILE_EXCL = abrir con `wx`: si quedó un temporal de otro proceso, falla en vez de pisarlo.
      await unlink(tmp).catch(() => undefined);
      await fs.copyFile(from, tmp, constants.COPYFILE_EXCL);
      // Se conserva la fecha de modificación del original.
      await utimes(tmp, info.atime, info.mtime).catch(() => undefined);
      await rename(tmp, to);
      result.copied += 1;
    } catch (err) {
      result.failed += 1;
      logger.error({ err, file: name }, 'No se pudo copiar un adjunto al espejo');
      await unlink(`${to}${TMP_SUFFIX}`).catch(() => undefined);
    }
  }

  // 2) Lo que ya no está en UPLOADS_DIR (borrado en el sistema): se mueve a `adjuntos-borrados\<hoy>\`.
  const gone = [...mirroredSet].filter((n) => !sourceSet.has(n));
  if (gone.length > 0) {
    const deletedDir = join(root, MIRROR_DELETED_DIR, today);
    await mkdir(deletedDir, { recursive: true });
    for (const name of gone) {
      try {
        await rename(join(mirrorDir, name), join(deletedDir, name));
        result.moved += 1;
      } catch (err) {
        result.failed += 1;
        logger.error({ err, file: name }, 'No se pudo mover un adjunto borrado');
      }
    }
  }

  // 3) Las carpetas de borrados de hoy-30 o antes se van.
  const deletedRoot = join(root, MIRROR_DELETED_DIR);
  for (const dir of selectDeletedAttachmentDirsToDelete(await listNames(deletedRoot), now)) {
    await rm(join(deletedRoot, dir), { recursive: true, force: true });
    result.deletedDirsRemoved += 1;
  }

  const stats = await mirrorStats(root);
  result.fileCount = stats.fileCount;
  result.totalBytes = stats.totalBytes;
  result.deletedKeptCount = stats.deletedKeptCount;
  return result;
}
