// Hallazgos del code-review de QA de la Etapa 8 sobre las copias de seguridad (puntos 5, 6 y 7).
// Cada prueba se escribió ANTES del arreglo y falló sin él.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import {
  bases,
  dumpCalls,
  fakeTools,
  generateTestKey,
  makeBackupEnv,
  makeManager,
  type BackupEnv,
} from './backup-helpers';
import type { PrismaClient } from '../src/generated/client';

const prisma = createTestPrisma();
let env: BackupEnv;
beforeEach(async () => {
  env = await makeBackupEnv();
});
afterEach(() => rm(env.root, { recursive: true, force: true }));
afterAll(() => prisma.$disconnect());

const A = `${'a'.repeat(32)}.jpg`;
const B = `${'b'.repeat(32)}.pdf`;

describe('hallazgo 5: runNow pasa por el mismo estado y la misma cola', () => {
  it('mientras corre un runNow el estado es RUNNING y un pedido nuevo queda en cola (no arranca otra copia)', async () => {
    await fakeTools(env, 'slow-real', '0.8');
    const { manager } = makeManager({ env, prisma, sameSecondWaitMs: 50 });
    await manager.init();
    const running = manager.runNow('MANUAL');
    await new Promise((r) => setTimeout(r, 250));
    const status = await manager.getStatus('FULL');
    expect(status.state).toBe('RUNNING');
    expect(status.running).toMatchObject({ reason: 'MANUAL' });
    expect(manager.requestBackup('CASH_CLOSE', 5).status).toBe('QUEUED');
    expect(await running).toMatchObject({ result: 'OK' });
    await manager.whenIdle();
    expect(await dumpCalls(env)).toBe(2); // la del runNow y UNA pendiente, nunca dos a la vez
    expect((await manager.getStatus('FULL')).lastAttempt).toMatchObject({ result: 'OK' });
  });

  it('dos runNow a la vez corren de a una, las dos terminan bien', async () => {
    await fakeTools(env, 'slow-real', '0.5');
    const { manager } = makeManager({ env, prisma, sameSecondWaitMs: 50 });
    await manager.init();
    const [one, two] = await Promise.all([manager.runNow('MANUAL'), manager.runNow('MANUAL')]);
    expect(one).toMatchObject({ result: 'OK' });
    expect(two).toMatchObject({ result: 'OK' });
    expect(await dumpCalls(env)).toBe(2);
  });
});

