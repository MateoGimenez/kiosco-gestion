// Cifrado de las copias (ADR 006 6.7; docs/api/copias-y-auditoria.md 6.2 casos 19 a 27 y 31 a 32), con `age` 1.3.2 real y
// un par de claves de prueba generado por el test en una carpeta temporal.
import { createHash } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LoginLimiter } from '../src/modules/auth/login-limiter';
import { isRestoreTestDue } from '../src/modules/backups/backup.service';
import { createTestPrisma, resetDatabase } from './db/test-db';
import {
  bases,
  decryptTo,
  fakeAge,
  fakeTools,
  generateTestKey,
  makeBackupEnv,
  makeManager,
  tmpFiles,
  type BackupEnv,
} from './backup-helpers';
import { buildTestApp, clientFor, testConfig } from './helpers';
import { setupSalesWorld } from './sales-helpers';

const prisma = createTestPrisma();
let env: BackupEnv;
beforeEach(async () => {
  env = await makeBackupEnv();
});
afterEach(() => rm(env.root, { recursive: true, force: true }));
afterAll(() => prisma.$disconnect());

const A = `${'a'.repeat(32)}.jpg`;
const B = `${'b'.repeat(32)}.pdf`;
const AGE_HEADER = 'age-encryption.org/v1';

/** Todos los archivos (recursivo) de una carpeta, con su ruta completa. */
async function allFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await allFiles(path)));
    else out.push(path);
  }
  return out;
}

async function expectOnlyEncrypted(dir: string) {
  const files = (await allFiles(dir)).filter((f) => !f.endsWith('CLAVE-PUBLICA.txt'));
  expect(files.length).toBeGreaterThan(0);
  for (const f of files) {
    const head = (await readFile(f)).subarray(0, 64);
    expect(head.toString('latin1').startsWith(AGE_HEADER), f).toBe(true);
    expect(head.subarray(0, 5).toString('latin1')).not.toBe('PGDMP');
    expect(head.subarray(0, 4).toString('latin1')).not.toBe('%PDF');
    expect([...head.subarray(0, 3)]).not.toEqual([0xff, 0xd8, 0xff]);
  }
}

const sha = async (f: string) => createHash('sha256').update(await readFile(f)).digest('hex');

