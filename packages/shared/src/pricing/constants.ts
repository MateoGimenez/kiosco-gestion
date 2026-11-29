// Constantes de los aumentos masivos (docs/api/precios.md 3.1).

/** Tope técnico de productos por aumento (también el máximo de destildados). No es una regla del negocio. */
export const MAX_BULK_PRICE_PRODUCTS = 2000;

/** Porcentaje máximo por aumento (H-75 a): si hace falta más, se hacen dos aumentos. */
export const MAX_BULK_PRICE_PERCENT = '100';

/** Máximo de productos al guardar los precios elegidos después de una compra (igual que los renglones de una compra). */
export const MAX_PURCHASE_PRICE_UPDATE_ITEMS = 200;
