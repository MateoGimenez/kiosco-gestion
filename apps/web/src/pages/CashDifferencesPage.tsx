// REP-05: diferencias de caja por turno y por empleado. La diferencia se le cuenta a quien ABRIÓ la
// caja (H-80 a); en el detalle de cada caja se ven los dos nombres, quien abrió y quien cerró.
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { reportFileName } from '@kiosco/shared';
import { DifferenceValue } from '../components/cash/DifferenceValue';
import { Pagination } from '../components/Pagination';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar, RangeFields } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable } from '../components/reports/ReportTable';
import { Totals } from '../components/reports/Totals';
import { SelectField } from '../components/SelectField';
import { formatCash } from '../lib/cash/labels';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import { formatDateOnly, isNegative, rangeText } from '../lib/reports/format';
import { useReportFilters } from '../lib/reports/useReportFilters';
import { SHIFTS, SHIFT_LABELS } from '../lib/sales/labels';
import type { Shift } from '../lib/sales/types';

export function CashDifferencesPage() {
  const filters = useReportFilters({
    shift: '' as '' | Shift,
    userId: '',
    onlyWithDifference: false,
  });
  const { from, to, ready, page } = filters;
  const { shift, userId, onlyWithDifference } = filters.extra;
  const filterParams = {
    from,
    to,
    shift: shift || undefined,
    userId: userId || undefined,
    onlyWithDifference: onlyWithDifference ? 'true' : undefined,
  };
  const params = { ...filterParams, page };
  const query = useQuery({
    queryKey: reportKeys.report('cash-differences', params),
    queryFn: ({ signal }) => reportsApi.cashDifferences(params, signal),
    enabled: ready,
    placeholderData: (previous) => previous,
  });

  // Con una persona elegida, el resumen "por empleado" trae solo a esa: para seguir ofreciendo a
  // todos en la lista se pide el mismo rango sin ese filtro.
  const peopleParams = { from, to, shift: shift || undefined, pageSize: 1 };
  const everyone = useQuery({
    queryKey: reportKeys.report('cash-differences', peopleParams),
    queryFn: ({ signal }) => reportsApi.cashDifferences(peopleParams, signal),
    enabled: ready && userId !== '',
  });
  const people = (userId ? everyone.data : query.data)?.byUser ?? [];
  const peopleOptions = people.map((p) => ({ value: String(p.user.id), label: p.user.fullName }));
  const chosenName = peopleOptions.find((o) => o.value === userId)?.label;

  return (
    <ReportLayout
      title="Diferencias de caja"
      intro={`${rangeText(from, to)} · Solo cajas cerradas.`}
      actions={
        <ExportButton
          path={exportPath('cash-differences', filterParams)}
          fallbackName={reportFileName('cash-differences', { from, to })}
          disabled={!ready}
        />
      }
    >
      <FilterBar summary={rangeText(from, to)}>
        <RangeFields filters={filters} cutoff={query.data?.meta.businessDayCutoff} />
        <div className="filters">
          <SelectField
            label="Turno"
            placeholder="Todos los turnos"
            value={shift}
            options={SHIFTS.map((s) => ({ value: s, label: SHIFT_LABELS[s] }))}
            onChange={(e) => filters.setExtra({ shift: e.target.value as '' | Shift })}
          />
          <SelectField
            label="Abrió"
            placeholder="Todos"
            value={userId}
            options={
              userId && !chosenName
                ? [...peopleOptions, { value: userId, label: 'La persona elegida' }]
                : peopleOptions
            }
            onChange={(e) => filters.setExtra({ userId: e.target.value })}
          />
          <label className="check-field">
            <input
              type="checkbox"
              checked={onlyWithDifference}
              onChange={(e) => filters.setExtra({ onlyWithDifference: e.target.checked })}
            />
            Solo con diferencia
          </label>
        </div>
      </FilterBar>

      <QueryState query={query} enabled={ready}>
        {(data) => {
          const { totals } = data;
          return (
            <>
              <Totals
                label="Totales del rango"
                items={[
                  {
                    label: 'Faltantes',
                    value: formatCash(totals.shortage),
                    tone: isNegative(totals.shortage) ? 'bad' : undefined,
                  },
                  { label: 'Sobrantes', value: formatCash(totals.surplus) },
                  {
                    label: 'Neto',
                    value: formatCash(totals.net),
                    tone: isNegative(totals.net) ? 'bad' : 'main',
                    note: 'faltantes + sobrantes',
                  },
                  {
                    label: 'Cajas con diferencia',
                    value: `${totals.withDifferenceCount} de ${totals.sessionCount}`,
                  },
                ]}
              />

              {totals.sessionCount === 0 ? (
                <div className="empty">
                  <p className="empty__title">No hay cajas cerradas con estos filtros</p>
                  <p>Las cajas abiertas todavía no tienen diferencia. Probá con otras fechas.</p>
                </div>
              ) : (
                <>
                  <div className="report__pair">
                    <section className="report__section" aria-labelledby="diff-by-shift">
                      <h2 id="diff-by-shift">Por turno</h2>
                      <ReportTable
                        caption="Diferencias por turno"
                        stack
                        rows={data.byShift}
                        rowKey={(r) => r.shift}
                        columns={[
                          { key: 'shift', header: 'Turno', render: (r) => SHIFT_LABELS[r.shift] },
                          {
                            key: 'count',
                            header: 'Cajas',
                            numeric: true,
                            render: (r) => `${r.withDifferenceCount} de ${r.sessionCount}`,
                          },
                          {
                            key: 'short',
                            header: 'Faltantes',
                            numeric: true,
                            render: (r) => formatCash(r.shortage),
                          },
                          {
                            key: 'surplus',
                            header: 'Sobrantes',
                            numeric: true,
                            render: (r) => formatCash(r.surplus),
                          },
                          {
                            key: 'net',
                            header: 'Neto',
                            numeric: true,
                            render: (r) => formatCash(r.net),
                          },
                        ]}
                      />
                    </section>
                    <section className="report__section" aria-labelledby="diff-by-user">
                      <h2 id="diff-by-user">Por empleado</h2>
                      <p className="page__note">Según quién abrió la caja.</p>
                      <ReportTable
                        caption="Diferencias por empleado, según quién abrió la caja"
                        stack
                        rows={data.byUser}
                        rowKey={(r) => r.user.id}
                        columns={[
                          { key: 'user', header: 'Empleado', render: (r) => r.user.fullName },
                          {
                            key: 'count',
                            header: 'Cajas',
                            numeric: true,
                            render: (r) => `${r.withDifferenceCount} de ${r.sessionCount}`,
                          },
                          {
                            key: 'short',
                            header: 'Faltantes',
                            numeric: true,
                            render: (r) => formatCash(r.shortage),
                          },
                          {
                            key: 'surplus',
                            header: 'Sobrantes',
                            numeric: true,
                            render: (r) => formatCash(r.surplus),
                          },
                          {
                            key: 'net',
                            header: 'Neto',
                            numeric: true,
                            render: (r) => formatCash(r.net),
                          },
                        ]}
                      />
                    </section>
                  </div>

                  <section className="report__section" aria-labelledby="diff-sessions">
                    <h2 id="diff-sessions">Cajas</h2>
                    <ReportTable
                      caption="Cajas cerradas con su diferencia"
                      rows={data.items}
                      rowKey={(r) => r.cashSession.id}
                      columns={[
                        {
                          key: 'cash',
                          header: 'Caja',
                          render: (r) => (
                            <Link to={`/caja/${r.cashSession.id}`}>
                              {formatDateOnly(r.cashSession.businessDate)} ·{' '}
                              {SHIFT_LABELS[r.cashSession.shift]}
                              <span className="rtable__sub">Caja #{r.cashSession.id}</span>
                            </Link>
                          ),
                        },
                        {
                          key: 'who',
                          header: 'Abrió y cerró',
                          render: (r) => (
                            <>
                              Abrió {r.cashSession.openedBy.fullName}
                              <span className="rtable__sub">
                                Cerró {r.cashSession.closedBy?.fullName ?? '—'}
                              </span>
                            </>
                          ),
                        },
                        {
                          key: 'expected',
                          header: 'Esperado',
                          numeric: true,
                          render: (r) => formatCash(r.expectedCash),
                        },
                        {
                          key: 'counted',
                          header: 'Contado',
                          numeric: true,
                          render: (r) => formatCash(r.countedCash),
                        },
                        {
                          key: 'diff',
                          header: 'Diferencia',
                          render: (r) => <DifferenceValue value={r.difference} compact />,
                        },
                        {
                          key: 'opening',
                          header: 'Dif. de apertura',
                          numeric: true,
                          render: (r) =>
                            r.openingDifference === null ? '—' : formatCash(r.openingDifference),
                        },
                        {
                          key: 'notes',
                          header: 'Notas',
                          numeric: true,
                          render: (r) => r.noteCount,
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
          );
        }}
      </QueryState>
    </ReportLayout>
  );
}
