// Arma el archivo .xlsx de cada reporte desde el MISMO modelo que devuelve el servicio (docs/api/reportes.md 6,
// ADR 008). Reglas: ninguna celda es fórmula (los totales son los valores del servidor), todo texto pasa por
// `sanitizeSpreadsheetText`, el dinero va como número con formato es-AR y las fechas en hora de Buenos Aires.
import { Worker } from 'node:worker_threads';
import {
  formatMoneyWithCents,
  formatPercent,
  formatQuantity,
  sanitizeSpreadsheetText,
  toBuenosAiresWallClock,
  type CashDifferencesResponse,
  type Decimal,
  type IdleProductsResponse,
  type MiscSalesResponse,
  type ProfitReportQuery,
  type ProfitReportResponse,
  type ReportKind,
  type SalesReportResponse,
  type SaleUnit,
  type Shift,
  type StockListItem,
  type SupplierDebtResponse,
  type TopProductsResponse,
} from '@kiosco/shared';
import type { StockValuationFull } from './reports.service';
import type { PlainCell, PlainSheet, WorkerRequest, WorkerResponse } from './reports.xlsx.types';

// --- Formatos (ADR 008, punto 4): siempre en notación de Excel en inglés; Excel los muestra con la coma de Windows ---

export const FORMAT_MONEY_WHOLE = '"$ "#,##0;"-$ "#,##0';
export const FORMAT_MONEY_CENTS = '"$ "#,##0.00;"-$ "#,##0.00';
const FORMAT_QTY_UNIT = '#,##0';
const FORMAT_QTY_KG = '#,##0.000';
const FORMAT_PERCENT = '0.00" %"';
const FORMAT_COUNT = '#,##0';
const FORMAT_DATE = 'dd/mm/yyyy';
const FORMAT_DATE_TIME = 'dd/mm/yyyy hh:mm';
const FORMAT_MONTH = 'mm/yyyy';

const MAX_INTEGER_DIGITS = 12;
const PLAIN_DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

/**
 * ÚNICO lugar donde un importe pasa a `number` (excepción acotada del ADR 008 a la regla del dinero): se hace
 * al final, solo para escribir la celda, y nunca se opera con el resultado. Excel guarda un `double` (15 dígitos
 * exactos): si el valor tiene más de 12 dígitos enteros o más decimales de los permitidos, devuelve `null` y la
 * celda se escribe como texto (no se redondea en silencio). Se mira el TEXTO del número (sin pasar por `Decimal`:
 * con 20.000 filas es mucho más rápido) y `Number(texto)` da el `double` más cercano a ese decimal exacto.
 */
export function toSpreadsheetNumber(value: string | Decimal, maxDecimals = 2): number | null {
  const text = typeof value === 'string' ? value : value.toFixed();
  const m = PLAIN_DECIMAL.exec(text);
  if (!m) return null;
  const integerDigits = (m[2] as string).replace(/^0+(?=\d)/, '').length;
  const decimals = (m[3] ?? '').replace(/0+$/, '').length;
  if (integerDigits > MAX_INTEGER_DIGITS || decimals > maxDecimals) return null;
  // ADR 008, punto 3: ESTA es la única conversión a number del sistema.
  const n = Number(text);
  return n === 0 ? 0 : n; // "-0.00" se escribe como 0.
}

// --- Celdas ---------------------------------------------------------------------------------------

export type SheetCell = PlainCell | null;

const text = (value: string, style: Partial<PlainCell> = {}): PlainCell => ({
  k: 's',
  v: sanitizeSpreadsheetText(value),
  ...style,
});
const boldText = (value: string): PlainCell => text(value, { b: true });
const emptyOr = (value: string | null): SheetCell => (value ? text(value) : null);

function numberCell(
  value: string,
  format: string,
  maxDecimals: number,
  fallback: (v: string) => string,
  style: Partial<PlainCell> = {},
): PlainCell {
  const n = toSpreadsheetNumber(value, maxDecimals);
  // No entra exacto en un número de Excel: se escribe el texto con el formato es-AR, sin redondear.
  // Es texto armado por el sistema a partir de un `Decimal` (no lo escribe un usuario): no pasa por
  // `sanitizeSpreadsheetText`, que le pondría un apóstrofo visible a los negativos ("-$ 1.234,00"). Sigue
  // siendo una celda de TEXTO (`k: 's'`): el worker nunca arma fórmulas, así que Excel no lo interpreta.
  if (n === null) return { k: 's', v: fallback(value), a: 'right', ...style };
  return { k: 'n', v: n, f: format, ...style };
}

