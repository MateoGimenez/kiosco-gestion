// Aumentos masivos de precios (docs/api/precios.md secciones 4 a 7, ADR 007).
// Vista previa: solo lectura, sin bloquear ni auditar. Confirmación: UNA transacción que vuelve a
// calcular todo con los productos bloqueados, compara la huella y recién ahí guarda.
import type { Request } from 'express';
import {
  BulkPricePreviewSchema,
  BulkPriceUpdateDetailSchema,
  BulkPriceUpdatePageSchema,
  calculateBulkPriceItem,
  CreateBulkPriceUpdateResponseSchema,
  effectiveMargin,
  ERROR_CODES,
  MAX_BULK_PRICE_PRODUCTS,
  toDecimal,
  type BulkPriceItemChanged,
  type BulkPriceSkipReason,
  type BulkPricePreview,
  type BulkPricePreviewQuery,
  type BulkPriceUpdateDetail,
  type BulkPriceUpdateListQuery,
  type CreateBulkPriceUpdateRequest,
  type CreateBulkPriceUpdateResponse,
  type MarginSource,
  type Paginated,
  type BulkPriceUpdateListItem,
} from '@kiosco/shared';
import { auditContext, writeAudit } from '../../audit';
import type { AppContext } from '../../context';
import { AppError, parseResponse } from '../../errors';
import { Prisma } from '../../generated/client';
import { createdAtDayRange } from '../../lib/dates';
import {
  compareByName,
  dec,
  isNumericOverflow,
  isUniqueViolation,
  money,
  pct,
  type Tx,
} from '../../lib/db';
import { getRoundingStep } from '../settings/settings.service';
import { belowCostError } from './below-cost';
import { computePreviewHash, hashBulkRequest } from './preview-hash';

/** Hasta 2000 productos hacen un UPDATE grande y un createMany: más margen que los 5 s por defecto. */
const TX_OPTIONS = { timeout: 30_000, maxWait: 5_000 } as const;
/** Lo que entra en 9 enteros (el mismo tope que los importes que escribe una persona). */
const MAX_NEW_AMOUNT = toDecimal('1000000000');

/** Topes del aumento. Objeto para que un test pueda bajar el de productos sin crear 2000 filas. */
export const bulkPriceLimits = { maxProducts: MAX_BULK_PRICE_PRODUCTS };

// --- Alcance -------------------------------------------------------------------------------------

type Selection = BulkPricePreviewQuery | CreateBulkPriceUpdateRequest;

interface ScopeIds {
  supplierId: number | null;
  categoryId: number | null;
  subcategoryId: number | null;
}

const scopeIds = (sel: Selection): ScopeIds =>
  sel.scope === 'SUPPLIER'
    ? { supplierId: sel.supplierId, categoryId: null, subcategoryId: null }
    : { supplierId: null, categoryId: sel.categoryId, subcategoryId: sel.subcategoryId ?? null };

interface ScopeRefs {
  supplier: { id: number; name: string; isActive: boolean } | null;
  category: { id: number; name: string } | null;
  subcategory: { id: number; name: string } | null;
}

