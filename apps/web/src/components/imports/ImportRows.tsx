// Filas de la vista previa de la importación: lo que pasa con cada fila de la planilla.
import { formatMoneyWithCents, type ImportIssue, type ImportPreviewRow } from '@kiosco/shared';
import {
  CHANGE_LABELS,
  changeValueText,
  columnTitle,
  isPriceDrop,
  visibleWarnings,
} from '../../lib/imports/logic';
import { Badge } from '../Badge';

function ArrowDown() {
  return (
    <svg className="imp-arrow" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M8 2v10m0 0L3.5 7.5M8 12l4.5-4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const ACTION_BADGES = {
  CREATE: { tone: 'ok', text: 'Nuevo' },
  UPDATE: { tone: 'ok', text: 'Cambia' },
  UNCHANGED: { tone: 'off', text: 'Sin cambios' },
  ERROR: { tone: 'bad', text: 'Con error' },
} as const;

function IssueLine({ issue, tone }: { issue: ImportIssue; tone: 'bad' | 'muted' }) {
  const column = columnTitle(issue.column);
  return (
    <li className={tone === 'bad' ? 'imp-issue imp-issue--bad' : 'imp-issue'}>
      {column && <strong>{column}: </strong>}
      {issue.message}
    </li>
  );
}

export function ImportRow({ row, priceDown }: { row: ImportPreviewRow; priceDown: boolean }) {
  const badge = ACTION_BADGES[row.action];
  const name = row.values.name ?? row.product?.name ?? '(sin nombre)';
  const where = [row.values.categoryName, row.values.subcategoryName].filter(Boolean).join(' › ');
  const warnings = visibleWarnings(row);
  return (
    <li className={`imp-row imp-row--${row.action.toLowerCase()}`} data-row-number={row.rowNumber}>
      <div className="imp-row__num">
        <span className="imp-row__label">Fila</span>
        {row.rowNumber}
      </div>
      <div className="imp-row__who">
        <span className="imp-row__name">{name}</span>
        <span className="imp-row__sub">
          {row.values.barcode ? `Código ${row.values.barcode}` : 'Sin código'}
          {where && ` · ${where}`}
        </span>
        <span className="imp-row__tags">
          <Badge tone={badge.tone}>{badge.text}</Badge>
          {row.matchedBy === 'NAME' && <Badge tone="warn">Encontrado por nombre</Badge>}
          {priceDown && <Badge tone="warn">Baja de precio</Badge>}
          {row.isBelowCost && <Badge tone="bad">A pérdida</Badge>}
        </span>
      </div>
      <div className="imp-row__price">
        <span className="imp-row__label">Precio</span>
        {row.values.salePrice !== null ? formatMoneyWithCents(row.values.salePrice) : '—'}
      </div>
      <div className="imp-row__what">
        {row.action === 'CREATE' && (
          <p>
            Se crea el producto
            {row.values.initialStock &&
            row.values.initialStock !== '0.000' &&
            row.values.initialStock !== '0'
              ? ' con stock inicial'
              : ''}
            .
          </p>
        )}
        {row.action === 'UNCHANGED' && <p>Ya está igual: no cambia nada.</p>}
        {row.action === 'UPDATE' && (
          <ul className="imp-changes" aria-label="Cambios">
            {row.changes.map((change) => {
              const drop = isPriceDrop(change);
              return (
                <li
                  key={change.field}
                  className={drop ? 'imp-change imp-change--drop' : 'imp-change'}
                >
                  <span className="imp-change__field">{CHANGE_LABELS[change.field]}</span>
                  <span className="imp-change__before">
                    {changeValueText(change.field, change.before)}
                  </span>
                  <span aria-label="pasa a">→</span>
                  <span className="imp-change__after">
                    {changeValueText(change.field, change.after)}
                    {drop && (
                      <>
                        {' '}
                        <ArrowDown />
                        <span className="imp-change__drop-text"> baja</span>
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {row.errors.length > 0 && (
          <ul className="imp-issues" aria-label="Errores de la fila">
            {row.errors.map((issue, i) => (
              <IssueLine key={`${issue.code}-${i}`} issue={issue} tone="bad" />
            ))}
          </ul>
        )}
        {warnings.length > 0 && (
          <ul className="imp-issues" aria-label="Avisos de la fila">
            {warnings.map((issue, i) => (
              <IssueLine key={`${issue.code}-${i}`} issue={issue} tone="muted" />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
