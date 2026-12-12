// Prueba de restauración mensual (ADR 006 6.7.9): abre la copia cifrada MÁS NUEVA con la clave privada del dueño, la
// restaura en la base fija `kiosco_prueba` (con `kiosco_owner`) y comprueba que tiene datos. La PC no puede hacer esto
// sola (no tiene la clave privada): se corre por consola, con el dueño. Pase lo que pase:
//  - todo lo que se escribió en la carpeta de trabajo se borra (la clave tipeada, el .dump descifrado, los adjuntos),
//  - `kiosco_prueba` queda vacía,
//  - se registra BACKUP_RESTORE_TEST en la auditoría (sin importes ni claves: solo el final de la clave pública).
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Client } from 'pg';
import type { BackupConfig } from '../../config';
import { writeAudit, type Db } from '../../audit';
import { STORED_NAME_PATTERN } from '../purchases/attachments.storage';
import {
  type AgeIdentity,
  BackupToolError,
  parseDbUrl,
  runAgeDecrypt,
  runAgeKeygenPublic,
  runPgRestoreList,
  runTool,
  toolLocation,
} from './backup.dump';
import { MIRROR_DIR } from './backup.mirror';
import { parseBackupFileName } from './backup.naming';

export type RestoreTestStep =
  | 'CONFIG'
  | 'KEY_READ'
  | 'KEY_MISMATCH'
  | 'FIND_COPY'
  | 'DECRYPT'
  | 'LIST'
  | 'RESTORE'
  | 'DATA_CHECK'
  | 'ATTACHMENTS';

/** Qué le decimos a quien hace la prueba cuando un paso falla (en castellano, con qué hacer). */
const STEP_HELP: Record<RestoreTestStep, string> = {
  CONFIG:
    'Falta configurar las copias (revisá BACKUP_DIR, BACKUP_AGE_RECIPIENT y las herramientas).',
  KEY_READ: 'No se pudo leer la clave: revisá el archivo del pendrive o lo que tipeaste del papel.',
  KEY_MISMATCH:
    'Esta clave no es la que usa el sistema. Probá con la otra copia de la clave; si tampoco, alguien pudo cambiar la clave del .env.',
  FIND_COPY: 'No hay ninguna copia para probar.',
  DECRYPT:
    'No se pudo abrir la copia con tu clave (o está dañada o cortada). Probá con la copia anterior o con --file.',
  LIST: 'La copia se abrió pero no tiene un formato de PostgreSQL legible.',
  RESTORE:
    'No se pudo restaurar la copia en la base de prueba (revisá la contraseña de kiosco_owner y que exista kiosco_prueba).',
  DATA_CHECK: 'La copia se restauró pero los datos no son los esperados.',
  ATTACHMENTS: 'Un adjunto descifrado no coincide con el original.',
};

export interface RestoreTestOptions {
  config: BackupConfig;
  uploadsDir: string;
  /** Carpeta de trabajo (`C:\kiosco\data\restaurar`): solo administradores. */
  workDir: string;
  /** Archivo con la clave privada (pendrive). */
  keyFile?: string;
  /** Clave privada tipeada del papel (`--key-prompt`): viaja por entrada estándar a `age`; NUNCA se escribe a disco. */
  keyText?: string;
  /** Una copia puntual (por ejemplo, bajada de Google Drive). Por defecto, la más nueva de `bases\`. */
  file?: string;
  ownerPassword: string;
  ownerUser?: string;
  testDatabase?: string;
  /** Para escribir BACKUP_RESTORE_TEST. */
  audit: Db;
  say: (message: string) => void;
  /** Cuántos adjuntos comprobar (3 en producción). */
  attachmentSamples?: number;
  /** Solo para diagnóstico en tests: recibe el motivo interno (stderr ya sin secretos) del paso que falló. */
  onDiagnostic?: (step: RestoreTestStep, detail: string) => void;
}

export interface RestoreTestOutcome {
  result: 'OK' | 'FAILED';
  failedStep: RestoreTestStep | null;
  message: string;
}

