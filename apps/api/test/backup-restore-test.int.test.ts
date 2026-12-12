// Prueba de restauración mensual (ADR 006 6.7.9; docs/api/copias-y-auditoria.md 6.2 casos 28 a 30): con `age` real, un
// `pg_dump` real de `kiosco_test` y una base de prueba aparte (`kiosco_prueba_test`) creada por el test.
import { readFileSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  runRestoreTest,
  normalizeTypedPrivateKey,
} from '../src/modules/backups/backup.restore-test';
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
const TEST_DB = 'kiosco_prueba_test';
const url = new URL(getTestDatabaseUrl());
const password = decodeURIComponent(url.password);
const user = decodeURIComponent(url.username);

const client = (database: string) =>
  new Client({
    host: url.hostname,
    port: Number(url.port || 5432),
    user,
    password,
    database,
  });

async function tableCount(): Promise<number> {
  const c = client(TEST_DB);
  await c.connect();
  try {
    return Number(
      (await c.query("SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0].n,
    );
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  const admin = client(new URL(getTestDatabaseUrl()).pathname.slice(1));
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DB} TEMPLATE template0 ENCODING 'UTF8'`);
  await admin.end();
});
afterAll(async () => {
  await prisma.$disconnect();
  const admin = client(new URL(getTestDatabaseUrl()).pathname.slice(1));
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.end();
});

let env: BackupEnv;
let work: string;
let say: string[];
const A = `${'a'.repeat(32)}.jpg`;
beforeEach(async () => {
  env = await makeBackupEnv();
  work = join(env.root, 'data', 'restaurar');
  say = [];
  await resetDatabase(prisma);
  await setupSalesWorld(prisma);
  await fakeTools(env, 'real');
  await writeFile(join(env.uploads, A), 'una foto de prueba');
});
afterEach(() => rm(env.root, { recursive: true, force: true }));

async function makeCopy() {
  const made = makeManager({ env, prisma });
  await made.manager.init();
  expect(await made.manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
  return made.config.backup;
}

const run = (config: Awaited<ReturnType<typeof makeCopy>>, over: Record<string, unknown> = {}) =>
  runRestoreTest({
    config,
    uploadsDir: env.uploads,
    workDir: work,
    keyFile: env.keyFile,
    ownerPassword: password,
    ownerUser: user,
    testDatabase: TEST_DB,
    audit: prisma,
    say: (m) => say.push(m),
    // Diagnóstico solo en tests: si falla la restauración, el motivo interno (sin secretos) queda en la salida.
    onDiagnostic: (step, detail) => console.error(`[diagnóstico ${step}] ${detail}`),
    ...over,
  });

const lastAudit = () =>
  prisma.auditLog.findFirstOrThrow({
    where: { action: 'BACKUP_RESTORE_TEST' },
    orderBy: { id: 'desc' },
  });

describe('backup:test-restore (casos 28 a 30)', () => {
  it('caso 28: con la clave correcta termina "Prueba OK", audita, limpia la carpeta y deja kiosco_prueba vacía', async () => {
    const config = await makeCopy();
    const out = await run(config);
    expect(out).toMatchObject({ result: 'OK', failedStep: null });
    expect(out.message).toMatch(
      /^Prueba OK: la copia del \d\d\/\d\d\/\d{4} \d\d:\d\d se abrió con tu clave/,
    );
    expect(out.message).toContain('1 adjuntos comprobados');
    const a = await lastAudit();
    expect(a).toMatchObject({ entityType: 'Backup', channel: 'SCRIPT', userId: null });
    expect(a.details).toMatchObject({
      result: 'OK',
      attachmentsChecked: 1,
      keyEnd: env.recipient.slice(-8),
    });
    expect(Number((a.details as { products: number }).products)).toBeGreaterThanOrEqual(0);
    expect(await readdir(work)).toEqual([]);
    expect(await tableCount()).toBe(0);
    // La clave pública completa y la privada nunca van a la auditoría.
    const key = readFileSync(env.keyFile, 'utf8').match(/AGE-SECRET-KEY-\S+/)![0];
    expect(JSON.stringify(a.details)).not.toContain(key);
    expect(JSON.stringify(a.details)).not.toContain(env.recipient);
  });

  it('al empezar borra las carpetas prueba-* de una prueba cortada y vacía kiosco_prueba', async () => {
    const config = await makeCopy();
    const old = join(work, 'prueba-abcdef012345');
    await mkdir(old, { recursive: true });
    await writeFile(join(old, 'copia.dump'), 'la base en claro');
    const c = client(TEST_DB);
    await c.connect();
    await c.query('CREATE TABLE resto (id int)');
    await c.end();
    expect(await tableCount()).toBe(1);
    // Falla enseguida (sin clave): igual tiene que haber limpiado lo anterior.
    const out = await run(config, { keyFile: undefined });
    expect(out).toMatchObject({ result: 'FAILED', failedStep: 'KEY_READ' });
    expect(await readdir(work)).toEqual([]);
    expect(await tableCount()).toBe(0);
  });

  it('con la clave tipeada del papel (en minúsculas y con espacios) también anda, y no queda ningún archivo', async () => {
    const config = await makeCopy();
    const raw = readFileSync(env.keyFile, 'utf8').match(/AGE-SECRET-KEY-\S+/)![0];
    const typed = raw.toLowerCase().replace(/(.{10})/g, '$1 ');
    const out = await run(config, { keyFile: undefined, keyText: typed });
    expect(out.result).toBe('OK');
    expect(await readdir(work)).toEqual([]);
  });

  it('con --key-prompt la clave privada NUNCA se escribe a disco (ni en restaurar ni en la temporal) y la prueba anda', async () => {
    const config = await makeCopy();
    const raw = readFileSync(env.keyFile, 'utf8').match(/AGE-SECRET-KEY-\S+/)![0];
    // `age` y `age-keygen` envueltos: antes de cada llamada buscan la clave en TODA la carpeta de trabajo y en la
    // temporal, y anotan si apareció en los argumentos. Después ejecutan el programa de verdad.
    const shim = join(env.root, 'shim');
    const log = join(env.root, 'shim.log');
    await mkdir(shim, { recursive: true });
    for (const tool of ['age', 'age-keygen']) {
      const path = join(shim, tool);
      await writeFile(
        path,
        `#!/bin/sh
echo "CALL ${tool}" >> "${log}"
case "$*" in *AGE-SECRET-KEY*) echo "LEAK-ARGV" >> "${log}";; esac
for d in "${env.root}" "\${TMPDIR:-/tmp}"; do
  grep -rIl --exclude-dir=shim --exclude="*.log" "${raw}" "$d" 2>/dev/null | grep -v "^${env.keyFile}$" | sed 's/^/LEAK-FILE /' >> "${log}"
done
exec "${join(env.ageBin, tool)}" "$@"
`,
      );
      await chmod(path, 0o755);
    }
    const out = await run({ ...config, ageBinDir: shim }, { keyFile: undefined, keyText: raw });
    expect(out).toMatchObject({ result: 'OK' });
    const lines = (await readFile(log, 'utf8')).trim().split('\n');
    // Se llamó a age-keygen (1), a age para la copia y para el adjunto: la clave nunca estuvo en un archivo.
    expect(lines.filter((l) => l.startsWith('CALL')).length).toBeGreaterThanOrEqual(3);
    expect(lines.filter((l) => l.startsWith('LEAK'))).toEqual([]);
    expect(await readdir(work)).toEqual([]);
  });

  it('caso 29: con otra clave falla en el paso 1 sin descifrar nada; audita FAILED; carpeta y base vacías', async () => {
    const config = await makeCopy();
    const other = join(env.root, 'otra.txt');
    generateTestKey(env.ageBin, other);
    const out = await run(config, { keyFile: other });
    expect(out).toMatchObject({ result: 'FAILED', failedStep: 'KEY_MISMATCH' });
    expect(out.message).toContain('Esta clave no es la que usa el sistema');
    expect(await lastAudit()).toMatchObject({
      details: expect.objectContaining({ result: 'FAILED', failedStep: 'KEY_MISMATCH' }),
    });
    expect(await readdir(work)).toEqual([]);
    expect(await tableCount()).toBe(0);
  });

  it('caso 30: una copia con un byte cambiado en el medio -> age la rechaza; FAILED y kiosco_prueba vacía', async () => {
    const config = await makeCopy();
    const [name] = await readdir(join(env.dir, 'bases'));
    const bytes = await readFile(join(env.dir, 'bases', name!));
    const mid = Math.floor(bytes.length / 2);
    bytes[mid] = (bytes[mid] ?? 0) ^ 0xff;
    await mkdir(join(env.root, 'baja'));
    const damaged = join(env.root, 'baja', name!);
    await writeFile(damaged, bytes);
    const out = await run(config, { file: damaged });
    expect(out).toMatchObject({ result: 'FAILED', failedStep: 'DECRYPT' });
    expect(await readdir(work)).toEqual([]);
    expect(await tableCount()).toBe(0);
    expect((await lastAudit()).details).toMatchObject({
      result: 'FAILED',
      failedStep: 'DECRYPT',
      fileName: name,
    });
  });

  it('con una contraseña de kiosco_owner equivocada falla en RESTORE y limpia todo', async () => {
    const config = await makeCopy();
    const out = await run(config, { ownerPassword: 'mal' });
    expect(out).toMatchObject({ result: 'FAILED', failedStep: 'RESTORE' });
    expect(await readdir(work)).toEqual([]);
  });

  it('un adjunto del espejo que no coincide con el original falla en ATTACHMENTS', async () => {
    const config = await makeCopy();
    await writeFile(join(env.uploads, A), 'otro contenido'); // el original cambió después de la copia
    const out = await run(config);
    expect(out).toMatchObject({ result: 'FAILED', failedStep: 'ATTACHMENTS' });
    expect(await tableCount()).toBe(0);
  });

  it('sin copias: FIND_COPY', async () => {
    const made = makeManager({ env, prisma });
    const out = await run(made.config.backup);
    expect(out).toMatchObject({ result: 'FAILED', failedStep: 'FIND_COPY' });
  });

  it('normalizeTypedPrivateKey acepta mayúsculas o minúsculas con espacios y rechaza lo que no es una clave', () => {
    expect(normalizeTypedPrivateKey('age-secret-key-pq-1 qqqq')).toBe('AGE-SECRET-KEY-PQ-1QQQQ');
    expect(normalizeTypedPrivateKey('AGE-SECRET-KEY-1QQQ')).toBeNull(); // no es post-cuántica
    expect(normalizeTypedPrivateKey('hola')).toBeNull();
  });
});
