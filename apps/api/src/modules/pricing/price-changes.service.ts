// Historial de precios y costos de un producto (docs/api/precios.md 9, PRE-06).
import {
  ERROR_CODES,
  PriceChangePageSchema,
  type Paginated,
  type PriceChangedField,
  type PriceChangeItem,
  type PriceChangeListQuery,
} from '@kiosco/shared';
import type { AppContext } from '../../context';
import { AppError, parseResponse } from '../../errors';
import type { Prisma } from '../../generated/client';
import { createdAtDayRange } from '../../lib/dates';
import { dec, money, pct } from '../../lib/db';

const INCLUDE = {
  user: { select: { id: true, fullName: true } },
  purchase: {
    select: { id: true, documentNumber: true, supplier: { select: { name: true } } },
  },
  bulkPriceUpdate: { select: { id: true, target: true, percent: true } },
} as const;
type Row = Prisma.PriceChangeGetPayload<{ include: typeof INCLUDE }>;

/** Qué cambió en la fila (la pantalla resalta solo eso). El margen propio `null` = hereda. */
function changedFieldsOf(r: Row): PriceChangedField[] {
  const fields: PriceChangedField[] = [];
  if (!dec(r.oldNetCostPrice).eq(dec(r.newNetCostPrice))) fields.push('NET_COST');
  if (!dec(r.oldCostPrice).eq(dec(r.newCostPrice))) fields.push('COST');
  if (!dec(r.oldSalePrice).eq(dec(r.newSalePrice))) fields.push('SALE_PRICE');
  const sameMargin =
    r.oldMarginPercent === null || r.newMarginPercent === null
      ? r.oldMarginPercent === null && r.newMarginPercent === null
      : dec(r.oldMarginPercent).eq(dec(r.newMarginPercent));
  if (!sameMargin) fields.push('MARGIN');
  return fields;
}

export function toPriceChangeItem(r: Row): PriceChangeItem {
  return {
    id: r.id,
    productId: r.productId,
    source: r.source,
    oldNetCostPrice: money(r.oldNetCostPrice),
    newNetCostPrice: money(r.newNetCostPrice),
    oldCostPrice: money(r.oldCostPrice),
    newCostPrice: money(r.newCostPrice),
    oldSalePrice: money(r.oldSalePrice),
    newSalePrice: money(r.newSalePrice),
    oldMarginPercent: r.oldMarginPercent === null ? null : pct(r.oldMarginPercent),
    newMarginPercent: r.newMarginPercent === null ? null : pct(r.newMarginPercent),
    changedFields: changedFieldsOf(r),
    purchase: r.purchase
      ? {
          id: r.purchase.id,
          supplierName: r.purchase.supplier.name,
          documentNumber: r.purchase.documentNumber,
        }
      : null,
    bulkPriceUpdate: r.bulkPriceUpdate
      ? {
          id: r.bulkPriceUpdate.id,
          target: r.bulkPriceUpdate.target,
          percent: pct(r.bulkPriceUpdate.percent),
        }
      : null,
    user: { id: r.user.id, fullName: r.user.fullName },
    createdAt: r.createdAt.toISOString(),
  };
}

export async function listPriceChanges(
  ctx: AppContext,
  productId: number,
  query: PriceChangeListQuery,
): Promise<Paginated<PriceChangeItem>> {
  const product = await ctx.prisma.product.findUnique({
    where: { id: productId },
    select: { id: true },
  });
  if (!product) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'El producto no existe.');
  const where: Prisma.PriceChangeWhereInput = {
    productId,
    ...(query.source ? { source: query.source } : {}),
    ...createdAtDayRange(query.from, query.to),
  };
  const [rows, total] = await Promise.all([
    ctx.prisma.priceChange.findMany({
      where,
      include: INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    ctx.prisma.priceChange.count({ where }),
  ]);
  return parseResponse(PriceChangePageSchema, {
    items: rows.map(toPriceChangeItem),
    page: query.page,
    pageSize: query.pageSize,
    total,
  });
}
