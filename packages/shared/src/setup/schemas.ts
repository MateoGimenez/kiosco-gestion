// Primer uso, clave de las copias, acceso por red y datos de ejemplo (docs/api/primer-uso.md, sección 3).
import { z } from 'zod';
import { FullNameSchema, PasswordSchema, UsernameSchema } from '../auth/schemas';

/** Contraseña de los usuarios de los datos de ejemplo. Es pública a propósito: la muestra el login del modo de ejemplo. */
export const DEMO_PASSWORD = 'prueba1234';

export const SetupStatusSchema = z.object({
  /** true si NO hay ningún usuario con rol OWNER (activo o no). En el modo de ejemplo: false. */
  needsSetup: z.boolean(),
  /** Pedido hecho desde la propia PC del kiosco (puerta local y socket loopback). */
  fromThisPc: z.boolean(),
  /** ¿`settings` ya tiene clave pública de las copias? null si `fromThisPc` es false. */
  hasBackupKey: z.boolean().nullable(),
  isDemo: z.boolean(),
  /** Solo en el modo de ejemplo: los usuarios de ejemplo (y su contraseña) para mostrar en el login. */
  demoLogins: z
    .object({
      password: z.string(),
      users: z.array(z.object({ username: z.string(), fullName: z.string(), role: z.string() })),
    })
    .optional(),
});
export type SetupStatus = z.infer<typeof SetupStatusSchema>;

export const BackupKeyPairSchema = z.object({
  publicKey: z.string(),
  /** AGE-SECRET-KEY-PQ-1... SE MUESTRA UNA SOLA VEZ. */
  privateKey: z.string(),
  /** Últimos 8 caracteres de la clave pública (van en la hoja impresa). */
  publicKeyTail: z.string(),
  createdAt: z.string(),
});
export type BackupKeyPair = z.infer<typeof BackupKeyPairSchema>;

/**
 * Ruta de una carpeta de copias: recortada, de 3 a 200 caracteres, sin `..` ni caracteres de control. `absolute` dice qué
 * es una ruta absoluta (Windows: letra de unidad; así nunca pasa `\\servidor\recurso`). La API la usa con la regla de
 * su sistema para poder probarla en Linux; las pantallas usan `BackupFolderPathSchema` (Windows).
 */
export function makeBackupFolderPathSchema(absolute: RegExp, absoluteMessage: string) {
  return (
    z
      .string()
      .trim()
      .min(3, 'Escribí la carpeta completa (por ejemplo, E:\\KioscoCopias).')
      .max(200, 'La ruta es demasiado larga.')
      .regex(absolute, absoluteMessage)
      // eslint-disable-next-line no-control-regex -- justamente se buscan los caracteres de control
      .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Tiene caracteres que no se pueden usar.')
      .refine((v) => !/(^|[\\/])\.\.([\\/]|$)/.test(v), 'No puede llevar "..".')
  );
}

/** Ruta absoluta de Windows (`E:\...`). */
export const BackupFolderPathSchema = makeBackupFolderPathSchema(
  /^[A-Za-z]:\\/,
  'Tiene que empezar con la letra de la unidad (por ejemplo, E:\\).',
);

export const SetupCompleteRequestSchema = z.strictObject({
  storeName: z.string().trim().min(1, 'Ingresá el nombre del kiosco.').max(80),
  owner: z.strictObject({
    username: UsernameSchema,
    fullName: FullNameSchema,
    password: PasswordSchema,
  }),
  /** null = la de la instalación (BACKUP_DIR, por defecto C:\KioscoCopias). */
  backupDir: BackupFolderPathSchema.nullable(),
  /** Pendrive; null = sin segunda copia. */
  backupExtraDir: BackupFolderPathSchema.nullable(),
  /** La publicKey que devolvió backup-key; null solo si `hasBackupKey` ya es true. */
  recipient: z.string().trim().max(4000).nullable(),
});
export type SetupCompleteRequest = z.infer<typeof SetupCompleteRequestSchema>;

export const NetworkAccessSchema = z.object({
  managed: z.boolean(),
  enabled: z.boolean().nullable(),
  addresses: z.array(z.string()),
  /** Redes que el dueño confirmó y que hoy cuentan como "el local" (sin loopback). Vacía si está apagado. */
  networks: z.array(z.string()),
  /** Redes detectadas ahora que todavía no confirmó: no entran hasta que las confirme (PUT con `cidrs`). */
  pendingNetworks: z.array(z.string()),
  ignoredNetworks: z.array(z.string()),
  canChange: z.boolean(),
});
export type NetworkAccess = z.infer<typeof NetworkAccessSchema>;

export const NetworkAccessUpdateSchema = z.strictObject({
  enabled: z.boolean(),
  /**
   * Con `enabled: true`: las redes que el dueño vio en pantalla y confirma (tienen que ser de las detectadas ahora).
   * Sin esto se confirman todas las detectadas. Con `enabled: false` no se manda.
   */
  cidrs: z.array(z.string().trim().min(3).max(60)).max(32).optional(),
});
export type NetworkAccessUpdate = z.infer<typeof NetworkAccessUpdateSchema>;

export const BackupFoldersSchema = z.object({
  backupDir: z.string(),
  backupDirIsDefault: z.boolean(),
  backupExtraDir: z.string().nullable(),
  extraDirAvailable: z.boolean().nullable(),
  canChange: z.boolean(),
});
export type BackupFolders = z.infer<typeof BackupFoldersSchema>;

export const BackupFoldersUpdateSchema = z.strictObject({
  backupDir: BackupFolderPathSchema.nullable(),
  backupExtraDir: BackupFolderPathSchema.nullable(),
});
export type BackupFoldersUpdate = z.infer<typeof BackupFoldersUpdateSchema>;

export const DemoStartResponseSchema = z.object({ url: z.string(), startedNow: z.boolean() });
export type DemoStartResponse = z.infer<typeof DemoStartResponseSchema>;
