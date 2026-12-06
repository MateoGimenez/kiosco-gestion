// Acciones de auditoría (NF-08). `AuditLog.action` es un String en la base; esta es la lista de referencia.
export const AUDIT_ACTIONS = {
  ACCESS_DENIED: 'ACCESS_DENIED',
  BULK_PRICE_UPDATE: 'BULK_PRICE_UPDATE',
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
  PASSWORD_CHANGE: 'PASSWORD_CHANGE',
  PASSWORD_CHANGE_FAILED: 'PASSWORD_CHANGE_FAILED',
  PASSWORD_RESET: 'PASSWORD_RESET',
  PAYMENT_METHOD_UPDATE: 'PAYMENT_METHOD_UPDATE',
  PRICE_CHANGE: 'PRICE_CHANGE',
  PRODUCT_CREATE: 'PRODUCT_CREATE',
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
  SETTINGS_UPDATE: 'SETTINGS_UPDATE',
  STOCK_ADJUST: 'STOCK_ADJUST',
  SUBCATEGORY_CREATE: 'SUBCATEGORY_CREATE',
  SUBCATEGORY_UPDATE: 'SUBCATEGORY_UPDATE',
  SUPPLIER_CREATE: 'SUPPLIER_CREATE',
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