/** Lo cobrado a nivel venta: pesos enteros ("$ 11.154"). */
export const moneyWhole = (v: string, style: Partial<PlainCell> = {}) =>
  numberCell(v, FORMAT_MONEY_WHOLE, 2, formatMoneyWithCents, style);
/** Importes con centavos ("$ 2.300,00"). */
export const moneyCents = (v: string, style: Partial<PlainCell> = {}) =>
  numberCell(v, FORMAT_MONEY_CENTS, 2, formatMoneyWithCents, style);
export const quantityCell = (v: string, unit: SaleUnit, style: Partial<PlainCell> = {}) =>
  numberCell(
    v,
    unit === 'KG' ? FORMAT_QTY_KG : FORMAT_QTY_UNIT,
    3,
    (x) => formatQuantity(x, unit),
    style,
  );
/** Porcentaje: se escribe `35.94`, no `0.3594`. */
export const percentCell = (v: string | null, style: Partial<PlainCell> = {}): SheetCell =>
  v === null ? null : numberCell(v, FORMAT_PERCENT, 2, formatPercent, style);
/** Conteos (enteros chicos que nunca pasan los 15 dígitos). */
const countCell = (n: number, style: Partial<PlainCell> = {}): PlainCell => ({
  k: 'n',
  v: n,
  f: FORMAT_COUNT,
  ...style,
});

/** Día de trabajo `YYYY-MM-DD` -> fecha de Excel (medianoche UTC, sin zona horaria). */
export function dateOnlyCell(value: string | null, style: Partial<PlainCell> = {}): SheetCell {
  if (!value) return null;
  return { k: 'd', v: Date.parse(`${value}T00:00:00.000Z`), f: FORMAT_DATE, ...style };
}

/** Instante ISO -> hora de Buenos Aires escrita como hora "de reloj de pared" (sin zona). */
export function dateTimeCell(iso: string, style: Partial<PlainCell> = {}): PlainCell {
  const w = toBuenosAiresWallClock(new Date(iso));
  return {
    k: 'd',
    v: Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute),
    f: FORMAT_DATE_TIME,
    ...style,
  };
}

/** Fecha (sin hora) de un instante, en hora de Buenos Aires. */
function dayOfInstantCell(iso: string): PlainCell {
  const w = toBuenosAiresWallClock(new Date(iso));
  return { k: 'd', v: Date.UTC(w.year, w.month - 1, w.day), f: FORMAT_DATE };
}

const yesNo = (v: boolean) => (v ? 'Sí' : 'No');
export const SHIFT_LABELS: Record<Shift, string> = {
  MORNING: 'Mañana',
  AFTERNOON: 'Tarde',
  NIGHT: 'Noche',
};

// --- Hojas ----------------------------------------------------------------------------------------

/** Una hoja: encabezado común (filas 1 a 6) + tabla. */
export interface SheetSpec {
  /** Hasta 31 caracteres y sin `[ ] : * ? / \` (lo pone el código, no el usuario). */
  name: string;
  /** Título del reporte (fila 2). */
  title: string;
  /** Línea de rango y filtros (fila 3). */
  subtitle: string;
  columns: { header: string; width: number }[];
  /** Filas de datos (sin el total). */
  rows: SheetCell[][];
  /** Filas del final, en negrita (totales del servidor, nunca fórmulas). */
  totals?: SheetCell[][];
}

export interface WorkbookSpec {
  storeName: string;
  generatedBy: string;
  generatedAt: Date;
  sheets: SheetSpec[];
}

