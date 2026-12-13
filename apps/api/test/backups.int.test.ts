// Copias de seguridad, con `pg_dump` real contra `kiosco_test` (docs/api/copias-y-auditoria.md 6.2) y el estado por la API.
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LoginLimiter } from '../src/modules/auth/login-limiter';
import { buenosAiresDate, formatBackupFileName } from '../src/modules/backups/backup.naming';
import { LOCK_FILE_NAME } from '../src/modules/backups/backup.lock';
import { createTestPrisma, resetDatabase } from './db/test-db';
import {
  bases,
  decryptTo,
  dumpCalls,
  fakeTools,
  makeBackupEnv,
  makeManager,
  testDbPassword,
  tmpFiles,
  type BackupEnv,
} from './backup-helpers';
import { buildTestApp, clientFor, testConfig } from './helpers';
import { example1, openCash, setupSalesWorld, type SalesWorld } from './sales-helpers';

const prisma = createTestPrisma();
let env: BackupEnv;
beforeEach(async () => {
  env = await makeBackupEnv();
});
afterEach(() => rm(env.root, { recursive: true, force: true }));
afterAll(() => prisma.$disconnect());

const HOUR = 3_600_000;
const NOW = new Date('2026-12-07T00:40:00.000Z');

/** Una copia "de prueba" (archivo vacío con nombre válido) hecha hace `ms` milisegundos. */
async function oldCopy(ms: number, reason: 'CASH_CLOSE' | 'MANUAL' = 'CASH_CLOSE', now = NOW) {
  const name = formatBackupFileName(new Date(now.getTime() - ms), reason);
  await mkdir(join(env.dir, 'bases'), { recursive: true });
  await writeFile(join(env.dir, 'bases', name), '');
  return name;
}

/** Descifra la copia con la clave de prueba y la lista con `pg_restore --list` (lo que haría una restauración). */
const restoreList = (file: string) => {
  const plain = join(env.root, 'descifrada.dump');
  decryptTo(env, file, plain);
  return execFileSync('pg_restore', ['--list', plain], { stdio: ['ignore', 'pipe', 'pipe'] });
};

describe('cuándo se hace una copia (casos 1 a 4)', () => {
  it('caso 1: al arrancar, con la última de hace 11 h 59 min, no se hace copia', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    await oldCopy(11 * HOUR + 59 * 60_000);
    expect(await manager.checkAge('STARTUP')).toBe(false);
    await manager.whenIdle();
    expect(await bases(env)).toHaveLength(1);
    expect(await dumpCalls(env)).toBe(0);
    expect((await manager.getStatus('FULL')).state).toBe('OK');
  });

  it('caso 2: con la última de hace 12 h 01 min se hace una copia "arranque"', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    await oldCopy(12 * HOUR + 60_000);
    expect((await manager.getStatus('FULL')).state).toBe('STALE');
    expect(await manager.checkAge('STARTUP')).toBe(true);
    await manager.whenIdle();
    const files = await bases(env);
    expect(files.filter((f) => f.endsWith('_arranque.dump.age'))).toHaveLength(1);
    const status = await manager.getStatus('FULL');
    expect(status.lastAttempt).toMatchObject({
      reason: 'STARTUP',
      result: 'OK',
      cashSessionId: null,
    });
    expect(status.state).toBe('OK');
  });

  it('caso 3: carpeta vacía, o solo con archivos que no cumplen el nombre, también hace una copia', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    await mkdir(join(env.dir, 'bases'), { recursive: true });
    await writeFile(join(env.dir, 'bases', 'notas.txt'), 'x');
    await writeFile(join(env.dir, 'bases', 'Copia de kiosco_20261206-080000_cierre.dump.age'), '');
    expect(await manager.checkAge('STARTUP')).toBe(true);
    await manager.whenIdle();
    expect((await bases(env)).filter((f) => f.endsWith('_arranque.dump.age'))).toHaveLength(1);
    // Lo que no es una copia no se tocó.
    expect(await bases(env)).toContain('notas.txt');
  });

  it('caso 4: el control periódico hace una "control" a las 12 h 01 min y el siguiente no hace nada', async () => {
    await fakeTools(env, 'real');
    let now = NOW;
    const { manager } = makeManager({ env, prisma, now: () => now });
    await manager.init();
    expect((await manager.requestBackup('MANUAL')).status).toBe('STARTED');
    await manager.whenIdle();
    expect(await manager.checkAge('AGE_CHECK')).toBe(false); // recién hecha
    now = new Date(NOW.getTime() + 12 * HOUR + 60_000);
    expect(await manager.checkAge('AGE_CHECK')).toBe(true);
    await manager.whenIdle();
    expect((await bases(env)).filter((f) => f.endsWith('_control.dump.age'))).toHaveLength(1);
    expect(await manager.checkAge('AGE_CHECK')).toBe(false); // otro control enseguida no hace nada
    expect(await dumpCalls(env)).toBe(2);
  });

  it('el control periódico corre solo (setInterval) y se puede parar', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    manager.startSchedule(40);
    await new Promise((r) => setTimeout(r, 400));
    await manager.stop();
    expect((await bases(env)).filter((f) => f.endsWith('_control.dump.age')).length).toBe(1);
  });
});

