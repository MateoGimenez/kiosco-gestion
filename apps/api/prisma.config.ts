// Configuración de Prisma 7 (ADR 001, punto 5): usa el .env de la RAÍZ del repo.
// El cliente se conecta con el adapter de pg (ver src/db/prisma.ts); acá solo se
// configura la CLI (migraciones, generate, seed).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Ruta explícita a la raíz: los scripts corren dentro de apps/api. No pisa variables ya definidas.
const rootEnv = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// PRISMA_TARGET elige a qué base apunta la CLI:
//  - test: DATABASE_URL_TEST (lo usa db:test:prepare, para los tests de integración).
//  - migrate: MIGRATION_DATABASE_URL, la conexión con el usuario DUEÑO de las tablas (kiosco_owner, ADR 006 2.3).
//    En la PC del kiosco la aplicación corre con un usuario sin permiso para cambiar el esquema, así que las
//    migraciones y `db:grants` usan este. Esa variable NO va en el .env: la arma el script de actualización
//    (deploy/windows/update-db.ps1) con la contraseña que se escribe en ese momento.
//  - sin definir: DATABASE_URL (desarrollo: un solo usuario).
const urlVars: Record<string, string> = {
  test: 'DATABASE_URL_TEST',
  migrate: 'MIGRATION_DATABASE_URL',
};
const urlVar = urlVars[process.env.PRISMA_TARGET ?? ''] ?? 'DATABASE_URL';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // No se usa `env()` de prisma/config: lanza un error si la variable no existe, y `prisma generate` (que corre en el
    // `postinstall` de `npm ci`) no se conecta y no la necesita. Con '' (vacío), `generate` funciona sin .env; los
    // comandos que sí se conectan (migrate, db seed, db execute) fallan con un error claro de Prisma por URL vacía.
    // En runtime la aplicación no usa este archivo: se conecta con el adapter de pg y DATABASE_URL (src/db/prisma.ts).
    url: process.env[urlVar] ?? '',
  },
});
