import { formatMoneyWithCents, formatPercent } from '@kiosco/shared';
import { formatPrice } from '../../lib/catalog/pricing';
import type { BelowCostItem } from '../../lib/pricing/types';

interface BelowCostListProps {
  items: readonly BelowCostItem[];
  label?: string;
}

/** Productos que quedan a pérdida: nombre, precio, costo con IVA y margen real (en rojo, con texto). */
export function BelowCostList({ items, label = 'Productos a pérdida' }: BelowCostListProps) {
  return (
    // Con muchos productos la lista se desliza; se puede recorrer con el teclado.
    <ul className="loss-list" aria-label={label} tabIndex={0}>
      {items.map((item) => (
        <li key={item.productId} className="loss-list__item">
          <span className="loss-list__name">{item.name}</span>
          <span className="loss-list__nums">
            Precio {formatPrice(item.salePrice)} · Costo con IVA{' '}
            {formatMoneyWithCents(item.costPrice)}
            {item.realMarginPercent !== null && (
              <>
                {' · '}
                <strong className="text-bad">
                  Margen real {formatPercent(item.realMarginPercent)}
                </strong>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