/** Paso 2 de la vista previa y paso 3 de la confirmación: el proveedor, la categoría y la subcategoría existen. */
async function loadRefs(db: Tx, ids: ScopeIds): Promise<ScopeRefs> {
  const refs: ScopeRefs = { supplier: null, category: null, subcategory: null };
  if (ids.supplierId !== null) {
    refs.supplier = await db.supplier.findUnique({
      where: { id: ids.supplierId },
      select: { id: true, name: true, isActive: true },
    });
    if (!refs.supplier)
      throw new AppError(422, ERROR_CODES.SUPPLIER_NOT_FOUND, 'El proveedor no existe.');
  }
  if (ids.categoryId !== null) {
    refs.category = await db.category.findUnique({
      where: { id: ids.categoryId },
      select: { id: true, name: true },
    });
    if (!refs.category)
      throw new AppError(422, ERROR_CODES.CATEGORY_NOT_FOUND, 'La categoría no existe.');
  }
  if (ids.subcategoryId !== null) {
    const sub = await db.subcategory.findUnique({
      where: { id: ids.subcategoryId },
      select: { id: true, name: true, categoryId: true },
    });
    if (!sub)
      throw new AppError(422, ERROR_CODES.SUBCATEGORY_NOT_FOUND, 'La subcategoría no existe.');
    if (sub.categoryId !== ids.categoryId)
      throw new AppError(
        422,
        ERROR_CODES.SUBCATEGORY_NOT_IN_CATEGORY,
        'La subcategoría no es de esa categoría.',
      );
    refs.subcategory = { id: sub.id, name: sub.name };
  }
  return refs;
}

interface ScopeRow {
  id: number;
  name: string;
  barcode: string | null;
  saleUnit: 'UNIT' | 'KG';
  salePrice: string;
  netCostPrice: string;
  costPrice: string;
  vatRatePercent: string;
  /** Margen PROPIO del producto (null = hereda). */
  marginPercent: string | null;
  subcategory: { id: number; name: string };
  category: { id: number; name: string };
  supplier: { id: number; name: string } | null;
  margin: { percent: string; source: MarginSource };
}

/**
 * Productos que entran (4.3): solo activos y nunca "Varios". Con `lock`, bloquea las filas de
 * `products` en orden de id (`FOR NO KEY UPDATE OF p`, el mismo tipo y orden que la compra).
 */
async function readScope(
  db: Tx,
  sel: Selection,
  ids: ScopeIds,
  lock: boolean,
): Promise<ScopeRow[]> {
  const where =
    sel.scope === 'SUPPLIER'
      ? Prisma.sql`p.default_supplier_id = ${ids.supplierId}`
      : ids.subcategoryId === null
        ? Prisma.sql`s.category_id = ${ids.categoryId}`
        : Prisma.sql`s.category_id = ${ids.categoryId} AND p.subcategory_id = ${ids.subcategoryId}`;
  const rows = await db.$queryRaw<
    {
      id: number;
      name: string;
      barcode: string | null;
      sale_unit: 'UNIT' | 'KG';
      sale_price: string;
      net_cost_price: string;
      cost_price: string;
      vat_rate_percent: string;
      margin_percent: string | null;
      sub_id: number;
      sub_name: string;
      sub_margin: string | null;
      cat_id: number;
      cat_name: string;
      cat_margin: string;
      sup_id: number | null;
      sup_name: string | null;
    }[]
  >`
    SELECT p.id, p.name, p.barcode, p.sale_unit::text AS sale_unit,
           p.sale_price::text AS sale_price, p.net_cost_price::text AS net_cost_price,
           p.cost_price::text AS cost_price, p.vat_rate_percent::text AS vat_rate_percent,
           p.margin_percent::text AS margin_percent,
           s.id AS sub_id, s.name AS sub_name, s.margin_percent::text AS sub_margin,
           c.id AS cat_id, c.name AS cat_name, c.margin_percent::text AS cat_margin,
           sup.id AS sup_id, sup.name AS sup_name
    FROM products p
    JOIN subcategories s ON s.id = p.subcategory_id
    JOIN categories c ON c.id = s.category_id
    LEFT JOIN suppliers sup ON sup.id = p.default_supplier_id
    WHERE p.is_active AND NOT p.is_miscellaneous AND ${where}
    ORDER BY p.id
    LIMIT ${bulkPriceLimits.maxProducts + 1}
    ${lock ? Prisma.sql`FOR NO KEY UPDATE OF p` : Prisma.empty}`;
  // Tope: se leyó (y bloqueó) a lo sumo max+1 filas, así un alcance enorme no se carga entero.
  if (rows.length > bulkPriceLimits.maxProducts) {
    throw new AppError(
      422,
      ERROR_CODES.BULK_UPDATE_TOO_MANY_PRODUCTS,
      `Son más de ${bulkPriceLimits.maxProducts} productos: elegí una categoría, subcategoría o proveedor más chico.`,
      { max: bulkPriceLimits.maxProducts },
    );
  }
  return rows.map((r) => {
    const m = effectiveMargin(r.margin_percent, r.sub_margin, r.cat_margin);
    return {
      id: r.id,
      name: r.name,
      barcode: r.barcode,
      saleUnit: r.sale_unit,
      salePrice: r.sale_price,
      netCostPrice: r.net_cost_price,
      costPrice: r.cost_price,
      vatRatePercent: r.vat_rate_percent,
      marginPercent: r.margin_percent,
      subcategory: { id: r.sub_id, name: r.sub_name },
      category: { id: r.cat_id, name: r.cat_name },
      supplier: r.sup_id === null ? null : { id: r.sup_id, name: r.sup_name ?? '' },
      margin: { percent: m.percent.toFixed(2), source: m.source },
    };
  });
}

