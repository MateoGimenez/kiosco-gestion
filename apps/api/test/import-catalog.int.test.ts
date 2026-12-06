// Comprueba que el catálogo de partida de la importación (13.1) se arma con los datos del contrato.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { IMPORT_PRODUCT_IDS, seedImportCatalog } from './import-catalog';

const prisma = createTestPrisma();
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe('catálogo de partida de la importación (importacion-productos.md 13.1)', () => {
  it('tiene los 4 productos con sus ids, códigos y stock', async () => {
    await seedImportCatalog(prisma);
    const products = await prisma.product.findMany({ orderBy: { id: 'asc' } });
    expect(products.map((p) => [p.id, p.name, p.barcode, p.isActive])).toEqual([
      [12, 'Coca-Cola 500 ml', '7790895000997', true],
      [51, 'Chocolate Águila 100 g', '7790580123456', true],
      [60, 'Pan de campo', null, true],
      [70, 'Alfajor viejo', '7790000000070', false],
    ]);
    const cola = products[0]!;
    expect(cola.netCostPrice.toString()).toBe('800');
    expect(cola.costPrice.toString()).toBe('968');
    expect(cola.salePrice.toString()).toBe('1450');
    expect(cola.stockQuantity.toString()).toBe('10');
    expect(IMPORT_PRODUCT_IDS.pan).toBe(60);
  });

  it('Fiambres está desactivada y la secuencia de productos sigue después de 70', async () => {
    const c = await seedImportCatalog(prisma);
    const fiambres = await prisma.category.findUniqueOrThrow({
      where: { id: c.categories.fiambres },
    });
    expect(fiambres.isActive).toBe(false);
    const next = await prisma.product.create({
      data: {
        name: 'Nuevo',
        saleUnit: 'UNIT',
        netCostPrice: '50',
        costPrice: '60.50',
        salePrice: '100',
        subcategoryId: c.subcategories.gaseosas,
      },
    });
    expect(next.id).toBe(71);
  });
});
