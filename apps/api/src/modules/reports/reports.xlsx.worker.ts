// Hilo aparte que arma el .xlsx (ADR 008, punto 6: exportar 20.000 filas no puede frenar el mostrador).
// Autocontenido, como `bcrypt.worker.ts`: solo importa `write-excel-file/node`, `node:worker_threads` y TIPOS, y
// usa únicamente sintaxis de TypeScript que Node 24 ejecuta sin compilar, así corre igual con tsx, Vitest y el build.
// Acá NO se calcula nada de negocio: las celdas llegan ya listas (textos sanados, números convertidos).
import { parentPort } from 'node:worker_threads';
import writeXlsxFile from 'write-excel-file/node';
import type { PlainCell, WorkerRequest, WorkerResponse } from './reports.xlsx.types';

if (!parentPort) throw new Error('reports.xlsx.worker solo corre como worker_thread.');
const port = parentPort;

type LibraryCell = Record<string, unknown> | null;

/** Celda del worker -> celda de la librería. Ninguna es de tipo fórmula. */
function toCell(cell: PlainCell | null): LibraryCell {
  if (!cell) return null;
  const style = {
    ...(cell.f ? { format: cell.f } : {}),
    ...(cell.b ? { fontWeight: 'bold' } : {}),
    ...(cell.a ? { align: cell.a } : {}),
  };
  if (cell.k === 'n') return { type: Number, value: cell.v as number, ...style };
  if (cell.k === 'd') return { type: Date, value: new Date(cell.v as number), ...style };
  return { type: String, value: cell.v as string, ...style };
}

port.on('message', async (msg: WorkerRequest) => {
  let response: WorkerResponse;
  try {
    const sheets = msg.sheets.map((s) => ({
      sheet: s.name,
      columns: s.widths.map((width) => ({ width })),
      stickyRowsCount: s.stickyRows,
      data: s.data.map((row) => row.map(toCell)),
    }));
    // `as never`: el tipo de la librería exige constructores (`String`) en `type` y acá se arman sin importar sus tipos.
    const buffer = await writeXlsxFile(sheets as never).toBuffer();
    // Una copia propia para poder pasarla al hilo principal sin copiar de nuevo.
    response = { id: msg.id, ok: true, file: new Uint8Array(buffer) };
  } catch {
    response = { id: msg.id, ok: false };
  }
  if (response.ok) port.postMessage(response, [response.file.buffer as ArrayBuffer]);
  else port.postMessage(response);
});
