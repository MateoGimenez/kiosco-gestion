// Números que vienen de una planilla (ADR 006 punto 12, importacion-productos.md 3.3).

/** El número de Excel no se puede pasar a texto sin perder o inventar información. */
export class SpreadsheetNumberError extends Error {
  constructor(message = 'El número de la celda no es válido.') {
    super(message);
    this.name = 'SpreadsheetNumberError';
  }
}

/**
 * ÚNICA conversión de un `number` de Excel a texto decimal (excepción acotada al ADR 002): la representación más
 * corta que vuelve al mismo valor (`String(n)`; un valor tipeado como `1234.56` da `"1234.56"`). Después el texto se
 * valida con los mismos patrones de la API; nunca se hace una cuenta con el `number`. Lanza si no es finito o si la
 * representación usa notación científica (`1e21`).
 */
export function spreadsheetNumberToDecimalString(n: number): string {
  if (!Number.isFinite(n)) throw new SpreadsheetNumberError();
  const text = String(n === 0 ? 0 : n); // "-0" se escribe como "0"
  if (/e/i.test(text)) throw new SpreadsheetNumberError();
  return text;
}

export type ImportNumberKind = 'money' | 'quantity' | 'percent';

/**
 * Número escrito como TEXTO en una celda (3.3): coma decimal y sin separador de miles ("1440", "1440,50", "0,350").
 * Se acepta punto decimal solo si no hay coma y tiene como mucho 2 decimales, y nunca en cantidades ("1.440" es
 * ambiguo: ¿1440 o 1,44 kg?). Devuelve el texto con punto decimal (`"1440.50"`) o `null` si no cumple.
 */
export function parseSpreadsheetNumberText(text: string, kind: ImportNumberKind): string | null {
  const t = text.trim();
  if (/^\d+(,\d+)?$/.test(t)) return t.replace(',', '.');
  if (kind !== 'quantity' && /^\d+\.\d{1,2}$/.test(t)) return t;
  if (kind !== 'quantity' && /^\d+\.\d+$/.test(t)) return null;
  return null;
}
