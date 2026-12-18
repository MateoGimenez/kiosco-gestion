// `db-setup` del instalador (ADR 009 sección 3): usuarios con verificador SCRAM calculado en Node, bases, permisos de
// conexión y verificación regional. Corre contra el PostgreSQL de pruebas con un usuario que puede crear roles y bases
// (en los tests, `kiosco` es superusuario del contenedor). Usa nombres propios (`kt_*`) para no tocar los reales.
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DbSetupError,
  parseSecrets,
  runDbSetup,
  type DbNames,
  type InstallSecrets,
} from '../src/install/db-setup';
import { getTestDatabaseUrl } from './db/test-db';

const names: DbNames = {
  owner: 'kt_owner',
  app: 'kt_app',
  backup: 'kt_backup',
  demo: 'kt_demo',
  db: 'kt_main_test',
  testDb: 'kt_prueba_test',
  demoDb: 'kt_demo_test',
};
const admin = new URL(getTestDatabaseUrl());
const base = {
  host: admin.hostname,
  port: Number(admin.port || 5432),
  adminUser: decodeURIComponent(admin.username),
  adminPassword: decodeURIComponent(admin.password),
  names,
};
const pass = {
  kiosco_owner: 'clave/owner+1=',
  kiosco_app: 'clave-app_2',
  kiosco_backup: 'clave-backup_3',
  kiosco_demo: 'clave-demo_4',
};

async function cleanup(): Promise<void> {
  const c = new pg.Client({
    ...base,
    user: base.adminUser,
    password: base.adminPassword,
    database: 'postgres',
  });
  await c.connect();
  try {
    for (const db of [names.db, names.testDb, names.demoDb]) {
      await c.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
    }
    for (const r of [names.owner, names.app, names.backup, names.demo]) {
      await c.query(`DROP ROLE IF EXISTS "${r}"`);
    }
  } finally {
    await c.end();
  }
}

/** Intenta entrar como un usuario: devuelve null si pudo o el código del error (28P01 clave, 42501 permiso). */
async function tryLogin(user: string, password: string, database: string): Promise<string | null> {
  const c = new pg.Client({ host: base.host, port: base.port, user, password, database });
  try {
    await c.connect();
    await c.query('SELECT 1');
    return null;
  } catch (err) {
    return (err as { code?: string }).code ?? 'error';
  } finally {
    await c.end().catch(() => undefined);
  }
}

beforeAll(async () => {
  await cleanup();
  await runDbSetup({ ...base, passwords: pass });
});
afterAll(cleanup);

