// Etapa 6, aumentos masivos (docs/api/precios.md 13): los CHECK nuevos de bulk_price_updates y los de
// price_changes (reemplazados y nuevos) atajan un dato inválido aunque el servicio fallara
// (se escribe directo con SQL, salteando la API).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { seedUser } from './catalog-helpers';

const prisma = createTestPrisma();
let userId: number;
let supplierId: number;
let categoryId: number;
let subcategoryId: number;
let productId: number;
let seq = 0;

beforeEach(async () => {
  await resetDatabase(prisma);
  userId = (await seedUser(prisma, 'dueno', 'OWNER')).id;
  supplierId = (await prisma.supplier.create({ data: { name: 'Distribuidora Sur' } })).id;
  const category = await prisma.category.create({
    data: { name: 'Golosinas', marginPercent: '40' },
  });
  categoryId = category.id;
  subcategoryId = (await prisma.subcategory.create({ data: { categoryId, name: 'Caramelos' } })).id;
  productId = (
    await prisma.product.create({
      data: { name: 'Caramelos x 10', saleUnit: 'UNIT', subcategoryId, salePrice: '100' },
    })
  ).id;
});
afterAll(() => prisma.$disconnect());

/** Intenta un cambio directo y espera que la base lo rechace por la restricción indicada. */
async function rejects(promise: Promise<unknown>, constraint: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e as Error,
  );
  expect(err, 'la base tendría que haber rechazado el dato').not.toBeNull();
  expect(`${err?.message} ${JSON.stringify(err)}`).toContain(constraint);
}

const HASH = 'a'.repeat(64);
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

interface BulkOver {
  scope?: string;
  supplierId?: number | null;
  categoryId?: number | null;
  subcategoryId?: number | null;
  percent?: string;
  step?: string;
  affected?: number;
  excluded?: number;
  previewHash?: string;
  requestHash?: string;
}

/** Inserta un aumento masivo; los valores por defecto forman uno válido (por proveedor, 8 %). */
function bulk(over: BulkOver = {}) {
  const scope = over.scope ?? 'SUPPLIER';
  const pick = <T>(value: T | null | undefined, fallback: T | null) =>
    value === undefined ? fallback : value;
  const sup = pick(over.supplierId, scope === 'SUPPLIER' ? supplierId : null);
  const cat = pick(over.categoryId, scope === 'CATEGORY' ? categoryId : null);
  const sub = pick(over.subcategoryId, null);
  return prisma.$queryRaw<{ id: number }[]>`
    INSERT INTO bulk_price_updates
      (scope, supplier_id, category_id, subcategory_id, target, percent, price_rounding_step, products_affected,
       products_excluded, preview_hash, client_request_id, request_hash, user_id)
    VALUES (${scope}::bulk_update_scope, ${sup}, ${cat}, ${sub}, 'COST'::bulk_update_target,
            ${over.percent ?? '8'}::numeric, ${over.step ?? '10'}::numeric, ${over.affected ?? 4},
            ${over.excluded ?? 0}, ${over.previewHash ?? HASH}, ${uuid()}::uuid, ${over.requestHash ?? HASH}, ${userId})
    RETURNING id`;
}

async function bulkId(over: BulkOver = {}): Promise<number> {
  const row = (await bulk(over))[0];
  if (!row) throw new Error('El INSERT no devolvió el id del aumento');
  return row.id;
}

describe('bulk_price_updates', () => {
  it('un aumento válido pasa (por proveedor, por categoría y con subcategoría)', async () => {
    expect(await bulkId()).toBeGreaterThan(0);
    await bulk({ scope: 'CATEGORY' });
    await bulk({ scope: 'CATEGORY', subcategoryId });
    await bulk({ percent: '100', step: '0', excluded: 2 });
  });

  it('alcance incoherente (bulk_price_updates_scope_check)', async () => {
    const c = 'bulk_price_updates_scope_check';
    await rejects(bulk({ supplierId: null }), c); // SUPPLIER sin proveedor
    await rejects(bulk({ categoryId }), c); // SUPPLIER con categoría
    await rejects(bulk({ subcategoryId }), c); // SUPPLIER con subcategoría
    await rejects(bulk({ scope: 'CATEGORY', categoryId: null }), c); // CATEGORY sin categoría
    await rejects(bulk({ scope: 'CATEGORY', supplierId }), c); // CATEGORY con proveedor
  });

  it('porcentaje fuera de rango (bulk_price_updates_percent_check)', async () => {
    const c = 'bulk_price_updates_percent_check';
    await rejects(bulk({ percent: '0' }), c);
    await rejects(bulk({ percent: '-5' }), c);
    await rejects(bulk({ percent: '100.01' }), c);
  });

  it('cantidades (products_affected / products_excluded)', async () => {
    await rejects(bulk({ affected: 0 }), 'bulk_price_updates_products_affected_check');
    await rejects(bulk({ excluded: -1 }), 'bulk_price_updates_products_excluded_check');
  });

  it('paso de redondeo negativo (bulk_price_updates_rounding_step_check)', async () => {
    await rejects(bulk({ step: '-10' }), 'bulk_price_updates_rounding_step_check');
  });

  it('huellas que no son 64 hex en minúscula', async () => {
    await rejects(bulk({ previewHash: 'A'.repeat(64) }), 'bulk_price_updates_preview_hash_check');
    await rejects(bulk({ previewHash: 'z'.repeat(64) }), 'bulk_price_updates_preview_hash_check');
    await rejects(bulk({ requestHash: 'A'.repeat(64) }), 'bulk_price_updates_request_hash_check');
    await rejects(bulk({ requestHash: 'z'.repeat(64) }), 'bulk_price_updates_request_hash_check');
  });
});

