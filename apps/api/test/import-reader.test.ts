// Lectura segura de planillas no confiables (docs/api/importacion-productos.md 13.3 casos 11 a 16; ADR 006 punto 12).
import { execFileSync } from 'node:child_process';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  IMPORT_WORKER_MEMORY_MB,
  assertSafeXlsx,
  readImportRows,
} from '../src/modules/imports/import.reader';
import { HEADER_ROW, SHEET_13_2, makeXlsx } from './import-fixtures';

const zipOf = (files: Record<string, Uint8Array>) => zipSync(files, { level: 1 });

describe('assertSafeXlsx: tipo real y bomba zip', () => {
  it('caso 12: un .csv, un .txt o un .xls viejo no son .xlsx', () => {
    for (const bytes of [
      Buffer.from('a,b,c\n1,2,3'),
      Buffer.from('hola'),
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), // .xls / protegido (OLE)
      Buffer.alloc(0),
    ]) {
      expect(() => assertSafeXlsx(bytes)).toThrowError(
        expect.objectContaining({ status: 400, code: 'IMPORT_FILE_TYPE_NOT_ALLOWED' }),
      );
    }
  });

  it('caso 12: el mensaje de tipo no permitido explica .xls y contraseña', () => {
    // Un .xlsx con contraseña de apertura no es un zip: Excel lo guarda como contenedor OLE cifrado.
    let message = '';
    try {
      assertSafeXlsx(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]));
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toBe(
      'El archivo tiene que ser una planilla de Excel .xlsx sin contraseña. Si es un .xls o tiene contraseña, abrilo en Excel y guardalo como .xlsx sin contraseña.',
    );
  });

  it('un zip que no es una planilla (sin xl/workbook.xml) tampoco', () => {
    const bytes = zipOf({ 'documento.txt': new TextEncoder().encode('hola') });
    expect(() => assertSafeXlsx(bytes)).toThrowError(
      expect.objectContaining({ code: 'IMPORT_FILE_TYPE_NOT_ALLOWED' }),
    );
  });

  it('un archivo que empieza como zip pero está roto es ilegible', () => {
    expect(() => assertSafeXlsx(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).toThrowError(
      expect.objectContaining({ status: 422, code: 'IMPORT_FILE_UNREADABLE' }),
    );
  });

  it('caso 14: una "bomba zip" (pocos KB que descomprimidos pesan más de 50 MB) se rechaza SIN descomprimir', () => {
    const bomb = zipOf({
      'xl/workbook.xml': new TextEncoder().encode('<workbook/>'),
      'xl/worksheets/sheet1.xml': new Uint8Array(60 * 1024 * 1024), // 60 MB de ceros: comprime a ~60 KB
    });
    expect(bomb.length).toBeLessThan(200_000);
    const started = Date.now();
    expect(() => assertSafeXlsx(bomb)).toThrowError(
      expect.objectContaining({ status: 422, code: 'IMPORT_FILE_UNREADABLE' }),
    );
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('una planilla normal pasa', async () => {
    const bytes = new Uint8Array(await makeXlsx());
    expect(() => assertSafeXlsx(bytes)).not.toThrow();
  });
});

describe('readImportRows: lectura en un worker_thread', () => {
  it('lee la hoja "Productos" con textos, números y vacíos', async () => {
    const rows = await readImportRows(new Uint8Array(await makeXlsx()));
    expect(rows[0]).toEqual(HEADER_ROW);
    expect(rows).toHaveLength(1 + SHEET_13_2.length);
    expect(rows[1]![0]).toBe('7790895000997'); // texto: no pierde nada
    expect(rows[1]![6]).toBe(850); // número
    expect(rows[1]![8]).toBeNull(); // vacío
    expect(rows[5]![11]).toBe('3,250'); // texto con coma
  });

  it('usa la hoja "Productos" aunque no sea la primera, y la primera si no hay una con ese nombre', async () => {
    const first = await readImportRows(
      new Uint8Array(await makeXlsx([SHEET_13_2[0]!], { sheetName: 'Datos' })),
    );
    expect(first).toHaveLength(2);
  });

  it('las fechas y los booleanos llegan marcados (no son un valor válido)', async () => {
    const buf = await makeXlsx([
      [
        '7791',
        'X',
        'Bebidas',
        'Gaseosas',
        'Unidad',
        null,
        new Date(),
        true,
        null,
        null,
        null,
        null,
      ],
    ]);
    const rows = await readImportRows(new Uint8Array(buf));
    expect(rows[1]![6]).toEqual({ kind: 'date' });
    expect(rows[1]![7]).toEqual({ kind: 'boolean' });
  });

  it('un tiempo agotado es un error controlado y corta el hilo', async () => {
    const { Worker } = await import('node:worker_threads');
    const buf = new Uint8Array(await makeXlsx());
    await expect(
      readImportRows(buf, {
        timeoutMs: 100,
        // Un worker que nunca contesta.
        createWorker: () => new Worker('setInterval(() => {}, 1000)', { eval: true }),
      }),
    ).rejects.toMatchObject({ status: 422, code: 'IMPORT_FILE_UNREADABLE' });
  });

  it('un worker que falla es un error controlado y la API sigue', async () => {
    const { Worker } = await import('node:worker_threads');
    const buf = new Uint8Array(await makeXlsx());
    await expect(
      readImportRows(buf, {
        createWorker: () => new Worker('throw new Error("x")', { eval: true }),
      }),
    ).rejects.toMatchObject({ status: 422, code: 'IMPORT_FILE_UNREADABLE' });
  });

  it('el límite de memoria corta SOLO el hilo del worker (ERR_WORKER_OUT_OF_MEMORY)', () => {
    // El entorno de desarrollo puede traer `--max-old-space-size` en NODE_OPTIONS, que pisa los límites de los
    // workers: por eso se prueba en un proceso aparte, sin esa variable (como en la PC del kiosco).
    const script = `
      const { Worker } = require('node:worker_threads');
      const w = new Worker('const a = []; for (;;) a.push({ i: a.length });',
        { eval: true, resourceLimits: { maxOldGenerationSizeMb: ${IMPORT_WORKER_MEMORY_MB} } });
      w.on('error', (e) => { console.log(e.code); process.exit(0); });
      setTimeout(() => { console.log('SIN-CORTE'); process.exit(1); }, 40000);
    `;
    const out = execFileSync(process.execPath, ['-e', script], {
      env: { PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(out.trim()).toBe('ERR_WORKER_OUT_OF_MEMORY');
  }, 70_000);
});
