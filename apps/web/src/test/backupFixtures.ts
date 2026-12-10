// Datos simulados de la etapa 8: copias de seguridad (siguen los ejemplos de docs/api/copias-y-auditoria.md 2.4).
export const COPY = {
  fileName: 'kiosco_20261206-213512_cierre.dump',
  createdAt: '2026-12-07T00:35:12.000Z',
  reason: 'CASH_CLOSE',
  sizeBytes: 31457280,
};

export const STATUS_OK = {
  state: 'OK',
  errorCode: null,
  maxAgeHours: 12,
  running: null,
  hasPendingRun: false,
  lastAttempt: {
    reason: 'CASH_CLOSE',
    startedAt: '2026-12-07T00:35:12.000Z',
    finishedAt: '2026-12-07T00:35:40.000Z',
    result: 'OK',
    errorCode: null,
    cashSessionId: 152,
  },
  lastSuccess: COPY,
  copies: [
    COPY,
    {
      ...COPY,
      fileName: 'kiosco_20261205-213000_cierre.dump',
      createdAt: '2026-12-06T00:30:00.000Z',
    },
  ],
  attachments: { fileCount: 412, totalBytes: 1288490188, deletedKeptCount: 2 },
  extraDir: { isConfigured: false, lastResult: null, lastCopyAt: null },
  clockWarning: false,
  checkedAt: '2026-12-07T00:36:00.000Z',
};

export const STATUS_FAILED = {
  ...STATUS_OK,
  state: 'FAILED',
  errorCode: 'BACKUP_DISK_FULL',
  lastAttempt: {
    ...STATUS_OK.lastAttempt,
    result: 'FAILED',
    errorCode: 'BACKUP_DISK_FULL',
  },
};

export const STATUS_STALE = { ...STATUS_OK, state: 'STALE' };

export const STATUS_NOT_CONFIGURED = {
  ...STATUS_OK,
  state: 'NOT_CONFIGURED',
  errorCode: 'BACKUP_DISABLED',
  lastAttempt: null,
  lastSuccess: null,
  copies: [],
};

/** Lo que recibe el empleado. */
export function publicStatus(full: {
  state: string;
  lastAttempt: { result: string; finishedAt: string } | null;
}) {
  return {
    state: full.state,
    lastAttempt: full.lastAttempt && {
      result: full.lastAttempt.result,
      finishedAt: full.lastAttempt.finishedAt,
    },
  };
}