interface ChangeOver {
  source?: string;
  purchaseId?: number | null;
  bulkId?: number | null;
  oldNet?: string;
  newNet?: string;
  oldCost?: string;
  newCost?: string;
  oldPrice?: string;
  newPrice?: string;
  oldMargin?: string | null;
  newMargin?: string | null;
}

/** Inserta un cambio de precio; por defecto es un MANUAL válido (solo cambia el precio, 100 a 120). */
function change(over: ChangeOver = {}) {
  return prisma.$executeRaw`
    INSERT INTO price_changes
      (product_id, source, old_net_cost_price, new_net_cost_price, old_cost_price, new_cost_price,
       old_sale_price, new_sale_price, old_margin_percent, new_margin_percent, purchase_id, bulk_price_update_id, user_id)
    VALUES (${productId}, ${over.source ?? 'MANUAL'}::price_change_source,
            ${over.oldNet ?? '50'}::numeric, ${over.newNet ?? '50'}::numeric,
            ${over.oldCost ?? '60'}::numeric, ${over.newCost ?? '60'}::numeric,
            ${over.oldPrice ?? '100'}::numeric, ${over.newPrice ?? '120'}::numeric,
            ${over.oldMargin ?? null}::numeric, ${over.newMargin ?? null}::numeric,
            ${over.purchaseId ?? null}, ${over.bulkId ?? null}, ${userId})`;
}

describe('price_changes (etapa 6)', () => {
  it('filas válidas pasan: manual, aumento masivo y cambio solo de margen o solo de neto', async () => {
    await change();
    await change({ source: 'BULK_UPDATE', bulkId: await bulkId(), oldNet: '50', newNet: '54' });
    await change({ oldPrice: '100', newPrice: '100', oldMargin: null, newMargin: '30' });
    await change({ oldPrice: '100', newPrice: '100', oldMargin: '30', newMargin: null });
    await change({ oldPrice: '100', newPrice: '100', oldNet: '50', newNet: '51' });
  });

  it('referencias que no coinciden con el origen (price_changes_source_refs_check)', async () => {
    const c = 'price_changes_source_refs_check';
    const id = await bulkId();
    await rejects(change({ source: 'BULK_UPDATE' }), c); // aumento sin referencia
    await rejects(change({ source: 'PURCHASE' }), c); // compra sin referencia
    await rejects(change({ source: 'MANUAL', bulkId: id }), c); // el sentido nuevo: referencia sin origen
    await rejects(change({ source: 'IMPORT', bulkId: id }), c);
    await rejects(change({ source: 'BULK_UPDATE', bulkId: id, purchaseId: 1 }), c);
  });

  it('sin ningún cambio (price_changes_something_changed_check)', async () => {
    await rejects(change({ newPrice: '100' }), 'price_changes_something_changed_check');
    await rejects(
      change({ newPrice: '100', oldMargin: '30', newMargin: '30' }),
      'price_changes_something_changed_check',
    );
  });

  it('importes negativos o costo final menor que el neto (price_changes_amounts_check)', async () => {
    const c = 'price_changes_amounts_check';
    await rejects(change({ newPrice: '-1' }), c);
    await rejects(change({ oldNet: '-1', oldCost: '60' }), c);
    await rejects(change({ newNet: '70', newCost: '60' }), c); // final < neto después
    await rejects(change({ oldNet: '70', oldCost: '60' }), c); // final < neto antes
  });

  it('el costo final igual al neto es válido (IVA 0)', async () => {
    await change({ oldNet: '50', newNet: '55', oldCost: '50', newCost: '55' });
  });
});
