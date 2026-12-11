// Retención H-18 b y nombres de copias (docs/api/copias-y-auditoria.md 6.1). Funciones puras, con fechas concretas.
// `now` = 06/12/2026 21:40 (Buenos Aires) = 07/12/2026 00:40 UTC.
import { describe, expect, it } from 'vitest';
import {
  buenosAiresDate,
  formatBackupFileName,
  parseBackupFileName,
} from '../src/modules/backups/backup.naming';
import {
  isBackupStale,
  selectBackupsToDelete,
  selectDeletedAttachmentDirsToDelete,
} from '../src/modules/backups/backup.retention';

const NOW = new Date('2026-12-07T00:40:00.000Z');

/** `kiosco_AAAAMMDD-HHMMSS_cierre.dump.age` de un día `YYYY-MM-DD` y una hora `HHMMSS`. */
const name = (day: string, time: string, tag = 'cierre') =>
  `kiosco_${day.replaceAll('-', '')}-${time}_${tag}.dump.age`;

/** Todos los días entre dos fechas (ambas incluidas). */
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

describe('nombres de copias (ADR 006 6.3)', () => {
  it('arma el nombre con la hora de Buenos Aires', () => {
    // 07/12 00:35:12 UTC = 06/12 21:35:12 en Buenos Aires.
    expect(formatBackupFileName(new Date('2026-12-07T00:35:12.000Z'), 'CASH_CLOSE')).toBe(
      'kiosco_20261206-213512_cierre.dump.age',
    );
    expect(formatBackupFileName(new Date('2026-12-07T00:35:12.000Z'), 'STARTUP')).toBe(
      'kiosco_20261206-213512_arranque.dump.age',
    );
    expect(formatBackupFileName(new Date('2026-12-07T00:35:12.000Z'), 'AGE_CHECK')).toContain(
      '_control',
    );
    expect(formatBackupFileName(new Date('2026-12-07T00:35:12.000Z'), 'MANUAL')).toContain(
      '_manual',
    );
  });

  it('interpreta el nombre y devuelve el instante real', () => {
    const p = parseBackupFileName('kiosco_20261206-213512_cierre.dump.age');
    expect(p).toMatchObject({ date: '2026-12-06', time: '213512', reason: 'CASH_CLOSE' });
    expect(p?.createdAt.toISOString()).toBe('2026-12-07T00:35:12.000Z');
  });

  it('solo cuenta el nombre exacto', () => {
    for (const bad of [
      'notas.txt',
      'kiosco_20261101-080000_cierre.dump.partial',
      'kiosco_20261101-080000_cierre.dump.age.partial',
      'kiosco_20261101-080000_cierre.dump', // sin cifrar (formato de antes del 2026-12-10): no es una copia válida
      'Copia de kiosco_20261101-080000_cierre.dump',
      'kiosco_2026111-080000_cierre.dump',
      'kiosco_20261101-080000_otro.dump',
      'kiosco_20261131-080000_cierre.dump', // 31 de noviembre no existe
      'kiosco_20261101-250000_cierre.dump', // 25 horas
    ]) {
      expect(parseBackupFileName(bad), bad).toBeNull();
    }
  });

  it('el día de calendario es el de Buenos Aires', () => {
    expect(buenosAiresDate(new Date('2026-12-07T00:40:00.000Z'))).toBe('2026-12-06');
  });
});

/** Las 7 copias de base del contrato: una de las 23:30 por día del 30/11 al 06/12. */
const baseCopies = () => days('2026-11-30', '2026-12-06').map((d) => name(d, '233000'));