describe('qué pasa si se corta o falla (casos 5 a 9)', () => {
  it('caso 5: una copia real queda en bases\\ con nombre válido y pg_restore --list la lee', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    expect(manager.requestBackup('CASH_CLOSE', 77).status).toBe('STARTED');
    expect((await manager.getStatus('FULL')).state).toBe('RUNNING');
    await manager.whenIdle();
    const [file] = await bases(env);
    expect(file).toMatch(/^kiosco_\d{8}-\d{6}_cierre\.dump\.age$/);
    expect(restoreList(join(env.dir, 'bases', file!)).length).toBeGreaterThan(100);
    const status = await manager.getStatus('FULL');
    expect(status.lastAttempt).toMatchObject({
      result: 'OK',
      cashSessionId: 77,
      reason: 'CASH_CLOSE',
    });
    expect(status.lastSuccess?.fileName).toBe(file);
    // El temporal se movió: no queda nada en la carpeta temporal salvo (a lo sumo) el bloqueo ya soltado.
    expect((await tmpFiles(env)).filter((f) => f !== LOCK_FILE_NAME)).toEqual([]);
  });

  it('caso 6: dos cierres mientras corre una copia lenta dejan UNA pendiente (2 copias en total, no 3)', async () => {
    await fakeTools(env, 'slow-real', '0.8');
    const { manager } = makeManager({ env, prisma, sameSecondWaitMs: 100 });
    await manager.init();
    expect(manager.requestBackup('CASH_CLOSE', 1).status).toBe('STARTED');
    expect(manager.requestBackup('CASH_CLOSE', 2).status).toBe('QUEUED');
    expect(manager.requestBackup('CASH_CLOSE', 3).status).toBe('QUEUED');
    expect((await manager.getStatus('FULL')).hasPendingRun).toBe(true);
    await manager.whenIdle();
    expect(await dumpCalls(env)).toBe(2);
    expect((await bases(env)).filter((f) => f.endsWith('.dump.age'))).toHaveLength(2);
    // La copia pendiente se hizo por el ÚLTIMO cierre pedido.
    expect((await manager.getStatus('FULL')).lastAttempt?.cashSessionId).toBe(3);
  });

  it('caso 7: una copia interrumpida (parada del servicio) no deja nada con nombre válido ni temporales', async () => {
    await fakeTools(env, 'slow');
    const { manager, text } = makeManager({ env, prisma });
    await manager.init();
    manager.requestBackup('CASH_CLOSE', 5);
    // Se espera a que pg_dump haya empezado a escribir el temporal.
    for (let i = 0; i < 100 && !(await tmpFiles(env)).some((f) => f.endsWith('.partial')); i += 1) {
      await new Promise((r) => setTimeout(r, 30));
    }
    expect((await tmpFiles(env)).some((f) => f.endsWith('.partial'))).toBe(true);
    await manager.stop();
    expect((await bases(env)).filter((f) => f.endsWith('.dump.age'))).toEqual([]);
    expect((await tmpFiles(env)).filter((f) => f.endsWith('.partial'))).toEqual([]);
    const status = await manager.getStatus('FULL');
    expect(status.lastAttempt).toMatchObject({ result: 'FAILED', errorCode: 'BACKUP_INTERRUPTED' });
    expect(text()).toContain('BACKUP_INTERRUPTED');
  });

  it('caso 7 (corte de luz): un .partial que quedó se borra al arrancar; con una copia en curso no', async () => {
    await fakeTools(env, 'real');
    await mkdir(env.tmp, { recursive: true });
    await writeFile(join(env.tmp, 'kiosco_20261206-213512_cierre.dump.partial'), 'a medias');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    expect(await tmpFiles(env)).toEqual([]);
    // Con el archivo de bloqueo de otro proceso vivo (el proceso padre) no se toca.
    await writeFile(join(env.tmp, 'x.dump.partial'), 'otro');
    await writeFile(
      join(env.tmp, LOCK_FILE_NAME),
      JSON.stringify({ pid: process.ppid, startedAt: new Date().toISOString() }),
    );
    await manager.init();
    expect(await tmpFiles(env)).toContain('x.dump.partial');
  });

  it('caso 8: pg_dump que sale con error -> FAILED, nada nuevo y la retención NO corre', async () => {
    await fakeTools(env, 'fail');
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    // Copias viejas que la retención borraría si corriera.
    const veryOld = await oldCopy(60 * 24 * HOUR);
    const other = await oldCopy(59 * 24 * HOUR);
    const newest = await oldCopy(1 * HOUR);
    manager.requestBackup('CASH_CLOSE', 9);
    await manager.whenIdle();
    const status = await manager.getStatus('FULL');
    expect(status).toMatchObject({ state: 'FAILED', errorCode: 'BACKUP_DUMP_FAILED' });
    expect((await bases(env)).sort()).toEqual([veryOld, other, newest].sort());
  });

  it('caso 9: pg_dump que escribe basura -> BACKUP_VERIFY_FAILED y no se mueve a bases\\', async () => {
    await fakeTools(env, 'garbage');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    manager.requestBackup('MANUAL');
    await manager.whenIdle();
    expect(await manager.getStatus('FULL')).toMatchObject({
      state: 'FAILED',
      errorCode: 'BACKUP_VERIFY_FAILED',
    });
    expect(await bases(env)).toEqual([]);
    expect((await tmpFiles(env)).filter((f) => f.endsWith('.partial'))).toEqual([]);
  });

  it('pg_dump que pasa los 10 minutos (acá, 300 ms) se corta con BACKUP_TIMEOUT', async () => {
    await fakeTools(env, 'slow');
    const { manager } = makeManager({ env, prisma, dumpTimeoutMs: 300 });
    await manager.init();
    manager.requestBackup('MANUAL');
    await manager.whenIdle();
    expect((await manager.getStatus('FULL')).errorCode).toBe('BACKUP_TIMEOUT');
    expect(await bases(env)).toEqual([]);
  });

  it('con poco espacio libre falla con BACKUP_DISK_FULL sin escribir nada', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma, getFreeBytes: async () => 1024 });
    await manager.init();
    manager.requestBackup('MANUAL');
    await manager.whenIdle();
    expect((await manager.getStatus('FULL')).errorCode).toBe('BACKUP_DISK_FULL');
    expect(await dumpCalls(env)).toBe(0);
  });

  it('dos copias en el mismo segundo: la segunda espera y no pisa a la primera', async () => {
    await fakeTools(env, 'real');
    const fixed = new Date();
    let calls = 0;
    // El reloj avanza recién después de unas lecturas: así la segunda copia choca con el nombre de la primera.
    const { manager } = makeManager({
      env,
      prisma,
      now: () => (calls++ < 40 ? fixed : new Date(fixed.getTime() + 2000)),
      sameSecondWaitMs: 10,
    });
    await manager.init();
    await manager.runNow('MANUAL');
    await manager.runNow('MANUAL');
    expect((await bases(env)).filter((f) => f.endsWith('.dump.age'))).toHaveLength(2);
  });
});

