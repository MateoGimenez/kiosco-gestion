// Aumento masivo de precios (Precios › Aumento masivo). Encargado y dueño, también desde afuera.
// Se elige el filtro, se mira la vista previa (nada se guarda) y se confirma mandando solo el
// filtro, la huella de lo que se vio y los productos destildados: nunca precios (precios.md 6 y 14.1).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Decimal, formatMoney, newClientRequestId } from '@kiosco/shared';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorMessage } from '../components/ErrorMessage';
import { LoadingState } from '../components/LoadingState';
import { Notice } from '../components/Notice';
import { SelectField } from '../components/SelectField';
import { TextField } from '../components/TextField';
import { BelowCostList } from '../components/pricing/BelowCostList';
import { BulkPreviewTable } from '../components/pricing/BulkPreviewTable';
import { ApiError } from '../lib/api';
import { friendlyMessage } from '../lib/apiMessages';
import { catalogApi, keys } from '../lib/catalog/api';
import { purchaseKeys, suppliersApi } from '../lib/purchases/api';
import { belowCostList } from '../lib/pricing/belowCostList';
import { bulkApi, pricingKeys } from '../lib/pricing/api';
import {
  belowCostOfSelection,
  checkBulkPercent,
  excludedIds,
  keepExcluded,
  needsPreviewReload,
  summarizeBulk,
} from '../lib/pricing/bulk';
import { TARGET_ON_LABELS, percentText } from '../lib/pricing/labels';
import type {
  BelowCostItem,
  BulkConfirmBody,
  BulkPricePreview,
  BulkSelection,
  BulkUpdateScope,
  BulkUpdateTarget,
} from '../lib/pricing/types';

/** Una vista previa pedida: lo que se vio, con el id que identifica este intento de confirmar. */
interface PreviewSession {
  selection: BulkSelection;
  preview: BulkPricePreview;
  /** Uno por vista previa: un reintento de la misma confirmación no aplica el aumento dos veces. */
  requestId: string;
}

interface PreviewRequest {
  selection: BulkSelection;
  keep?: ReadonlySet<number>;
  token: number;
}

type Notification = {
  tone: 'warning' | 'success';
  text: string;
  link?: { to: string; label: string };
};

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** "Distribuidora Sur" o "Golosinas › Caramelos". */
function scopeLabel(preview: BulkPricePreview): string {
  if (preview.scope === 'SUPPLIER') return preview.supplier?.name ?? 'el proveedor';
  const category = preview.category?.name ?? 'la categoría';
  return preview.subcategory ? `${category} › ${preview.subcategory.name}` : category;
}

