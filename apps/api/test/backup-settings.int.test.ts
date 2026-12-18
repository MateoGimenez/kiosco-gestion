// Las copias leen carpeta, pendrive y clave pública de `settings` al empezar cada copia, sin reiniciar; si la columna
// está vacía, vale el .env (ADR 009 sección 11).
import { readdir, readFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bases,
  decryptTo,
  fakeTools,
  generateTestKey,
  makeBackupEnv,
  makeManager,
  type BackupEnv,
} from './backup-helpers';
import { createTestPrisma, resetDatabase } from './db/test-db';

const prisma = createTestPrisma();
let env: BackupEnv;
beforeEach(async () => {
  await resetDatabase(prisma);
  env = await makeBackupEnv();
  await fakeTools(env, 'real');
});
afterEach(() => rm(env.root, { recursive: true, force: true }));
afterAll(() => prisma.$disconnect());

const manager = (config: Record<string, string> = {}) =>
  makeManager({ env, prisma, config, useSettings: true });

describe('copias con settings', () => {
  it('con las columnas vacías usa el .env', async () => {
    const { manager: m } = manager();
    await m.init();
    expect(m.isConfigured).toBe(true);
    expect((await m.runNow('MANUAL')).result).toBe('OK');
    expect(await bases(env)).toHaveLength(1);
  });

  it('carpeta y clave de settings mandan sobre el .env, y cambian sin reiniciar', async () => {
    const key2File = join(env.root, 'clave-2.txt');
    const key2 = generateTestKey(env.ageBin, key2File);
    const dir2 = join(env.root, 'otra-copias');
    await prisma.setting.update({
      where: { id: 1 },
      data: { backupDir: dir2, backupAgeRecipient: key2 },
    });
    const { manager: m } = manager();
    await m.init();
    const first = await m.runNow('MANUAL');
    expect(first.result).toBe('OK');
    // Fue a la carpeta de settings, no a la del .env, y se descifra con la clave de settings.
    expect(await bases(env)).toHaveLength(0);
    const files = await readdir(join(dir2, 'bases'));
    expect(files).toHaveLength(1);
    decryptTo(env, join(dir2, 'bases', files[0]!), join(env.root, 'ok.dump'), key2File);
    expect(() =>
      decryptTo(env, join(dir2, 'bases', files[0]!), join(env.root, 'mal.dump'), env.keyFile),
    ).toThrow();

    // Sin reiniciar: se cambia la carpeta en settings y la copia siguiente va a la nueva.
    const dir3 = join(env.root, 'tercera-copias');
    await prisma.setting.update({ where: { id: 1 }, data: { backupDir: dir3 } });
    expect((await m.runNow('MANUAL')).result).toBe('OK');
    expect(await readdir(join(dir3, 'bases'))).toHaveLength(1);
    expect(await readdir(join(dir2, 'bases'))).toHaveLength(1);

    // Y si se vuelve a NULL, vuelve la del .env.
    await prisma.setting.update({ where: { id: 1 }, data: { backupDir: null } });
    expect((await m.runNow('MANUAL')).result).toBe('OK');
    expect(await bases(env)).toHaveLength(1);
  });

  it('sin BACKUP_DIR en el .env, la carpeta de settings alcanza (después del primer uso)', async () => {
    const { manager: m } = manager({ BACKUP_DIR: '' });
    await m.init();
    expect(m.isConfigured).toBe(false);
    const dir = join(env.root, 'solo-settings');
    await prisma.setting.update({ where: { id: 1 }, data: { backupDir: dir } });
    // Lo que hace el asistente al terminar: se vuelve a leer la configuración.
    await m.syncSettings();
    expect(m.isConfigured).toBe(true);
    expect((await m.runNow('MANUAL')).result).toBe('OK');
    expect(await readdir(join(dir, 'bases'))).toHaveLength(1);
    const status = await m.getStatus('FULL');
    expect(status.state).not.toBe('NOT_CONFIGURED');
  });

  it('la carpeta extra (pendrive) de settings recibe la segunda copia', async () => {
    const extra = join(env.root, 'pendrive');
    await mkdir(extra, { recursive: true });
    await prisma.setting.update({ where: { id: 1 }, data: { backupExtraDir: extra } });
    const { manager: m } = manager();
    await m.init();
    expect((await m.runNow('MANUAL')).result).toBe('OK');
    expect(await readdir(join(extra, 'bases'))).toHaveLength(1);
  });

  it('una carpeta de settings que no se puede usar deja el estado en NOT_CONFIGURED, sin frenar nada', async () => {
    const file = join(env.root, 'archivo.txt');
    await (await import('node:fs/promises')).writeFile(file, 'x');
    await prisma.setting.update({ where: { id: 1 }, data: { backupDir: join(file, 'adentro') } });
    const { manager: m } = manager();
    await m.init();
    expect(m.isConfigured).toBe(false);
    expect((await m.runNow('MANUAL')).result).toBe('FAILED');
    expect(await readFile(file, 'utf8')).toBe('x');
  });

  it('sin useSettings (por defecto) no mira la base', async () => {
    await prisma.setting.update({
      where: { id: 1 },
      data: { backupDir: join(env.root, 'ignorada') },
    });
    const { manager: m } = makeManager({ env, prisma });
    await m.init();
    expect((await m.runNow('MANUAL')).result).toBe('OK');
    expect(await bases(env)).toHaveLength(1);
  });
});
