// Acciones de cada fila de la importación (docs/api/importacion-productos.md 4): UNA sola función que usan la vista
// previa y la confirmación (como `calculateBulkPriceItem`). Es pura: recibe las filas ya leídas y una foto del catálogo,
// y devuelve qué se haría. Todo el dinero va con `Decimal`.
import {
  finalFromNet,
  importIssueMessage,
  isBelowCost,
  isWholeQuantity,
  normalizeImportCategoryName,
  normalizeImportProductName,
  toDecimal,
  type ImportChangeField,
  type ImportColumn,
  type ImportFieldChange,
  type ImportIssue,
  type ImportPreviewRow,
  type ImportRowAction,
  type ImportRowIssueCode,
  type ImportRowValues,
  type ProductImportPreview,
  type SaleUnit,
  type UserRole,
} from '@kiosco/shared';
import type { ParsedImportRow } from './import.parse';

// --- Entrada: una foto del catálogo -----------------------------------------------------------------

export interface CatalogProduct {
  id: number;
  name: string;
  barcode: string | null;
  isActive: boolean;
  isMiscellaneous: boolean;
  saleUnit: SaleUnit;
  vatRatePercent: string;
  netCostPrice: string;
  costPrice: string;
  salePrice: string;
  marginPercent: string | null;
  minStock: string;
  unitsPerPack: string | null;
  stockQuantity: string;
  subcategoryId: number;
}

export interface CatalogCategory {
  id: number;
  name: string;
  isActive: boolean;
  subcategories: { id: number; name: string; isActive: boolean }[];
}

export interface ImportPlanInput {
  role: Extract<UserRole, 'OWNER' | 'MANAGER'>;
  rows: ParsedImportRow[];
  products: CatalogProduct[];
  categories: CatalogCategory[];
}

// --- Salida --------------------------------------------------------------------------------------

export interface PlannedCreate {
  rowNumber: number;
  name: string;
  barcode: string | null;
  saleUnit: SaleUnit;
  categoryKey: string;
  subcategoryKey: string;
  /** `null` = la subcategoría todavía no existe (se crea al confirmar). */
  subcategoryId: number | null;
  netCostPrice: string;
  costPrice: string;
  vatRatePercent: string;
  marginPercent: string | null;
  salePrice: string;
  minStock: string;
  unitsPerPack: string | null;
  /** Solo si es mayor que 0. */
  initialStock: string | null;
  isBelowCost: boolean;
}

export interface PlannedPriceChange {
  oldNetCostPrice: string;
  newNetCostPrice: string;
  oldCostPrice: string;
  newCostPrice: string;
  oldSalePrice: string;
  newSalePrice: string;
  oldMarginPercent: string | null;
  newMarginPercent: string | null;
}

export interface PlannedUpdate {
  rowNumber: number;
  productId: number;
  matchedBy: 'BARCODE' | 'NAME';
  name: string;
  saleUnit: SaleUnit;
  categoryKey: string;
  subcategoryKey: string;
  subcategoryId: number | null;
  vatRatePercent: string;
  netCostPrice: string;
  costPrice: string;
  salePrice: string;
  marginPercent: string | null;
  minStock: string;
  unitsPerPack: string | null;
  changes: ImportFieldChange[];
  priceChange: PlannedPriceChange | null;
  isBelowCost: boolean;
  priceDown: boolean;
}

export interface PlannedNewCategory {
  key: string;
  /** Con la forma de la PRIMERA fila en que aparece. */
  name: string;
  rowNumbers: number[];
}

export interface PlannedNewSubcategory {
  categoryKey: string;
  categoryName: string;
  key: string;
  name: string;
  isInNewCategory: boolean;
}

export interface ImportPlan {
  rows: ImportPreviewRow[];
  totals: ProductImportPreview['totals'];
  newCategories: PlannedNewCategory[];
  newSubcategories: PlannedNewSubcategory[];
  belowCostRowNumbers: number[];
  priceDownRowNumbers: number[];
  creates: PlannedCreate[];
  updates: PlannedUpdate[];
}

// --- Utilidades ----------------------------------------------------------------------------------

const isWarning = (code: string) => code.startsWith('WARN_');
const sameDecimal = (a: string, b: string) => toDecimal(a).eq(toDecimal(b));
const sameNullable = (a: string | null, b: string | null) =>
  a === null || b === null ? a === b : sameDecimal(a, b);
