// Importación de productos desde Excel: vista previa y confirmación (docs/api/importacion-productos.md 7 y 8, ADR 007).
// Las dos usan la MISMA función de acciones (`buildImportPlan`) y la MISMA huella (`computeImportHash`). La vista
// previa no guarda nada; la confirmación vuelve a leer el mismo archivo con las filas bloqueadas y, si algo cambió, 409.
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import {
  ERROR_CODES,
  ProductImportPreviewSchema,
  ProductImportResultSchema,
  normalizeImportCategoryName,
  realMargin,
  toDecimal,
  type ConfirmProductImportPayload,
  type ProductImportPreview,
  type ProductImportResult,
} from '@kiosco/shared';
import { auditContext } from '../../audit';
import type { AppContext } from '../../context';
import { AppError, parseResponse } from '../../errors';
import { Prisma } from '../../generated/client';
import { isUniqueViolation, money, pct, qty, type Tx } from '../../lib/db';
import { runReadOnly } from '../reports/reports.tx';
import { computeImportHash } from './import.hash';
import { parseImportSheet, type ParsedImportRow } from './import.parse';
import {
  buildImportPlan,
  type CatalogCategory,
  type CatalogProduct,
  type ImportPlan,
} from './import.plan';
import { importBusyError, importGate, readImportRows } from './import.reader';
import type { ImportUpload } from './import.multipart';

type Role = 'OWNER' | 'MANAGER';

/** Una importación a la vez (`pg_advisory_xact_lock`). */
const IMPORT_LOCK_KEY = 8_300_001;
/** Tiempo máximo de la transacción de confirmación (8.1 paso 4). */
const CONFIRM_TX_TIMEOUT_MS = 60_000;
const UPDATE_CHUNK = 500;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// --- Foto del catálogo ---------------------------------------------------------------------------

/** Lee de la base todos los productos y las categorías (unos miles de filas, liviano). */
async function loadCatalog(
  db: Tx,
): Promise<{ products: CatalogProduct[]; categories: CatalogCategory[] }> {
  // Una consulta por vez: dentro de una transacción comparten la misma conexión.
  const products = await db.product.findMany({
    select: {
      id: true,
      name: true,
      barcode: true,
      isActive: true,
      isMiscellaneous: true,
      saleUnit: true,
      vatRatePercent: true,
      netCostPrice: true,
      costPrice: true,
      salePrice: true,
      marginPercent: true,
      minStock: true,
      unitsPerPack: true,
      stockQuantity: true,
      subcategoryId: true,
    },
  });
  const categories = await db.category.findMany({
    select: {
      id: true,
      name: true,
      isActive: true,
      subcategories: { select: { id: true, name: true, isActive: true } },
    },
  });
  return {
    products: products.map((p) => ({
      ...p,
      vatRatePercent: pct(p.vatRatePercent),
      netCostPrice: money(p.netCostPrice),
      costPrice: money(p.costPrice),
      salePrice: money(p.salePrice),
      marginPercent: p.marginPercent === null ? null : pct(p.marginPercent),
      minStock: qty(p.minStock),
      unitsPerPack: p.unitsPerPack === null ? null : qty(p.unitsPerPack),
      stockQuantity: qty(p.stockQuantity),
    })),
    categories,
  };
}

/** Lee la planilla (en un hilo aparte) y la pasa a filas. */
async function readRows(bytes: Uint8Array): Promise<ParsedImportRow[]> {
  return parseImportSheet(await readImportRows(bytes));
}

function toPreview(plan: ImportPlan, hash: string, fileName: string): ProductImportPreview {
  return parseResponse(ProductImportPreviewSchema, {
    previewHash: hash,
    fileName,
    totals: plan.totals,
    newCategories: plan.newCategories.map((c) => ({ name: c.name, rowNumbers: c.rowNumbers })),
    newSubcategories: plan.newSubcategories.map((s) => ({
      categoryName: s.categoryName,
      name: s.name,
      isInNewCategory: s.isInNewCategory,
    })),
    belowCostRowNumbers: plan.belowCostRowNumbers,
    priceDownRowNumbers: plan.priceDownRowNumbers,
    rows: plan.rows,
  });
}

// --- Vista previa --------------------------------------------------------------------------------