/** Filas de datos de todas las hojas (para el tope de 20.000). */
export function countDataRows(sheets: SheetSpec[]): number {
  return sheets.reduce((n, s) => n + s.rows.length, 0);
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** "30/11/2026 15:42" en hora de Buenos Aires. */
export function formatWallClock(instant: Date): string {
  const w = toBuenosAiresWallClock(instant);
  return `${pad2(w.day)}/${pad2(w.month)}/${w.year} ${pad2(w.hour)}:${pad2(w.minute)}`;
}

/** Fila de totales: la bandera de negrita se aplica a todas las celdas. */
function boldRow(cells: SheetCell[]): SheetCell[] {
  return cells.map((c) => (c ? { ...c, b: true } : c));
}

/** Tiempo máximo del worker armando el archivo (el archivo más grande tarda unos segundos). */
const WORKER_TIMEOUT_MS = 60_000;

/** Desde `src` (dev, tests) el worker es .ts; desde el build (`dist/server.mjs`) es .mjs. */
function workerUrl(): URL {
  const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'mjs';
  return new URL(`./reports.xlsx.worker.${ext}`, import.meta.url);
}

/**
 * Arma el .xlsx en un hilo aparte (ADR 008, punto 6): la librería es síncrona y con 20.000 filas frenaría
 * el mostrador más de un segundo. Un worker por archivo (hay una exportación a la vez): se crea, arma y se cierra.
 */
export function buildInWorker(
  sheets: PlainSheet[],
  // Solo para tests: permite simular un worker que se comporta mal.
  createWorker: () => Worker = () =>
    new Worker(workerUrl(), { resourceLimits: { maxOldGenerationSizeMb: 256 } }),
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Tope de memoria del worker (20.000 filas usan mucho menos): si lo pasa, se corta solo ese hilo,
    // no la API. El corte llega como evento `error` (ERR_WORKER_OUT_OF_MEMORY) y se responde un error controlado.
    const worker = createWorker();
    // La promesa se resuelve o se rechaza UNA sola vez, pase lo que pase con el worker: si quedara colgada,
    // la exportación nunca liberaría su lugar y todas las siguientes darían SERVER_BUSY.
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(
      () => done(() => reject(new Error('El worker del Excel tardó demasiado.'))),
      WORKER_TIMEOUT_MS,
    );
    worker.once('message', (msg: WorkerResponse) => {
      if (msg.ok) done(() => resolve(Buffer.from(msg.file)));
      else done(() => reject(new Error('No se pudo armar el Excel.')));
    });
    worker.once('error', (err) => done(() => reject(err)));
    // Si salió sin mandar el archivo (cualquier código, también 0), no hay nada que esperar: se rechaza.
    // Si ya hubo mensaje o error, `done` ya corrió y esto no hace nada.
    worker.once('exit', (code) =>
      done(() =>
        reject(new Error(`El worker del Excel terminó sin armar el archivo (código ${code}).`)),
      ),
    );
    const request: WorkerRequest = { id: 1, sheets };
    worker.postMessage(request);
  });
}

export async function writeWorkbook(spec: WorkbookSpec): Promise<Buffer> {
  const generated = `Generado por ${spec.generatedBy} el ${formatWallClock(spec.generatedAt)}`;
  const sheets: PlainSheet[] = spec.sheets.map((s) => ({
    name: s.name,
    widths: s.columns.map((c) => c.width),
    stickyRows: 6,
    data: [
      [boldText(spec.storeName)],
      [text(s.title)],
      [text(s.subtitle)],
      [text(generated)],
      [],
      s.columns.map((c) => boldText(c.header)),
      ...s.rows,
      ...(s.totals ?? []).map(boldRow),
    ],
  }));
  return buildInWorker(sheets);
}

// --- Encabezados comunes ----------------------------------------------------------------------------

export interface RangeInfo {
  from: string;
  to: string;
  cutoff: string;
  filters: string[];
}

const dmy = (d: string) => d.split('-').reverse().join('/');

/** "Días de trabajo del 02/11/2026 al 03/11/2026 (cada día empieza a las 06:00) · Turno: Mañana". */
export function periodSubtitle(info: RangeInfo): string {
  const base = `Días de trabajo del ${dmy(info.from)} al ${dmy(info.to)} (cada día empieza a las ${info.cutoff})`;
  return [base, ...info.filters].join(' · ');
}

export function snapshotSubtitle(now: Date, filters: string[]): string {
  return [`Situación al ${formatWallClock(now)}`, ...filters].join(' · ');
}

export function supplierDebtSubtitle(asOf: string, filters: string[]): string {
  return [
    `Saldos al ${dmy(asOf)} (movimientos con fecha hasta ese día, incluido)`,
    ...filters,
  ].join(' · ');
}

