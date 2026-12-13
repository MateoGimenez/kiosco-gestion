// Pedido del estado de las copias de seguridad (docs/api/copias-y-auditoria.md 2.4).
// El encargado y el dueño reciben el estado completo; el empleado, solo lo que necesita el cierre.
import type { BackupStatus, BackupStatusPublic } from '@kiosco/shared';
import { api } from '../api';

export const backupKeys = {
  all: ['backups'] as const,
  status: ['backups', 'status'] as const,
};

export type AnyBackupStatus = BackupStatus | BackupStatusPublic;

/** El estado completo trae la lista de copias; el público no. */
export function isFullStatus(status: AnyBackupStatus): status is BackupStatus {
  return 'copies' in status;
}

export const backupsApi = {
  status: (signal?: AbortSignal) => api.get<AnyBackupStatus>('/api/backups/status', signal),
};
