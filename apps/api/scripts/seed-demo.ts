// `node dist/cli/seed-demo.mjs` (ADR 009 sección 13): carga los datos de ejemplo en la base `kiosco_demo`.
// Usa DEMO_DATABASE_URL (de KIOSCO_ENV_FILE o del entorno). Se niega a correr si la base no es la de ejemplo, así
// nunca llena de productos y ventas de mentira una base real. Repetible: no duplica nada.
import { loadRootEnvFile } from '../src/config';
import { createPrismaClient } from '../src/db/prisma';
import { seedDemo } from '../prisma/seed-demo';

async function main(): Promise<void> {
  loadRootEnvFile();
  const url = process.env.DEMO_DATABASE_URL;
  if (!url) throw new Error('Falta DEMO_DATABASE_URL.');
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/demo/i.test(dbName)) {
    throw new Error('DEMO_DATABASE_URL no apunta a una base de ejemplo: no se carga nada.');
  }
  const prisma = createPrismaClient(url);
  try {
    for (const line of await seedDemo(prisma)) console.log(`Ejemplo: ${line}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'No se pudieron cargar los datos de ejemplo.',
  );
  process.exit(1);
});
