// REP-01: ventas por día de trabajo, turno, caja y medio de pago, con el recargo aparte (PA-31).
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { reportFileName, type SalesAmounts, type SalesReportResponse } from '@kiosco/shared';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar, RangeFields } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable, type ReportColumn } from '../components/reports/ReportTable';
import { AsideNote, Totals } from '../components/reports/Totals';
import { SelectField } from '../components/SelectField';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import {
  formatDateOnly,
  formatMoney,
  formatDateTime,
  pluralize,
  rangeText,
} from '../lib/reports/format';
import { useReportFilters } from '../lib/reports/useReportFilters';
import { SHIFTS, SHIFT_LABELS } from '../lib/sales/labels';
import type { Shift } from '../lib/sales/types';

type Section = 'day' | 'shift' | 'cash' | 'method';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'day', label: 'Por día' },
  { id: 'shift', label: 'Por turno' },
  { id: 'cash', label: 'Por caja' },
  { id: 'method', label: 'Por medio de pago' },
];

/** Columnas de importes que comparten las tres tablas "por…": vendido sin recargo, recargo y cobrado. */
function amountColumns<T extends SalesAmounts>(totals: SalesAmounts): ReportColumn<T>[] {
  return [
    {
      key: 'count',
      header: 'Ventas',
      numeric: true,
      render: (r) => r.salesCount,
      footer: totals.salesCount,
    },
    {
      key: 'due',
      header: 'Vendido',
      numeric: true,
      render: (r) => formatMoney(r.amountDue),
      footer: formatMoney(totals.amountDue),
    },
    {
      key: 'surcharge',
      header: 'Recargo de crédito',
      numeric: true,
      render: (r) => formatMoney(r.surchargeAmount),
      footer: formatMoney(totals.surchargeAmount),
    },
    {
      key: 'total',
      header: 'Cobrado',
      numeric: true,
      render: (r) => formatMoney(r.total),
      footer: formatMoney(totals.total),
    },
  ];
}

export function SalesReportPage() {
  const filters = useReportFilters({ shift: '' as '' | Shift });
  const [section, setSection] = useState<Section>('day');
  const { from, to, ready } = filters;
  const { shift } = filters.extra;
  const params = { from, to, shift: shift || undefined };
  const query = useQuery({
    queryKey: reportKeys.report('sales', params),
    queryFn: ({ signal }) => reportsApi.sales(params, signal),
    enabled: ready,
    placeholderData: (previous) => previous,
  });
  const cutoff = query.data?.meta.businessDayCutoff;

  return (
    <ReportLayout
      title="Ventas"
      intro={`${rangeText(from, to)}${shift ? ` · Turno ${SHIFT_LABELS[shift].toLowerCase()}` : ''}`}
      actions={
        <ExportButton
          path={exportPath('sales', params)}
          fallbackName={reportFileName('sales', { from, to })}
          disabled={!ready}
        />
      }
    >
      <FilterBar summary={rangeText(from, to)}>
        <RangeFields filters={filters} cutoff={cutoff} />
        <div className="filters">
          <SelectField
            label="Turno"
            placeholder="Todos los turnos"
            value={shift}
            options={SHIFTS.map((s) => ({ value: s, label: SHIFT_LABELS[s] }))}
            onChange={(e) => filters.setExtra({ shift: e.target.value as '' | Shift })}
          />
        </div>
      </FilterBar>

      {filters.currentQuery.isPending && <p className="page__note">Buscando el día de hoy…</p>}
      <QueryState query={query} enabled={ready}>
        {(data) => <SalesBody data={data} section={section} onSection={setSection} />}
      </QueryState>
    </ReportLayout>
  );
}

