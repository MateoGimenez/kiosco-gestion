// Precios elegidos después de una compra (docs/api/precios.md 8.2, COM-06, H-76 a).
// La compra ya está guardada: acá solo se cambian los precios de venta, producto por producto.
// Orden de bloqueos: compra (FOR SHARE) → productos (FOR UPDATE, por id).
import type { Request } from 'express';
import {
  ERROR_CODES,
  isBelowCost,
  PurchasePriceUpdateResponseSchema,
  realMargin,
  type CostChange,
  type PurchasePriceUpdateRequest,
  type PurchasePriceUpdateResponse,
} from '@kiosco/shared';
import { auditContext, writeAudit } from '../../audit';
import type { AppContext } from '../../context';
import { AppError, parseResponse } from '../../errors';
import { Prisma } from '../../generated/client';
import { dec, isNumericOverflow, money, type Tx } from '../../lib/db';
import { belowCostError } from '../pricing/below-cost';
import { getRoundingStep } from '../settings/settings.service';
import { costChangesOf, PURCHASE_INCLUDE, withLaterCostChanges } from './purchases.mapper';

const TX_OPTIONS = { timeout: 10_000, maxWait: 5_000 } as const;

interface LockedProduct {
  id: number;
  name: string;
  salePrice: string;
  netCostPrice: string;
  costPrice: string;
  vatRatePercent: string;
  marginPercent: string | null;
}