const kv = (label: string, value: SheetCell): SheetCell[] => [text(label), value];

// --- 1. Ventas ----------------------------------------------------------------------------------------

export function salesSheets(r: SalesReportResponse, subtitle: string): SheetSpec[] {
  const t = r.totals;
  const amountCells = (a: {
    salesCount: number;
    amountDue: string;
    surchargeAmount: string;
    total: string;
  }): SheetCell[] => [
    countCell(a.salesCount),
    moneyWhole(a.amountDue),
    moneyWhole(a.surchargeAmount),
    moneyWhole(a.total),
  ];
  const totalRow = (label: string, span: number): SheetCell[] => [
    boldText(label),
    ...Array<SheetCell>(span).fill(null),
    ...amountCells(t),
  ];
  const amountColumns = [
    { header: 'Ventas', width: 10 },
    { header: 'Vendido', width: 16 },
    { header: 'Recargo', width: 14 },
    { header: 'Cobrado', width: 16 },
  ];
  return [
    {
      name: 'Resumen',
      title: 'Ventas por día de trabajo',
      subtitle,
      columns: [
        { header: 'Concepto', width: 44 },
        { header: 'Dato', width: 18 },
      ],
      rows: [
        kv('Ventas', countCell(t.salesCount)),
        kv('Subtotal', moneyWhole(t.subtotal)),
        kv('Descuentos', moneyWhole(t.discountAmount)),
        kv('Vendido sin recargo', moneyWhole(t.amountDue)),
        kv('Recargo de crédito', moneyWhole(t.surchargeAmount)),
        kv('Cobrado', moneyWhole(t.total)),
        kv('Anuladas: cantidad (no suman)', countCell(r.voided.salesCount)),
        kv('Anuladas: importe (no suman)', moneyWhole(r.voided.total)),
      ],
    },
    {
      name: 'Por día',
      title: 'Ventas por día de trabajo',
      subtitle,
      columns: [{ header: 'Día de trabajo', width: 16 }, ...amountColumns],
      rows: r.byDay.map((d) => [dateOnlyCell(d.businessDate), ...amountCells(d)]),
      totals: [totalRow('Total', 0)],
    },
    {
      name: 'Por turno',
      title: 'Ventas por turno',
      subtitle,
      columns: [{ header: 'Turno', width: 16 }, ...amountColumns],
      rows: r.byShift.map((s) => [text(SHIFT_LABELS[s.shift]), ...amountCells(s)]),
      totals: [totalRow('Total', 0)],
    },
    {
      name: 'Por caja',
      title: 'Ventas por caja',
      subtitle,
      columns: [
        { header: 'Caja', width: 10 },
        { header: 'Día', width: 14 },
        { header: 'Turno', width: 12 },
        { header: 'Abrió', width: 24 },
        { header: 'Cerró', width: 24 },
        ...amountColumns,
      ],
      rows: r.byCashSession.map((c) => [
        text(`#${c.cashSession.id}`),
        dateOnlyCell(c.cashSession.businessDate),
        text(SHIFT_LABELS[c.cashSession.shift]),
        text(c.cashSession.openedBy.fullName),
        emptyOr(c.cashSession.closedBy?.fullName ?? null),
        ...amountCells(c),
      ]),
      totals: [totalRow('Total', 4)],
    },
    {
      name: 'Por medio de pago',
      title: 'Ventas por medio de pago',
      subtitle,
      columns: [
        { header: 'Medio', width: 24 },
        { header: 'Pagos', width: 10 },
        { header: 'Monto sin recargo', width: 20 },
        { header: 'Recargo', width: 14 },
        { header: 'Cobrado', width: 16 },
      ],
      rows: r.byPaymentMethod.map((m) => [
        text(m.paymentMethod.name),
        countCell(m.paymentCount),
        moneyWhole(m.amount),
        moneyWhole(m.surchargeAmount),
        moneyWhole(m.chargedAmount),
      ]),
      totals: [
        [
          boldText('Total'),
          countCell(r.byPaymentMethod.reduce((n, m) => n + m.paymentCount, 0)),
          moneyWhole(t.amountDue),
          moneyWhole(t.surchargeAmount),
          moneyWhole(t.total),
        ],
      ],
    },
  ];
}

// --- 2. Más vendidos ----------------------------------------------------------------------------------

