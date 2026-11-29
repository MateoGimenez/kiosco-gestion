// Textos de las pantallas de aumentos masivos y de precios.
import { formatPercent } from '@kiosco/shared';
import type {
  BulkPriceSkipReason,
  BulkUpdateTarget,
  PriceChangeItem,
  PriceChangedField,
} from './types';

export const TARGET_LABELS: Record<BulkUpdateTarget, string> = {
  COST: 'el costo',
  SALE_PRICE: 'el precio',
};

/** "sobre el costo" / "sobre el precio". */
export const TARGET_ON_LABELS: Record<BulkUpdateTarget, string> = {
  COST: 'sobre el costo',
  SALE_PRICE: 'sobre el precio',
};

export const SKIP_REASON_LABELS: Record<BulkPriceSkipReason, string> = {
  NO_COST: 'No tiene costo cargado',
  ZERO_PRICE: 'Tiene el precio en $ 0',
  NO_CHANGE: 'El redondeo lo deja igual',
};

export const CHANGED_FIELD_LABELS: Record<PriceChangedField, string> = {
  NET_COST: 'costo sin IVA',
  COST: 'costo con IVA',
  SALE_PRICE: 'precio de venta',
  MARGIN: 'margen propio',
};

/** "10 %" a partir de "10.00". */
export function percentText(value: string): string {
  return formatPercent(value);
}

/** Origen de una fila del historial, sin el link ("Manual", "Compra n.º 21 · Bebidas del Sur"...). */
export function sourceText(change: PriceChangeItem): string {
  switch (change.source) {
    case 'MANUAL':
      return 'A mano';
    case 'PURCHASE':
      return change.purchase
        ? `Compra n.º ${change.purchase.id} · ${change.purchase.supplierName}`
        : 'Compra';
    case 'BULK_UPDATE':
      return change.bulkPriceUpdate
        ? `Aumento n.º ${change.bulkPriceUpdate.id} (+${formatPercent(change.bulkPriceUpdate.percent)} ${TARGET_ON_LABELS[change.bulkPriceUpdate.target]})`
        : 'Aumento masivo';
    case 'IMPORT':
      return 'Importación';
  }
}
