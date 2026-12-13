// Importación de productos desde Excel (docs/api/importacion-productos.md 3, 5 y 10.2).

/** Filas con datos que se aceptan en una planilla. */
export const IMPORT_MAX_ROWS = 5000;
/** Tamaño máximo del .xlsx, en MB (constante, no .env). */
export const IMPORT_MAX_FILE_MB = 5;
/** Tamaño máximo del archivo, en bytes. */
export const IMPORT_MAX_FILE_BYTES = IMPORT_MAX_FILE_MB * 1024 * 1024;

/** Títulos exactos de la fila 1 de la hoja "Productos", en orden (3.2). */
export const IMPORT_TEMPLATE_COLUMNS = [
  'Código de barras',
  'Nombre',
  'Categoría',
  'Subcategoría',
  'Unidad de venta',
  'IVA %',
  'Costo neto (sin IVA)',
  'Precio de venta (con IVA)',
  'Margen propio %',
  'Stock mínimo',
  'Unidades por bulto',
  'Stock inicial',
] as const;

/** Campo de cada columna, en el mismo orden que `IMPORT_TEMPLATE_COLUMNS`. */
export const IMPORT_COLUMNS = [
  'barcode',
  'name',
  'category',
  'subcategory',
  'saleUnit',
  'vatRatePercent',
  'netCostPrice',
  'salePrice',
  'marginPercent',
  'minStock',
  'unitsPerPack',
  'initialStock',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

/** Nombre de la hoja de datos de la plantilla. */
export const IMPORT_SHEET_NAME = 'Productos';
export const IMPORT_TEMPLATE_FILE_NAME = 'plantilla-productos.xlsx';

export const IMPORT_ROW_ERROR_CODES = [
  'ROW_REQUIRED',
  'ROW_TEXT_TOO_LONG',
  'ROW_CELL_TYPE_INVALID',
  'ROW_NUMBER_INVALID',
  'ROW_BARCODE_INVALID',
  'ROW_SALE_UNIT_INVALID',
  'ROW_VAT_INVALID',
  'ROW_NOT_WHOLE',
  'ROW_SALE_UNIT_NOT_WHOLE',
  'ROW_PRICE_REQUIRED',
  'ROW_MARGIN_OWNER_ONLY',
  'ROW_DUPLICATE_IN_FILE',
  'ROW_NAME_AMBIGUOUS',
  'ROW_PRODUCT_INACTIVE',
  'ROW_MISC_PRODUCT',
  'ROW_CATEGORY_INACTIVE',
  'ROW_SUBCATEGORY_INACTIVE',
  'ROW_STOCK_NEGATIVE',
] as const;
export type ImportRowErrorCode = (typeof IMPORT_ROW_ERROR_CODES)[number];

export const IMPORT_ROW_WARNING_CODES = [
  'WARN_STOCK_IGNORED',
  'WARN_BARCODE_AS_NUMBER',
  'WARN_BELOW_COST',
  'WARN_ALREADY_BELOW_COST',
  'WARN_PRICE_DOWN',
  'WARN_SAME_NAME_WITH_BARCODE',
  'WARN_NEW_CATEGORY',
  'WARN_NEW_SUBCATEGORY',
] as const;
export type ImportRowWarningCode = (typeof IMPORT_ROW_WARNING_CODES)[number];

export type ImportRowIssueCode = ImportRowErrorCode | ImportRowWarningCode;

/** Mensajes en español de cada código (los que llevan datos usan `{x}` y se completan con `importIssueMessage`). */
export const IMPORT_ISSUE_MESSAGES: Record<ImportRowIssueCode, string> = {
  ROW_REQUIRED: 'Falta este dato (es obligatorio).',
  ROW_TEXT_TOO_LONG: 'Es demasiado largo (máximo {max} caracteres).',
  ROW_CELL_TYPE_INVALID:
    'Esta celda no tiene un valor válido (¿es una fecha o un error de Excel?).',
  ROW_NUMBER_INVALID:
    'No es un número válido: escribilo sin puntos de miles y con hasta {decimals} decimales.',
  ROW_BARCODE_INVALID: 'El código de barras no es válido (sin espacios, hasta 50 caracteres).',
  ROW_SALE_UNIT_INVALID: 'La unidad tiene que ser "Unidad" o "Kg".',
  ROW_VAT_INVALID: 'El IVA tiene que ser 0; 2,5; 5; 10,5; 21 o 27.',
  ROW_NOT_WHOLE: 'Este producto se vende por unidad: usá números enteros.',
  ROW_SALE_UNIT_NOT_WHOLE:
    'Para venderlo por unidad, el stock, el mínimo y las unidades por bulto actuales tienen que ser enteros.',
  ROW_PRICE_REQUIRED: 'Para un producto nuevo hace falta el precio de venta.',
  ROW_MARGIN_OWNER_ONLY: 'Solo el dueño puede cargar el margen propio. Dejá la celda vacía.',
  ROW_DUPLICATE_IN_FILE:
    'Este producto está repetido en la planilla (filas {rows}). Dejá una sola.',
  ROW_NAME_AMBIGUOUS:
    'Hay {count} productos sin código con este nombre: no se sabe cuál es. Cambiá el nombre de uno desde su ficha, o cargá el cambio a mano.',
  ROW_PRODUCT_INACTIVE: 'El producto está desactivado: reactivalo desde su ficha o sacá la fila.',
  ROW_MISC_PRODUCT: 'El producto "Varios" no se importa.',
  ROW_CATEGORY_INACTIVE: 'La categoría está desactivada.',
  ROW_SUBCATEGORY_INACTIVE: 'La subcategoría está desactivada.',
  ROW_STOCK_NEGATIVE: 'El stock inicial no puede ser negativo.',
  WARN_STOCK_IGNORED: 'El producto ya existe: el stock no cambia. Para corregirlo, usá un ajuste.',
  WARN_BARCODE_AS_NUMBER:
    'El código vino como número: si empezaba con 0, se perdió. Dale formato Texto a la columna.',
  WARN_BELOW_COST: 'El precio queda por debajo del costo (venta a pérdida).',
  WARN_ALREADY_BELOW_COST:
    'Este producto ya se vende por debajo del costo. La planilla no cambia su precio ni su costo.',
  WARN_PRICE_DOWN: 'El precio baja: de $ {before} a $ {after}.',
  WARN_SAME_NAME_WITH_BARCODE:
    'Ya hay un producto con este nombre que tiene código de barras: se va a crear otro. Si es el mismo, escribí su código en la fila.',
  WARN_NEW_CATEGORY: 'Se va a crear la categoría "{name}".',
  WARN_NEW_SUBCATEGORY: 'Se va a crear la subcategoría "{name}".',
};

/** Arma el mensaje de un código completando los `{datos}` (los que faltan quedan vacíos). */
export function importIssueMessage(
  code: ImportRowIssueCode,
  params: Record<string, string | number> = {},
): string {
  return IMPORT_ISSUE_MESSAGES[code].replace(/\{(\w+)\}/g, (_m, key: string) =>
    String(params[key] ?? ''),
  );
}
