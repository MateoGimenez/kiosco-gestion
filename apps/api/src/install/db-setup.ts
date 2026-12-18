// Prepara las bases y los usuarios de la PC instalada (ADR 009 sección 3). Lo llama el instalador elevado con el
// `node.exe` propio: `node dist/cli/db-setup.mjs --secrets <secretos.json> --port <puerto de la base>`.
// Hace lo mismo que `deploy/windows/sql/setup-database.sql`, más la base de ejemplo, y es repetible (idempotente).
// Las contraseñas se ponen como verificador SCRAM ya calculado: nunca viajan en claro. Nada de lo que se escribe acá
// (registro, errores) lleva contraseñas.
import pg from 'pg';
import { scramSha256Verifier } from './scram';

/** Claves de `secretos.json` (ADR 009 sección 4). */
export interface InstallSecrets {
  postgres: string;
  kiosco_owner: string;
  kiosco_app: string;
  kiosco_backup: string;
  kiosco_demo: string;
  jwt: string;
}

export const SECRET_KEYS = [
  'postgres',
  'kiosco_owner',
  'kiosco_app',
  'kiosco_backup',
  'kiosco_demo',
  'jwt',
] as const;

/** Error con un código estable (va a stderr como JSON) y un mensaje sin secretos. */
export class DbSetupError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DbSetupError';
  }
}

/** Valida el contenido de `secretos.json`. No devuelve ni muestra valores en los errores. */
export function parseSecrets(raw: unknown): InstallSecrets {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new DbSetupError('SECRETS_INVALID', 'secretos.json no tiene el formato esperado.');
  }
  const obj = raw as Record<string, unknown>;
  const missing = SECRET_KEYS.filter((k) => typeof obj[k] !== 'string' || obj[k] === '');
  if (missing.length > 0) {
    throw new DbSetupError(
      'SECRETS_INVALID',
      `secretos.json: faltan o están vacías las claves ${missing.join(', ')}.`,
    );
  }
  return Object.fromEntries(
    SECRET_KEYS.map((k) => [k, obj[k] as string]),
  ) as unknown as InstallSecrets;
}

/** Nombres de usuarios y bases (los de producción; los tests usan otros para no chocar). */
export interface DbNames {
  owner: string;
  app: string;
  backup: string;
  demo: string;
  db: string;
  testDb: string;
  demoDb: string;
}

export const DEFAULT_NAMES: DbNames = {
  owner: 'kiosco_owner',
  app: 'kiosco_app',
  backup: 'kiosco_backup',
  demo: 'kiosco_demo',
  db: 'kiosco',
  testDb: 'kiosco_prueba',
  demoDb: 'kiosco_demo',
};

export interface DbSetupOptions {
  host?: string;
  port: number;
  /** Usuario con permiso para crear roles y bases (en producción, `postgres`). */
  adminUser?: string;
  adminPassword: string;
  /** Base a la que se conecta primero (`postgres`). */
  adminDatabase?: string;
  /** Contraseñas de los usuarios de la aplicación. */
  passwords: Pick<InstallSecrets, 'kiosco_owner' | 'kiosco_app' | 'kiosco_backup' | 'kiosco_demo'>;
  names?: DbNames;
  /** Configuración regional de las bases nuevas. Por defecto, la de `template1` (la del cluster). */
  locale?: string;
  log?: (message: string) => void;
}

const q = (client: pg.Client, ident: string) => client.escapeIdentifier(ident);

async function connect(o: DbSetupOptions, database: string): Promise<pg.Client> {
  const client = new pg.Client({
    host: o.host ?? '127.0.0.1',
    port: o.port,
    user: o.adminUser ?? 'postgres',
    password: o.adminPassword,
    database,
  });
  try {
    await client.connect();
  } catch (err) {
    // El mensaje de `pg` no lleva la contraseña, pero tampoco se propaga tal cual: solo el código.
    const code = (err as { code?: string } | null)?.code ?? 'desconocido';
    throw new DbSetupError(
      'DB_CONNECT_FAILED',
      `No se pudo conectar con la base de datos (${code}).`,
    );
  }
  return client;
}

/** Crea o actualiza un usuario con su contraseña ya convertida en verificador SCRAM. */
async function ensureRole(client: pg.Client, name: string, password: string): Promise<void> {
  const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name]);
  const attrs = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE';
  if (!rowCount) await client.query(`CREATE ROLE ${q(client, name)} ${attrs}`);
  // `ALTER ROLE` no admite parámetros: el verificador (base64, `$` y `:`) va como literal escapado.
  const verifier = scramSha256Verifier(password);
  await client.query(
    `ALTER ROLE ${q(client, name)} WITH ${attrs} PASSWORD ${client.escapeLiteral(verifier)}`,
  );
}