export function BulkUpdatePage() {
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<BulkUpdateScope>('SUPPLIER');
  const [supplierId, setSupplierId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [target, setTarget] = useState<BulkUpdateTarget>('COST');
  const [percentInput, setPercentText] = useState('');
  const [errors, setErrors] = useState<{ owner?: string; percent?: string }>({});

  const [session, setSession] = useState<PreviewSession | null>(null);
  // Productos destildados: no se tocan. Al abrir la vista previa, todos están tildados.
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [notification, setNotification] = useState<Notification | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Productos a pérdida que avisó el servidor (si la pantalla no los había marcado).
  const [serverLoss, setServerLoss] = useState<BelowCostItem[] | null>(null);
  const previewRef = useRef<HTMLHeadingElement>(null);
  // Número del último pedido de vista previa vigente: las respuestas de pedidos anteriores no se muestran.
  const latestPreviewToken = useRef(0);

  const suppliers = useQuery({
    queryKey: ['suppliers', 'options', 'all'],
    queryFn: ({ signal }) => suppliersApi.list({ pageSize: 200 }, signal),
  });
  const categories = useQuery({
    queryKey: keys.categories,
    queryFn: ({ signal }) => catalogApi.categories(signal),
  });
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: ({ signal }) => catalogApi.settings(signal),
  });

  const loadPreview = useMutation({
    mutationFn: ({ selection }: PreviewRequest) => bulkApi.preview(selection),
    onSuccess: (preview, { selection, keep, token }) => {
      // Respuesta vieja (el filtro cambió o se pidió otra vista previa): se descarta.
      if (token !== latestPreviewToken.current) return;
      setSession({ selection, preview, requestId: newClientRequestId() });
      // Al recargar por un cambio de precios, los destildados que siguen quedan destildados.
      setExcluded(keep ? keepExcluded(keep, preview) : new Set());
    },
  });

  /** Pide una vista previa nueva; cualquier respuesta anterior pasa a estar obsoleta. */
  function requestPreview(selection: BulkSelection, keep?: ReadonlySet<number>) {
    latestPreviewToken.current += 1;
    loadPreview.mutate({ selection, keep, token: latestPreviewToken.current });
  }

  const confirm = useMutation({
    mutationFn: (confirmBelowCost: boolean) => {
      if (!session) throw new Error('No hay vista previa.');
      // Solo el filtro, la huella y los destildados: nunca precios ni costos.
      const body: BulkConfirmBody = {
        ...session.selection,
        clientRequestId: session.requestId,
        previewHash: session.preview.previewHash,
        excludedProductIds: excludedIds(excluded),
        ...(confirmBelowCost ? { confirmBelowCost: true } : {}),
      };
      return bulkApi.create(body);
    },
    onSuccess: async ({ bulkPriceUpdate, isReplay }) => {
      setConfirming(false);
      setServerLoss(null);
      setSession(null);
      setExcluded(new Set());
      setNotification({
        tone: 'success',
        text: isReplay
          ? `Ese aumento ya estaba aplicado (aumento n.º ${bulkPriceUpdate.id}). No se aplicó de nuevo.`
          : `Listo: se actualizaron ${bulkPriceUpdate.productsAffected} ${plural(bulkPriceUpdate.productsAffected, 'producto', 'productos')}.`,
        link: { to: `/pricing/aumentos/${bulkPriceUpdate.id}`, label: 'Ver el aumento' },
      });
      await queryClient.invalidateQueries({ queryKey: keys.products });
      await queryClient.invalidateQueries({ queryKey: pricingKeys.bulkAll });
      await queryClient.invalidateQueries({ queryKey: pricingKeys.historyAll });
      // El detalle de una compra en caché muestra precio actual, sugerido y canUpdatePrice.
      await queryClient.invalidateQueries({ queryKey: purchaseKeys.all });
      await queryClient.invalidateQueries({ queryKey: ['pricing'] });
    },
    onError: (error) => {
      const loss = belowCostList(error);
      if (loss) {
        setServerLoss(loss);
        return;
      }
      if (needsPreviewReload(error) && session) {
        // Los precios cambiaron: se pide la vista previa de nuevo (sin aplicar nada) y se
        // conservan los destildados que siguen en la lista.
        setConfirming(false);
        setServerLoss(null);
        setNotification({
          tone: 'warning',
          text:
            error instanceof ApiError && error.code === 'BULK_PREVIEW_OUTDATED'
              ? 'Los precios cambiaron desde la vista previa. Revisá la nueva antes de aplicar el aumento.'
              : friendlyMessage(error),
        });
        requestPreview(session.selection, excluded);
      }
    },
  });

  // Al aparecer la vista previa, el foco va a su título (así se lee y se baja con el teclado).
  useEffect(() => {
    if (session) previewRef.current?.focus();
  }, [session]);

  /** Cambiar cualquier dato del filtro invalida la vista previa. */
  function invalidate() {
    latestPreviewToken.current += 1; // una vista previa en camino queda obsoleta
    setSession(null);
    setExcluded(new Set());
    setConfirming(false);
    setServerLoss(null);
    loadPreview.reset();
    confirm.reset();
    setNotification(null);
  }

  const toggle = useCallback((productId: number) => {
    setExcluded((current) => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }, []);

  function toggleAll(checkAll: boolean) {
    setExcluded(
      checkAll || !session ? new Set() : new Set(session.preview.items.map((i) => i.productId)),
    );
  }

  function submitFilter(event: FormEvent) {
    event.preventDefault();
    const next: { owner?: string; percent?: string } = {};
    const percent = checkBulkPercent(percentInput);
    if (percent.error) next.percent = percent.error;
    if (scope === 'SUPPLIER' && supplierId === '') next.owner = 'Elegí un proveedor.';
    if (scope === 'CATEGORY' && categoryId === '') next.owner = 'Elegí una categoría.';
    setErrors(next);
    if (next.owner || next.percent || percent.value === null) return;

    const selection: BulkSelection =
      scope === 'SUPPLIER'
        ? { scope, supplierId: Number(supplierId), target, percent: percent.value }
        : {
            scope,
            categoryId: Number(categoryId),
            ...(subcategoryId ? { subcategoryId: Number(subcategoryId) } : {}),
            target,
            percent: percent.value,
          };
    setSession(null);
    setNotification(null);
    confirm.reset();
    requestPreview(selection);
  }

  const step = settings.data ? formatMoney(settings.data.priceRoundingStep) : null;
  const selectedCategory = categories.data?.items.find((c) => String(c.id) === categoryId);
  const subcategoryOptions = (selectedCategory?.subcategories ?? [])
    .filter((s) => s.isActive)
    .map((s) => ({ value: String(s.id), label: s.name }));
  const supplierOptions = (suppliers.data?.items ?? []).map((s) => ({
    value: String(s.id),
    label: s.isActive ? s.name : `${s.name} (desactivado)`,
  }));
  const categoryOptions = (categories.data?.items ?? [])
    .filter((c) => c.isActive)
    .map((c) => ({ value: String(c.id), label: c.name }));

  const preview = session?.preview ?? null;
  const summary = preview ? summarizeBulk(preview.items, excluded) : null;
  const lossItems = preview ? (serverLoss ?? belowCostOfSelection(preview.items, excluded)) : [];
  const excludedCount = excluded.size;
  const loadingLists = suppliers.isPending || categories.isPending;

  return (
    <div className="page">
      <Link to="/pricing" className="back-link">
        ‹ Volver a Precios
      </Link>
      <div className="page__header">
        <div>
          <h1>Aumento masivo</h1>
          <p className="page__sub">
            Subí el costo o el precio de varios productos de una vez. Antes de aplicar, ves cómo
            queda cada uno.
          </p>
        </div>
        <div className="page__actions">
          <Link to="/pricing/aumentos" className="btn btn--secondary">
            Aumentos anteriores
          </Link>
        </div>
      </div>

      {notification && (
        <Notice variant={notification.tone}>
          {notification.text}
          {notification.link && (
            <>
              {' '}
              <Link to={notification.link.to}>{notification.link.label}</Link>
            </>
          )}
        </Notice>
      )}

      {loadingLists && <LoadingState label="Cargando proveedores y categorías…" />}
      {(suppliers.isError || categories.isError) && (
        <ErrorMessage
          title="No se pudieron cargar los proveedores y categorías"
          error={suppliers.error ?? categories.error}
          onRetry={() => {
            void suppliers.refetch();
            void categories.refetch();
          }}
        />
      )}

      {!loadingLists && !suppliers.isError && !categories.isError && (
        <form className="form form--wide panel panel--wide" noValidate onSubmit={submitFilter}>
          <fieldset className="fieldset">
            <legend>1. ¿Qué productos?</legend>
            <div className="segmented" role="radiogroup" aria-label="Cómo elegís los productos">
              {(
                [
                  ['SUPPLIER', 'Por proveedor'],
                  ['CATEGORY', 'Por categoría'],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className={`segmented__item${scope === value ? ' is-on' : ''}`}>
                  <input
                    type="radio"
                    name="bulk-scope"
                    checked={scope === value}
                    onChange={() => {
                      setScope(value);
                      setErrors({});
                      invalidate();
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
            {scope === 'SUPPLIER' ? (
              <SelectField
                label="Proveedor"
                hint="Entran los productos que tienen a este proveedor como habitual."
                placeholder="Elegí un proveedor"
                options={supplierOptions}
                value={supplierId}
                error={errors.owner}
                onChange={(e) => {
                  setSupplierId(e.target.value);
                  invalidate();
                }}
              />
            ) : (
              <div className="form__row">
                <SelectField
                  label="Categoría"
                  placeholder="Elegí una categoría"
                  options={categoryOptions}
                  value={categoryId}
                  error={errors.owner}
                  onChange={(e) => {
                    setCategoryId(e.target.value);
                    setSubcategoryId('');
                    invalidate();
                  }}
                />
                <SelectField
                  label="Subcategoría (opcional)"
                  placeholder="Todas"
                  options={subcategoryOptions}
                  value={subcategoryId}
                  disabled={categoryId === ''}
                  onChange={(e) => {
                    setSubcategoryId(e.target.value);
                    invalidate();
                  }}
                />
              </div>
            )}
          </fieldset>

          <fieldset className="fieldset">
            <legend>2. ¿Qué sube?</legend>
            <div className="choices">
              <label className={`choice${target === 'COST' ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="bulk-target"
                  checked={target === 'COST'}
                  onChange={() => {
                    setTarget('COST');
                    invalidate();
                  }}
                />
                <span className="choice__label">El costo</span>
                <span className="choice__effect">
                  El precio se recalcula con el margen y se redondea{step ? ` a ${step}` : ''}. Si
                  el precio actual es más alto, queda.
                </span>
              </label>
              <label className={`choice${target === 'SALE_PRICE' ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="bulk-target"
                  checked={target === 'SALE_PRICE'}
                  onChange={() => {
                    setTarget('SALE_PRICE');
                    invalidate();
                  }}
                />
                <span className="choice__label">El precio</span>
                <span className="choice__effect">
                  El precio sube ese porcentaje y se redondea hacia arriba{step ? ` a ${step}` : ''}
                  . El costo no cambia.
                </span>
              </label>
            </div>
          </fieldset>

          <fieldset className="fieldset">
            <legend>3. ¿Cuánto?</legend>
            <TextField
              label="Porcentaje de aumento (%)"
              hint="Hasta 100 %. Si necesitás más, hacé dos aumentos."
              inputMode="decimal"
              autoComplete="off"
              value={percentInput}
              error={errors.percent}
              onChange={(e) => {
                setPercentText(e.target.value);
                invalidate();
              }}
            />
          </fieldset>

          <div className="form__actions">
            <Button type="submit" large loading={loadPreview.isPending}>
              Ver vista previa
            </Button>
          </div>
        </form>
      )}

      {loadPreview.isError && (
        <ErrorMessage title="No se pudo armar la vista previa" error={loadPreview.error} />
      )}

      {preview && summary && session && (
        <section className="stack bulk" aria-labelledby="bulk-preview-title">
          <div>
            <h2 id="bulk-preview-title" ref={previewRef} tabIndex={-1}>
              Vista previa
            </h2>
            <p className="page__sub">
              {scopeLabel(preview)} · {percentText(preview.percent)}{' '}
              {TARGET_ON_LABELS[preview.target]}
              {new Decimal(preview.priceRoundingStep).gt(0)
                ? ` · redondeo a ${formatMoney(preview.priceRoundingStep)}`
                : ''}
            </p>
            <p className="page__note">Los productos desactivados no se tocan.</p>
          </div>

          {preview.items.length === 0 && (
            <div className="empty">
              <p className="empty__title">No hay productos para aumentar.</p>
              <p>
                Ningún producto activo cambia con este filtro. Probá con otro proveedor, otra
                categoría o el otro tipo de aumento.
              </p>
            </div>
          )}
          <BulkPreviewTable
            preview={preview}
            excluded={excluded}
            onToggle={toggle}
            onToggleAll={toggleAll}
          />

          {preview.items.length > 0 && (
            <div className="applybar">
              <div className="applybar__summary" role="status" aria-label="Resumen del aumento">
                <p className="applybar__main">
                  {summary.selected === 0 ? (
                    'No hay ningún producto tildado'
                  ) : (
                    <>
                      Se van a cambiar{' '}
                      <strong>
                        {summary.selected} de {summary.total}
                      </strong>{' '}
                      productos
                    </>
                  )}
                </p>
                {summary.belowCost > 0 && (
                  <p className="text-bad">
                    {summary.belowCost} {plural(summary.belowCost, 'queda', 'quedan')} a pérdida
                  </p>
                )}
                {summary.keepsPrice > 0 && (
                  <p>
                    {summary.keepsPrice} {plural(summary.keepsPrice, 'mantiene', 'mantienen')} su
                    precio
                  </p>
                )}
                {summary.selected === 0 && <p id="bulk-apply-hint">Tildá al menos un producto.</p>}
              </div>
              <Button
                large
                disabled={summary.selected === 0}
                aria-describedby={summary.selected === 0 ? 'bulk-apply-hint' : undefined}
                onClick={() => {
                  confirm.reset();
                  setServerLoss(null);
                  setConfirming(true);
                }}
              >
                Aplicar aumento a {summary.selected}{' '}
                {plural(summary.selected, 'producto', 'productos')}
              </Button>
            </div>
          )}
        </section>
      )}

      {confirming && preview && summary && (
        <ConfirmDialog
          title={`¿Aplicar un aumento de ${percentText(preview.percent)} ${TARGET_ON_LABELS[preview.target]} a ${summary.selected} ${plural(summary.selected, 'producto', 'productos')} de ${scopeLabel(preview)}?`}
          confirmLabel={lossItems.length > 0 ? 'Aplicar igual, a pérdida' : 'Aplicar aumento'}
          cancelLabel={lossItems.length > 0 ? 'Volver a la vista previa' : 'Cancelar'}
          danger={lossItems.length > 0}
          busy={confirm.isPending}
          error={confirm.isError && !belowCostList(confirm.error) ? confirm.error : undefined}
          onCancel={() => {
            setConfirming(false);
            setServerLoss(null);
            confirm.reset();
          }}
          onConfirm={() => confirm.mutate(lossItems.length > 0)}
        >
          {excludedCount > 0 && (
            <p>
              {excludedCount}{' '}
              {plural(
                excludedCount,
                'producto sin tildar no cambia',
                'productos sin tildar no cambian',
              )}
              .
            </p>
          )}
          {lossItems.length > 0 && (
            <>
              <p>
                <strong className="text-bad">
                  {lossItems.length}{' '}
                  {plural(lossItems.length, 'producto quedaría', 'productos quedarían')} a pérdida:
                </strong>{' '}
                el precio de venta queda por debajo de lo que cuesta.
              </p>
              <BelowCostList items={lossItems} />
              <p>Podés volver y destildarlos, o aplicar igual si es a propósito.</p>
            </>
          )}
          <p>
            Un aumento no se deshace. Si te equivocás, se corrige con otro aumento o precio por
            precio.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