export async function previewProductImport(
  ctx: AppContext,
  req: Request,
  upload: ImportUpload,
): Promise<ProductImportPreview> {
  const role = req.user!.role as Role;
  if (!importGate.tryAcquire()) throw importBusyError();
  try {
    const rows = await readRows(upload.bytes);
    // Una foto de solo lectura: todas las filas se comparan contra la misma base.
    const catalog = await runReadOnly(ctx, (tx) => loadCatalog(tx));
    const plan = buildImportPlan({ role, rows, ...catalog });
    return toPreview(plan, computeImportHash(role, plan), upload.fileName);
  } finally {
    importGate.release();
  }
}

// --- Confirmación --------------------------------------------------------------------------------

interface SavedImport {
  id: number;
  createdAt: Date;
  userId: number | null;
  details: Record<string, unknown>;
}

/** Márgenes de categorías nuevas: nombre sin mayúsculas -> margen como Decimal. */
function marginMap(list: { name: string; marginPercent: string }[]): Map<string, string> {
  return new Map(
    list.map((m) => [normalizeImportCategoryName(m.name), toDecimal(m.marginPercent).toFixed(2)]),
  );
}

function sameMargins(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [name, margin] of a) {
    const other = b.get(name);
    if (other === undefined || !toDecimal(other).eq(toDecimal(margin))) return false;
  }
  return true;
}

function resultFromSaved(saved: SavedImport): ProductImportResult {
  const d = saved.details as {
    totals: ProductImportResult['totals'];
    created: { rowNumber: number; productId: number; name: string }[];
    updated: { rowNumber: number; productId: number; name: string }[];
    newCategories: { categoryId: number; name: string; marginPercent: string }[];
    skippedRowNumbers: number[];
  };
  return parseResponse(ProductImportResultSchema, {
    isReplay: true,
    importedAt: saved.createdAt.toISOString(),
    auditLogId: saved.id,
    totals: d.totals,
    createdProducts: d.created.map((c) => ({
      rowNumber: c.rowNumber,
      productId: c.productId,
      name: c.name,
    })),
    updatedProducts: d.updated.map((u) => ({
      rowNumber: u.rowNumber,
      productId: u.productId,
      name: u.name,
    })),
    skippedRowNumbers: d.skippedRowNumbers,
    newCategories: d.newCategories,
  });
}

const outdated = () =>
  new AppError(
    409,
    ERROR_CODES.IMPORT_PREVIEW_OUTDATED,
    'Algo cambió desde la vista previa. Volvé a subir la planilla para verla de nuevo.',
  );

/** Bloquea las filas que se van a tocar (mismo tipo y orden que el aumento masivo: `FOR NO KEY UPDATE` por id). */
async function lockProducts(tx: Tx, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const sorted = [...ids].sort((a, b) => a - b);
  await tx.$queryRaw`SELECT id FROM products WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR NO KEY UPDATE`;
}

export async function confirmProductImport(
  ctx: AppContext,
  req: Request,
  upload: ImportUpload,
  payload: ConfirmProductImportPayload,
): Promise<{ status: 200 | 201; result: ProductImportResult }> {
  const user = req.user!;
  const role = user.role as Role;
  const audit = auditContext(req);
  const fileSha256 = sha256(upload.bytes);
  const requestedMargins = marginMap(payload.newCategoryMargins);

  // Paso 2: reintento (camino rápido, antes de la cola de lectura). Lo guardado nunca cambia, así que si se
  // encuentra acá es definitivo; si NO se encuentra, se vuelve a buscar dentro de la transacción, ya con el
  // bloqueo (un reintento que llegó mientras el primero terminaba tiene que dar 200, no 409).
  const replay = await findReplay(ctx.prisma, user.id, payload, fileSha256, requestedMargins);
  if (replay) return { status: 200, result: replay };

  if (!importGate.tryAcquire()) throw importBusyError();
  let rows: ParsedImportRow[] | null = null;
  try {
    // Paso 3: leer el archivo como en la vista previa.
    rows = await readRows(upload.bytes);
    const done = await runConfirmation(
      ctx,
      req,
      rows,
      payload,
      requestedMargins,
      fileSha256,
      upload.fileName,
      role,
      audit,
    );
    return done;
  } catch (err) {
    // Un choque de nombre o de código: la transacción se deshizo entera.
    if (isUniqueViolation(err) && rows)
      throw await explainUniqueViolation(ctx, role, rows, payload);
    throw err;
  } finally {
    importGate.release();
  }
}

