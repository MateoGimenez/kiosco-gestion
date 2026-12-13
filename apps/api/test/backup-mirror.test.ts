// Espejo incremental y cifrado de adjuntos (docs/api/copias-y-auditoria.md 6.2 casos 13, 14 y 25; ADR 006 6.1 y 6.7.3).
// Solo disco: el cifrado se reemplaza por uno falso (el real, con `age`, lo prueba backups.int.test.ts).
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mirrorAttachments,
  mirrorStats,
  syncEncryptedMirror,
  type MirrorFs,
} from '../src/modules/backups/backup.mirror';

const logger = pino({ level: 'silent' });
const NOW = new Date('2026-12-07T00:40:00.000Z');
const TODAY = '2026-12-06';
const A = `${'a'.repeat(32)}.jpg`;
const B = `${'b'.repeat(32)}.pdf`;

let root: string;
let uploads: string;
let backup: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kiosco-mirror-'));
  uploads = join(root, 'uploads');
  backup = join(root, 'copias');
  await mkdir(uploads);
  await mkdir(backup);
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** "Cifrado" falso: antepone la clave al contenido (lo suficiente para ver qué se cifró y con qué). */
const fakeFs = (key = 'A', over: Partial<MirrorFs> = {}): MirrorFs => ({
  encryptFile: async (from, to) => {
    await writeFile(to, `AGE[${key}]:${await readFile(from, 'utf8')}`);
  },
  copyFile,
  ...over,
});
const sync = (fs: MirrorFs = fakeFs(), reencrypt = false) =>
  mirrorAttachments({
    uploadsDir: uploads,
    root: backup,
    today: TODAY,
    now: NOW,
    logger,
    fs,
    reencrypt,
  });
const AGE_A = `${A}.age`;
const AGE_B = `${B}.age`;