export function topProductsSheets(r: TopProductsResponse, subtitle: string): SheetSpec[] {
  // El orden pedido (`sortBy`) se dice en `subtitle` (fila 3: "Ordenado por: Importe").
  return [
    {
      name: 'Más vendidos',
      title: 'Productos más vendidos',
      subtitle,
      columns: [
        { header: 'Puesto', width: 8 },
        { header: 'Producto', width: 36 },
        { header: 'Código', width: 18 },
        { header: 'Categoría', width: 20 },
        { header: 'Subcategoría', width: 20 },
        { header: 'Cantidad', width: 12 },
        { header: 'Unidad', width: 10 },
        { header: 'Importe', width: 16 },
        { header: 'Ventas', width: 10 },
      ],
      rows: r.items.map((i) => [
        countCell(i.rank),
        text(i.product.name),
        emptyOr(i.product.barcode),
        text(i.categoryName),
        text(i.subcategoryName),
        quantityCell(i.quantity, i.product.saleUnit),
        text(i.product.saleUnit === 'KG' ? 'kg' : 'unidades'),
        moneyCents(i.amount),
        countCell(i.salesCount),
      ]),
      totals: [
        [
          boldText('Total'),
          boldText(`Productos: ${r.totals.productCount}`),
          null,
          null,
          null,
          null,
          null,
          moneyCents(r.totals.amount),
          null,
        ],
        [
          boldText('Varios (aparte)'),
          boldText(`Líneas: ${r.miscellaneous.lineCount}`),
          null,
          null,
          null,
          null,
          null,
          moneyCents(r.miscellaneous.amount),
          null,
        ],
      ],
    },
  ];
}

// --- 3. Sin movimiento --------------------------------------------------------------------------------

export function idleProductsSheets(r: IdleProductsResponse, subtitle: string): SheetSpec[] {
  return [
    {
      name: 'Sin movimiento',
      title: 'Productos sin movimiento',
      subtitle,
      columns: [
        { header: 'Producto', width: 36 },
        { header: 'Código', width: 18 },
        { header: 'Categoría', width: 20 },
        { header: 'Subcategoría', width: 20 },
        { header: 'Proveedor', width: 24 },
        { header: 'Stock', width: 12 },
        { header: 'Última venta', width: 16 },
        { header: 'Alta', width: 14 },
        { header: 'Activo', width: 10 },
      ],
      rows: r.items.map((i) => [
        text(i.product.name),
        emptyOr(i.product.barcode),
        text(i.categoryName),
        text(i.subcategoryName),
        emptyOr(i.defaultSupplier?.name ?? null),
        quantityCell(i.stockQuantity, i.product.saleUnit),
        i.lastSoldDate ? dateOnlyCell(i.lastSoldDate) : text('Nunca'),
        dayOfInstantCell(i.createdAt),
        text(yesNo(i.product.isActive)),
      ]),
      totals: [[boldText(`Total de productos: ${r.total}`)]],
    },
  ];
}

// --- 4. Ganancia --------------------------------------------------------------------------------------

