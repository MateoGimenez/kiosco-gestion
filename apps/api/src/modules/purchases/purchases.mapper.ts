// Arma las respuestas de compras (docs/api/compras.md, sección 3.3). Encargado y dueño reciben el
// mismo esquema. Nada sale de la base tal cual: `storedFileName` y `requestHash` nunca viajan.
import {
  CostChangeSchema,
  effectiveMargin,
  isBelowCost,
  netCostChangePercent,
  PurchaseSchema,
  realMargin,
  suggestedPrice,
  type CostChange,
  type Purchase,
} from '@kiosco/shared';
import { parseResponse } from '../../errors';
import { Prisma } from '../../generated/client';
import { dateToDateOnly } from '../../lib/dates';
import { dec, money, pct, qty, type Tx } from '../../lib/db';

export const PURCHASE_INCLUDE = {
  supplier: { select: { id: true, name: true } },
  user: { select: { id: true, fullName: true } },
  voidedBy: { select: { id: true, fullName: true } },
  items: {
    orderBy: { id: 'asc' },
    include: {
      product: {
        select: {
          name: true,
          saleUnit: true,
          salePrice: true,
          // Para el aviso de cambio de costo con precio sugerido (etapa 6, precios.md 8.1).
          netCostPrice: true,
          costPrice: true,
          vatRatePercent: true,
          marginPercent: true,
          subcategory: {
            select: { marginPercent: true, category: { select: { marginPercent: true } } },
          },
        },
      },
    },
  },
  attachments: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' },
    include: { uploadedBy: { select: { id: true, fullName: true } } },
  },
  // Filas PURCHASE de esta compra, por id: la PRIMERA de cada producto es el cambio de costo (el precio
  // al comprar) y las siguientes son decisiones de precio (precios.md 8.1).
  priceChanges: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      productId: true,
      oldSalePrice: true,
      newSalePrice: true,
      createdAt: true,
      user: { select: { id: true, fullName: true } },
    },
  },
  accountEntries: {
    where: { type: 'PAYMENT' },
    orderBy: { id: 'asc' },
    include: { cashMovement: { select: { id: true, cashSessionId: true } } },
  },
} satisfies Prisma.PurchaseInclude;

type PurchaseBase = Prisma.PurchaseGetPayload<{ include: typeof PURCHASE_INCLUDE }>;

/**
 * La compra con un dato extra: los productos cuyo costo (neto o final) volvió a cambiar DESPUÉS de la
 * fila de costo de esta compra. Sin esto, un costo que vuelve al mismo valor (A → aumento → B) se
 * confundiría con "sigue siendo el de esta compra".
 */
export type PurchaseRow = PurchaseBase & { laterCostChangeProductIds: Set<number> };

/** Suma a la compra leída los productos con un cambio de costo posterior (mismo `db`/transacción). */
export async function withLaterCostChanges(
  db: Tx,
  row: PurchaseBase | null,
): Promise<PurchaseRow | null> {
  if (!row) return null;
  // La primera fila de cada producto es la de costo de esta compra (ya vienen por id).
  const costRowByProduct = new Map<number, number>();
  for (const c of row.priceChanges)
    if (!costRowByProduct.has(c.productId)) costRowByProduct.set(c.productId, c.id);
  const later = new Set<number>();
  if (costRowByProduct.size > 0) {
    const pairs = [...costRowByProduct].map(([pid, cid]) => Prisma.sql`(${pid}::int, ${cid}::int)`);
    const found = await db.$queryRaw<{ product_id: number }[]>`
      SELECT DISTINCT pc.product_id
      FROM price_changes pc
      JOIN (VALUES ${Prisma.join(pairs)}) AS v(product_id, cost_row_id)
        ON v.product_id = pc.product_id AND pc.id > v.cost_row_id
      WHERE pc.old_net_cost_price <> pc.new_net_cost_price
         OR pc.old_cost_price <> pc.new_cost_price`;
    for (const f of found) later.add(f.product_id);
  }
  return { ...row, laterCostChangeProductIds: later };
}

export const attachmentUrl = (purchaseId: number, attachmentId: number) =>
  `/api/purchases/${purchaseId}/attachments/${attachmentId}`;