function SalesBody({
  data,
  section,
  onSection,
}: {
  data: SalesReportResponse;
  section: Section;
  onSection: (s: Section) => void;
}) {
  const { totals, voided } = data;
  const empty = totals.salesCount === 0;
  return (
    <>
      <Totals
        label="Totales del rango"
        items={[
          {
            label: 'Vendido',
            value: formatMoney(totals.amountDue),
            tone: 'main',
            note: 'sin recargo',
          },
          {
            label: 'Recargo de crédito',
            value: formatMoney(totals.surchargeAmount),
            note: 'aparte',
          },
          { label: 'Cobrado', value: formatMoney(totals.total), note: 'vendido + recargo' },
          { label: 'Ventas', value: totals.salesCount },
          { label: 'Descuentos', value: formatMoney(totals.discountAmount) },
        ]}
      />
      <AsideNote>
        Anuladas: {pluralize(voided.salesCount, 'venta', 'ventas')} por {formatMoney(voided.total)}{' '}
        (no suman).
      </AsideNote>

      {empty ? (
        <div className="empty">
          <p className="empty__title">No hubo ventas en estas fechas</p>
          <p>Probá con otro rango de días o sacá el filtro de turno.</p>
        </div>
      ) : (
        <>
          <div className="tabs" role="group" aria-label="Cómo ver las ventas">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                className="tabs__tab"
                aria-pressed={section === s.id}
                onClick={() => onSection(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
          {section === 'day' && (
            <ReportTable
              caption="Ventas por día de trabajo"
              stack
              rows={data.byDay}
              rowKey={(r) => r.businessDate}
              columns={[
                {
                  key: 'day',
                  header: 'Día de trabajo',
                  render: (r) => formatDateOnly(r.businessDate),
                  footer: 'Total',
                },
                ...amountColumns(totals),
              ]}
            />
          )}
          {section === 'shift' && (
            <ReportTable
              caption="Ventas por turno"
              stack
              rows={data.byShift}
              rowKey={(r) => r.shift}
              columns={[
                {
                  key: 'shift',
                  header: 'Turno',
                  render: (r) => SHIFT_LABELS[r.shift],
                  footer: 'Total',
                },
                ...amountColumns(totals),
              ]}
            />
          )}
          {section === 'cash' && (
            <ReportTable
              caption="Ventas por caja"
              rows={data.byCashSession}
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
                  footer: 'Total',
                },
                {
                  key: 'who',
                  header: 'Abrió / cerró',
                  render: (r) => (
                    <>
                      {r.cashSession.openedBy.fullName}
                      <span className="rtable__sub">
                        {r.cashSession.closedBy
                          ? `Cerró ${r.cashSession.closedBy.fullName}`
                          : `Abierta desde ${formatDateTime(r.cashSession.openedAt)}`}
                      </span>
                    </>
                  ),
                },
                ...amountColumns(totals),
              ]}
            />
          )}
          {section === 'method' && (
            <ReportTable
              caption="Ventas por medio de pago"
              stack
              rows={data.byPaymentMethod}
              rowKey={(r) => r.paymentMethod.id}
              columns={[
                {
                  key: 'method',
                  header: 'Medio de pago',
                  render: (r) => r.paymentMethod.name,
                  footer: 'Total',
                },
                {
                  key: 'count',
                  header: 'Pagos',
                  numeric: true,
                  render: (r) => r.paymentCount,
                  footer: data.byPaymentMethod.reduce((n, r) => n + r.paymentCount, 0),
                },
                {
                  key: 'amount',
                  header: 'Sin recargo',
                  numeric: true,
                  render: (r) => formatMoney(r.amount),
                  footer: formatMoney(totals.amountDue),
                },
                {
                  key: 'surcharge',
                  header: 'Recargo',
                  numeric: true,
                  render: (r) => formatMoney(r.surchargeAmount),
                  footer: formatMoney(totals.surchargeAmount),
                },
                {
                  key: 'charged',
                  header: 'Cobrado',
                  numeric: true,
                  render: (r) => formatMoney(r.chargedAmount),
                  footer: formatMoney(totals.total),
                },
              ]}
            />
          )}
        </>
      )}
    </>
  );
}