export function profitSheets(
  r: ProfitReportResponse,
  subtitle: string,
  groupBy: ProfitReportQuery['groupBy'],
): SheetSpec[] {
  const t = r.totals;
  const amounts = (a: {
    lineCount: number;
    netSales: string;
    netCost: string;
    profit: string;
    markupPercent: string | null;
  }): SheetCell[] => [
    countCell(a.lineCount),
    moneyCents(a.netSales),
    moneyCents(a.netCost),
    moneyCents(a.profit),
    percentCell(a.markupPercent),
  ];
  const amountColumns = [
    { header: 'Líneas', width: 10 },
    { header: 'Venta neta', width: 18 },
    { header: 'Costo', width: 18 },
    { header: 'Ganancia', width: 18 },
    { header: 'Margen sobre costo', width: 20 },
  ];
  const byCategoryRows: SheetCell[][] = r.byCategory.flatMap((c) => [
    boldRow([boldText(c.category.name), null, ...amounts(c)]),
    ...c.subcategories.map((s) => [text(c.category.name), text(s.subcategory.name), ...amounts(s)]),
  ]);
  return [
    {
      name: 'Resumen',
      title: 'Ganancia sobre el neto',
      subtitle,
      columns: [
        { header: 'Concepto', width: 46 },
        { header: 'Dato', width: 18 },
      ],
      rows: [
        kv('Venta neta', moneyCents(t.netSales)),
        kv('Costo', moneyCents(t.netCost)),
        kv('Ganancia', moneyCents(t.profit)),
        kv('Margen sobre costo', percentCell(t.markupPercent)),
        kv('Recargo de crédito (aparte, no suma)', moneyCents(r.surchargeAmount)),
        kv('Varios: líneas (aparte, no suma)', countCell(r.miscellaneous.lineCount)),
        kv('Varios: importe (aparte, no suma)', moneyCents(r.miscellaneous.amount)),
        kv('Líneas sin costo cargado (suman)', countCell(r.withoutCost.lineCount)),
        kv('Líneas sin costo: venta neta', moneyCents(r.withoutCost.netSales)),
      ],
    },
    {
      name: 'Por categoría',
      title: 'Ganancia por categoría y subcategoría',
      subtitle,
      columns: [
        { header: 'Categoría', width: 24 },
        { header: 'Subcategoría', width: 24 },
        ...amountColumns,
      ],
      rows: byCategoryRows,
      totals: [[boldText('Total'), null, ...amounts(t)]],
    },
    {
      name: groupBy === 'month' ? 'Por mes' : 'Por día',
      title: groupBy === 'month' ? 'Ganancia por mes' : 'Ganancia por día de trabajo',
      subtitle,
      columns: [
        { header: groupBy === 'month' ? 'Mes' : 'Día de trabajo', width: 16 },
        ...amountColumns,
      ],
      rows: r.byPeriod.map((p) => [
        groupBy === 'month'
          ? { k: 'd' as const, v: Date.parse(`${p.period}-01T00:00:00.000Z`), f: FORMAT_MONTH }
          : dateOnlyCell(p.period),
        ...amounts(p),
      ]),
      totals: [[boldText('Total'), ...amounts(t)]],
    },
  ];
}

// --- 5. Stock valorizado ------------------------------------------------------------------------------

export function stockValuationSheets(r: StockValuationFull, subtitle: string): SheetSpec[] {
  return [
    {
      name: 'Stock valorizado',
      title: 'Stock valorizado a costo neto',
      subtitle,
      columns: [
        { header: 'Producto', width: 36 },
        { header: 'Código', width: 18 },
        { header: 'Categoría', width: 20 },
        { header: 'Subcategoría', width: 20 },
        { header: 'Stock', width: 12 },
        { header: 'Unidad', width: 10 },
        { header: 'Costo neto', width: 16 },
        { header: 'Valor', width: 18 },
        { header: 'Activo', width: 10 },
        { header: 'Sin costo', width: 10 },
      ],
      rows: r.items.map((i) => [
        text(i.product.name),
        emptyOr(i.product.barcode),
        text(i.categoryName),
        text(i.subcategoryName),
        quantityCell(i.stockQuantity, i.product.saleUnit),
        text(i.product.saleUnit === 'KG' ? 'kg' : 'unidades'),
        moneyCents(i.netCostPrice),
        moneyCents(i.value),
        text(yesNo(i.product.isActive)),
        text(yesNo(i.hasNoCost)),
      ]),
      totals: [
        [boldText('Total'), null, null, null, null, null, null, moneyCents(r.totals.value)],
        [boldText('Activos'), null, null, null, null, null, null, moneyCents(r.totals.activeValue)],
        [
          boldText('Desactivados'),
          null,
          null,
          null,
          null,
          null,
          null,
          moneyCents(r.totals.inactiveValue),
        ],
      ],
    },
    {
      name: 'Por categoría',
      title: 'Stock valorizado por categoría',
      subtitle,
      columns: [
        { header: 'Categoría', width: 28 },
        { header: 'Productos', width: 12 },
        { header: 'Valor', width: 18 },
      ],
      rows: r.byCategory.map((c) => [
        text(c.category.name),
        countCell(c.productCount),
        moneyCents(c.value),
      ]),
      totals: [[boldText('Total'), countCell(r.totals.productCount), moneyCents(r.totals.value)]],
    },
    {
      name: 'Stock negativo (no resta)',
      title: 'Productos con stock negativo (no restan del total)',
      subtitle,
      columns: [
        { header: 'Producto', width: 36 },
        { header: 'Categoría', width: 20 },
        { header: 'Stock', width: 12 },
        { header: 'Costo neto', width: 16 },
      ],
      rows: (r.negativeItems ?? []).map((i) => [
        text(i.name),
        text(i.categoryName),
        quantityCell(i.stockQuantity, i.saleUnit),
        moneyCents(i.netCostPrice),
      ]),
    },
  ];
}

