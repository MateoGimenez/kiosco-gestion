// Tipos del contrato docs/api/primer-uso.md (sección 3). Cuando `@kiosco/shared` exporte
// `shared/setup.ts`, estos tipos se reemplazan por los de ahí sin tocar las pantallas.

export interface SetupStatus {
  /** true si todavía no hay ningún dueño (el asistente falta). */
  needsSetup: boolean;
  /** true si el pedido viene de la propia computadora del kiosco. */
  fromThisPc: boolean;
  hasBackupKey: boolean | null;
  /** true en el proceso de datos de ejemplo. */
  isDemo: boolean;
  /** Solo en el modo de ejemplo: los usuarios de ejemplo y su contraseña. */
  demoLogins?: {
    password: string;
    users: { username: string; fullName: string; role: string }[];
  };
}

export interface BackupKeyPair {
  publicKey: string;
  /** Se ve una sola vez: vive solo en la memoria de la pantalla. Nunca se guarda. */
  privateKey: string;
  publicKeyTail: string;
  createdAt: string;
}

export interface SetupCompleteRequest {
  storeName: string;
  owner: { username: string; fullName: string; password: string };
  backupDir: string | null;
  backupExtraDir: string | null;
  recipient: string | null;
}

export interface NetworkAccess {
  managed: boolean;
  enabled: boolean | null;
  addresses: string[];
  /** Redes confirmadas por el dueño (vacío si está apagado). */
  networks: string[];
  /** Redes detectadas que todavía no confirmó: no cuentan hasta que las confirme. */
  pendingNetworks: string[];
  ignoredNetworks: string[];
  canChange: boolean;
}

export interface BackupFolders {
  backupDir: string;
  backupDirIsDefault: boolean;
  backupExtraDir: string | null;
  extraDirAvailable: boolean | null;
  canChange: boolean;
}

export interface BackupFoldersUpdate {
  backupDir: string | null;
  backupExtraDir: string | null;
}

export interface DemoStart {
  url: string;
  startedNow: boolean;
}

/** Carpeta que el instalador crea y recomienda. */
export const RECOMMENDED_BACKUP_DIR = 'C:\\KioscoCopias';
/** Usuarios y contraseña de los datos de ejemplo (ADR 009, pregunta abierta 2). */
export const DEMO_LOGINS = {
  owner: 'prueba',
  employee: 'empleado',
  password: 'prueba1234',
} as const;
