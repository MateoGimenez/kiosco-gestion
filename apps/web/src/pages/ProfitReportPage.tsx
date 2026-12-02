// REP-03 (solo dueño): ganancia sobre el neto, con el costo del momento de la venta (D5).
// El recargo y "Varios" van aparte y no suman; un aviso marca las líneas sin costo cargado.
import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  PROFIT_GROUP_BY,
  reportFileName,
  type ProfitAmounts,
  type ProfitGroupBy,
  type ProfitReportResponse,
} from '@kiosco/shared';
import { Notice } from '../components/Notice';
import { CategoryFilter } from '../components/reports/CategoryFilter';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar, RangeFields } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable } from '../components/reports/ReportTable';
import { AsideNote, Totals } from '../components/reports/Totals';
import { SelectField } from '../components/SelectField';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import {
  formatDateOnly,
  formatMoney,
  formatMoneyWithCents,
  formatPercent,
  isNegative,
  pluralize,
  rangeText,
} from '../lib/reports/format';
import { useReportFilters } from '../lib/reports/useReportFilters';

const GROUP_LABELS: Record<ProfitGroupBy, string> = { day: 'Por día', month: 'Por mes' };

/** Ganancia con signo y en rojo si es negativa (el signo acompaña al color). */
function Profit({ value }: { value: string }) {
  return (
    <span className={isNegative(value) ? 'text-bad' : undefined}>
      {formatMoneyWithCents(value)}
    </span>
  );
}

const markup = (a: ProfitAmounts) =>
  a.markupPercent === null ? '—' : formatPercent(a.markupPercent);

/** "2026-11" -> "Noviembre 2026"; "2026-11-02" -> "02/11/2026". */
function periodLabel(period: string): string {
  if (period.length > 7) return formatDateOnly(period);
  const [year, month] = period.split('-');
  const names = [
    'Enero',
    'Febrero',
    'Marzo',
    'Abril',
    'Mayo',
    'Junio',
    'Julio',
    'Agosto',
    'Septiembre',
    'Octubre',
    'Noviembre',
    'Diciembre',
  ];
  return `${names[Number(month) - 1] ?? month} ${year}`;
}

export function ProfitReportPage() {
  const filters = useReportFilters({ groupBy: 'day' as ProfitGroupBy, categoryId: '' });
  const { from, to, ready } = filters;
  const { groupBy, categoryId } = filters.extra;
  const params = { from, to, groupBy, categoryId: categoryId || undefined };
  const query = useQuery({
    queryKey: reportKeys.report('profit', params),
    queryFn: ({ signal }) => reportsApi.profit(params, signal),
    enabled: ready,
    placeholderData: (previous) => previous,
  });

  return (
    <ReportLayout
      title="Ganancia"
      intro={`${rangeText(from, to)} · Sobre el costo sin IVA del momento de cada venta.`}
      actions={
        <ExportButton
          path={exportPath('profit', params)}
          fallbackName={reportFileName('profit', { from, to })}
          disabled={!ready}
        />
      }
    >
      <FilterBar summary={rangeText(from, to)}>
        <RangeFields filters={filters} cutoff={query.data?.meta.businessDayCutoff} />
        <div className="filters">
          <CategoryFilter
            categoryId={categoryId}
            onChange={({ categoryId: id }) => filters.setExtra({ categoryId: id })}
          />
          <SelectField
            label="Agrupar por"
            value={groupBy}
            options={PROFIT_GROUP_BY.map((g) => ({ value: g, label: GROUP_LABELS[g] }))}
            onChange={(e) => filters.setExtra({ groupBy: e.target.value as ProfitGroupBy })}
          />
        </div>
      </FilterBar>

      <QueryState query={query} enabled={ready}>
        {(data) => <ProfitBody data={data} groupBy={groupBy} />}
      </QueryState>
    </ReportLayout>
  );
}

