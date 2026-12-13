// Variables de copias de seguridad (ADR 006 sección 4): nunca frenan el arranque, los problemas quedan en `problems`.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { testConfig } from './helpers';

const base = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://kiosco:x@localhost:5432/kiosco_test',
  JWT_SECRET: 'a'.repeat(48),
};
const abs = (p: string) => resolve('/', p);

describe('configuración de copias', () => {
  it('sin BACKUP_DIR las copias están apagadas y no hay problemas', () => {
    const c = loadConfig(base).backup;
    expect(c).toMatchObject({
      dir: null,
      tmpDir: null,
      extraDir: null,
      databaseUrl: null,
      pgBinDir: null,
      maxAgeHours: 12,
      problems: [],
    });
  });

  it('una configuración completa se lee sin problemas', () => {
    const c = testConfig({
      BACKUP_DIR: abs('copias'),
      BACKUP_TMP_DIR: abs('data/backup-tmp'),
      BACKUP_EXTRA_DIR: abs('pendrive'),
      BACKUP_DATABASE_URL: 'postgresql://kiosco_backup:clave@127.0.0.1:5432/kiosco',
      PG_BIN_DIR: abs('pg/bin'),
      BACKUP_MAX_AGE_HOURS: '6',
    }).backup;
    expect(c).toMatchObject({
      dir: abs('copias'),
      tmpDir: abs('data/backup-tmp'),
      extraDir: abs('pendrive'),
      pgBinDir: abs('pg/bin'),
      maxAgeHours: 6,
      problems: [],
    });
  });

  it.each([
    ['falta BACKUP_TMP_DIR', { BACKUP_TMP_DIR: '' }, 'BACKUP_TMP_DIR'],
    [
      'BACKUP_TMP_DIR dentro de BACKUP_DIR',
      { BACKUP_TMP_DIR: abs('copias/tmp') },
      'BACKUP_TMP_DIR',
    ],
    ['BACKUP_TMP_DIR igual a BACKUP_DIR', { BACKUP_TMP_DIR: abs('copias') }, 'BACKUP_TMP_DIR'],
    ['falta la URL', { BACKUP_DATABASE_URL: '' }, 'BACKUP_DATABASE_URL'],
    [
      'URL de otro servidor',
      { BACKUP_DATABASE_URL: 'postgresql://u:p@db.ejemplo.com/kiosco' },
      'BACKUP_DATABASE_URL',
    ],
    [
      'URL que no es de PostgreSQL',
      { BACKUP_DATABASE_URL: 'http://localhost/x' },
      'BACKUP_DATABASE_URL',
    ],
    ['horas fuera de rango', { BACKUP_MAX_AGE_HOURS: '73' }, 'BACKUP_MAX_AGE_HOURS'],
    ['horas que no son un número', { BACKUP_MAX_AGE_HOURS: 'doce' }, 'BACKUP_MAX_AGE_HOURS'],
  ])('%s: la API arranca igual (no lanza) y avisa', (_label, over, name) => {
    const c = loadConfig({
      ...base,
      BACKUP_DIR: abs('copias'),
      BACKUP_TMP_DIR: abs('data/backup-tmp'),
      BACKUP_DATABASE_URL: 'postgresql://kiosco_backup:clave@127.0.0.1:5432/kiosco',
      ...over,
    }).backup;
    expect(c.problems.some((p) => p.startsWith(name))).toBe(true);
    // Los problemas nunca incluyen valores (la URL lleva la contraseña).
    expect(c.problems.join(' ')).not.toContain('clave');
  });

  it('acepta localhost y ::1 como servidor de la base', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      const c = loadConfig({
        ...base,
        BACKUP_DIR: abs('copias'),
        BACKUP_TMP_DIR: abs('tmp'),
        BACKUP_DATABASE_URL: `postgresql://u:p@${host}:5432/kiosco`,
      }).backup;
      expect(c.problems, host).toEqual([]);
    }
  });

  it('la clave pública de cifrado: falta, válida, mal formada o PRIVADA (nunca se guarda ni se repite)', () => {
    const pub = `age1pq1${'q'.repeat(40)}`;
    const priv = 'AGE-SECRET-KEY-PQ-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ';
    const read = (v?: string) =>
      loadConfig({ ...base, ...(v === undefined ? {} : { BACKUP_AGE_RECIPIENT: v }) }).backup;
    expect(read()).toMatchObject({ ageRecipient: null, ageRecipientProblem: 'MISSING' });
    expect(read(pub)).toMatchObject({ ageRecipient: pub, ageRecipientProblem: null });
    expect(read('basura')).toMatchObject({ ageRecipient: null, ageRecipientProblem: 'INVALID' });
    // Clave X25519 vieja (sin pq1): no se acepta.
    expect(read(`age1${'q'.repeat(58)}`)).toMatchObject({ ageRecipientProblem: 'INVALID' });
    const p = read(priv);
    expect(p).toMatchObject({ ageRecipient: null, ageRecipientProblem: 'PRIVATE_KEY' });
    expect(JSON.stringify(p)).not.toContain('SECRET');
  });

  it('AGE_BIN_DIR se lee como ruta absoluta (vacía = PATH)', () => {
    expect(loadConfig(base).backup.ageBinDir).toBeNull();
    expect(loadConfig({ ...base, AGE_BIN_DIR: abs('kiosco/tools/age') }).backup.ageBinDir).toBe(
      abs('kiosco/tools/age'),
    );
  });
});
