// Archivo de bloqueo entre el servicio y `npm run backup:now` (ADR 006 6.2): una sola copia a la vez en toda la PC.
// Vive en BACKUP_TMP_DIR con el número de proceso y la hora. Uno de más de 30 minutos, o de un proceso que ya no
// existe, se considera abandonado (una copia tiene 10 minutos de tiempo máximo).
import { open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export const LOCK_FILE_NAME = 'backup.lock';
export const LOCK_STALE_MS = 30 * 60_000;

// Bloqueos que ESTE proceso tiene tomados ahora. Sirve para distinguir un bloqueo propio vigente de uno que quedó de una
// corrida anterior cortada con el mismo número de proceso (Windows reusa los PID después de un corte de luz).
const heldByThisProcess = new Set<string>();

interface LockContent {
  pid: number;
  startedAt: string;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: existe pero es de otro usuario (el servicio corre con otra cuenta).
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** El bloqueo existente, si está vigente (la copia de otro proceso sigue en curso). */
export async function readActiveLock(
  tmpDir: string,
  now: () => number = Date.now,
): Promise<LockContent | null> {
  const path = join(tmpDir, LOCK_FILE_NAME);
  let content: LockContent;
  try {
    content = JSON.parse(await readFile(path, 'utf8')) as LockContent;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return null; // ilegible: se trata como abandonado
  }
  const age = now() - Date.parse(content.startedAt);
  if (!Number.isFinite(age) || age > LOCK_STALE_MS) return null;
  // Es de este mismo número de proceso pero este proceso no lo tomó (quedó de una corrida cortada): no cuenta.
  if (content.pid === process.pid && !heldByThisProcess.has(path)) return null;
  if (!processIsAlive(content.pid)) return null;
  return content;
}

/**
 * Intenta tomar el bloqueo. Devuelve una función para soltarlo, o `null` si otro proceso tiene una copia en curso.
 * Se crea con `wx` (falla si existe): dos procesos no pueden tomarlo a la vez.
 */
export async function tryAcquireLock(
  tmpDir: string,
  now: () => number = Date.now,
): Promise<(() => Promise<void>) | null> {
  const path = join(tmpDir, LOCK_FILE_NAME);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(path, 'wx');
      const content: LockContent = { pid: process.pid, startedAt: new Date(now()).toISOString() };
      await handle.writeFile(JSON.stringify(content));
      await handle.close();
      heldByThisProcess.add(path);
      return async () => {
        heldByThisProcess.delete(path);
        await unlink(path).catch(() => undefined);
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (await readActiveLock(tmpDir, now)) return null;
      // Abandonado: se borra y se vuelve a intentar una vez.
      await unlink(path).catch(() => undefined);
    }
  }
  return null;
}
