// Llamadas del primer uso, el acceso por red, las carpetas de copias y los datos de ejemplo.
import type { SessionResponse } from '@kiosco/shared';
import { api } from '../api';
import type {
  BackupFolders,
  BackupFoldersUpdate,
  BackupKeyPair,
  DemoStart,
  NetworkAccess,
  SetupCompleteRequest,
  SetupStatus,
} from './types';

export const setupKeys = {
  networkAccess: ['settings', 'network-access'] as const,
  backupFolders: ['settings', 'backup-folders'] as const,
};

export const setupApi = {
  status: (signal?: AbortSignal) => api.get<SetupStatus>('/api/setup/status', signal),
  createBackupKey: () => api.post<BackupKeyPair>('/api/setup/backup-key'),
  complete: (body: SetupCompleteRequest) => api.post<SessionResponse>('/api/setup/complete', body),
  networkAccess: (signal?: AbortSignal) =>
    api.get<NetworkAccess>('/api/settings/network-access', signal),
  /** `cidrs`: las redes que el dueño confirma al prender (o al sumar una nueva). */
  setNetworkAccess: (enabled: boolean, cidrs?: string[]) =>
    api.put<NetworkAccess>(
      '/api/settings/network-access',
      cidrs ? { enabled, cidrs } : { enabled },
    ),
  backupFolders: (signal?: AbortSignal) =>
    api.get<BackupFolders>('/api/settings/backup-folders', signal),
  setBackupFolders: (body: BackupFoldersUpdate) =>
    api.put<BackupFolders>('/api/settings/backup-folders', body),
  startDemo: () => api.post<DemoStart>('/api/demo/start'),
};
