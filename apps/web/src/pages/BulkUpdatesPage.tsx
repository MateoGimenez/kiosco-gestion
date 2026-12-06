// Aumentos anteriores (Precios › Aumentos anteriores): lista paginada. Encargado y dueño.
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Decimal, formatMoney } from '@kiosco/shared';
import { ErrorMessage } from '../components/ErrorMessage';
import { LoadingState } from '../components/LoadingState';
import { Pagination } from '../components/Pagination';
import { formatDateTime } from '@kiosco/shared';
import { bulkApi, pricingKeys } from '../lib/pricing/api';
import { TARGET_LABELS, filterText, percentText } from '../lib/pricing/labels';

export function BulkUpdatesPage() {
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: pricingKeys.bulkList(page),
    queryFn: ({ signal }) => bulkApi.list(page, signal),
    placeholderData: (previous) => previous,
  });

  return (
    <div className="page">
      <Link to="/pricing" className="back-link">
        ‹ Volver a Precios
      </Link>
      <div className="page__header">
        <div>
          <h1>Aumentos anteriores</h1>
          <p className="page__sub">
            Los aumentos masivos que ya se aplicaron, del más nuevo al más viejo.
          </p>
        </div>
        <div className="page__actions">
          <Link to="/pricing/aumento-masivo" className="btn">
            Hacer un aumento
          </Link>
        </div>
      </div>

      {list.isPending && <LoadingState label="Cargando aumentos…" />}
      {list.isError && (
        <ErrorMessage
          title="No se pudo cargar la lista"
          error={list.error}
          onRetry={() => void list.refetch()}
        />
      )}
      {list.isSuccess && list.data.items.length === 0 && (
        <div className="empty">
          <p className="empty__title">Todavía no se hizo ningún aumento masivo.</p>
          <p>Cuando hagas uno, lo vas a ver acá con el antes y el después de cada producto.</p>
        </div>
      )}
      {list.isSuccess && list.data.items.length > 0 && (
        <>
          <ul className="plist plist--bulks" aria-label="Aumentos anteriores">
            <li className="plist__head" aria-hidden="true">
              <span>Aumento</span>
              <span>Productos elegidos</span>
              <span className="plist__num">Qué subió</span>
              <span className="plist__num">Productos</span>
            </li>
            {list.data.items.map((u) => (
              <li key={u.id} className="plist__row">
                <div className="plist__who">
                  <Link to={`/pricing/aumentos/${u.id}`} className="plist__name">
                    Aumento n.º {u.id} · {formatDateTime(u.createdAt)}
                  </Link>
                  <span className="plist__sub">{u.user.fullName}</span>
                </div>
                <div>
                  <span className="plist__label">Productos elegidos</span>
                  {filterText(u)}
                </div>
                <div className="plist__num">
                  <span className="plist__label">Qué subió</span>
                  {percentText(u.percent)} {TARGET_LABELS[u.target]}
                  {new Decimal(u.priceRoundingStep).gt(0) && (
                    <span className="plist__sub">
                      Redondeo a {formatMoney(u.priceRoundingStep)}
                    </span>
                  )}
                </div>
                <div className="plist__num">
                  <span className="plist__label">Productos</span>
                  {u.productsAffected} {u.productsAffected === 1 ? 'cambió' : 'cambiaron'}
                  {u.productsExcluded > 0 && (
                    <span className="plist__sub">{u.productsExcluded} sin tildar</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            page={list.data.page}
            pageSize={list.data.pageSize}
            total={list.data.total}
            onPage={setPage}
          />
        </>
      )}
    </div>
  );
}
