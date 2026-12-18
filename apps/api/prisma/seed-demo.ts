// Datos de EJEMPLO para la base `kiosco_demo` (ADR 009 sección 13). Se empaqueta como `dist/cli/seed-demo.mjs`.
// No corre nada al importarlo: exporta `seedDemo(prisma)`. Idempotente: si ya está cargado, no duplica.
//
// Qué deja: categorías, ~50 productos de kiosco con stock, proveedores ficticios, 7 días de cajas cerradas con ventas
// (ver `seed-catalog.ts` y `seed-report-samples.ts`) y estos usuarios con contraseña FIJA, que la pantalla de
// ingreso del modo de ejemplo muestra a propósito (no son datos reales ni sirven fuera de la base de ejemplo):
//   prueba     dueño      contraseña prueba1234
//   empleado   empleado   contraseña prueba1234
// Ana, Beto y Lucía (usuarios de las ventas de ejemplo) siguen con contraseña al azar que nadie conoce.
import bcrypt from 'bcryptjs';
import type { PrismaClient } from '../src/generated/client';
import { seedCatalog } from './seed-catalog';

/** Contraseña de los usuarios de ejemplo (se muestra en la pantalla de ingreso del modo de ejemplo). */
export const DEMO_PASSWORD = 'prueba1234';

const DEMO_USERS = [
  { username: 'prueba', fullName: 'Dueño de ejemplo', role: 'OWNER' },
  { username: 'empleado', fullName: 'Empleado de ejemplo', role: 'EMPLOYEE' },
] as const;

/** Carga los datos de ejemplo en la base a la que está conectado `prisma`. Devuelve un resumen en líneas. */
export async function seedDemo(prisma: PrismaClient): Promise<string[]> {
  const lines: string[] = [];
  // Costo bajo a propósito: es una contraseña pública de ejemplo y así la carga es rápida.
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 4);
  for (const u of DEMO_USERS) {
    const found = await prisma.user.findUnique({ where: { username: u.username } });
    if (found) continue;
    await prisma.user.create({
      data: {
        username: u.username,
        fullName: u.fullName,
        role: u.role,
        passwordHash,
        mustChangePassword: false,
      },
    });
    lines.push(`usuario de ejemplo creado: ${u.username}`);
  }
  // El dueño ya existe: el catálogo carga el stock y las ventas a su nombre.
  lines.push(...(await seedCatalog(prisma)).lines);
  return lines;
}