// --- 6. Diferencias de caja ---------------------------------------------------------------------------

export function cashDifferencesSheets(r: CashDifferencesResponse, subtitle: string): SheetSpec[] {
  const t = r.totals;
  const summaryCells = (s: {
    sessionCount: number;
    withDifferenceCount: number;
    shortage: string;
    surplus: string;
    net: string;
  }): SheetCell[] => [
    countCell(s.sessionCount),
    countCell(s.withDifferenceCount),
    moneyCents(s.shortage),
    moneyCents(s.surplus),
    moneyCents(s.net),
  ];
  const summaryColumns = [
    { header: 'Cajas', width: 10 },
    { header: 'Con diferencia', width: 16 },
    { header: 'Faltantes', width: 16 },
    { header: 'Sobrantes', width: 16 },
    { header: 'Neto', width: 16 },
  ];
  return [
    {
      name: 'Cajas',
      title: 'Diferencias de caja',
      subtitle,
      columns: [
        { header: 'Caja', width: 10 },
        { header: 'Día', width: 14 },
        { header: 'Turno', width: 12 },
        { header: 'Abrió', width: 24 },
        { header: 'Cerró', width: 24 },
        { header: 'Efectivo inicial', width: 18 },
        { header: 'Esperado', width: 18 },
        { header: 'Contado', width: 18 },
        { header: 'Diferencia', width: 16 },
        { header: 'Diferencia de apertura', width: 22 },
        { header: 'Notas', width: 8 },
      ],
      rows: r.items.map((i) => [
        text(`#${i.cashSession.id}`),
        dateOnlyCell(i.cashSession.businessDate),
        text(SHIFT_LABELS[i.cashSession.shift]),
        text(i.cashSession.openedBy.fullName),
        emptyOr(i.cashSession.closedBy?.fullName ?? null),
        moneyCents(i.openingCash),
        moneyCents(i.expectedCash),
        moneyCents(i.countedCash),
        moneyCents(i.difference),
        i.openingDifference === null ? null : moneyCents(i.openingDifference),
        countCell(i.noteCount),
      ]),
      totals: [
        [boldText('Total (neto)'), null, null, null, null, null, null, null, moneyCents(t.net)],
        [boldText('Faltantes'), null, null, null, null, null, null, null, moneyCents(t.shortage)],
        [boldText('Sobrantes'), null, null, null, null, null, null, null, moneyCents(t.surplus)],
      ],
    },
    {
      name: 'Por turno',
      title: 'Diferencias de caja por turno',
      subtitle,
      columns: [{ header: 'Turno', width: 16 }, ...summaryColumns],
      rows: r.byShift.map((s) => [text(SHIFT_LABELS[s.shift]), ...summaryCells(s)]),
      totals: [[boldText('Total'), ...summaryCells(t)]],
    },
    {
      name: 'Por empleado',
      title: 'Diferencias de caja por empleado',
      subtitle: `${subtitle} · Según quién abrió la caja`,
      columns: [{ header: 'Empleado', width: 28 }, ...summaryColumns],
      rows: r.byUser.map((u) => [text(u.user.fullName), ...summaryCells(u)]),
      totals: [[boldText('Total'), ...summaryCells(t)]],
    },
  ];
}

// --- 7. Deuda con proveedores -------------------------------------------------------------------------

export function supplierDebtSheets(r: SupplierDebtResponse, subtitle: string): SheetSpec[] {
  const total = (label: string, value: string): SheetCell[] => [
    boldText(label),
    null,
    moneyCents(value),
  ];
  return [
    {
      name: 'Deuda',
      title: 'Deuda con proveedores',
      subtitle,
      columns: [
        { header: 'Proveedor', width: 34 },
        { header: 'Activo', width: 10 },
        { header: 'Saldo', width: 18 },
        { header: 'Última compra', width: 16 },
        { header: 'Último pago', width: 16 },
      ],
      rows: r.items.map((i) => [
        text(i.supplier.name),
        text(yesNo(i.supplier.isActive)),
        moneyCents(i.balance),
        dateOnlyCell(i.lastPurchaseDate),
        dateOnlyCell(i.lastPaymentDate),
      ]),
      totals: [
        total('Le debemos', r.totals.owed),
        total('Nos deben', r.totals.inFavor),
        total('Neto', r.totals.net),
      ],
    },
  ];
}