describe('nada en claro (casos 19, 20 y 26)', () => {
  it('caso 19 y 26: BACKUP_DIR y el pendrive solo tienen archivos age; el pendrive es idéntico y trae CLAVE-PUBLICA.txt', async () => {
    await fakeTools(env, 'real');
    const extra = join(env.root, 'pendrive');
    await mkdir(extra);
    await writeFile(join(env.uploads, A), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    await writeFile(join(env.uploads, B), '%PDF-1.4 contenido');
    const { manager } = makeManager({ env, prisma, config: { BACKUP_EXTRA_DIR: extra } });
    await manager.init();
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    await expectOnlyEncrypted(env.dir);
    await expectOnlyEncrypted(extra);
    // El volcado descifrado sí es un dump de PostgreSQL.
    const [name] = await bases(env);
    decryptTo(env, join(env.dir, 'bases', name!), join(env.root, 'x.dump'));
    expect((await readFile(join(env.root, 'x.dump'))).subarray(0, 5).toString()).toBe('PGDMP');
    // Pendrive: mismos archivos, mismo SHA-256, y CLAVE-PUBLICA.txt.
    for (const rel of [
      join('bases', name!),
      join('adjuntos', `${A}.age`),
      join('adjuntos', `${B}.age`),
    ]) {
      expect(await sha(join(extra, rel)), rel).toBe(await sha(join(env.dir, rel)));
    }
    for (const root of [env.dir, extra]) {
      expect((await readFile(join(root, 'CLAVE-PUBLICA.txt'), 'utf8')).trim()).toBe(env.recipient);
    }
    // Y descifrados, los adjuntos son iguales a los originales.
    decryptTo(env, join(env.dir, 'adjuntos', `${B}.age`), join(env.root, 'b.out'));
    expect(await readFile(join(env.root, 'b.out'), 'utf8')).toBe('%PDF-1.4 contenido');
  });

  it('caso 20: pg_restore --list corre sobre el claro ANTES de age, y al final no queda ningún .partial', async () => {
    await fakeTools(env, 'real');
    const dir = await fakeAge(env, 'spy');
    const { manager } = makeManager({ env, prisma, config: { AGE_BIN_DIR: dir } });
    await manager.init();
    await manager.runNow('MANUAL');
    const calls = (await readFile(env.calls, 'utf8')).split('\n');
    const restoreAt = calls.indexOf('RESTORE-LIST');
    const ageAt = calls.findIndex((l) => l.startsWith('AGE-RUN') && l.includes('.dump.partial'));
    expect(restoreAt).toBeGreaterThanOrEqual(0);
    expect(ageAt).toBeGreaterThan(restoreAt);
    expect((await tmpFiles(env)).filter((f) => f.endsWith('.partial'))).toEqual([]);
  });
});

describe('sin clave o con herramientas que fallan (casos 21 a 24)', () => {
  it('caso 21: BACKUP_AGE_RECIPIENT vacía -> BACKUP_KEY_MISSING, nada escrito y se sigue vendiendo', async () => {
    await fakeTools(env, 'real');
    await resetDatabase(prisma);
    const w = await setupSalesWorld(prisma);
    const { manager } = makeManager({ env, prisma, config: { BACKUP_AGE_RECIPIENT: '' } });
    await manager.init();
    expect(await manager.getStatus('FULL')).toMatchObject({
      state: 'NOT_CONFIGURED',
      errorCode: 'BACKUP_KEY_MISSING',
      encryption: { recipientHint: null },
    });
    expect(manager.requestBackup('CASH_CLOSE', 1).status).toBe('NOT_CONFIGURED');
    expect(await bases(env)).toEqual([]);
    expect((await tmpFiles(env)).filter((f) => !f.startsWith('.'))).toEqual([]);
    expect(w.manager).toBeDefined();
  });

  it('caso 22: basura, clave X25519 vieja y clave PRIVADA -> BACKUP_KEY_INVALID; la privada no aparece en el registro', async () => {
    await fakeTools(env, 'real');
    const secret = generateTestKeySecret();
    const cases = ['basura', `age1${'q'.repeat(58)}`, secret, `age1pq1${'q'.repeat(60)}`];
    for (const value of cases) {
      const { manager, text } = makeManager({
        env,
        prisma,
        config: { BACKUP_AGE_RECIPIENT: value },
      });
      await manager.init();
      expect(await manager.getStatus('FULL'), value.slice(0, 12)).toMatchObject({
        state: 'NOT_CONFIGURED',
        errorCode: 'BACKUP_KEY_INVALID',
      });
      expect(JSON.stringify(await manager.getStatus('FULL'))).not.toContain(secret);
      if (value === secret) {
        expect(text()).toContain('clave PRIVADA');
        // Ningún pedazo del valor (ni siquiera un tramo corto).
        for (let i = 0; i + 12 <= secret.length; i += 6) {
          expect(text()).not.toContain(secret.slice(i, i + 12));
        }
      }
    }
  });

  function generateTestKeySecret(): string {
    // Se saca de la clave privada de prueba del entorno del test (nunca se escribe en el repo).
    const raw = require('node:fs').readFileSync(env.keyFile, 'utf8') as string;
    return raw
      .split('\n')
      .find((l) => l.startsWith('AGE-SECRET-KEY-'))!
      .trim();
  }

  it('caso 23: AGE_BIN_DIR sin age, o sin age-inspect -> BACKUP_TOOL_NOT_FOUND', async () => {
    await fakeTools(env, 'real');
    const noAge = join(env.root, 'sin-age');
    await mkdir(noAge);
    const noInspect = join(env.root, 'sin-inspect');
    await mkdir(noInspect);
    await symlink(join(env.ageBin, 'age'), join(noInspect, 'age'));
    for (const dir of [noAge, noInspect]) {
      const { manager } = makeManager({ env, prisma, config: { AGE_BIN_DIR: dir } });
      await manager.init();
      expect((await manager.getStatus('FULL')).errorCode).toBe('BACKUP_TOOL_NOT_FOUND');
    }
  });

  it('age más viejo que 1.3 -> BACKUP_TOOL_VERSION', async () => {
    await fakeTools(env, 'real');
    const dir = await fakeAge(env, 'old-version');
    const { manager } = makeManager({ env, prisma, config: { AGE_BIN_DIR: dir } });
    await manager.init();
    expect((await manager.getStatus('FULL')).errorCode).toBe('BACKUP_TOOL_VERSION');
  });

  it.each(['fail', 'not-age'] as const)(
    'caso 24: age falso (%s) -> BACKUP_ENCRYPT_FAILED, nada nuevo, claro borrado y sin retención',
    async (kind) => {
      await fakeTools(env, 'real');
      const dir = await fakeAge(env, kind);
      const { manager } = makeManager({ env, prisma, config: { AGE_BIN_DIR: dir } });
      await manager.init();
      await mkdir(join(env.dir, 'bases'), { recursive: true });
      const old = 'kiosco_20250101-080000_cierre.dump.age';
      await writeFile(join(env.dir, 'bases', old), '');
      await manager.runNow('MANUAL');
      expect(await manager.getStatus('FULL')).toMatchObject({
        state: 'FAILED',
        errorCode: 'BACKUP_ENCRYPT_FAILED',
      });
      expect(await bases(env)).toEqual([old]);
      expect((await tmpFiles(env)).filter((f) => f.endsWith('.partial'))).toEqual([]);
    },
  );
});

describe('cambio de clave (caso 25)', () => {
  it('cifra con la nueva, vuelve a cifrar el espejo, actualiza CLAVE-PUBLICA.txt y audita', async () => {
    await fakeTools(env, 'real');
    await resetDatabase(prisma);
    await writeFile(join(env.uploads, A), 'foto');
    await writeFile(join(env.uploads, B), 'pdf');
    const keyB = join(env.root, 'clave-b.txt');
    const recipientB = generateTestKey(env.ageBin, keyB);
    const a = makeManager({ env, prisma, sameSecondWaitMs: 20 });
    await a.manager.init();
    await a.manager.runNow('MANUAL');
    expect(await prisma.auditLog.count({ where: { action: 'BACKUP_KEY_CHANGED' } })).toBe(0);

    const b = makeManager({
      env,
      prisma,
      sameSecondWaitMs: 20,
      config: { BACKUP_AGE_RECIPIENT: recipientB },
    });
    await b.manager.init();
    await b.manager.runNow('MANUAL');
    const second = (await bases(env)).sort().at(-1)!;
    // La nueva abre con B y no con A.
    decryptTo(env, join(env.dir, 'bases', second), join(env.root, 'n.dump'), keyB);
    expect(() =>
      decryptTo(env, join(env.dir, 'bases', second), join(env.root, 'n2.dump'), env.keyFile),
    ).toThrow();
    // Todo el espejo abre con B.
    for (const n of [`${A}.age`, `${B}.age`]) {
      decryptTo(env, join(env.dir, 'adjuntos', n), join(env.root, `${n}.out`), keyB);
    }
    expect((await readFile(join(env.dir, 'CLAVE-PUBLICA.txt'), 'utf8')).trim()).toBe(recipientB);
    const audit = await prisma.auditLog.findMany({ where: { action: 'BACKUP_KEY_CHANGED' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entityType: 'Backup', channel: 'SCRIPT', userId: null });
    expect(audit[0]!.details).toEqual({
      oldKeyEnd: env.recipient.slice(-8),
      newKeyEnd: recipientB.slice(-8),
    });
    expect(JSON.stringify(audit[0]!.details)).not.toContain(recipientB);
  });

  it('si se corta en medio del recifrado, CLAVE-PUBLICA.txt sigue en la vieja y la copia siguiente termina', async () => {
    await fakeTools(env, 'real');
    await resetDatabase(prisma);
    await writeFile(join(env.uploads, A), 'foto');
    await writeFile(join(env.uploads, B), 'pdf');
    const keyB = join(env.root, 'clave-b.txt');
    const recipientB = generateTestKey(env.ageBin, keyB);
    const a = makeManager({ env, prisma, sameSecondWaitMs: 20 });
    await a.manager.init();
    await a.manager.runNow('MANUAL');

    const failing = makeManager({
      env,
      prisma,
      sameSecondWaitMs: 20,
      config: { BACKUP_AGE_RECIPIENT: recipientB },
      mirrorFs: {
        encryptFile: async (from) => {
          if (from.endsWith(B)) throw new Error('corte');
        },
      },
    });
    await failing.manager.init();
    await failing.manager.runNow('MANUAL');
    expect((await readFile(join(env.dir, 'CLAVE-PUBLICA.txt'), 'utf8')).trim()).toBe(env.recipient);

    const ok = makeManager({
      env,
      prisma,
      sameSecondWaitMs: 20,
      config: { BACKUP_AGE_RECIPIENT: recipientB },
    });
    await ok.manager.init();
    expect(await ok.manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    for (const n of [`${A}.age`, `${B}.age`]) {
      decryptTo(env, join(env.dir, 'adjuntos', n), join(env.root, `${n}.out`), keyB);
    }
    expect((await readFile(join(env.dir, 'CLAVE-PUBLICA.txt'), 'utf8')).trim()).toBe(recipientB);
    expect(await prisma.auditLog.count({ where: { action: 'BACKUP_KEY_CHANGED' } })).toBe(1);
  });
});

describe('estado: cifrado y prueba de restauración (casos 27, 31 y 32)', () => {
  const NOW = new Date('2026-12-10T15:00:00.000Z');
  const DAY = 86_400_000;
  const addTest = (daysAgo: number, result: 'OK' | 'FAILED', fileName = 'kiosco_x.dump.age') =>
    prisma.auditLog.create({
      data: {
        action: 'BACKUP_RESTORE_TEST',
        entityType: 'Backup',
        channel: 'SCRIPT',
        details: { result, fileName },
        createdAt: new Date(NOW.getTime() - daysAgo * DAY),
      },
    });

  beforeEach(() => resetDatabase(prisma));

  it('caso 27: el dueño ve recipientHint y la última prueba; sin pruebas es null', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    let s = await manager.getStatus('FULL', { isOwner: true });
    expect(s.encryption.recipientHint).toBe(`…${env.recipient.slice(-8)}`);
    expect(s.lastRestoreTest).toBeNull();
    await addTest(40, 'OK');
    await addTest(3, 'FAILED', 'kiosco_20261207-100000_cierre.dump.age');
    s = await manager.getStatus('FULL', { isOwner: true });
    expect(s.lastRestoreTest).toEqual({
      at: new Date(NOW.getTime() - 3 * DAY).toISOString(),
      result: 'FAILED',
      fileName: 'kiosco_20261207-100000_cierre.dump.age',
    });
    // La clave completa no se devuelve.
    expect(JSON.stringify(s)).not.toContain(env.recipient);
    // El empleado no recibe ninguno de los dos.
    const pub = await manager.getStatus('PUBLIC');
    expect(JSON.stringify(pub)).not.toMatch(/encryption|lastRestoreTest|recipientHint/);
  });

  it('caso 31 (H-87 a): 30 días -> false; 32 días -> true; última fallida -> true; nunca hubo -> true', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    const due = async () => (await manager.getStatus('FULL', { isOwner: true })).restoreTestDue;
    expect(await due()).toBe(true); // nunca hubo una prueba
    await addTest(30, 'OK');
    expect(await due()).toBe(false);
    await prisma.auditLog.deleteMany();
    await addTest(32, 'OK');
    expect(await due()).toBe(true);
    await prisma.auditLog.deleteMany();
    await addTest(10, 'OK');
    await addTest(1, 'FAILED'); // la última falló, aunque hubo una buena hace poco
    expect(await due()).toBe(true);
  });

  it('caso 32: el encargado no recibe restoreTestDue (por la API tampoco); el dueño sí', async () => {
    await fakeTools(env, 'real');
    const w = await setupSalesWorld(prisma);
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    const client = clientFor(
      buildTestApp('local', {
        prisma,
        backups: manager,
        loginLimiter: new LoginLimiter(testConfig().login),
      }),
      'local',
    );
    const owner = await client.get('/api/backups/status', w.owner);
    expect(owner.body.restoreTestDue).toBe(true);
    expect(owner.body.encryption.recipientHint).toBe(`…${env.recipient.slice(-8)}`);
    const mgr = await client.get('/api/backups/status', w.manager);
    expect(mgr.status).toBe(200);
    expect('restoreTestDue' in mgr.body).toBe(false);
    expect(mgr.body.lastRestoreTest).toBeNull();
    const emp = await client.get('/api/backups/status', w.employee);
    expect(Object.keys(emp.body).sort()).toEqual(['lastAttempt', 'state']);
  });

  it('isRestoreTestDue: el límite es MÁS de 31 días', () => {
    const ok = { result: 'OK' as const };
    const at = (d: number) => new Date(NOW.getTime() - d * DAY);
    expect(isRestoreTestDue(ok, at(31), NOW)).toBe(false);
    expect(isRestoreTestDue(ok, at(31.01), NOW)).toBe(true);
    expect(isRestoreTestDue(null, null, NOW)).toBe(true);
  });
});

// Evita avisos por imports que solo usa algún test según la plataforma.
void chmod;
void stat;