/** Bloquea (y lee) los productos, en orden de id (como `/pricing`). */
async function lockProducts(tx: Tx, ids: number[]): Promise<Map<number, LockedProduct>> {
  const rows = await tx.$queryRaw<
    {
      id: number;
      name: string;
      sale_price: string;
      net_cost_price: string;
      cost_price: string;
      vat_rate_percent: string;
      margin_percent: string | null;
    }[]
  >`
    SELECT id, name, sale_price::text AS sale_price, net_cost_price::text AS net_cost_price,
           cost_price::text AS cost_price, vat_rate_percent::text AS vat_rate_percent,
           margin_percent::text AS margin_percent
    FROM products WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        salePrice: r.sale_price,
        netCostPrice: r.net_cost_price,
        costPrice: r.cost_price,
        vatRatePercent: r.vat_rate_percent,
        marginPercent: r.margin_percent,
      },
    ]),
  );
}

const loadPurchase = async (db: Tx, id: number) =>
  withLaterCostChanges(
    db,
    await db.purchase.findUnique({ where: { id }, include: PURCHASE_INCLUDE }),
  );

export async function updatePurchasePrices(
  ctx: AppContext,
  req: Request,
  purchaseId: number,
  input: PurchasePriceUpdateRequest,
): Promise<PurchasePriceUpdateResponse> {
  const user = req.user!;
  const audit = auditContext(req);

  try {
    return await ctx.prisma.$transaction(async (tx) => {
      // Paso 2: la compra, con FOR SHARE (una anulación en curso, que la bloquea FOR UPDATE, se espera).
      const locked = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM purchases WHERE id = ${purchaseId} FOR SHARE`;
      if (!locked[0]) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'La compra no existe.');
      if (locked[0].status === 'VOIDED') {
        throw new AppError(
          409,
          ERROR_CODES.PURCHASE_ALREADY_VOIDED,
          'Esta compra está anulada: cambiá el precio desde Precios.',
        );
      }

      // Paso 3: cada producto tiene que estar en los `costChanges` de la compra.
      const step = await getRoundingStep(tx);
      const before = await loadPurchase(tx, purchaseId);
      const known = new Set(costChangesOf(before!, step).map((c) => c.productId));
      const unknown = input.items.map((i) => i.productId).filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new AppError(
          422,
          ERROR_CODES.PRODUCT_NOT_IN_COST_CHANGES,
          'Ese producto no cambió de costo en esta compra.',
          { productIds: [...unknown].sort((a, b) => a - b) },
        );
      }

      // Paso 4: bloquear los productos y volver a leer la compra (los valores de hoy, ya con el bloqueo).
      const productIds = input.items.map((i) => i.productId).sort((a, b) => a - b);
      const products = await lockProducts(tx, productIds);
      const purchase = (await loadPurchase(tx, purchaseId))!;
      const changes = new Map(costChangesOf(purchase, step).map((c) => [c.productId, c]));

      // Paso 5: el costo del producto sigue siendo el que dejó esta compra.
      const moved = input.items.filter((i) => !changes.get(i.productId)!.canUpdatePrice);
      if (moved.length > 0) {
        throw new AppError(
          409,
          ERROR_CODES.COST_CHANGED_SINCE_PURCHASE,
          'El costo de este producto cambió después de esta compra. Cambiá el precio desde Precios.',
          {
            items: moved.map((i) => ({
              productId: i.productId,
              netCostPrice: money(products.get(i.productId)!.netCostPrice),
              costPrice: money(products.get(i.productId)!.costPrice),
            })),
          },
        );
      }

      // Paso 6: el precio elegido de cada producto (el sugerido se calcula AHORA y se compara).
      const noSuggested = input.items.filter(
        (i) => i.mode === 'SUGGESTED' && changes.get(i.productId)!.suggestedPrice === null,
      );
      if (noSuggested.length > 0) {
        throw new AppError(
          422,
          ERROR_CODES.NO_SUGGESTED_PRICE,
          'Este producto no tiene precio sugerido (costo $ 0): escribí el precio.',
          { productIds: noSuggested.map((i) => i.productId) },
        );
      }
      const stale = input.items.filter(
        (i) =>
          i.mode === 'SUGGESTED' &&
          !dec(changes.get(i.productId)!.suggestedPrice!).eq(dec(i.salePrice)),
      );
      if (stale.length > 0) {
        throw new AppError(
          409,
          ERROR_CODES.SUGGESTED_PRICE_CHANGED,
          'El precio sugerido cambió. Revisalo y confirmá de nuevo.',
          {
            items: stale.map((i) => ({
              productId: i.productId,
              suggestedPrice: changes.get(i.productId)!.suggestedPrice,
            })),
          },
        );
      }
      const chosen = input.items.map((item) => {
        const product = products.get(item.productId)!;
        const price =
          item.mode === 'SUGGESTED'
            ? changes.get(item.productId)!.suggestedPrice!
            : money(item.salePrice);
        return { item, product, price, changed: !dec(price).eq(dec(product.salePrice)) };
      });

      // Paso 7: venta a pérdida en un precio que SE CAMBIA (un precio que queda igual no pide confirmar).
      const belowCost = chosen.filter(
        (c) =>
          c.changed &&
          isBelowCost(
            c.price,
            c.product.netCostPrice,
            c.product.costPrice,
            c.product.vatRatePercent,
          ),
      );
      if (belowCost.length > 0 && input.confirmBelowCost !== true) {
        throw belowCostError(
          belowCost.map((c) => ({
            productId: c.product.id,
            name: c.product.name,
            salePrice: c.price,
            netCostPrice: c.product.netCostPrice,
            costPrice: c.product.costPrice,
            vatRatePercent: c.product.vatRatePercent,
          })),
        );
      }

      // Paso 8: un UPDATE y un PriceChange por producto cuyo precio cambia (costo y margen quedan igual).
      const created = new Map<number, number>();
      for (const c of chosen.filter((x) => x.changed)) {
        await tx.$executeRaw`
          UPDATE products SET sale_price = ${c.price}::numeric, updated_at = CURRENT_TIMESTAMP
          WHERE id = ${c.product.id}`;
        const change = await tx.priceChange.create({
          data: {
            productId: c.product.id,
            source: 'PURCHASE',
            oldNetCostPrice: money(c.product.netCostPrice),
            newNetCostPrice: money(c.product.netCostPrice),
            oldCostPrice: money(c.product.costPrice),
            newCostPrice: money(c.product.costPrice),
            oldSalePrice: money(c.product.salePrice),
            newSalePrice: c.price,
            oldMarginPercent: c.product.marginPercent,
            newMarginPercent: c.product.marginPercent,
            purchaseId,
            userId: user.id,
          },
        });
        created.set(c.product.id, change.id);
      }

      // Paso 9: auditoría, solo si algo cambió.
      if (created.size > 0) {
        await writeAudit(tx, {
          userId: user.id,
          action: 'PURCHASE_PRICE_UPDATE',
          entityType: 'Purchase',
          entityId: purchaseId,
          details: {
            items: chosen
              .filter((c) => c.changed)
              .map((c) => ({
                productId: c.product.id,
                priceChangeId: created.get(c.product.id)!,
                mode: c.item.mode,
                before: money(c.product.salePrice),
                after: c.price,
              })),
            confirmedBelowCost: belowCost.length > 0,
          },
          channel: audit.channel,
          ipAddress: audit.ipAddress,
        });
      }

      const after = (await loadPurchase(tx, purchaseId))!;
      const costChanges: CostChange[] = costChangesOf(after, step);
      return parseResponse(PurchasePriceUpdateResponseSchema, {
        purchaseId,
        results: chosen.map((c) => {
          const margin = realMargin(c.price, c.product.netCostPrice, c.product.vatRatePercent);
          return {
            productId: c.product.id,
            productName: c.product.name,
            mode: c.item.mode,
            previousSalePrice: money(c.product.salePrice),
            salePrice: c.price,
            changed: c.changed,
            priceChangeId: created.get(c.product.id) ?? null,
            realMarginPercent: margin ? margin.toFixed(2) : null,
            isBelowCost: isBelowCost(
              c.price,
              c.product.netCostPrice,
              c.product.costPrice,
              c.product.vatRatePercent,
            ),
          };
        }),
        costChanges,
      });
    }, TX_OPTIONS);
  } catch (err) {
    if (isNumericOverflow(err)) {
      // MoneyInputSchema ya limita a 9 enteros: esto solo cubre un valor que igual no entre.
      throw new AppError(422, ERROR_CODES.VALIDATION_ERROR, 'El precio es demasiado grande.');
    }
    throw err;
  }
}
