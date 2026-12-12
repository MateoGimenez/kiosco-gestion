// Retención y control de edad EN MARCHA (docs/api/copias-y-auditoria.md 6.1 y 6.2): la función pura `selectBackupsToDelete`
// ya tiene sus tests (backup-retention.test.ts); acá se prueba que el gestor de copias la aplica de verdad después de
// una copia real (pg_dump y age reales, reloj falso) y que el control corre cada 30 minutos.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_CHECK_INTERVAL_MS } from '../src/modules/backups/backup.service';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { bases, fakeTools, makeBackupEnv, makeManager, type BackupEnv } from './backup-helpers';

const prisma = createTestPrisma();
let env: BackupEnv;
beforeEach(async () => {
  env = await makeBackupEnv();
  await resetDatabase(prisma);
  await fakeTools(env, 'real');
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(env.root, { recursive: true, force: true });
});
afterAll(() => prisma.$disconnect());

// 06/12/2026 21:40 hora de Buenos Aires.
const NOW = new Date('2026-12-07T00:40:00.000Z');

const name = (day: string, time: string, tag = 'cierre') =>
  `kiosco_${day.replaceAll('-', '')}-${time}_${tag}.dump.age`;

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (
    let t = Date.parse(`${from}T00:00:00Z`);
    t <= Date.parse(`${to}T00:00:00Z`);
    t += 86_400_000
  ) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

async function put(folder: string, files: string[]) {
  await mkdir(join(env.dir, folder), { recursive: true });
  for (const f of files) await writeFile(join(env.dir, folder, f), '');
}

describe('la retención corre después de una copia que salió bien', () => {
  it('tres por día durante más de un mes: borra lo que corresponde y guarda la copia nueva', async () => {
    const old = days('2026-11-01', '2026-12-05').flatMap((d) =>
      ['080000', '150000', '233000'].map((t) => name(d, t)),
    );
    await put('bases', old);
    await put('bases', ['notas.txt']);
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });

    const left = (await bases(env)).filter((f) => f.endsWith('.dump.age'));
    const newOne = left.filter((f) => f.endsWith('_manual.dump.age'));
    expect(newOne).toHaveLength(1);
    expect(newOne[0]).toBe('kiosco_20261206-214000_manual.dump.age');
    // Del 01/11 al 06/11 no queda nada; del 07/11 al 29/11 solo la de las 23:30; los últimos 7 días, todo.
    expect(left.filter((f) => /^kiosco_202611(0[1-6])-/.test(f))).toEqual([]);
    for (const d of days('2026-11-07', '2026-11-29')) {
      expect(left.filter((f) => f.includes(`kiosco_${d.replaceAll('-', '')}-`))).toEqual([
        name(d, '233000'),
      ]);
    }
    for (const d of days('2026-11-30', '2026-12-05')) {
      expect(left.filter((f) => f.includes(`kiosco_${d.replaceAll('-', '')}-`))).toHaveLength(3);
    }
    // 23 (una por día) + 18 (6 días x 3) + la nueva.
    expect(left).toHaveLength(42);
    // Lo que no es una copia no se toca.
    expect(await bases(env)).toContain('notas.txt');
  });

  it('PC apagada un mes: nunca quedan menos de 7 copias, contando la de hoy', async () => {
    await put(
      'bases',
      days('2026-01-01', '2026-01-10').map((d) => name(d, '233000')),
    );
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    const left = (await bases(env)).filter((f) => f.endsWith('.dump.age')).sort();
    expect(left).toEqual([
      name('2026-01-05', '233000'),
      name('2026-01-06', '233000'),
      name('2026-01-07', '233000'),
      name('2026-01-08', '233000'),
      name('2026-01-09', '233000'),
      name('2026-01-10', '233000'),
      'kiosco_20261206-214000_manual.dump.age',
    ]);
  });

  it('las carpetas de adjuntos borrados de hoy-30 se borran y la de hoy-29 queda', async () => {
    await put('bases', [name('2026-12-05', '233000')]);
    await mkdir(join(env.dir, 'adjuntos-borrados', '2026-11-06'), { recursive: true });
    await mkdir(join(env.dir, 'adjuntos-borrados', '2026-11-07'), { recursive: true });
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    await manager.init();
    expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
    expect(await readdir(join(env.dir, 'adjuntos-borrados'))).toEqual(['2026-11-07']);
  });

  it('varias copias seguidas con el reloj corriendo no pierden ninguna del día', async () => {
    let now = new Date('2026-12-06T12:00:00.000Z');
    const { manager } = makeManager({ env, prisma, now: () => now });
    await manager.init();
    for (let i = 0; i < 4; i += 1) {
      expect(await manager.runNow('MANUAL')).toMatchObject({ result: 'OK' });
      now = new Date(now.getTime() + 60_000);
    }
    expect((await bases(env)).filter((f) => f.endsWith('.dump.age'))).toHaveLength(4);
    expect((await readdir(env.tmp)).filter((f) => f.endsWith('.partial'))).toEqual([]);
  });
});

describe('control de edad cada 30 minutos', () => {
  it('el intervalo por defecto es de 30 minutos', () => {
    expect(BACKUP_CHECK_INTERVAL_MS).toBe(30 * 60_000);
  });

  it('con el reloj falso, startSchedule() sin argumentos controla a los 30 min, a los 60 min, y se puede parar', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { manager } = makeManager({ env, prisma, now: () => NOW });
    const check = vi.spyOn(manager, 'checkAge').mockResolvedValue(false);
    manager.startSchedule();
    vi.advanceTimersByTime(30 * 60_000 - 1);
    expect(check).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenLastCalledWith('AGE_CHECK');
    vi.advanceTimersByTime(30 * 60_000);
    expect(check).toHaveBeenCalledTimes(2);
    manager.stopSchedule();
    vi.advanceTimersByTime(2 * 60 * 60_000);
    expect(check).toHaveBeenCalledTimes(2);
  });
});
