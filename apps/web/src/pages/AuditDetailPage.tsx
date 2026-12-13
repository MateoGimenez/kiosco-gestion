// Detalle de un registro de auditoría (solo el dueño).
import { Link, useLocation, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AUDIT_CHANNEL_LABELS, formatDateTime } from '@kiosco/shared';
import { Badge } from '../components/Badge';
import { ErrorMessage } from '../components/ErrorMessage';
import { LoadingState } from '../components/LoadingState';
import { auditApi, auditKeys } from '../lib/audit/api';
import { describeDetails } from '../lib/audit/details';
import { DENIED_ACTIONS, entityLabel, entityLink } from '../lib/audit/filters';
import { actionLabel, whoText } from '../lib/audit/labels';

export function AuditDetailPage() {
  const params = useParams();
  const location = useLocation();
  const id = Number(params.id);
  const valid = Number.isInteger(id) && id > 0;
  const from = (location.state as { from?: string } | null)?.from ?? '';
  const detail = useQuery({
    queryKey: auditKeys.detail(id),
    queryFn: ({ signal }) => auditApi.detail(id, signal),
    enabled: valid,
  });

  const back = (
    <Link className="back-link" to={{ pathname: '/auditoria', search: from }}>
      ← Volver a Auditoría
    </Link>
  );

  if (!valid) {
    return (
      <div className="page">
        {back}
        <ErrorMessage
          title="No existe ese registro"
          message="Revisá el número e intentá de nuevo."
        />
      </div>
    );
  }
  if (detail.isPending) {
    return (
      <div className="page">
        {back}
        <LoadingState label="Cargando el registro…" />
      </div>
    );
  }
  if (detail.isError) {
    return (
      <div className="page">
        {back}
        <ErrorMessage
          title="No se pudo cargar el registro"
          error={detail.error}
          onRetry={() => void detail.refetch()}
        />
      </div>
    );
  }

  const item = detail.data;
  const described = describeDetails(item.details);
  const link = entityLink(item.entityType, item.entityId);
  const denied = DENIED_ACTIONS.has(item.action);

  return (
    <div className="page">
      {back}
      <div className="page__header">
        <div>
          <h1>{actionLabel(item.action)}</h1>
          <p className="page__sub">{formatDateTime(item.createdAt)}</p>
        </div>
        {denied && <Badge tone="bad">Rechazado</Badge>}
      </div>

      <section className="panel panel--wide" aria-labelledby="audit-who">
        <h2 id="audit-who">Quién y desde dónde</h2>
        <dl className="backup-facts">
          <div>
            <dt>Persona</dt>
            <dd>{whoText(item)}</dd>
          </div>
          <div>
            <dt>Puerta</dt>
            <dd>{AUDIT_CHANNEL_LABELS[item.channel]}</dd>
          </div>
          <div>
            <dt>IP</dt>
            <dd>{item.ipAddress ?? '—'}</dd>
          </div>
          <div>
            <dt>Registro</dt>
            <dd>
              {item.entityId ? (
                link ? (
                  <Link to={link}>
                    {entityLabel(item.entityType)} {item.entityId}
                  </Link>
                ) : (
                  `${entityLabel(item.entityType)} ${item.entityId}`
                )
              ) : (
                entityLabel(item.entityType)
              )}
            </dd>
          </div>
        </dl>
      </section>

      {!item.details && (
        <div className="empty">
          <p className="empty__title">Este registro no tiene más datos</p>
        </div>
      )}

      {described.changes.length > 0 && (
        <section className="panel panel--wide" aria-labelledby="audit-changes">
          <h2 id="audit-changes">Qué cambió</h2>
          <ul className="audit-changes">
            {described.changes.map((c) => (
              <li key={c.label}>
                <strong>{c.label}:</strong> {c.before} <span aria-label="antes y después">→</span>{' '}
                <strong>{c.after}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      {described.rows.length > 0 && (
        <section className="panel panel--wide" aria-labelledby="audit-data">
          <h2 id="audit-data">Datos</h2>
          <dl className="backup-facts backup-facts--list">
            {described.rows.map((row, i) => (
              <div key={`${row.label}-${i}`}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          {described.hiddenRows > 0 && (
            <p className="page__note">
              Y {described.hiddenRows} datos más. Están en "Ver datos técnicos".
            </p>
          )}
        </section>
      )}

      {item.details && (
        <details className="audit-tech">
          <summary>Ver datos técnicos</summary>
          <pre tabIndex={0}>{JSON.stringify(item.details, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}
