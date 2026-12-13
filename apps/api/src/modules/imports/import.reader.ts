// Lectura segura de una planilla no confiable (ADR 006 punto 12, docs/api/importacion-productos.md 7 paso 2 y 3):
//  - solo `.xlsx`: empieza con `PK\x03\x04` y adentro tiene `xl/workbook.xml`;
//  - anti "bomba zip": el hilo principal descomprime SOLO las partes .xml/.rels con fflate, en streaming, contando los
//    bytes reales (más de 50 MB en total -> se rechaza) y desconfiando de las cabeceras (ver `sanitizeXlsx`); al lector
//    de planillas recién le llega un zip limpio. Además la lectura corre en un `worker_thread` con límite de memoria
//    (256 MB) y de tiempo (20 s): si se pasa, se corta ese hilo, no la API;
//  - una sola lectura a la vez en todo el sistema (503 SERVER_BUSY).
import { Worker } from 'node:worker_threads';
import { Inflate, zipSync } from 'fflate';
import { ERROR_CODES } from '@kiosco/shared';
import { AppError } from '../../errors';
import type { ImportWorkerRequest, ImportWorkerResponse, RawCell } from './import.worker.types';

export const IMPORT_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const IMPORT_MAX_ZIP_ENTRIES = 2_000;
export const IMPORT_READ_TIMEOUT_MS = 20_000;
export const IMPORT_WORKER_MEMORY_MB = 256;
export const IMPORT_BUSY_RETRY_SECONDS = 5;

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];

const typeNotAllowed = () =>
  new AppError(
    400,
    ERROR_CODES.IMPORT_FILE_TYPE_NOT_ALLOWED,
    'El archivo tiene que ser una planilla de Excel .xlsx sin contraseña. Si es un .xls o tiene contraseña, abrilo en Excel y guardalo como .xlsx sin contraseña.',
  );

const unreadable = () =>
  new AppError(
    422,
    ERROR_CODES.IMPORT_FILE_UNREADABLE,
    'No se pudo leer la planilla: está dañada o es demasiado grande.',
  );

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
/** Trozo de datos comprimidos que se le da a la vez al descompresor (acota cuánto puede inflarse de golpe). */
const INFLATE_SLICE_BYTES = 4 * 1024;

interface CentralEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/** Lee el índice central del zip (con topes: nada de lo que declara se usa para reservar memoria). */
function readCentralDirectory(bytes: Uint8Array): CentralEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw unreadable();
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw unreadable(); // zip64
  if (count > IMPORT_MAX_ZIP_ENTRIES || cdOffset + cdSize > eocd) throw unreadable();
  const decoder = new TextDecoder('utf-8');
  const entries: CentralEntry[] = [];
  let pos = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (pos + 46 > cdOffset + cdSize || view.getUint32(pos, true) !== CENTRAL_SIG)
      throw unreadable();
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    if (pos + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) throw unreadable();
    entries.push({
      name: decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen)),
      flags: view.getUint16(pos + 8, true),
      method: view.getUint16(pos + 10, true),
      crc: view.getUint32(pos + 16, true),
      compressedSize: view.getUint32(pos + 20, true),
      size: view.getUint32(pos + 24, true),
      localOffset: view.getUint32(pos + 42, true),
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Nombre de una parte que se acepta copiar: solo `.xml` y `.rels`, sin rutas raras. */
function isWantedPart(name: string): boolean {
  if (!(name.endsWith('.xml') || name.endsWith('.rels'))) return false;
  if (name.length > 200 || name.startsWith('/') || name.includes('\\') || name.includes('\0')) {
    return false;
  }
  return !name.split('/').some((part) => part === '..' || part === '');
}

/**
 * Descomprime SOLO las partes `.xml` y `.rels` de un `.xlsx` no confiable contando los bytes REALES (no los que dice
 * el archivo) y arma un zip limpio, con tamaños verdaderos y sin descriptores de datos, para pasárselo a
 * `read-excel-file`. Motivo (revisión de seguridad M1): la librería de lectura usa las cabeceras locales del zip, que
 * pueden mentir (reservar 4 GB de golpe o acumular sin tope) y esa memoria está fuera del heap, así que
 * `resourceLimits` no la frena. Acá:
 *  - el índice central manda: la cabecera local de cada parte tiene que coincidir (nombre, método y tamaños);
 *  - la descompresión es en streaming (`Inflate` de fflate, trozos de 4 KB) y se corta al pasar 50 MB reales en total;
 *  - lo que no es `.xml` / `.rels` (imágenes, binarios) no se descomprime nunca.
 * Lanza `AppError` (400 si no es un `.xlsx`; 422 si está dañado, miente o es demasiado grande).
 */
