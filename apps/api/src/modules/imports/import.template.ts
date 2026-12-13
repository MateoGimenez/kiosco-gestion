// Plantilla `.xlsx` de la importación (docs/api/importacion-productos.md 3.1): tres hojas ("Productos", "Instrucciones"
// y "Categorías") armadas con el mismo escritor de los reportes (en un hilo aparte, ADR 008). Todo texto pasa por
// `sanitizeSpreadsheetText` (un nombre de categoría que empiece con `=` se escribe con apóstrofo).
import {
  IMPORT_MAX_FILE_MB,
  IMPORT_MAX_ROWS,
  IMPORT_SHEET_NAME,
  IMPORT_TEMPLATE_COLUMNS,
  sanitizeSpreadsheetText,
} from '@kiosco/shared';
import type { AppContext } from '../../context';
import { buildInWorker } from '../reports/reports.xlsx';
import type { PlainCell, PlainSheet } from '../reports/reports.xlsx.types';

const text = (value: string, style: Partial<PlainCell> = {}): PlainCell => ({
  k: 's',
  v: sanitizeSpreadsheetText(value),
  ...style,
});

/** Filas con formato Texto en la columna del código (para que Excel no le saque los ceros ni la muestre como `7,79E+12`). */
const BARCODE_TEXT_ROWS = 1000;

const INSTRUCTIONS: string[] = [
  'Cómo completar la planilla de productos',
  '',
  'La hoja "Productos" tiene los títulos en la fila 1: no los cambies ni muevas las columnas. Cargá un producto por fila, desde la fila 2.',
  '',
  'Código de barras: opcional. Si el producto ya existe, el código es lo que se usa para encontrarlo. Si no tiene código, se busca por nombre (sin mayúsculas ni tildes). Si empieza con 0, dale formato Texto a la columna.',
  'Nombre (obligatorio): hasta 120 caracteres. En un producto que ya existe, si es distinto, se cambia.',
  'Categoría y Subcategoría (obligatorias): se crean si no existen. Podés copiarlas de la hoja "Categorías". Las desactivadas no se pueden usar.',
  'Unidad de venta: "Unidad" o "Kg". Obligatoria en un producto nuevo; vacía en uno que ya existe = no cambia.',
  'IVA %: 0; 2,5; 5; 10,5; 21 o 27. Vacío = 21 en un producto nuevo; en uno que ya existe, no cambia.',
  'Costo neto (sin IVA): hasta 2 decimales. El costo final se calcula con el IVA.',
  'Precio de venta (con IVA): obligatorio en un producto nuevo. Si el precio de un producto que ya existe baja, la vista previa te lo muestra antes de importar.',
  'Margen propio %: solo lo puede cargar el dueño. Dejalo vacío si no estás seguro.',
  'Stock mínimo y Unidades por bulto: enteros si el producto se vende por unidad.',
  'Stock inicial: solo cuenta en los productos nuevos (queda como "carga inicial"). El stock de un producto que ya existe NO cambia: para corregirlo, usá un ajuste de stock.',
  '',
  'Números: escribilos con coma decimal y sin puntos de miles (por ejemplo 1440 o 1440,50).',
  'Una celda vacía nunca borra el valor que ya tiene un producto.',
  `Máximo ${IMPORT_MAX_ROWS.toLocaleString('es-AR')} filas y ${IMPORT_MAX_FILE_MB} MB por archivo. Las filas con errores no se importan: corregilas y volvé a importar la planilla.`,
  'Conviene importar con el kiosco tranquilo, porque los productos que se actualizan quedan bloqueados unos segundos.',
];

export async function buildImportTemplate(ctx: AppContext): Promise<Buffer> {
  // Solo categorías y subcategorías activas, sin márgenes.
  const categories = await ctx.prisma.category.findMany({
    where: { isActive: true },
    orderBy: { name: 'asc' },
    select: {
      name: true,
      subcategories: {
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { name: true },
      },
    },
  });

  const header = IMPORT_TEMPLATE_COLUMNS.map((title) => text(title, { b: true }));
  const barcodeBlank: PlainCell = { k: 's', v: '', f: '@' };
  const products: PlainSheet = {
    name: IMPORT_SHEET_NAME,
    widths: [20, 36, 18, 18, 16, 8, 20, 24, 16, 14, 18, 14],
    stickyRows: 1,
    data: [header, ...Array.from({ length: BARCODE_TEXT_ROWS }, () => [barcodeBlank])],
  };
  const instructions: PlainSheet = {
    name: 'Instrucciones',
    widths: [120],
    stickyRows: 0,
    data: INSTRUCTIONS.map((line, i) =>
      line === '' ? [] : [text(line, i === 0 ? { b: true } : {})],
    ),
  };
  const rows: (PlainCell | null)[][] = [
    [text('Categoría', { b: true }), text('Subcategoría', { b: true })],
  ];
  for (const c of categories) {
    if (c.subcategories.length === 0) rows.push([text(c.name), null]);
    for (const s of c.subcategories) rows.push([text(c.name), text(s.name)]);
  }
  const list: PlainSheet = { name: 'Categorías', widths: [28, 28], stickyRows: 1, data: rows };

  return buildInWorker([products, instructions, list]);
}
