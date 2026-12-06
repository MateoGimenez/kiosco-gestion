// REP-02 / PA-34: productos sin movimiento, o sea, sin ventas en el rango elegido.
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { reportFileName } from '@kiosco/shared';
import { Badge } from '../components/Badge';
import { Pagination } from '../components/Pagination';
import { CategoryFilter } from '../components/reports/CategoryFilter';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar, RangeFields } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable } from '../components/reports/ReportTable';
import { SelectField } from '../components/SelectField';
import { Totals } from '../components/reports/Totals';
import { supplierKeys, suppliersApi } from '../lib/purchases/api';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import {
  formatDateOnly,
  formatInstantDate,
  formatQuantity,
  pluralize,
} from '../lib/reports/format';
import { useReportFilters } from '../lib/reports/useReportFilters';

export function IdleProductsPage() {
  const filters = useReportFilters({
    categoryId: '',
    subcategoryId: '',
    supplierId: '',
    includeInactive: false,
  });
  const { from, to, ready, page } = filters;
  const { categoryId, subcategoryId, supplierId, includeInactive } = filters.extra;
  const filterParams = {
    from,
    to,
    categoryId: categoryId || undefined,
    subcategoryId: subcategoryId || undefined,
    supplierId: supplierId || undefined,
    includeInactive: includeInactive ? 'true' : undefined,
  };
  const params = { ...filterParams, page };
  const query = useQuery({
    queryKey: reportKeys.report('idle-products', params),
    queryFn: ({ signal }) => reportsApi.idleProducts(params, signal),
    enabled: ready,
    placeholderData: (previous) => previous,
  });
  const suppliers = useQuery({
    queryKey: supplierKeys.options,
    queryFn: ({ signal }) => suppliersApi.list({ isActive: 'true', pageSize: 200 }, signal),
  });

  return (
    <ReportLayout
      title="Sin movimiento"
      intro={`Productos que no se vendieron entre el ${formatDateOnly(from)} y el ${formatDateOnly(to)}.`}
      actions={
        <ExportButton
          path={exportPath('idle-products', filterParams)}
          fallbackName={reportFileName('idle-products', { from, to })}
          disabled={!ready}
        />
      }
    >
      <FilterBar summary={`${formatDateOnly(from)} a ${formatDateOnly(to)}`}>
        <RangeFields filters={filters} cutoff={query.data?.meta.businessDayCutoff} />
        <div className="filters">
          <CategoryFilter
            withSubcategory
            categoryId={categoryId}
            subcategoryId={subcategoryId}
            onChange={filters.setExtra}
          />
          <SelectField
            label="Proveedor"
            placeholder="Todos los proveedores"
            value={supplierId}
            options={(suppliers.data?.items ?? []).map((s) => ({
              value: String(s.id),
              label: s.name,
            }))}
            onChange={(e) => filters.setExtra({ supplierId: e.target.value })}
          />
          <label className="check-field">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => filters.setExtra({ includeInactive: e.target.checked })}
            />
            Incluir desactivados
          </label>
        </div>
      </FilterBar>

      <QueryState query={query} enabled={ready}>
        {(data) =>
          data.items.length === 0 ? (
            <div className="empty">
              <p className="empty__title">Todos los productos se vendieron en estas fechas</p>
              <p>Probá con un rango más largo para ver cuáles quedaron sin salir.</p>
            </div>
          ) : (
            <>
              <Totals
                label="Total"
                items={[
                  {
                    label: 'Sin movimiento',
                    value: pluralize(data.total, 'producto', 'productos'),
                    tone: 'main',
                  },
                ]}
              />
              <ReportTable
                caption="Productos sin movimiento"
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
                      </>
                    ),
                  },
                  {
                    key: 'category',
                    header: 'Categoría',
                    render: (r) => `${r.categoryName} · ${r.subcategoryName}`,
                  },
                  {
                    key: 'supplier',
                    header: 'Proveedor',
                    render: (r) => r.defaultSupplier?.name ?? 'Sin proveedor habitual',
                  },
                  {
                    key: 'stock',
                    header: 'Stock',
                    numeric: true,
                    render: (r) => formatQuantity(r.stockQuantity, r.product.saleUnit),
                  },
                  {
                    key: 'last',
                    header: 'Última venta',
                    render: (r) => (r.lastSoldDate ? formatDateOnly(r.lastSoldDate) : 'Nunca'),
                  },
                  {
                    key: 'created',
                    header: 'Alta',
                    render: (r) => formatInstantDate(r.createdAt),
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
          )
        }
      </QueryState>
    </ReportLayout>
  );
}
