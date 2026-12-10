// Aviso general de copias de seguridad para encargado y dueño (docs/api/copias-y-auditoria.md 5).
// Solo aparece si hay un problema. En la pantalla de venta es una línea fina para no tapar el mostrador.
import { Link, useLocation } from 'react-router';
import { backupAlert } from '../../lib/backups/labels';
import { isFullStatus } from '../../lib/backups/api';
import { useBackupStatus } from '../../lib/backups/useBackupStatus';
import { isManagerOrOwner, useRole } from '../../lib/useRole';

export const BACKUPS_ROUTE = '/copias';

export function BackupBanner() {
  const role = useRole();
  const { pathname } = useLocation();
  const status = useBackupStatus(isManagerOrOwner(role));
  if (!isManagerOrOwner(role) || !status.data || !isFullStatus(status.data)) return null;
  const alert = backupAlert(status.data);
  if (!alert) return null;
  const thin = pathname.startsWith('/vender');
  return (
    <div
      className={`backup-banner backup-banner--${alert.tone}${thin ? ' backup-banner--thin' : ''}`}
      role="status"
    >
      <div className="backup-banner__inner">
        <span className="backup-banner__text">{alert.text}</span>
        {pathname !== BACKUPS_ROUTE && (
          <Link to={BACKUPS_ROUTE} className="backup-banner__link">
            Ver copias de seguridad
          </Link>
        )}
      </div>
    </div>
  );
}
