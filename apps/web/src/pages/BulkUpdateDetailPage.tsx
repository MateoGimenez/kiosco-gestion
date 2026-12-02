// Detalle de un aumento masivo ya aplicado: el antes y el después de cada producto que cambió.
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Decimal, formatMoney, formatMoneyWithCents } from '@kiosco/shared';
import { ErrorMessage } from '../components/ErrorMessage';
import { LoadingState } from '../components/LoadingState';
import { ApiError } from '../lib/api';
import { formatPrice } from '../lib/catalog/pricing';
import { formatDateTime } from '@kiosco/shared';
import { bulkApi, pricingKeys } from '../lib/pricing/api';
import { TARGET_LABELS, filterText, percentText } from '../lib/pricing/labels';

export function BulkUpdateDetailPage() {
  const updateId = Number(useParams().id);
  const update = useQuery({
    queryKey: pricingKeys.bulkDetail(updateId),
    queryFn: ({ signal }) => bulkApi.get(updateId, signal),
    enabled: Number.isInteger(updateId) && updateId > 0,
  });

  if (update.isPending) return <LoadingState label="Cargando el aumento…" />;
  if (update.isError) {
    const notFound = update.error instanceof ApiError && update.error.status === 404;
    return (
      <div className="page">
        <Link to="/pricing/aumentos" className="back-link">
          ‹ Volver a Aumentos anteriores
        </Link>
        <ErrorMessage
          title={notFound ? 'No encontramos ese aumento' : 'No se pudo cargar el aumento'}
          error={update.error}
          {...(notFound ? {} : { onRetry: () => void update.refetch() })}
        />
      </div>
    );
  }
  const u = update.data;
  const showCost = u.target === 'COST';

  return (
    <div className="page">
      <Link to="/pricing/aumentos" className="back-link">
        ‹ Volver a Aumentos anteriores
      </Link>
      <h1>Aumento n.º {u.id}</h1>

      <section className="panel panel--wide" aria-label="Datos del aumento">
        <dl className="facts">
          <div>
            <dt>Productos elegidos</dt>
            <dd>{filterText(u)}</dd>
          </div>
          <div>
            <dt>Qué subió</dt>
            <dd>
              {percentText(u.percent)} {TARGET_LABELS[u.target]}
            </dd>
          </div>
          {new Decimal(u.priceRoundingStep).gt(0) && (
            <div>
              <dt>Redondeo del precio</dt>
              <dd>Hacia arriba, a {formatMoney(u.priceRoundingStep)}</dd>
            </div>
          )}
          <div>
            <dt>Lo hizo</dt>
            <dd>
              {u.user.fullName}, {formatDateTime(u.createdAt)}
            </dd>
          </div>
          <div>
            <dt>Productos que cambiaron</dt>
            <dd>{u.productsAffected}</dd>
          </div>
        </dl>
        {u.productsExcluded > 0 && (
          <p className="page__note">
            {u.productsExcluded}{' '}
            {u.productsExcluded === 1
              ? 'producto sin tildar no cambió'
              : 'productos sin tildar no cambiaron'}
            .
          </p>
        )}
      </section>

      <section className="stack" aria-labelledby="bulk-items-title">
        <h2 id="bulk-items-title">Antes y después</h2>
        <ul
          className={`plist ${showCost ? 'plist--bulk-items-cost' : 'plist--bulk-items'}`}
          aria-label="Productos que cambiaron"
        >
          <li className="plist__head" aria-hidden="true">
            <span>Producto</span>
            {showCost && <span className="plist__num">Costo sin IVA</span>}
            <span className="plist__num">Precio de venta</span>
          </li>
          {u.items.map((item) => (
            <li key={item.priceChangeId} className="plist__row">
              <div className="plist__who">
                <Link to={`/pricing/${item.productId}`} className="plist__name">
                  {item.productName}
                </Link>
              </div>
              {showCost && (
                <div className="plist__num">
                  <span className="plist__label">Costo sin IVA</span>
                  {formatMoneyWithCents(item.before.netCostPrice)} →{' '}
                  <strong>{formatMoneyWithCents(item.after.netCostPrice)}</strong>
                </div>
              )}
              <div className="plist__num">
                <span className="plist__label">Precio de venta</span>
                {new Decimal(item.before.salePrice).eq(item.after.salePrice) ? (
                  <>
                    <strong>{formatPrice(item.after.salePrice)}</strong>
                    <span className="plist__sub">Quedó igual</span>
                  </>
                ) : (
                  <>
                    {formatPrice(item.before.salePrice)} →{' '}
                    <strong>{formatPrice(item.after.salePrice)}</strong>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