/**
 * Busca una importación ya hecha con el mismo `clientRequestId`. Mismo usuario, huella, archivo y márgenes = devuelve
 * lo ya hecho (`isReplay`); el mismo id con otros datos = 409 `IMPORT_REQUEST_ID_REUSED`; si no hay, `null`.
 */
async function findReplay(
  db: Tx | AppContext['prisma'],
  userId: number,
  payload: ConfirmProductImportPayload,
  fileSha256: string,
  requestedMargins: Map<string, string>,
): Promise<ProductImportResult | null> {
  const saved = await db.auditLog.findFirst({
    where: {
      action: 'PRODUCT_IMPORT',
      details: { path: ['clientRequestId'], equals: payload.clientRequestId },
    },
    orderBy: { id: 'desc' },
    select: { id: true, createdAt: true, userId: true, details: true },
  });
  if (!saved) return null;
  const d = saved.details as Record<string, unknown>;
  const savedMargins = marginMap(
    (d.newCategories as { name: string; marginPercent: string }[] | undefined) ?? [],
  );
  if (
    saved.userId === userId &&
    d.previewHash === payload.previewHash &&
    d.fileSha256 === fileSha256 &&
    sameMargins(savedMargins, requestedMargins)
  ) {
    return resultFromSaved({ ...saved, details: d });
  }
  throw new AppError(
    409,
    ERROR_CODES.IMPORT_REQUEST_ID_REUSED,
    'Ese pedido ya se usó con otros datos.',
    { importedAt: saved.createdAt.toISOString() },
  );
}

/**
 * Después de un choque de unicidad (ya se deshizo todo): si la base cambió desde la vista previa, es el 409 de
 * siempre (volver a subir la planilla muestra lo nuevo). Si la huella sigue igual, el choque es otra cosa (un nombre
 * que la base considera repetido y la vista previa no): repetir lo mismo daría lo mismo, así que NO se invita a eso.
 * El `clientRequestId` no tiene índice único (vive en el JSON de la auditoría): los reintentos se resuelven con
 * `findReplay` bajo el bloqueo.
 */
async function explainUniqueViolation(
  ctx: AppContext,
  role: Role,
  rows: ParsedImportRow[],
  payload: ConfirmProductImportPayload,
): Promise<AppError> {
  try {
    const catalog = await runReadOnly(ctx, (tx) => loadCatalog(tx));
    const plan = buildImportPlan({ role, rows, ...catalog });
    if (computeImportHash(role, plan) !== payload.previewHash) return outdated();
  } catch {
    return outdated();
  }
  return new AppError(
    500,
    ERROR_CODES.INTERNAL_ERROR,
    'No se pudo guardar: hay un nombre o un código que la base considera repetido y la vista previa no lo detectó. No se guardó nada. Repetir la misma planilla dará el mismo resultado: revisá los nombres de categorías, subcategorías y códigos, o avisá a soporte.',
  );
}

