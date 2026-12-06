// Barra de filtros de los reportes. En el celular se pliega en un botón "Filtros" que muestra el resumen.
import { useState, type ReactNode } from 'react';
import { RANGE_SHORTCUTS, RANGE_SHORTCUT_LABELS } from '../../lib/reports/range';
import type { ReportFilters } from '../../lib/reports/useReportFilters';
import { TextField } from '../TextField';

interface FilterBarProps {
  /** Resumen de lo elegido: se ve en el botón plegado del celular. */
  summary: string;
  children?: ReactNode;
}

export function FilterBar({ summary, children }: FilterBarProps) {
  const [open, setOpen] = useState(false);
  return (
    <section className="filter-bar" aria-label="Filtros del reporte">
      <button
        type="button"
        className="filter-bar__toggle"
        aria-expanded={open}
        aria-controls="filter-bar-body"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="filter-bar__toggle-label">Filtros</span>
        <span className="filter-bar__toggle-summary">{summary}</span>
      </button>
      <div id="filter-bar-body" className="filter-bar__body" data-open={open}>
        {children}
      </div>
    </section>
  );
}

interface RangeFieldsProps {
  filters: Pick<
    ReportFilters<object>,
    'from' | 'to' | 'rangeError' | 'setFrom' | 'setTo' | 'applyShortcut'
  >;
  /** "HH:MM" de `meta.businessDayCutoff`, cuando ya se conoce. */
  cutoff?: string | undefined;
}

/** Desde, hasta y atajos. Los dos campos son días de trabajo, no fechas del calendario. */
export function RangeFields({ filters, cutoff }: RangeFieldsProps) {
  return (
    <div className="range">
      <div className="range__dates">
        <TextField
          label="Desde"
          type="date"
          value={filters.from}
          onChange={(e) => filters.setFrom(e.target.value)}
        />
        <TextField
          label="Hasta"
          type="date"
          value={filters.to}
          onChange={(e) => filters.setTo(e.target.value)}
        />
      </div>
      <div className="range__shortcuts" role="group" aria-label="Atajos de fechas">
        {RANGE_SHORTCUTS.map((shortcut) => (
          <button
            key={shortcut}
            type="button"
            className="chip"
            onClick={() => filters.applyShortcut(shortcut)}
          >
            {RANGE_SHORTCUT_LABELS[shortcut]}
          </button>
        ))}
      </div>
      {filters.rangeError && (
        <p className="range__error" role="alert">
          {filters.rangeError}
        </p>
      )}
      <p className="range__hint">
        {cutoff
          ? `Cada día de trabajo empieza a las ${cutoff}.`
          : 'Son días de trabajo: cada uno empieza a la hora de corte.'}
      </p>
    </div>
  );
}
