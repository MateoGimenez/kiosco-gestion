// Huella de la vista previa (docs/api/importacion-productos.md 9, ADR 007): UNA sola función para la vista previa y la
// confirmación. El texto que se hashea se arma siempre igual (orden, decimales, null); un test lo fija. Si se cambia la
// forma, se sube `v`. NO cubre los márgenes de las categorías nuevas ni `confirmBelowCost` (se mandan aparte).
import { createHash } from 'node:crypto';
import { normalizeImportCategoryName, type ImportPreviewRow, type UserRole } from '@kiosco/shared';
import type { ImportPlan } from './import.plan';

export function importHashText(
  role: Extract<UserRole, 'OWNER' | 'MANAGER'>,
  plan: ImportPlan,
): string {
  const row = (r: ImportPreviewRow) => [
    r.rowNumber,
    r.action,
    r.product?.id ?? null,
    r.matchedBy,
    r.values.barcode,
    r.values.name,
    r.values.categoryName,
    r.values.subcategoryName,
    r.values.saleUnit,
    r.values.vatRatePercent,
    r.values.netCostPrice,
    r.values.costPrice,
    r.values.salePrice,
    r.values.marginPercent,
    r.values.minStock,
    r.values.unitsPerPack,
    r.values.initialStock,
    r.changes.map((c) => [c.field, c.before, c.after]),
    r.errors.map((e) => e.code),
    r.warnings.map((w) => w.code),
  ];
  const alphabetic = <T>(list: T[]) =>
    [...list].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return JSON.stringify({
    v: 1,
    role,
    rows: [...plan.rows].sort((a, b) => a.rowNumber - b.rowNumber).map(row),
    newCategories: alphabetic(plan.newCategories.map((c) => normalizeImportCategoryName(c.name))),
    newSubcategories: alphabetic(
      plan.newSubcategories.map((s) => [
        normalizeImportCategoryName(s.categoryName),
        normalizeImportCategoryName(s.name),
      ]),
    ),
  });
}

/** SHA-256 en hexadecimal (64 caracteres). */
export function computeImportHash(
  role: Extract<UserRole, 'OWNER' | 'MANAGER'>,
  plan: ImportPlan,
): string {
  return createHash('sha256').update(importHashText(role, plan)).digest('hex');
}
