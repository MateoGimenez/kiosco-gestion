-- CreateEnum
CREATE TYPE "bulk_update_scope" AS ENUM ('SUPPLIER', 'CATEGORY');

-- CreateEnum
CREATE TYPE "bulk_update_target" AS ENUM ('COST', 'SALE_PRICE');

-- CreateTable
CREATE TABLE "bulk_price_updates" (
    "id" SERIAL NOT NULL,
    "scope" "bulk_update_scope" NOT NULL,
    "supplier_id" INTEGER,
    "category_id" INTEGER,
    "subcategory_id" INTEGER,
    "target" "bulk_update_target" NOT NULL,
    "percent" DECIMAL(6,2) NOT NULL,
    "price_rounding_step" DECIMAL(14,2) NOT NULL,
    "products_affected" INTEGER NOT NULL,
    "products_excluded" INTEGER NOT NULL DEFAULT 0,
    "preview_hash" CHAR(64) NOT NULL,
    "client_request_id" UUID NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "user_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bulk_price_updates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bulk_price_updates_client_request_id_key" ON "bulk_price_updates"("client_request_id");

-- CreateIndex
CREATE INDEX "bulk_price_updates_supplier_id_idx" ON "bulk_price_updates"("supplier_id");

-- CreateIndex
CREATE INDEX "bulk_price_updates_category_id_idx" ON "bulk_price_updates"("category_id");

-- CreateIndex
CREATE INDEX "bulk_price_updates_subcategory_id_idx" ON "bulk_price_updates"("subcategory_id");

-- CreateIndex
CREATE INDEX "bulk_price_updates_user_id_idx" ON "bulk_price_updates"("user_id");

-- CreateIndex
CREATE INDEX "bulk_price_updates_created_at_idx" ON "bulk_price_updates"("created_at");

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_bulk_price_update_id_fkey" FOREIGN KEY ("bulk_price_update_id") REFERENCES "bulk_price_updates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_subcategory_id_fkey" FOREIGN KEY ("subcategory_id") REFERENCES "subcategories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- -----------------------------------------------------------------------------
-- CHECK a mano (Etapa 6, docs/api/precios.md 13). Los enums son nuevos: no hay ALTER TYPE ... ADD VALUE.
-- -----------------------------------------------------------------------------
-- Alcance coherente: por proveedor (sin categoría ni subcategoría) o por categoría (con subcategoría opcional).
-- Que la subcategoría sea de esa categoría lo controla el backend (un CHECK no mira otra tabla).
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_scope_check" CHECK (
  ("scope" = 'SUPPLIER' AND "supplier_id" IS NOT NULL AND "category_id" IS NULL AND "subcategory_id" IS NULL)
  OR ("scope" = 'CATEGORY' AND "category_id" IS NOT NULL AND "supplier_id" IS NULL)
);
-- Solo aumentos (PA-23), hasta 100 % por aumento (H-75 a).
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_percent_check"
  CHECK ("percent" > 0 AND "percent" <= 100);
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_products_affected_check"
  CHECK ("products_affected" > 0);
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_products_excluded_check"
  CHECK ("products_excluded" >= 0);
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_rounding_step_check"
  CHECK ("price_rounding_step" >= 0);
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_preview_hash_check"
  CHECK ("preview_hash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "bulk_price_updates" ADD CONSTRAINT "bulk_price_updates_request_hash_check"
  CHECK ("request_hash" ~ '^[0-9a-f]{64}$');

-- price_changes: los dos CHECK de un solo sentido pasan a doble implicancia (la compra y el aumento se
-- referencian si y solo si el origen es ese). Antes se verificó que los datos existentes los cumplen; si no,
-- el ADD CONSTRAINT falla y la migración se frena.
ALTER TABLE "price_changes" DROP CONSTRAINT "price_changes_purchase_source_check";
ALTER TABLE "price_changes" DROP CONSTRAINT "price_changes_bulk_source_check";
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_source_refs_check" CHECK (
  (("source" = 'PURCHASE') = ("purchase_id" IS NOT NULL))
  AND (("source" = 'BULK_UPDATE') = ("bulk_price_update_id" IS NOT NULL))
);
-- Una fila de historial tiene que reflejar algún cambio (neto, final, precio o margen propio).
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_something_changed_check" CHECK (
  "new_net_cost_price" <> "old_net_cost_price"
  OR "new_cost_price" <> "old_cost_price"
  OR "new_sale_price" <> "old_sale_price"
  OR "new_margin_percent" IS DISTINCT FROM "old_margin_percent"
);
-- Importes no negativos y costo final >= costo neto (antes y después).
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_amounts_check" CHECK (
  "old_net_cost_price" >= 0 AND "new_net_cost_price" >= 0
  AND "old_cost_price" >= 0 AND "new_cost_price" >= 0
  AND "old_sale_price" >= 0 AND "new_sale_price" >= 0
  AND "new_cost_price" >= "new_net_cost_price"
  AND "old_cost_price" >= "old_net_cost_price"
);
