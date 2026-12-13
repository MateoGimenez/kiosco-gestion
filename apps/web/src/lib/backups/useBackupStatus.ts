import { useQuery } from '@tanstack/react-query';
import { backupKeys, backupsApi } from './api';

/** Estado de las copias, refrescado solo: cada 3 s mientras hay una en curso y cada 5 min si no. */
export function useBackupStatus(enabled = true) {
  return useQuery({
    queryKey: backupKeys.status,
    queryFn: ({ signal }) => backupsApi.status(signal),
    enabled,
    refetchInterval: (query) => (query.state.data?.state === 'RUNNING' ? 3000 : 5 * 60 * 1000),
  });
}
