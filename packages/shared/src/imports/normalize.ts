// Nombre normalizado de un producto para la importación (importacion-productos.md 4.1 punto 3).
// UNA sola función: la usan la búsqueda en la base y las filas repetidas de la planilla.

/**
 * `trim` -> espacios seguidos pasan a uno -> minúsculas -> sin tildes ni diéresis (NFD y se quitan las marcas
 * U+0300 a U+036F). La ñ cuenta como n (igual que la búsqueda de productos por nombre).
 */
export function normalizeImportProductName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Nombre de categoría o subcategoría sin distinguir mayúsculas (los índices únicos usan `lower`). */
export function normalizeImportCategoryName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
