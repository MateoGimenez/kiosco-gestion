// Usuarios de prueba de los e2e. Las claves las genera `global-setup.ts` en cada corrida (al azar,
// nunca reales) y las deja en variables de entorno que heredan los tests.
export interface TestUser {
  username: string;
  password: string;
}

function fromEnv(name: string, username: string): TestUser {
  const password = process.env[`E2E_PASSWORD_${name}`];
  if (!password) throw new Error(`Falta E2E_PASSWORD_${name}: lo define e2e/global-setup.ts.`);
  return { username, password };
}

/** Los usuarios que crea el global setup (la base se vacía antes de cada corrida). */
export const users = {
  owner: () => fromEnv('OWNER', 'dueno'),
  employee: () => fromEnv('EMPLOYEE', 'empleado'),
  /** Encargado fijo para los e2e de productos y stock (etapa 2). */
  manager: () => fromEnv('MANAGER', 'encargado'),
  /** Solo para el test de bloqueo: así no se bloquea a nadie más. */
  lockable: () => fromEnv('LOCKABLE', 'bloqueable'),
};

export const OWNER_FULL_NAME = 'Dora Dueña';
export const EMPLOYEE_FULL_NAME = 'Emilio Empleado';
export const MANAGER_FULL_NAME = 'Marta Encargada';

/** Catálogo que siembra el global setup (no depende del seed de desarrollo). */
export const SEED_CATALOG = {
  category: 'Bebidas',
  subcategory: 'Gaseosas',
  cola: { name: 'Gaseosa Cola 500', barcode: '7790000000011' },
  restock: { name: 'Alfajor Triple', barcode: '7790000000028' },
  count: { name: 'Agua Mineral 1,5L', barcode: '7790000000035' },
} as const;

/**
 * Productos de la etapa 3 (ventas). Son propios de ventas.spec.ts: ningún otro spec los toca, así
 * el stock de cada uno es el que se sembró. Todos con IVA 21 %; el costo no importa para el mostrador.
 */
export const SEED_SALES = {
  chicle: { name: 'Chicle Menta', barcode: '7790000001010', price: '500', stock: '50' },
  galletita: { name: 'Galletita Vainilla', barcode: '7790000001027', price: '800', stock: '30' },
  /** Por kilo: 0,350 kg x $4.990 = $1.746,50 -> $1.747 (H-06). */
  queso: { name: 'Queso Cremoso por kg', barcode: '7790000001034', price: '4990', stock: '5' },
  /** Stock 1: sirve para probar el aviso de "stock insuficiente" (se vende igual). */
  pila: { name: 'Pila AAA', barcode: '7790000001041', price: '1200', stock: '1' },
  vino: { name: 'Vino Malbec 750', barcode: '7790000001058', price: '6000', stock: '10' },
  fernet: { name: 'Fernet 450', barcode: '7790000001065', price: '4000', stock: '10' },
  /** Para el doble Enter: nadie más lo vende. */
  turron: { name: 'Turrón Arcor', barcode: '7790000001072', price: '900', stock: '20' },
} as const;

/** Una clave de un solo uso, generada en el test. */
export function randomPassword(): string {
  return `clave-${crypto.randomUUID().slice(0, 12)}`;
}

/**
 * Productos y proveedor de la etapa 5 (compras.spec.ts). Los productos los crea el propio spec
 * (por la base de pruebas) y nadie más los toca. `pack`: costo neto previo $ 700 por unidad;
 * `unit`: costo neto previo $ 90, stock 1 y mínimo 10 (para el pedido sugerido).
 */
export const SEED_PURCHASES = {
  supplier: { name: 'Distribuidora E2E', phone: '11 2345-6789', taxId: '30-71234567-1' },
  pack: { name: 'Gaseosa Pack E2E', barcode: '7790000002017' },
  unit: { name: 'Alfajor Compras E2E', barcode: '7790000002024' },
} as const;

/**
 * Proveedor y producto de la devolución del proveedor (compras-devolucion.spec.ts, etapa 5, cierre).
 * Propios de ese spec: el producto lo crea el propio test por la base de pruebas.
 */
export const SEED_REFUND = {
  supplier: { name: 'Proveedor Devoluciones E2E' },
  product: { name: 'Turrón Devolución E2E', barcode: '7790000002031' },
} as const;

/**
 * Proveedores y productos de la etapa 6 (precios.spec.ts). Los crea el propio spec por la base de
 * pruebas y nadie más los toca. Todos en Bebidas › Gaseosas (margen 30 %, IVA 21 %, paso de redondeo $ 10).
 */
export const SEED_PRICING = {
  bulkSupplier: { name: 'Mayorista Precios E2E' },
  /** Neto 1.000, precio 1.500: con 8 % sobre costo pasa a neto 1.080 y precio 1.700. */
  cookies: { name: 'Galletas Precios E2E', barcode: '7790000003014' },
  /** Neto 500, precio 800: con 8 % pasa a neto 540 y precio 850. */
  nougat: { name: 'Turrón Precios E2E', barcode: '7790000003021' },
  /** Neto 2.000, precio 3.000: se DESTILDA, no tiene que cambiar. */
  gum: { name: 'Pastillas Precios E2E', barcode: '7790000003038' },
  purchaseSupplier: { name: 'Distribuidora Compras Precios E2E' },
  /** Neto 700, precio 1.200: la compra lo deja en neto 833,33 y el sugerido es 1.320. */
  soda: { name: 'Gaseosa Precios E2E', barcode: '7790000003045' },
  /** Categoría propia con dos subcategorías, para el aumento sobre el precio (redondeo a $ 10). */
  category: {
    name: 'Dulces Precios E2E',
    candy: 'Masticables Precios E2E',
    chocolate: 'Barritas Precios E2E',
  },
  /** Precio 1.000 y 1.234 (Caramelos), 800 (Chocolates). */
  candyA: { name: 'Caramelo A Precios E2E', barcode: '7790000003052' },
  candyB: { name: 'Caramelo B Precios E2E', barcode: '7790000003069' },
  bar: { name: 'Barra Precios E2E', barcode: '7790000003076' },
} as const;

/**
 * Catálogo y planilla de la importación desde Excel (importacion-auditoria.spec.ts, etapa 8). Los productos los crea
 * el propio spec por la base de pruebas y nadie más los toca. La categoría "Lácteos Imp E2E" no existe: la crea la importación.
 */
export const SEED_IMPORT = {
  category: 'Almacén Imp E2E',
  subcategory: 'Panificados Imp E2E',
  newCategory: 'Lácteos Imp E2E',
  newSubcategory: 'Quesos Imp E2E',
  /** Neto 1.000, final 1.210, precio 1.500, stock 10: la planilla lo sube a 1.700. */
  priceUp: { name: 'Gaseosa Sube Imp E2E', barcode: '7790000004011' },
  /** Neto 1.000, final 1.210, precio 1.500, stock 12: la planilla lo baja a 1.300. */
  priceDown: { name: 'Alfajor Baja Imp E2E', barcode: '7790000004028' },
  /** Sin código de barras, por kg, precio 3.000, stock 7: la planilla lo trae en minúsculas y sin código. */
  byName: { name: 'Pan de campo Imp E2E', stock: '7' },
  newInExisting: { name: 'Dulce Nuevo Imp E2E', barcode: '7790000004042' },
  newInNewCategory: { name: 'Queso Nuevo Imp E2E', barcode: '7790000004035' },
  wrongUnit: { name: 'Galletitas Error Imp E2E', barcode: '7790000004059' },
} as const;
