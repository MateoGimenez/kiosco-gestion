// El comando `npm run backup:test-restore` de verdad (apps/api/scripts/backup-test-restore.ts), con `--key` y
// `--key-prompt`, claves de PRUEBA en una carpeta temporal y la base `kiosco_test`. La restauración completa
// (caso 28, "Prueba OK") la prueba backup-restore-test.int.test.ts con una base `kiosco_prueba_test` creada por el test:
// el comando real usa el rol `kiosco_owner` y la base `kiosco_prueba` fijos, que solo existen en la PC del kiosco
// (ADR 006 6.7.9), así que acá se prueba lo que sí se puede de punta a punta: argumentos, clave equivocada, clave
// correcta que llega hasta el paso de restaurar, y que nada queda en la carpeta de trabajo.
import { spawn } from 'node:child_process';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, getTestDatabaseUrl, resetDatabase } from './db/test-db';
import {
  fakeTools,
  generateTestKey,
  makeBackupEnv,
  makeManager,
  type BackupEnv,
} from './backup-helpers';
import { setupSalesWorld } from './sales-helpers';

const prisma = createTestPrisma();
const API_DIR = join(__dirname, '..');
let env: BackupEnv;
beforeEach(async () => {
  env = await makeBackupEnv();
  await resetDatabase(prisma);
  await setupSalesWorld(prisma);
  await fakeTools(env, 'real');
  const { manager } = makeManager({ env, prisma });
  await manager.init();
  expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
});
afterEach(() => rm(env.root, { recursive: true, force: true }));
afterAll(() => prisma.$disconnect());

interface CliResult {
  code: number | null;
  out: string;
}

function runCli(args: string[], stdin: string): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      join(API_DIR, '../../node_modules/.bin/tsx'),
      ['scripts/backup-test-restore.ts', ...args],
      {
        cwd: API_DIR,
        env: {
          PATH: process.env.PATH ?? '',
          NODE_ENV: 'test',
          LOG_LEVEL: 'silent',
          // Todo apunta a la base de pruebas: nada de la base de desarrollo.
          DATABASE_URL: getTestDatabaseUrl(),
          JWT_SECRET: 'a'.repeat(48),
          BCRYPT_COST: '4',
          UPLOADS_DIR: env.uploads,
          BACKUP_DIR: env.dir,
          BACKUP_TMP_DIR: env.tmp,
          BACKUP_DATABASE_URL: getTestDatabaseUrl(),
          PG_BIN_DIR: env.bin,
          AGE_BIN_DIR: env.ageBin,
          BACKUP_AGE_RECIPIENT: env.recipient,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    const chunks: string[] = [];
    child.stdout.on('data', (c: Buffer) => chunks.push(c.toString()));
    child.stderr.on('data', (c: Buffer) => chunks.push(c.toString()));
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, out: chunks.join('') }));
    child.stdin.end(stdin);
  });
}

const privateKey = async (file: string) =>
  (await readFile(file, 'utf8')).match(/AGE-SECRET-KEY-\S+/)![0];
const workDir = () => join(env.root, 'data', 'restaurar');

describe('backup:test-restore por la consola', () => {
  it.each([
    ['sin argumentos', []],
    ['--key y --key-prompt juntos', ['--key', 'x.txt', '--key-prompt']],
    ['--key sin archivo', ['--key']],
    ['un argumento que no existe', ['--key-prompt', '--rapido']],
  ])(
    '%s: muestra cómo se usa y sale con 2',
    async (_label, args) => {
      const res = await runCli(args, '');
      expect(res.code).toBe(2);
      expect(res.out).toContain('Uso: npm run backup:test-restore');
    },
    60_000,
  );

  it('--key con la clave de OTRA llave: falla en el paso de la clave (sale con 1), audita FAILED y no deja nada en la carpeta de trabajo', async () => {
    const other = join(env.root, 'otra-clave.txt');
    generateTestKey(env.ageBin, other);
    const res = await runCli(['--key', other], 'cualquier-contraseña\n');
    expect(res.code).toBe(1);
    expect(res.out).not.toContain('Prueba OK');
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BACKUP_RESTORE_TEST' },
      orderBy: { id: 'desc' },
    });
    expect(JSON.stringify(audit.details)).toContain('FAILED');
    expect(JSON.stringify(audit.details)).toContain('KEY_MISMATCH');
    expect(JSON.stringify(audit.details)).not.toContain('cualquier-contraseña');
    expect(await readdir(workDir()).catch(() => [])).toEqual([]);
  }, 60_000);

  it('--key con la clave correcta pasa el control de la clave y llega a restaurar; sin el rol del kiosco falla ahí y limpia todo', async () => {
    const res = await runCli(['--key', env.keyFile], 'contraseña-que-no-sirve\n');
    expect(res.code).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BACKUP_RESTORE_TEST' },
      orderBy: { id: 'desc' },
    });
    // Falló en RESTORE (el rol kiosco_owner no existe acá), no antes: la clave y el descifrado anduvieron.
    expect(JSON.stringify(audit.details)).toContain('RESTORE');
    expect(res.out).not.toContain('contraseña-que-no-sirve');
    expect(await readdir(workDir()).catch(() => [])).toEqual([]);
    expect(await readdir(env.tmp)).toEqual([]);
  }, 60_000);

  it('--key-prompt: la clave del papel se lee por entrada estándar, nunca se escribe ni se muestra, y llega hasta restaurar', async () => {
    const raw = await privateKey(env.keyFile);
    const res = await runCli(['--key-prompt'], `${raw.toLowerCase()}\ncontraseña-que-no-sirve\n`);
    expect(res.code).toBe(1);
    expect(res.out).not.toContain(raw);
    expect(res.out.toLowerCase()).not.toContain(raw.toLowerCase());
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'BACKUP_RESTORE_TEST' },
      orderBy: { id: 'desc' },
    });
    expect(JSON.stringify(audit.details)).toContain('RESTORE');
    expect(JSON.stringify(audit)).not.toContain(raw.slice(-12));
    expect(await readdir(workDir()).catch(() => [])).toEqual([]);
  }, 60_000);

  it('--key-prompt con una clave que no es una clave: falla (sale con 1) y no dice "Prueba OK"', async () => {
    const res = await runCli(['--key-prompt'], 'esto no es una clave\nx\n');
    expect(res.code).toBe(1);
    expect(res.out).not.toContain('Prueba OK');
    expect(res.out).toContain('AGE-SECRET-KEY-PQ-1');
  }, 60_000);
});
