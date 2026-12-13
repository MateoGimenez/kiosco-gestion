// Resultado de la copia de seguridad que dispara el cierre de caja (docs/api/copias-y-auditoria.md 2.5 y 5).
// Consulta el estado cada 3 segundos hasta que la copia pedida termina (como máximo 5 minutos).
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CloseCashSessionBackup } from '@kiosco/shared';
import { backupKeys, backupsApi } from '../../lib/backups/api';
import { isManagerOrOwner, useRole } from '../../lib/useRole';
import { Notice } from '../Notice';

const POLL_MS = 3000;
const GIVE_UP_MS = 5 * 60 * 1000;
/** Después de este tiempo el pedido ya es historia vieja (por ejemplo, al recargar la pantalla). */
const STALE_MS = 10 * 60 * 1000;

interface Props {
  backup: CloseCashSessionBackup;
  /** Cada cuánto consulta, en milisegundos (solo cambia en los tests). */
  pollMs?: number;
}

export function CloseBackupResult({ backup, pollMs = POLL_MS }: Props) {
  const role = useRole();
  const requestedAt = Date.parse(backup.requestedAt);
  const [mountedAt] = useState(() => Date.now());
  const active = backup.status !== 'NOT_CONFIGURED' && mountedAt - requestedAt < STALE_MS;
  const [timedOut, setTimedOut] = useState(false);

  const status = useQuery({
    queryKey: backupKeys.status,
    queryFn: ({ signal }) => backupsApi.status(signal),
    enabled: active && !timedOut,
    staleTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data;
      const finished = data?.lastAttempt && Date.parse(data.lastAttempt.finishedAt) >= requestedAt;
      return finished && data.state !== 'RUNNING' ? false : pollMs;
    },
  });

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setTimedOut(true), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [active]);

  if (backup.status === 'NOT_CONFIGURED') {
    // El empleado no ve nada; el encargado y el dueño sí, porque tienen que arreglarlo.
    return isManagerOrOwner(role) ? (
      <Notice variant="warning">Las copias de seguridad no están configuradas.</Notice>
    ) : null;
  }
  if (!active) return null;

  const data = status.data;
  const attempt = data?.lastAttempt;
  const finished =
    !!attempt && Date.parse(attempt.finishedAt) >= requestedAt && data.state !== 'RUNNING';

  if (finished) {
    return attempt.result === 'OK' ? (
      <Notice variant="success">
        Copia de seguridad guardada en la PC. Google Drive la sube cuando hay internet: si vas a
        apagar la PC, esperá unos minutos.
      </Notice>
    ) : (
      <Notice variant="warning">
        No se pudo hacer la copia de seguridad. Avisale al encargado.
      </Notice>
    );
  }
  if (timedOut) return <Notice variant="info">La copia sigue en curso.</Notice>;
  return (
    <div className="backup-progress" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>Guardando la copia de seguridad…</span>
    </div>
  );
}