describe('archivo de bloqueo (entre el servicio y backup:now)', () => {
  it('con una copia de otro proceso vivo en curso, espera y falla con BACKUP_TIMEOUT sin tocar nada', async () => {
    await fakeTools(env, 'real');
    await mkdir(env.tmp, { recursive: true });
    await writeFile(
      join(env.tmp, LOCK_FILE_NAME),
      JSON.stringify({ pid: process.ppid, startedAt: new Date().toISOString() }),
    );
    const { manager } = makeManager({ env, prisma, lockWaitMs: 250 });
    await manager.init();
    const out = await manager.runNow('MANUAL');
    expect(out).toMatchObject({ result: 'FAILED', errorCode: 'BACKUP_TIMEOUT' });
    expect(await dumpCalls(env)).toBe(0);
  });

  it('un bloqueo de más de 30 minutos se considera abandonado', async () => {
    await fakeTools(env, 'real');
    await mkdir(env.tmp, { recursive: true });
    await writeFile(
      join(env.tmp, LOCK_FILE_NAME),
      JSON.stringify({
        pid: process.pid,
        startedAt: new Date(Date.now() - 31 * 60_000).toISOString(),
      }),
    );
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
  });

  it('un bloqueo con el mismo PID que este proceso, que este proceso no tomó, está abandonado (PID reusado tras un corte de luz)', async () => {
    await fakeTools(env, 'real');
    await mkdir(env.tmp, { recursive: true });
    await writeFile(
      join(env.tmp, LOCK_FILE_NAME),
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
    );
    await writeFile(join(env.tmp, 'resto.dump.partial'), 'la base en claro');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    // init() ya lo trata como abandonado y limpia.
    expect(await tmpFiles(env)).not.toContain('resto.dump.partial');
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
  });

  it('al empezar una copia, con el bloqueo tomado, se borra cualquier .partial que haya en la carpeta temporal', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    // Aparece después del arranque (por ejemplo, de una corrida cortada que init() no vio).
    await writeFile(join(env.tmp, 'viejo.dump.partial'), 'la base en claro');
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    expect(await tmpFiles(env)).not.toContain('viejo.dump.partial');
  });

  it('el bloqueo de un proceso que ya no existe se considera abandonado', async () => {
    await fakeTools(env, 'real');
    await mkdir(env.tmp, { recursive: true });
    await writeFile(
      join(env.tmp, LOCK_FILE_NAME),
      JSON.stringify({ pid: 2_000_000_000, startedAt: new Date().toISOString() }),
    );
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
  });
});

