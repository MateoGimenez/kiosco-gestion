// Acciones de auditoría (NF-08). `AuditLog.action` es un String en la base; esta es la lista de referencia.
export const AUDIT_ACTIONS = {
  ACCESS_DENIED: 'ACCESS_DENIED',
  /** La escribe el servicio al notar otra clave pública de copias (ADR 006 6.7.6). */
  BACKUP_KEY_CHANGED: 'BACKUP_KEY_CHANGED',
  /** La escribe `npm run backup:test-restore` (ADR 006 6.7.9). */
  BACKUP_RESTORE_TEST: 'BACKUP_RESTORE_TEST',
  /** Cambio de las carpetas de copias desde la pantalla (primer-uso.md 4.6). */
  BACKUP_FOLDERS_CHANGED: 'BACKUP_FOLDERS_CHANGED',
  BULK_PRICE_UPDATE: 'BULK_PRICE_UPDATE',
  CASH_MOVEMENT_IN: 'CASH_MOVEMENT_IN',
  CASH_MOVEMENT_OUT: 'CASH_MOVEMENT_OUT',
  CASH_SESSION_CLOSE: 'CASH_SESSION_CLOSE',
  CASH_SESSION_NOTE: 'CASH_SESSION_NOTE',
  CASH_SESSION_OPEN: 'CASH_SESSION_OPEN',
  CATEGORY_CREATE: 'CATEGORY_CREATE',
  CATEGORY_UPDATE: 'CATEGORY_UPDATE',
  DISCOUNT_APPLIED: 'DISCOUNT_APPLIED',
  LOGIN: 'LOGIN',
  LOGIN_FAILED: 'LOGIN_FAILED',
  LOGIN_LOCKED: 'LOGIN_LOCKED',
  LOGOUT: 'LOGOUT',
  /** Acceso desde otros dispositivos prendido o apagado (ADR 009 sección 12). */
  NETWORK_ACCESS_CHANGED: 'NETWORK_ACCESS_CHANGED',
  PASSWORD_CHANGE: 'PASSWORD_CHANGE',
  PASSWORD_CHANGE_FAILED: 'PASSWORD_CHANGE_FAILED',
  PASSWORD_RESET: 'PASSWORD_RESET',
  PAYMENT_METHOD_UPDATE: 'PAYMENT_METHOD_UPDATE',
  PRICE_CHANGE: 'PRICE_CHANGE',
  PRODUCT_CREATE: 'PRODUCT_CREATE',
  /** Importación de productos desde Excel (etapa 8): un solo registro con todo el resumen. */
  PRODUCT_IMPORT: 'PRODUCT_IMPORT',
  PRODUCT_SUPPLIER_ASSIGN: 'PRODUCT_SUPPLIER_ASSIGN',
  PRODUCT_UPDATE: 'PRODUCT_UPDATE',
  PURCHASE_ATTACHMENT_ADD: 'PURCHASE_ATTACHMENT_ADD',
  PURCHASE_ATTACHMENT_DELETE: 'PURCHASE_ATTACHMENT_DELETE',
  PURCHASE_CREATE: 'PURCHASE_CREATE',
  PURCHASE_PRICE_UPDATE: 'PURCHASE_PRICE_UPDATE',
  PURCHASE_VOID: 'PURCHASE_VOID',
  /** Exportación a Excel (decidida el 2026-12-02): sin importes ni contenido del archivo. */
  REPORT_EXPORT: 'REPORT_EXPORT',
  SALE_VOID: 'SALE_VOID',
  /** Fin del asistente de primer uso (ADR 009 sección 11). */
  SETUP_COMPLETE: 'SETUP_COMPLETE',
  SETTINGS_UPDATE: 'SETTINGS_UPDATE',
  STOCK_ADJUST: 'STOCK_ADJUST',
  SUBCATEGORY_CREATE: 'SUBCATEGORY_CREATE',
  SUBCATEGORY_UPDATE: 'SUBCATEGORY_UPDATE',
  SUPPLIER_ACCOUNT_ADJUST: 'SUPPLIER_ACCOUNT_ADJUST',
  SUPPLIER_CREATE: 'SUPPLIER_CREATE',
  SUPPLIER_OPENING_BALANCE: 'SUPPLIER_OPENING_BALANCE',
  SUPPLIER_PAYMENT: 'SUPPLIER_PAYMENT',
  SUPPLIER_REFUND: 'SUPPLIER_REFUND',
  SUPPLIER_UPDATE: 'SUPPLIER_UPDATE',
  USER_CREATE: 'USER_CREATE',
  USER_UPDATE: 'USER_UPDATE',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

/**
 * Tipos de registro (`AuditLog.entityType`) que usa el sistema, sacados de los `entityType` que escribe la API hoy
 * (más `ProductImport`, de la importación de productos, etapa 8). Sirve para el filtro "buscar un registro" del visor.
 * En `ACCESS_DENIED` el tipo es `Route` y el id es la ruta (ver modelo-datos.md 2.21).
 */
export const AUDIT_ENTITY_TYPES = [
  'Backup',
  'BulkPriceUpdate',
  'CashMovement',
  'CashSession',
  'Category',
  'PaymentMethod',
  'Product',
  'ProductImport',
  'Purchase',
  'Report',
  'Route',
  'Sale',
  'Setting',
  'Subcategory',
  'Supplier',
  'User',
] as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

// --- Nombres en español para el visor de auditoría (docs/api/copias-y-auditoria.md 4.2.1) ---------------------

/** Grupos del desplegable "Tipo de acción", en el orden en que se muestran. */
export const AUDIT_ACTION_GROUPS = [
  'Ventas',
  'Caja',
  'Stock',
  'Precios',
  'Compras',
  'Proveedores',
  'Usuarios y accesos',
  'Configuración',
  'Reportes e importaciones',
] as const;
export type AuditActionGroup = (typeof AUDIT_ACTION_GROUPS)[number];

/** Nombre en español de cada acción y el grupo del desplegable. Un test verifica que no falte ninguna. */
export const AUDIT_ACTION_LABELS: Record<AuditAction, { label: string; group: AuditActionGroup }> =
  {
    ACCESS_DENIED: { label: 'Acceso rechazado', group: 'Usuarios y accesos' },
    BACKUP_KEY_CHANGED: { label: 'Cambio de la clave de las copias', group: 'Configuración' },
    BACKUP_FOLDERS_CHANGED: { label: 'Cambio de las carpetas de copias', group: 'Configuración' },
    BACKUP_RESTORE_TEST: {
      label: 'Prueba de restauración de copias',
      group: 'Configuración',
    },
    BULK_PRICE_UPDATE: { label: 'Aumento masivo de precios', group: 'Precios' },
    CASH_MOVEMENT_IN: { label: 'Ingreso de efectivo a la caja', group: 'Caja' },
    CASH_MOVEMENT_OUT: { label: 'Retiro de efectivo de la caja', group: 'Caja' },
    CASH_SESSION_CLOSE: { label: 'Cierre de caja', group: 'Caja' },
    CASH_SESSION_NOTE: { label: 'Nota en una caja cerrada', group: 'Caja' },
    CASH_SESSION_OPEN: { label: 'Apertura de caja', group: 'Caja' },
    CATEGORY_CREATE: { label: 'Categoría creada', group: 'Configuración' },
    CATEGORY_UPDATE: { label: 'Categoría modificada', group: 'Configuración' },
    DISCOUNT_APPLIED: { label: 'Descuento en una venta', group: 'Ventas' },
    LOGIN: { label: 'Ingreso al sistema', group: 'Usuarios y accesos' },
    LOGIN_FAILED: { label: 'Ingreso fallido', group: 'Usuarios y accesos' },
    LOGIN_LOCKED: { label: 'Ingreso bloqueado por intentos', group: 'Usuarios y accesos' },
    LOGOUT: { label: 'Salida del sistema', group: 'Usuarios y accesos' },
    NETWORK_ACCESS_CHANGED: {
      label: 'Acceso desde otros dispositivos modificado',
      group: 'Configuración',
    },
    PASSWORD_CHANGE: { label: 'Cambio de contraseña', group: 'Usuarios y accesos' },
    PASSWORD_CHANGE_FAILED: { label: 'Cambio de contraseña fallido', group: 'Usuarios y accesos' },
    PASSWORD_RESET: { label: 'Contraseña restablecida', group: 'Usuarios y accesos' },
    PAYMENT_METHOD_UPDATE: { label: 'Medio de pago modificado', group: 'Configuración' },
    PRICE_CHANGE: { label: 'Cambio de precio', group: 'Precios' },
    PRODUCT_CREATE: { label: 'Producto creado', group: 'Stock' },
    PRODUCT_IMPORT: { label: 'Importación de productos', group: 'Reportes e importaciones' },
    PRODUCT_SUPPLIER_ASSIGN: { label: 'Proveedor habitual asignado', group: 'Proveedores' },
    PRODUCT_UPDATE: { label: 'Producto modificado', group: 'Stock' },
    PURCHASE_ATTACHMENT_ADD: { label: 'Adjunto de compra agregado', group: 'Compras' },
    PURCHASE_ATTACHMENT_DELETE: { label: 'Adjunto de compra borrado', group: 'Compras' },
    PURCHASE_CREATE: { label: 'Compra registrada', group: 'Compras' },
    PURCHASE_PRICE_UPDATE: { label: 'Precios actualizados desde una compra', group: 'Precios' },
    PURCHASE_VOID: { label: 'Anulación de compra', group: 'Compras' },
    REPORT_EXPORT: { label: 'Exportación de reporte a Excel', group: 'Reportes e importaciones' },
    SALE_VOID: { label: 'Anulación de venta', group: 'Ventas' },
    SETUP_COMPLETE: { label: 'Primer uso terminado', group: 'Configuración' },
    SETTINGS_UPDATE: { label: 'Configuración modificada', group: 'Configuración' },
    STOCK_ADJUST: { label: 'Ajuste de stock', group: 'Stock' },
    SUBCATEGORY_CREATE: { label: 'Subcategoría creada', group: 'Configuración' },
    SUBCATEGORY_UPDATE: { label: 'Subcategoría modificada', group: 'Configuración' },
    SUPPLIER_ACCOUNT_ADJUST: { label: 'Ajuste de cuenta de proveedor', group: 'Proveedores' },
    SUPPLIER_CREATE: { label: 'Proveedor creado', group: 'Proveedores' },
    SUPPLIER_OPENING_BALANCE: { label: 'Saldo inicial de proveedor', group: 'Proveedores' },
    SUPPLIER_PAYMENT: { label: 'Pago a proveedor', group: 'Proveedores' },
    SUPPLIER_REFUND: { label: 'Devolución de proveedor', group: 'Proveedores' },
    SUPPLIER_UPDATE: { label: 'Proveedor modificado', group: 'Proveedores' },
    USER_CREATE: { label: 'Usuario creado', group: 'Usuarios y accesos' },
    USER_UPDATE: { label: 'Usuario modificado', group: 'Usuarios y accesos' },
  };

/** Tipos de registro que se pueden buscar a mano ("venta 1532"): los que tienen número propio en otras pantallas. */
export const AUDIT_RECORD_SEARCH_TYPES: readonly {
  entityType: AuditEntityType;
  label: string;
}[] = [
  { entityType: 'Sale', label: 'Venta' },
  { entityType: 'Purchase', label: 'Compra' },
  { entityType: 'Product', label: 'Producto' },
  { entityType: 'CashSession', label: 'Caja' },
  { entityType: 'Supplier', label: 'Proveedor' },
  { entityType: 'User', label: 'Usuario' },
  { entityType: 'Category', label: 'Categoría' },
  { entityType: 'Subcategory', label: 'Subcategoría' },
  { entityType: 'BulkPriceUpdate', label: 'Aumento de precios' },
];