// --- Cálculo (vista previa y confirmación usan lo mismo) -------------------------------------------

interface Evaluated {
  items: { row: ScopeRow; calc: BulkPriceItemChanged }[];
  skipped: { row: ScopeRow; reason: BulkPriceSkipReason }[];
  previewHash: string;
}

/** Cuenta, calcula producto por producto (shared) y arma la huella del alcance COMPLETO. */
function evaluate(sel: Selection, ids: ScopeIds, rows: ScopeRow[], step: string): Evaluated {
  const items: Evaluated['items'] = [];
  const skipped: Evaluated['skipped'] = [];
  for (const row of rows) {
    const calc = calculateBulkPriceItem({
      target: sel.target,
      percent: sel.percent,
      netCostPrice: row.netCostPrice,
      costPrice: row.costPrice,
      salePrice: row.salePrice,
      vatRatePercent: row.vatRatePercent,
      effectiveMarginPercent: row.margin.percent,
      priceRoundingStep: step,
    });
    if (calc.skipReason !== null) skipped.push({ row, reason: calc.skipReason });
    else items.push({ row, calc });
  }
  const tooBig = items
    .filter(({ calc }) =>
      [calc.after.netCostPrice, calc.after.costPrice, calc.after.salePrice].some((v) =>
        v.gte(MAX_NEW_AMOUNT),
      ),
    )
    .map(({ row }) => row.id);
  if (tooBig.length > 0) {
    throw new AppError(
      422,
      ERROR_CODES.BULK_UPDATE_AMOUNT_OUT_OF_RANGE,
      'Un precio o costo nuevo es demasiado grande. Revisá el porcentaje.',
      { productIds: tooBig },
    );
  }
  const previewHash = computePreviewHash({
    scope: sel.scope,
    ...ids,
    target: sel.target,
    percent: sel.percent,
    priceRoundingStep: step,
    items: items.map(({ row, calc }) => ({
      productId: row.id,
      beforeNetCostPrice: row.netCostPrice,
      beforeCostPrice: row.costPrice,
      beforeSalePrice: row.salePrice,
      marginPercent: row.margin.percent,
      vatRatePercent: row.vatRatePercent,
      afterNetCostPrice: calc.after.netCostPrice.toString(),
      afterCostPrice: calc.after.costPrice.toString(),
      afterSalePrice: calc.after.salePrice.toString(),
    })),
    skipped: skipped.map(({ row, reason }) => ({ productId: row.id, reason })),
  });
  return { items, skipped, previewHash };
}

const snap = (v: { netCostPrice: string; costPrice: string; salePrice: string }) => ({
  netCostPrice: money(v.netCostPrice),
  costPrice: money(v.costPrice),
  salePrice: money(v.salePrice),
});

// --- Vista previa (5) ------------------------------------------------------------------------------

