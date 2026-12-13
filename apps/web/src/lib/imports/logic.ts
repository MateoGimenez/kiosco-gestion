// Lógica de la pantalla "Importar productos" sin React: filtros, textos de los cambios y controles.
// Todo el dinero viaja como texto: se formatea con las funciones compartidas, nunca con Number().
import {
  Decimal,
  IMPORT_COLUMNS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_FILE_MB,
  IMPORT_TEMPLATE_COLUMNS,
  formatMoneyWithCents,
  formatPercent,
  formatQuantity,
  normalizeImportCategoryName,
  type ImportChangeField,
  type ImportFieldChange,
  type ImportIssue,
  type ImportPreviewRow,
  type ProductImportPreview,
} from '@kiosco/shared';
import { ApiError } from '../api';
import { checkPercent } from '../catalog/validation';
import { toApiNumber } from '../catalog/decimalInput';

export type ImportFilter =
  'all' | 'create' | 'update' | 'priceDown' | 'unchanged' | 'error' | 'warnings';

export const IMPORT_FILTERS: readonly { value: ImportFilter; label: string }[] = [
  { value: 'all', label: 'Todos' },
  { value: 'create', label: 'Nuevos' },
  { value: 'update', label: 'Cambian' },
  { value: 'priceDown', label: 'Bajan de precio' },
  { value: 'unchanged', label: 'Sin cambios' },
  { value: 'error', label: 'Con errores' },
  { value: 'warnings', label: 'Con avisos' },
];

/** Avisos que ya se ven en otro lado de la fila (insignia, antes → después o sección de categorías). */
const SILENT_WARNINGS = new Set([
  'WARN_PRICE_DOWN',
  'WARN_BELOW_COST',
  'WARN_NEW_CATEGORY',
  'WARN_NEW_SUBCATEGORY',
]);

export function visibleWarnings(row: ImportPreviewRow): ImportIssue[] {
  return row.warnings.filter((w) => !SILENT_WARNINGS.has(w.code));
}

export function rowMatches(
  row: ImportPreviewRow,
  filter: ImportFilter,
  priceDown: ReadonlySet<number>,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'create':
      return row.action === 'CREATE';
    case 'update':
      return row.action === 'UPDATE';
    case 'priceDown':
      return priceDown.has(row.rowNumber);
    case 'unchanged':
      return row.action === 'UNCHANGED';
    case 'error':
      return row.action === 'ERROR';
    case 'warnings':
      return row.warnings.length > 0;
  }
}

export function filterCounts(preview: ProductImportPreview): Record<ImportFilter, number> {
  return {
    all: preview.totals.rows,
    create: preview.totals.create,
    update: preview.totals.update,
    priceDown: preview.totals.priceDown,
    unchanged: preview.totals.unchanged,
    error: preview.totals.error,
    warnings: preview.totals.withWarnings,
  };
}

export const CHANGE_LABELS: Record<ImportChangeField, string> = {
  name: 'Nombre',
  subcategory: 'Categoría',
  saleUnit: 'Unidad',
  vatRatePercent: 'IVA',
  netCostPrice: 'Costo neto',
  costPrice: 'Costo con IVA',
  salePrice: 'Precio',
  marginPercent: 'Margen',
  minStock: 'Stock mínimo',
  unitsPerPack: 'Unidades por bulto',
};

const UNIT_LABELS: Record<string, string> = { UNIT: 'Unidad', KG: 'Kg' };

/** Valor de un cambio, listo para mostrar ("—" si estaba vacío). */
export function changeValueText(field: ImportChangeField, value: string | null): string {
  if (value === null || value === '') return '—';
  switch (field) {
    case 'netCostPrice':
    case 'costPrice':
    case 'salePrice':
      return formatMoneyWithCents(value);
    case 'vatRatePercent':
    case 'marginPercent':
      return formatPercent(value);
    case 'saleUnit':
      return UNIT_LABELS[value] ?? value;
    case 'minStock':
    case 'unitsPerPack':
      return formatQuantity(value, new Decimal(value).isInteger() ? 'UNIT' : 'KG');
    default:
      return value;
  }
}

