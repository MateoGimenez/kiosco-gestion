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

export type ToolName = 'pg_dump' | 'pg_restore' | 'age' | 'age-inspect' | 'age-keygen';

export function toolLocation(binDir: string | null, tool: ToolName): ToolLocation {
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
  /** Devuelve también lo que el programa escribió en stdout (tope de 1 MB). */
  captureStdout?: boolean;
  /** Texto que se le pasa al programa por entrada estándar (nunca por argumentos ni por archivo). */
  stdin?: string;
}

/** Corre un programa SIN shell. Devuelve lo que escribió en stderr (recortado y sin secretos). */
export function runTool(
  command: string,
  args: string[],
  opts: RunOptions,
): Promise<{ stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new BackupToolError('ABORTED', 'Se cortó antes de empezar.'));
      return;
    }
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: [
        opts.stdin !== undefined ? 'pipe' : 'ignore',
        opts.captureStdout ? 'pipe' : 'ignore',
        'pipe',
      ],
      env: childEnv(opts.env ?? {}),
    });
    if (opts.stdin !== undefined) {
      // Si el programa se cierra antes de leer todo, el error de la tubería no debe tirar el proceso.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(opts.stdin);
    }
    let stderr = '';
    let stdout = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 1_000_000) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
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
          ? resolve({ stderr: clean(), stdout })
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
): Promise<{ stderr: string; stdout: string }> {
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
): Promise<{ stderr: string; stdout: string }> {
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
  if (!/[\\/]/.test(location.command)) return true; // solo el nombre: se busca en el PATH al ejecutar
  try {
    await access(location.command, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// --- age (ADR 006 6.7): cifrado con clave pública post-cuántica ----------------------------------------------

/** `age --encrypt --recipient <clave pública> --output <salida> <entrada>`. Sin shell; la clave pública no es secreta. */
export function runAgeEncrypt(
  location: ToolLocation,
  recipient: string,
  input: string,
  output: string,
  opts: RunOptions,
) {
  return runTool(
    location.command,
    ['--encrypt', '--recipient', recipient, '--output', output, input],
    opts,
  );
}

/** `age --decrypt --identity <clave privada> --output <salida> <entrada>`. Siempre con `--output` (nunca `>`). */
/**
 * Clave privada para `age`: un archivo (pendrive) o el texto tipeado, que viaja por entrada estándar y NUNCA toca el
 * disco (en un SSD lo borrado puede quedar: ADR 006 6.7.5).
 */
export type AgeIdentity = { file: string } | { text: string };

/** Argumento `--identity` y entrada estándar según el origen de la clave (`-` = leer de la entrada estándar). */
function identityArgs(identity: AgeIdentity): { arg: string; stdin?: string } {
  return 'file' in identity
    ? { arg: identity.file }
    : { arg: '-', stdin: `${identity.text.trim()}\n` };
}

export function runAgeDecrypt(
  location: ToolLocation,
  identity: AgeIdentity,
  input: string,
  output: string,
  opts: RunOptions,
) {
  const id = identityArgs(identity);
  return runTool(location.command, ['--decrypt', '--identity', id.arg, '--output', output, input], {
    ...opts,
    ...(id.stdin !== undefined ? { stdin: id.stdin } : {}),
  });
}

/** Clave pública que corresponde a una clave privada (`age-keygen -y`). */
export async function runAgeKeygenPublic(
  location: ToolLocation,
  identity: AgeIdentity,
  opts: RunOptions,
): Promise<string> {
  const id = identityArgs(identity);
  const { stdout } = await runTool(location.command, ['-y', id.arg], {
    ...opts,
    captureStdout: true,
    ...(id.stdin !== undefined ? { stdin: id.stdin } : {}),
  });
  return stdout.trim();
}

/** Versión de `age` (`v1.3.2` → 1.3.2). */
export async function ageVersion(
  location: ToolLocation,
  timeoutMs = 15_000,
): Promise<{ major: number; minor: number; patch: number }> {
  const { stdout, stderr } = await runTool(location.command, ['--version'], {
    timeoutMs,
    captureStdout: true,
  });
  const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(`${stdout}\n${stderr}`);
  if (!m) throw new BackupToolError('FAILED', 'No se entendió la versión de age.');
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

export interface AgeInspectInfo {
  version: string;
  postquantum: string;
  armor: boolean;
  stanzaTypes: string[];
  minPayload: number;
  maxPayload: number;
}

/** `age-inspect --json` (sin la clave): campos confirmados con age 1.3.2. */
export async function runAgeInspect(
  location: ToolLocation,
  file: string,
  opts: RunOptions,
): Promise<AgeInspectInfo> {
  const { stdout } = await runTool(location.command, ['--json', file], {
    ...opts,
    captureStdout: true,
  });
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new BackupToolError('FAILED', 'age-inspect no devolvió un JSON válido.');
  }
  const o = raw as {
    version?: unknown;
    postquantum?: unknown;
    armor?: unknown;
    stanza_types?: unknown;
    sizes?: { min_payload?: unknown; max_payload?: unknown };
  };
  if (
    typeof o.version !== 'string' ||
    typeof o.postquantum !== 'string' ||
    typeof o.armor !== 'boolean' ||
    !Array.isArray(o.stanza_types) ||
    typeof o.sizes?.min_payload !== 'number' ||
    typeof o.sizes?.max_payload !== 'number'
  ) {
    throw new BackupToolError('FAILED', 'age-inspect devolvió campos inesperados.');
  }
  return {
    version: o.version,
    postquantum: o.postquantum,
    armor: o.armor,
    stanzaTypes: o.stanza_types.map(String),
    minPayload: o.sizes.min_payload,
    maxPayload: o.sizes.max_payload,
  };
}

/**
 * El archivo cifrado es de verdad un `age` con destinatario post-cuántico y su contenido pesa lo que el original
 * (ADR 006 6.7.4 paso 5). Devuelve `true` si todo coincide.
 */
export function isExpectedAgeFile(info: AgeInspectInfo, plainSizeBytes: number): boolean {
  return (
    info.version === 'age-encryption.org/v1' &&
    info.postquantum === 'yes' &&
    !info.armor &&
    info.stanzaTypes.length > 0 &&
    info.stanzaTypes.every((t) => t === 'mlkem768x25519') &&
    info.minPayload === plainSizeBytes &&
    info.maxPayload === plainSizeBytes
  );
}
