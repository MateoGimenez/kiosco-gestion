// Botón "Exportar a Excel" (REP-09): baja el archivo con fetch para poder mostrar los errores de la API.
import { useState } from 'react';
import { downloadExcel } from '../../lib/reports/api';
import { exportErrorMessage } from '../../lib/reports/exportErrors';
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
      <Button variant="secondary" disabled={disabled} loading={busy} onClick={() => void run()}>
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