export async function previewBulkPriceUpdate(
  ctx: AppContext,
  query: BulkPricePreviewQuery,
): Promise<BulkPricePreview> {
  const ids = scopeIds(query);
  const refs = await loadRefs(ctx.prisma, ids);
  const step = await getRoundingStep(ctx.prisma);
  const rows = await readScope(ctx.prisma, query, ids, false);
  const ev = evaluate(query, ids, rows, step);
  const byName = (a: { row: ScopeRow }, b: { row: ScopeRow }) =>
    compareByName({ name: a.row.name, id: a.row.id }, { name: b.row.name, id: b.row.id });
  const items = [...ev.items].sort(byName);
  return parseResponse(BulkPricePreviewSchema, {
    scope: query.scope,
    supplier: refs.supplier,
    category: refs.category,
    subcategory: refs.subcategory,
    target: query.target,
    percent: pct(query.percent),
    priceRoundingStep: money(step),
    items: items.map(({ row, calc }) => ({
      productId: row.id,
      name: row.name,
      barcode: row.barcode,
      saleUnit: row.saleUnit,
      category: row.category,
      subcategory: row.subcategory,
      defaultSupplier: row.supplier,
      vatRatePercent: pct(row.vatRatePercent),
      effectiveMarginPercent: row.margin.percent,
      marginSource: row.margin.source,
      before: snap({
        netCostPrice: calc.before.netCostPrice.toString(),
        costPrice: calc.before.costPrice.toString(),
        salePrice: calc.before.salePrice.toString(),
      }),
      after: snap({
        netCostPrice: calc.after.netCostPrice.toString(),
        costPrice: calc.after.costPrice.toString(),
        salePrice: calc.after.salePrice.toString(),
      }),
      suggestedPrice: calc.suggestedPrice ? calc.suggestedPrice.toFixed(2) : null,
      keepsPrice: calc.keepsPrice,
      salePriceChangePercent: calc.salePriceChangePercent
        ? calc.salePriceChangePercent.toFixed(2)
        : null,
      realMarginPercentBefore: calc.realMarginPercentBefore
        ? calc.realMarginPercentBefore.toFixed(2)
        : null,
      realMarginPercentAfter: calc.realMarginPercentAfter
        ? calc.realMarginPercentAfter.toFixed(2)
        : null,
      isBelowCost: calc.isBelowCost,
    })),
    skipped: [...ev.skipped].sort(byName).map(({ row, reason }) => ({
      productId: row.id,
      name: row.name,
      reason,
    })),
    affectedCount: ev.items.length,
    keepsPriceCount: ev.items.filter((i) => i.calc.keepsPrice).length,
    belowCostCount: ev.items.filter((i) => i.calc.isBelowCost).length,
    previewHash: ev.previewHash,
  });
}

// --- Lecturas de aumentos hechos (7) -----------------------------------------------------------------

const BULK_INCLUDE = {
  supplier: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  subcategory: { select: { id: true, name: true } },
  user: { select: { id: true, fullName: true } },
} as const;
type BulkRow = Prisma.BulkPriceUpdateGetPayload<{ include: typeof BULK_INCLUDE }>;

function toListItem(row: BulkRow): BulkPriceUpdateListItem {
  return {
    id: row.id,
    scope: row.scope,
    supplier: row.supplier,
    category: row.category,
    subcategory: row.subcategory,
    target: row.target,
    percent: pct(row.percent),
    priceRoundingStep: money(row.priceRoundingStep),
    productsAffected: row.productsAffected,
    productsExcluded: row.productsExcluded,
    user: { id: row.user.id, fullName: row.user.fullName },
    createdAt: row.createdAt.toISOString(),
  };
}

