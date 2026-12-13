// Lectura de las celdas de la planilla (docs/api/importacion-productos.md 3.2 y 3.3): títulos, filas vacías, y cada celda
// pasa a su valor normalizado o a un error de FILA (no de todo el archivo). Función pura: no toca la base.
// Nunca se hace una cuenta con un `number` de Excel: se pasa a texto con `spreadsheetNumberToDecimalString` y se valida
// con los mismos esquemas de la API.
import {
  BarcodeSchema,
  ERROR_CODES,
  IMPORT_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATE_COLUMNS,
  MoneyInputSchema,
  PercentInputSchema,
  QuantityInputSchema,
  VatRateInputSchema,
  importIssueMessage,
  parseSpreadsheetNumberText,
  spreadsheetNumberToDecimalString,
  toDecimal,
  type ImportColumn,
  type ImportIssue,
  type ImportNumberKind,
  type ImportRowIssueCode,
  type SaleUnit,
} from '@kiosco/shared';
import { AppError } from '../../errors';
import type { RawCell } from './import.worker.types';

/** Valores de una fila ya normalizados (`null` = celda vacía). */
export interface ParsedValues {
  barcode: string | null;
  name: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  saleUnit: SaleUnit | null;
  vatRatePercent: string | null;
  netCostPrice: string | null;
  salePrice: string | null;
  marginPercent: string | null;
  minStock: string | null;
  unitsPerPack: string | null;
  initialStock: string | null;
}

export interface ParsedImportRow {
  /** Número de fila de Excel (los datos empiezan en 2). */
  rowNumber: number;
  values: ParsedValues;
  /** Errores y avisos de las celdas de esta fila. */
  issues: ImportIssue[];
  /** Columnas con una celda inválida (no tienen valor confiable). */
  invalidColumns: Set<ImportColumn>;
  /** El margen propio venía con algo escrito (válido o no): para el control por rol. */
  hadMarginCell: boolean;
}

export const NAME_MAX = 120;
export const CATEGORY_MAX = 60;

const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/gu;
const EXCEL_ERROR = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NULL!|NUM!|SPILL!|CALC!)$/i;

/** Para comparar títulos: sin mayúsculas, sin acentos y sin espacios de más. */
function normalizeHeader(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const EXPECTED_HEADERS = IMPORT_TEMPLATE_COLUMNS.map(normalizeHeader);

const isEmptyCell = (cell: RawCell | undefined): boolean =>
  cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '');

function headerText(cell: RawCell | undefined): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'string') return cell.trim();
  if (typeof cell === 'number') return String(cell);
  return '';
}

function templateMismatch(found: string[]): AppError {
  return new AppError(
    422,
    ERROR_CODES.IMPORT_TEMPLATE_MISMATCH,
    'Los títulos de la planilla no son los de la plantilla. Descargá la plantilla y copiá tus datos ahí.',
    { expected: [...IMPORT_TEMPLATE_COLUMNS], found },
  );
}

/**
 * Controla la fila de títulos y devuelve las filas con datos. Lanza `AppError`:
 * `IMPORT_TEMPLATE_MISMATCH`, `IMPORT_EMPTY` o `IMPORT_TOO_MANY_ROWS`.
 */
export function parseImportSheet(rows: RawCell[][]): ParsedImportRow[] {
  const header = rows[0] ?? [];
  let lastHeaderIndex = -1;
  header.forEach((c, i) => {
    if (!isEmptyCell(c)) lastHeaderIndex = i;
  });
  const found = header.slice(0, Math.max(lastHeaderIndex + 1, 0)).map(headerText);
  const titlesOk =
    found.length === IMPORT_TEMPLATE_COLUMNS.length &&
    found.every((t, i) => normalizeHeader(t) === EXPECTED_HEADERS[i]);
  if (!titlesOk) throw templateMismatch(found);

  const data: ParsedImportRow[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i] ?? [];
    if (cells.every(isEmptyCell)) continue;
    // Datos en una columna de más a la derecha: no es la plantilla.
    if (cells.slice(IMPORT_COLUMNS.length).some((c) => !isEmptyCell(c)))
      throw templateMismatch(found);
    data.push(parseRow(i + 1, cells));
    if (data.length > IMPORT_MAX_ROWS) {
      const total = rows.slice(1).filter((r) => !r.every(isEmptyCell)).length;
      throw new AppError(
        422,
        ERROR_CODES.IMPORT_TOO_MANY_ROWS,
        `La planilla tiene más de ${IMPORT_MAX_ROWS} filas con datos. Dividila en partes.`,
        { max: IMPORT_MAX_ROWS, found: total },
      );
    }
  }
  if (data.length === 0) {
    throw new AppError(
      422,
      ERROR_CODES.IMPORT_EMPTY,
      'La planilla no tiene ninguna fila con datos.',
    );
  }
  return data;
}

