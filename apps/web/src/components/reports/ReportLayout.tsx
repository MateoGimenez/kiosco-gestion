// Marco común de las pantallas de reportes: volver al menú, título y acción de exportar.
import type { ReactNode } from 'react';
import { Link } from 'react-router';

interface ReportLayoutProps {
  title: string;
  intro?: ReactNode;
  /** Botón "Exportar a Excel" (y lo que acompañe). */
  actions?: ReactNode;
  children: ReactNode;
}

export function ReportLayout({ title, intro, actions, children }: ReportLayoutProps) {
  return (
    <div className="page report">
      <Link to="/reportes" className="back-link">
        ‹ Volver a Reportes
      </Link>
      <div className="page__header">
        <div className="report__title">
          <h1>{title}</h1>
          {intro && <p className="page__sub">{intro}</p>}
        </div>
        {actions && <div className="page__actions">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
