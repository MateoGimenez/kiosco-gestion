// Forma de los datos que viajan entre el hilo principal y el worker que arma el .xlsx (ADR 008, punto 6).
// Solo tipos: el worker los importa con `import type`, así no necesita resolver nada más que su librería.

/** Una celda ya lista: texto (`s`), número (`n`) o fecha (`d`, milisegundos de época "de reloj de pared"). */
export interface PlainCell {
  k: 's' | 'n' | 'd';
  v: string | number;
  /** Formato de número o de fecha, en la notación de Excel en inglés (`#,##0.00`). */
  f?: string;
  /** Negrita. */
  b?: boolean;
  /** Alineación (los textos que reemplazan a un número, a la derecha). */
  a?: 'right';
}

export interface PlainSheet {
  name: string;
  /** Ancho de cada columna, en caracteres. */
  widths: number[];
  /** Cantidad de filas fijas al bajar. */
  stickyRows: number;
  data: (PlainCell | null)[][];
}

export interface WorkerRequest {
  id: number;
  sheets: PlainSheet[];
}

export type WorkerResponse = { id: number; ok: true; file: Uint8Array } | { id: number; ok: false };
