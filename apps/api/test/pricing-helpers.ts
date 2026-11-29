// Ayudas de los tests de la etapa 6: el mundo de datos de docs/api/precios.md sección 10.
import { LoginLimiter } from '../src/modules/auth/login-limiter';
import type { PrismaClient } from '../src/generated/client';
import { PASSWORD, seedProduct, setupWorld, type World } from './catalog-helpers';
import { buildTestApp, clientFor, sessionCookie, testConfig } from './helpers';

export interface PricingWorld extends World {
  remote: ReturnType<typeof clientFor>;
  remoteManager: string;
  supplier3: number;
  supplier4: number;
  /** Golosinas (40 %), Chocolates (50 %), Caramelos (sin margen) y Bebidas > Gaseosas (50 %). */
  golosinas: number;
  chocolates: number;
  caramelos: number;
  bebidas: number;
  gaseosas: number;
  /** Productos A a G y "Varios" de la sección 10. */
  p: { A: number; B: number; C: number; D: number; E: number; F: number; G: number; misc: number };
}

/** Datos de partida de precios.md 10 (paso $ 10, IVA de venta 21 %). */
export async function setupPricingWorld(prisma: PrismaClient): Promise<PricingWorld> {
  const w = await setupWorld(prisma);
  const supplier3 = await prisma.supplier.create({ data: { name: 'Distribuidora Sur' } });
  const supplier4 = await prisma.supplier.create({ data: { name: 'Mayorista Norte' } });
  const golosinas = await prisma.category.create({
    data: { name: 'Golosinas', marginPercent: '40' },
  });
  const chocolates = await prisma.subcategory.create({
    data: { categoryId: golosinas.id, name: 'Chocolates', marginPercent: '50' },
  });
  const caramelos = await prisma.subcategory.create({
    data: { categoryId: golosinas.id, name: 'Caramelos' },
  });
  const bebidas = await prisma.category.create({ data: { name: 'Bebidas', marginPercent: '30' } });
  const gaseosas = await prisma.subcategory.create({
    data: { categoryId: bebidas.id, name: 'Gaseosas', marginPercent: '50' },
  });
  const make = (subcategoryId: number, name: string, data: Parameters<typeof seedProduct>[2]) =>
    seedProduct(prisma, subcategoryId, { saleUnit: 'UNIT', ...data, name });
  const A = await make(chocolates.id, 'Chocolate Águila 100 g', {
    defaultSupplierId: supplier3.id,
  });
  const B = await make(chocolates.id, 'Alfajor triple', {
    netCostPrice: '500',
    costPrice: '605',
    salePrice: '790',
    marginPercent: '30',
    defaultSupplierId: supplier3.id,
  });
  const C = await make(caramelos.id, 'Caramelos masticables', {
    salePrice: '1700',
    defaultSupplierId: supplier3.id,
  });
  const D = await make(caramelos.id, 'Chicle importado', {
    salePrice: '2500',
    defaultSupplierId: supplier3.id,
  });
  const E = await make(chocolates.id, 'Bombón sin costo', {
    netCostPrice: '0',
    costPrice: '0',
    salePrice: '300',
    defaultSupplierId: supplier3.id,
  });
  const F = await make(chocolates.id, 'Turrón', {
    isActive: false,
    defaultSupplierId: supplier3.id,
  });
  const G = await make(caramelos.id, 'Gomitas', {
    salePrice: '1000',
    defaultSupplierId: supplier4.id,
  });
  const misc = await make(caramelos.id, 'Varios', {
    netCostPrice: '0',
    costPrice: '0',
    salePrice: '0',
    isMiscellaneous: true,
  });

  const loginLimiter = new LoginLimiter(testConfig().login);
  const remote = clientFor(buildTestApp('remote', { prisma, loginLimiter }), 'remote');
  const res = await remote.post('/api/auth/login', { username: 'encargado', password: PASSWORD });
  return {
    ...w,
    remote,
    remoteManager: sessionCookie(res),
    supplier3: supplier3.id,
    supplier4: supplier4.id,
    golosinas: golosinas.id,
    chocolates: chocolates.id,
    caramelos: caramelos.id,
    bebidas: bebidas.id,
    gaseosas: gaseosas.id,
    p: { A: A.id, B: B.id, C: C.id, D: D.id, E: E.id, F: F.id, G: G.id, misc: misc.id },
  };
}