class StepError extends Error {
  constructor(
    public readonly step: RestoreTestStep,
    message?: string,
  ) {
    super(message ?? STEP_HELP[step]);
  }
}

const TIMEOUT_MS = 10 * 60_000;
/**
 * La hora del nombre es la del INICIO de la copia y el volcado toma su foto unos segundos después: una venta de esos
 * segundos puede figurar "después" de la hora del nombre. Se tolera este margen (la regla es "anterior a la copia").
 */
const LAST_SALE_TOLERANCE_MS = 5 * 60_000;
/** Letras que puede tener una clave privada `age` post-cuántica (bech32); se acepta en minúsculas al tipearla. */
const PRIVATE_KEY_PATTERN = /^AGE-SECRET-KEY-PQ-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]+$/;

const dateFmt = new Intl.DateTimeFormat('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const timeFmt = new Intl.DateTimeFormat('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const intFmt = new Intl.NumberFormat('es-AR');

/** `age` escribe la clave en minúsculas o mayúsculas; se normaliza a la forma que `age` espera. */
export function normalizeTypedPrivateKey(text: string): string | null {
  const key = text.replace(/\s+/g, '').toUpperCase();
  return PRIVATE_KEY_PATTERN.test(key) ? key : null;
}

export async function runRestoreTest(o: RestoreTestOptions): Promise<RestoreTestOutcome> {
  const { config } = o;
  const details: Record<string, unknown> = {};
  let sessionDir: string | null = null;
  let step: RestoreTestStep = 'CONFIG';
  let outcome: RestoreTestOutcome;
  const testDb = o.testDatabase ?? 'kiosco_prueba';
  const ownerUser = o.ownerUser ?? 'kiosco_owner';
  const conn = config.databaseUrl ? parseDbUrl(config.databaseUrl) : null;
  const ownerConn = conn
    ? {
        host: conn.host,
        port: conn.port,
        user: ownerUser,
        database: testDb,
        password: o.ownerPassword,
      }
    : null;
  let touchedTestDb = false;

  try {
    if (!config.dir || !config.ageRecipient || !conn || !ownerConn) throw new StepError('CONFIG');
    details.keyEnd = config.ageRecipient.slice(-8);
    const age = toolLocation(config.ageBinDir, 'age');
    const keygen = toolLocation(config.ageBinDir, 'age-keygen');
    const pgRestore = toolLocation(config.pgBinDir, 'pg_restore');

    // Carpeta propia de esta prueba: se borra entera al terminar (todo lo que se escribió, y nada más).
    await mkdir(o.workDir, { recursive: true });
    // Restos de una prueba anterior cortada (ventana cerrada a mitad): el .dump en claro y la base con datos.
    for (const name of await readdir(o.workDir).catch(() => [] as string[])) {
      if (name.startsWith('prueba-')) {
        await rm(join(o.workDir, name), { recursive: true, force: true }).catch(() => undefined);
      }
    }
    await emptyTestDatabase(ownerConn).catch(() => undefined);
    sessionDir = join(o.workDir, `prueba-${randomBytes(6).toString('hex')}`);
    await mkdir(sessionDir, { mode: 0o700 });

    // 1) La clave: se saca la pública de la privada y se compara con la del sistema, ANTES de descifrar nada.
    step = 'KEY_READ';
    let identity: AgeIdentity | null = o.keyFile ? { file: o.keyFile } : null;
    if (o.keyText !== undefined) {
      const normalized = normalizeTypedPrivateKey(o.keyText);
      if (!normalized) {
        throw new StepError(
          'KEY_READ',
          'Lo que tipeaste no parece una clave: tiene que empezar con AGE-SECRET-KEY-PQ-1 y tener solo letras y números.',
        );
      }
      identity = { text: normalized };
    }
    if (!identity) throw new StepError('KEY_READ');
    let derivedPublic: string;
    try {
      derivedPublic = await runAgeKeygenPublic(keygen, identity, { timeoutMs: 30_000 });
    } catch {
      throw new StepError('KEY_READ');
    }
    step = 'KEY_MISMATCH';
    if (derivedPublic !== config.ageRecipient) throw new StepError('KEY_MISMATCH');

    // 2) La copia: la más nueva de bases\ (o la que se indicó).
    step = 'FIND_COPY';
    let copyPath: string;
    if (o.file) {
      copyPath = o.file;
      if (!(await stat(copyPath).catch(() => null))?.isFile()) throw new StepError('FIND_COPY');
    } else {
      const names = (await readdir(join(config.dir, 'bases')).catch(() => [] as string[]))
        .map(parseBackupFileName)
        .filter((p) => p !== null)
        .sort((a, b) => (a.sortKey < b.sortKey ? 1 : -1));
      if (names.length === 0) throw new StepError('FIND_COPY');
      copyPath = join(config.dir, 'bases', names[0]!.fileName);
    }
    const copyName = basename(copyPath);
    details.fileName = copyName;
    const parsed = parseBackupFileName(copyName);

    // 3) Descifrar a la carpeta de trabajo y mirar que PostgreSQL lo lea.
    step = 'DECRYPT';
    const plainPath = join(sessionDir, 'copia.dump');
    try {
      await runAgeDecrypt(age, identity, copyPath, plainPath, { timeoutMs: TIMEOUT_MS });
    } catch {
      throw new StepError('DECRYPT');
    }
    step = 'LIST';
    try {
      await runPgRestoreList(pgRestore, plainPath, { timeoutMs: TIMEOUT_MS });
    } catch {
      throw new StepError('LIST');
    }

    // 4) Restaurar en kiosco_prueba (vacía su esquema, restaura, cuenta).
    step = 'RESTORE';
    const stats = await restoreAndCount(
      ownerConn,
      pgRestore,
      plainPath,
      () => {
        touchedTestDb = true;
      },
      (detail) => o.onDiagnostic?.('RESTORE', detail),
    );
    details.products = stats.products;
    details.sales = stats.sales;
    details.lastSaleAt = stats.lastSaleAt?.toISOString() ?? null;
    step = 'DATA_CHECK';
    if (
      stats.lastSaleAt &&
      parsed &&
      stats.lastSaleAt.getTime() > parsed.createdAt.getTime() + LAST_SALE_TOLERANCE_MS
    ) {
      throw new StepError(
        'DATA_CHECK',
        'La última venta es posterior a la hora de la copia: algo no cierra.',
      );
    }

    // 5) Adjuntos: hasta 3 al azar cuyo original siga en UPLOADS_DIR, comparados por SHA-256.
    step = 'ATTACHMENTS';
    const checked = await checkAttachments({
      mirrorDir: join(config.dir, MIRROR_DIR),
      uploadsDir: o.uploadsDir,
      sessionDir,
      age,
      identity,
      samples: o.attachmentSamples ?? 3,
    });
    details.attachmentsChecked = checked;

    const when = parsed ? dateFmt.format(parsed.createdAt).replace(',', '') : copyName;
    const lastSale = stats.lastSaleAt
      ? `la última venta es de las ${timeFmt.format(stats.lastSaleAt)}`
      : 'todavía no tiene ventas';
    outcome = {
      result: 'OK',
      failedStep: null,
      message:
        `Prueba OK: la copia del ${when} se abrió con tu clave; tiene ${intFmt.format(stats.products)} productos ` +
        `y ${intFmt.format(stats.sales)} ventas; ${lastSale}. ${checked} adjuntos comprobados.`,
    };
  } catch (err) {
    const failed = err instanceof StepError ? err.step : step;
    outcome = {
      result: 'FAILED',
      failedStep: failed,
      message: `La prueba falló (${failed}): ${err instanceof StepError ? err.message : STEP_HELP[failed]}`,
    };
  } finally {
    // Siempre: borrar lo escrito y dejar kiosco_prueba vacía.
    if (sessionDir) await rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
    if (touchedTestDb && ownerConn) await emptyTestDatabase(ownerConn).catch(() => undefined);
  }

  details.result = outcome.result;
  if (outcome.failedStep) details.failedStep = outcome.failedStep;
  try {
    await writeAudit(o.audit, {
      action: 'BACKUP_RESTORE_TEST',
      entityType: 'Backup',
      details: details as never,
      channel: 'SCRIPT',
    });
  } catch {
    o.say('Aviso: no se pudo anotar la prueba en la auditoría.');
  }
  o.say(outcome.message);
  return outcome;
}

interface OwnerConn {
  host: string;
  port: string;
  user: string;
  database: string;
  password: string;
}

async function withClient<T>(c: OwnerConn, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    host: c.host,
    port: Number(c.port),
    user: c.user,
    password: c.password,
    database: c.database,
    connectionTimeoutMillis: 15_000,
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Vacía el esquema de `kiosco_prueba` (la base queda sin tablas). */
async function emptyTestDatabase(c: OwnerConn): Promise<void> {
  await withClient(c, async (client) => {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  });
}

async function restoreAndCount(
  c: OwnerConn,
  pgRestore: { command: string },
  dumpFile: string,
  onTouched: () => void,
  onDiagnostic?: (detail: string) => void,
): Promise<{ products: number; sales: number; lastSaleAt: Date | null }> {
  onTouched();
  try {
    await emptyTestDatabase(c);
    await runTool(
      pgRestore.command,
      [
        '--exit-on-error',
        '--no-owner',
        '--no-privileges',
        '-h',
        c.host,
        '-p',
        c.port,
        '-U',
        c.user,
        '-d',
        c.database,
        dumpFile,
      ],
      { timeoutMs: TIMEOUT_MS, env: { PGPASSWORD: c.password }, redact: [c.password] },
    );
  } catch (err) {
    // El mensaje de BackupToolError ya viene sin la contraseña (`redact`); solo lo ve quien lo pida (tests).
    if (err instanceof Error) {
      onDiagnostic?.(`${err.name}: ${err.message.split(c.password).join('***')}`);
    }
    if (err instanceof BackupToolError || err instanceof Error) throw new StepError('RESTORE');
    throw err;
  }
  return withClient(c, async (client) => {
    const products = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM products');
    const sales = await client.query<{ n: string; last: Date | null }>(
      'SELECT count(*)::text AS n, max(created_at) AS last FROM sales',
    );
    return {
      products: Number(products.rows[0]!.n),
      sales: Number(sales.rows[0]!.n),
      lastSaleAt: sales.rows[0]!.last,
    };
  }).catch(() => {
    throw new StepError(
      'DATA_CHECK',
      'La copia se restauró pero no tiene las tablas de productos y ventas.',
    );
  });
}

async function checkAttachments(a: {
  mirrorDir: string;
  uploadsDir: string;
  sessionDir: string;
  age: { command: string };
  identity: AgeIdentity;
  samples: number;
}): Promise<number> {
  const names = (await readdir(a.mirrorDir).catch(() => [] as string[])).filter(
    (n) => n.endsWith('.age') && STORED_NAME_PATTERN.test(n.slice(0, -4)),
  );
  const withOriginal: string[] = [];
  for (const n of names) {
    if ((await stat(join(a.uploadsDir, n.slice(0, -4))).catch(() => null))?.isFile()) {
      withOriginal.push(n);
    }
  }
  // Al azar, sin repetir.
  const picked = withOriginal
    .map((n) => ({ n, r: randomBytes(4).readUInt32BE() }))
    .sort((x, y) => x.r - y.r)
    .slice(0, a.samples)
    .map((x) => x.n);
  let checked = 0;
  for (const n of picked) {
    const out = join(a.sessionDir, `adjunto-${checked}`);
    try {
      await runAgeDecrypt(a.age, a.identity, join(a.mirrorDir, n), out, { timeoutMs: TIMEOUT_MS });
    } catch {
      throw new StepError('ATTACHMENTS', 'No se pudo abrir un adjunto con tu clave.');
    }
    const [plain, original] = await Promise.all([
      readFile(out),
      readFile(join(a.uploadsDir, n.slice(0, -4))),
    ]);
    const h = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    if (h(plain) !== h(original)) throw new StepError('ATTACHMENTS');
    checked += 1;
  }
  return checked;
}
