// Copia "al arrancar" con el servidor REAL (docs/api/copias-y-auditoria.md 6.2 casos 1 y 2, ADR 006 6.2): se levanta
// `src/server.ts` con `tsx`, pg_dump y age reales y carpetas temporales. Si la última copia tiene más de 12 horas, el
// servidor hace una copia "arranque" sin que nadie la pida; si es más nueva, no hace nada. El reloj es el real: la copia
// vieja se nombra con la hora de hace 13 h (o de hace 1 h).
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatBackupFileName } from '../src/modules/backups/backup.naming';
import {
  bases,
  decryptTo,
  dumpCalls,
  fakeTools,
  makeBackupEnv,
  type BackupEnv,
} from './backup-helpers';
import { getTestDatabaseUrl } from './db/test-db';

const API_DIR = join(__dirname, '..');
const HOUR = 3_600_000;
let child: ChildProcess | null = null;
let env: BackupEnv;

afterEach(async () => {
  // `tsx` lanza el servidor como proceso hijo: se corta todo el grupo para que no quede ninguno vivo.
  if (child?.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* ya terminó */
    }
  }
  child = null;
  await rm(env.root, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function startServer(): Promise<{ port: number; output: string[] }> {
  const port = await freePort();
  const output: string[] = [];
  child = spawn(join(API_DIR, '../../node_modules/.bin/tsx'), ['src/server.ts'], {
    cwd: API_DIR,
    env: {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_URL: getTestDatabaseUrl(),
      JWT_SECRET: 'a'.repeat(48),
      BCRYPT_COST: '4',
      LOCAL_BIND: '127.0.0.1',
      LOCAL_PORT: String(port),
      UPLOADS_DIR: env.uploads,
      BACKUP_DIR: env.dir,
      BACKUP_TMP_DIR: env.tmp,
      BACKUP_DATABASE_URL: getTestDatabaseUrl(),
      PG_BIN_DIR: env.bin,
      AGE_BIN_DIR: env.ageBin,
      BACKUP_AGE_RECIPIENT: env.recipient,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  child.stdout!.on('data', (c: Buffer) => output.push(c.toString()));
  child.stderr!.on('data', (c: Buffer) => output.push(c.toString()));
  for (let i = 0; i < 150; i += 1) {
    if (child.exitCode !== null) throw new Error(`El servidor no arrancó:\n${output.join('')}`);
    try {
      if ((await fetch(`http://localhost:${port}/api/health`)).ok) return { port, output };
    } catch {
      /* todavía no */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`El servidor no atendió a tiempo:\n${output.join('')}`);
}

async function lastCopyAgo(ms: number): Promise<string> {
  const file = formatBackupFileName(new Date(Date.now() - ms), 'CASH_CLOSE');
  await mkdir(join(env.dir, 'bases'), { recursive: true });
  await writeFile(join(env.dir, 'bases', file), '');
  return file;
}

describe('copia al arrancar el servidor', () => {
  it('con la última copia de hace 13 horas, el servidor hace una copia "arranque" que se puede abrir con la clave de prueba', async () => {
    env = await makeBackupEnv();
    await fakeTools(env, 'real');
    await lastCopyAgo(13 * HOUR);
    await startServer();
    let created: string[] = [];
    for (let i = 0; i < 150 && created.length === 0; i += 1) {
      created = (await bases(env)).filter((f) => f.endsWith('_arranque.dump.age'));
      if (created.length === 0) await new Promise((r) => setTimeout(r, 200));
    }
    expect(created).toHaveLength(1);
    // Esperar a que termine del todo: ya no queda ningún temporal y el volcado se lee con la clave de prueba.
    for (let i = 0; i < 100 && (await readdir(env.tmp)).some((f) => f !== 'backup.lock'); i += 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect((await readdir(env.tmp)).filter((f) => f.endsWith('.partial'))).toEqual([]);
    const plain = join(env.root, 'arranque.dump');
    decryptTo(env, join(env.dir, 'bases', created[0]!), plain);
    expect(execFileSync('pg_restore', ['--list', plain], { encoding: 'utf8' })).toContain('sales');
    expect(await dumpCalls(env)).toBe(1);
  }, 60_000);

  it('con la última copia de hace 1 hora, el servidor arranca y NO hace otra', async () => {
    env = await makeBackupEnv();
    await fakeTools(env, 'real');
    await lastCopyAgo(1 * HOUR);
    await startServer();
    // El servidor ya atiende: el control de arranque se dispara justo después. Se le da tiempo de sobra.
    await new Promise((r) => setTimeout(r, 2500));
    expect(await dumpCalls(env)).toBe(0);
    expect((await bases(env)).filter((f) => f.endsWith('_arranque.dump.age'))).toEqual([]);
  }, 60_000);
});