describe('selectBackupsToDelete (H-18 b)', () => {
  it('caso 1: tres por día del 01/11 al 06/12 deja 44 y borra 64', () => {
    const files = days('2026-11-01', '2026-12-06').flatMap((d) => [
      name(d, '080000'),
      name(d, '150000'),
      name(d, '233000'),
    ]);
    expect(files).toHaveLength(108);
    const { toDelete, clockWarning } = selectBackupsToDelete(files, NOW);
    expect(clockWarning).toBe(false);
    // 18 archivos del 01/11 al 06/11 + 46 (las de 08:00 y 15:00 del 07/11 al 29/11).
    expect(toDelete).toHaveLength(64);
    for (const d of days('2026-11-01', '2026-11-06')) {
      for (const t of ['080000', '150000', '233000']) expect(toDelete).toContain(name(d, t));
    }
    for (const d of days('2026-11-07', '2026-11-29')) {
      expect(toDelete).toContain(name(d, '080000'));
      expect(toDelete).toContain(name(d, '150000'));
      expect(toDelete).not.toContain(name(d, '233000'));
    }
    for (const d of days('2026-11-30', '2026-12-06')) {
      for (const t of ['080000', '150000', '233000']) expect(toDelete).not.toContain(name(d, t));
    }
    expect(files.length - toDelete.length).toBe(44);
  });

  it('caso 2: del mismo día se guarda la más nueva por hora', () => {
    const a = 'kiosco_20261129-020000_arranque.dump.age';
    const b = 'kiosco_20261129-233000_cierre.dump.age';
    expect(selectBackupsToDelete([a, b, ...baseCopies()], NOW).toDelete).toEqual([a]);
  });

  it('caso 3: hoy-29 se guarda y hoy-30 se borra', () => {
    const keep = name('2026-11-07', '233000');
    const drop = name('2026-11-06', '233000');
    expect(selectBackupsToDelete([keep, drop, ...baseCopies()], NOW).toDelete).toEqual([drop]);
  });

  it('caso 9: tres copias de octubre, ninguna de hoy: no se borra nada (el piso vale siempre)', () => {
    const files = ['20261001', '20261002', '20261003'].map(
      (d) => `kiosco_${d}-233000_cierre.dump.age`,
    );
    expect(selectBackupsToDelete(files, NOW)).toEqual({ toDelete: [], clockWarning: false });
  });

  it('caso 4: lo que no cumple el nombre exacto no se toca', () => {
    const odd = [
      'notas.txt',
      'kiosco_20261101-080000_cierre.dump.partial',
      'kiosco_20261101-080000_cierre.dump.age.partial',
      'kiosco_20261101-080000_cierre.dump', // sin cifrar (formato de antes del 2026-12-10): no es una copia válida
      'Copia de kiosco_20261101-080000_cierre.dump',
      'kiosco_2026111-080000_cierre.dump',
      'viejas',
    ];
    // Con el juego de copias del caso 1 de base: lo que no cumple el nombre exacto nunca se borra.
    const valid = days('2026-11-01', '2026-12-06').flatMap((d) => [
      name(d, '080000'),
      name(d, '233000'),
    ]);
    const { toDelete } = selectBackupsToDelete([...odd, ...valid], NOW);
    expect(toDelete.length).toBeGreaterThan(0);
    for (const o of odd) expect(toDelete).not.toContain(o);
    for (const d of toDelete) expect(valid).toContain(d);
  });

  it('caso 5: una copia de más de un día en el futuro frena todo y avisa del reloj', () => {
    const files = [
      ...days('2026-12-01', '2026-12-06').map((d) => name(d, '233000')),
      name('2026-12-15', '100000'),
      name('2026-10-01', '100000'), // vieja: tampoco se borra
    ];
    expect(selectBackupsToDelete(files, NOW)).toEqual({ toDelete: [], clockWarning: true });
  });

  it('una copia de mañana (reloj adelantado un día) todavía no frena', () => {
    const files = [
      name('2026-12-07', '100000'),
      name('2026-10-01', '100000'),
      name('2026-12-06', '100000'),
    ];
    const r = selectBackupsToDelete(files, NOW);
    expect(r.clockWarning).toBe(false);
  });

  it('caso 6: una sola copia, aunque sea muy vieja, nunca se borra', () => {
    expect(selectBackupsToDelete([name('2025-01-01', '080000')], NOW)).toEqual({
      toDelete: [],
      clockWarning: false,
    });
  });

  it('caso 7: nunca quedan menos de 7 copias (reloj adelantado o PC apagada un mes)', () => {
    const old = Array.from({ length: 10 }, (_, i) => name('2026-01-01', `0${i}0000`));
    const today = name('2026-12-06', '213512');
    const { toDelete } = selectBackupsToDelete([...old, today], NOW);
    // Se borran las 4 más antiguas y quedan 7: la de hoy y las 6 más nuevas de las viejas.
    expect(toDelete).toEqual(old.slice(0, 4));
    expect(toDelete).not.toContain(today);
  });

  it('el piso de 7 no se pasa de lo que hay', () => {
    const old = [name('2026-01-01', '080000'), name('2026-01-02', '080000')];
    const { toDelete } = selectBackupsToDelete([...old, name('2026-12-06', '213512')], NOW);
    expect(toDelete).toEqual([]);
  });

  it('no hay copias: no hace nada', () => {
    expect(selectBackupsToDelete([], NOW)).toEqual({ toDelete: [], clockWarning: false });
    expect(selectBackupsToDelete(['notas.txt'], NOW)).toEqual({
      toDelete: [],
      clockWarning: false,
    });
  });
});

describe('adjuntos-borrados (caso 8)', () => {
  it('borra la carpeta de hoy-30 y deja la de hoy-29', () => {
    expect(selectDeletedAttachmentDirsToDelete(['2026-11-06', '2026-11-07', 'otra'], NOW)).toEqual([
      '2026-11-06',
    ]);
  });
});

describe('isBackupStale (NF-04: 12 horas)', () => {
  const twelveHours = (min: number) => new Date(NOW.getTime() - (12 * 60 + min) * 60_000);
  it('11 h 59 min no es vieja; 12 h 01 min sí', () => {
    expect(isBackupStale(twelveHours(-1), NOW, 12)).toBe(false);
    expect(isBackupStale(twelveHours(1), NOW, 12)).toBe(true);
  });
  it('sin copias es vieja', () => {
    expect(isBackupStale(null, NOW, 12)).toBe(true);
  });
});
