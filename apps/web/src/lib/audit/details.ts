// Arma el detalle de un registro de auditoría para que se lea sin saber de JSON
// (docs/api/copias-y-auditoria.md 5): "Campo: antes → después" y, si no, lista de clave y valor.
// El dinero llega como texto y se formatea con las funciones compartidas; nunca se convierte a Number.
import { formatMoneyWithCents } from '@kiosco/shared';

const MAX_ROWS = 60;
const MAX_DEPTH = 3;

const FIELD_LABELS: Record<string, string> = {
  name: 'Nombre',
  barcode: 'Código de barras',
  salePrice: 'Precio de venta',
  costPrice: 'Costo con IVA',
  netCostPrice: 'Costo neto',
  marginPercent: 'Margen %',
  vatRatePercent: 'IVA %',
  minStock: 'Stock mínimo',
  isActive: 'Activo',
  role: 'Rol',
  fullName: 'Nombre completo',
  username: 'Usuario',
  reason: 'Motivo',
  note: 'Nota',
  total: 'Total',
  amount: 'Importe',
  countedCash: 'Efectivo contado',
  expectedCash: 'Efectivo esperado',
  difference: 'Diferencia',
  fileName: 'Archivo',
  previewHash: 'Huella de la vista previa',
  fileSha256: 'Huella del archivo',
  clientRequestId: 'Identificador del pedido',
  rowNumber: 'Fila',
  productId: 'Producto n.º',
  netTotal: 'Total neto',
  vatTotal: 'IVA',
  itemCount: 'Cantidad de renglones',
  supplierId: 'Proveedor n.º',
  saleId: 'Venta n.º',
  purchaseId: 'Compra n.º',
  costChanges: 'Cambios de costo',
  documentDate: 'Fecha del comprobante',
  documentType: 'Tipo de comprobante',
  documentNumber: 'Número del comprobante',
  otherChargesAmount: 'Otros cargos',
  unitsPerPackChanges: 'Cambios de unidades por bulto',
  confirmedDuplicateDocument: 'Se confirmó un comprobante repetido',
  businessDate: 'Día de trabajo',
  openingCash: 'Efectivo inicial',
  quantity: 'Cantidad',
  stockQuantity: 'Stock',
  newStock: 'Stock nuevo',
  oldStock: 'Stock anterior',
  paymentMethodId: 'Medio de pago n.º',
  discountAmount: 'Descuento',

  categoryId: 'Categoría n.º',
};

const MONEY_KEY = /(price|cost|amount|cash|balance|total|subtotal|surcharge|discount|refund)$/i;
const MONEY_VALUE = /^-?\d+(\.\d+)?$/;

export interface DetailRow {
  label: string;
  value: string;
}
export interface ChangeRow {
  label: string;
  before: string;
  after: string;
}
export interface DescribedDetails {
  changes: ChangeRow[];
  rows: DetailRow[];
  hiddenRows: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function labelFor(path: string): string {
  const last = path.split('.').pop() ?? path;
  return FIELD_LABELS[last] ?? path;
}

/** Un valor suelto, listo para mostrar. */
export function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'string') {
    const last = key.split('.').pop() ?? key;
    if (MONEY_KEY.test(last) && MONEY_VALUE.test(value)) return formatMoneyWithCents(value);
    return value === '' ? '—' : value;
  }
  if (typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

function flatten(value: unknown, path: string, depth: number, out: DetailRow[]): void {
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== 'object')) {
      out.push({
        label: labelFor(path),
        value: value.map((v) => formatValue(path, v)).join(', ') || '—',
      });
    } else {
      out.push({
        label: labelFor(path),
        value: `${value.length} ${value.length === 1 ? 'elemento' : 'elementos'}`,
      });
    }
    return;
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      out.push({ label: labelFor(path), value: '—' });
      return;
    }
    if (depth >= MAX_DEPTH) {
      out.push({ label: labelFor(path), value: JSON.stringify(value) });
      return;
    }
    for (const [k, v] of entries) flatten(v, path ? `${path}.${k}` : k, depth + 1, out);
    return;
  }
  out.push({ label: labelFor(path), value: formatValue(path, value) });
}

/** Separa los cambios `before`/`after` del resto de los datos. */
export function describeDetails(details: Record<string, unknown> | null): DescribedDetails {
  if (!details) return { changes: [], rows: [], hiddenRows: 0 };
  const changes: ChangeRow[] = [];
  const rest: Record<string, unknown> = { ...details };
  const { before, after } = details;
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    for (const key of keys) {
      const b = before[key];
      const a = after[key];
      if (JSON.stringify(b) === JSON.stringify(a)) continue;
      changes.push({
        label: labelFor(key),
        before: formatValue(key, b),
        after: formatValue(key, a),
      });
    }
    delete rest.before;
    delete rest.after;
  }
  const all: DetailRow[] = [];
  for (const [k, v] of Object.entries(rest)) flatten(v, k, 1, all);
  return { changes, rows: all.slice(0, MAX_ROWS), hiddenRows: Math.max(0, all.length - MAX_ROWS) };
}
