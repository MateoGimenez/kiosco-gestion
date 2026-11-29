// Historial de precios y costos de un producto (PRE-06). Solo encargado y dueño.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { formatMoneyWithCents, formatPercent } from '@kiosco/shared';
import { formatPrice } from '../../lib/catalog/pricing';
import { formatDateTime } from '../../lib/format';
import { priceHistoryApi, pricingKeys } from '../../lib/pricing/api';
import { sourceText } from '../../lib/pricing/labels';
import type { PriceChangeItem, PriceChangedField } from '../../lib/pricing/types';
import { ErrorMessage } from '../ErrorMessage';
import { LoadingState } from '../LoadingState';
import { Pagination } from '../Pagination';

const MARGIN_INHERITED = 'El de su subcategoría o categoría';

/** "antes → después" si cambió (con el nuevo resaltado); si no, solo el valor, atenuado. */
function Change({
  changed,
  before,
  after,
}: {
  changed: boolean;
  before: ReactNode;
  after: ReactNode;
}) {
  if (!changed) return <span className="hist__same">{after}</span>;
  // Antes arriba (atenuado) y después abajo con la flecha: cada valor entero en su línea.
  return (
    <span className="hist__changed">
      <span className="hist__before">{before}</span>
      <strong className="hist__after">
        <span aria-hidden="true">→ </span>
        <span className="sr-only">cambió a </span>
        {after}
      </strong>
    </span>
  );
}

function Origin({ change }: { change: PriceChangeItem }) {
  const text = sourceText(change);
  if (change.source === 'PURCHASE' && change.purchase) {
    return <Link to={`/compras/${change.purchase.id}`}>{text}</Link>;
  }
  if (change.source === 'BULK_UPDATE' && change.bulkPriceUpdate) {
    return <Link to={`/pricing/aumentos/${change.bulkPriceUpdate.id}`}>{text}</Link>;
  }
  return <>{text}</>;
}

function HistoryRow({ change }: { change: PriceChangeItem }) {
  const has = (field: PriceChangedField) => change.changedFields.includes(field);
  const margin = (value: string | null) =>
    value === null ? MARGIN_INHERITED : formatPercent(value);
  return (
    <li className="plist__row">
      <div className="plist__who">
        <span className="plist__name hist__origin">
          <Origin change={change} />
        </span>
        <span className="plist__sub">
          {formatDateTime(change.createdAt)} · {change.user.fullName}
        </span>
      </div>
      <div className="plist__num">
        <span className="plist__label">Costo sin IVA</span>
        <Change
          changed={has('NET_COST')}
          before={formatMoneyWithCents(change.oldNetCostPrice)}
          after={formatMoneyWithCents(change.newNetCostPrice)}
        />
      </div>
      <div className="plist__num">
        <span className="plist__label">Costo con IVA</span>
        <Change
          changed={has('COST')}
          before={formatMoneyWithCents(change.oldCostPrice)}
          after={formatMoneyWithCents(change.newCostPrice)}
        />
      </div>
      <div className="plist__num">
        <span className="plist__label">Precio de venta</span>
        <Change
          changed={has('SALE_PRICE')}
          before={formatPrice(change.oldSalePrice)}
          after={formatPrice(change.newSalePrice)}
        />
      </div>
      <div className="plist__num">
        <span className="plist__label">Margen propio</span>
        <Change
          changed={has('MARGIN')}
          before={margin(change.oldMarginPercent)}
          after={margin(change.newMarginPercent)}
        />
      </div>
    </li>
  );
}

export function PriceHistory({ productId }: { productId: number }) {
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: pricingKeys.history(productId, page),
    queryFn: ({ signal }) => priceHistoryApi.list(productId, page, signal),
    placeholderData: (previous) => previous,
  });

  return (
    <section className="panel panel--wide" aria-labelledby="history-title">
      <h2 id="history-title">Historial de precios</h2>
      <p className="page__sub">
        Cada cambio de costo, margen o precio queda acá, del más nuevo al más viejo.
      </p>
      {history.isPending && <LoadingState label="Cargando el historial…" />}
      {history.isError && (
        <ErrorMessage
          title="No se pudo cargar el historial"
          error={history.error}
          onRetry={() => void history.refetch()}
        />
      )}
      {history.isSuccess && history.data.items.length === 0 && (
        <div className="empty">
          <p className="empty__title">Todavía no hay cambios de precio.</p>
          <p>Cuando se cambie el costo, el margen o el precio, lo vas a ver acá.</p>
        </div>
      )}
      {history.isSuccess && history.data.items.length > 0 && (
        <>
          <ul className="plist plist--history" aria-label="Cambios de precio">
            <li className="plist__head" aria-hidden="true">
              <span>Cambio</span>
              <span className="plist__num">Costo sin IVA</span>
              <span className="plist__num">Costo con IVA</span>
              <span className="plist__num">Precio de venta</span>
              <span className="plist__num">Margen propio</span>
            </li>
            {history.data.items.map((change) => (
              <HistoryRow key={change.id} change={change} />
            ))}
          </ul>
          <Pagination
            page={history.data.page}
            pageSize={history.data.pageSize}
            total={history.data.total}
            onPage={setPage}
          />
        </>
      )}
    </section>
  );
}
