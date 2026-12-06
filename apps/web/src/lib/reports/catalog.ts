// Los reportes que se ofrecen en el menú (docs/api/reportes.md, sección 13 punto 1).
import { REPORT_OWNER_ONLY, type ReportKind } from '@kiosco/shared';
import type { UserRole } from '@kiosco/shared';

export interface ReportEntry {
  kind: ReportKind;
  /** Ruta de la pantalla. */
  to: string;
  title: string;
  description: string;
  group: 'sales' | 'stock' | 'money';
}

export const REPORT_GROUPS: Record<ReportEntry['group'], string> = {
  sales: 'Ventas y ganancia',
  stock: 'Productos y stock',
  money: 'Caja y proveedores',
};

export const REPORT_ENTRIES: readonly ReportEntry[] = [
  {
    kind: 'sales',
    to: '/reportes/ventas',
    title: 'Ventas',
    description:
      'Lo vendido por día de trabajo, turno, caja y medio de pago, con el recargo aparte.',
    group: 'sales',
  },
  {
    kind: 'top-products',
    to: '/reportes/mas-vendidos',
    title: 'Más vendidos',
    description: 'Qué productos se vendieron más, por importe o por cantidad.',
    group: 'sales',
  },
  {
    kind: 'profit',
    to: '/reportes/ganancia',
    title: 'Ganancia',
    description: 'Cuánto se ganó sobre el costo, por categoría y por período.',
    group: 'sales',
  },
  {
    kind: 'miscellaneous-sales',
    to: '/reportes/ventas-varios',
    title: 'Ventas de "Varios"',
    description: 'Lo que se cobró como "Varios", con quién lo vendió y un resumen por vendedor.',
    group: 'sales',
  },
  {
    kind: 'idle-products',
    to: '/reportes/sin-movimiento',
    title: 'Sin movimiento',
    description: 'Productos que no se vendieron en las fechas que elijas.',
    group: 'stock',
  },
  {
    kind: 'restock',
    to: '/reponer',
    title: 'Para reponer',
    description: 'Productos con el stock en el mínimo o por debajo, para armar el pedido.',
    group: 'stock',
  },
  {
    kind: 'stock-valuation',
    to: '/reportes/stock-valorizado',
    title: 'Stock valorizado',
    description: 'Cuánta plata hay en mercadería hoy, a costo sin IVA.',
    group: 'stock',
  },
  {
    kind: 'cash-differences',
    to: '/reportes/diferencias-de-caja',
    title: 'Diferencias de caja',
    description: 'Faltantes y sobrantes al cerrar cada caja, por turno y por quien la abrió.',
    group: 'money',
  },
  {
    kind: 'supplier-debt',
    to: '/reportes/deuda-proveedores',
    title: 'Deuda con proveedores',
    description: 'Cuánto se les debe hoy, o a una fecha pasada.',
    group: 'money',
  },
];

/** ¿Este rol puede ver el reporte? Ganancia y stock valorizado, solo el dueño (el servidor igual valida). */
export function canSeeReport(kind: ReportKind, role: UserRole | null): boolean {
  if (role === 'OWNER') return true;
  if (role === 'MANAGER') return !REPORT_OWNER_ONLY.includes(kind);
  return false;
}