describe('espejo de adjuntos', () => {
  it('caso 13: la primera copia deja los dos archivos; la segunda no copia nada', async () => {
    await writeFile(join(uploads, A), 'foto');
    await writeFile(join(uploads, B), 'pdf');
    // Fecha de modificación conocida, para ver que se conserva y que no se vuelve a escribir.
    const old = new Date('2026-11-20T12:00:00Z');
    await utimes(join(uploads, A), old, old);

    const first = await sync();
    expect(first).toMatchObject({ copied: 2, moved: 0, failed: 0, fileCount: 2 });
    expect((await readdir(join(backup, 'adjuntos'))).sort()).toEqual([AGE_A, AGE_B]);
    expect((await stat(join(backup, 'adjuntos', AGE_A))).mtime.getTime()).toBe(old.getTime());

    const mirrored = await stat(join(backup, 'adjuntos', AGE_B));
    const second = await sync();
    expect(second).toMatchObject({ copied: 0, moved: 0, failed: 0, fileCount: 2 });
    // No se volvió a escribir: misma fecha de modificación.
    expect((await stat(join(backup, 'adjuntos', AGE_B))).mtimeMs).toBe(mirrored.mtimeMs);
  });

  it('caso 13: un adjunto borrado en el sistema pasa a adjuntos-borrados\\<hoy>', async () => {
    await writeFile(join(uploads, A), 'foto');
    await writeFile(join(uploads, B), 'pdf');
    await sync();
    await rm(join(uploads, A));
    const r = await sync();
    expect(r).toMatchObject({ copied: 0, moved: 1, failed: 0, fileCount: 1, deletedKeptCount: 1 });
    expect(await readdir(join(backup, 'adjuntos'))).toEqual([AGE_B]);
    expect(await readdir(join(backup, 'adjuntos-borrados', TODAY))).toEqual([AGE_A]);
  });

  it('las carpetas de borrados de hoy-30 o antes se borran (caso 8)', async () => {
    await mkdir(join(backup, 'adjuntos-borrados', '2026-11-06'), { recursive: true });
    await mkdir(join(backup, 'adjuntos-borrados', '2026-11-07'), { recursive: true });
    const r = await sync();
    expect(r.deletedDirsRemoved).toBe(1);
    expect(await readdir(join(backup, 'adjuntos-borrados'))).toEqual(['2026-11-07']);
  });

  it('caso 14: un adjunto que no se puede leer se cuenta como fallido y los demás se copian', async () => {
    await writeFile(join(uploads, A), 'foto');
    await writeFile(join(uploads, B), 'pdf');
    const r = await sync(
      fakeFs('A', {
        encryptFile: async (from, to) => {
          if (from.endsWith(A)) throw new Error('EACCES');
          await writeFile(to, 'cifrado');
        },
      }),
    );
    expect(r).toMatchObject({ copied: 1, failed: 1 });
    expect(await readdir(join(backup, 'adjuntos'))).toEqual([AGE_B]); // ni siquiera queda un .tmp
  });

  it('un temporal que dejó un corte se borra y el archivo se copia entero', async () => {
    await writeFile(join(uploads, A), 'foto');
    await mkdir(join(backup, 'adjuntos'));
    await writeFile(join(backup, 'adjuntos', `${A}.age.tmp`), 'a medias');
    const r = await sync();
    expect(r.copied).toBe(1);
    expect(await readdir(join(backup, 'adjuntos'))).toEqual([AGE_A]);
  });

  it('solo se copian archivos con nombre de adjunto válido', async () => {
    await writeFile(join(uploads, 'notas.txt'), 'x');
    await writeFile(join(uploads, A), 'foto');
    expect(await sync()).toMatchObject({ copied: 1, fileCount: 1 });
  });

  it('nunca queda un adjunto en claro en el espejo (solo `.age`)', async () => {
    await writeFile(join(uploads, A), 'foto');
    await sync();
    expect(await readdir(join(backup, 'adjuntos'))).not.toContain(A);
    expect(await readFile(join(backup, 'adjuntos', AGE_A), 'utf8')).toBe('AGE[A]:foto');
  });

  it('caso 25: con reencrypt se vuelve a cifrar todo con la clave nueva', async () => {
    await writeFile(join(uploads, A), 'foto');
    await sync(fakeFs('A'));
    const same = await sync(fakeFs('B'));
    expect(same.copied).toBe(0); // sin cambio de clave no se toca
    const r = await sync(fakeFs('B'), true);
    expect(r).toMatchObject({ copied: 1, failed: 0 });
    expect(await readFile(join(backup, 'adjuntos', AGE_A), 'utf8')).toBe('AGE[B]:foto');
    expect(await readdir(join(backup, 'adjuntos'))).toEqual([AGE_A]);
  });

  it('caso 26: el pendrive recibe copia byte a byte de lo ya cifrado', async () => {
    await writeFile(join(uploads, A), 'foto');
    await writeFile(join(uploads, B), 'pdf');
    await sync();
    const extra = join(root, 'pendrive');
    await mkdir(extra);
    const args = {
      mainRoot: backup,
      extraRoot: extra,
      today: TODAY,
      now: NOW,
      logger,
      fs: fakeFs(),
      rewriteAll: false,
    };
    expect(await syncEncryptedMirror(args)).toMatchObject({ copied: 2, failed: 0, fileCount: 2 });
    for (const n of [AGE_A, AGE_B]) {
      expect(await readFile(join(extra, 'adjuntos', n))).toEqual(
        await readFile(join(backup, 'adjuntos', n)),
      );
    }
    // Se borra uno en el sistema: pasa a borrados en el espejo principal y en el pendrive.
    await rm(join(uploads, A));
    await sync();
    expect(await syncEncryptedMirror(args)).toMatchObject({ copied: 0, moved: 1 });
    expect(await readdir(join(extra, 'adjuntos-borrados', TODAY))).toEqual([AGE_A]);
  });

  it('sin carpeta de espejo ni borrados, los números son cero', async () => {
    expect(await mirrorStats(join(root, 'no-existe'))).toEqual({
      fileCount: 0,
      totalBytes: 0,
      deletedKeptCount: 0,
    });
  });
});