// --- 8. Para reponer ----------------------------------------------------------------------------------

export function restockSheets(items: StockListItem[], subtitle: string): SheetSpec[] {
  return [
    {
      name: 'Para reponer',
      title: 'Productos para reponer',
      subtitle,
      columns: [
        { header: 'Producto', width: 36 },
        { header: 'Código', width: 18 },
        { header: 'Categoría', width: 20 },
        { header: 'Subcategoría', width: 20 },
        { header: 'Proveedor', width: 24 },
        { header: 'Stock', width: 12 },
        { header: 'Mínimo', width: 12 },
        { header: 'Falta', width: 12 },
      ],
      rows: items.map((i) => [
        text(i.name),
        emptyOr(i.barcode),
        text(i.categoryName),
        text(i.subcategoryName),
        emptyOr(i.defaultSupplier?.name ?? null),
        quantityCell(i.stockQuantity, i.saleUnit),
        quantityCell(i.minStock, i.saleUnit),
        quantityCell(i.shortfall, i.saleUnit),
      ]),
      totals: [[boldText(`Total de productos: ${items.length}`)]],
    },
  ];
}

// --- 9. Ventas de "Varios" ----------------------------------------------------------------------------

export function miscSalesSheets(r: MiscSalesResponse, subtitle: string): SheetSpec[] {
  return [
    {
      name: 'Ventas de Varios',
      title: 'Ventas de "Varios"',
      subtitle,
      columns: [
        { header: 'Fecha y hora', width: 18 },
        { header: 'Día de trabajo', width: 16 },
        { header: 'Venta #', width: 10 },
        { header: 'Turno', width: 12 },
        { header: 'Vendió', width: 24 },
        { header: 'Descripción', width: 32 },
        { header: 'Cantidad', width: 10 },
        { header: 'Precio', width: 16 },
        { header: 'Descuento', width: 16 },
        { header: 'Importe', width: 16 },
      ],
      rows: r.items.map((i) => [
        dateTimeCell(i.createdAt),
        dateOnlyCell(i.businessDate),
        countCell(i.saleId, { f: '0' }),
        text(SHIFT_LABELS[i.cashSession.shift]),
        text(i.user.fullName),
        emptyOr(i.customDescription),
        quantityCell(i.quantity, /^\d+(\.0+)?$/.test(i.quantity) ? 'UNIT' : 'KG'),
        moneyCents(i.unitPrice),
        moneyCents(i.discountAmount),
        moneyCents(i.lineTotal),
      ]),
      totals: [
        [
          boldText('Total'),
          null,
          null,
          null,
          null,
          boldText(`Líneas: ${r.totals.lineCount}`),
          null,
          null,
          null,
          moneyCents(r.totals.amount),
        ],
      ],
    },
    {
      name: 'Por vendedor',
      title: 'Ventas de "Varios" por vendedor',
      subtitle,
      columns: [
        { header: 'Vendedor', width: 28 },
        { header: 'Cantidad de Varios', width: 20 },
        { header: 'Importe', width: 18 },
      ],
      rows: r.byUser.map((u) => [
        text(u.user.fullName),
        countCell(u.lineCount),
        moneyCents(u.amount),
      ]),
      totals: [[boldText('Total'), countCell(r.totals.lineCount), moneyCents(r.totals.amount)]],
    },
  ];
}

export const REPORT_TITLES: Record<ReportKind, string> = {
  sales: 'Ventas',
  'top-products': 'Más vendidos',
  'idle-products': 'Sin movimiento',
  profit: 'Ganancia',
  'stock-valuation': 'Stock valorizado',
  'cash-differences': 'Diferencias de caja',
  'supplier-debt': 'Deuda con proveedores',
  restock: 'Para reponer',
  'miscellaneous-sales': 'Ventas de Varios',
};
