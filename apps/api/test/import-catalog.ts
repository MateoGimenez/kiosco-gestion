// Catálogo de partida de la importación de productos (docs/api/importacion-productos.md 13.1), con los MISMOS ids
// que usa el contrato (productos 12, 51, 60 y 70) para que los casos de la planilla de prueba (13.2) se lean igual.
import type { PrismaClient } from '../src/generated/client';

export interface ImportCatalog {
  categories: { bebidas: number; golosinas: number; almacen: number; fiambres: number };
  subcategories: { gaseosas: number; chocolates: number; panificados: number; salames: number };
}

export const IMPORT_PRODUCT_IDS = { cola: 12, chocolate: 51, pan: 60, alfajorViejo: 70 } as const;

/** Crea categorías y los 4 productos de 13.1. Hay que vaciar la base antes (`resetDatabase`). */
export async function seedImportCatalog(prisma: PrismaClient): Promise<ImportCatalog> {
  const bebidas = await prisma.category.create({ data: { name: 'Bebidas', marginPercent: '40' } });
  const golosinas = await prisma.category.create({
    data: { name: 'Golosinas', marginPercent: '40' },
  });
  const almacen = await prisma.category.create({ data: { name: 'Almacén', marginPercent: '30' } });
  const fiambres = await prisma.category.create({
    data: { name: 'Fiambres', marginPercent: '35', isActive: false },
  });
  const gaseosas = await prisma.subcategory.create({
    data: { categoryId: bebidas.id, name: 'Gaseosas' },
  });
  const chocolates = await prisma.subcategory.create({
    data: { categoryId: golosinas.id, name: 'Chocolates', marginPercent: '50' },
  });
  const panificados = await prisma.subcategory.create({
    data: { categoryId: almacen.id, name: 'Panificados' },
  });
  const salames = await prisma.subcategory.create({
    data: { categoryId: fiambres.id, name: 'Salames' },
  });

  await prisma.product.create({
    data: {
      id: IMPORT_PRODUCT_IDS.cola,
      name: 'Coca-Cola 500 ml',
      barcode: '7790895000997',
      saleUnit: 'UNIT',
      vatRatePercent: '21',
      netCostPrice: '800.00',
      costPrice: '968.00',
      salePrice: '1450.00',
      minStock: '6',
      stockQuantity: '10',
      subcategoryId: gaseosas.id,
    },
  });
  await prisma.product.create({
    data: {
      id: IMPORT_PRODUCT_IDS.chocolate,
      name: 'Chocolate Águila 100 g',
      barcode: '7790580123456',
      saleUnit: 'UNIT',
      vatRatePercent: '21',
      netCostPrice: '1000.00',
      costPrice: '1210.00',
      salePrice: '1820.00',
      minStock: '6',
      stockQuantity: '24',
      subcategoryId: chocolates.id,
    },
  });
  await prisma.product.create({
    data: {
      id: IMPORT_PRODUCT_IDS.pan,
      name: 'Pan de campo',
      barcode: null,
      saleUnit: 'KG',
      vatRatePercent: '21',
      netCostPrice: '1500.00',
      costPrice: '1815.00',
      salePrice: '3000.00',
      subcategoryId: panificados.id,
    },
  });
  await prisma.product.create({
    data: {
      id: IMPORT_PRODUCT_IDS.alfajorViejo,
      name: 'Alfajor viejo',
      barcode: '7790000000070',
      saleUnit: 'UNIT',
      vatRatePercent: '21',
      netCostPrice: '250.00',
      costPrice: '302.50',
      salePrice: '500.00',
      isActive: false,
      subcategoryId: chocolates.id,
    },
  });
  // Los ids se pusieron a mano: la secuencia sigue después del último, así un producto nuevo no choca.
  await prisma.$executeRaw`SELECT setval(pg_get_serial_sequence('products', 'id'), (SELECT max(id) FROM products))`;

  return {
    categories: {
      bebidas: bebidas.id,
      golosinas: golosinas.id,
      almacen: almacen.id,
      fiambres: fiambres.id,
    },
    subcategories: {
      gaseosas: gaseosas.id,
      chocolates: chocolates.id,
      panificados: panificados.id,
      salames: salames.id,
    },
  };
}
