// Lectura segura de una planilla no confiable (ADR 006 punto 12, docs/api/importacion-productos.md 7 paso 2 y 3):
//  - solo `.xlsx`: empieza con `PK\x03\x04` y adentro tiene `xl/workbook.xml`;
//  - anti "bomba zip": se suma el tamaño DESCOMPRIMIDO declarado de las partes (sin descomprimir nada); más de 50 MB
//    o demasiadas partes -> se rechaza. Como el tamaño declarado puede mentir, la lectura real corre en un
//    `worker_thread` con límite de memoria (256 MB) y de tiempo (20 s): si se pasa, se corta ese hilo, no la API;
//  - una sola lectura a la vez en todo el sistema (503 SERVER_BUSY).
import { Worker } from 'node:worker_threads';
import { unzipSync } from 'fflate';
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

/** Revisa que sea un `.xlsx` y que no sea una bomba zip, SIN descomprimir. Lanza `AppError`. */
export function assertSafeXlsx(bytes: Uint8Array): void {
  if (bytes.length < 4 || !ZIP_SIGNATURE.every((b, i) => bytes[i] === b)) throw typeNotAllowed();
  let total = 0;
  let entries = 0;
  let hasWorkbook = false;
  try {
    // `filter` devuelve false: solo se lee el directorio del zip, ningún archivo se descomprime.
    unzipSync(bytes, {
      filter: (file) => {
        entries += 1;
        total += file.originalSize;
        if (file.name === 'xl/workbook.xml') hasWorkbook = true;
        return false;
      },
    });
  } catch {
    throw unreadable();
  }
  if (!hasWorkbook) throw typeNotAllowed();
  if (total > IMPORT_MAX_UNCOMPRESSED_BYTES || entries > IMPORT_MAX_ZIP_ENTRIES) throw unreadable();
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
  assertSafeXlsx(bytes);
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
    const request: ImportWorkerRequest = { id: 1, bytes: new Uint8Array(bytes) };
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
