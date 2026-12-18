// Genera el par de claves de las copias con `age-keygen -pq` (ADR 009 sección 11, ADR 006 6.7).
// La clave privada vive SOLO en la memoria de este proceso y en la respuesta: nunca va a disco, al registro ni a un
// mensaje de error (ni siquiera la salida de `age-keygen`, que la lleva).
import { ERROR_CODES } from '@kiosco/shared';
import { AppError } from '../../errors';
import { BackupToolError, runAgeKeygenPublic, runTool, toolLocation } from '../backups/backup.dump';

export interface GeneratedKeyPair {
  publicKey: string;
  privateKey: string;
}

const PRIVATE_LINE = /^AGE-SECRET-KEY-PQ-1[A-Z0-9]+$/;
const PUBLIC_KEY = /^age1pq1[a-z0-9]+$/;

/** Lanzado cuando `age-keygen` falla. No lleva nada de lo que escribió el programa. */
function keygenFailed(): AppError {
  return new AppError(
    503,
    ERROR_CODES.BACKUP_KEYGEN_FAILED,
    'No se pudo generar la clave de las copias. Probá de nuevo.',
  );
}

export async function generateBackupKeyPair(ageBinDir: string | null): Promise<GeneratedKeyPair> {
  const keygen = toolLocation(ageBinDir, 'age-keygen');
  let stdout: string;
  try {
    // Sin `-o`: la clave sale por la salida estándar, a memoria. Solo se pide la salida, nunca se registra.
    ({ stdout } = await runTool(keygen.command, ['-pq'], {
      timeoutMs: 60_000,
      captureStdout: true,
    }));
  } catch (err) {
    if (err instanceof BackupToolError && err.kind === 'NOT_FOUND') {
      throw new AppError(
        503,
        ERROR_CODES.BACKUP_TOOL_NOT_FOUND,
        'Falta el programa que genera la clave de las copias.',
      );
    }
    throw keygenFailed();
  }
  const lines = stdout.split(/\r?\n/).map((l) => l.trim());
  const privateKey = lines.find((l) => PRIVATE_LINE.test(l));
  const commentPublic = lines
    .find((l) => l.startsWith('# public key:'))
    ?.slice('# public key:'.length)
    .trim();
  if (!privateKey) throw keygenFailed();
  let publicKey: string;
  try {
    publicKey = await runAgeKeygenPublic(keygen, { text: privateKey }, { timeoutMs: 60_000 });
  } catch {
    throw keygenFailed();
  }
  if (!PUBLIC_KEY.test(publicKey) || (commentPublic !== undefined && commentPublic !== publicKey)) {
    throw keygenFailed();
  }
  return { publicKey, privateKey };
}
