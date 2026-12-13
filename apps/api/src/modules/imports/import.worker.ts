// Hilo aparte que LEE la planilla de la importación (ADR 006 punto 12): un archivo no confiable se abre fuera del hilo
// principal, con límite de memoria (`resourceLimits`) y de tiempo (lo corta quien lo creó). Autocontenido, como
// `bcrypt.worker.ts`: solo importa `read-excel-file/node`, `node:worker_threads` y TIPOS, y usa únicamente sintaxis
// de TypeScript que Node 24 ejecuta sin compilar, así corre igual con tsx, Vitest y el build.
// Acá NO se decide nada de negocio: devuelve celdas simples (texto, número, vacío o "tipo raro").
import { parentPort } from 'node:worker_threads';
import { readSheet } from 'read-excel-file/node';
import type { ImportWorkerRequest, ImportWorkerResponse, RawCell } from './import.worker.types';

if (!parentPort) throw new Error('import.worker solo corre como worker_thread.');
const port = parentPort;

const SHEET_NAME = 'Productos';

function toRaw(value: unknown): RawCell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return value;
  // Fechas, booleanos y cualquier otra cosa: no son un valor válido para esta planilla.
  return {
    kind: value instanceof Date ? 'date' : typeof value === 'boolean' ? 'boolean' : 'other',
  };
}

port.on('message', async (msg: ImportWorkerRequest) => {
  let response: ImportWorkerResponse;
  try {
    const input = Buffer.from(msg.bytes);
    let data: unknown[][];
    try {
      data = (await readSheet(input, SHEET_NAME)) as unknown[][];
    } catch (err) {
      // Sin hoja "Productos": se usa la primera hoja del libro.
      if ((err as { name?: string }).name !== 'SheetNotFoundError') throw err;
      data = (await readSheet(input)) as unknown[][];
    }
    response = { id: msg.id, ok: true, rows: data.map((row) => row.map(toRaw)) };
  } catch {
    response = { id: msg.id, ok: false };
  }
  port.postMessage(response);
});
