// REP-04 (solo dueño): stock de hoy x costo neto actual. Los negativos van aparte y no restan.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { reportFileName } from '@kiosco/shared';
import { Badge } from '../components/Badge';
import { Notice } from '../components/Notice';
import { Pagination } from '../components/Pagination';
import { CategoryFilter } from '../components/reports/CategoryFilter';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable } from '../components/reports/ReportTable';
import { Totals } from '../components/reports/Totals';
import { TextField } from '../components/TextField';
import { calendarToday } from '../lib/reports/range';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import {
  formatDateTime,
  formatMoneyWithCents,
  formatQuantity,
  pluralize,
} from '../lib/reports/format';

export function StockValuationPage() {
  const [categoryId, setCategoryId] = useState('');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // La búsqueda espera un instante a que se termine de escribir.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(text.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  const filterParams = { categoryId: categoryId || undefined, search: search || undefined };
  const params = { ...filterParams, page };
  const query = useQuery({
    queryKey: reportKeys.report('stock-valuation', params),
    queryFn: ({ signal }) => reportsApi.stockValuation(params, signal),
    placeholderData: (previous) => previous,
  });

  return (
    <ReportLayout
      title="Stock valorizado"
      intro="Stock de hoy × costo neto actual (sin IVA). Es una foto de ahora: para guardarla, exportala a Excel."
      actions={
        <ExportButton
          path={exportPath('stock-valuation', filterParams)}
          fallbackName={reportFileName('stock-valuation', { asOf: calendarToday() })}
        />
      }
    >
      <FilterBar summary={search || categoryId ? 'Con filtros' : 'Todo el stock'}>
        <div className="filters">
          <CategoryFilter
            categoryId={categoryId}
            onChange={({ categoryId: id }) => {
              setCategoryId(id);
              setPage(1);
            }}
          />
          <TextField
            label="Buscar por nombre o código"
            type="search"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      </FilterBar>

      <QueryState query={query} loadingLabel="Calculando el stock…">
        {(data) => (
          <>
            <Totals
              label="Valor del stock"
              items={[
                {
                  label: 'Valor del stock',
                  value: formatMoneyWithCents(data.totals.value),
                  tone: 'main',
                  note: `de productos activos ${formatMoneyWithCents(data.totals.activeValue)} · desactivados ${formatMoneyWithCents(data.totals.inactiveValue)}`,
                },
                { label: 'Productos con stock', value: data.totals.productCount },
              ]}
            />
            <p className="page__note">Al {formatDateTime(data.meta.generatedAt)}.</p>
            {data.withoutCost.productCount > 0 && (
              <Notice variant="warning">
                {pluralize(data.withoutCost.productCount, 'producto', 'productos')} sin costo
                cargado (valen $ 0 acá): el total queda corto.
              </Notice>
            )}
            {data.negative.productCount > 0 && (
              <Notice variant="info">
                {pluralize(data.negative.productCount, 'producto', 'productos')} con stock negativo:
                no restan del total. <Link to="/reponer?list=negative">Ver stock negativo</Link>
              </Notice>
            )}

            {data.items.length === 0 ? (
              <div className="empty">
                <p className="empty__title">No hay productos con stock</p>
                <p>
                  {search || categoryId
                    ? 'Probá con otra búsqueda o categoría.'
                    : 'Cuando cargues stock, va a aparecer acá.'}
                </p>
              </div>
            ) : (
              <>
                <section className="report__section" aria-labelledby="stock-by-category">
                  <h2 id="stock-by-category">Por categoría</h2>
                  <ReportTable
                    caption="Valor del stock por categoría"
                    stack
                    rows={data.byCategory}
                    rowKey={(r) => r.category.id}
                    columns={[
                      { key: 'category', header: 'Categoría', render: (r) => r.category.name },
                      {
                        key: 'count',
                        header: 'Productos',
                        numeric: true,
                        render: (r) => r.productCount,
                      },
                      {
                        key: 'value',
                        header: 'Valor',
                        numeric: true,
                        render: (r) => formatMoneyWithCents(r.value),
                      },
                    ]}
                  />
                </section>
                <section className="report__section" aria-labelledby="stock-by-product">
                  <h2 id="stock-by-product">Por producto</h2>
                  <ReportTable
                    caption="Valor del stock por producto"
                    rows={data.items}
                    rowKey={(r) => r.product.id}
                    rowClassName={(r) => (r.product.isActive ? undefined : 'rtable__row--off')}
                    columns={[
                      {
                        key: 'product',
                        header: 'Producto',
                        render: (r) => (
                          <>
                            <Link to={`/productos/${r.product.id}`}>{r.product.name}</Link>
                            {!r.product.isActive && <Badge tone="off">Desactivado</Badge>}
                            {r.hasNoCost && <Badge tone="warn">Sin costo</Badge>}
                            <span className="rtable__sub">
                              {r.categoryName} · {r.subcategoryName}
                            </span>
                          </>
                        ),
                      },
                      {
                        key: 'stock',
                        header: 'Stock',
                        numeric: true,
                        render: (r) => formatQuantity(r.stockQuantity, r.product.saleUnit),
                      },
                      {
                        key: 'cost',
                        header: 'Costo neto',
                        numeric: true,
                        render: (r) => formatMoneyWithCents(r.netCostPrice),
                      },
                      {
                        key: 'value',
                        header: 'Valor',
                        numeric: true,
                        render: (r) => formatMoneyWithCents(r.value),
                      },
                    ]}
                  />
                  <Pagination
                    page={data.page}
                    pageSize={data.pageSize}
                    total={data.total}
                    onPage={setPage}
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
