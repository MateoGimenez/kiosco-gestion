// REP-06: deuda con proveedores, hoy o a una fecha pasada ("Saldos al", H-78 b).
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Decimal, reportFileName } from '@kiosco/shared';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ExportButton } from '../components/reports/ExportButton';
import { FilterBar } from '../components/reports/FilterBar';
import { QueryState } from '../components/reports/QueryState';
import { ReportLayout } from '../components/reports/ReportLayout';
import { ReportTable } from '../components/reports/ReportTable';
import { Totals } from '../components/reports/Totals';
import { TextField } from '../components/TextField';
import { exportPath, reportKeys, reportsApi } from '../lib/reports/api';
import { formatDateOnly, formatMoneyWithCents, isNegative, pluralize } from '../lib/reports/format';
import { calendarToday } from '../lib/reports/range';

const FUTURE_DATE_MESSAGE =
  'Elegí un día de hoy o anterior: no hay saldos de días que no llegaron.';

export function SupplierDebtPage() {
  const today = calendarToday();
  // Vacío = hoy. Una fecha igual a hoy se pide como "hoy" (sin `asOf`).
  const [asOfInput, setAsOfInput] = useState('');
  const [includeZero, setIncludeZero] = useState(false);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const isFuture = asOfInput !== '' && asOfInput > today;
  const asOf = asOfInput !== '' && asOfInput < today ? asOfInput : undefined;
  const params = {
    asOf,
    includeZero: includeZero ? 'true' : undefined,
    search: search || undefined,
  };
  const query = useQuery({
    queryKey: reportKeys.report('supplier-debt', params),
    queryFn: ({ signal }) => reportsApi.supplierDebt(params, signal),
    enabled: !isFuture,
    placeholderData: (previous) => previous,
  });

  const title = asOf ? `Deuda con proveedores al ${formatDateOnly(asOf)}` : 'Deuda con proveedores';

  return (
    <ReportLayout
      title={title}
      intro={
        asOf
          ? 'Movimientos con fecha hasta ese día, incluido.'
          : 'Lo que se debe hoy a cada proveedor, con todo lo cargado hasta ahora.'
      }
      actions={
        <ExportButton
          // El Excel sale a la fecha elegida.
          path={exportPath('supplier-debt', params)}
          fallbackName={reportFileName('supplier-debt', { asOf: asOf ?? today })}
          disabled={isFuture}
        />
      }
    >
      <FilterBar summary={asOf ? `Saldos al ${formatDateOnly(asOf)}` : 'Saldos de hoy'}>
        <div className="filters filters--debt">
          <TextField
            label="Saldos al"
            type="date"
            max={today}
            value={asOfInput}
            onChange={(e) => setAsOfInput(e.target.value)}
            hint={asOf ? undefined : 'Vacío es hoy.'}
            error={isFuture ? FUTURE_DATE_MESSAGE : undefined}
          />
          <TextField
            label="Buscar proveedor"
            type="search"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <label className="check-field">
            <input
              type="checkbox"
              checked={includeZero}
              onChange={(e) => setIncludeZero(e.target.checked)}
            />
            Mostrar los de saldo 0
          </label>
          {asOfInput !== '' && (
            <div className="field">
              <span className="field__label">Fecha</span>
              <Button variant="secondary" onClick={() => setAsOfInput('')}>
                Volver a hoy
              </Button>
            </div>
          )}
        </div>
      </FilterBar>

      <QueryState query={query} enabled={!isFuture} loadingLabel="Sumando las cuentas…">
        {(data) => (
          <>
            <Totals
              label="Totales"
              items={[
                {
                  label: 'Le debemos',
                  value: formatMoneyWithCents(data.totals.owed),
                  tone: 'main',
                  note: `al ${formatDateOnly(data.meta.asOf ?? today)}`,
                },
                {
                  label: 'Nos deben',
                  value: formatMoneyWithCents(new Decimal(data.totals.inFavor).abs()),
                  note: 'saldos a favor del kiosco',
                },
                {
                  label: 'Neto',
                  value: formatMoneyWithCents(data.totals.net),
                  note: 'le debemos − nos deben',
                },
              ]}
            />
            {data.items.length === 0 ? (
              <div className="empty">
                <p className="empty__title">No hay deudas con estos filtros</p>
                <p>
                  {asOf
                    ? 'A esa fecha no se le debía nada a nadie. Probá con otro día.'
                    : 'No se le debe nada a ningún proveedor.'}
                </p>
              </div>
            ) : (
              <ReportTable
                caption={`Saldos con cada proveedor (${pluralize(data.totals.supplierCount, 'proveedor', 'proveedores')})`}
                rows={data.items}
                rowKey={(r) => r.supplier.id}
                rowClassName={(r) => (r.supplier.isActive ? undefined : 'rtable__row--off')}
                columns={[
                  {
                    key: 'supplier',
                    header: 'Proveedor',
                    render: (r) => (
                      <>
                        <Link to={`/proveedores/${r.supplier.id}`}>{r.supplier.name}</Link>
                        {!r.supplier.isActive && <Badge tone="off">Desactivado</Badge>}
                      </>
                    ),
                  },
                  {
                    key: 'balance',
                    header: 'Saldo',
                    numeric: true,
                    render: (r) =>
                      isNegative(r.balance) ? (
                        <span className="balance--favor">
                          {formatMoneyWithCents(new Decimal(r.balance).abs())} a favor
                        </span>
                      ) : (
                        formatMoneyWithCents(r.balance)
                      ),
                  },
                  {
                    key: 'purchase',
                    header: 'Última compra',
                    render: (r) => (r.lastPurchaseDate ? formatDateOnly(r.lastPurchaseDate) : '—'),
                  },
                  {
                    key: 'payment',
                    header: 'Último pago',
                    render: (r) => (r.lastPaymentDate ? formatDateOnly(r.lastPaymentDate) : '—'),
                  },
                ]}
              />
            )}
          </>
        )}
      </QueryState>
    </ReportLayout>
  );
}
