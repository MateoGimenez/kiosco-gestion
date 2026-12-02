// Mensajes de los errores al exportar (docs/api/reportes.md, 13 punto 3 y sección 8).
import { ERROR_CODES } from '@kiosco/shared';
import { ApiError } from '../api';

/** Mensaje claro por código de error (docs/api/reportes.md, 13 punto 3). */
export function exportErrorMessage(error: unknown): { message: string; retry: boolean } {
  if (error instanceof ApiError) {
    switch (error.code) {
      case ERROR_CODES.REPORT_TOO_LARGE:
        return {
          message: 'Son demasiadas filas para un Excel: elegí menos días o más filtros.',
          retry: false,
        };
      case ERROR_CODES.SERVER_BUSY:
        return { message: 'Se está armando otro Excel, probá en unos segundos.', retry: true };
      case ERROR_CODES.REPORT_TIMEOUT:
        return { message: 'Tardó demasiado: probá con menos días.', retry: true };
      case 'VALIDATION_ERROR':
        // El servidor dice qué pasa con el rango (por ejemplo, más de 366 días).
        return { message: error.message, retry: false };
      default:
        return { message: error.message, retry: error.status === 0 };
    }
  }
  return { message: 'No se pudo armar el Excel. Probá de nuevo en un momento.', retry: true };
}
