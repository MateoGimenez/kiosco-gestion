// Avisos generales de copias de seguridad (docs/api/copias-y-auditoria.md 5).
// 1) Para encargado y dueño: solo aparece si hay un problema.
// 2) Para el dueño solo (H-87 a): banda amarilla si hace más de un mes que no se prueba restaurar.
// En la pantalla de venta son una línea fina para no tapar el mostrador.
import { Link, useLocation } from 'react-router';
import { backupAlert, RESTORE_TEST_DUE_TEXT, type BackupAlert } from '../../lib/backups/labels';
import { isFullStatus } from '../../lib/backups/api';
import { useBackupStatus } from '../../lib/backups/useBackupStatus';
import { isManagerOrOwner, useRole } from '../../lib/useRole';

export const BACKUPS_ROUTE = '/copias';

export function BackupBanner() {
  const role = useRole();
  const status = useBackupStatus(isManagerOrOwner(role));
  if (!isManagerOrOwner(role) || !status.data || !isFullStatus(status.data)) return null;
  const alert = backupAlert(status.data);
  // El encargado nunca recibe restoreTestDue; igual se comprueba el rol (solo comodidad visual).
  const restoreDue = role === 'OWNER' && status.data.restoreTestDue === true;
  if (!alert && !restoreDue) return null;
  return (
    <>
      {alert && <Band alert={alert} link="Ver copias de seguridad" />}
      {restoreDue && (
        <Band
          alert={{ tone: 'warn', text: RESTORE_TEST_DUE_TEXT }}
          link="Ir a Copias"
          name="Prueba de restauración pendiente"
        />
      )}
    </>
  );
}

function Band({ alert, link, name }: { alert: BackupAlert; link: string; name?: string }) {
  const { pathname } = useLocation();
  const thin = pathname.startsWith('/vender');
  return (
    <div
      className={`backup-banner backup-banner--${alert.tone}${thin ? ' backup-banner--thin' : ''}`}
      role="status"
      aria-label={name}
    >
      <div className="backup-banner__inner">
        <span className="backup-banner__text">{alert.text}</span>
        {pathname !== BACKUPS_ROUTE && (
          <Link to={BACKUPS_ROUTE} className="backup-banner__link">
            {link}
          </Link>
        )}
      </div>
    </div>
  );
}
