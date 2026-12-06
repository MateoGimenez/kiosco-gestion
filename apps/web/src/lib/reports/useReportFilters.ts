// Estado común de los filtros de un reporte por período: rango de días de trabajo, filtros propios y página.
// Cambiar cualquier filtro vuelve a la página 1 (docs/api/reportes.md, 13 punto 2).
import { useState } from 'react';
import { useCurrentCash } from '../cash/useCurrentCash';
import { RANGE_SHORTCUTS, checkReportRange, shortcutRange, type RangeShortcut } from './range';

interface State<E> {
  from: string | null;
  to: string | null;
  page: number;
  extra: E;
}

export function useReportFilters<E extends object>(initialExtra: E) {
  const current = useCurrentCash();
  // Por defecto, hoy: el día de trabajo de "ahora" (no el de calendario).
  const today = current.data?.currentBusinessDate ?? null;
  const [state, setState] = useState<State<E>>({
    from: null,
    to: null,
    page: 1,
    extra: initialExtra,
  });
  const from = state.from ?? today ?? '';
  const to = state.to ?? today ?? '';
  const rangeError = today === null ? null : checkReportRange(from, to);

  return {
    today,
    currentQuery: current,
    from,
    to,
    page: state.page,
    extra: state.extra,
    /** Se puede pedir el reporte: ya se sabe el día de hoy y el rango está bien. */
    ready: today !== null && rangeError === null,
    rangeError,
    setFrom: (value: string) => setState((s) => ({ ...s, from: value, to: s.to ?? to, page: 1 })),
    setTo: (value: string) => setState((s) => ({ ...s, to: value, from: s.from ?? from, page: 1 })),
    applyShortcut: (shortcut: RangeShortcut) => {
      if (today === null) return;
      const range = shortcutRange(shortcut, today);
      setState((s) => ({ ...s, ...range, page: 1 }));
    },
    setExtra: (patch: Partial<E>) =>
      setState((s) => ({ ...s, extra: { ...s.extra, ...patch }, page: 1 })),
    setPage: (page: number) => setState((s) => ({ ...s, page })),
  };
}

export type ReportFilters<E extends object> = ReturnType<typeof useReportFilters<E>>;
export { RANGE_SHORTCUTS };
