// Datos de ejemplo SOLO PARA DESARROLLO (`npm run db:seed`). Puede correr varias veces sin duplicar nada.
// El contenido (categorías, productos, proveedores, ventas) está en `seed-catalog.ts`; ver ahí los detalles.
//
// Usuarios: el dueño NO se crea acá (así no hay contraseñas de ejemplo que lleguen a producción). Se crea con
// `npm run owner:reset`. Como todo movimiento de stock necesita un usuario, el stock inicial se carga a nombre del
// primer dueño que exista; si todavía no hay ninguno, los productos quedan con stock 0 y alcanza con volver a
// correr `npm run db:seed` después de crear al dueño.
// Los datos de la base de ejemplo del instalador (con usuarios y contraseña conocida) están en `seed-demo.ts`.
import { createPrismaClient } from '../src/db/prisma';
import { seedCatalog } from './seed-catalog';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('El seed es solo para desarrollo: no se corre con NODE_ENV=production.');
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL (ver .env.example).');
  const prisma = createPrismaClient(url);
  try {
    const result = await seedCatalog(prisma);
    for (const line of result.lines) console.log(`Seed: ${line}`);
    if (result.withoutOwner) {
      console.log(
        'Seed: no hay ningún dueño, así que los productos quedaron con stock 0. Creá uno con "npm run owner:reset" y corré "npm run db:seed" otra vez para cargar el stock inicial.',
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
