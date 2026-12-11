// Ayudas de los tests de copias: carpetas temporales, `pg_dump` FALSOS (que fallan, escriben basura o tardan) y el
// registro capturado (para comprobar que la contraseña no aparece nunca).
import { execFileSync, execSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { BackupManager, type BackupManagerOptions } from '../src/modules/backups/backup.service';
import type { PrismaClient } from '../src/generated/client';
import { getTestDatabaseUrl } from './db/test-db';
import { testConfig } from './helpers';

export interface BackupEnv {
  root: string;
  /** BACKUP_DIR */
  dir: string;
  /** BACKUP_TMP_DIR */
  tmp: string;
  /** UPLOADS_DIR */
  uploads: string;
  /** Carpeta con los `pg_dump` falsos (PG_BIN_DIR). */
  bin: string;
  /** Archivo donde los `pg_dump` falsos anotan cada llamada. */
  calls: string;
  /** Par de claves de PRUEBA (generadas con `age-keygen -pq` en la carpeta temporal del test, nunca en el repo). */
  keyFile: string;
  recipient: string;
  /** Carpeta con `age` (AGE_BIN_DIR). */
  ageBin: string;
}

/**
 * Carpeta del `age` 1.3 o más nuevo, SIEMPRE por `AGE_BIN_DIR` (nunca el del PATH: el `age` del sistema puede ser viejo y
 * no tener claves post-cuánticas). En CI lo instala el workflow; en desarrollo se descarga la 1.3.2 y se apunta acá.
 */
export function realAgeBinDir(): string {
  const dir = process.env.AGE_BIN_DIR;
  if (!dir) {
    throw new Error(
      'Falta AGE_BIN_DIR: los tests de copias necesitan age 1.3.2 (o más nuevo). Descargalo de https://github.com/FiloSottile/age/releases y definí AGE_BIN_DIR con su carpeta.',
    );
  }
  let version: string;
  try {
    version = execFileSync(join(dir, 'age-keygen'), ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error(`AGE_BIN_DIR (${dir}) no tiene un age-keygen que ande.`);
  }
  const m = /v?(\d+)\.(\d+)/.exec(version);
  if (!m || Number(m[1]) < 1 || (Number(m[1]) === 1 && Number(m[2]) < 3)) {
    throw new Error(`Los tests necesitan age 1.3 o más nuevo; AGE_BIN_DIR tiene "${version}".`);
  }
  return dir;
}

/** Genera un par de claves post-cuánticas de prueba. La privada queda solo en `keyFile`. */
export function generateTestKey(ageBin: string, keyFile: string): string {
  execFileSync(join(ageBin, 'age-keygen'), ['-pq', '-o', keyFile], { stdio: 'ignore' });
  return execFileSync(join(ageBin, 'age-keygen'), ['-y', keyFile], { encoding: 'utf8' }).trim();
}

/** Descifra una copia de prueba con la clave privada de prueba. */
export function decryptTo(env: BackupEnv, input: string, output: string, keyFile = env.keyFile) {
  execFileSync(
    join(env.ageBin, 'age'),
    ['--decrypt', '--identity', keyFile, '--output', output, input],
    { stdio: 'ignore' },
  );
}

export async function makeBackupEnv(): Promise<BackupEnv> {
  const root = await mkdtemp(join(tmpdir(), 'kiosco-backup-'));
  const env: BackupEnv = {
    root,
    dir: join(root, 'copias'),
    tmp: join(root, 'data', 'backup-tmp'),
    uploads: join(root, 'data', 'uploads'),
    bin: join(root, 'bin'),
    calls: join(root, 'calls.log'),
    keyFile: join(root, 'clave-prueba.txt'),
    recipient: '',
    ageBin: realAgeBinDir(),
  };
  await mkdir(env.uploads, { recursive: true });
  await mkdir(env.bin, { recursive: true });
  await writeFile(env.calls, '');
  env.recipient = generateTestKey(env.ageBin, env.keyFile);
  return env;
}

export type FakeKind = 'real' | 'fail' | 'garbage' | 'slow' | 'slow-real' | 'old-version';

const REAL_PG_DUMP = execSync('command -v pg_dump', { encoding: 'utf8' }).trim();
const REAL_PG_RESTORE = execSync('command -v pg_restore', { encoding: 'utf8' }).trim();

/** Crea en `env.bin` un `pg_dump` falso (y un `pg_restore` de verdad). Devuelve la carpeta. */
export async function fakeTools(
  env: BackupEnv,
  kind: FakeKind,
  extraDelaySeconds = '1.5',
): Promise<string> {
  const behaviors: Record<FakeKind, string> = {
    real: `exec ${REAL_PG_DUMP} "$@"`,
    fail: `echo "pg_dump: error: algo salió mal" >&2; exit 1`,
    garbage: `echo "esto no es un dump" > "$OUT"; exit 0`,
    slow: `echo "a medias" > "$OUT"; exec sleep 30`,
    'slow-real': `sleep ${extraDelaySeconds}; exec ${REAL_PG_DUMP} "$@"`,
    'old-version': `exec ${REAL_PG_DUMP} "$@"`,
  };
  const version = kind === 'old-version' ? '12.4' : '16.15';
  const script = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "pg_dump (PostgreSQL) ${version}"; exit 0; fi
OUT=""; PREV=""; ALL=""
for a in "$@"; do
  if [ "$PREV" = "-f" ]; then OUT="$a"; fi
  PREV="$a"; ALL="$ALL $a"
done
echo "ARGS:$ALL" >> "${env.calls}"
if [ -n "$PGPASSWORD" ]; then echo "PGPASSWORD:definida" >> "${env.calls}"; fi
echo "ENV-KEYS:$(env | cut -d= -f1 | sort | tr '\\n' ' ')" >> "${env.calls}"
${behaviors[kind]}
`;
  const path = join(env.bin, 'pg_dump');
  await writeFile(path, script);
  await chmod(path, 0o755);
  // `pg_restore` de verdad, anotando cada llamada (para comprobar el orden: se verifica ANTES de cifrar).
  const restore = join(env.bin, 'pg_restore');
  await writeFile(
    restore,
    `#!/bin/sh\necho "RESTORE-LIST" >> "${env.calls}"\nexec ${REAL_PG_RESTORE} "$@"\n`,
  );
  await chmod(restore, 0o755);
  return env.bin;
}

export type FakeAgeKind = 'fail' | 'not-age' | 'spy' | 'old-version';

/**
 * Crea una carpeta con un `age` falso (y `age-inspect` / `age-keygen` de verdad). Con la prueba de arranque
 * (`prueba-*`) se porta como el real: así la API arranca y la falla ocurre recién durante una copia.
 * `spy` anota qué había en la carpeta temporal cuando corrió `age`.
 */
export async function fakeAge(env: BackupEnv, kind: FakeAgeKind): Promise<string> {
  const dir = join(env.root, 'age-falso');
  await mkdir(dir, { recursive: true });
  const real = join(env.ageBin, 'age');
  const version = kind === 'old-version' ? 'v1.2.1' : 'v1.3.2';
  const behavior: Record<FakeAgeKind, string> = {
    fail: 'echo "age: error: disco lleno" >&2; exit 1',
    'not-age': 'echo "esto no es age" > "$OUT"; exit 0',
    spy: `echo "AGE-RUN: $(ls "${env.tmp}" | tr '\\n' ' ')" >> "${env.calls}"; exec ${real} "$@"`,
    'old-version': `exec ${real} "$@"`,
  };
  const script = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi
OUT=""; PREV=""
for a in "$@"; do
  if [ "$PREV" = "--output" ]; then OUT="$a"; fi
  PREV="$a"
done
case "$OUT" in */prueba-*) exec ${real} "$@";; esac
${behavior[kind]}
`;
  await writeFile(join(dir, 'age'), script);
  await chmod(join(dir, 'age'), 0o755);
  for (const tool of ['age-inspect', 'age-keygen']) {
    await symlink(join(env.ageBin, tool), join(dir, tool)).catch(() => undefined);
  }
  return dir;
}

/** Cuántas veces se llamó a `pg_dump` (sin contar `--version`). */
export async function dumpCalls(env: BackupEnv): Promise<number> {
  const { readFile } = await import('node:fs/promises');
  return (await readFile(env.calls, 'utf8')).split('\n').filter((l) => l.startsWith('ARGS:'))
    .length;
}

export const bases = (env: BackupEnv) =>
  readdir(join(env.dir, 'bases')).catch(() => [] as string[]);
export const tmpFiles = (env: BackupEnv) => readdir(env.tmp).catch(() => [] as string[]);

/** Registro de pino capturado en memoria. */
export function captureLogger() {
  const lines: string[] = [];
  const logger = pino({ level: 'trace' }, { write: (chunk: string) => void lines.push(chunk) });
  return { logger, lines, text: () => lines.join('\n') };
}

/** Contraseña de la URL de la base de pruebas (lo que NO tiene que aparecer en ningún registro ni respuesta). */
export function testDbPassword(): string {
  return decodeURIComponent(new URL(getTestDatabaseUrl()).password);
}

export interface ManagerOptions extends Partial<Omit<BackupManagerOptions, 'config'>> {
  env: BackupEnv;
  prisma?: PrismaClient;
  /** Variables de configuración que se pisan (`BACKUP_DIR: ''` apaga las copias). */
  config?: Record<string, string>;
  tools?: string | null;
}

export function makeManager(options: ManagerOptions) {
  const { env, prisma, config = {}, tools = env.bin, ...rest } = options;
  const cap = captureLogger();
  const cfg = testConfig({
    BACKUP_DIR: env.dir,
    BACKUP_TMP_DIR: env.tmp,
    BACKUP_DATABASE_URL: getTestDatabaseUrl(),
    ...(tools ? { PG_BIN_DIR: tools } : {}),
    BACKUP_AGE_RECIPIENT: env.recipient,
    AGE_BIN_DIR: env.ageBin,
    ...config,
  });
  const manager = new BackupManager({
    config: cfg.backup,
    uploadsDir: env.uploads,
    logger: cap.logger,
    ...(prisma ? { prisma } : {}),
    lockWaitMs: 400,
    sameSecondWaitMs: 50,
    ...rest,
  });
  return { manager, ...cap, config: cfg };
}