/** IVA por alícuota, de la más alta a la más baja, sobre lo guardado (las líneas). */
function vatBreakdownOf(row: PurchaseRow) {
  const byRate = new Map<string, ReturnType<typeof dec>>();
  for (const it of row.items) {
    const key = pct(it.vatRatePercent);
    byRate.set(key, (byRate.get(key) ?? dec('0')).plus(dec(it.lineNetTotal)));
  }
  return [...byRate.entries()]
    .sort((a, b) => dec(b[0]).comparedTo(dec(a[0])))
    .map(([rate, net]) => ({
      vatRatePercent: rate,
      netAmount: net.toFixed(2),
      vatAmount: net.times(dec(rate)).div(100).toDecimalPlaces(2).toFixed(2),
    }));
}

export function toPurchase(row: PurchaseRow, roundingStep: string): Purchase {
  return parseResponse(PurchaseSchema, {
    id: row.id,
    status: row.status,
    supplier: { id: row.supplier.id, name: row.supplier.name },
    documentType: row.documentType,
    documentNumber: row.documentNumber,
    documentDate: dateToDateOnly(row.documentDate),
    netTotal: money(row.netTotal),
    vatTotal: money(row.vatTotal),
    vatBreakdown: vatBreakdownOf(row),
    otherChargesAmount: money(row.otherChargesAmount),
    total: money(row.total),
    notes: row.notes,
    user: { id: row.user.id, fullName: row.user.fullName },
    createdAt: row.createdAt.toISOString(),
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
    voidedBy: row.voidedBy ? { id: row.voidedBy.id, fullName: row.voidedBy.fullName } : null,
    voidReason: row.voidReason,
    items: row.items.map((it) => ({
      id: it.id,
      productId: it.productId,
      productName: it.product.name,
      saleUnit: it.product.saleUnit,
      quantityMode: it.quantityMode,
      packCount: it.packCount === null ? null : qty(it.packCount),
      unitsPerPack: it.unitsPerPack === null ? null : qty(it.unitsPerPack),
      packNetCost: it.packNetCost === null ? null : money(it.packNetCost),
      quantity: qty(it.quantity),
      unitNetCost: money(it.unitNetCost),
      vatRatePercent: pct(it.vatRatePercent),
      unitCost: money(it.unitCost),
      lineNetTotal: money(it.lineNetTotal),
      lineTotal: money(it.lineTotal),
      previousNetCostPrice: money(it.previousNetCostPrice),
      previousCostPrice: money(it.previousCostPrice),
    })),
    attachments: row.attachments.map((a) => ({
      id: a.id,
      purchaseId: a.purchaseId,
      originalFileName: a.originalFileName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      uploadedBy: { id: a.uploadedBy.id, fullName: a.uploadedBy.fullName },
      createdAt: a.createdAt.toISOString(),
      url: attachmentUrl(a.purchaseId, a.id),
    })),
    costChanges: costChangesOf(row, roundingStep),
    payNowPayments: row.accountEntries.map((e) => ({
      entryId: e.id,
      // Positivo: lo pagado (en la cuenta corriente se guarda negativo).
      amount: dec(e.amount).neg().toFixed(2),
      source: e.paymentSource,
      reference: e.reference,
      entryDate: dateToDateOnly(e.entryDate),
      cashMovement: e.cashMovement
        ? { id: e.cashMovement.id, cashSessionId: e.cashMovement.cashSessionId }
        : null,
    })),
  });
}

/**
 * ¿Se puede volver a cambiar el precio de un producto cuya decisión ya se guardó?
 * PENDIENTE DE CONFIRMAR POR EL DUEÑO: el contrato (precios.md 8 y 14.4) dice que sí, mientras el costo
 * siga siendo el de la compra. Si decide que no, se cambia SOLO esta constante (hará falta además un
 * motivo nuevo en `cannotUpdateReason`, que hoy no existe en el contrato).
 */
export const ALLOW_PRICE_REDECISION = true;

