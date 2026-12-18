// Copias de seguridad (ADR 006 sección 6, contrato docs/api/copias-y-auditoria.md 2). Una copia = `pg_dump` de la base
// + espejo incremental de los adjuntos + retención H-18 b. Reglas que no se pueden romper:
//  - NUNCA frena la venta: la copia corre como proceso aparte y cualquier error queda en el estado, no en la venta.
//  - De a una por vez; un cierre durante una copia deja UNA copia pendiente (varios cierres = una sola copia extra).
//  - Nada con nombre de copia válida aparece en `bases\` hasta que el archivo está completo y verificado.
//  - CIFRADO (ADR 006 6.7): el volcado en claro vive solo en BACKUP_TMP_DIR y se borra SIEMPRE (`finally`); a BACKUP_DIR
//    y al pendrive solo llegan archivos cifrados con `age`. Sin clave pública válida no hay copias (nunca en claro).
//  - La contraseña de `kiosco_backup` viaja en PGPASSWORD y no se registra jamás.
import {
  access,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  stat,
  statfs,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join, parse as parsePath } from 'node:path';
import type { Logger } from 'pino';
import {
  BACKUP_REASON_FILE_TAGS,
  type BackupCopy,
  type BackupErrorCode,
  type BackupReason,
  type BackupState,
  type BackupStatus,
  type BackupStatusPublic,
  type CloseCashSessionBackup,
  BACKUP_RESTORE_TEST_MAX_DAYS,
} from '@kiosco/shared';
import { writeAudit } from '../../audit';
import { applyBackupOverrides, type BackupConfig } from '../../config';
import type { PrismaClient } from '../../generated/client';
import {
  buenosAiresDate,
  formatBackupFileName,
  parseBackupFileName,
  plainDumpName,
} from './backup.naming';
import {
  ageVersion,
  BackupToolError,
  isExpectedAgeFile,
  parseDbUrl,
  pgDumpMajorVersion,
  runAgeEncrypt,
  runAgeInspect,
  runPgDump,
  runPgRestoreList,
  toolExists,
  toolLocation,
} from './backup.dump';
import { LOCK_FILE_NAME, readActiveLock, tryAcquireLock } from './backup.lock';
import {
  mirrorAttachments,
  mirrorStats,
  readPublicKeyFile,
  syncEncryptedMirror,
  writePublicKeyFile,
  type MirrorFs,
} from './backup.mirror';
import { isBackupStale, selectBackupsToDelete } from './backup.retention';

export const BACKUP_BASES_DIR = 'bases';
const PARTIAL_SUFFIX = '.partial';
/** Aviso de cambio de clave que todavía no se pudo auditar (en la carpeta temporal, nunca en la de las copias). */
const PENDING_KEY_AUDIT_FILE = 'auditoria-clave-pendiente.json';
/** `pg_dump` tiene 10 minutos como máximo (ADR 006 6.2). */
export const BACKUP_DUMP_TIMEOUT_MS = 10 * 60_000;
const VERIFY_TIMEOUT_MS = 2 * 60_000;
const AGE_TIMEOUT_MS = 5 * 60_000;
/** Versión mínima de `age` (claves post-cuánticas, ADR 006 6.7.2). */
const AGE_MIN_VERSION = { major: 1, minor: 3 };
/** Control periódico: cada 30 minutos con la misma regla de 12 h (ADR 006 6.2 punto 3). */
export const BACKUP_CHECK_INTERVAL_MS = 30 * 60_000;
/** Espacio libre mínimo: 2 veces la última copia + 500 MB. */
const DISK_EXTRA_BYTES = 500 * 1024 * 1024;
/** Cuánto espera una copia si otro proceso (backup:now) tiene el bloqueo. */
const DEFAULT_LOCK_WAIT_MS = 2 * 60_000;

/** Error de una copia: el código va al estado; el detalle técnico, solo al registro. */
export class BackupError extends Error {
  constructor(
    public readonly code: BackupErrorCode,
    public readonly detail?: string,
  ) {
    super(code);
    this.name = 'BackupError';
  }
}

export interface BackupManagerOptions {
  config: BackupConfig;
  uploadsDir: string;
  logger: Logger;
  /** Para leer la versión del servidor (`SHOW server_version_num`) al revisar la configuración. */
  prisma?: PrismaClient | undefined;
  /**
   * Lee carpeta, carpeta extra y clave pública de `settings` (ADR 009 sección 11); una columna NULL deja el valor del
   * `.env`. Se vuelve a leer al empezar cada copia, sin reiniciar. Por defecto apagado (desarrollo y tests con Prisma de
   * mentira); la API real lo prende. Siempre apagado en el modo de ejemplo.
   */
  useSettings?: boolean;
  /** Reloj (los tests lo adelantan). */
  now?: () => Date;
  // --- Ganchos SOLO PARA TESTS ---
  /** Unidad de una ruta (por defecto, la raíz de la ruta: en Windows, la letra). */
  volumeOf?: (path: string) => string;
  getFreeBytes?: (dir: string) => Promise<number>;
  lockWaitMs?: number;
  /** Reemplazo de las operaciones de disco del espejo (cifrar / copiar). */
  mirrorFs?: Partial<MirrorFs>;
  dumpTimeoutMs?: number;
  /** Espera entre dos copias que caen en el mismo segundo. */
  sameSecondWaitMs?: number;
}

