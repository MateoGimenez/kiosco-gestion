// Auditoría (solo el dueño): quién hizo qué, cuándo y por qué puerta. Filtros combinables guardados en la URL.
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AUDIT_ACTION_GROUPS,
  AUDIT_ACTION_LABELS,
  AUDIT_CHANNEL_LABELS,
  AUDIT_RECORD_SEARCH_TYPES,
  formatDateTime,
  type AuditAction,
  type AuditLogListItem,
  type UserListResponse,
} from '@kiosco/shared';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ErrorMessage } from '../components/ErrorMessage';
import { LoadingState } from '../components/LoadingState';
import { Pagination } from '../components/Pagination';
import { SelectField } from '../components/SelectField';
import { TextField } from '../components/TextField';
import { api } from '../lib/api';
import { auditApi, auditKeys } from '../lib/audit/api';
import { actionLabel, whoText } from '../lib/audit/labels';
import {
  CHANNEL_OPTIONS,
  DENIED_ACTIONS,
  applyChange,
  checkFilters,
  defaultRange,
  entityLabel,
  entityLink,
  filtersFromParams,
  recordHistoryTitle,
  toRequest,
  type AuditFilterChange,
} from '../lib/audit/filters';

const PAGE_SIZE = 50;

const ACTION_OPTION_GROUPS = AUDIT_ACTION_GROUPS.map((group) => ({
  group,
  options: (
    Object.entries(AUDIT_ACTION_LABELS) as [AuditAction, { label: string; group: string }][]
  )
    .filter(([, info]) => info.group === group)
    .map(([value, info]) => ({ value, label: info.label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'es')),
}));

export function AuditPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const search = params.toString();

  // Fechas y búsqueda de registro se escriben en borradores y pasan a la URL al estar completas.
  const [fromDraft, setFromDraft] = useState(filters.from ?? '');
  const [toDraft, setToDraft] = useState(filters.to ?? '');
  const [typeDraft, setTypeDraft] = useState(filters.entityType);
  const [idDraft, setIdDraft] = useState(filters.entityId);
  const [draftError, setDraftError] = useState<string | undefined>();
  const [recordError, setRecordError] = useState<string | undefined>();
  // Si la URL cambia (volver atrás, "Limpiar filtros"), los borradores se alinean con ella.
  const urlKey = `${filters.from}|${filters.to}|${filters.entityType}|${filters.entityId}`;
  const [syncedKey, setSyncedKey] = useState(urlKey);
  if (syncedKey !== urlKey) {
    setSyncedKey(urlKey);
    setFromDraft(filters.from ?? '');
    setToDraft(filters.to ?? '');
    setTypeDraft(filters.entityType);
    setIdDraft(filters.entityId);
    setDraftError(undefined);
  }

  // El router no encola las funciones de setParams: cada una recibe los parámetros del último
  // render, no los del cambio anterior. Se guarda acá el último valor pedido para que dos cambios
  // seguidos (por ejemplo "Limpiar filtros" y enseguida otro filtro) partan uno del otro.
  const latestParams = useRef(params);
  useLayoutEffect(() => {
    latestParams.current = params;
  }, [params]);

  function updateParams(update: (prev: URLSearchParams) => URLSearchParams) {
    const next = update(latestParams.current);
    latestParams.current = next;
    setParams(next, { replace: true });
  }

  function change(patch: AuditFilterChange) {
    updateParams((prev) => applyChange(prev, patch));
  }

  function commitDates(from: string, to: string) {
    if (!from || !to) return; // todavía falta una
    const error = checkFilters({ ...filters, from, to });
    setDraftError(error ?? undefined);
    if (!error) change({ from, to });
  }

  function submitRecord(event: FormEvent) {
    event.preventDefault();
    if (typeDraft === '' || idDraft.trim() === '') {
      setRecordError('Elegí el tipo de registro y escribí su número.');
      return;
    }
    if (!/^[1-9]\d{0,9}$/.test(idDraft.trim())) {
      setRecordError('El número tiene que tener solo dígitos y no empezar con 0.');
      return;
    }
    setRecordError(undefined);
    // Al buscar un registro, las fechas pasan a "Todas las fechas" (H-86 b).
    change({ entityType: typeDraft, entityId: idDraft.trim(), allDates: true });
  }

  const users = useQuery({
    queryKey: ['users'],
    queryFn: ({ signal }) => api.get<UserListResponse>('/api/users', signal),
  });
  const userOptions = useMemo(() => {
    const items = users.data?.items ?? [];
    return [...items]
      .sort(
        (a, b) =>
          Number(b.isActive) - Number(a.isActive) || a.fullName.localeCompare(b.fullName, 'es'),
      )
      .map((u) => ({
        value: String(u.id),
        label: u.isActive ? u.fullName : `${u.fullName} (desactivado)`,
      }));
  }, [users.data]);

  const filterError = checkFilters(filters);
  const request = toRequest(filters);
  const list = useQuery({
    queryKey: auditKeys.list(request),
    queryFn: ({ signal }) => auditApi.list(request, signal),
    enabled: filterError === null,
    placeholderData: keepPreviousData,
  });

  const today = defaultRange();
  const isDefaultView = params.toString() === '';
  const datesLabel =
    filters.from && filters.to
      ? `Del ${formatDay(filters.from)} al ${formatDay(filters.to)}`
      : 'Todas las fechas';

  return (
    <div className="page">
      <div>
        <h1>Auditoría</h1>
        <p className="page__sub">
          Todo lo que se hizo en el sistema: quién, cuándo y desde dónde. Solo lo ve el dueño.
        </p>
      </div>

      <section className="panel panel--wide audit-filters" aria-label="Filtros">
        <div className="audit-filters__dates">
          <div className="form__row">
            <TextField
              label="Desde"
              type="date"
              value={fromDraft}
              error={draftError}
              onChange={(e) => {
                setFromDraft(e.target.value);
                commitDates(e.target.value, toDraft);
              }}
            />
            <TextField
              label="Hasta"
              type="date"
              value={toDraft}
              onChange={(e) => {
                setToDraft(e.target.value);
                commitDates(fromDraft, e.target.value);
              }}
            />
          </div>
          <div className="audit-filters__shortcuts">
            <Button
              variant="secondary"
              onClick={() => change({ from: today.from, to: today.to })}
              aria-pressed={filters.from === today.from && filters.to === today.to}
            >
              Últimos 7 días
            </Button>
            <Button
              variant="secondary"
              onClick={() => change({ allDates: true })}
              aria-pressed={filters.from === null}
            >
              Todas las fechas
            </Button>
          </div>
        </div>

        <div className="filters">
          <SelectField
            label="Persona"
            placeholder="Todas"
            options={userOptions}
            value={filters.userId}
            onChange={(e) => change({ userId: e.target.value })}
          />
          <div className="field">
            <label className="field__label" htmlFor="audit-action">
              Tipo de acción
            </label>
            <select
              id="audit-action"
              className="field__input field__select"
              value={filters.action}
              onChange={(e) => change({ action: e.target.value })}
            >
              <option value="">Todas</option>
              {ACTION_OPTION_GROUPS.map(({ group, options }) => (
                <optgroup key={group} label={group}>
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <SelectField
            label="Puerta"
            placeholder="Todas"
            options={CHANNEL_OPTIONS.map((c) => ({ value: c, label: AUDIT_CHANNEL_LABELS[c] }))}
            value={filters.channel}
            onChange={(e) => change({ channel: e.target.value })}
          />
        </div>

        <form
          className="audit-record"
          onSubmit={submitRecord}
          noValidate
          aria-label="Búsqueda de un registro"
        >
          <SelectField
            label="Buscar un registro"
            placeholder="Elegí el tipo"
            options={AUDIT_RECORD_SEARCH_TYPES.map((t) => ({
              value: t.entityType,
              label: t.label,
            }))}
            value={typeDraft}
            onChange={(e) => setTypeDraft(e.target.value)}
          />
          <TextField
            label="Número"
            inputMode="numeric"
            autoComplete="off"
            placeholder="Por ejemplo, 1532"
            value={idDraft}
            error={recordError}
            onChange={(e) => setIdDraft(e.target.value.replace(/\D/g, ''))}
          />
          <Button type="submit" variant="secondary">
            Buscar
          </Button>
        </form>

        <div>
          <Button
            variant="secondary"
            disabled={isDefaultView}
            onClick={() => updateParams(() => new URLSearchParams())}
          >
            Limpiar filtros
          </Button>
        </div>
      </section>

      {filters.entityType && filters.entityId && (
        <h2 className="audit-history">
          {recordHistoryTitle(filters.entityType, filters.entityId)}
        </h2>
      )}
      <p className="page__note" aria-live="polite">
        {datesLabel}
        {list.data
          ? ` · ${list.data.total} ${list.data.total === 1 ? 'registro' : 'registros'}`
          : ''}
      </p>

      {filterError && <ErrorMessage title="Revisá los filtros" message={filterError} />}
      {!filterError && list.isPending && <LoadingState label="Cargando los registros…" />}
      {!filterError && list.isError && (
        <ErrorMessage
          title="No se pudo cargar la auditoría"
          error={list.error}
          onRetry={() => void list.refetch()}
        />
      )}
      {list.data && list.data.items.length === 0 && (
        <div className="empty">
          <p className="empty__title">No hay registros con estos filtros</p>
          <p>Probá con otras fechas o sacá algún filtro.</p>
        </div>
      )}
      {list.data && list.data.items.length > 0 && (
        <ul className="plist plist--audit" aria-label="Registros de auditoría">
          <li className="plist__head" aria-hidden="true">
            <span>Fecha y hora</span>
            <span>Persona</span>
            <span>Acción</span>
            <span>Registro</span>
            <span>Puerta</span>
          </li>
          {list.data.items.map((item) => (
            <AuditRow key={item.id} item={item} from={search} />
          ))}
        </ul>
      )}
      {list.data && (
        <Pagination
          page={filters.page}
          pageSize={PAGE_SIZE}
          total={list.data.total}
          onPage={(page) => change({ page })}
        />
      )}
    </div>
  );
}

function formatDay(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

function AuditRow({ item, from }: { item: AuditLogListItem; from: string }) {
  const denied = DENIED_ACTIONS.has(item.action);
  const link = entityLink(item.entityType, item.entityId);
  return (
    <li className={`plist__row${denied ? ' audit-row--denied' : ''}`}>
      <div className="plist__who">
        <Link
          to={`/auditoria/${item.id}`}
          state={{ from }}
          className="plist__name"
          aria-label={`Ver el detalle: ${actionLabel(item.action)}, ${formatDateTime(item.createdAt)}`}
        >
          {formatDateTime(item.createdAt)}
        </Link>
        {item.ipAddress && <span className="plist__sub">IP {item.ipAddress}</span>}
      </div>
      <div>
        <span className="plist__label">Persona</span>
        {whoText(item)}
      </div>
      <div>
        <span className="plist__label">Acción</span>
        {actionLabel(item.action)}
        {denied && (
          <>
            {' '}
            <Badge tone="bad">Rechazado</Badge>
          </>
        )}
      </div>
      <div>
        <span className="plist__label">Registro</span>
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
      </div>
      <div>
        <span className="plist__label">Puerta</span>
        {AUDIT_CHANNEL_LABELS[item.channel]}
      </div>
    </li>
  );
}