async function runConfirmation(
  ctx: AppContext,
  req: Request,
  rows: ParsedImportRow[],
  payload: ConfirmProductImportPayload,
  requestedMargins: Map<string, string>,
  fileSha256: string,
  fileName: string,
  role: Role,
  audit: ReturnType<typeof auditContext>,
): Promise<{ status: 200 | 201; result: ProductImportResult }> {
  const userId = req.user!.id;
  return ctx.prisma.$transaction(
    async (tx) => {
      // Paso 4: una importación a la vez; categorías (FOR SHARE) y después los productos que se tocan (FOR NO KEY UPDATE).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${IMPORT_LOCK_KEY})`;
      // Con el bloqueo tomado, ¿otro pedido con el mismo id terminó mientras esperábamos?
      const replay = await findReplay(tx, userId, payload, fileSha256, requestedMargins);
      if (replay) return { status: 200 as const, result: replay };
      await tx.$queryRaw`SELECT id FROM categories ORDER BY id FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM subcategories ORDER BY id FOR SHARE`;

      const locked = new Set<number>();
      let catalog = await loadCatalog(tx);
      let plan = buildImportPlan({ role, rows, ...catalog });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const ids = plan.updates.map((u) => u.productId).filter((id) => !locked.has(id));
        if (ids.length === 0) break;
        await lockProducts(tx, ids);
        for (const id of ids) locked.add(id);
        // Con las filas bloqueadas se vuelve a leer: se ve la última versión confirmada de cada una.
        catalog = await loadCatalog(tx);
        plan = buildImportPlan({ role, rows, ...catalog });
      }
      if (plan.updates.some((u) => !locked.has(u.productId))) throw outdated();

      // Paso 5: la huella tiene que ser la de la vista previa.
      if (computeImportHash(role, plan) !== payload.previewHash) throw outdated();

      // Paso 6: los márgenes tienen que ser EXACTAMENTE los de las categorías nuevas.
      const newKeys = new Map(
        plan.newCategories.map((c) => [normalizeImportCategoryName(c.name), c.name]),
      );
      const missing = [...newKeys]
        .filter(([key]) => !requestedMargins.has(key))
        .map(([, name]) => name);
      const unexpected = payload.newCategoryMargins
        .filter((m) => !newKeys.has(normalizeImportCategoryName(m.name)))
        .map((m) => m.name);
      if (missing.length > 0 || unexpected.length > 0) {
        throw new AppError(
          422,
          ERROR_CODES.IMPORT_NEW_CATEGORY_MARGINS_MISMATCH,
          'Los márgenes de las categorías nuevas no coinciden con los de la vista previa.',
          { missing, unexpected },
        );
      }

      // Paso 7: algo para importar (con filas con error se sigue, H-85 a).
      if (plan.creates.length === 0 && plan.updates.length === 0) {
        throw new AppError(
          422,
          ERROR_CODES.IMPORT_NOTHING_TO_DO,
          'No hay ninguna fila para importar: todas están sin cambios o con errores.',
        );
      }

      // Paso 8: venta a pérdida (con el `rowNumber` de cada fila).
      if (!payload.confirmBelowCost) {
        const items = [
          ...plan.creates
            .filter((c) => c.isBelowCost)
            .map((c) => ({
              rowNumber: c.rowNumber,
              productId: null as number | null,
              name: c.name,
              salePrice: c.salePrice,
              costPrice: c.costPrice,
              vat: c.vatRatePercent,
              net: c.netCostPrice,
            })),
          ...plan.updates
            .filter((u) => u.isBelowCost)
            .map((u) => ({
              rowNumber: u.rowNumber,
              productId: u.productId as number | null,
              name: u.name,
              salePrice: u.salePrice,
              costPrice: u.costPrice,
              vat: u.vatRatePercent,
              net: u.netCostPrice,
            })),
        ].sort((a, b) => a.rowNumber - b.rowNumber);
        if (items.length > 0) {
          throw new AppError(
            422,
            ERROR_CODES.PRICE_BELOW_COST,
            'Hay precios por debajo del costo. Confirmá si querés importarlos igual.',
            {
              items: items.map((i) => ({
                rowNumber: i.rowNumber,
                productId: i.productId,
                name: i.name,
                salePrice: i.salePrice,
                costPrice: i.costPrice,
                realMarginPercent: realMargin(i.salePrice, i.net, i.vat)?.toFixed(2) ?? null,
              })),
            },
          );
        }
      }

      // Paso 9: categorías y subcategorías nuevas.
      const categoryIds = new Map<string, number>(
        catalog.categories.map((c) => [normalizeImportCategoryName(c.name), c.id]),
      );
      const createdCategories: { categoryId: number; name: string; marginPercent: string }[] = [];
      for (const c of plan.newCategories) {
        const margin = requestedMargins.get(normalizeImportCategoryName(c.name))!;
        const created = await tx.category.create({ data: { name: c.name, marginPercent: margin } });
        categoryIds.set(c.key, created.id);
        createdCategories.push({
          categoryId: created.id,
          name: created.name,
          marginPercent: pct(created.marginPercent),
        });
      }
      const subcategoryIds = new Map<string, number>();
      const createdSubcategories: { id: number; categoryId: number; name: string }[] = [];
      for (const s of plan.newSubcategories) {
        const categoryId = categoryIds.get(s.categoryKey)!;
        const created = await tx.subcategory.create({ data: { categoryId, name: s.name } });
        subcategoryIds.set(`${s.categoryKey}\u0000${s.key}`, created.id);
        createdSubcategories.push({ id: created.id, categoryId, name: created.name });
      }
      const resolveSubcategory = (
        existing: number | null,
        catKey: string,
        subKey: string,
      ): number => existing ?? subcategoryIds.get(`${catKey}\u0000${subKey}`)!;

      // Paso 10: productos nuevos (en orden de fila) y su stock inicial como "carga inicial".
      const createdProducts: { rowNumber: number; productId: number; name: string }[] = [];
      const createdRows = [...plan.creates].sort((a, b) => a.rowNumber - b.rowNumber);
      if (createdRows.length > 0) {
        const inserted = await tx.product.createManyAndReturn({
          data: createdRows.map((c) => ({
            name: c.name,
            barcode: c.barcode,
            saleUnit: c.saleUnit,
            subcategoryId: resolveSubcategory(c.subcategoryId, c.categoryKey, c.subcategoryKey),
            netCostPrice: c.netCostPrice,
            costPrice: c.costPrice,
            vatRatePercent: c.vatRatePercent,
            marginPercent: c.marginPercent,
            salePrice: c.salePrice,
            stockQuantity: c.initialStock ?? '0',
            minStock: c.minStock,
            unitsPerPack: c.unitsPerPack,
          })),
          select: { id: true, name: true, barcode: true },
        });
        if (inserted.length !== createdRows.length) throw outdated();
        // Postgres no garantiza el orden del RETURNING: se empareja por clave única (código, o nombre si no tiene;
        // sin código, dos filas con el mismo nombre ya son error en el plan), nunca por posición.
        const rowKey = (barcode: string | null, name: string) =>
          barcode ? `b:${barcode}` : `n:${name}`;
        const idByKey = new Map(inserted.map((p) => [rowKey(p.barcode, p.name), p.id]));
        if (idByKey.size !== createdRows.length) throw new Error('Productos nuevos repetidos.');
        const newIds = createdRows.map((c) => {
          const id = idByKey.get(rowKey(c.barcode, c.name));
          if (id === undefined) throw new Error('No se encontró un producto recién creado.');
          return id;
        });
        createdRows.forEach((c, i) => {
          createdProducts.push({ rowNumber: c.rowNumber, productId: newIds[i]!, name: c.name });
        });
        const movements = createdRows.flatMap((c, i) =>
          c.initialStock === null
            ? []
            : [
                {
                  productId: newIds[i]!,
                  type: 'ADJUSTMENT' as const,
                  quantity: c.initialStock,
                  stockAfter: c.initialStock,
                  unitNetCost: c.netCostPrice,
                  adjustmentReason: 'INITIAL_LOAD' as const,
                  userId,
                },
              ],
        );
        if (movements.length > 0) await tx.stockMovement.createMany({ data: movements });
      }

      // Paso 11: productos que cambian (una sentencia por lote) y su historial de precios `IMPORT`. Nunca el stock.
      const updatedRows = [...plan.updates].sort((a, b) => a.rowNumber - b.rowNumber);
      for (let i = 0; i < updatedRows.length; i += UPDATE_CHUNK) {
        const values = updatedRows
          .slice(i, i + UPDATE_CHUNK)
          .map(
            (u) =>
              Prisma.sql`(${u.productId}::int, ${u.name}::varchar, ${u.saleUnit}::sale_unit, ${resolveSubcategory(u.subcategoryId, u.categoryKey, u.subcategoryKey)}::int, ${u.vatRatePercent}::numeric, ${u.netCostPrice}::numeric, ${u.costPrice}::numeric, ${u.salePrice}::numeric, ${u.marginPercent}::numeric, ${u.minStock}::numeric, ${u.unitsPerPack}::numeric)`,
          );
        await tx.$executeRaw`
          UPDATE products AS p SET
            name = v.name, sale_unit = v.sale_unit, subcategory_id = v.subcategory_id,
            vat_rate_percent = v.vat, net_cost_price = v.net, cost_price = v.cost, sale_price = v.sale,
            margin_percent = v.margin, min_stock = v.min_stock, units_per_pack = v.units,
            updated_at = CURRENT_TIMESTAMP
          FROM (VALUES ${Prisma.join(values)}) AS v(id, name, sale_unit, subcategory_id, vat, net, cost, sale, margin, min_stock, units)
          WHERE p.id = v.id`;
      }
      const priceChanges = updatedRows.flatMap((u) =>
        u.priceChange
          ? [
              {
                productId: u.productId,
                source: 'IMPORT' as const,
                oldNetCostPrice: u.priceChange.oldNetCostPrice,
                newNetCostPrice: u.priceChange.newNetCostPrice,
                oldCostPrice: u.priceChange.oldCostPrice,
                newCostPrice: u.priceChange.newCostPrice,
                oldSalePrice: u.priceChange.oldSalePrice,
                newSalePrice: u.priceChange.newSalePrice,
                oldMarginPercent: u.priceChange.oldMarginPercent,
                newMarginPercent: u.priceChange.newMarginPercent,
                userId,
              },
            ]
          : [],
      );
      if (priceChanges.length > 0) await tx.priceChange.createMany({ data: priceChanges });

      // Paso 12: auditoría (un solo registro grande a propósito, README 8).
      const skippedRowNumbers = plan.rows
        .filter((r) => r.action === 'ERROR')
        .map((r) => r.rowNumber);
      const totals = {
        created: plan.creates.length,
        updated: plan.updates.length,
        unchanged: plan.totals.unchanged,
        skippedWithErrors: skippedRowNumbers.length,
        initialStockMovements: createdRows.filter((c) => c.initialStock !== null).length,
        newCategories: createdCategories.length,
        newSubcategories: createdSubcategories.length,
      };
      const createdByRow = new Map(createdProducts.map((c) => [c.rowNumber, c.productId]));
      const details = {
        clientRequestId: payload.clientRequestId,
        previewHash: payload.previewHash,
        fileSha256,
        fileName,
        totals,
        created: createdRows.map((c) => ({
          rowNumber: c.rowNumber,
          productId: createdByRow.get(c.rowNumber)!,
          barcode: c.barcode,
          name: c.name,
          netCostPrice: c.netCostPrice,
          salePrice: c.salePrice,
          initialStock: c.initialStock,
        })),
        updated: updatedRows.map((u) => ({
          rowNumber: u.rowNumber,
          productId: u.productId,
          matchedBy: u.matchedBy,
          name: u.name,
          changes: Object.fromEntries(u.changes.map((c) => [c.field, [c.before, c.after]])),
        })),
        newCategories: createdCategories,
        newSubcategoryIds: createdSubcategories.map((s) => s.id),
        belowCostProductIds: [
          ...createdRows.filter((c) => c.isBelowCost).map((c) => createdByRow.get(c.rowNumber)!),
          ...updatedRows.filter((u) => u.isBelowCost).map((u) => u.productId),
        ],
        priceDownProductIds: updatedRows.filter((u) => u.priceDown).map((u) => u.productId),
        skippedRowNumbers,
      };
      const base = { userId, channel: audit.channel, ipAddress: audit.ipAddress };
      const importLog = await tx.auditLog.create({
        data: {
          ...base,
          action: 'PRODUCT_IMPORT',
          entityType: 'ProductImport',
          entityId: null,
          details: details as Prisma.InputJsonValue,
        },
      });
      const viaImport = { viaImport: true, clientRequestId: payload.clientRequestId };
      const extraLogs = [
        ...createdCategories.map((c) => ({
          ...base,
          action: 'CATEGORY_CREATE',
          entityType: 'Category',
          entityId: String(c.categoryId),
          details: { after: { name: c.name, marginPercent: c.marginPercent }, ...viaImport },
        })),
        ...createdSubcategories.map((s) => ({
          ...base,
          action: 'SUBCATEGORY_CREATE',
          entityType: 'Subcategory',
          entityId: String(s.id),
          details: {
            after: { categoryId: s.categoryId, name: s.name, marginPercent: null },
            ...viaImport,
          },
        })),
      ];
      if (extraLogs.length > 0) await tx.auditLog.createMany({ data: extraLogs });

      const result = parseResponse(ProductImportResultSchema, {
        isReplay: false,
        importedAt: importLog.createdAt.toISOString(),
        auditLogId: importLog.id,
        totals,
        createdProducts,
        updatedProducts: updatedRows.map((u) => ({
          rowNumber: u.rowNumber,
          productId: u.productId,
          name: u.name,
        })),
        skippedRowNumbers,
        newCategories: createdCategories,
      });
      return { status: 201 as const, result };
    },
    { timeout: CONFIRM_TX_TIMEOUT_MS, maxWait: 10_000 },
  );
}