async function ensureDatabase(
  client: pg.Client,
  name: string,
  owner: string,
  locale: { collate: string; ctype: string },
): Promise<void> {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!rowCount) {
    await client.query(
      `CREATE DATABASE ${q(client, name)} OWNER ${q(client, owner)} ENCODING 'UTF8' TEMPLATE template0 ` +
        `LC_COLLATE ${client.escapeLiteral(locale.collate)} LC_CTYPE ${client.escapeLiteral(locale.ctype)}`,
    );
  } else {
    await client.query(`ALTER DATABASE ${q(client, name)} OWNER TO ${q(client, owner)}`);
  }
}

export async function runDbSetup(o: DbSetupOptions): Promise<void> {
  const names = o.names ?? DEFAULT_NAMES;
  const log = o.log ?? (() => undefined);
  const admin = await connect(o, o.adminDatabase ?? 'postgres');
  try {
    // --- Usuarios (ninguno es superusuario) ---
    await ensureRole(admin, names.owner, o.passwords.kiosco_owner);
    await ensureRole(admin, names.app, o.passwords.kiosco_app);
    await ensureRole(admin, names.backup, o.passwords.kiosco_backup);
    await ensureRole(admin, names.demo, o.passwords.kiosco_demo);
    // kiosco_backup no recibe pg_read_all_data (leería catálogos con los hashes de todos los usuarios).
    await admin.query(
      `DO $$ BEGIN IF pg_has_role(${admin.escapeLiteral(names.backup)}, 'pg_read_all_data', 'MEMBER') THEN ` +
        `EXECUTE format('REVOKE pg_read_all_data FROM %I', ${admin.escapeLiteral(names.backup)}); END IF; END $$`,
    );
    log('Usuarios de la base listos.');

    // --- Bases ---
    let locale: { collate: string; ctype: string };
    if (o.locale) locale = { collate: o.locale, ctype: o.locale };
    else {
      const { rows } = await admin.query<{ datcollate: string; datctype: string }>(
        "SELECT datcollate, datctype FROM pg_database WHERE datname = 'template1'",
      );
      locale = { collate: rows[0]!.datcollate, ctype: rows[0]!.datctype };
    }
    await ensureDatabase(admin, names.db, names.owner, locale);
    await ensureDatabase(admin, names.testDb, names.owner, locale);
    await ensureDatabase(admin, names.demoDb, names.demo, locale);

    // --- Quién puede conectarse a cada base ---
    const grants: { db: string; allow: string[]; deny: string[] }[] = [
      { db: names.db, allow: [names.owner, names.app, names.backup], deny: [names.demo] },
      { db: names.testDb, allow: [names.owner], deny: [names.app, names.backup, names.demo] },
      { db: names.demoDb, allow: [names.demo], deny: [names.owner, names.app, names.backup] },
    ];
    for (const g of grants) {
      await admin.query(`REVOKE ALL ON DATABASE ${q(admin, g.db)} FROM PUBLIC`);
      for (const role of g.deny) {
        await admin.query(`REVOKE ALL ON DATABASE ${q(admin, g.db)} FROM ${q(admin, role)}`);
      }
      for (const role of g.allow) {
        await admin.query(`GRANT CONNECT ON DATABASE ${q(admin, g.db)} TO ${q(admin, role)}`);
      }
    }
    log('Bases creadas y permisos de conexión puestos.');

    // --- Esquema public de cada base: solo el dueño crea objetos ---
    const schemaOwners: [string, string][] = [
      [names.db, names.owner],
      [names.testDb, names.owner],
      [names.demoDb, names.demo],
    ];
    for (const [db, owner] of schemaOwners) {
      const c = await connect(o, db);
      try {
        await c.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
        await c.query(`ALTER SCHEMA public OWNER TO ${q(c, owner)}`);
      } finally {
        await c.end();
      }
    }

    // --- Verificación obligatoria (ADR 006 2.3): las minúsculas con acentos y la ñ ---
    const check = await connect(o, names.db);
    try {
      const { rows } = await check.query<{ v: string }>("SELECT lower('ÁÉÑ') AS v");
      if (rows[0]?.v !== 'áéñ') {
        throw new DbSetupError(
          'LOCALE_CHECK_FAILED',
          'La base no entiende las mayúsculas con acento y la ñ (configuración regional). No se puede seguir.',
        );
      }
    } finally {
      await check.end();
    }
    log('Verificación regional correcta.');
  } finally {
    await admin.end();
  }
}
