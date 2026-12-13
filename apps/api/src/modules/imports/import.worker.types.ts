// Forma de los datos entre el hilo principal y el worker que lee la planilla (solo tipos).

/** Celda de la planilla: texto, número, vacía o de un tipo que no se acepta (fecha, booleano...). */
export type RawCell = string | number | null | { kind: 'date' | 'boolean' | 'other' };

export interface ImportWorkerRequest {
  id: number;
  bytes: Uint8Array;
}

export type ImportWorkerResponse =
  { id: number; ok: true; rows: RawCell[][] } | { id: number; ok: false };
