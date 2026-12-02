// REP-02: más vendidos, por importe o por cantidad (H-79 c). "Varios" va aparte.
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { TOP_PRODUCTS_SORT_BY, reportFileName, type TopProductsSortBy } from '@kiosco/shared';
import { Pagination } from '../components/Pagination';
import { CategoryFilter } from '../components/reports/CategoryFilter';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar, RangeFields } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable } from '../components/reports/ReportTable';
import { AsideNote, Totals } from '../components/reports/Totals';
import { SelectField } from '../components/SelectField';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import { formatMoney, formatQuantity, pluralize, rangeText } from '../lib/reports/format';
import { useReportFilters } from '../lib/reports/useReportFilters';

const SORT_LABELS: Record<TopProductsSortBy, string> = { amount: 'Importe', quantity: 'Cantidad' };

export function TopProductsPage() {
  const filters = useReportFilters({
    categoryId: '',
    subcategoryId: '',
    sortBy: 'amount' as TopProductsSortBy,
  });
  const { from, to, ready, page } = filters;
  const { categoryId, subcategoryId, sortBy } = filters.extra;
  const filterParams = {
    from,
    to,
    categoryId: categoryId || undefined,
    subcategoryId: subcategoryId || undefined,
    sortBy,
  };
  const params = { ...filterParams, page };
  const query = useQuery({
    queryKey: reportKeys.report('top-products', params),
    queryFn: ({ signal }) => reportsApi.topProducts(params, signal),
    enabled: ready,
    placeholderData: (previous) => previous,
  });

  return (
    <ReportLayout
      title="Más vendidos"
      intro={`${rangeText(from, to)} · Ordenado por ${SORT_LABELS[sortBy].toLowerCase()}`}
      actions={
        <ExportButton
          // El orden elegido también va al Excel (H-79 c).
          path={exportPath('top-products', filterParams)}
          fallbackName={reportFileName('top-products', { from, to })}
          disabled={!ready}
        />
      }
    >
      <FilterBar summary={`${rangeText(from, to)} · ${SORT_LABELS[sortBy]}`}>
        <RangeFields filters={filters} cutoff={query.data?.meta.businessDayCutoff} />
        <div className="filters">
          <SelectField
            label="Ordenar por"
            value={sortBy}
            options={TOP_PRODUCTS_SORT_BY.map((s) => ({ value: s, label: SORT_LABELS[s] }))}
            onChange={(e) => filters.setExtra({ sortBy: e.target.value as TopProductsSortBy })}
          />
          <CategoryFilter
            withSubcategory
            categoryId={categoryId}
            subcategoryId={subcategoryId}
            onChange={filters.setExtra}
          />
        </div>
      </FilterBar>

      <QueryState query={query} enabled={ready}>
        {(data) => (
          <>
            <Totals
              label="Totales del rango"
              items={[
                { label: 'Importe vendido', value: formatMoney(data.totals.amount), tone: 'main' },
                { label: 'Productos distintos', value: data.totals.productCount },
              ]}
            />
            <AsideNote>
              Varios (aparte): {pluralize(data.miscellaneous.lineCount, 'venta', 'ventas')} por{' '}
              {formatMoney(data.miscellaneous.amount)}. No entra en el ranking.
            </AsideNote>
            {data.items.length === 0 ? (
              <div className="empty">
                <p className="empty__title">No se vendió nada con estos filtros</p>
                <p>Probá con otras fechas o sacá la categoría.</p>
              </div>
            ) : (
              <>
                <ReportTable
                  caption="Productos más vendidos"
                  rows={data.items}
                  rowKey={(r) => r.product.id}
                  columns={[
                    {
                      key: 'product',
                      header: 'Producto',
                      render: (r) => (
                        <>
                          <span className="rtable__rank">{r.rank}.</span>{' '}
                          <Link to={`/productos/${r.product.id}`}>{r.product.name}</Link>
                        </>
                      ),
                    },
                    {
                      key: 'category',
                      header: 'Categoría',
                      render: (r) => `${r.categoryName} · ${r.subcategoryName}`,
                    },
                    {
                      key: 'quantity',
                      header: 'Cantidad',
                      numeric: true,
                      render: (r) => formatQuantity(r.quantity, r.product.saleUnit),
                    },
                    {
                      key: 'amount',
                      header: 'Importe',
                      numeric: true,
                      render: (r) => formatMoney(r.amount),
                    },
                    {
                      key: 'sales',
                      header: 'Ventas',
                      numeric: true,
                      render: (r) => r.salesCount,
                    },
                  ]}
                />
                <Pagination
                  page={data.page}
                  pageSize={data.pageSize}
                  total={data.total}
                  onPage={filters.setPage}
                />
              </>
            )}
          </>
        )}
      </QueryState>
    </ReportLayout>
  );
}