/** El aumento con el antes y después de cada producto, armado desde sus `PriceChange` (por nombre). */
async function loadDetail(db: Tx, row: BulkRow): Promise<BulkPriceUpdateDetail> {
  const changes = await db.priceChange.findMany({
    where: { bulkPriceUpdateId: row.id },
    include: { product: { select: { name: true } } },
  });
  const items = changes
    .map((c) => ({
      priceChangeId: c.id,
      productId: c.productId,
      productName: c.product.name,
      before: snap({
        netCostPrice: c.oldNetCostPrice.toString(),
        costPrice: c.oldCostPrice.toString(),
        salePrice: c.oldSalePrice.toString(),
      }),
      after: snap({
        netCostPrice: c.newNetCostPrice.toString(),
        costPrice: c.newCostPrice.toString(),
        salePrice: c.newSalePrice.toString(),
      }),
    }))
    .sort((a, b) =>
      compareByName(
        { name: a.productName, id: a.productId },
        { name: b.productName, id: b.productId },
      ),
    );
  return parseResponse(BulkPriceUpdateDetailSchema, { ...toListItem(row), items });
}

export async function getBulkPriceUpdate(
  ctx: AppContext,
  id: number,
): Promise<BulkPriceUpdateDetail> {
  const row = await ctx.prisma.bulkPriceUpdate.findUnique({ where: { id }, include: BULK_INCLUDE });
  if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'El aumento no existe.');
  return loadDetail(ctx.prisma, row);
}

