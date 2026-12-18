// `npm run db:grants`: aplica prisma/sql/grants.sql (permisos de kiosco_app y kiosco_backup, ADR 006 2.3).
// Se corre con el usuario DUEÑO de las tablas, después de cada migración:
//   PRISMA_TARGET=migrate  -> usa MIGRATION_DATABASE_URL (en la PC del kiosco, la arma update-db.ps1).
//   PRISMA_TARGET=test     -> usa DATABASE_URL_TEST.
//   sin definir            -> usa DATABASE_URL.
// Es repetible. En desarrollo (un solo usuario, sin los roles kiosco_*) no hace falta y avisa en vez de fallar a medias.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRootEnvFile } from '../src/config';

const here = fileURLToPath(new URL('.', import.meta.url));
// Respeta KIOSCO_ENV_FILE (PC instalada); sin la variable, el .env de la raíz del repo.
loadRootEnvFile();

/** grants.sql: desde `scripts/` está en `../prisma/sql`; compilado (`dist/cli/`), en `../../prisma/sql`. */
function grantsPath(): string {
  const candidates = [
    resolve(here, '../prisma/sql/grants.sql'),
    resolve(here, '../../prisma/sql/grants.sql'),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error('No se encuentra prisma/sql/grants.sql.');
  return found;
}

const REQUIRED_ROLES = ['kiosco_owner', 'kiosco_app', 'kiosco_backup'];

function pickUrl(): { varName: string; url: string } {
  const varName =
    { test: 'DATABASE_URL_TEST', migrate: 'MIGRATION_DATABASE_URL' }[
      process.env.PRISMA_TARGET ?? ''
    ] ?? 'DATABASE_URL';
  const url = process.env[varName];
  if (!url) throw new Error(`Falta ${varName}.`);
  return { varName, url };
}

async function main(): Promise<void> {
  const { varName, url } = pickUrl();
  const sql = readFileSync(grantsPath(), 'utf8');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ rolname: string }>(
      'SELECT rolname FROM pg_roles WHERE rolname = ANY($1)',
      [REQUIRED_ROLES],
    );
    const missing = REQUIRED_ROLES.filter((r) => !rows.some((x) => x.rolname === r));
    if (missing.length > 0) {
      throw new Error(
        `No existen los usuarios de base: ${missing.join(', ')}. ` +
          'Se crean con deploy/windows/sql/setup-database.sql (solo en la PC del kiosco o para probar los permisos).',
      );
    }
    const { rows: who } = await client.query<{ db: string; usr: string }>(
      'SELECT current_database() AS db, current_user AS usr',
    );
    // El script se manda entero (sin parámetros): PostgreSQL acepta varias sentencias en una sola consulta simple.
    await client.query(sql);
    console.log(
      `Permisos aplicados en la base "${who[0]?.db}" con el usuario "${who[0]?.usr}" (conexión: ${varName}).`,
    );
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
