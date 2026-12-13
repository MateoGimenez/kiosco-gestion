// Esquemas de la importación de productos (docs/api/importacion-productos.md 5). Pedido estricto; respuestas no estrictas.
import { z } from 'zod';
import { CategoryNameSchema } from '../catalog/categories';
import { SaleUnitSchema } from '../catalog/products';
import { PercentInputSchema } from '../common/schemas';
import { normalizeImportCategoryName } from './normalize';
import {
  IMPORT_COLUMNS,
  IMPORT_ROW_ERROR_CODES,
  IMPORT_ROW_WARNING_CODES,
  type ImportRowIssueCode,
} from './constants';

export const ImportColumnSchema = z.enum(IMPORT_COLUMNS);
export const ImportRowActionSchema = z.enum(['CREATE', 'UPDATE', 'UNCHANGED', 'ERROR']);
export type ImportRowAction = z.infer<typeof ImportRowActionSchema>;

const IssueCodeSchema = z.enum([...IMPORT_ROW_ERROR_CODES, ...IMPORT_ROW_WARNING_CODES] as [
  ImportRowIssueCode,
  ...ImportRowIssueCode[],
]);

export const ImportIssueSchema = z.object({
  column: ImportColumnSchema.nullable(),
  code: IssueCodeSchema,
  message: z.string(),
  details: z.record(z.string(), z.unknown()).nullable(),
});
export type ImportIssue = z.infer<typeof ImportIssueSchema>;

const Money = z.string();
const Quantity = z.string();
const Percent = z.string();

export const ImportRowValuesSchema = z.object({
  barcode: z.string().nullable(),
  name: z.string().nullable(),
  categoryName: z.string().nullable(),
  subcategoryName: z.string().nullable(),
  saleUnit: SaleUnitSchema.nullable(),
  vatRatePercent: Percent.nullable(),
  netCostPrice: Money.nullable(),
  costPrice: Money.nullable(),
  salePrice: Money.nullable(),
  marginPercent: Percent.nullable(),
  minStock: Quantity.nullable(),
  unitsPerPack: Quantity.nullable(),
  initialStock: Quantity.nullable(),
});
export type ImportRowValues = z.infer<typeof ImportRowValuesSchema>;

export const IMPORT_CHANGE_FIELDS = [
  'name',
  'subcategory',
  'saleUnit',
  'vatRatePercent',
  'netCostPrice',
  'costPrice',
  'salePrice',
  'marginPercent',
  'minStock',
  'unitsPerPack',
] as const;
export type ImportChangeField = (typeof IMPORT_CHANGE_FIELDS)[number];

export const ImportFieldChangeSchema = z.object({
  field: z.enum(IMPORT_CHANGE_FIELDS),
  before: z.string().nullable(),
  after: z.string().nullable(),
});
export type ImportFieldChange = z.infer<typeof ImportFieldChangeSchema>;

export const ImportPreviewRowSchema = z.object({
  rowNumber: z.number().int(),
  action: ImportRowActionSchema,
  matchedBy: z.enum(['BARCODE', 'NAME']).nullable(),
  product: z.object({ id: z.number().int(), name: z.string() }).nullable(),
  values: ImportRowValuesSchema,
  changes: z.array(ImportFieldChangeSchema),
  errors: z.array(ImportIssueSchema),
  warnings: z.array(ImportIssueSchema),
  isBelowCost: z.boolean(),
});
export type ImportPreviewRow = z.infer<typeof ImportPreviewRowSchema>;

export const ProductImportPreviewSchema = z.object({
  previewHash: z.string(),
  fileName: z.string(),
  totals: z.object({
    rows: z.number().int(),
    create: z.number().int(),
    update: z.number().int(),
    unchanged: z.number().int(),
    error: z.number().int(),
    withWarnings: z.number().int(),
    initialStockRows: z.number().int(),
    priceDown: z.number().int(),
  }),
  newCategories: z.array(z.object({ name: z.string(), rowNumbers: z.array(z.number().int()) })),
  newSubcategories: z.array(
    z.object({ categoryName: z.string(), name: z.string(), isInNewCategory: z.boolean() }),
  ),
  belowCostRowNumbers: z.array(z.number().int()),
  priceDownRowNumbers: z.array(z.number().int()),
  rows: z.array(ImportPreviewRowSchema),
});
export type ProductImportPreview = z.infer<typeof ProductImportPreviewSchema>;

/** Tope de márgenes de categorías nuevas en una confirmación. */
export const IMPORT_MAX_NEW_CATEGORIES = 200;

/** Confirmación: parte `payload` (texto JSON) del multipart; la otra parte es el mismo `.xlsx`. */
export const ConfirmProductImportPayloadSchema = z
  .strictObject({
    previewHash: z.string().regex(/^[0-9a-f]{64}$/, 'La huella no es válida.'),
    clientRequestId: z.uuid('Tiene que ser un UUID.'),
    newCategoryMargins: z
      .array(z.strictObject({ name: CategoryNameSchema, marginPercent: PercentInputSchema }))
      .max(IMPORT_MAX_NEW_CATEGORIES)
      .default([]),
    confirmBelowCost: z.boolean().default(false),
  })
  .superRefine((payload, ctx) => {
    const seen = new Set<string>();
    payload.newCategoryMargins.forEach((m, i) => {
      const key = normalizeImportCategoryName(m.name);
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['newCategoryMargins', i, 'name'],
          message: 'La categoría está repetida.',
        });
      }
      seen.add(key);
    });
  });
export type ConfirmProductImportPayload = z.infer<typeof ConfirmProductImportPayloadSchema>;

export const ProductImportResultSchema = z.object({
  isReplay: z.boolean(),
  importedAt: z.string(),
  auditLogId: z.number().int(),
  totals: z.object({
    created: z.number().int(),
    updated: z.number().int(),
    unchanged: z.number().int(),
    skippedWithErrors: z.number().int(),
    initialStockMovements: z.number().int(),
    newCategories: z.number().int(),
    newSubcategories: z.number().int(),
  }),
  createdProducts: z.array(
    z.object({ rowNumber: z.number().int(), productId: z.number().int(), name: z.string() }),
  ),
  updatedProducts: z.array(
    z.object({ rowNumber: z.number().int(), productId: z.number().int(), name: z.string() }),
  ),
  skippedRowNumbers: z.array(z.number().int()),
  newCategories: z.array(
    z.object({ categoryId: z.number().int(), name: z.string(), marginPercent: Percent }),
  ),
});
export type ProductImportResult = z.infer<typeof ProductImportResultSchema>;