export async function listBulkPriceUpdates(
  ctx: AppContext,
  query: BulkPriceUpdateListQuery,
): Promise<Paginated<BulkPriceUpdateListItem>> {
  const where: Prisma.BulkPriceUpdateWhereInput = {
    ...(query.scope ? { scope: query.scope } : {}),
    ...(query.supplierId !== undefined ? { supplierId: query.supplierId } : {}),
    ...(query.categoryId !== undefined ? { categoryId: query.categoryId } : {}),
    ...createdAtDayRange(query.from, query.to),
  };
  const [rows, total] = await Promise.all([
    ctx.prisma.bulkPriceUpdate.findMany({
      where,
      include: BULK_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    ctx.prisma.bulkPriceUpdate.count({ where }),
  ]);
  return parseResponse(BulkPriceUpdatePageSchema, {
    items: rows.map(toListItem),
    page: query.page,
    pageSize: query.pageSize,
    total,
  });
}

// --- Confirmar (6) -------------------------------------------------------------------------------------

export interface CreateBulkResult {
  status: 200 | 201;
  body: CreateBulkPriceUpdateResponse;
}

const findByClientRequestId = (db: Tx, clientRequestId: string) =>
  db.bulkPriceUpdate.findUnique({ where: { clientRequestId }, include: BULK_INCLUDE });

/** Reintento (mismo id, mismo usuario, mismo pedido) → el mismo aumento; si no, 409 (6.2). */
async function replayOrConflict(
  ctx: AppContext,
  existing: BulkRow & { requestHash: string },
  userId: number,
  requestHash: string,
): Promise<CreateBulkResult> {
  if (existing.userId === userId && existing.requestHash === requestHash) {
    return {
      status: 200,
      body: parseResponse(CreateBulkPriceUpdateResponseSchema, {
        bulkPriceUpdate: await loadDetail(ctx.prisma, existing),
        isReplay: true,
      }),
    };
  }
  throw new AppError(
    409,
    ERROR_CODES.BULK_UPDATE_REQUEST_ID_REUSED,
    `Ese aumento ya se había aplicado (aumento #${existing.id}).`,
    { bulkPriceUpdateId: existing.id, createdAt: existing.createdAt.toISOString() },
  );
}

export async function createBulkPriceUpdate(
  ctx: AppContext,
  req: Request,
  input: CreateBulkPriceUpdateRequest,
): Promise<CreateBulkResult> {
  const user = req.user!;
  const audit = auditContext(req);
  const ids = scopeIds(input);
  const requestHash = hashBulkRequest({
    clientRequestId: input.clientRequestId,
    scope: input.scope,
    ...ids,
    target: input.target,
    percent: input.percent,
    previewHash: input.previewHash,
    excludedProductIds: input.excludedProductIds,
    confirmBelowCost: input.confirmBelowCost === true,
  });

  // Paso 2: reintento.
  const existing = await findByClientRequestId(ctx.prisma, input.clientRequestId);
  if (existing) return replayOrConflict(ctx, existing, user.id, requestHash);

  try {
    const outcome = await ctx.prisma.$transaction(async (tx) => {
      // Paso 3: proveedor, categoría y subcategoría.
      await loadRefs(tx, ids);
      // Pasos 4 y 5: paso de redondeo, productos bloqueados (por id) y tope.
      const step = await getRoundingStep(tx);
      const rows = await readScope(tx, input, ids, true);
      // Mismo pedido a la vez: si otro ya lo confirmó mientras esperábamos los bloqueos, es un reintento.
      const already = await findByClientRequestId(tx, input.clientRequestId);
      if (already) return { kind: 'replay' as const, existing: already };
      // Paso 6: recalcular TODO el alcance y comparar la huella (sin sacar destildados).
      const ev = evaluate(input, ids, rows, step);
      if (ev.previewHash !== input.previewHash) {
        throw new AppError(
          409,
          ERROR_CODES.BULK_PREVIEW_OUTDATED,
          'Los precios cambiaron desde la vista previa. Revisala de nuevo antes de confirmar.',
        );
      }
      // Paso 7: los destildados tienen que estar entre los que cambian (solo se puede SACAR).
      const inScope = new Set(ev.items.map((i) => i.row.id));
      const notInScope = input.excludedProductIds.filter((id) => !inScope.has(id));
      if (notInScope.length > 0) {
        throw new AppError(
          422,
          ERROR_CODES.BULK_UPDATE_EXCLUDED_NOT_IN_SCOPE,
          'Uno de los productos que destildaste ya no está en el aumento. Revisá la vista previa de nuevo.',
          { productIds: [...notInScope].sort((a, b) => a - b) },
        );
      }
      const excluded = new Set(input.excludedProductIds);
      const changing = ev.items.filter((i) => !excluded.has(i.row.id));
      // Paso 8: nada para cambiar.
      if (changing.length === 0) {
        throw new AppError(
          422,
          ERROR_CODES.BULK_UPDATE_NO_PRODUCTS,
          'No hay productos para aumentar con ese filtro.',
        );
      }
      // Paso 9: venta a pérdida entre los que SÍ cambian.
      const belowCost = changing.filter((i) => i.calc.isBelowCost);
      if (belowCost.length > 0 && input.confirmBelowCost !== true) {
        throw belowCostError(
          belowCost.map(({ row, calc }) => ({
            productId: row.id,
            name: row.name,
            salePrice: calc.after.salePrice.toString(),
            netCostPrice: calc.after.netCostPrice.toString(),
            costPrice: calc.after.costPrice.toString(),
            vatRatePercent: row.vatRatePercent,
          })),
        );
      }

      // Paso 10: la cabecera del aumento.
      const bulk = await tx.bulkPriceUpdate.create({
        data: {
          scope: input.scope,
          supplierId: ids.supplierId,
          categoryId: ids.categoryId,
          subcategoryId: ids.subcategoryId,
          target: input.target,
          percent: dec(input.percent).toFixed(2),
          priceRoundingStep: money(step),
          productsAffected: changing.length,
          productsExcluded: input.excludedProductIds.length,
          previewHash: input.previewHash,
          clientRequestId: input.clientRequestId,
          requestHash,
          userId: user.id,
        },
      });

      // Paso 11: UNA sola sentencia UPDATE para todos los productos que cambian.
      const values = changing.map(
        ({ row, calc }) =>
          Prisma.sql`(${row.id}::int, ${calc.after.netCostPrice.toFixed(2)}::numeric, ${calc.after.costPrice.toFixed(2)}::numeric, ${calc.after.salePrice.toFixed(2)}::numeric)`,
      );
      if (input.target === 'COST') {
        await tx.$executeRaw`
          UPDATE products AS p
          SET net_cost_price = v.net, cost_price = v.cost, sale_price = v.price,
              updated_at = CURRENT_TIMESTAMP
          FROM (VALUES ${Prisma.join(values)}) AS v(id, net, cost, price)
          WHERE p.id = v.id`;
      } else {
        await tx.$executeRaw`
          UPDATE products AS p
          SET sale_price = v.price, updated_at = CURRENT_TIMESTAMP
          FROM (VALUES ${Prisma.join(values)}) AS v(id, net, cost, price)
          WHERE p.id = v.id`;
      }

      // Paso 12: un PriceChange por producto que cambia (el margen propio queda igual).
      await tx.priceChange.createMany({
        data: changing.map(({ row, calc }) => ({
          productId: row.id,
          source: 'BULK_UPDATE' as const,
          oldNetCostPrice: calc.before.netCostPrice.toFixed(2),
          newNetCostPrice: calc.after.netCostPrice.toFixed(2),
          oldCostPrice: calc.before.costPrice.toFixed(2),
          newCostPrice: calc.after.costPrice.toFixed(2),
          oldSalePrice: calc.before.salePrice.toFixed(2),
          newSalePrice: calc.after.salePrice.toFixed(2),
          oldMarginPercent: row.marginPercent,
          newMarginPercent: row.marginPercent,
          bulkPriceUpdateId: bulk.id,
          userId: user.id,
        })),
      });

      // Paso 13: auditoría (los valores de cada producto quedan en PriceChange).
      await writeAudit(tx, {
        userId: user.id,
        action: 'BULK_PRICE_UPDATE',
        entityType: 'BulkPriceUpdate',
        entityId: bulk.id,
        details: {
          scope: input.scope,
          ...ids,
          target: input.target,
          percent: dec(input.percent).toFixed(2),
          priceRoundingStep: money(step),
          productsAffected: changing.length,
          productsExcluded: input.excludedProductIds.length,
          excludedProductIds: [...input.excludedProductIds].sort((a, b) => a - b),
          keepsPriceProductIds: changing.filter((i) => i.calc.keepsPrice).map((i) => i.row.id),
          belowCostProductIds: belowCost.map((i) => i.row.id),
          confirmedBelowCost: belowCost.length > 0,
          previewHash: input.previewHash,
        },
        channel: audit.channel,
        ipAddress: audit.ipAddress,
      });
      return { kind: 'created' as const, createdId: bulk.id };
    }, TX_OPTIONS);
    if (outcome.kind === 'replay') {
      return replayOrConflict(ctx, outcome.existing, user.id, requestHash);
    }
    const createdId = outcome.createdId;

    const row = await ctx.prisma.bulkPriceUpdate.findUniqueOrThrow({
      where: { id: createdId },
      include: BULK_INCLUDE,
    });
    return {
      status: 201,
      body: parseResponse(CreateBulkPriceUpdateResponseSchema, {
        bulkPriceUpdate: await loadDetail(ctx.prisma, row),
        isReplay: false,
      }),
    };
  } catch (err) {
    // Dos pedidos con el mismo id a la vez: la transacción ya se deshizo; se responde como reintento.
    if (isUniqueViolation(err)) {
      const winner = await findByClientRequestId(ctx.prisma, input.clientRequestId);
      if (winner) return replayOrConflict(ctx, winner, user.id, requestHash);
    }
    if (isNumericOverflow(err)) {
      throw new AppError(
        422,
        ERROR_CODES.BULK_UPDATE_AMOUNT_OUT_OF_RANGE,
        'Un precio o costo nuevo es demasiado grande. Revisá el porcentaje.',
      );
    }
    throw err;
  }
}
