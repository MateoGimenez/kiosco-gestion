// Botón "Exportar a Excel" (REP-09): baja el archivo con fetch para poder mostrar los errores de la API.
import { useState } from 'react';
import { ERROR_CODES } from '@kiosco/shared';
import { ApiError } from '../../lib/api';
import { downloadExcel } from '../../lib/reports/api';
import { Button } from '../Button';
import { ErrorMessage } from '../ErrorMessage';
import { Notice } from '../Notice';

interface ExportButtonProps {
  /** Ruta completa de la exportación (con los filtros de la pantalla). */
  path: string;
  /** Nombre que se usa si el servidor no manda uno. */
  fallbackName?: string;
  /** Sin datos que exportar (por ejemplo, el rango está mal). */
  disabled?: boolean;
}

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

export function ExportButton({ path, fallbackName = 'reporte.xlsx', disabled }: ExportButtonProps) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; retry: boolean } | null>(null);

  async function run() {
    setBusy(true);
    setSaved(null);
    setFailure(null);
    try {
      setSaved(await downloadExcel(path, fallbackName));
    } catch (error) {
      setFailure(exportErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="export">
      <Button
        variant="secondary"
        disabled={disabled}
        loading={busy}
        onClick={() => void run()}
      >
        {busy ? 'Armando el Excel…' : 'Exportar a Excel'}
      </Button>
      {saved && <Notice variant="success">Listo, se bajó {saved}.</Notice>}
      {failure && (
        <ErrorMessage
          title="No se pudo exportar"
          message={failure.message}
          {...(failure.retry ? { onRetry: () => void run() } : {})}
        />
      )}
    </div>
  );
}
