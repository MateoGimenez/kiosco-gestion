// Datos iniciales para la PC del kiosco (`npm run db:seed:production`, ADR 006 sección 8 paso 6).
// SIN datos de ejemplo: ni productos, ni proveedores, ni usuarios, ni ventas. Eso es solo de `npm run db:seed` (desarrollo).
//
// Qué deja:
//  - La categoría y la subcategoría "Varios" (margen 0) y el producto especial "Varios" (H-09), que el sistema necesita para vender algo sin código.
//  - Comprueba que estén la fila de configuración y los 5 medios de pago: los crea la migración, no este script.
// El primer dueño se crea aparte con `npm run owner:reset`. Las categorías, los productos y los proveedores reales se cargan
// con la importación de la planilla y desde las pantallas.
// Se puede correr varias veces: no duplica nada. Funciona con el usuario de la aplicación (kiosco_app): solo inserta.
import { loadRootEnvFile } from '../src/config';
import { createPrismaClient } from '../src/db/prisma';

async function main(): Promise<void> {
  loadRootEnvFile(); // no pisa variables ya definidas
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL (ver .env.example).');
  const prisma = createPrismaClient(url);
  try {
    const setting = await prisma.setting.findUnique({ where: { id: 1 } });
    if (!setting) {
      throw new Error(
        'Falta la fila de configuración: aplicá las migraciones (npm run db:migrate:deploy) antes del seed.',
      );
    }
    const methods = await prisma.paymentMethod.count();
    if (methods < 5) {
      throw new Error(`Faltan medios de pago (hay ${methods} de 5): aplicá las migraciones.`);
    }

    // Mismo criterio que el seed de desarrollo: se busca sin distinguir mayúsculas (como los índices únicos).
    const category =
      (await prisma.category.findFirst({
        where: { name: { equals: 'Varios', mode: 'insensitive' } },
      })) ?? (await prisma.category.create({ data: { name: 'Varios', marginPercent: '0' } }));
    const subcategory =
      (await prisma.subcategory.findFirst({
        where: { categoryId: category.id, name: { equals: 'Varios', mode: 'insensitive' } },
      })) ??
      (await prisma.subcategory.create({ data: { categoryId: category.id, name: 'Varios' } }));

    const existing = await prisma.product.findFirst({ where: { isMiscellaneous: true } });
    if (!existing) {
      await prisma.product.create({
        data: {
          name: 'Varios',
          saleUnit: 'UNIT',
          subcategoryId: subcategory.id,
          salePrice: 0, // el precio se escribe a mano al vender
          isMiscellaneous: true,
        },
      });
    }
    console.log(
      `Seed de producción: configuración y ${methods} medios de pago en orden; "Varios" ${existing ? 'ya existía' : 'creado'}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
