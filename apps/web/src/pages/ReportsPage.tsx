// Menú de reportes (REP-01 a REP-09). El encargado no ve Ganancia ni Stock valorizado: solo el dueño.
import { Link } from 'react-router';
import { Badge } from '../components/Badge';
import { REPORT_ENTRIES, REPORT_GROUPS, canSeeReport } from '../lib/reports/catalog';
import { useRole } from '../lib/useRole';
import { REPORT_OWNER_ONLY } from '@kiosco/shared';

export function ReportsPage() {
  const role = useRole();
  const visible = REPORT_ENTRIES.filter((entry) => canSeeReport(entry.kind, role));
  const groups = Object.entries(REPORT_GROUPS) as [keyof typeof REPORT_GROUPS, string][];
  return (
    <div className="page">
      <div>
        <h1>Reportes</h1>
        <p className="page__sub">Elegí qué querés ver. Todos se pueden bajar a Excel.</p>
      </div>
      {groups.map(([group, title]) => {
        const entries = visible.filter((entry) => entry.group === group);
        if (entries.length === 0) return null;
        return (
          <section key={group} className="report-menu" aria-labelledby={`menu-${group}`}>
            <h2 id={`menu-${group}`} className="report-menu__title">
              {title}
            </h2>
            <ul className="report-menu__list">
              {entries.map((entry) => (
                <li key={entry.kind}>
                  <Link to={entry.to} className="report-menu__link">
                    <span className="report-menu__name">
                      {entry.title}
                      {REPORT_OWNER_ONLY.includes(entry.kind) && (
                        <Badge tone="off">Solo dueño</Badge>
                      )}
                    </span>
                    <span className="report-menu__desc">{entry.description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
