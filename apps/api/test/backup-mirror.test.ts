// Espejo incremental de adjuntos (docs/api/copias-y-auditoria.md 6.2 casos 13 y 14; ADR 006 6.1). Solo disco.
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mirrorAttachments, mirrorStats } from '../src/modules/backups/backup.mirror';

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

const sync = (fs?: Parameters<typeof mirrorAttachments>[5]) =>
  mirrorAttachments(uploads, backup, TODAY, NOW, logger, fs);

describe('espejo de adjuntos', () => {
  it('caso 13: la primera copia deja los dos archivos; la segunda no copia nada', async () => {
    await writeFile(join(uploads, A), 'foto');
    await writeFile(join(uploads, B), 'pdf');
    // Fecha de modificación conocida, para ver que se conserva y que no se vuelve a escribir.
    const old = new Date('2026-11-20T12:00:00Z');
    await utimes(join(uploads, A), old, old);

    const first = await sync();
    expect(first).toMatchObject({ copied: 2, moved: 0, failed: 0, fileCount: 2 });
    expect((await readdir(join(backup, 'adjuntos'))).sort()).toEqual([A, B]);
    expect((await stat(join(backup, 'adjuntos', A))).mtime.getTime()).toBe(old.getTime());

    const mirrored = await stat(join(backup, 'adjuntos', B));
    const second = await sync();
    expect(second).toMatchObject({ copied: 0, moved: 0, failed: 0, fileCount: 2 });
    // No se volvió a escribir: misma fecha de modificación.
    expect((await stat(join(backup, 'adjuntos', B))).mtimeMs).toBe(mirrored.mtimeMs);
  });

  it('caso 13: un adjunto borrado en el sistema pasa a adjuntos-borrados\\<hoy>', async () => {
    await writeFile(join(uploads, A), 'foto');
    await writeFile(join(uploads, B), 'pdf');
    await sync();
    await rm(join(uploads, A));
    const r = await sync();
    expect(r).toMatchObject({ copied: 0, moved: 1, failed: 0, fileCount: 1, deletedKeptCount: 1 });
    expect(await readdir(join(backup, 'adjuntos'))).toEqual([B]);
    expect(await readdir(join(backup, 'adjuntos-borrados', TODAY))).toEqual([A]);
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
    const r = await sync({
      copyFile: (from, to, mode) =>
        String(from).endsWith(A) ? Promise.reject(new Error('EACCES')) : copyFile(from, to, mode),
    });
    expect(r).toMatchObject({ copied: 1, failed: 1 });
    expect(await readdir(join(backup, 'adjuntos'))).toEqual([B]); // ni siquiera queda un .tmp
  });

  it('un temporal que dejó un corte se borra y el archivo se copia entero', async () => {
    await writeFile(join(uploads, A), 'foto');
    await mkdir(join(backup, 'adjuntos'));
    await writeFile(join(backup, 'adjuntos', `${A}.tmp`), 'a medias');
    const r = await sync();
    expect(r.copied).toBe(1);
    expect(await readdir(join(backup, 'adjuntos'))).toEqual([A]);
  });

  it('solo se copian archivos con nombre de adjunto válido', async () => {
    await writeFile(join(uploads, 'notas.txt'), 'x');
    await writeFile(join(uploads, A), 'foto');
    expect(await sync()).toMatchObject({ copied: 1, fileCount: 1 });
  });

  it('sin carpeta de espejo ni borrados, los números son cero', async () => {
    expect(await mirrorStats(join(root, 'no-existe'))).toEqual({
      fileCount: 0,
      totalBytes: 0,
      deletedKeptCount: 0,
    });
  });
});