const fmt2 = (v: string) => toDecimal(v).toFixed(2);
const fmt3 = (v: string) => toDecimal(v).toFixed(3);
const comma = (v: string) => v.replace('.', ',');

/** Orden alfabético sin mayúsculas ni tildes (el mismo criterio de los nombres). */
function compareNames(a: string, b: string): number {
  const ka = normalizeImportProductName(a);
  const kb = normalizeImportProductName(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

interface CategoryInfo {
  name: string;
  isActive: boolean;
  subs: Map<string, { id: number; name: string; isActive: boolean }>;
}

// --- La función ----------------------------------------------------------------------------------

export function buildImportPlan(input: ImportPlanInput): ImportPlan {
  const { role, rows, products, categories } = input;

  // Productos por código y por nombre normalizado (la planilla y la base usan la MISMA función, 4.1 punto 3).
  const byBarcode = new Map<string, CatalogProduct>();
  const noBarcodeByName = new Map<string, CatalogProduct[]>();
  const withBarcodeByName = new Map<string, CatalogProduct[]>();
  for (const p of products) {
    const key = normalizeImportProductName(p.name);
    if (p.barcode !== null) {
      byBarcode.set(p.barcode, p);
      withBarcodeByName.set(key, [...(withBarcodeByName.get(key) ?? []), p]);
    } else noBarcodeByName.set(key, [...(noBarcodeByName.get(key) ?? []), p]);
  }

  const categoryByKey = new Map<string, CategoryInfo>();
  const labels = new Map<number, string>(); // "Bebidas › Gaseosas" de cada subcategoría actual
  for (const c of categories) {
    categoryByKey.set(normalizeImportCategoryName(c.name), {
      name: c.name,
      isActive: c.isActive,
      subs: new Map(c.subcategories.map((s) => [normalizeImportCategoryName(s.name), s])),
    });
    for (const s of c.subcategories) labels.set(s.id, `${c.name} › ${s.name}`);
  }

  // Repetidas dentro de la planilla (4.2): mismo código, o (sin código) mismo nombre normalizado.
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    const { barcode, name } = r.values;
    const key =
      barcode !== null
        ? `b:${barcode}`
        : name !== null
          ? `n:${normalizeImportProductName(name)}`
          : null;
    if (key) groups.set(key, [...(groups.get(key) ?? []), r.rowNumber]);
  }
  const duplicates = new Map<number, number[]>();
  for (const numbers of groups.values()) {
    if (numbers.length > 1) for (const n of numbers) duplicates.set(n, numbers);
  }

  const out: ImportPreviewRow[] = [];
  const creates: PlannedCreate[] = [];
  const updates: PlannedUpdate[] = [];
  const newCategories = new Map<string, PlannedNewCategory>();
  const newSubcategories = new Map<string, PlannedNewSubcategory>();

  for (const row of [...rows].sort((a, b) => a.rowNumber - b.rowNumber)) {
    const v = row.values;
    const errors: ImportIssue[] = row.issues.filter((i) => !isWarning(i.code));
    const warnings: ImportIssue[] = row.issues.filter((i) => isWarning(i.code));
    const issue = (
      list: ImportIssue[],
      code: ImportRowIssueCode,
      column: ImportColumn | null,
      params: Record<string, string | number> = {},
      details: Record<string, unknown> | null = null,
    ) => {
      list.push({ column, code, message: importIssueMessage(code, params), details });
    };

    // Control por rol (2): el margen propio es solo del dueño, error de la FILA.
    if (role !== 'OWNER' && row.hadMarginCell)
      issue(errors, 'ROW_MARGIN_OWNER_ONLY', 'marginPercent');

    const dup = duplicates.get(row.rowNumber);
    if (dup)
      issue(errors, 'ROW_DUPLICATE_IN_FILE', null, { rows: dup.join(', ') }, { rowNumbers: dup });

    // 4.1: cómo se encuentra el producto que ya existe.
    let matched: CatalogProduct | null = null;
    let matchedBy: 'BARCODE' | 'NAME' | null = null;
    let ambiguous = false;
    if (!row.invalidColumns.has('barcode')) {
      if (v.barcode !== null) {
        matched = byBarcode.get(v.barcode) ?? null;
        if (matched) matchedBy = 'BARCODE';
      } else if (v.name !== null) {
        const key = normalizeImportProductName(v.name);
        const candidates = noBarcodeByName.get(key) ?? [];
        if (candidates.length === 1) {
          matched = candidates[0]!;
          matchedBy = 'NAME';
        } else if (candidates.length > 1) {
          const ids = candidates.map((p) => p.id).sort((a, b) => a - b);
          ambiguous = true;
          issue(errors, 'ROW_NAME_AMBIGUOUS', 'name', { count: ids.length }, { productIds: ids });
        } else {
          const same = withBarcodeByName.get(key) ?? [];
          if (same.length > 0) {
            issue(
              warnings,
              'WARN_SAME_NAME_WITH_BARCODE',
              'name',
              {},
              {
                productIds: same.map((p) => p.id).sort((a, b) => a - b),
              },
            );
          }
        }
      }
    }
    if (matched?.isMiscellaneous) issue(errors, 'ROW_MISC_PRODUCT', 'name');
    else if (matched && !matched.isActive) issue(errors, 'ROW_PRODUCT_INACTIVE', null);

    // 4.4: categoría y subcategoría.
    const catKey = v.categoryName !== null ? normalizeImportCategoryName(v.categoryName) : null;
    const subKey =
      v.subcategoryName !== null ? normalizeImportCategoryName(v.subcategoryName) : null;
    let categoryIsNew = false;
    let subcategoryIsNew = false;
    let subcategoryId: number | null = null;
    let categoryDisplay = v.categoryName;
    let subcategoryDisplay = v.subcategoryName;
    if (catKey !== null) {
      const cat = categoryByKey.get(catKey);
      if (!cat) {
        categoryIsNew = true;
        subcategoryIsNew = subKey !== null;
      } else {
        categoryDisplay = cat.name;
        if (!cat.isActive) issue(errors, 'ROW_CATEGORY_INACTIVE', 'category');
        else if (subKey !== null) {
          const sub = cat.subs.get(subKey);
          if (!sub) subcategoryIsNew = true;
          else {
            subcategoryDisplay = sub.name;
            subcategoryId = sub.id;
            if (!sub.isActive) issue(errors, 'ROW_SUBCATEGORY_INACTIVE', 'subcategory');
          }
        }
      }
    }

    // Producto nuevo o existente: reglas propias.
    const isNew = matched === null && !ambiguous;
    const unit: SaleUnit | null = matched ? (v.saleUnit ?? matched.saleUnit) : v.saleUnit;
    if (isNew) {
      if (v.saleUnit === null && !row.invalidColumns.has('saleUnit'))
        issue(errors, 'ROW_REQUIRED', 'saleUnit');
      if (v.salePrice === null && !row.invalidColumns.has('salePrice')) {
        issue(errors, 'ROW_PRICE_REQUIRED', 'salePrice');
      }
    }
    // Productos por unidad: cantidades enteras (STK regla 2).
    if (unit === 'UNIT') {
      const wholeColumns: [ImportColumn, string | null][] = [
        ['minStock', v.minStock],
        ['unitsPerPack', v.unitsPerPack],
      ];
      if (isNew) wholeColumns.push(['initialStock', v.initialStock]);
      for (const [column, value] of wholeColumns) {
        if (value !== null && !isWholeQuantity(value)) issue(errors, 'ROW_NOT_WHOLE', column);
      }
    }
    // Pasar un existente a "Unidad": lo que ya tiene tiene que ser entero.
    if (matched && matched.saleUnit === 'KG' && v.saleUnit === 'UNIT') {
      const minAfter = v.minStock ?? matched.minStock;
      const packAfter = v.unitsPerPack ?? matched.unitsPerPack;
      if (
        !isWholeQuantity(matched.stockQuantity) ||
        !isWholeQuantity(minAfter) ||
        (packAfter !== null && !isWholeQuantity(packAfter))
      ) {
        issue(errors, 'ROW_SALE_UNIT_NOT_WHOLE', 'saleUnit');
      }
    }
    // El stock de un producto que ya existe se ignora (decidido el 2026-11-18).
    if (matched && v.initialStock !== null && !toDecimal(v.initialStock).isZero()) {
      issue(warnings, 'WARN_STOCK_IGNORED', 'initialStock');
    }

    // Valores que quedarían.
    const vat = v.vatRatePercent ?? (matched ? fmt2(matched.vatRatePercent) : '21.00');
    const net = v.netCostPrice ?? (matched ? fmt2(matched.netCostPrice) : '0.00');
    const sale = v.salePrice ?? (matched ? fmt2(matched.salePrice) : null);
    const costRecalc =
      matched === null ||
      !sameDecimal(net, matched.netCostPrice) ||
      !sameDecimal(vat, matched.vatRatePercent);
    const cost = costRecalc ? finalFromNet(net, vat).toFixed(2) : fmt2(matched!.costPrice);
    const values: ImportRowValues = {
      barcode: v.barcode,
      name: v.name,
      categoryName: v.categoryName,
      subcategoryName: v.subcategoryName,
      saleUnit: v.saleUnit,
      vatRatePercent: v.vatRatePercent,
      netCostPrice: v.netCostPrice,
      costPrice: null,
      salePrice: v.salePrice,
      marginPercent: v.marginPercent,
      minStock: v.minStock,
      unitsPerPack: v.unitsPerPack,
      initialStock: v.initialStock,
    };

    let action: ImportRowAction;
    const changes: ImportFieldChange[] = [];
    let belowCost = false;
    // Queda a pérdida aunque la fila no toque precio ni costo (aviso informativo, no pide confirmación).
    let alreadyBelowCost = false;

    if (errors.length > 0) {
      action = 'ERROR';
    } else if (!matched) {
      values.costPrice = cost;
      belowCost = isBelowCost(sale!, net, cost, vat);
      creates.push({
        rowNumber: row.rowNumber,
        name: v.name!,
        barcode: v.barcode,
        saleUnit: unit!,
        categoryKey: catKey!,
        subcategoryKey: subKey!,
        subcategoryId,
        netCostPrice: net,
        costPrice: cost,
        vatRatePercent: vat,
        marginPercent: v.marginPercent,
        salePrice: sale!,
        minStock: v.minStock ?? '0.000',
        unitsPerPack: v.unitsPerPack,
        initialStock:
          v.initialStock !== null && toDecimal(v.initialStock).gt(0) ? v.initialStock : null,
        isBelowCost: belowCost,
      });
      action = 'CREATE';
    } else {
      // UPDATE o UNCHANGED (H-82 a): se cambian los campos con valor distinto del actual; nunca el stock.
      const margin = v.marginPercent ?? matched.marginPercent;
      const minStock = v.minStock ?? fmt3(matched.minStock);
      const unitsPerPack =
        v.unitsPerPack ?? (matched.unitsPerPack !== null ? fmt3(matched.unitsPerPack) : null);
      values.costPrice = cost;
      const push = (field: ImportChangeField, before: string | null, after: string | null) =>
        changes.push({ field, before, after });
      if (v.name !== matched.name) push('name', matched.name, v.name);
      if (subcategoryId === null || subcategoryId !== matched.subcategoryId) {
        push(
          'subcategory',
          labels.get(matched.subcategoryId) ?? null,
          `${categoryDisplay} › ${subcategoryDisplay}`,
        );
      }
      if (unit !== matched.saleUnit) push('saleUnit', matched.saleUnit, unit);
      if (!sameDecimal(vat, matched.vatRatePercent))
        push('vatRatePercent', fmt2(matched.vatRatePercent), vat);
      if (!sameDecimal(net, matched.netCostPrice))
        push('netCostPrice', fmt2(matched.netCostPrice), net);
      if (!sameDecimal(cost, matched.costPrice)) push('costPrice', fmt2(matched.costPrice), cost);
      if (!sameDecimal(sale!, matched.salePrice)) push('salePrice', fmt2(matched.salePrice), sale!);
      if (!sameNullable(margin, matched.marginPercent)) {
        push(
          'marginPercent',
          matched.marginPercent === null ? null : fmt2(matched.marginPercent),
          margin,
        );
      }
      if (!sameDecimal(minStock, matched.minStock))
        push('minStock', fmt3(matched.minStock), minStock);
      if (!sameNullable(unitsPerPack, matched.unitsPerPack)) {
        push(
          'unitsPerPack',
          matched.unitsPerPack === null ? null : fmt3(matched.unitsPerPack),
          unitsPerPack,
        );
      }
      const staysBelowCost = isBelowCost(sale!, net, cost, vat);
      if (changes.length === 0) {
        action = 'UNCHANGED';
        alreadyBelowCost = staysBelowCost;
      } else {
        action = 'UPDATE';
        // Solo pide confirmación si la fila cambia precio, costo o IVA (4.3).
        const touchesCostOrPrice = changes.some((c) =>
          ['salePrice', 'netCostPrice', 'costPrice', 'vatRatePercent'].includes(c.field),
        );
        belowCost = staysBelowCost && touchesCostOrPrice;
        alreadyBelowCost = staysBelowCost && !belowCost;
        const priceDown = toDecimal(sale!).lt(toDecimal(matched.salePrice));
        if (priceDown) {
          issue(
            warnings,
            'WARN_PRICE_DOWN',
            'salePrice',
            { before: comma(fmt2(matched.salePrice)), after: comma(sale!) },
            { before: fmt2(matched.salePrice), after: sale! },
          );
        }
        const priceTouched = changes.some((c) =>
          ['netCostPrice', 'costPrice', 'salePrice', 'marginPercent'].includes(c.field),
        );
        updates.push({
          rowNumber: row.rowNumber,
          productId: matched.id,
          matchedBy: matchedBy!,
          name: v.name!,
          saleUnit: unit!,
          categoryKey: catKey!,
          subcategoryKey: subKey!,
          subcategoryId,
          vatRatePercent: vat,
          netCostPrice: net,
          costPrice: cost,
          salePrice: sale!,
          marginPercent: margin,
          minStock,
          unitsPerPack,
          changes,
          priceChange: priceTouched
            ? {
                oldNetCostPrice: fmt2(matched.netCostPrice),
                newNetCostPrice: net,
                oldCostPrice: fmt2(matched.costPrice),
                newCostPrice: cost,
                oldSalePrice: fmt2(matched.salePrice),
                newSalePrice: sale!,
                oldMarginPercent:
                  matched.marginPercent === null ? null : fmt2(matched.marginPercent),
                newMarginPercent: margin,
              }
            : null,
          isBelowCost: belowCost,
          priceDown,
        });
      }
    }

    if (belowCost) issue(warnings, 'WARN_BELOW_COST', 'salePrice');
    else if (alreadyBelowCost) issue(warnings, 'WARN_ALREADY_BELOW_COST', 'salePrice');

    // Categorías y subcategorías que se crearían: solo las usan las filas que se importan.
    if (action === 'CREATE' || action === 'UPDATE') {
      if (categoryIsNew) {
        const entry = newCategories.get(catKey!) ?? {
          key: catKey!,
          name: v.categoryName!,
          rowNumbers: [],
        };
        entry.rowNumbers.push(row.rowNumber);
        newCategories.set(catKey!, entry);
        issue(warnings, 'WARN_NEW_CATEGORY', 'category', { name: entry.name });
      }
      if (subcategoryIsNew) {
        const k = `${catKey}\u0000${subKey}`;
        if (!newSubcategories.has(k)) {
          newSubcategories.set(k, {
            categoryKey: catKey!,
            categoryName: categoryIsNew
              ? (newCategories.get(catKey!)?.name ?? v.categoryName!)
              : categoryDisplay!,
            key: subKey!,
            name: v.subcategoryName!,
            isInNewCategory: categoryIsNew,
          });
        }
        issue(warnings, 'WARN_NEW_SUBCATEGORY', 'subcategory', { name: v.subcategoryName! });
      }
    }

    out.push({
      rowNumber: row.rowNumber,
      action,
      matchedBy: matched ? matchedBy : null,
      product: matched ? { id: matched.id, name: matched.name } : null,
      values,
      changes: action === 'UPDATE' ? changes : [],
      errors: action === 'ERROR' ? errors : [],
      warnings,
      isBelowCost: belowCost,
    });
  }

  const newCategoryList = [...newCategories.values()].sort(
    (a, b) => compareNames(a.name, b.name) || (a.key < b.key ? -1 : 1),
  );
  const newSubcategoryList = [...newSubcategories.values()].sort(
    (a, b) => compareNames(a.name, b.name) || compareNames(a.categoryName, b.categoryName),
  );
  const count = (a: ImportRowAction) => out.filter((r) => r.action === a).length;
  const priceDownRowNumbers = updates.filter((u) => u.priceDown).map((u) => u.rowNumber);
  return {
    rows: out,
    totals: {
      rows: out.length,
      create: count('CREATE'),
      update: count('UPDATE'),
      unchanged: count('UNCHANGED'),
      error: count('ERROR'),
      withWarnings: out.filter((r) => r.warnings.length > 0).length,
      initialStockRows: creates.filter((c) => c.initialStock !== null).length,
      priceDown: priceDownRowNumbers.length,
    },
    newCategories: newCategoryList,
    newSubcategories: newSubcategoryList,
    belowCostRowNumbers: out.filter((r) => r.isBelowCost).map((r) => r.rowNumber),
    priceDownRowNumbers,
    creates,
    updates,
  };
}
