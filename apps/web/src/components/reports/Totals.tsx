// Franja de totales de un reporte. Siempre son del rango completo, no de la página que se ve.
import type { ReactNode } from 'react';

export interface TotalItem {
  label: string;
  value: ReactNode;
  /** Aclaración corta debajo del valor. */
  note?: string;
  /** `bad` para faltantes y pérdidas (siempre junto con el signo o el texto); `main` destaca el dato principal. */
  tone?: 'bad' | 'main';
}

export function Totals({ items, label }: { items: readonly TotalItem[]; label: string }) {
  return (
    <dl className="rtotals" aria-label={label}>
      {items.map((item) => (
        <div
          key={item.label}
          className={`rtotals__item${item.tone ? ` rtotals__item--${item.tone}` : ''}`}
        >
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.note && <p className="rtotals__note">{item.note}</p>}
        </div>
      ))}
    </dl>
  );
}

/** Línea gris de lo que se muestra aparte y no suma ("Anuladas", "Varios"…). */
export function AsideNote({ children }: { children: ReactNode }) {
  return <p className="aside-note">{children}</p>;
}