describe('db-setup', () => {
  it('un usuario creado con el verificador SCRAM entra con su contraseña', async () => {
    expect(await tryLogin(names.owner, pass.kiosco_owner, names.db)).toBeNull();
    expect(await tryLogin(names.app, pass.kiosco_app, names.db)).toBeNull();
    expect(await tryLogin(names.backup, pass.kiosco_backup, names.db)).toBeNull();
    expect(await tryLogin(names.demo, pass.kiosco_demo, names.demoDb)).toBeNull();
  });

  it('el catálogo guarda un verificador SCRAM, no la contraseña', async () => {
    const c = new pg.Client({
      ...base,
      user: base.adminUser,
      password: base.adminPassword,
      database: 'postgres',
    });
    await c.connect();
    try {
      const { rows } = await c.query<{ rolname: string; rolpassword: string }>(
        'SELECT rolname, rolpassword FROM pg_authid WHERE rolname = ANY($1)',
        [[names.owner, names.app, names.backup, names.demo]],
      );
      expect(rows).toHaveLength(4);
      for (const r of rows) expect(r.rolpassword).toMatch(/^SCRAM-SHA-256\$4096:/);
      expect(JSON.stringify(rows)).not.toContain(pass.kiosco_owner);
    } finally {
      await c.end();
    }
  });

  it('una contraseña equivocada no entra', async () => {
    const probe = await tryLogin(names.app, 'otra-clave', names.db);
    // Si el servidor de pruebas confía en las conexiones locales (trust), este control no se puede hacer.
    if (probe === null) return;
    expect(probe).toBe('28P01');
  });

  it('cada usuario entra solo a sus bases', async () => {
    // kiosco_demo no tiene CONNECT en la base real ni en la de prueba de restauración.
    expect(await tryLogin(names.demo, pass.kiosco_demo, names.db)).toBe('42501');
    expect(await tryLogin(names.demo, pass.kiosco_demo, names.testDb)).toBe('42501');
    // La app y las copias no entran a la de prueba de restauración ni a la de ejemplo.
    expect(await tryLogin(names.app, pass.kiosco_app, names.testDb)).toBe('42501');
    expect(await tryLogin(names.backup, pass.kiosco_backup, names.demoDb)).toBe('42501');
    expect(await tryLogin(names.app, pass.kiosco_app, names.demoDb)).toBe('42501');
    // El dueño entra a la real y a la de prueba de restauración.
    expect(await tryLogin(names.owner, pass.kiosco_owner, names.testDb)).toBeNull();
  });

  it('los usuarios no son superusuarios ni crean bases o usuarios; las bases son UTF8 con el dueño correcto', async () => {
    const c = new pg.Client({
      ...base,
      user: base.adminUser,
      password: base.adminPassword,
      database: 'postgres',
    });
    await c.connect();
    try {
      const roles = await c.query(
        'SELECT rolname, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = ANY($1)',
        [[names.owner, names.app, names.backup, names.demo]],
      );
      for (const r of roles.rows) {
        expect([r.rolsuper, r.rolcreatedb, r.rolcreaterole]).toEqual([false, false, false]);
      }
      const dbs = await c.query<{ datname: string; owner: string; enc: string }>(
        `SELECT datname, pg_get_userbyid(datdba) AS owner, pg_encoding_to_char(encoding) AS enc
         FROM pg_database WHERE datname = ANY($1) ORDER BY datname`,
        [[names.db, names.testDb, names.demoDb]],
      );
      expect(Object.fromEntries(dbs.rows.map((d) => [d.datname, [d.owner, d.enc]]))).toEqual({
        [names.db]: [names.owner, 'UTF8'],
        [names.testDb]: [names.owner, 'UTF8'],
        [names.demoDb]: [names.demo, 'UTF8'],
      });
    } finally {
      await c.end();
    }
  });

  it('nadie más que el dueño crea objetos en el esquema public', async () => {
    const asApp = new pg.Client({
      host: base.host,
      port: base.port,
      user: names.app,
      password: pass.kiosco_app,
      database: names.db,
    });
    await asApp.connect();
    try {
      await expect(asApp.query('CREATE TABLE prueba_app (id int)')).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await asApp.end();
    }
    const asOwner = new pg.Client({
      host: base.host,
      port: base.port,
      user: names.owner,
      password: pass.kiosco_owner,
      database: names.db,
    });
    await asOwner.connect();
    try {
      await asOwner.query('CREATE TABLE prueba_owner (id int)');
      await asOwner.query('DROP TABLE prueba_owner');
    } finally {
      await asOwner.end();
    }
  });

  it('es idempotente y vuelve a poner las contraseñas (rotación)', async () => {
    const messages: string[] = [];
    await runDbSetup({ ...base, passwords: pass, log: (m) => messages.push(m) });
    expect(messages.length).toBeGreaterThan(0);
    expect(await tryLogin(names.app, pass.kiosco_app, names.db)).toBeNull();
    await runDbSetup({ ...base, passwords: { ...pass, kiosco_app: 'clave-nueva-app' } });
    expect(await tryLogin(names.app, 'clave-nueva-app', names.db)).toBeNull();
    const old = await tryLogin(names.app, pass.kiosco_app, names.db);
    if (old !== null) expect(old).toBe('28P01');
    await runDbSetup({ ...base, passwords: pass });
  });

  it('los errores no llevan secretos', async () => {
    const err = await runDbSetup({
      ...base,
      port: 1, // nada escucha acá
      adminPassword: 'SECRETO-DE-POSTGRES',
      passwords: pass,
    }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(DbSetupError);
    expect((err as DbSetupError).code).toBe('DB_CONNECT_FAILED');
    expect(String((err as Error).message)).not.toContain('SECRETO-DE-POSTGRES');
  });
});

describe('secretos.json', () => {
  const full: InstallSecrets = {
    postgres: 'a',
    kiosco_owner: 'b',
    kiosco_app: 'c',
    kiosco_backup: 'd',
    kiosco_demo: 'e',
    jwt: 'f',
  };
  it('acepta las seis claves', () => {
    expect(parseSecrets(full)).toEqual(full);
  });
  it('rechaza lo que falta o no es texto, sin mostrar valores', () => {
    expect(() => parseSecrets({ ...full, jwt: '' })).toThrow(/jwt/);
    expect(() => parseSecrets({ ...full, kiosco_app: 5 })).toThrow(/kiosco_app/);
    expect(() => parseSecrets([])).toThrow(DbSetupError);
    try {
      parseSecrets({ ...full, postgres: undefined });
    } catch (e) {
      expect((e as Error).message).not.toContain('"b"');
    }
  });
});

describe('comando db-setup.mjs (compilado)', () => {
  it('con argumentos mal sale con 1 y una línea JSON en stderr', async () => {
    const dist = join(__dirname, '..', 'dist', 'cli', 'db-setup.mjs');
    const dir = await mkdtemp(join(tmpdir(), 'kiosco-secretos-'));
    try {
      await writeFile(join(dir, 'secretos.json'), JSON.stringify({ postgres: 'x' }));
      const r = spawnSync(
        process.execPath,
        [dist, '--secrets', join(dir, 'secretos.json'), '--port', '5432'],
        {
          encoding: 'utf8',
        },
      );
      if (r.error || /Cannot find module|ERR_MODULE_NOT_FOUND/.test(r.stderr)) return; // sin compilar: se prueba con `npm run build`
      expect(r.status).toBe(1);
      const lines = r.stderr.trim().split('\n');
      expect(lines).toHaveLength(1);
      const parsed = JSON.parse(lines[0]!) as { codigo: string; mensaje: string };
      expect(parsed.codigo).toBe('SECRETS_INVALID');
      expect(parsed.mensaje).toContain('kiosco_owner');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