/**
 * Cambios de costo de la compra, armados desde lo guardado (así un reintento da lo mismo): el costo
 * que tenía el producto ANTES (`previous*` de sus líneas) contra el que quedó (la última línea con
 * costo > 0, H-63 y H-64). Solo los productos cuyo costo neto o final cambió. Desde la etapa 6 suma
 * el precio sugerido y los datos para decidir el precio, calculados "ahora" (precios.md 8.1).
 */
export function costChangesOf(row: PurchaseRow, roundingStep: string): CostChange[] {
  const byProduct = new Map<number, PurchaseRow['items']>();
  for (const it of row.items)
    byProduct.set(it.productId, [...(byProduct.get(it.productId) ?? []), it]);
  const changes: CostChange[] = [];
  for (const [productId, items] of byProduct) {
    const first = items[0]!;
    const last = [...items].reverse().find((it) => dec(it.unitNetCost).gt(0));
    if (!last) continue;
    const sameNet = dec(last.unitNetCost).eq(dec(first.previousNetCostPrice));
    const sameFinal = dec(last.unitCost).eq(dec(first.previousCostPrice));
    if (sameNet && sameFinal) continue;
    const percent = netCostChangePercent(
      first.previousNetCostPrice.toString(),
      last.unitNetCost.toString(),
    );
    const product = first.product;
    // Filas de esta compra para este producto (ya vienen por id): la primera es el costo, las demás
    // son decisiones de precio y la última es la que vale.
    const rows = row.priceChanges.filter((c) => c.productId === productId);
    const costRow = rows[0];
    const decision = rows.length > 1 ? rows[rows.length - 1]! : null;
    const margin = effectiveMargin(
      product.marginPercent,
      product.subcategory.marginPercent,
      product.subcategory.category.marginPercent,
    );
    const newNet = dec(last.unitNetCost);
    const suggested = newNet.isZero()
      ? null
      : suggestedPrice(newNet, margin.percent, dec(product.vatRatePercent), roundingStep);
    const current = dec(product.salePrice);
    const real = newNet.isZero() ? null : realMargin(current, newNet, dec(product.vatRatePercent));
    const voided = row.status === 'VOIDED';
    // El costo sigue siendo el de la compra: mismo valor Y sin ningún cambio de costo posterior.
    const costStillTheirs =
      dec(product.netCostPrice).eq(newNet) &&
      dec(product.costPrice).eq(dec(last.unitCost)) &&
      !row.laterCostChangeProductIds.has(productId);
    const reason = voided ? 'PURCHASE_VOIDED' : !costStillTheirs ? 'COST_CHANGED_SINCE' : null;
    changes.push(
      parseResponse(CostChangeSchema, {
        productId,
        productName: product.name,
        previousNetCostPrice: money(first.previousNetCostPrice),
        newNetCostPrice: money(last.unitNetCost),
        previousCostPrice: money(first.previousCostPrice),
        newCostPrice: money(last.unitCost),
        netCostChangePercent: percent ? percent.toFixed(2) : null,
        // Lo guardado al comprar (primera fila); sin PriceChange (no debería pasar), el actual.
        salePrice: money(costRow?.newSalePrice ?? product.salePrice),
        vatRatePercent: pct(product.vatRatePercent),
        effectiveMarginPercent: margin.percent.toFixed(2),
        marginSource: margin.source,
        priceRoundingStep: money(roundingStep),
        suggestedPrice: suggested ? suggested.toFixed(2) : null,
        currentSalePrice: money(product.salePrice),
        realMarginPercent: real ? real.toFixed(2) : null,
        isBelowCost: isBelowCost(current, newNet, dec(last.unitCost), dec(product.vatRatePercent)),
        matchesSuggestedPrice: suggested !== null && suggested.eq(current),
        canUpdatePrice: reason === null && (decision === null || ALLOW_PRICE_REDECISION),
        cannotUpdateReason: reason,
        priceUpdate: decision
          ? {
              priceChangeId: decision.id,
              previousSalePrice: money(decision.oldSalePrice),
              salePrice: money(decision.newSalePrice),
              user: { id: decision.user.id, fullName: decision.user.fullName },
              createdAt: decision.createdAt.toISOString(),
            }
          : null,
      }),
    );
  }
  return changes;
}