export function sanitizeXlsx(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || !ZIP_SIGNATURE.every((b, i) => bytes[i] === b)) throw typeNotAllowed();
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries = readCentralDirectory(bytes);
    const seen = new Set<string>();
    const clean: Record<string, [Uint8Array, { level: 0 }]> = {};
    let total = 0;
    for (const e of entries) {
      if (seen.has(e.name)) throw unreadable(); // nombres repetidos: ambiguo
      seen.add(e.name);
      if (!isWantedPart(e.name)) continue;
      if ((e.flags & 1) !== 0 || (e.method !== 0 && e.method !== 8)) throw unreadable();
      if (e.compressedSize === 0xffffffff || e.size === 0xffffffff) throw unreadable();
      // Cabecera local: tiene que decir lo mismo que el índice central.
      const lo = e.localOffset;
      if (lo + 30 > bytes.length || view.getUint32(lo, true) !== LOCAL_SIG) throw unreadable();
      const nameLen = view.getUint16(lo + 26, true);
      const extraLen = view.getUint16(lo + 28, true);
      const localName = new TextDecoder('utf-8').decode(bytes.subarray(lo + 30, lo + 30 + nameLen));
      const hasDescriptor = (view.getUint16(lo + 6, true) & 8) !== 0;
      const lCrc = view.getUint32(lo + 14, true);
      const lCompressed = view.getUint32(lo + 18, true);
      const lSize = view.getUint32(lo + 22, true);
      if (
        localName !== e.name ||
        view.getUint16(lo + 8, true) !== e.method ||
        (!hasDescriptor &&
          (lCrc !== e.crc || lCompressed !== e.compressedSize || lSize !== e.size)) ||
        (hasDescriptor &&
          ((lCompressed !== 0 && lCompressed !== e.compressedSize) ||
            (lSize !== 0 && lSize !== e.size)))
      ) {
        throw unreadable();
      }
      const start = lo + 30 + nameLen + extraLen;
      const end = start + e.compressedSize;
      if (end > bytes.length) throw unreadable();
      const packed = bytes.subarray(start, end);

      // Se cuentan los bytes que de verdad salen; al pasar el tope se corta (sin reservar nada por lo "declarado").
      const chunks: Uint8Array[] = [];
      let real = 0;
      const take = (chunk: Uint8Array) => {
        real += chunk.length;
        total += chunk.length;
        if (total > IMPORT_MAX_UNCOMPRESSED_BYTES || real > e.size) throw unreadable();
        chunks.push(chunk);
      };
      if (e.method === 0) {
        take(packed.slice());
      } else {
        const inflater = new Inflate((chunk) => take(chunk.slice()));
        for (let i = 0; i < packed.length; i += INFLATE_SLICE_BYTES) {
          inflater.push(
            packed.subarray(i, i + INFLATE_SLICE_BYTES),
            i + INFLATE_SLICE_BYTES >= packed.length,
          );
        }
        if (packed.length === 0) inflater.push(new Uint8Array(0), true);
      }
      if (real !== e.size) throw unreadable(); // el tamaño declarado mentía
      const data = new Uint8Array(real);
      let off = 0;
      for (const c of chunks) {
        data.set(c, off);
        off += c.length;
      }
      clean[e.name] = [data, { level: 0 }];
    }
    if (!('xl/workbook.xml' in clean)) throw typeNotAllowed();
    return zipSync(clean);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw unreadable(); // cualquier cosa rara al leer el zip: planilla dañada
  }
}

/** Revisa que sea un `.xlsx` y que no sea una bomba zip (descomprime lo necesario, con tope). Lanza `AppError`. */
export function assertSafeXlsx(bytes: Uint8Array): void {
  sanitizeXlsx(bytes);
}

function workerUrl(): URL {
  const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'mjs';
  return new URL(`./import.worker.${ext}`, import.meta.url);
}

export interface ReadOptions {
  timeoutMs?: number;
  /** SOLO PARA TESTS: un worker que se comporta mal. */
  createWorker?: () => Worker;
}

/** Lee la hoja "Productos" (o la primera) en un hilo aparte. Lanza `AppError` si no se puede. */
export function readImportRows(bytes: Uint8Array, options: ReadOptions = {}): Promise<RawCell[][]> {
  const clean = sanitizeXlsx(bytes); // el lector solo ve este zip, con tamaños verdaderos
  return new Promise((resolve, reject) => {
    const worker =
      options.createWorker?.() ??
      new Worker(workerUrl(), {
        resourceLimits: { maxOldGenerationSizeMb: IMPORT_WORKER_MEMORY_MB },
      });
    // Se resuelve o se rechaza UNA sola vez, pase lo que pase con el worker.
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(
      () => done(() => reject(unreadable())),
      options.timeoutMs ?? IMPORT_READ_TIMEOUT_MS,
    );
    worker.once('message', (msg: ImportWorkerResponse) => {
      if (msg.ok) done(() => resolve(msg.rows));
      else done(() => reject(unreadable()));
    });
    // Memoria agotada, error interno o salida sin respuesta: la planilla no se pudo leer.
    worker.once('error', () => done(() => reject(unreadable())));
    worker.once('exit', () => done(() => reject(unreadable())));
    const request: ImportWorkerRequest = { id: 1, bytes: clean };
    worker.postMessage(request);
  });
}

/** Una lectura (o importación) a la vez en todo el sistema. */
export class ImportGate {
  private busy = false;
  tryAcquire(): boolean {
    if (this.busy) return false;
    this.busy = true;
    return true;
  }
  release(): void {
    this.busy = false;
  }
  get isBusy(): boolean {
    return this.busy;
  }
}
export const importGate = new ImportGate();

export function importBusyError(): AppError {
  return new AppError(
    503,
    ERROR_CODES.SERVER_BUSY,
    'Se está leyendo otra planilla. Probá de nuevo en unos segundos.',
    { retryAfterSeconds: IMPORT_BUSY_RETRY_SECONDS },
  );
}
