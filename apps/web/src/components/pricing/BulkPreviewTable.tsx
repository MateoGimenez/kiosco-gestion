import { memo, useEffect, useRef } from 'react';
import { Decimal, formatMoneyWithCents, formatPercent } from '@kiosco/shared';
import { formatPrice } from '../../lib/catalog/pricing';
import { SKIP_REASON_LABELS, signedPercent } from '../../lib/pricing/labels';
import type {
  BulkPricePreview,
  BulkPricePreviewItem,
  BulkUpdateTarget,
} from '../../lib/pricing/types';
import { Badge } from '../Badge';

interface RowProps {
  item: BulkPricePreviewItem;
  target: BulkUpdateTarget;
  checked: boolean;
  onToggle: (productId: number) => void;
}

const BulkRow = memo(function BulkRow({ item, target, checked, onToggle }: RowProps) {
  const priceSame = new Decimal(item.before.salePrice).eq(item.after.salePrice);
  const loss = checked && item.isBelowCost;
  const classes = ['blist__row', checked ? '' : 'is-off', loss ? 'is-loss' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <li className={classes}>
      <label className="blist__check">
        <input
          type="checkbox"
          checked={checked}
          onChange={() => onToggle(item.productId)}
          aria-label={`Incluir ${item.name}`}
        />
      </label>
      <div className="plist__who">
        <span className="plist__name blist__name">{item.name}</span>
        <span className="plist__sub">
          {item.category.name} · {item.subcategory.name}
        </span>
        {((checked && item.isBelowCost) || !checked) && (
          <span className="blist__marks">
            {!checked && <Badge tone="off">No cambia</Badge>}
            {checked && item.isBelowCost && <Badge tone="bad">A pérdida</Badge>}
          </span>
        )}
      </div>
      {target === 'COST' && (
        <div className="plist__num blist__cell">
          <span className="plist__label">Costo sin IVA</span>
          {formatMoneyWithCents(item.before.netCostPrice)} →{' '}
          <strong>
            {formatMoneyWithCents(checked ? item.after.netCostPrice : item.before.netCostPrice)}
          </strong>
        </div>
      )}
      <div className="plist__num blist__cell">
        <span className="plist__label">Precio de venta</span>
        {checked ? (
          priceSame ? (
            <strong>{formatPrice(item.before.salePrice)}</strong>
          ) : (
            <>
              {formatPrice(item.before.salePrice)} →{' '}
              <strong>{formatPrice(item.after.salePrice)}</strong>
            </>
          )
        ) : (
          formatPrice(item.before.salePrice)
        )}
        {checked && !item.keepsPrice && !priceSame && item.salePriceChangePercent !== null && (
          <span className="plist__sub">{signedPercent(item.salePriceChangePercent)}</span>
        )}
        {checked && item.keepsPrice && (
          <span className="blist__keeps">
            Queda igual: el precio actual es más alto que el sugerido (
            {item.suggestedPrice ? formatPrice(item.suggestedPrice) : '—'})
          </span>
        )}
        {checked && !item.keepsPrice && priceSame && (
          <span className="plist__sub">Queda igual: ya era el sugerido</span>
        )}
      </div>
      <div className={`plist__num blist__cell${loss ? ' text-bad' : ''}`}>
        <span className="plist__label">Margen real después</span>
        {checked && item.realMarginPercentAfter !== null
          ? formatPercent(item.realMarginPercentAfter)
          : !checked && item.realMarginPercentBefore !== null
            ? formatPercent(item.realMarginPercentBefore)
            : '—'}
      </div>
    </li>
  );
});

interface TableProps {
  preview: BulkPricePreview;
  excluded: ReadonlySet<number>;
  onToggle: (productId: number) => void;
  onToggleAll: (checkAll: boolean) => void;
}

/** Productos que cambian, con casilla para destildar, y debajo los que no cambian y por qué. */
export function BulkPreviewTable({ preview, excluded, onToggle, onToggleAll }: TableProps) {
  const allRef = useRef<HTMLInputElement>(null);
  const selected = preview.items.length - excluded.size;
  const all = excluded.size === 0;
  const none = selected === 0;
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = !all && !none;
  }, [all, none]);

  return (
    <div className="stack">
      {preview.items.length > 0 && (
        <>
          <label className="check blist__all">
            <input ref={allRef} type="checkbox" checked={all} onChange={() => onToggleAll(!all)} />
            <span>Todos los productos de la lista</span>
          </label>
          <ul
            className={`plist blist ${preview.target === 'COST' ? 'blist--cost' : 'blist--price'}`}
            aria-label="Productos que cambian"
          >
            <li className="plist__head blist__head" aria-hidden="true">
              <span />
              <span>Producto</span>
              {preview.target === 'COST' && <span className="plist__num">Costo sin IVA</span>}
              <span className="plist__num">Precio de venta</span>
              <span className="plist__num">Margen real después</span>
            </li>
            {preview.items.map((item) => (
              <BulkRow
                key={item.productId}
                item={item}
                target={preview.target}
                checked={!excluded.has(item.productId)}
                onToggle={onToggle}
              />
            ))}
          </ul>
        </>
      )}
      {preview.skipped.length > 0 && (
        <details className="skipped">
          <summary>No cambian ({preview.skipped.length})</summary>
          <ul className="skipped__list">
            {preview.skipped.map((s) => (
              <li key={s.productId}>
                <span className="skipped__name">{s.name}</span>
                <span className="plist__sub">{SKIP_REASON_LABELS[s.reason]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
