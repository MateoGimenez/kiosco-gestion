// Lectura segura de planillas no confiables (docs/api/importacion-productos.md 13.3 casos 11 a 16; ADR 006 punto 12).
import { execFileSync } from 'node:child_process';
import { deflateSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  IMPORT_WORKER_MEMORY_MB,
  assertSafeXlsx,
  readImportRows,
  sanitizeXlsx,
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

/** Arma un zip A MANO, para poder mentir en las cabeceras (local y central por separado). */
interface HandEntry {
  name: string;
  packed: Uint8Array; // lo que va en el zip (deflate crudo)
  method?: number;
  local: { csize: number; usize: number; flags?: number };
  central: { csize: number; usize: number };
  localName?: string;
}
function handZip(entries: HandEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  for (const e of entries) {
    const name = enc.encode(e.name);
    const lname = enc.encode(e.localName ?? e.name);
    const method = e.method ?? 8;
    const local = Uint8Array.from([
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(e.local.flags ?? 0),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(e.local.csize),
      ...u32(e.local.usize),
      ...u16(lname.length),
      ...u16(0),
      ...lname,
    ]);
    central.push(
      Uint8Array.from([
        ...u32(0x02014b50),
        ...u16(20),
        ...u16(20),
        ...u16(e.local.flags ?? 0),
        ...u16(method),
        ...u16(0),
        ...u16(0),
        ...u32(0),
        ...u32(e.central.csize),
        ...u32(e.central.usize),
        ...u16(name.length),
        ...u16(0),
        ...u16(0),
        ...u16(0),
        ...u16(0),
        ...u32(0),
        ...u32(offset),
        ...name,
      ]),
    );
    parts.push(local, e.packed);
    offset += local.length + e.packed.length;
  }
  const cd = central.reduce((a, b) => Uint8Array.from([...a, ...b]), new Uint8Array());
  const eocd = Uint8Array.from([
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(cd.length),
    ...u32(offset),
    ...u16(0),
  ]);
  return Uint8Array.from([...parts.flatMap((p) => [...p]), ...cd, ...eocd]);
}

describe('zip armado a mano con tamaños falsos (revisión de seguridad M1)', () => {
  const xml = (text: string) => {
    const raw = new TextEncoder().encode(text);
    return { raw, packed: deflateSync(raw) };
  };
  const wb = xml('<workbook/>');
  const wbEntry: HandEntry = {
    name: 'xl/workbook.xml',
    packed: wb.packed,
    local: { csize: wb.packed.length, usize: wb.raw.length },
    central: { csize: wb.packed.length, usize: wb.raw.length },
  };
  const unreadable = expect.objectContaining({ status: 422, code: 'IMPORT_FILE_UNREADABLE' });

  it('el zip armado a mano, sin mentiras, se acepta (control del helper)', () => {
    expect(() => assertSafeXlsx(handZip([wbEntry]))).not.toThrow();
  });

  it('la cabecera local declara 4 GB y el índice central dice la verdad: se rechaza sin caerse', () => {
    const lying = { ...wbEntry, local: { csize: wb.packed.length, usize: 0xf0000000 } };
    expect(() => assertSafeXlsx(handZip([lying]))).toThrowError(unreadable);
    const lyingC = { ...wbEntry, local: { csize: 0xf0000000, usize: wb.raw.length } };
    expect(() => assertSafeXlsx(handZip([lyingC]))).toThrowError(unreadable);
  });

  it('tamaños falsos en AMBOS lados (dicen 10 bytes, hay 60 MB): se corta al contar los bytes reales', () => {
    const big = deflateSync(new Uint8Array(60 * 1024 * 1024));
    const bomb: HandEntry = {
      name: 'xl/worksheets/sheet1.xml',
      packed: big,
      local: { csize: big.length, usize: 10 },
      central: { csize: big.length, usize: 10 },
    };
    const started = Date.now();
    expect(() => assertSafeXlsx(handZip([wbEntry, bomb]))).toThrowError(unreadable);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('con descriptor de datos (tamaños locales en 0) y un índice que miente: también se corta', () => {
    const big = deflateSync(new Uint8Array(60 * 1024 * 1024));
    const bomb: HandEntry = {
      name: 'xl/worksheets/sheet1.xml',
      packed: big,
      local: { csize: 0, usize: 0, flags: 8 },
      central: { csize: big.length, usize: 1000 },
    };
    expect(() => assertSafeXlsx(handZip([wbEntry, bomb]))).toThrowError(unreadable);
  });

  it('una parte de más de 50 MB reales que declara la verdad también se rechaza', () => {
    const big = deflateSync(new Uint8Array(60 * 1024 * 1024));
    const honest: HandEntry = {
      name: 'xl/worksheets/sheet1.xml',
      packed: big,
      local: { csize: big.length, usize: 60 * 1024 * 1024 },
      central: { csize: big.length, usize: 60 * 1024 * 1024 },
    };
    expect(() => assertSafeXlsx(handZip([wbEntry, honest]))).toThrowError(unreadable);
  });

  it('el nombre de la cabecera local no coincide con el del índice central', () => {
    const swapped = { ...wbEntry, localName: 'xl/otra.xml' };
    expect(() => assertSafeXlsx(handZip([swapped]))).toThrowError(unreadable);
  });

  it('nombres repetidos o rutas con ".." se rechazan o se ignoran', () => {
    expect(() => assertSafeXlsx(handZip([wbEntry, wbEntry]))).toThrowError(unreadable);
    const evil = { ...wbEntry, name: '../xl/workbook.xml', localName: '../xl/workbook.xml' };
    // La parte con ".." se ignora: sin xl/workbook.xml no es una planilla.
    expect(() => assertSafeXlsx(handZip([evil]))).toThrowError(
      expect.objectContaining({ code: 'IMPORT_FILE_TYPE_NOT_ALLOWED' }),
    );
  });

  it('las partes que no son .xml/.rels (imágenes, binarios) nunca se descomprimen, aunque pesen mucho', () => {
    const bigBin = deflateSync(new Uint8Array(80 * 1024 * 1024));
    const media: HandEntry = {
      name: 'xl/media/foto.bin',
      packed: bigBin,
      local: { csize: bigBin.length, usize: 80 * 1024 * 1024 },
      central: { csize: bigBin.length, usize: 80 * 1024 * 1024 },
    };
    const clean = sanitizeXlsx(handZip([wbEntry, media]));
    expect(clean.length).toBeLessThan(1000);
  });

  it('el zip limpio tiene tamaños verdaderos y sin descriptores', () => {
    const clean = sanitizeXlsx(handZip([wbEntry]));
    const view = new DataView(clean.buffer, clean.byteOffset);
    expect(view.getUint16(6, true) & 8).toBe(0); // sin descriptor de datos
    expect(view.getUint32(22, true)).toBe(wb.raw.length); // tamaño real en la cabecera local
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