describe('configuración que falta o falla: la API arranca igual (casos 10 a 12)', () => {
  it('caso 10: BACKUP_DIR vacío -> NOT_CONFIGURED / BACKUP_DISABLED', async () => {
    const { manager } = makeManager({ env, prisma, config: { BACKUP_DIR: '' }, tools: null });
    await manager.init();
    expect(await manager.getStatus('FULL')).toMatchObject({
      state: 'NOT_CONFIGURED',
      errorCode: 'BACKUP_DISABLED',
    });
    expect(manager.requestBackup('CASH_CLOSE', 1).status).toBe('NOT_CONFIGURED');
  });

  it('caso 11: BACKUP_TMP_DIR en otra unidad -> BACKUP_CONFIG_INVALID', async () => {
    await fakeTools(env, 'real');
    const { manager, text } = makeManager({
      env,
      prisma,
      volumeOf: (path) => (path.startsWith(env.tmp) ? 'D:' : 'C:'),
    });
    await manager.init();
    expect(await manager.getStatus('FULL')).toMatchObject({
      state: 'NOT_CONFIGURED',
      errorCode: 'BACKUP_CONFIG_INVALID',
    });
    expect(text()).toContain('BACKUP_CONFIG_INVALID');
    expect(manager.requestBackup('CASH_CLOSE', 1).status).toBe('NOT_CONFIGURED');
  });

  it('BACKUP_TMP_DIR dentro de BACKUP_DIR, o sin URL de la base -> BACKUP_CONFIG_INVALID', async () => {
    await fakeTools(env, 'real');
    const bad: Record<string, string>[] = [
      { BACKUP_TMP_DIR: join(env.dir, 'tmp') },
      { BACKUP_DATABASE_URL: '' },
      { BACKUP_DATABASE_URL: 'postgresql://kiosco_backup:x@db.ejemplo.com:5432/kiosco' },
      { BACKUP_MAX_AGE_HOURS: '100' },
    ];
    for (const config of bad) {
      const { manager } = makeManager({ env, prisma, config });
      await manager.init();
      expect((await manager.getStatus('FULL')).errorCode, JSON.stringify(Object.keys(config))).toBe(
        'BACKUP_CONFIG_INVALID',
      );
    }
  });

  it('caso 12: PG_BIN_DIR sin pg_dump -> BACKUP_TOOL_NOT_FOUND (y se sigue vendiendo en el mismo test)', async () => {
    const empty = join(env.root, 'vacia');
    await mkdir(empty);
    await resetDatabase(prisma);
    const w = await setupSalesWorld(prisma);
    const { manager } = makeManager({ env, prisma, tools: empty });
    await manager.init();
    expect((await manager.getStatus('FULL')).errorCode).toBe('BACKUP_TOOL_NOT_FOUND');
    // La venta de prueba anda igual.
    const app = buildTestApp('local', {
      prisma,
      backups: manager,
      loginLimiter: new LoginLimiter(testConfig().login),
    });
    const client = clientFor(app, 'local');
    await openCash(w);
    const sale = await client.post('/api/sales', example1(w), w.manager);
    expect(sale.status).toBe(201);
  });

  it('pg_dump más viejo que el servidor -> BACKUP_TOOL_VERSION', async () => {
    await fakeTools(env, 'old-version');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    expect((await manager.getStatus('FULL')).errorCode).toBe('BACKUP_TOOL_VERSION');
  });

  it('carpeta donde no se puede escribir -> BACKUP_DIR_NOT_WRITABLE', async () => {
    await fakeTools(env, 'real');
    await writeFile(join(env.root, 'archivo'), 'x'); // un archivo donde tendría que haber una carpeta
    const { manager } = makeManager({
      env,
      prisma,
      config: { BACKUP_DIR: join(env.root, 'archivo', 'copias') },
    });
    await manager.init();
    expect((await manager.getStatus('FULL')).errorCode).toBe('BACKUP_DIR_NOT_WRITABLE');
  });
});