function ProfitBody({ data, groupBy }: { data: ProfitReportResponse; groupBy: ProfitGroupBy }) {
  const { totals, withoutCost } = data;
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  if (totals.lineCount === 0 && data.miscellaneous.lineCount === 0) {
    return (
      <div className="empty">
        <p className="empty__title">No hubo ventas en estas fechas</p>
        <p>Probá con otro rango de días o sacá la categoría.</p>
      </div>
    );
  }
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <>
      <Totals
        label="Totales del rango"
        items={[
          { label: 'Venta neta', value: formatMoneyWithCents(totals.netSales), note: 'sin IVA' },
          { label: 'Costo', value: formatMoneyWithCents(totals.netCost) },
          {
            label: 'Ganancia',
            value: formatMoneyWithCents(totals.profit),
            tone: isNegative(totals.profit) ? 'bad' : 'main',
          },
          { label: 'Margen sobre el costo', value: markup(totals) },
        ]}
      />
      {withoutCost.lineCount > 0 && (
        <Notice variant="warning">
          {pluralize(withoutCost.lineCount, 'línea de producto', 'líneas de productos')} sin costo
          cargado: la ganancia está inflada en {formatMoneyWithCents(withoutCost.netSales)}.
        </Notice>
      )}
      <AsideNote>
        Recargo de crédito {formatMoney(data.surchargeAmount)} (no suma a la ganancia).
      </AsideNote>
      <AsideNote>
        Varios: {pluralize(data.miscellaneous.lineCount, 'venta', 'ventas')} por{' '}
        {formatMoney(data.miscellaneous.amount)} (no entran en la ganancia).
      </AsideNote>

      <section className="report__section" aria-labelledby="profit-by-category">
        <h2 id="profit-by-category">Por categoría</h2>
        <div
          className="rtable__wrap"
          role="region"
          aria-label="Ganancia por categoría"
          tabIndex={0}
        >
          <table className="rtable">
            <caption className="sr-only">Ganancia por categoría y subcategoría</caption>
            <thead>
              <tr>
                <th scope="col">Categoría</th>
                <th scope="col" className="rtable__num">
                  Venta neta
                </th>
                <th scope="col" className="rtable__num">
                  Costo
                </th>
                <th scope="col" className="rtable__num">
                  Ganancia
                </th>
                <th scope="col" className="rtable__num">
                  Margen
                </th>
              </tr>
            </thead>
            <tbody>
              {data.byCategory.map((c) => {
                const expanded = open.has(c.category.id);
                return (
                  <Fragment key={c.category.id}>
                    <tr>
                      <th scope="row" data-label="Categoría">
                        <button
                          type="button"
                          className="rtable__toggle"
                          aria-expanded={expanded}
                          onClick={() => toggle(c.category.id)}
                        >
                          <span aria-hidden="true" className="rtable__chevron" />
                          {c.category.name}
                          <span className="sr-only">
                            {expanded ? ', ocultar subcategorías' : ', ver subcategorías'}
                          </span>
                        </button>
                      </th>
                      <td className="rtable__num" data-label="Venta neta">
                        {formatMoneyWithCents(c.netSales)}
                      </td>
                      <td className="rtable__num" data-label="Costo">
                        {formatMoneyWithCents(c.netCost)}
                      </td>
                      <td className="rtable__num" data-label="Ganancia">
                        <Profit value={c.profit} />
                      </td>
                      <td className="rtable__num" data-label="Margen">
                        {markup(c)}
                      </td>
                    </tr>
                    {expanded &&
                      c.subcategories.map((s) => (
                        <tr key={s.subcategory.id} className="rtable__row--sub">
                          <th scope="row">{s.subcategory.name}</th>
                          <td className="rtable__num" data-label="Venta neta">
                            {formatMoneyWithCents(s.netSales)}
                          </td>
                          <td className="rtable__num" data-label="Costo">
                            {formatMoneyWithCents(s.netCost)}
                          </td>
                          <td className="rtable__num" data-label="Ganancia">
                            <Profit value={s.profit} />
                          </td>
                          <td className="rtable__num" data-label="Margen">
                            {markup(s)}
                          </td>
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="report__section" aria-labelledby="profit-by-period">
        <h2 id="profit-by-period">{GROUP_LABELS[groupBy]}</h2>
        <ReportTable
          caption={`Ganancia ${GROUP_LABELS[groupBy].toLowerCase()}`}
          stack
          rows={data.byPeriod}
          rowKey={(r) => r.period}
          columns={[
            {
              key: 'period',
              header: groupBy === 'day' ? 'Día de trabajo' : 'Mes',
              render: (r) => periodLabel(r.period),
              footer: 'Total',
            },
            {
              key: 'net',
              header: 'Venta neta',
              numeric: true,
              render: (r) => formatMoneyWithCents(r.netSales),
              footer: formatMoneyWithCents(totals.netSales),
            },
            {
              key: 'cost',
              header: 'Costo',
              numeric: true,
              render: (r) => formatMoneyWithCents(r.netCost),
              footer: formatMoneyWithCents(totals.netCost),
            },
            {
              key: 'profit',
              header: 'Ganancia',
              numeric: true,
              render: (r) => <Profit value={r.profit} />,
              footer: <Profit value={totals.profit} />,
            },
            {
              key: 'markup',
              header: 'Margen',
              numeric: true,
              render: markup,
              footer: markup(totals),
            },
          ]}
        />
      </section>
    </>
  );
}
