// Parada ordenada del servicio (ADR 006 secciones 3.2 y 11): SIGINT / SIGTERM (WinSW manda Ctrl+C). Se levanta el
// servidor real (con `tsx`), se le manda la señal y se comprueba que cierra bien, que corta limpia una copia en curso
// (sin dejar nada con nombre de copia válido ni temporales) y que deja de aceptar pedidos.
import { spawn, type ChildProcess } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bases, fakeTools, makeBackupEnv, tmpFiles, type BackupEnv } from './backup-helpers';
import { getTestDatabaseUrl } from './db/test-db';

const API_DIR = join(__dirname, '..');
let child: ChildProcess | null = null;
let env: BackupEnv | null = null;

afterEach(async () => {
  child?.kill('SIGKILL');
  child = null;
  if (env) await rm(env.root, { recursive: true, force: true });
  env = null;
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

async function startServer(extra: Record<string, string> = {}) {
  // Siempre con carpetas temporales propias (los adjuntos del servidor de prueba no van a la carpeta del repo).
  env ??= await makeBackupEnv();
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
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.on('data', (c: Buffer) => output.push(c.toString()));
  child.stderr!.on('data', (c: Buffer) => output.push(c.toString()));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>(
    (resolve) => {
      let at = 0;
      child!.once('exit', (code, signal) => resolve({ code, signal, ms: Date.now() - at }));
      (child as ChildProcess & { markSignal?: () => void }).markSignal = () => {
        at = Date.now();
      };
    },
  );
  // Espera a que atienda.
  for (let i = 0; i < 150; i += 1) {
    if (child.exitCode !== null) throw new Error(`El servidor no arrancó:\n${output.join('')}`);
    try {
      const res = await fetch(`http://localhost:${port}/api/health`);
      if (res.ok) break;
    } catch {
      /* todavía no */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return {
    port,
    output,
    exited,
    signal: (sig: NodeJS.Signals) => {
      (child as ChildProcess & { markSignal?: () => void }).markSignal?.();
      child!.kill(sig);
    },
  };
}

describe('parada ordenada', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)(
    '%s: cierra con código 0, rápido, y deja de aceptar pedidos',
    async (sig) => {
      const server = await startServer();
      const res = await fetch(`http://localhost:${server.port}/api/health`);
      expect(res.status).toBe(200);
      server.signal(sig);
      const exit = await server.exited;
      expect(exit.code).toBe(0);
      expect(exit.ms).toBeLessThan(5000);
      expect(server.output.join('')).toContain(`${sig} recibido: cerrando`);
      await expect(fetch(`http://localhost:${server.port}/api/health`)).rejects.toThrow();
    },
    40_000,
  );

  it('con una copia en curso: la corta limpia, borra su temporal y no deja una copia a medias', async () => {
    env = await makeBackupEnv();
    await fakeTools(env, 'slow');
    const server = await startServer({
      BACKUP_DIR: env.dir,
      BACKUP_TMP_DIR: env.tmp,
      BACKUP_DATABASE_URL: getTestDatabaseUrl(),
      PG_BIN_DIR: env.bin,
      AGE_BIN_DIR: env.ageBin,
      BACKUP_AGE_RECIPIENT: env.recipient,
    });
    // Al arrancar no hay copias: se dispara la de "arranque" (lenta). Se espera a que escriba su temporal.
    for (let i = 0; i < 100 && !(await tmpFiles(env)).some((f) => f.endsWith('.partial')); i += 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect((await tmpFiles(env)).some((f) => f.endsWith('.partial'))).toBe(true);
    server.signal('SIGINT');
    const exit = await server.exited;
    expect(exit.code).toBe(0);
    expect(exit.ms).toBeLessThan(8000);
    expect((await bases(env)).filter((f) => f.endsWith('.dump.age'))).toEqual([]);
    expect((await tmpFiles(env)).filter((f) => f.endsWith('.partial'))).toEqual([]);
    expect(await readdir(env.tmp)).not.toContain('backup.lock'); // soltó el bloqueo
    expect(server.output.join('')).toContain('BACKUP_INTERRUPTED');
  }, 60_000);

  it('con las copias mal configuradas la API arranca igual y atiende', async () => {
    env = await makeBackupEnv();
    const server = await startServer({
      BACKUP_DIR: env.dir,
      BACKUP_TMP_DIR: env.tmp,
      BACKUP_DATABASE_URL: getTestDatabaseUrl(),
      PG_BIN_DIR: join(env.root, 'no-existe'),
    });
    const res = await fetch(`http://localhost:${server.port}/api/health`);
    expect(res.status).toBe(200);
    expect(server.output.join('')).toContain('BACKUP_TOOL_NOT_FOUND');
    server.signal('SIGTERM');
    expect((await server.exited).code).toBe(0);
  }, 40_000);
});