describe('espejo de adjuntos y segunda copia (casos 13 a 15)', () => {
  const A = `${'a'.repeat(32)}.jpg`;
  const B = `${'b'.repeat(32)}.pdf`;

  it('caso 13: la copia sincroniza los adjuntos y mueve los borrados', async () => {
    await fakeTools(env, 'real');
    await writeFile(join(env.uploads, A), 'foto');
    await writeFile(join(env.uploads, B), 'pdf');
    const { manager } = makeManager({ env, prisma, sameSecondWaitMs: 20 });
    await manager.init();
    await manager.runNow('MANUAL');
    expect((await readdir(join(env.dir, 'adjuntos'))).sort()).toEqual([`${A}.age`, `${B}.age`]);
    // Cifrados de verdad: descifrados con la clave de prueba son iguales byte a byte a los originales.
    decryptTo(env, join(env.dir, 'adjuntos', `${A}.age`), join(env.root, 'a.out'));
    expect(await readFile(join(env.root, 'a.out'), 'utf8')).toBe('foto');
    const before = (await stat(join(env.dir, 'adjuntos', `${B}.age`))).mtimeMs;
    await utimes(join(env.uploads, B), new Date('2026-01-01'), new Date('2026-01-01'));
    await manager.runNow('MANUAL');
    expect((await stat(join(env.dir, 'adjuntos', `${B}.age`))).mtimeMs).toBe(before); // no se volvió a copiar
    await rm(join(env.uploads, A));
    await manager.runNow('MANUAL');
    expect(await readdir(join(env.dir, 'adjuntos'))).toEqual([`${B}.age`]);
    expect(await readdir(join(env.dir, 'adjuntos-borrados', buenosAiresDate(new Date())))).toEqual([
      `${A}.age`,
    ]);
    const status = await manager.getStatus('FULL');
    expect(status.attachments).toMatchObject({ fileCount: 1, deletedKeptCount: 1 });
    expect(status.attachments.totalBytes).toBeGreaterThan(3);
  });

  it('caso 14: un adjunto que no se puede leer deja la base copiada pero FAILED y sin retención', async () => {
    await fakeTools(env, 'real');
    await writeFile(join(env.uploads, A), 'foto');
    const veryOld = await oldCopy(90 * 24 * HOUR, 'MANUAL', new Date());
    const { manager } = makeManager({
      env,
      prisma,
      mirrorFs: { encryptFile: () => Promise.reject(new Error('EACCES')) },
    });
    await manager.init();
    await manager.runNow('MANUAL');
    expect(await manager.getStatus('FULL')).toMatchObject({
      state: 'FAILED',
      errorCode: 'BACKUP_ATTACHMENTS_FAILED',
    });
    const files = await bases(env);
    expect(files).toContain(veryOld); // la retención no corrió
    expect(files.filter((f) => f.endsWith('_manual.dump.age')).length).toBe(2); // la vieja y la nueva (la base sí quedó)
  });

  it('caso 15: BACKUP_EXTRA_DIR que no existe (pendrive desconectado): la principal OK y NOT_FOUND', async () => {
    await fakeTools(env, 'real');
    const { manager, text } = makeManager({
      env,
      prisma,
      config: { BACKUP_EXTRA_DIR: join(env.root, 'pendrive') },
    });
    await manager.init();
    await manager.runNow('MANUAL');
    const status = await manager.getStatus('FULL');
    expect(status.state).toBe('OK');
    expect(status.extraDir).toMatchObject({ isConfigured: true, lastResult: 'NOT_FOUND' });
    expect(await readdir(env.root)).not.toContain('pendrive'); // no se crea la carpeta de la letra que no existe
    expect(text()).toContain('pendrive');
  });

  it('con el pendrive conectado se copia la base y los adjuntos', async () => {
    await fakeTools(env, 'real');
    const extra = join(env.root, 'pendrive');
    await mkdir(extra);
    await writeFile(join(env.uploads, A), 'foto');
    const { manager } = makeManager({ env, prisma, config: { BACKUP_EXTRA_DIR: extra } });
    await manager.init();
    await manager.runNow('MANUAL');
    const status = await manager.getStatus('FULL');
    expect(status.extraDir).toMatchObject({ lastResult: 'OK' });
    expect(status.extraDir.lastCopyAt).not.toBeNull();
    expect((await readdir(join(extra, 'bases'))).some((f) => f.endsWith('_manual.dump.age'))).toBe(
      true,
    );
    expect(await readdir(join(extra, 'adjuntos'))).toEqual([`${A}.age`]);
  });
});

