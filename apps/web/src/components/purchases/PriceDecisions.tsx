// Precios después de una compra (COM-06, H-76 a; docs/api/precios.md 8 y 14.3 y 14.4).
// La compra ya está guardada: acá se elige, por cada producto con costo nuevo, usar el precio
// sugerido, escribir otro o dejar el que estaba. Si no se elige nada, el precio queda como está.
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Decimal, formatMoneyWithCents, formatPercent, type CostChange } from '@kiosco/shared';
import { ApiError } from '../../lib/api';
import { keys } from '../../lib/catalog/api';
import { formatPrice, liveRealMargin } from '../../lib/catalog/pricing';
import { formatDateTime } from '../../lib/format';
import { pricingKeys } from '../../lib/pricing/api';
import { belowCostList } from '../../lib/pricing/belowCostList';
import { signedPercent } from '../../lib/pricing/labels';
import {
  KEEP_DRAFT,
  changedSuggestions,
  effectiveSuggested,
  planRow,
  priceIsBelowCost,
  type PriceChoice,
  type PriceDraft,
} from '../../lib/pricing/purchasePrices';
import type { BelowCostItem } from '../../lib/pricing/types';
import { purchaseKeys, purchasesApi } from '../../lib/purchases/api';
import { Badge } from '../Badge';
import { Button } from '../Button';
import { ConfirmDialog } from '../ConfirmDialog';
import { ErrorMessage } from '../ErrorMessage';
import { Notice } from '../Notice';
import { TextField } from '../TextField';
import { BelowCostList } from '../pricing/BelowCostList';

interface PriceDecisionsProps {
  purchaseId: number;
  costChanges: readonly CostChange[];
  /** Se llama con los cambios de costo ya actualizados (con la decisión guardada). */
  onUpdated: (costChanges: CostChange[]) => void;
  /** Pide los datos de la compra de nuevo (por ejemplo, si el costo cambió mientras tanto). */
  onRefresh: () => void;
  /** Solo en el aviso de después de guardar: cerrarlo sin decidir. */
  onClose?: () => void;
}

const REASON_TEXT = {
  PURCHASE_VOIDED: 'Compra anulada: el precio no se cambia desde acá.',
  COST_CHANGED_SINCE: 'El costo cambió después de esta compra.',
} as const;

type SaveInput = { confirmBelowCost: boolean };

