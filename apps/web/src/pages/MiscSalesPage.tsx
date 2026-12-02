// REP-08: ventas de "Varios", con el resumen por vendedor (H-77 b) arriba.
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { reportFileName } from '@kiosco/shared';
import { Pagination } from '../components/Pagination';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar, RangeFields } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable } from '../components/reports/ReportTable';
import { AsideNote, Totals } from '../components/reports/Totals';
import { SelectField } from '../components/SelectField';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import {
  formatDateTime,
  formatMoney,
  formatMoneyWithCents,
  formatQuantity,
  pluralize,
  rangeText,
} from '../lib/reports/format';
import { useReportFilters } from '../lib/reports/useReportFilters';
import { SHIFT_LABELS } from '../lib/sales/labels';

export function MiscSalesPage() {
  const filters = useReportFilters({ userId: '' });
  const { from, to, ready, page } = filters;
  const { userId } = filters.extra;
  const filterParams = { from, to, userId: userId || undefined };
  const params = { ...filterParams, page };
  const query = useQuery({
    queryKey: reportKeys.report('miscellaneous-sales', params),
    queryFn: ({ signal }) => reportsApi.miscSales(params, signal),
    enabled: ready,
    placeholderData: (previous) => previous,
  });

  // Con un vendedor elegido, el resumen trae solo a esa persona: para seguir ofreciendo a todos
  // se pide el mismo rango sin ese filtro.
  const peopleParams = { from, to, pageSize: 1 };
  const everyone = useQuery({
    queryKey: reportKeys.report('miscellaneous-sales', peopleParams),
    queryFn: ({ signal }) => reportsApi.miscSales(peopleParams, signal),
    enabled: ready && userId !== '',
  });
  const people = (userId ? everyone.data : query.data)?.byUser ?? [];
  const options = people.map((p) => ({ value: String(p.user.id), label: p.user.fullName }));
  if (userId && !options.some((o) => o.value === userId)) {
    options.push({ value: userId, label: 'La persona elegida' });
  }

  return (
    <ReportLayout
      title='Ventas de "Varios"'
      intro={rangeText(from, to)}
      actions={
        <ExportButton
          path={exportPath('miscellaneous-sales', filterParams)}
          fallbackName={reportFileName('miscellaneous-sales', { from, to })}
          disabled={!ready}
        />
      }
    >
      <FilterBar summary={rangeText(from, to)}>
        <RangeFields filters={filters} cutoff={query.data?.meta.businessDayCutoff} />
        <div className="filters">
          <SelectField
            label="Vendedor"
            placeholder="Todos"
            value={userId}
            options={options}
            onChange={(e) => filters.setExtra({ userId: e.target.value })}
          />
        </div>
      </FilterBar>

      <QueryState query={query} enabled={ready}>
        {(data) => (
          <>
            <Totals
              label="Totales del rango"
              items={[
                {
                  label: 'Cobrado como Varios',
                  value: formatMoneyWithCents(data.totals.amount),
                  tone: 'main',
                  note: 'sin recargo',
                },
                { label: 'Cantidad', value: data.totals.lineCount },
              ]}
            />
            <AsideNote>
              Anuladas: {pluralize(data.voided.lineCount, 'venta', 'ventas')} por{' '}
              {formatMoney(data.voided.amount)} (no suman).
            </AsideNote>

            {data.totals.lineCount === 0 ? (
              <div className="empty">
                <p className="empty__title">No se vendió nada como Varios</p>
                <p>Probá con otras fechas o con otro vendedor.</p>
              </div>
            ) : (
              <>
                <section className="report__section" aria-labelledby="misc-by-user">
                  <h2 id="misc-by-user">Por vendedor</h2>
                  <p className="page__note">
                    De todo el rango, no solo de esta página. El que más importe tiene, primero.
                  </p>
                  <ReportTable
                    caption="Ventas de Varios por vendedor"
                    stack
                    rows={data.byUser}
                    rowKey={(r) => r.user.id}
                    columns={[
                      {
                        key: 'user',
                        header: 'Vendedor',
                        render: (r) => r.user.fullName,
                        footer: 'Total',
                      },
                      {
                        key: 'count',
                        header: 'Cantidad de Varios',
                        numeric: true,
                        render: (r) => r.lineCount,
                        footer: data.totals.lineCount,
                      },
                      {
                        key: 'amount',
                        header: 'Importe',
                        numeric: true,
                        render: (r) => formatMoneyWithCents(r.amount),
                        footer: formatMoneyWithCents(data.totals.amount),
                      },
                    ]}
                  />
                </section>

                <section className="report__section" aria-labelledby="misc-lines">
                  <h2 id="misc-lines">Detalle</h2>
                  <ReportTable
                    caption="Líneas de Varios"
                    rows={data.items}
                    rowKey={(r) => r.saleItemId}
                    columns={[
                      {
                        key: 'when',
                        header: 'Fecha y hora',
                        render: (r) => (
                          <>
                            {formatDateTime(r.createdAt)}
                            <span className="rtable__sub">{SHIFT_LABELS[r.cashSession.shift]}</span>
                          </>
                        ),
                      },
                      {
                        key: 'sale',
                        header: 'Venta',
                        render: (r) => <Link to={`/ventas/${r.saleId}`}>#{r.saleId}</Link>,
                      },
                      { key: 'user', header: 'Vendió', render: (r) => r.user.fullName },
                      {
                        key: 'description',
                        header: 'Descripción',
                        render: (r) =>
                          r.customDescription ?? (
                            <span className="text-muted">Sin descripción</span>
                          ),
                      },
                      {
                        key: 'quantity',
                        header: 'Cantidad',
                        numeric: true,
                        render: (r) => formatQuantity(r.quantity),
                      },
                      {
                        key: 'price',
                        header: 'Precio',
                        numeric: true,
                        render: (r) => formatMoneyWithCents(r.unitPrice),
                      },
                      {
                        key: 'amount',
                        header: 'Importe',
                        numeric: true,
                        render: (r) => formatMoneyWithCents(r.lineTotal),
                      },
                    ]}
                  />
                  <Pagination
                    page={data.page}
                    pageSize={data.pageSize}
                    total={data.total}
                    onPage={filters.setPage}
                  />
                </section>
              </>
            )}
          </>
        )}
      </QueryState>
    </ReportLayout>
  );
}