describe('seguridad y respuestas (casos 16 y 17)', () => {
  it('caso 16: la contraseña viaja en PGPASSWORD y no aparece en la línea de comandos ni en el registro', async () => {
    await fakeTools(env, 'real');
    const { manager, text } = makeManager({ env, prisma });
    await manager.init();
    await manager.runNow('MANUAL');
    const password = testDbPassword();
    expect(password.length).toBeGreaterThan(3);
    const calls = await (await import('node:fs/promises')).readFile(env.calls, 'utf8');
    expect(calls).toContain('PGPASSWORD:definida');
    expect(calls).not.toContain(password);
    // El entorno del hijo es mínimo: no lleva JWT_SECRET ni las URLs de la base.
    expect(calls).not.toMatch(/ENV-KEYS:.*(JWT_SECRET|DATABASE_URL)/);
    expect(text()).not.toContain(password);
    expect(JSON.stringify(await manager.getStatus('FULL'))).not.toContain(password);
  });

  it('caso 16 (con un error): el detalle de un pg_dump que falla tampoco lleva la contraseña', async () => {
    await fakeTools(env, 'fail');
    const { manager, text } = makeManager({ env, prisma });
    await manager.init();
    await manager.runNow('MANUAL');
    expect(text()).not.toContain(testDbPassword());
    expect(text()).toContain('BACKUP_DUMP_FAILED');
  });
});