export function PriceDecisions({
  purchaseId,
  costChanges,
  onUpdated,
  onRefresh,
  onClose,
}: PriceDecisionsProps) {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<number, PriceDraft>>({});
  // Sugeridos que el servidor avisó que cambiaron mientras se miraba el aviso.
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [loss, setLoss] = useState<BelowCostItem[] | null>(null);

  const draftOf = (productId: number): PriceDraft => drafts[productId] ?? KEEP_DRAFT;
  const plans = costChanges.map((change) => ({
    change,
    plan: planRow(change, draftOf(change.productId), overrides),
  }));
  const items = plans.flatMap(({ plan }) => (plan.item ? [plan.item] : []));
  const hasError = plans.some(({ plan }) => plan.error);
  const anyEditable = costChanges.some((c) => c.canUpdatePrice);
  const suggestable = costChanges.filter(
    (c) =>
      c.canUpdatePrice &&
      effectiveSuggested(c, overrides) !== null &&
      !new Decimal(effectiveSuggested(c, overrides)!).eq(c.currentSalePrice),
  );

  function setDraft(productId: number, draft: PriceDraft) {
    setDrafts((current) => ({ ...current, [productId]: draft }));
    setNotice(null);
  }

  const save = useMutation({
    mutationFn: ({ confirmBelowCost }: SaveInput) =>
      purchasesApi.updatePrices(purchaseId, {
        items,
        ...(confirmBelowCost ? { confirmBelowCost: true } : {}),
      }),
    onSuccess: async (data) => {
      const changed = data.results.filter((r) => r.changed).length;
      setLoss(null);
      setOverrides({});
      setDrafts((current) => {
        const next = { ...current };
        for (const r of data.results) delete next[r.productId];
        return next;
      });
      setNotice({
        tone: 'success',
        text:
          changed === 0
            ? 'No hubo cambios: los precios ya estaban así.'
            : `Listo: se ${changed === 1 ? 'cambió 1 precio' : `cambiaron ${changed} precios`}. Cada cambio queda en el historial del producto.`,
      });
      onUpdated(data.costChanges);
      await queryClient.invalidateQueries({ queryKey: keys.products });
      await queryClient.invalidateQueries({ queryKey: ['pricing'] });
      await queryClient.invalidateQueries({ queryKey: pricingKeys.historyAll });
      // La compra abierta ya se actualizó con la respuesta (onUpdated); las demás, en caché, se refrescan.
      await queryClient.invalidateQueries({ queryKey: purchaseKeys.all, refetchType: 'inactive' });
    },
    onError: (error) => {
      const list = belowCostList(error);
      if (list) {
        setLoss(list);
        return;
      }
      setLoss(null);
      const suggestions = changedSuggestions(error);
      if (suggestions) {
        setOverrides((current) => ({ ...current, ...suggestions }));
        setNotice({
          tone: 'warning',
          text: 'El precio sugerido cambió mientras mirabas esta pantalla. Revisalo y guardá de nuevo.',
        });
        return;
      }
      if (
        error instanceof ApiError &&
        (error.code === 'COST_CHANGED_SINCE_PURCHASE' || error.code === 'PURCHASE_ALREADY_VOIDED')
      ) {
        onRefresh();
      }
    },
  });

  function applyAllSuggested() {
    setDrafts((current) => {
      const next = { ...current };
      for (const c of suggestable) next[c.productId] = { choice: 'SUGGESTED', manualText: '' };
      return next;
    });
    setNotice(null);
  }

  const count = costChanges.length;
  return (
    <section className="panel panel--wide decisions" aria-labelledby="cost-title">
      <h2 id="cost-title">Cambios de costo</h2>
      {count === 0 ? (
        <p>El costo de ningún producto cambió con esta compra.</p>
      ) : (
        <>
          <p>
            Cambió el costo de {count} {count === 1 ? 'producto' : 'productos'}. El precio de venta
            no cambia solo: elegí qué hacer con cada uno. Si no elegís nada, los precios quedan como
            están.
          </p>
          {notice && <Notice variant={notice.tone}>{notice.text}</Notice>}
          {save.isError && !loss && !changedSuggestions(save.error) && (
            <ErrorMessage title="No se pudieron guardar los precios" error={save.error} />
          )}
          <ul className="decisions__list" aria-label="Productos con costo nuevo">
            {plans.map(({ change, plan }) => (
              <DecisionRow
                key={change.productId}
                change={change}
                draft={draftOf(change.productId)}
                suggested={effectiveSuggested(change, overrides)}
                suggestedChanged={overrides[change.productId] !== undefined}
                newPrice={plan.newPrice}
                error={plan.error}
                onChange={(draft) => setDraft(change.productId, draft)}
              />
            ))}
          </ul>
          {anyEditable && (
            <div className="decisions__actions">
              <Button
                variant="secondary"
                disabled={suggestable.length === 0}
                onClick={applyAllSuggested}
              >
                Usar todos los sugeridos
              </Button>
              <Button
                large
                loading={save.isPending}
                disabled={items.length === 0 || hasError}
                onClick={() => save.mutate({ confirmBelowCost: false })}
              >
                {items.length === 0
                  ? 'Guardar precios'
                  : `Guardar ${items.length} ${items.length === 1 ? 'precio' : 'precios'}`}
              </Button>
              {onClose && (
                <Button variant="secondary" onClick={onClose}>
                  Cerrar sin cambiar precios
                </Button>
              )}
            </div>
          )}
          {onClose && (
            <p className="page__note">
              Podés decidir los precios después desde el detalle de la compra.
            </p>
          )}
        </>
      )}
      {loss && (
        <ConfirmDialog
          title="Hay precios que quedan a pérdida"
          confirmLabel="Guardar igual, a pérdida"
          cancelLabel="Revisar precios"
          danger
          busy={save.isPending}
          error={save.isError && !belowCostList(save.error) ? save.error : undefined}
          onCancel={() => {
            setLoss(null);
            save.reset();
          }}
          onConfirm={() => save.mutate({ confirmBelowCost: true })}
        >
          <p>
            Con el costo nuevo,{' '}
            {loss.length === 1 ? 'este producto se vendería' : 'estos productos se venderían'} por
            debajo de lo que cuesta:
          </p>
          <BelowCostList items={loss} />
          <p>Si es a propósito, guardalo igual; si no, revisá los precios.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

interface RowProps {
  change: CostChange;
  draft: PriceDraft;
  suggested: string | null;
  suggestedChanged: boolean;
  newPrice: Decimal | null;
  error: string | undefined;
  onChange: (draft: PriceDraft) => void;
}

function DecisionRow({
  change,
  draft,
  suggested,
  suggestedChanged,
  newPrice,
  error,
  onChange,
}: RowProps) {
  const name = `price-choice-${change.productId}`;
  const netCost = new Decimal(change.newNetCostPrice);
  const matches = suggested !== null && new Decimal(suggested).eq(change.currentSalePrice);
  // Si el costo cambió después de la compra, el margen y la pérdida vienen calculados con el costo
  // de esa compra, no con el de hoy: no se muestran como si fueran de hoy (docs/api/precios.md 8.1).
  const stale = change.cannotUpdateReason === 'COST_CHANGED_SINCE';
  const loss = change.isBelowCost && !stale;
  const choose = (choice: PriceChoice) => onChange({ ...draft, choice });
  const previewMargin =
    newPrice !== null && draft.choice !== 'KEEP'
      ? liveRealMargin(newPrice, netCost, change.vatRatePercent)
      : null;
  const previewLoss = newPrice !== null && priceIsBelowCost(change, newPrice);

  return (
    <li className={`decision${loss ? ' is-loss' : ''}`}>
      <div className="decision__head">
        <Link to={`/pricing/${change.productId}`} className="decision__name">
          {change.productName}
        </Link>
        {loss && <Badge tone="bad">A pérdida</Badge>}
      </div>
      <dl className="decision__facts">
        <div>
          <dt>Costo sin IVA</dt>
          <dd>
            {formatMoneyWithCents(change.previousNetCostPrice)} →{' '}
            <strong>{formatMoneyWithCents(change.newNetCostPrice)}</strong>
            <span className="decision__aside">
              {change.netCostChangePercent === null
                ? 'Antes no tenía costo'
                : signedPercent(change.netCostChangePercent)}
            </span>
          </dd>
        </div>
        <div>
          <dt>Precio actual</dt>
          <dd>
            <strong>{formatPrice(change.currentSalePrice)}</strong>
          </dd>
        </div>
        <div>
          <dt>Precio sugerido</dt>
          <dd>
            {suggested === null ? (
              'Sin sugerido (costo $ 0)'
            ) : (
              <>
                <strong>{formatPrice(suggested)}</strong>
                {matches && <span className="decision__aside">Ya es el precio actual</span>}
                {suggestedChanged && <span className="decision__aside">Cambió: es el nuevo</span>}
              </>
            )}
          </dd>
        </div>
        {!stale && (
          <div>
            <dt>Margen real hoy</dt>
            <dd className={loss ? 'text-bad' : undefined}>
              {change.realMarginPercent === null ? '—' : formatPercent(change.realMarginPercent)}
              {loss && (
                <span className="decision__aside text-bad">El precio actual no cubre el costo</span>
              )}
            </dd>
          </div>
        )}
      </dl>

      {change.canUpdatePrice ? (
        <fieldset className="decision__choice">
          <legend className="sr-only">Qué hacer con el precio de {change.productName}</legend>
          <div className="segmented">
            <label
              className={`segmented__item${draft.choice === 'SUGGESTED' ? ' is-on' : ''}${suggested === null || matches ? ' is-disabled' : ''}`}
            >
              <input
                type="radio"
                name={name}
                checked={draft.choice === 'SUGGESTED'}
                disabled={suggested === null || matches}
                onChange={() => choose('SUGGESTED')}
              />
              Usar el sugerido{' '}
              {suggested !== null && <span className="nowrap">({formatPrice(suggested)})</span>}
            </label>
            <label className={`segmented__item${draft.choice === 'MANUAL' ? ' is-on' : ''}`}>
              <input
                type="radio"
                name={name}
                checked={draft.choice === 'MANUAL'}
                onChange={() => choose('MANUAL')}
              />
              Otro precio
            </label>
            <label className={`segmented__item${draft.choice === 'KEEP' ? ' is-on' : ''}`}>
              <input
                type="radio"
                name={name}
                checked={draft.choice === 'KEEP'}
                onChange={() => choose('KEEP')}
              />
              Dejar igual
            </label>
          </div>
          {draft.choice === 'MANUAL' && (
            <TextField
              label={`Precio de venta de ${change.productName}`}
              inputMode="decimal"
              autoComplete="off"
              value={draft.manualText}
              error={error}
              onChange={(e) => onChange({ ...draft, manualText: e.target.value })}
            />
          )}
          {draft.choice !== 'KEEP' && previewMargin !== null && (
            <p className={previewLoss ? 'text-bad' : 'page__sub'} aria-live="polite">
              {previewLoss ? 'A pérdida. ' : ''}Margen real con este precio:{' '}
              {formatPercent(previewMargin)}
            </p>
          )}
        </fieldset>
      ) : (
        <p className="decision__readonly">
          {change.cannotUpdateReason
            ? REASON_TEXT[change.cannotUpdateReason]
            : 'No se puede cambiar el precio desde acá.'}{' '}
          {change.cannotUpdateReason === 'COST_CHANGED_SINCE' && (
            <>
              Cambiá el precio desde <Link to={`/pricing/${change.productId}`}>Precios</Link>.
            </>
          )}
        </p>
      )}

      {change.priceUpdate && (
        <p className="decision__done">
          Precio cambiado a <strong>{formatPrice(change.priceUpdate.salePrice)}</strong> por{' '}
          {change.priceUpdate.user.fullName} el {formatDateTime(change.priceUpdate.createdAt)}.
        </p>
      )}
    </li>
  );
}
