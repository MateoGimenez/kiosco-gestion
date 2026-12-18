// Datos iniciales para la PC del kiosco (`npm run db:seed:production`, ADR 006 sección 8 paso 6).
// La lógica está en `seed-production-core.ts` (`seedProduction`, importable); acá solo el comando.
import { loadRootEnvFile } from '../src/config';
import { createPrismaClient } from '../src/db/prisma';
import { seedProduction } from './seed-production-core';

async function main(): Promise<void> {
  loadRootEnvFile(); // no pisa variables ya definidas
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL (ver .env.example).');
  const prisma = createPrismaClient(url);
  try {
    console.log(`Seed de producción: ${await seedProduction(prisma)}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
