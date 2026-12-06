// Ejecución de `pg_dump` y `pg_restore --list` (ADR 006 6.1). La contraseña de `kiosco_backup` viaja SOLO en la
// variable de entorno `PGPASSWORD` del proceso hijo: nunca en la línea de comandos (se ve en la lista de procesos) ni
// en el registro. El hijo recibe un entorno mínimo (sin JWT_SECRET ni las otras URLs de base).
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';

export class BackupToolError extends Error {
  constructor(
    public readonly kind: 'NOT_FOUND' | 'FAILED' | 'TIMEOUT' | 'ABORTED',
    message: string,
  ) {
    super(message);
    this.name = 'BackupToolError';
  }
}

export interface ToolLocation {
  /** Ruta completa del ejecutable (con `PG_BIN_DIR`) o solo el nombre (se busca en el PATH). */
  command: string;
}

const EXE = process.platform === 'win32' ? '.exe' : '';

export function toolLocation(binDir: string | null, tool: 'pg_dump' | 'pg_restore'): ToolLocation {
  return { command: binDir ? join(binDir, `${tool}${EXE}`) : tool };
}

/** Datos de conexión sacados de la URL: la contraseña se separa para pasarla por el entorno. */
export interface DbConnection {
  host: string;
  port: string;
  user: string;
  database: string;
  password: string;
}

export function parseDbUrl(url: string): DbConnection {
  const u = new URL(url);
  return {
    host: u.hostname.replace(/^\[|\]$/g, ''),
    port: u.port || '5432',
    user: decodeURIComponent(u.username),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
    password: decodeURIComponent(u.password),
  };
}

/** Entorno mínimo del proceso hijo. */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const keep = [
    'PATH',
    'Path',
    'SystemRoot',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ...extra };
}

export interface RunOptions {
  timeoutMs: number;
  signal?: AbortSignal | undefined;
  env?: Record<string, string>;
  /** Textos que nunca deben aparecer en lo que se devuelve (la contraseña). */
  redact?: string[];
}

/** Corre un programa SIN shell. Devuelve lo que escribió en stderr (recortado y sin secretos). */
export function runTool(
  command: string,
  args: string[],
  opts: RunOptions,
): Promise<{ stderr: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new BackupToolError('ABORTED', 'Se cortó antes de empezar.'));
      return;
    }
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: childEnv(opts.env ?? {}),
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 8_000) stderr += chunk.toString('utf8');
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const clean = () => {
      let out = stderr.trim().slice(0, 2_000);
      for (const secret of opts.redact ?? []) if (secret) out = out.split(secret).join('***');
      return out;
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() => reject(new BackupToolError('TIMEOUT', 'Pasó el tiempo máximo.')));
    }, opts.timeoutMs);
    const onAbort = () => {
      child.kill('SIGKILL');
      finish(() => reject(new BackupToolError('ABORTED', 'Se cortó (parada del servicio).')));
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.once('error', (err) => {
      const notFound = (err as NodeJS.ErrnoException).code === 'ENOENT';
      finish(() =>
        reject(
          new BackupToolError(
            notFound ? 'NOT_FOUND' : 'FAILED',
            notFound ? 'No se encontró el programa.' : 'No se pudo ejecutar el programa.',
          ),
        ),
      );
    });
    child.once('close', (code, sig) =>
      finish(() =>
        code === 0
          ? resolve({ stderr: clean() })
          : reject(
              new BackupToolError(
                'FAILED',
                `Terminó con error (${code ?? sig}). ${clean()}`.trim(),
              ),
            ),
      ),
    );
  });
}

/** `pg_dump -Fc --no-owner --no-privileges` a un archivo. */
export function runPgDump(
  location: ToolLocation,
  conn: DbConnection,
  outFile: string,
  opts: RunOptions,
): Promise<{ stderr: string }> {
  const args = [
    '-Fc',
    '--no-owner',
    '--no-privileges',
    '-h',
    conn.host,
    '-p',
    conn.port,
    '-U',
    conn.user,
    '-d',
    conn.database,
    '-f',
    outFile,
  ];
  return runTool(location.command, args, {
    ...opts,
    env: { ...(opts.env ?? {}), PGPASSWORD: conn.password },
    redact: [conn.password],
  });
}

/** `pg_restore --list` sobre el archivo: si no lo puede leer, la copia no sirve. */
export function runPgRestoreList(
  location: ToolLocation,
  file: string,
  opts: RunOptions,
): Promise<{ stderr: string }> {
  return runTool(location.command, ['--list', file], opts);
}

/** Versión mayor de `pg_dump` (`pg_dump (PostgreSQL) 16.15 ...` → 16). */
export async function pgDumpMajorVersion(
  location: ToolLocation,
  timeoutMs = 15_000,
): Promise<number> {
  // `--version` escribe en stdout: se captura aparte.
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn(location.command, ['--version'], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: childEnv({}),
    });
    let text = '';
    child.stdout.on('data', (c: Buffer) => (text += c.toString('utf8')));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new BackupToolError('TIMEOUT', 'pg_dump no respondió.'));
    }, timeoutMs);
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(
        new BackupToolError(
          (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'NOT_FOUND' : 'FAILED',
          'No se pudo ejecutar pg_dump.',
        ),
      );
    });
    child.once('close', () => {
      clearTimeout(timer);
      resolve(text);
    });
  });
  const m = /(\d+)(?:\.\d+)?/.exec(out.replace(/^[^\d]*\(PostgreSQL\)\s*/i, ''));
  if (!m) throw new BackupToolError('FAILED', 'No se entendió la versión de pg_dump.');
  return Number(m[1]);
}

/** El ejecutable existe (solo cuando hay `PG_BIN_DIR`). */
export async function toolExists(location: ToolLocation): Promise<boolean> {
  if (location.command === 'pg_dump' || location.command === 'pg_restore') return true; // se busca en el PATH al ejecutar
  try {
    await access(location.command, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
