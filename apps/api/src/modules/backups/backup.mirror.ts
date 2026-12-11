// Espejo incremental y CIFRADO de los adjuntos (ADR 006 6.1 y 6.7.3). Cada archivo `X` de UPLOADS_DIR que todavía no
// tiene su `X.age` en `BACKUP_DIR\adjuntos\` se cifra ahí (a `X.age.tmp` en esa misma carpeta, que solo recibe datos ya
// cifrados, y renombrado). "Ya está" = existe `X.age` (no se comparan tamaños). Los que ya no están en UPLOADS_DIR
// (borrados con H-54 b) se MUEVEN, cifrados, a `adjuntos-borrados\AAAA-MM-DD\`; esas carpetas se borran a los 30 días.
// Si la clave pública cambió, se vuelve a cifrar todo (`reencrypt`). El pendrive recibe copias byte a byte de lo ya
// cifrado (`syncEncryptedMirror`): nunca se cifra ni se copia nada en claro.
import {
  copyFile as fsCopyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import { STORED_NAME_PATTERN } from '../purchases/attachments.storage';
import { selectDeletedAttachmentDirsToDelete } from './backup.retention';

export const MIRROR_DIR = 'adjuntos';
export const MIRROR_DELETED_DIR = 'adjuntos-borrados';
/** Clave pública con la que está cifrado todo el espejo (no es secreta). */
export const PUBLIC_KEY_FILE = 'CLAVE-PUBLICA.txt';
const AGE_SUFFIX = '.age';
const TMP_SUFFIX = '.age.tmp';
const ENCRYPTED_NAME_PATTERN = new RegExp(`${STORED_NAME_PATTERN.source.slice(0, -1)}\\.age$`);

/** Operaciones de disco que se pueden reemplazar en los tests (simular un archivo que no se puede cifrar o copiar). */
export interface MirrorFs {
  /** Cifra `from` hacia `to` (en producción: `age --encrypt`). */
  encryptFile: (from: string, to: string) => Promise<void>;
  /** Copia byte a byte (pendrive). */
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

/** Cuántos archivos cifrados hay en el espejo y cuánto pesan (para la pantalla). */
export async function mirrorStats(
  root: string,
): Promise<{ fileCount: number; totalBytes: number; deletedKeptCount: number }> {
  const names = (await listNames(join(root, MIRROR_DIR))).filter((n) =>
    ENCRYPTED_NAME_PATTERN.test(n),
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

/** Clave pública anotada en `root\CLAVE-PUBLICA.txt` (`null` si no hay archivo). */
export async function readPublicKeyFile(root: string): Promise<string | null> {
  try {
    const text = (await readFile(join(root, PUBLIC_KEY_FILE), 'utf8')).trim();
    return text || null;
  } catch {
    return null;
  }
}

/** Escribe `CLAVE-PUBLICA.txt` (a un temporal y renombrado). */
export async function writePublicKeyFile(root: string, recipient: string): Promise<void> {
  const tmp = join(root, `${PUBLIC_KEY_FILE}.tmp`);
  await writeFile(tmp, `${recipient}\n`, 'utf8');
  await rename(tmp, join(root, PUBLIC_KEY_FILE));
}

export interface SyncOptions {
  /** Qué hay para copiar (nombres de archivo en `sourceDir`). */
  sourceNames: string[];
  /** Nombre que tiene cada uno en el espejo (con `.age`). */
  targetName: (sourceName: string) => string;
  /** Escribe `to` a partir de `from` (cifrando o copiando). */
  transfer: (from: string, to: string) => Promise<void>;
  sourceDir: string;
  /** Raíz del espejo (`BACKUP_DIR` o `BACKUP_EXTRA_DIR`). */
  root: string;
  today: string;
  now: Date;
  logger: Logger;
  /** Reemplazar también lo que ya está (cambió la clave). */
  rewriteExisting: boolean;
}

/**
 * Sincroniza `root\adjuntos`. Nunca lanza por un archivo: los que fallan se cuentan en `failed` (y la copia termina con
 * BACKUP_ATTACHMENTS_FAILED, sin correr la retención).
 */
async function syncMirror(o: SyncOptions): Promise<MirrorResult> {
  const mirrorDir = join(o.root, MIRROR_DIR);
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
  const mirrored = await listNames(mirrorDir);
  // Restos de una copia cortada (temporales): se borran, el siguiente intento los vuelve a hacer.
  for (const name of mirrored) {
    if (name.endsWith(TMP_SUFFIX)) await unlink(join(mirrorDir, name)).catch(() => undefined);
  }
  const mirroredSet = new Set(mirrored.filter((n) => ENCRYPTED_NAME_PATTERN.test(n)));
  const wanted = new Set(o.sourceNames.map(o.targetName));

  // 1) Lo que falta en el espejo (o todo, si cambió la clave).
  for (const name of o.sourceNames) {
    const target = o.targetName(name);
    if (mirroredSet.has(target) && !o.rewriteExisting) continue; // ya está: no se vuelve a cifrar
    const to = join(mirrorDir, target);
    const tmp = `${to}.tmp`;
    try {
      await unlink(tmp).catch(() => undefined);
      await o.transfer(join(o.sourceDir, name), tmp);
      await rename(tmp, to);
      result.copied += 1;
    } catch (err) {
      result.failed += 1;
      o.logger.error({ err, file: name }, 'No se pudo copiar un adjunto al espejo');
      await unlink(tmp).catch(() => undefined);
    }
  }

  // 2) Lo que ya no está en el origen: se mueve (cifrado, tal cual) a `adjuntos-borrados\<hoy>\`.
  const gone = [...mirroredSet].filter((n) => !wanted.has(n));
  if (gone.length > 0) {
    const deletedDir = join(o.root, MIRROR_DELETED_DIR, o.today);
    await mkdir(deletedDir, { recursive: true });
    for (const name of gone) {
      try {
        await rename(join(mirrorDir, name), join(deletedDir, name));
        result.moved += 1;
      } catch (err) {
        result.failed += 1;
        o.logger.error({ err, file: name }, 'No se pudo mover un adjunto borrado');
      }
    }
  }

  // 3) Las carpetas de borrados de hoy-30 o antes se van.
  const deletedRoot = join(o.root, MIRROR_DELETED_DIR);
  for (const dir of selectDeletedAttachmentDirsToDelete(await listNames(deletedRoot), o.now)) {
    await rm(join(deletedRoot, dir), { recursive: true, force: true });
    result.deletedDirsRemoved += 1;
  }

  const stats = await mirrorStats(o.root);
  result.fileCount = stats.fileCount;
  result.totalBytes = stats.totalBytes;
  result.deletedKeptCount = stats.deletedKeptCount;
  return result;
}

/** Espejo principal: cifra desde `UPLOADS_DIR` a `root\adjuntos\<nombre>.age`. */
export async function mirrorAttachments(args: {
  uploadsDir: string;
  root: string;
  today: string;
  now: Date;
  logger: Logger;
  fs: MirrorFs;
  /** Volver a cifrar todo (cambió la clave pública). */
  reencrypt?: boolean;
}): Promise<MirrorResult> {
  const sourceNames = (await listNames(args.uploadsDir)).filter((n) =>
    STORED_NAME_PATTERN.test(n),
  );
  return syncMirror({
    sourceNames,
    targetName: (n) => `${n}${AGE_SUFFIX}`,
    sourceDir: args.uploadsDir,
    transfer: async (from, to) => {
      const info = await stat(from);
      await args.fs.encryptFile(from, to);
      // Se conserva la fecha de modificación del original.
      await utimes(to, info.atime, info.mtime).catch(() => undefined);
    },
    root: args.root,
    today: args.today,
    now: args.now,
    logger: args.logger,
    rewriteExisting: args.reencrypt ?? false,
  });
}

/** Pendrive: copia byte a byte lo ya cifrado del espejo principal (no toca `UPLOADS_DIR`). */
export async function syncEncryptedMirror(args: {
  mainRoot: string;
  extraRoot: string;
  today: string;
  now: Date;
  logger: Logger;
  fs: MirrorFs;
  /** Reemplazar todo (la clave del pendrive no es la actual). */
  rewriteAll: boolean;
}): Promise<MirrorResult> {
  const mainDir = join(args.mainRoot, MIRROR_DIR);
  const sourceNames = (await listNames(mainDir)).filter((n) => ENCRYPTED_NAME_PATTERN.test(n));
  return syncMirror({
    sourceNames,
    targetName: (n) => n,
    sourceDir: mainDir,
    transfer: (from, to) => args.fs.copyFile(from, to, constants.COPYFILE_EXCL),
    root: args.extraRoot,
    today: args.today,
    now: args.now,
    logger: args.logger,
    rewriteExisting: args.rewriteAll,
  });
}