interface LastAttempt {
  reason: BackupReason;
  startedAt: string;
  finishedAt: string;
  result: 'OK' | 'FAILED';
  errorCode: BackupErrorCode | null;
  cashSessionId: number | null;
}

interface PendingRun {
  reason: BackupReason;
  cashSessionId: number | null;
}

export interface BackupRunOutcome {
  result: 'OK' | 'FAILED';
  errorCode: BackupErrorCode | null;
  fileName: string | null;
}

const defaultVolumeOf = (path: string) => parsePath(path).root.toLowerCase();

const defaultFreeBytes = async (dir: string): Promise<number> => {
  const s = await statfs(dir);
  return Number(s.bavail) * Number(s.bsize);
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class BackupManager {
  /** Configuración vigente: la del `.env` con lo que haya en `settings` encima (cambia sin reiniciar). */
  private config: BackupConfig;
  private readonly baseConfig: BackupConfig;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private configError: BackupErrorCode | null;
  private ready = false;
  private current: Promise<void> | null = null;
  private runningInfo: { reason: BackupReason; startedAt: string } | null = null;
  private pending: PendingRun | null = null;
  private lastAttempt: LastAttempt | null = null;
  private abort: AbortController | null = null;
  private timer: NodeJS.Timeout | null = null;
  private extraResult: 'OK' | 'FAILED' | 'NOT_FOUND' | null = null;
  private stopped = false;

  constructor(private readonly options: BackupManagerOptions) {
    this.config = options.config;
    this.baseConfig = options.config;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
    if (!this.config.dir) this.configError = 'BACKUP_DISABLED';
    else if (this.config.problems.length > 0) this.configError = 'BACKUP_CONFIG_INVALID';
    else this.configError = null;
  }

  // --- Revisión de arranque (ADR 006 6.6): nunca frena la API --------------------------------

  /**
   * Revisa la configuración: carpetas, misma unidad, `pg_dump` y su versión. Cualquier problema deja el estado en
   * NOT_CONFIGURED con su código y una línea `error` en el registro, y la API sigue.
   */
  async init(): Promise<void> {
    await this.loadSettings();
    this.ready = false;
    if (this.configError === 'BACKUP_DISABLED') {
      this.logger.info('Copias de seguridad apagadas (BACKUP_DIR vacío).');
      return;
    }
    if (this.configError) {
      this.logger.error({ problems: this.config.problems }, 'Copias de seguridad mal configuradas');
      return;
    }
    const { dir, tmpDir } = this.config as { dir: string; tmpDir: string };
    try {
      const volumeOf = this.options.volumeOf ?? defaultVolumeOf;
      if (volumeOf(dir) !== volumeOf(tmpDir)) {
        throw new BackupError(
          'BACKUP_CONFIG_INVALID',
          'BACKUP_DIR y BACKUP_TMP_DIR están en unidades distintas.',
        );
      }
      for (const folder of [join(dir, BACKUP_BASES_DIR), tmpDir]) {
        try {
          await mkdir(folder, { recursive: true });
          const probe = join(folder, `.escritura-${process.pid}.tmp`);
          await writeFile(probe, 'ok');
          await unlink(probe);
        } catch {
          throw new BackupError(
            'BACKUP_DIR_NOT_WRITABLE',
            'No se puede escribir en una carpeta de copias.',
          );
        }
      }
      const dump = toolLocation(this.config.pgBinDir, 'pg_dump');
      const restore = toolLocation(this.config.pgBinDir, 'pg_restore');
      if (!(await toolExists(dump)) || !(await toolExists(restore))) {
        throw new BackupError('BACKUP_TOOL_NOT_FOUND', 'Faltan pg_dump o pg_restore.');
      }
      let dumpMajor: number;
      try {
        dumpMajor = await pgDumpMajorVersion(dump);
      } catch (err) {
        if (err instanceof BackupToolError && err.kind === 'NOT_FOUND') {
          throw new BackupError('BACKUP_TOOL_NOT_FOUND', 'No se encuentra pg_dump.');
        }
        throw new BackupError('BACKUP_TOOL_NOT_FOUND', 'pg_dump no responde.');
      }
      const serverMajor = await this.serverMajorVersion();
      if (serverMajor !== null && dumpMajor < serverMajor) {
        throw new BackupError(
          'BACKUP_TOOL_VERSION',
          `pg_dump ${dumpMajor} es más viejo que el servidor ${serverMajor}.`,
        );
      }
      await this.checkEncryption();
      await this.cleanPartials();
      this.ready = true;
    } catch (err) {
      this.configError = err instanceof BackupError ? err.code : 'BACKUP_CONFIG_INVALID';
      this.logger.error(
        {
          errorCode: this.configError,
          detail: err instanceof BackupError ? err.detail : undefined,
        },
        'Las copias de seguridad no están funcionando: revisar la configuración',
      );
    }
  }

  private settingsKey(c: BackupConfig): string {
    return JSON.stringify([c.dir, c.extraDir, c.ageRecipient, c.ageRecipientProblem]);
  }

  /** Lee `settings` y deja la configuración vigente (sin revisar carpetas: eso lo hace `init`). Nunca lanza. */
  private async loadSettings(): Promise<boolean> {
    if (!this.options.useSettings || !this.options.prisma) return false;
    try {
      const row = await this.options.prisma.setting.findUnique({
        where: { id: 1 },
        select: { backupDir: true, backupExtraDir: true, backupAgeRecipient: true },
      });
      const next = row ? applyBackupOverrides(this.baseConfig, row) : this.baseConfig;
      const changed = this.settingsKey(next) !== this.settingsKey(this.config);
      this.config = next;
      if (!this.config.dir) this.configError = 'BACKUP_DISABLED';
      else if (this.config.problems.length > 0) this.configError = 'BACKUP_CONFIG_INVALID';
      else if (changed) this.configError = null;
      return changed;
    } catch (err) {
      this.logger.error({ err }, 'No se pudo leer la configuración de copias de la base');
      return false;
    }
  }

  /**
   * Vuelve a leer `settings` y, si cambió algo (carpeta, pendrive o clave), revisa todo de nuevo. Se llama al empezar
   * cada copia y después de cambiar las carpetas o terminar el primer uso. No hace nada si hay una copia en curso.
   */
  async syncSettings(): Promise<void> {
    if (!this.options.useSettings || this.current || this.stopped) return;
    const before = this.settingsKey(this.config);
    await this.loadSettings();
    if (this.settingsKey(this.config) !== before || (!this.ready && this.configError === null)) {
      await this.init();
    }
  }

  /** Revisión del cifrado al arrancar (ADR 006 6.6 y 6.7.7). Nunca escribe el valor de la clave en el registro. */
  private async checkEncryption(): Promise<void> {
    const problem = this.config.ageRecipientProblem;
    if (problem === 'MISSING') {
      throw new BackupError('BACKUP_KEY_MISSING', 'Falta BACKUP_AGE_RECIPIENT.');
    }
    if (problem === 'PRIVATE_KEY') {
      this.logger.error(
        'En BACKUP_AGE_RECIPIENT hay una clave PRIVADA: borrala del .env y generá un par nuevo (la que estaba ahí ya no es secreta).',
      );
      throw new BackupError('BACKUP_KEY_INVALID', 'BACKUP_AGE_RECIPIENT es una clave privada.');
    }
    if (problem === 'INVALID' || !this.config.ageRecipient) {
      throw new BackupError(
        'BACKUP_KEY_INVALID',
        'BACKUP_AGE_RECIPIENT no es una clave pública age1pq1…',
      );
    }
    const age = toolLocation(this.config.ageBinDir, 'age');
    const inspect = toolLocation(this.config.ageBinDir, 'age-inspect');
    if (!(await toolExists(age)) || !(await toolExists(inspect))) {
      throw new BackupError('BACKUP_TOOL_NOT_FOUND', 'Faltan age o age-inspect.');
    }
    let version: Awaited<ReturnType<typeof ageVersion>>;
    try {
      version = await ageVersion(age);
      await ageVersion(inspect); // age-inspect también tiene que responder
    } catch {
      throw new BackupError('BACKUP_TOOL_NOT_FOUND', 'age o age-inspect no responden.');
    }
    if (
      version.major < AGE_MIN_VERSION.major ||
      (version.major === AGE_MIN_VERSION.major && version.minor < AGE_MIN_VERSION.minor)
    ) {
      throw new BackupError('BACKUP_TOOL_VERSION', 'age es más viejo que la 1.3.');
    }
    // Prueba real: cifrar un texto con esa clave.
    const tmpDir = this.config.tmpDir!;
    const plain = join(tmpDir, `prueba-${process.pid}.txt${PARTIAL_SUFFIX}`);
    const enc = join(tmpDir, `prueba-${process.pid}.txt.age${PARTIAL_SUFFIX}`);
    try {
      await writeFile(plain, 'prueba de cifrado');
      await runAgeEncrypt(age, this.config.ageRecipient, plain, enc, {
        timeoutMs: 30_000,
      });
      const info = await runAgeInspect(inspect, enc, { timeoutMs: 30_000 });
      if (!isExpectedAgeFile(info, Buffer.byteLength('prueba de cifrado')))
        throw new Error('forma');
    } catch {
      throw new BackupError('BACKUP_KEY_INVALID', 'age no aceptó la clave pública.');
    } finally {
      await unlink(plain).catch(() => undefined);
      await unlink(enc).catch(() => undefined);
    }
  }

  private async serverMajorVersion(): Promise<number | null> {
    if (!this.options.prisma) return null;
    try {
      const rows = (await this.options.prisma.$queryRaw`SHOW server_version_num`) as {
        server_version_num: string;
      }[];
      const num = Number(rows[0]?.server_version_num);
      return Number.isFinite(num) ? Math.floor(num / 10_000) : null;
    } catch {
      this.logger.warn('No se pudo leer la versión del servidor de base de datos para las copias.');
      return null;
    }
  }

  /** Borra los `.partial` de una copia cortada, si no hay otra copia en curso (archivo de bloqueo). */
  private async cleanPartials(): Promise<void> {
    const tmpDir = this.config.tmpDir!;
    if (await readActiveLock(tmpDir, () => this.now().getTime())) return;
    let removed = 0;
    // También los restos de una copia cortada en el pendrive (`<extra>\bases\*.partial`).
    const folders = [tmpDir];
    if (this.config.extraDir) folders.push(join(this.config.extraDir, BACKUP_BASES_DIR));
    for (const folder of folders) {
      for (const name of await readdir(folder).catch(() => [] as string[])) {
        if (name.endsWith(PARTIAL_SUFFIX)) {
          await unlink(join(folder, name)).catch(() => undefined);
          removed += 1;
        }
      }
    }
    if (removed > 0) this.logger.warn({ removed }, 'Se borraron restos de una copia cortada');
  }

  /** Borra todos los `.partial` de la carpeta temporal. Solo se llama con el bloqueo de copias ya tomado. */
  private async cleanTmpPartials(tmpDir: string): Promise<void> {
    let removed = 0;
    for (const name of await readdir(tmpDir).catch(() => [] as string[])) {
      if (name.endsWith(PARTIAL_SUFFIX)) {
        await unlink(join(tmpDir, name)).catch(() => undefined);
        removed += 1;
      }
    }
    if (removed > 0) this.logger.warn({ removed }, 'Se borraron restos de una copia cortada');
  }

  get isConfigured(): boolean {
    return this.ready && this.configError === null;
  }

  // --- Disparadores -----------------------------------------------------------------------------

  /**
   * Pide una copia (cierre de caja, control, arranque). Responde enseguida, sin esperar la copia:
   * `STARTED` (arrancó), `QUEUED` (había otra en curso: queda una pendiente) o `NOT_CONFIGURED`.
   */
  requestBackup(reason: BackupReason, cashSessionId: number | null = null): CloseCashSessionBackup {
    const requestedAt = this.now().toISOString();
    if (!this.isConfigured || this.stopped) return { status: 'NOT_CONFIGURED', requestedAt };
    if (this.current) {
      // Una sola pendiente: varios cierres seguidos generan una sola copia extra.
      this.pending = {
        reason,
        cashSessionId: cashSessionId ?? this.pending?.cashSessionId ?? null,
      };
      return { status: 'QUEUED', requestedAt };
    }
    this.startRun(reason, cashSessionId);
    return { status: 'STARTED', requestedAt };
  }

  /** Corre una copia y espera el resultado (`backup:now`). Si ya hay una en curso, espera a que termine y hace otra. */
  async runNow(reason: BackupReason = 'MANUAL'): Promise<BackupRunOutcome> {
    await this.syncSettings();
    if (!this.isConfigured) {
      return {
        result: 'FAILED',
        errorCode: this.configError ?? 'BACKUP_CONFIG_INVALID',
        fileName: null,
      };
    }
    // Se espera un hueco y se toma el turno sin ceder el control en el medio: así `current` queda marcado (el estado
    // muestra RUNNING y un pedido nuevo queda en cola) y nunca corren dos copias a la vez en este proceso.
    do await this.whenIdle();
    while (this.current);
    if (this.stopped) {
      return { result: 'FAILED', errorCode: 'BACKUP_INTERRUPTED', fileName: null };
    }
    return this.track(this.execute(reason, null));
  }

  /** Revisa la edad de la última copia y, si pasó `BACKUP_MAX_AGE_HOURS`, hace una. Devuelve si arrancó una. */
  async checkAge(reason: 'STARTUP' | 'AGE_CHECK'): Promise<boolean> {
    await this.syncSettings();
    if (!this.isConfigured || this.stopped || this.current) return false;
    try {
      const newest = (await this.listCopies())[0];
      if (
        !isBackupStale(
          newest ? new Date(newest.createdAt) : null,
          this.now(),
          this.config.maxAgeHours,
        )
      ) {
        return false;
      }
    } catch (err) {
      this.logger.error({ err }, 'No se pudo revisar la última copia');
      return false;
    }
    return this.requestBackup(reason).status === 'STARTED';
  }

  /** Control cada 30 minutos con la misma regla (ADR 006 6.2 punto 3). */
  startSchedule(intervalMs: number = BACKUP_CHECK_INTERVAL_MS): void {
    this.stopSchedule();
    this.timer = setInterval(() => void this.checkAge('AGE_CHECK'), intervalMs);
    this.timer.unref();
  }

  stopSchedule(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Parada ordenada: no acepta más pedidos, corta la copia en curso (borra su temporal) y espera. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.stopSchedule();
    this.pending = null;
    this.abort?.abort();
    await this.whenIdle();
  }

  /** Espera a que no haya copias en curso ni pendientes. */
  async whenIdle(): Promise<void> {
    while (this.current) {
      await this.current.catch(() => undefined);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  private startRun(reason: BackupReason, cashSessionId: number | null): void {
    void this.track(this.execute(reason, cashSessionId));
  }

  /** Marca la copia como "en curso" y, al terminar, arranca la pendiente si hay una. Devuelve la misma copia. */
  private track<T>(run: Promise<T>): Promise<T> {
    this.current = run
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.current = null;
        const next = this.pending;
        this.pending = null;
        if (next && !this.stopped) this.startRun(next.reason, next.cashSessionId);
      });
    return run;
  }

  // --- Una copia --------------------------------------------------------------------------------

  private async execute(
    reason: BackupReason,
    cashSessionId: number | null,
  ): Promise<BackupRunOutcome> {
    // Carpeta, pendrive y clave pueden haber cambiado desde la última copia (se leen al empezar cada una).
    if (this.options.useSettings) {
      const before = this.settingsKey(this.config);
      if ((await this.loadSettings()) || this.settingsKey(this.config) !== before)
        await this.init();
    }
    const startedAt = this.now();
    this.runningInfo = { reason, startedAt: startedAt.toISOString() };
    this.abort = new AbortController();
    this.logger.info({ reason, cashSessionId }, 'Copia de seguridad: empieza');
    let outcome: BackupRunOutcome;
    try {
      outcome = await this.performBackup(reason, this.abort.signal);
    } catch (err) {
      const code: BackupErrorCode = err instanceof BackupError ? err.code : 'BACKUP_DUMP_FAILED';
      // Nada de contraseñas: el detalle viene de mensajes ya limpios (BackupToolError redacta la clave).
      this.logger.error(
        { errorCode: code, detail: err instanceof BackupError ? err.detail : undefined, reason },
        'Copia de seguridad: falló',
      );
      if (!(err instanceof BackupError))
        this.logger.error({ err }, 'Copia de seguridad: error inesperado');
      outcome = { result: 'FAILED', errorCode: code, fileName: null };
    }
    this.lastAttempt = {
      reason,
      startedAt: startedAt.toISOString(),
      finishedAt: this.now().toISOString(),
      result: outcome.result,
      errorCode: outcome.errorCode,
      cashSessionId,
    };
    this.runningInfo = null;
    this.abort = null;
    return outcome;
  }

  private async performBackup(
    reason: BackupReason,
    signal: AbortSignal,
  ): Promise<BackupRunOutcome> {
    const { dir, tmpDir, databaseUrl, ageRecipient } = this.config as {
      dir: string;
      tmpDir: string;
      databaseUrl: string;
      ageRecipient: string;
    };
    const started = Date.now();
    const basesDir = join(dir, BACKUP_BASES_DIR);
    const age = toolLocation(this.config.ageBinDir, 'age');
    const inspect = toolLocation(this.config.ageBinDir, 'age-inspect');

    // 1) Una sola copia en toda la PC (servicio y backup:now).
    const release = await this.acquireLock(tmpDir, signal);

    // Temporales: el volcado EN CLARO y el cifrado a medio escribir. El de en claro se borra siempre (finally).
    let plainPartial: string | null = null;
    let encPartial: string | null = null;
    try {
      // Con el bloqueo tomado nadie más escribe acá: cualquier `.partial` es resto de una copia cortada (y puede ser
      // la base entera en claro).
      await this.cleanTmpPartials(tmpDir);

      // 2) Espacio libre.
      const free = await (this.options.getFreeBytes ?? defaultFreeBytes)(tmpDir);
      const newest = (await this.listCopies())[0];
      if (free < 2 * (newest?.sizeBytes ?? 0) + DISK_EXTRA_BYTES) {
        throw new BackupError('BACKUP_DISK_FULL', 'Poco espacio libre en el disco.');
      }

      // 3) Nombre (si cae en el mismo segundo que otra copia, espera un segundo).
      let name = formatBackupFileName(this.now(), reason);
      while (await exists(join(basesDir, name))) {
        await sleep(this.options.sameSecondWaitMs ?? 1000);
        name = formatBackupFileName(this.now(), reason);
      }
      plainPartial = join(tmpDir, `${plainDumpName(name)}${PARTIAL_SUFFIX}`);
      encPartial = join(tmpDir, `${name}${PARTIAL_SUFFIX}`);

      // 4) pg_dump (en claro) a la carpeta temporal, que el usuario de Windows no puede leer ni sube Drive.
      const conn = parseDbUrl(databaseUrl);
      try {
        await runPgDump(toolLocation(this.config.pgBinDir, 'pg_dump'), conn, plainPartial, {
          timeoutMs: this.options.dumpTimeoutMs ?? BACKUP_DUMP_TIMEOUT_MS,
          signal,
        });
      } catch (err) {
        throw mapToolError(err, 'BACKUP_DUMP_FAILED');
      }

      // 5) Verificación ANTES de cifrar (después la PC ya no puede abrir la copia).
      try {
        await runPgRestoreList(toolLocation(this.config.pgBinDir, 'pg_restore'), plainPartial, {
          timeoutMs: VERIFY_TIMEOUT_MS,
          signal,
        });
      } catch (err) {
        throw mapToolError(err, 'BACKUP_VERIFY_FAILED');
      }

      // 6) Cifrado y control sin la clave: `age-inspect` tiene que reconocer un archivo age post-cuántico del mismo tamaño.
      const plainSize = (await stat(plainPartial)).size;
      try {
        await runAgeEncrypt(age, ageRecipient, plainPartial, encPartial, {
          timeoutMs: AGE_TIMEOUT_MS,
          signal,
        });
        const info = await runAgeInspect(inspect, encPartial, {
          timeoutMs: VERIFY_TIMEOUT_MS,
          signal,
        });
        if (!isExpectedAgeFile(info, plainSize)) {
          throw new BackupError('BACKUP_ENCRYPT_FAILED', 'El archivo cifrado no es el esperado.');
        }
      } catch (err) {
        if (err instanceof BackupError) throw err;
        throw mapToolError(err, 'BACKUP_ENCRYPT_FAILED');
      }

      // 7) Se borra el volcado en claro ya mismo (y, pase lo que pase, en el finally).
      await unlink(plainPartial);
      plainPartial = null;

      // 8) A disco de verdad y renombre final: a Drive solo llega un archivo cifrado y completo.
      const handle = await open(encPartial, 'r+');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      const finalPath = join(basesDir, name);
      await rename(encPartial, finalPath);
      encPartial = null;
      const size = (await stat(finalPath)).size;

      if (signal.aborted) throw new BackupError('BACKUP_INTERRUPTED', 'Se cortó la copia.');

      // 9) Espejo de adjuntos cifrado (después de la base: todo adjunto de la base ya estaba en disco, ADR 005 punto 5).
      //    Si la clave cambió, primero se vuelve a cifrar todo el espejo (6.7.6).
      const now = this.now();
      const today = buenosAiresDate(now);
      const previousKey = await readPublicKeyFile(dir);
      const keyChanged = previousKey !== ageRecipient;
      const mirrorFs = this.mirrorFs(age, ageRecipient, signal);
      const mirror = await mirrorAttachments({
        uploadsDir: this.options.uploadsDir,
        root: dir,
        today,
        now,
        logger: this.logger,
        fs: mirrorFs,
        reencrypt: keyChanged,
      });
      if (mirror.failed > 0) {
        this.logger.error(
          { failed: mirror.failed },
          'La base quedó copiada, pero no todos los adjuntos',
        );
        throw new BackupError('BACKUP_ATTACHMENTS_FAILED', `${mirror.failed} adjuntos sin copiar.`);
      }
      // Recién con todo el espejo cifrado con la clave nueva se anota `CLAVE-PUBLICA.txt` (y se audita el cambio).
      if (keyChanged) await this.recordKeyChange(dir, tmpDir, previousKey, ageRecipient);
      // Si una auditoría anterior quedó pendiente (falló la base), se reintenta ahora.
      await this.flushPendingKeyAudit(tmpDir);

      // 10) Segunda copia (pendrive): copia lo ya cifrado. Si falla o no está, la principal igual quedó hecha.
      await this.copyToExtra(finalPath, name, now, today, ageRecipient, mirrorFs);

      // 11) Retención H-18 b: solo después de una copia completa.
      const deleted = await this.applyRetention(basesDir, now);
      this.logger.info(
        {
          reason,
          fileName: name,
          sizeBytes: size,
          durationMs: Date.now() - started,
          attachmentsCopied: mirror.copied,
          attachmentsMoved: mirror.moved,
          copiesDeleted: deleted,
        },
        'Copia de seguridad: lista',
      );
      return { result: 'OK', errorCode: null, fileName: name };
    } finally {
      // El volcado en claro NUNCA se queda: se borra aunque algo haya fallado (ADR 006 6.7.4 paso 6).
      if (plainPartial) await unlink(plainPartial).catch(() => undefined);
      if (encPartial) await unlink(encPartial).catch(() => undefined);
      await release();
    }
  }

  /** Operaciones de disco del espejo: cifrar con `age` y copiar (los tests pueden reemplazarlas). */
  private mirrorFs(age: { command: string }, recipient: string, signal: AbortSignal): MirrorFs {
    return {
      encryptFile:
        this.options.mirrorFs?.encryptFile ??
        (async (from, to) => {
          await runAgeEncrypt(age, recipient, from, to, { timeoutMs: AGE_TIMEOUT_MS, signal });
        }),
      copyFile: this.options.mirrorFs?.copyFile ?? copyFile,
    };
  }

  /**
   * Cambio de clave (ADR 006 6.7.6). Con el espejo ya cifrado con la clave nueva se anota `CLAVE-PUBLICA.txt` (así las
   * copias siguientes NO vuelven a cifrar todo) y se audita. Si la auditoría falla, el aviso queda en un archivo
   * pendiente en la carpeta temporal y se reintenta en la próxima copia: no se pierde el evento ni se repite el trabajo.
   */
  private async recordKeyChange(
    dir: string,
    tmpDir: string,
    previousKey: string | null,
    newKey: string,
  ): Promise<void> {
    if (previousKey === null) {
      await writePublicKeyFile(dir, newKey);
      return;
    }
    this.logger.warn(
      { oldKeyEnd: keyEnd(previousKey), newKeyEnd: keyEnd(newKey) },
      'Cambió la clave pública de las copias: el espejo se volvió a cifrar',
    );
    if (this.options.prisma) {
      // Primero el pendiente (si no se puede escribir, no se anota la clave y la próxima copia repite todo).
      await writeFile(
        join(tmpDir, PENDING_KEY_AUDIT_FILE),
        JSON.stringify({ oldKeyEnd: keyEnd(previousKey), newKeyEnd: keyEnd(newKey) }),
        'utf8',
      );
    }
    await writePublicKeyFile(dir, newKey);
  }

  /** Registra en la auditoría un cambio de clave que había quedado pendiente. Nunca hace fallar la copia. */
  private async flushPendingKeyAudit(tmpDir: string): Promise<void> {
    const prisma = this.options.prisma;
    if (!prisma) return;
    const file = join(tmpDir, PENDING_KEY_AUDIT_FILE);
    let details: { oldKeyEnd: string; newKeyEnd: string };
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
      if (typeof raw.oldKeyEnd !== 'string' || typeof raw.newKeyEnd !== 'string') {
        await unlink(file).catch(() => undefined);
        return;
      }
      details = { oldKeyEnd: raw.oldKeyEnd, newKeyEnd: raw.newKeyEnd };
    } catch {
      return; // no hay nada pendiente
    }
    try {
      await writeAudit(prisma, {
        action: 'BACKUP_KEY_CHANGED',
        entityType: 'Backup',
        details,
        channel: 'SCRIPT',
      });
      await unlink(file).catch(() => undefined);
    } catch (err) {
      this.logger.error(
        { err },
        'No se pudo registrar el cambio de clave en la auditoría: se reintenta en la próxima copia',
      );
    }
  }

  /** Toma el archivo de bloqueo; si otro proceso tiene una copia en curso, espera (hasta `lockWaitMs`). */
  private async acquireLock(tmpDir: string, signal: AbortSignal): Promise<() => Promise<void>> {
    const waitMs = this.options.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS;
    const deadline = Date.now() + waitMs;
    for (;;) {
      const release = await tryAcquireLock(tmpDir, () => this.now().getTime());
      if (release) return release;
      if (signal.aborted)
        throw new BackupError('BACKUP_INTERRUPTED', 'Se cortó esperando el bloqueo.');
      if (Date.now() >= deadline) {
        throw new BackupError('BACKUP_TIMEOUT', 'Hay otra copia en curso que no termina.');
      }
      await sleep(Math.min(1000, Math.max(waitMs / 10, 10)));
    }
  }

  private async applyRetention(basesDir: string, now: Date): Promise<number> {
    const names = await readdir(basesDir).catch(() => [] as string[]);
    const { toDelete, clockWarning } = selectBackupsToDelete(names, now);
    if (clockWarning) {
      this.logger.warn('La fecha de la PC parece estar mal: no se borra ninguna copia vieja.');
    }
    for (const name of toDelete) await unlink(join(basesDir, name)).catch(() => undefined);
    return toDelete.length;
  }

  private async copyToExtra(
    finalPath: string,
    name: string,
    now: Date,
    today: string,
    recipient: string,
    mirrorFs: MirrorFs,
  ): Promise<void> {
    const extra = this.config.extraDir;
    if (!extra) return;
    let extraPartial: string | null = null;
    try {
      const info = await stat(extra).catch(() => null);
      if (!info?.isDirectory()) {
        this.extraResult = 'NOT_FOUND';
        this.logger.warn('La carpeta de la segunda copia (pendrive) no está conectada.');
        return;
      }
      const extraBases = join(extra, BACKUP_BASES_DIR);
      await mkdir(extraBases, { recursive: true });
      // Se copia lo que ya está cifrado, byte a byte (nunca se cifra de nuevo ni se copia nada de UPLOADS_DIR).
      const tmp = join(extraBases, `${name}${PARTIAL_SUFFIX}`);
      extraPartial = tmp;
      await mirrorFs.copyFile(finalPath, tmp);
      await rename(tmp, join(extraBases, name));
      extraPartial = null;
      const extraKey = await readPublicKeyFile(extra);
      const mirror = await syncEncryptedMirror({
        mainRoot: this.config.dir!,
        extraRoot: extra,
        today,
        now,
        logger: this.logger,
        fs: mirrorFs,
        rewriteAll: extraKey !== recipient,
      });
      if (mirror.failed > 0) throw new Error('adjuntos sin copiar en la segunda copia');
      await writePublicKeyFile(extra, recipient);
      await this.applyRetention(extraBases, now);
      this.extraResult = 'OK';
    } catch (err) {
      this.extraResult = 'FAILED';
      this.logger.warn({ err }, 'No se pudo hacer la segunda copia (pendrive)');
    } finally {
      // Una copia cortada no deja su `.partial` en el pendrive.
      if (extraPartial) await unlink(extraPartial).catch(() => undefined);
    }
  }

  // --- Estado ------------------------------------------------------------------------------------

  /** Copias válidas de `bases\`, la más nueva primero. */
  async listCopies(): Promise<BackupCopy[]> {
    const dir = this.config.dir;
    if (!dir) return [];
    const names = await readdir(join(dir, BACKUP_BASES_DIR)).catch(() => [] as string[]);
    const copies: (BackupCopy & { sortKey: string })[] = [];
    for (const name of names) {
      const parsed = parseBackupFileName(name);
      if (!parsed) continue;
      const info = await stat(join(dir, BACKUP_BASES_DIR, name)).catch(() => null);
      if (!info?.isFile()) continue;
      copies.push({
        fileName: name,
        createdAt: parsed.createdAt.toISOString(),
        reason: parsed.reason,
        sizeBytes: info.size,
        sortKey: parsed.sortKey,
      });
    }
    copies.sort((a, b) => (a.sortKey < b.sortKey ? 1 : -1));
    return copies.map(({ sortKey: _sortKey, ...copy }) => copy);
  }

  private attachmentStatsCache: {
    fileCount: number;
    totalBytes: number;
    deletedKeptCount: number;
  } | null = null;

  /** Estado para encargado y dueño (`BackupStatus`) o para el empleado (`BackupStatusPublic`). */
  async getStatus(role: 'FULL', opts?: { isOwner?: boolean }): Promise<BackupStatus>;
  async getStatus(role: 'PUBLIC'): Promise<BackupStatusPublic>;
  async getStatus(
    role: 'FULL' | 'PUBLIC',
    opts: { isOwner?: boolean } = {},
  ): Promise<BackupStatus | BackupStatusPublic> {
    const now = this.now();
    const copies = await this.listCopies();
    const newest = copies[0] ?? null;

    let state: BackupState;
    let errorCode: BackupErrorCode | null = null;
    if (!this.isConfigured) {
      state = 'NOT_CONFIGURED';
      errorCode = this.configError ?? 'BACKUP_CONFIG_INVALID';
    } else if (this.current) state = 'RUNNING';
    else if (this.lastAttempt?.result === 'FAILED') {
      state = 'FAILED';
      errorCode = this.lastAttempt.errorCode;
    } else if (
      isBackupStale(newest ? new Date(newest.createdAt) : null, now, this.config.maxAgeHours)
    ) {
      state = 'STALE';
    } else state = 'OK';

    if (role === 'PUBLIC') {
      return {
        state,
        lastAttempt: this.lastAttempt
          ? { result: this.lastAttempt.result, finishedAt: this.lastAttempt.finishedAt }
          : null,
      };
    }

    if (this.config.dir && this.isConfigured && !this.attachmentStatsCache) {
      this.attachmentStatsCache = await mirrorStats(this.config.dir).catch(() => null);
    }
    if (this.config.dir && this.isConfigured && !this.current) {
      // Se actualiza cada vez que no hay una copia en curso: el espejo cambia solo con las copias.
      this.attachmentStatsCache = await mirrorStats(this.config.dir).catch(
        () => this.attachmentStatsCache,
      );
    }
    const extraNewest = this.config.extraDir
      ? await readdir(join(this.config.extraDir, BACKUP_BASES_DIR))
          .then(
            (names) =>
              names
                .map(parseBackupFileName)
                .filter((p) => p !== null)
                .sort((a, b) => (a.sortKey < b.sortKey ? 1 : -1))[0],
          )
          .catch(() => undefined)
      : undefined;
    const names = copies.map((c) => c.fileName);
    const tests = await this.readRestoreTests();
    return {
      state,
      errorCode,
      maxAgeHours: this.config.maxAgeHours,
      running: this.runningInfo,
      hasPendingRun: this.pending !== null,
      lastAttempt: this.lastAttempt,
      lastSuccess: newest,
      copies,
      attachments: this.attachmentStatsCache ?? {
        fileCount: 0,
        totalBytes: 0,
        deletedKeptCount: 0,
      },
      extraDir: {
        isConfigured: this.config.extraDir !== null,
        lastResult: this.extraResult,
        lastCopyAt: extraNewest ? extraNewest.createdAt.toISOString() : null,
      },
      clockWarning: selectBackupsToDelete(names, now).clockWarning,
      encryption: {
        recipientHint: this.config.ageRecipient ? `…${keyEnd(this.config.ageRecipient)}` : null,
      },
      lastRestoreTest: tests.last,
      // H-87 a): solo el dueño recibe el campo.
      ...(opts.isOwner
        ? { restoreTestDue: isRestoreTestDue(tests.last, tests.lastOkAt, now) }
        : {}),
      checkedAt: now.toISOString(),
    };
  }

  /** La última prueba de restauración y la última que salió bien (de la auditoría; sin tablas nuevas). */
  private async readRestoreTests(): Promise<{
    last: BackupStatus['lastRestoreTest'];
    lastOkAt: Date | null;
  }> {
    const prisma = this.options.prisma;
    if (!prisma) return { last: null, lastOkAt: null };
    try {
      const row = await prisma.auditLog.findFirst({
        where: { action: 'BACKUP_RESTORE_TEST' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { createdAt: true, details: true },
      });
      if (!row) return { last: null, lastOkAt: null };
      const d = (row.details ?? {}) as { result?: unknown; fileName?: unknown };
      const result = d.result === 'OK' ? 'OK' : 'FAILED';
      const last = {
        at: row.createdAt.toISOString(),
        result,
        fileName: typeof d.fileName === 'string' ? d.fileName : null,
      } as const;
      if (result === 'OK') return { last, lastOkAt: row.createdAt };
      const ok = await prisma.auditLog.findFirst({
        where: { action: 'BACKUP_RESTORE_TEST', details: { path: ['result'], equals: 'OK' } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { createdAt: true },
      });
      return { last, lastOkAt: ok?.createdAt ?? null };
    } catch (err) {
      this.logger.warn({ err }, 'No se pudo leer la última prueba de restauración');
      return { last: null, lastOkAt: null };
    }
  }

  /** Nombre del archivo de bloqueo (para los tests). */
  static readonly lockFileName = LOCK_FILE_NAME;
  /** Motivos con su texto de archivo (para los tests). */
  static readonly reasonTags = BACKUP_REASON_FILE_TAGS;
}

/** Últimos 8 caracteres de una clave pública (lo único que se muestra o se registra). */
export function keyEnd(key: string): string {
  return key.slice(-8);
}

/**
 * H-87 a) (decidido por el dueño): hay que avisar si nunca hubo una prueba, si la última falló o si pasaron más de
 * `BACKUP_RESTORE_TEST_MAX_DAYS` (31) días desde la última que salió bien.
 */
export function isRestoreTestDue(
  last: { result: 'OK' | 'FAILED' } | null,
  lastOkAt: Date | null,
  now: Date,
): boolean {
  if (!last || last.result === 'FAILED' || !lastOkAt) return true;
  return now.getTime() - lastOkAt.getTime() > BACKUP_RESTORE_TEST_MAX_DAYS * 86_400_000;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Traduce el error de `pg_dump` / `pg_restore` al código de la copia. */
function mapToolError(err: unknown, failedCode: BackupErrorCode): BackupError {
  if (err instanceof BackupToolError) {
    if (err.kind === 'TIMEOUT') return new BackupError('BACKUP_TIMEOUT', err.message);
    if (err.kind === 'ABORTED') return new BackupError('BACKUP_INTERRUPTED', err.message);
    if (err.kind === 'NOT_FOUND') return new BackupError('BACKUP_TOOL_NOT_FOUND', err.message);
    return new BackupError(failedCode, err.message);
  }
  return new BackupError(failedCode, 'Error inesperado al ejecutar la herramienta.');
}
