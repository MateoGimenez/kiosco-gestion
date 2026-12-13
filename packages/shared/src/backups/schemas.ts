// Copias de seguridad (docs/api/copias-y-auditoria.md 2). Solo respuestas: no hay pedidos que validar.
import { z } from 'zod';

export const BACKUP_STATES = ['OK', 'RUNNING', 'FAILED', 'STALE', 'NOT_CONFIGURED'] as const;
export const BackupStateSchema = z.enum(BACKUP_STATES);
export type BackupState = z.infer<typeof BackupStateSchema>;

/** Motivo de la copia. En el nombre del archivo: cierre | arranque | control | manual. */
export const BACKUP_REASONS = ['CASH_CLOSE', 'STARTUP', 'AGE_CHECK', 'MANUAL'] as const;
export const BackupReasonSchema = z.enum(BACKUP_REASONS);
export type BackupReason = z.infer<typeof BackupReasonSchema>;

/** Texto del motivo dentro del nombre del archivo. */
export const BACKUP_REASON_FILE_TAGS: Record<BackupReason, string> = {
  CASH_CLOSE: 'cierre',
  STARTUP: 'arranque',
  AGE_CHECK: 'control',
  MANUAL: 'manual',
};

/** Nombre en español del motivo, para la pantalla de copias. */
export const BACKUP_REASON_LABELS: Record<BackupReason, string> = {
  CASH_CLOSE: 'Cierre de caja',
  STARTUP: 'Al prender la PC',
  AGE_CHECK: 'Control automático',
  MANUAL: 'Manual',
};

export const BACKUP_RESULTS = ['OK', 'FAILED'] as const;
export const BackupResultSchema = z.enum(BACKUP_RESULTS);
export type BackupResult = z.infer<typeof BackupResultSchema>;

export const BACKUP_ERROR_CODES = [
  'BACKUP_DISABLED',
  'BACKUP_CONFIG_INVALID',
  'BACKUP_DIR_NOT_WRITABLE',
  'BACKUP_TOOL_NOT_FOUND',
  'BACKUP_TOOL_VERSION',
  'BACKUP_KEY_MISSING',
  'BACKUP_KEY_INVALID',
  'BACKUP_DISK_FULL',
  'BACKUP_DUMP_FAILED',
  'BACKUP_VERIFY_FAILED',
  'BACKUP_ENCRYPT_FAILED',
  'BACKUP_TIMEOUT',
  'BACKUP_ATTACHMENTS_FAILED',
  'BACKUP_INTERRUPTED',
] as const;
export const BackupErrorCodeSchema = z.enum(BACKUP_ERROR_CODES);
export type BackupErrorCode = z.infer<typeof BackupErrorCodeSchema>;

export const BackupCopySchema = z.object({
  /** Solo el nombre, nunca la ruta. */
  fileName: z.string(),
  createdAt: z.string(),
  reason: BackupReasonSchema,
  sizeBytes: z.number().int(),
});
export type BackupCopy = z.infer<typeof BackupCopySchema>;

export const BackupLastAttemptSchema = z.object({
  reason: BackupReasonSchema,
  startedAt: z.string(),
  finishedAt: z.string(),
  result: BackupResultSchema,
  errorCode: BackupErrorCodeSchema.nullable(),
  cashSessionId: z.number().int().nullable(),
});

/** Encargado y dueño. */
export const BackupStatusSchema = z.object({
  state: BackupStateSchema,
  errorCode: BackupErrorCodeSchema.nullable(),
  maxAgeHours: z.number().int(),
  running: z.object({ reason: BackupReasonSchema, startedAt: z.string() }).nullable(),
  hasPendingRun: z.boolean(),
  lastAttempt: BackupLastAttemptSchema.nullable(),
  lastSuccess: BackupCopySchema.nullable(),
  copies: z.array(BackupCopySchema),
  attachments: z.object({
    fileCount: z.number().int(),
    totalBytes: z.number().int(),
    deletedKeptCount: z.number().int(),
  }),
  extraDir: z.object({
    isConfigured: z.boolean(),
    lastResult: z.enum(['OK', 'FAILED', 'NOT_FOUND']).nullable(),
    lastCopyAt: z.string().nullable(),
  }),
  clockWarning: z.boolean(),
  /** Cifrado (ADR 006 6.7). */
  encryption: z.object({
    /** "…" + últimos 8 caracteres de la clave pública en uso; `null` si falta o no sirve. */
    recipientHint: z.string().nullable(),
  }),
  /** El `BACKUP_RESTORE_TEST` más nuevo de la auditoría; `null` si nunca hubo. */
  lastRestoreTest: z
    .object({
      at: z.string(),
      result: z.enum(['OK', 'FAILED']),
      fileName: z.string().nullable(),
    })
    .nullable(),
  /** H-87 a): solo para el dueño. `true` = pasaron más de 31 días sin una prueba exitosa, o la última falló. */
  restoreTestDue: z.boolean().optional(),
  checkedAt: z.string(),
});
export type BackupStatus = z.infer<typeof BackupStatusSchema>;

/** Empleado: solo lo que necesita la pantalla de cierre. */
export const BackupStatusPublicSchema = z.object({
  state: BackupStateSchema,
  lastAttempt: z.object({ result: BackupResultSchema, finishedAt: z.string() }).nullable(),
});
export type BackupStatusPublic = z.infer<typeof BackupStatusPublicSchema>;

/** Campo `backup` de la respuesta del cierre de caja (copias-y-auditoria.md 2.5). */
export const CloseCashSessionBackupSchema = z.object({
  status: z.enum(['STARTED', 'QUEUED', 'NOT_CONFIGURED']),
  requestedAt: z.string(),
});
export type CloseCashSessionBackup = z.infer<typeof CloseCashSessionBackupSchema>;

// --- Reglas de las copias (ADR 006 6.3 y 6.4): constantes del código, no del .env ---------------------------

/** Todas las copias de los últimos N días se guardan (H-18 b). */
export const BACKUP_KEEP_ALL_DAYS = 7;
/** Hasta N días atrás (contando hoy) se guarda la más nueva de cada día (H-18 b). */
export const BACKUP_KEEP_DAILY_DAYS = 30;
/** Nunca quedan menos de N copias en total (protege contra un reloj adelantado). */
export const BACKUP_MIN_COPIES = 7;

/** H-87 a) (decidido por el dueño): días sin una prueba de restauración exitosa a partir de los cuales se avisa. */
export const BACKUP_RESTORE_TEST_MAX_DAYS = 31;