/** ¿El precio baja? (compara como `Decimal`) */
export function isPriceDrop(change: ImportFieldChange): boolean {
  return (
    change.field === 'salePrice' &&
    change.before !== null &&
    change.after !== null &&
    new Decimal(change.after).lt(change.before)
  );
}

/** Título de la columna de Excel de un aviso o error. */
export function columnTitle(column: ImportIssue['column']): string | null {
  if (column === null) return null;
  const index = (IMPORT_COLUMNS as readonly string[]).indexOf(column);
  return index >= 0 ? (IMPORT_TEMPLATE_COLUMNS[index] ?? null) : null;
}

/** "6", "6 y 20" o "6, 9 y 20". */
export function rowsText(rowNumbers: readonly number[]): string {
  const label = rowNumbers.length === 1 ? 'fila' : 'filas';
  const list =
    rowNumbers.length <= 1
      ? rowNumbers.join('')
      : `${rowNumbers.slice(0, -1).join(', ')} y ${rowNumbers[rowNumbers.length - 1]}`;
  return `${label} ${list}`;
}

export function categoryKey(name: string): string {
  return normalizeImportCategoryName(name);
}

/** Controla el archivo antes de subirlo (el servidor vuelve a controlar todo). */
export function checkImportFile(file: File): string | null {
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    return 'Tiene que ser un archivo de Excel .xlsx. Si es .xls o .csv, abrilo en Excel y guardalo como "Libro de Excel (.xlsx)".';
  }
  if (file.size > IMPORT_MAX_FILE_BYTES) {
    return `La planilla pesa más de ${IMPORT_MAX_FILE_MB} MB. Dividila en dos archivos.`;
  }
  if (file.size === 0) return 'El archivo está vacío.';
  return null;
}

export interface MarginCheck {
  /** Márgenes listos para mandar (uno por categoría nueva, en el orden de la vista previa). */
  margins: { name: string; marginPercent: string }[];
  /** Error por categoría (por clave normalizada). */
  errors: Record<string, string>;
  complete: boolean;
}

/** Cada categoría nueva necesita su margen (obligatorio, 0 a 9999,99). */
export function checkMargins(
  newCategories: ProductImportPreview['newCategories'],
  values: Readonly<Record<string, string>>,
): MarginCheck {
  const margins: MarginCheck['margins'] = [];
  const errors: Record<string, string> = {};
  for (const category of newCategories) {
    const key = categoryKey(category.name);
    const text = values[key] ?? '';
    if (text.trim() === '') {
      errors[key] = 'Escribí el margen de esta categoría.';
      continue;
    }
    const check = checkPercent(text, 'El margen');
    if (check.error || check.value === null) {
      errors[key] = check.error ?? 'Escribí el margen de esta categoría.';
      continue;
    }
    margins.push({ name: category.name, marginPercent: toApiNumber(check.value) });
  }
  return { margins, errors, complete: Object.keys(errors).length === 0 };
}

export interface ServerLossItem {
  rowNumber: number | null;
  name: string;
  salePrice: string;
  costPrice: string;
}

/** Filas a pérdida del `422 PRICE_BELOW_COST` de la importación (lista con `rowNumber`). */
export function lossItemsFromError(error: unknown): ServerLossItem[] | null {
  if (!(error instanceof ApiError) || error.code !== 'PRICE_BELOW_COST') return null;
  const items = error.details?.items;
  if (!Array.isArray(items)) return null;
  const valid = items
    .filter(
      (i): i is Record<string, unknown> =>
        typeof i === 'object' && i !== null && typeof (i as { name?: unknown }).name === 'string',
    )
    .map((i) => ({
      rowNumber: typeof i.rowNumber === 'number' ? i.rowNumber : null,
      name: String(i.name),
      salePrice: String(i.salePrice ?? ''),
      costPrice: String(i.costPrice ?? ''),
    }));
  return valid.length > 0 ? valid : null;
}

/** Hay que pedir otra vista previa con el mismo archivo. */
export function needsNewPreview(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === 'IMPORT_PREVIEW_OUTDATED' ||
      error.code === 'IMPORT_NEW_CATEGORY_MARGINS_MISMATCH')
  );
}

/** Filas que se importan: las nuevas y las que cambian. */
export function importableCount(preview: ProductImportPreview): number {
  return preview.totals.create + preview.totals.update;
}