// --- Una fila ------------------------------------------------------------------------------------

type Cell = RawCell | undefined;

function parseRow(rowNumber: number, cells: RawCell[]): ParsedImportRow {
  const issues: ImportIssue[] = [];
  const invalid = new Set<ImportColumn>();
  const add = (
    code: ImportRowIssueCode,
    column: ImportColumn | null,
    params: Record<string, string | number> = {},
    details: Record<string, unknown> | null = null,
  ) => {
    issues.push({ column, code, message: importIssueMessage(code, params), details });
    if (!code.startsWith('WARN_') && column) invalid.add(column);
  };
  const cell = (column: ImportColumn): Cell => cells[IMPORT_COLUMNS.indexOf(column)];

  // Texto de una celda (texto o número); `undefined` = tipo no válido (ya se informó).
  const text = (column: ImportColumn): string | null | undefined => {
    const c = cell(column);
    if (c === null || c === undefined) return null;
    if (typeof c !== 'string' && typeof c !== 'number') {
      add('ROW_CELL_TYPE_INVALID', column);
      return undefined;
    }
    let value: string;
    if (typeof c === 'number') {
      try {
        value = spreadsheetNumberToDecimalString(c);
      } catch {
        add('ROW_CELL_TYPE_INVALID', column);
        return undefined;
      }
    } else value = c;
    if (EXCEL_ERROR.test(value.trim())) {
      add('ROW_CELL_TYPE_INVALID', column);
      return undefined;
    }
    const clean = value.replace(CONTROL_CHARS, '').trim();
    return clean === '' ? null : clean;
  };

  const required = (column: ImportColumn, max: number): string | null => {
    const t = text(column);
    if (t === undefined) return null;
    if (t === null) {
      add('ROW_REQUIRED', column);
      return null;
    }
    if (Array.from(t).length > max) {
      add('ROW_TEXT_TOO_LONG', column, { max }, { max });
      return null;
    }
    return t;
  };

  const addWarning = (code: ImportRowIssueCode, column: ImportColumn) => {
    issues.push({ column, code, message: importIssueMessage(code), details: null });
  };

  // Código de barras.
  let barcode: string | null = null;
  {
    const c = cell('barcode');
    if (typeof c === 'number') {
      if (Number.isInteger(c) && c >= 0 && !/e/i.test(String(c))) {
        const parsed = BarcodeSchema.safeParse(String(c));
        if (parsed.success) {
          barcode = parsed.data;
          addWarning('WARN_BARCODE_AS_NUMBER', 'barcode');
        } else add('ROW_BARCODE_INVALID', 'barcode');
      } else add('ROW_BARCODE_INVALID', 'barcode');
    } else {
      const t = text('barcode');
      if (t) {
        const parsed = BarcodeSchema.safeParse(t);
        if (parsed.success) barcode = parsed.data;
        else add('ROW_BARCODE_INVALID', 'barcode');
      }
    }
  }
  const name = required('name', NAME_MAX);
  const categoryName = required('category', CATEGORY_MAX);
  const subcategoryName = required('subcategory', CATEGORY_MAX);

  // Unidad de venta.
  let saleUnit: SaleUnit | null = null;
  {
    const t = text('saleUnit');
    if (t) {
      const n = normalizeHeader(t);
      if (n === 'unidad') saleUnit = 'UNIT';
      else if (n === 'kg') saleUnit = 'KG';
      else add('ROW_SALE_UNIT_INVALID', 'saleUnit');
    }
  }

  // Números: se leen como texto decimal y se validan con los esquemas de la API.
  const numeric = (
    column: ImportColumn,
    kind: ImportNumberKind,
  ): { text: string | null; ok: boolean } => {
    const c = cell(column);
    if (c === null || c === undefined) return { text: null, ok: true };
    if (typeof c !== 'string' && typeof c !== 'number') {
      add('ROW_CELL_TYPE_INVALID', column);
      return { text: null, ok: false };
    }
    if (typeof c === 'number') {
      try {
        return { text: spreadsheetNumberToDecimalString(c), ok: true };
      } catch {
        add('ROW_NUMBER_INVALID', column, { decimals: kind === 'quantity' ? 3 : 2 });
        return { text: null, ok: false };
      }
    }
    const raw = c.replace(CONTROL_CHARS, '').trim();
    if (raw === '') return { text: null, ok: true };
    if (EXCEL_ERROR.test(raw)) {
      add('ROW_CELL_TYPE_INVALID', column);
      return { text: null, ok: false };
    }
    const parsed = parseSpreadsheetNumberText(raw, kind);
    if (parsed === null) {
      // Un negativo escrito como texto se informa igual que uno numérico (abajo).
      return /^-\d/.test(raw)
        ? { text: raw.replace(',', '.'), ok: true }
        : failNumber(column, kind);
    }
    return { text: parsed, ok: true };
  };
  const failNumber = (column: ImportColumn, kind: ImportNumberKind) => {
    add('ROW_NUMBER_INVALID', column, { decimals: kind === 'quantity' ? 3 : 2 });
    return { text: null, ok: false };
  };

  const money = (column: ImportColumn): string | null => {
    const n = numeric(column, 'money');
    if (!n.ok || n.text === null) return null;
    if (!MoneyInputSchema.safeParse(n.text).success) {
      add('ROW_NUMBER_INVALID', column, { decimals: 2 });
      return null;
    }
    return toDecimal(n.text).toFixed(2);
  };
  const quantity = (column: ImportColumn, opts: { positive?: boolean } = {}): string | null => {
    const n = numeric(column, 'quantity');
    if (!n.ok || n.text === null) return null;
    if (column === 'initialStock' && /^-/.test(n.text)) {
      add('ROW_STOCK_NEGATIVE', column);
      return null;
    }
    if (
      !QuantityInputSchema.safeParse(n.text).success ||
      (opts.positive && toDecimal(n.text).lte(0))
    ) {
      add('ROW_NUMBER_INVALID', column, { decimals: 3 });
      return null;
    }
    return toDecimal(n.text).toFixed(3);
  };

  let vatRatePercent: string | null = null;
  {
    const n = numeric('vatRatePercent', 'percent');
    if (n.ok && n.text !== null) {
      if (VatRateInputSchema.safeParse(n.text).success)
        vatRatePercent = toDecimal(n.text).toFixed(2);
      else add('ROW_VAT_INVALID', 'vatRatePercent');
    }
  }
  const netCostPrice = money('netCostPrice');
  const salePrice = money('salePrice');

  let marginPercent: string | null = null;
  const hadMarginCell = !isEmptyCell(cell('marginPercent'));
  {
    const n = numeric('marginPercent', 'percent');
    if (n.ok && n.text !== null) {
      if (PercentInputSchema.safeParse(n.text).success)
        marginPercent = toDecimal(n.text).toFixed(2);
      else add('ROW_NUMBER_INVALID', 'marginPercent', { decimals: 2 });
    }
  }
  const minStock = quantity('minStock');
  const unitsPerPack = quantity('unitsPerPack', { positive: true });
  const initialStock = quantity('initialStock');

  return {
    rowNumber,
    values: {
      barcode,
      name,
      categoryName,
      subcategoryName,
      saleUnit,
      vatRatePercent,
      netCostPrice,
      salePrice,
      marginPercent,
      minStock,
      unitsPerPack,
      initialStock,
    },
    issues,
    invalidColumns: invalid,
    hadMarginCell,
  };
}