/** Un Prisma al que se le puede hacer fallar la auditoría. */
function failingAudit(state: { fail: boolean }): PrismaClient {
  return new Proxy(prisma, {
    get(t, p) {
      if (p === 'auditLog') {
        return new Proxy(t.auditLog, {
          get(a, q) {
            if (q === 'create' && state.fail)
              return () => Promise.reject(new Error('sin auditoría'));
            const v = Reflect.get(a, q, a);
            return typeof v === 'function' ? v.bind(a) : v;
          },
        });
      }
      const v = Reflect.get(t, p, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

describe('hallazgo 6: si falla la auditoría del cambio de clave, no se vuelve a cifrar todo cada vez', () => {
  it('CLAVE-PUBLICA.txt se escribe igual, la copia siguiente no recifra el espejo y la auditoría pendiente se registra una vez', async () => {
    await fakeTools(env, 'real');
    await resetDatabase(prisma);
    await writeFile(join(env.uploads, A), 'foto');
    await writeFile(join(env.uploads, B), 'pdf');
    const keyB = join(env.root, 'clave-b.txt');
    const recipientB = generateTestKey(env.ageBin, keyB);
    const first = makeManager({ env, prisma, sameSecondWaitMs: 20 });
    await first.manager.init();
    await first.manager.runNow('MANUAL');

    const state = { fail: true };
    const second = makeManager({
      env,
      prisma: failingAudit(state),
      sameSecondWaitMs: 20,
      config: { BACKUP_AGE_RECIPIENT: recipientB },
    });
    await second.manager.init();
    expect(await second.manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    expect((await readFile(join(env.dir, 'CLAVE-PUBLICA.txt'), 'utf8')).trim()).toBe(recipientB);
    expect(await prisma.auditLog.count({ where: { action: 'BACKUP_KEY_CHANGED' } })).toBe(0);

    const mirrorBytes = async () =>
      Promise.all(
        (await readdir(join(env.dir, 'adjuntos')))
          .sort()
          .map((n) => readFile(join(env.dir, 'adjuntos', n))),
      );
    const before = await mirrorBytes();

    state.fail = false;
    expect(await second.manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    const after = await mirrorBytes();
    expect(after.map((b) => b.toString('base64'))).toEqual(before.map((b) => b.toString('base64')));
    const audit = await prisma.auditLog.findMany({ where: { action: 'BACKUP_KEY_CHANGED' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.details).toEqual({
      oldKeyEnd: env.recipient.slice(-8),
      newKeyEnd: recipientB.slice(-8),
    });
    // Una tercera copia no repite la auditoría.
    await second.manager.runNow('MANUAL');
    expect(await prisma.auditLog.count({ where: { action: 'BACKUP_KEY_CHANGED' } })).toBe(1);
  });

  it('la auditoría pendiente sobrevive a un reinicio (otro BackupManager con la misma carpeta)', async () => {
    await fakeTools(env, 'real');
    await resetDatabase(prisma);
    const keyB = join(env.root, 'clave-b.txt');
    const recipientB = generateTestKey(env.ageBin, keyB);
    const first = makeManager({ env, prisma, sameSecondWaitMs: 20 });
    await first.manager.init();
    await first.manager.runNow('MANUAL');
    const second = makeManager({
      env,
      prisma: failingAudit({ fail: true }),
      sameSecondWaitMs: 20,
      config: { BACKUP_AGE_RECIPIENT: recipientB },
    });
    await second.manager.init();
    await second.manager.runNow('MANUAL');
    const third = makeManager({
      env,
      prisma,
      sameSecondWaitMs: 20,
      config: { BACKUP_AGE_RECIPIENT: recipientB },
    });
    await third.manager.init();
    await third.manager.runNow('MANUAL');
    expect(await prisma.auditLog.count({ where: { action: 'BACKUP_KEY_CHANGED' } })).toBe(1);
  });
});

describe('hallazgo 7: restos .partial del pendrive', () => {
  it('si falla la copia al pendrive, no queda ningún .partial allá', async () => {
    await fakeTools(env, 'real');
    const extra = join(env.root, 'pendrive');
    await mkdir(extra);
    const { manager } = makeManager({
      env,
      prisma,
      config: { BACKUP_EXTRA_DIR: extra },
      mirrorFs: {
        copyFile: async (_from, to) => {
          await writeFile(to, 'a medias'); // escribe algo y se corta
          throw new Error('pendrive desconectado');
        },
      },
    });
    await manager.init();
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    expect((await manager.getStatus('FULL')).extraDir.lastResult).toBe('FAILED');
    expect((await readdir(join(extra, 'bases'))).filter((f) => f.endsWith('.partial'))).toEqual([]);
    expect(await bases(env)).toHaveLength(1);
  });

  it('al arrancar se borran los .partial que quedaron en el pendrive de una copia cortada', async () => {
    await fakeTools(env, 'real');
    const extra = join(env.root, 'pendrive');
    await mkdir(join(extra, 'bases'), { recursive: true });
    await writeFile(join(extra, 'bases', 'kiosco_20261201-100000_manual.dump.age.partial'), 'x');
    await writeFile(join(extra, 'bases', 'kiosco_20261201-090000_manual.dump.age'), 'completa');
    const { manager } = makeManager({ env, prisma, config: { BACKUP_EXTRA_DIR: extra } });
    await manager.init();
    expect(await readdir(join(extra, 'bases'))).toEqual(['kiosco_20261201-090000_manual.dump.age']);
  });
});
