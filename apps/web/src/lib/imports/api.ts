// Pedidos de la importación de productos (docs/api/importacion-productos.md 6 a 8).
import type {
  ConfirmProductImportPayload,
  ProductImportPreview,
  ProductImportResult,
} from '@kiosco/shared';
import { api, apiDownload } from '../api';

export const importsApi = {
  /** Baja la plantilla `.xlsx`. */
  template: (signal?: AbortSignal) => apiDownload('/api/product-imports/template', signal),
  /** Lee la planilla y devuelve la vista previa. No guarda nada. */
  preview: (file: File) => {
    const body = new FormData();
    body.append('file', file);
    return api.upload<ProductImportPreview>('/api/product-imports/preview', body);
  },
  /** Confirma: vuelve a mandar el mismo archivo con la huella, los márgenes y la confirmación de pérdida. */
  confirm: (
    file: File,
    payload: Omit<ConfirmProductImportPayload, 'newCategoryMargins' | 'confirmBelowCost'> & {
      newCategoryMargins: { name: string; marginPercent: string }[];
      confirmBelowCost?: boolean;
    },
  ) => {
    const body = new FormData();
    body.append('payload', JSON.stringify(payload));
    body.append('file', file);
    return api.upload<ProductImportResult>('/api/product-imports', body);
  },
};