describe('por la API: cierre de caja y GET /api/backups/status (casos 5, 6, 10, 17, 18)', () => {
  let w: SalesWorld;
  beforeEach(async () => {
    await resetDatabase(prisma);
    w = await setupSalesWorld(prisma);
  });

  function appWith(manager: ReturnType<typeof makeManager>['manager']) {
    return clientFor(
      buildTestApp('local', {
        prisma,
        backups: manager,
        loginLimiter: new LoginLimiter(testConfig().login),
      }),
      'local',
    );
  }

  it('caso 5: cerrar la caja responde backup STARTED y deja un _cierre.dump con el id de esa caja', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    const client = appWith(manager);
    const cash = await openCash(w);
    const res = await client.post(
      `/api/cash-sessions/${cash.id}/close`,
      { countedCash: '5000' },
      w.employee,
    );
    expect(res.status).toBe(200);
    expect(res.body.backup).toMatchObject({ status: 'STARTED' });
    expect(Date.parse(res.body.backup.requestedAt)).not.toBeNaN();
    await manager.whenIdle();
    const file = (await bases(env)).find((f) => f.endsWith('_cierre.dump.age'));
    expect(file).toBeDefined();
    expect(restoreList(join(env.dir, 'bases', file!)).length).toBeGreaterThan(100);
    const status = await client.get('/api/backups/status', w.manager);
    expect(status.body.lastAttempt).toMatchObject({
      reason: 'CASH_CLOSE',
      result: 'OK',
      cashSessionId: cash.id,
    });
  });

  it('el cierre del encargado/dueño también trae backup, y un 409 por cerrar dos veces NO dispara otra copia', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    const client = appWith(manager);
    const cash = await openCash(w);
    const first = await client.post(
      `/api/cash-sessions/${cash.id}/close`,
      { countedCash: '5000' },
      w.manager,
    );
    expect(first.status).toBe(200);
    expect(first.body.backup.status).toBe('STARTED');
    expect(first.body.summary).toBeDefined(); // el detalle completo, con `backup` además
    await manager.whenIdle();
    const second = await client.post(
      `/api/cash-sessions/${cash.id}/close`,
      { countedCash: '5000' },
      w.manager,
    );
    expect(second.status).toBe(409);
    await manager.whenIdle();
    expect(await dumpCalls(env)).toBe(1);
    // El GET del detalle NO trae `backup`.
    expect(
      (await client.get(`/api/cash-sessions/${cash.id}`, w.manager)).body.backup,
    ).toBeUndefined();
  });

  it('caso 6 (por la API): el segundo cierre mientras corre una copia responde QUEUED', async () => {
    await fakeTools(env, 'slow-real', '0.8');
    const { manager } = makeManager({ env, prisma, sameSecondWaitMs: 100 });
    await manager.init();
    const client = appWith(manager);
    const a = await openCash(w);
    const r1 = await client.post(
      `/api/cash-sessions/${a.id}/close`,
      { countedCash: '5000' },
      w.employee,
    );
    expect(r1.body.backup.status).toBe('STARTED');
    // `/api/cash-sessions/:id/close` exige una caja abierta distinta: se abre y se cierra otra.
    const b = await openCash(w, w.employee, '100');
    const r2 = await client.post(
      `/api/cash-sessions/${b.id}/close`,
      { countedCash: '100' },
      w.employee,
    );
    expect(r2.body.backup.status).toBe('QUEUED');
    await manager.whenIdle();
    expect(await dumpCalls(env)).toBe(2);
  });

  it('caso 10: sin BACKUP_DIR la API cierra la caja y responde backup NOT_CONFIGURED', async () => {
    const { manager } = makeManager({ env, prisma, config: { BACKUP_DIR: '' }, tools: null });
    await manager.init();
    const client = appWith(manager);
    const cash = await openCash(w);
    const res = await client.post(
      `/api/cash-sessions/${cash.id}/close`,
      { countedCash: '5000' },
      w.employee,
    );
    expect(res.status).toBe(200);
    expect(res.body.backup.status).toBe('NOT_CONFIGURED');
    const status = await client.get('/api/backups/status', w.manager);
    expect(status.body).toMatchObject({ state: 'NOT_CONFIGURED', errorCode: 'BACKUP_DISABLED' });
  });

  it('un error de copias nunca deshace el cierre: pg_dump falla y la caja igual quedó cerrada', async () => {
    await fakeTools(env, 'fail');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    const client = appWith(manager);
    const cash = await openCash(w);
    const res = await client.post(
      `/api/cash-sessions/${cash.id}/close`,
      { countedCash: '5000' },
      w.employee,
    );
    expect(res.status).toBe(200);
    await manager.whenIdle();
    const row = await prisma.cashSession.findUniqueOrThrow({ where: { id: cash.id } });
    expect(row.status).toBe('CLOSED');
    const status = await client.get('/api/backups/status', w.owner);
    expect(status.body).toMatchObject({ state: 'FAILED', errorCode: 'BACKUP_DUMP_FAILED' });
  });

  it('caso 17: el empleado solo ve el estado y el resultado, sin archivos ni tamaños ni rutas', async () => {
    await fakeTools(env, 'real');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    await manager.runNow('MANUAL');
    const client = appWith(manager);
    const employee = await client.get('/api/backups/status', w.employee);
    expect(employee.status).toBe(200);
    expect(Object.keys(employee.body).sort()).toEqual(['lastAttempt', 'state']);
    expect(Object.keys(employee.body.lastAttempt).sort()).toEqual(['finishedAt', 'result']);
    expect(JSON.stringify(employee.body)).not.toMatch(/kiosco_|\.dump|sizeBytes|copies|errorCode/);
    // Encargado y dueño sí ven todo, sin rutas del disco.
    for (const cookie of [w.manager, w.owner]) {
      const full = await client.get('/api/backups/status', cookie);
      expect(full.status).toBe(200);
      expect(full.body.copies).toHaveLength(1);
      expect(full.body.copies[0]).toMatchObject({ reason: 'MANUAL' });
      expect(JSON.stringify(full.body)).not.toContain(env.root);
      expect(JSON.stringify(full.body)).not.toContain(testDbPassword());
    }
    // Sin sesión: 401. Por la puerta remota también se ve (solo lectura).
    expect((await client.get('/api/backups/status')).status).toBe(401);
    const remote = await w.remote.get('/api/backups/status', w.remoteManager);
    expect(remote.status).toBe(200);
  });

  it('caso 18: una copia en curso no atrasa más de 300 ms un paso de venta', async () => {
    await fakeTools(env, 'slow-real', '1');
    const { manager } = makeManager({ env, prisma });
    await manager.init();
    const client = appWith(manager);
    await openCash(w);
    manager.requestBackup('MANUAL');
    expect((await manager.getStatus('FULL')).state).toBe('RUNNING');
    const times: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const t0 = Date.now();
      const res = await client.post('/api/sales', example1(w), w.manager);
      times.push(Date.now() - t0);
      expect(res.status).toBe(201);
    }
    expect((await manager.getStatus('FULL')).state).toBe('RUNNING'); // la copia seguía mientras se vendía
    expect(Math.max(...times), `latencias ${times.join(', ')} ms`).toBeLessThan(300);
    await manager.whenIdle();
  });
});
