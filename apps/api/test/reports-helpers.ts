// Ayudas de los tests de la etapa 7: arman a mano los datos de ejemplo de `docs/api/reportes.md` 9
// (catálogo, cajas, ventas y proveedores) directo en la base, con las horas de la tabla 9.2.
import { createHash, randomUUID } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import readXlsxFile from 'read-excel-file/node';
import type { PrismaClient } from '../src/generated/client';
import { PASSWORD, setupWorld, type World } from './catalog-helpers';
import type { clientFor } from './helpers';
import { hashPassword } from '../src/modules/auth/password';

export interface ReportsWorld extends World {
  userIds: { ana: number; beto: number; lucia: number };
  products: Record<
    'alfajor' | 'gaseosa' | 'queso' | 'chicle' | 'galletitas' | 'jugo' | 'varios',
    number
  >;
  categories: Record<'golosinas' | 'bebidas' | 'almacen' | 'varios', number>;
  subcategories: Record<string, number>;
  cash: { c1: number; c2: number; c3: number; old: number };
  sales: { v1: number; v2: number; v3: number; v4: number; v5: number; old: number };
  pm: Record<'CASH' | 'DEBIT_CARD' | 'CREDIT_CARD' | 'QR' | 'TRANSFER', number>;
  suppliers: { sur: number; lacteos: number; golosinas: number; viejo: number };
}

const hash = () => createHash('sha256').update(randomUUID()).digest('hex');

interface SaleLineInput {
  productId: number;
  name: string;
  unit: 'UNIT' | 'KG';
  quantity: string;
  unitPrice: string;
  unitNetCost: string;
  unitCost: string;
  vat: string;
  lineSubtotal: string;
  discount: string;
  lineTotal: string;
  lineNet: string;
  description?: string;
}

interface SaleInput {
  cashSessionId: number;
  userId: number;
  createdAt: string;
  businessDate: string;
  subtotal: string;
  discount: string;
  surcharge: string;
  total: string;
  lines: SaleLineInput[];
  payments: {
    kind: 'CASH' | 'DEBIT_CARD' | 'CREDIT_CARD' | 'QR' | 'TRANSFER';
    amount: string;
    base: string;
    pct: string;
    surcharge: string;
  }[];
  voided?: { at: string; byId: number };
}

/**
 * Abre la caja, corre `load` y la vuelve a cerrar con los mismos datos de cierre que tenía.
 * Desde la etapa 8 un trigger de la base (ADR 006 sección 11) no deja cargar ventas en una caja cerrada, y estos datos
 * históricos se arman con las cajas ya cerradas: se abre una caja a la vez (hay un índice de una sola abierta).
 * Si la caja ya estaba abierta, no la toca.
 */
export async function withCashSessionOpen<T>(
  prisma: PrismaClient,
  cashSessionId: number,
  load: () => Promise<T>,
): Promise<T> {
  const closed = await prisma.cashSession.findUniqueOrThrow({ where: { id: cashSessionId } });
  if (closed.status === 'OPEN') return load();
  await prisma.cashSession.update({
    where: { id: cashSessionId },
    data: {
      status: 'OPEN',
      closedById: null,
      closedAt: null,
      countedCash: null,
      expectedCash: null,
      difference: null,
      closingNote: null,
    },
  });
  try {
    return await load();
  } finally {
    await prisma.cashSession.update({
      where: { id: cashSessionId },
      data: {
        status: 'CLOSED',
        closedById: closed.closedById,
        closedAt: closed.closedAt,
        countedCash: closed.countedCash,
        expectedCash: closed.expectedCash,
        difference: closed.difference,
        closingNote: closed.closingNote,
      },
    });
  }
}

/** Crea una venta completa (cabecera, líneas y pagos). Devuelve su id. */
export async function createSale(prisma: PrismaClient, w: ReportsWorld, input: SaleInput) {
  const sale = await withCashSessionOpen(prisma, input.cashSessionId, () =>
    insertSale(prisma, w, input),
  );
  return sale.id;
}

async function insertSale(prisma: PrismaClient, w: ReportsWorld, input: SaleInput) {
  return prisma.sale.create({
    data: {
      cashSessionId: input.cashSessionId,
      userId: input.userId,
      clientRequestId: randomUUID(),
      requestHash: hash(),
      businessDate: new Date(`${input.businessDate}T00:00:00.000Z`),
      status: input.voided ? 'VOIDED' : 'COMPLETED',
      subtotal: input.subtotal,
      discountAmount: input.discount,
      surchargeAmount: input.surcharge,
      total: input.total,
      createdAt: new Date(input.createdAt),
      ...(input.voided
        ? {
            voidedAt: new Date(input.voided.at),
            voidedById: input.voided.byId,
            voidReason: 'Error de carga',
          }
        : {}),
      items: {
        create: input.lines.map((l) => ({
          productId: l.productId,
          productName: l.name,
          customDescription: l.description ?? null,
          saleUnit: l.unit,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          unitNetCost: l.unitNetCost,
          unitCost: l.unitCost,
          vatRatePercent: l.vat,
          lineSubtotal: l.lineSubtotal,
          discountAmount: l.discount,
          lineTotal: l.lineTotal,
          lineNetTotal: l.lineNet,
        })),
      },
      payments: {
        create: input.payments.map((p) => ({
          paymentMethodId: w.pm[p.kind],
          amount: p.amount,
          surchargeBase: p.base,
          surchargePercent: p.pct,
          surchargeAmount: p.surcharge,
        })),
      },
    },
  });
}

export const MISC_LINE = (
  productId: number,
  price: string,
  description?: string,
): SaleLineInput => ({
  productId,
  name: 'Varios',
  unit: 'UNIT',
  quantity: '1',
  unitPrice: price,
  unitNetCost: '0',
  unitCost: '0',
  vat: '21',
  lineSubtotal: price,
  discount: '0',
  lineTotal: price,
  lineNet: (Number(price) / 1.21).toFixed(2),
  ...(description ? { description } : {}),
});

/** Una venta de "Varios" suelta (cobrada en efectivo) para los casos de H. */
export async function createMiscSale(
  prisma: PrismaClient,
  w: ReportsWorld,
  opts: {
    userId: number;
    price: string;
    description?: string;
    createdAt: string;
    businessDate: string;
    cashSessionId: number;
    voided?: boolean;
  },
) {
  return createSale(prisma, w, {
    cashSessionId: opts.cashSessionId,
    userId: opts.userId,
    createdAt: opts.createdAt,
    businessDate: opts.businessDate,
    subtotal: opts.price,
    discount: '0',
    surcharge: '0',
    total: opts.price,
    lines: [MISC_LINE(w.products.varios, opts.price, opts.description)],
    payments: [{ kind: 'CASH', amount: opts.price, base: opts.price, pct: '0', surcharge: '0' }],
    ...(opts.voided ? { voided: { at: opts.createdAt, byId: w.userIds.lucia } } : {}),
  });
}

/** Datos de 9.1 y 9.2 (hora de corte 06:00, Buenos Aires = UTC-3). */
export async function setupReportsWorld(prisma: PrismaClient): Promise<ReportsWorld> {
  const base = await setupWorld(prisma);
  const mkUser = async (username: string, fullName: string) =>
    (
      await prisma.user.create({
        data: {
          username,
          fullName,
          role: 'EMPLOYEE',
          passwordHash: await hashPassword(PASSWORD, 4),
        },
      })
    ).id;
  const userIds = {
    ana: await mkUser('ana', 'Ana'),
    beto: await mkUser('beto', 'Beto'),
    lucia: await mkUser('lucia', 'Lucía'),
  };

  const cat = async (name: string) =>
    (await prisma.category.create({ data: { name, marginPercent: '40' } })).id;
  const categories = {
    golosinas: await cat('Golosinas'),
    bebidas: await cat('Bebidas'),
    almacen: await cat('Almacén'),
    varios: await cat('Varios'),
  };
  const sub = async (categoryId: number, name: string) =>
    (await prisma.subcategory.create({ data: { categoryId, name } })).id;
  const subcategories = {
    alfajores: await sub(categories.golosinas, 'Alfajores'),
    chicles: await sub(categories.golosinas, 'Chicles'),
    gaseosas: await sub(categories.bebidas, 'Gaseosas'),
    jugos: await sub(categories.bebidas, 'Jugos'),
    fiambres: await sub(categories.almacen, 'Fiambres'),
    galletitas: await sub(categories.almacen, 'Galletitas'),
    varios: await sub(categories.varios, 'Varios'),
  };

  const prod = async (data: {
    name: string;
    subcategoryId: number;
    saleUnit?: 'UNIT' | 'KG';
    net: string;
    price: string;
    vat: string;
    stock: string;
    isActive?: boolean;
    isMiscellaneous?: boolean;
  }) =>
    (
      await prisma.product.create({
        data: {
          name: data.name,
          subcategoryId: data.subcategoryId,
          saleUnit: data.saleUnit ?? 'UNIT',
          netCostPrice: data.net,
          costPrice: (Number(data.net) * (1 + Number(data.vat) / 100)).toFixed(2),
          vatRatePercent: data.vat,
          salePrice: data.price,
          stockQuantity: data.stock,
          isActive: data.isActive ?? true,
          isMiscellaneous: data.isMiscellaneous ?? false,
        },
      })
    ).id;
  const products = {
    alfajor: await prod({
      name: 'Alfajor triple',
      subcategoryId: subcategories.alfajores,
      net: '700',
      price: '1210',
      vat: '21',
      stock: '10',
    }),
    gaseosa: await prod({
      name: 'Gaseosa 500 ml',
      subcategoryId: subcategories.gaseosas,
      net: '1500',
      price: '2420',
      vat: '21',
      stock: '3',
    }),
    queso: await prod({
      name: 'Queso de máquina por kg',
      subcategoryId: subcategories.fiambres,
      saleUnit: 'KG',
      net: '4000',
      price: '6630',
      vat: '10.5',
      stock: '2.35',
    }),
    chicle: await prod({
      name: 'Chicle menta',
      subcategoryId: subcategories.chicles,
      net: '100',
      price: '300',
      vat: '21',
      stock: '-4',
    }),
    galletitas: await prod({
      name: 'Galletitas',
      subcategoryId: subcategories.galletitas,
      net: '0',
      price: '900',
      vat: '21',
      stock: '6',
    }),
    jugo: await prod({
      name: 'Jugo viejo',
      subcategoryId: subcategories.jugos,
      net: '300',
      price: '800',
      vat: '21',
      stock: '5',
      isActive: false,
    }),
    varios: await prod({
      name: 'Varios',
      subcategoryId: subcategories.varios,
      net: '0',
      price: '0',
      vat: '21',
      stock: '0',
      isMiscellaneous: true,
    }),
  };

  const methods = await prisma.paymentMethod.findMany();
  const pm = Object.fromEntries(methods.map((m) => [m.kind, m.id])) as ReportsWorld['pm'];

  const session = (d: {
    shift: 'MORNING' | 'AFTERNOON' | 'NIGHT';
    businessDate: string;
    openedById: number;
    closedById: number;
    openedAt: string;
    closedAt: string;
    opening: string;
    expected: string;
    counted: string;
    difference: string;
    previousId?: number;
    openingDifference?: string;
  }) =>
    prisma.cashSession
      .create({
        data: {
          shift: d.shift,
          businessDate: new Date(`${d.businessDate}T00:00:00.000Z`),
          openedById: d.openedById,
          openedAt: new Date(d.openedAt),
          openingCash: d.opening,
          status: 'CLOSED',
          closedById: d.closedById,
          closedAt: new Date(d.closedAt),
          countedCash: d.counted,
          expectedCash: d.expected,
          difference: d.difference,
          ...(d.previousId ? { previousCashSessionId: d.previousId } : {}),
          ...(d.openingDifference ? { openingDifference: d.openingDifference } : {}),
        },
      })
      .then((s) => s.id);
  const oldCash = await session({
    shift: 'MORNING',
    businessDate: '2026-10-30',
    openedById: userIds.ana,
    closedById: userIds.ana,
    openedAt: '2026-10-30T11:00:00.000Z',
    closedAt: '2026-10-30T20:00:00.000Z',
    opening: '5000',
    expected: '5900',
    counted: '5900',
    difference: '0',
  });
  const c1 = await session({
    shift: 'MORNING',
    businessDate: '2026-11-02',
    openedById: userIds.ana,
    closedById: userIds.ana,
    openedAt: '2026-11-02T11:00:00.000Z',
    closedAt: '2026-11-02T17:00:00.000Z',
    opening: '5000',
    expected: '6210',
    counted: '6110',
    difference: '-100',
  });
  const c2 = await session({
    shift: 'NIGHT',
    businessDate: '2026-11-02',
    openedById: userIds.beto,
    closedById: userIds.lucia,
    openedAt: '2026-11-03T01:00:00.000Z',
    closedAt: '2026-11-03T09:00:00.000Z',
    opening: '3000',
    expected: '3000',
    counted: '3050',
    difference: '50',
    previousId: c1,
    openingDifference: '-3110',
  });
  const c3 = await session({
    shift: 'MORNING',
    businessDate: '2026-11-03',
    openedById: userIds.ana,
    closedById: userIds.ana,
    openedAt: '2026-11-03T11:00:00.000Z',
    closedAt: '2026-11-03T20:00:00.000Z',
    opening: '5000',
    expected: '8267',
    counted: '8267',
    difference: '0',
    previousId: c2,
    openingDifference: '1950',
  });
  await prisma.cashSessionNote.create({
    data: { cashSessionId: c1, userId: base.managerId, note: 'Faltaron $ 100, se revisa mañana' },
  });

  const w: ReportsWorld = {
    ...base,
    userIds,
    products,
    categories,
    subcategories,
    cash: { c1, c2, c3, old: oldCash },
    sales: { v1: 0, v2: 0, v3: 0, v4: 0, v5: 0, old: 0 },
    pm,
    suppliers: { sur: 0, lacteos: 0, golosinas: 0, viejo: 0 },
  };

  const alfajor = (
    qty: string,
    subtotal: string,
    discount: string,
    total: string,
    net: string,
  ): SaleLineInput => ({
    productId: products.alfajor,
    name: 'Alfajor triple',
    unit: 'UNIT',
    quantity: qty,
    unitPrice: '1210',
    unitNetCost: '700',
    unitCost: '847',
    vat: '21',
    lineSubtotal: subtotal,
    discount,
    lineTotal: total,
    lineNet: net,
  });
  const gaseosa = (
    subtotal: string,
    discount: string,
    total: string,
    net: string,
  ): SaleLineInput => ({
    productId: products.gaseosa,
    name: 'Gaseosa 500 ml',
    unit: 'UNIT',
    quantity: '1',
    unitPrice: '2420',
    unitNetCost: '1500',
    unitCost: '1815',
    vat: '21',
    lineSubtotal: subtotal,
    discount,
    lineTotal: total,
    lineNet: net,
  });

  w.sales.v1 = await createSale(prisma, w, {
    cashSessionId: c1,
    userId: userIds.ana,
    createdAt: '2026-11-02T13:00:00.000Z',
    businessDate: '2026-11-02',
    subtotal: '1210',
    discount: '0',
    surcharge: '0',
    total: '1210',
    lines: [alfajor('1', '1210', '0', '1210', '1000')],
    payments: [{ kind: 'CASH', amount: '1210', base: '1210', pct: '0', surcharge: '0' }],
  });
  w.sales.v2 = await createSale(prisma, w, {
    cashSessionId: c1,
    userId: userIds.ana,
    createdAt: '2026-11-02T14:00:00.000Z',
    businessDate: '2026-11-02',
    subtotal: '2420',
    discount: '0',
    surcharge: '242',
    total: '2662',
    lines: [gaseosa('2420', '0', '2420', '2000')],
    payments: [{ kind: 'CREDIT_CARD', amount: '2420', base: '2420', pct: '10', surcharge: '242' }],
  });
  // V3: 02:30 del martes: el día de trabajo es el lunes 02/11.
  w.sales.v3 = await createSale(prisma, w, {
    cashSessionId: c2,
    userId: userIds.beto,
    createdAt: '2026-11-03T05:30:00.000Z',
    businessDate: '2026-11-02',
    subtotal: '4015',
    discount: '0',
    surcharge: '0',
    total: '4015',
    lines: [
      {
        productId: products.queso,
        name: 'Queso de máquina por kg',
        unit: 'KG',
        quantity: '0.5',
        unitPrice: '6630',
        unitNetCost: '4000',
        unitCost: '4420',
        vat: '10.5',
        lineSubtotal: '3315',
        discount: '0',
        lineTotal: '3315',
        lineNet: '3000',
      },
      MISC_LINE(products.varios, '700', 'Pila AA'),
    ],
    payments: [{ kind: 'DEBIT_CARD', amount: '4015', base: '4015', pct: '0', surcharge: '0' }],
  });
  // V4: anulada a las 04:00 por Lucía.
  w.sales.v4 = await createSale(prisma, w, {
    cashSessionId: c2,
    userId: userIds.beto,
    createdAt: '2026-11-03T06:00:00.000Z',
    businessDate: '2026-11-02',
    subtotal: '2420',
    discount: '0',
    surcharge: '0',
    total: '2420',
    lines: [alfajor('2', '2420', '0', '2420', '2000')],
    payments: [{ kind: 'CASH', amount: '2420', base: '2420', pct: '0', surcharge: '0' }],
    voided: { at: '2026-11-03T07:00:00.000Z', byId: userIds.lucia },
  });
  w.sales.v5 = await createSale(prisma, w, {
    cashSessionId: c3,
    userId: userIds.ana,
    createdAt: '2026-11-03T12:00:00.000Z',
    businessDate: '2026-11-03',
    subtotal: '3630',
    discount: '363',
    surcharge: '0',
    total: '3267',
    lines: [gaseosa('2420', '242', '2178', '1800'), alfajor('1', '1210', '121', '1089', '900')],
    payments: [{ kind: 'CASH', amount: '3267', base: '3630', pct: '0', surcharge: '0' }],
  });
  // Las galletitas se vendieron una sola vez, el 30/10 (antes del rango).
  w.sales.old = await createSale(prisma, w, {
    cashSessionId: oldCash,
    userId: userIds.ana,
    createdAt: '2026-10-30T14:00:00.000Z',
    businessDate: '2026-10-30',
    subtotal: '900',
    discount: '0',
    surcharge: '0',
    total: '900',
    lines: [
      {
        productId: products.galletitas,
        name: 'Galletitas',
        unit: 'UNIT',
        quantity: '1',
        unitPrice: '900',
        unitNetCost: '0',
        unitCost: '0',
        vat: '21',
        lineSubtotal: '900',
        discount: '0',
        lineTotal: '900',
        lineNet: '743.80',
      },
    ],
    payments: [{ kind: 'CASH', amount: '900', base: '900', pct: '0', surcharge: '0' }],
  });

  // Proveedores (9.3 G).
  const supplier = async (name: string, isActive = true) =>
    (await prisma.supplier.create({ data: { name, isActive, phone: '1155551234' } })).id;
  const suppliers = {
    sur: await supplier('Distribuidora Sur'),
    lacteos: await supplier('Lácteos Norte'),
    golosinas: await supplier('Golosinas SA'),
    viejo: await supplier('Viejo proveedor', false),
  };
  w.suppliers = suppliers;
  const purchase = async (supplierId: number, date: string, total: string) =>
    (
      await prisma.purchase.create({
        data: {
          supplierId,
          clientRequestId: randomUUID(),
          requestHash: hash(),
          documentType: 'INVOICE',
          documentDate: new Date(`${date}T00:00:00.000Z`),
          netTotal: total,
          vatTotal: '0',
          total,
          userId: base.ownerId,
        },
      })
    ).id;
  const entry = (
    supplierId: number,
    type: 'OPENING_BALANCE' | 'PURCHASE' | 'PURCHASE_VOID' | 'PAYMENT',
    amount: string,
    date: string,
    purchaseId?: number,
  ) =>
    prisma.supplierAccountEntry.create({
      data: {
        supplierId,
        type,
        amount,
        entryDate: new Date(`${date}T00:00:00.000Z`),
        userId: base.ownerId,
        ...(purchaseId ? { purchaseId } : {}),
        ...(type === 'PAYMENT' ? { paymentSource: 'BANK_TRANSFER' as const } : {}),
      },
    });
  const pSur = await purchase(suppliers.sur, '2026-11-01', '40300');
  await entry(suppliers.sur, 'PURCHASE', '40300', '2026-11-01', pSur);
  await entry(suppliers.sur, 'PAYMENT', '-10000', '2026-11-02');
  await entry(suppliers.sur, 'PAYMENT', '-5000', '2026-11-03');
  const pLac = await purchase(suppliers.lacteos, '2026-11-01', '15000');
  await entry(suppliers.lacteos, 'PURCHASE', '15000', '2026-11-01', pLac);
  await entry(suppliers.lacteos, 'PAYMENT', '-15000', '2026-11-01', pLac);
  await entry(suppliers.lacteos, 'PURCHASE_VOID', '-15000', '2026-11-02', pLac);
  const pGol = await purchase(suppliers.golosinas, '2026-10-20', '1000');
  await entry(suppliers.golosinas, 'PURCHASE', '1000', '2026-10-20', pGol);
  await entry(suppliers.golosinas, 'PAYMENT', '-1000', '2026-10-25');
  await entry(suppliers.viejo, 'OPENING_BALANCE', '2000', '2026-10-31');
  return w;
}

/** Descomprime un .xlsx y devuelve cada archivo interno como texto (para mirar el XML). */
export function unzipXlsx(buffer: Buffer): Record<string, string> {
  const files = unzipSync(new Uint8Array(buffer));
  return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
}

/** Lee todas las hojas de un .xlsx: `{ "Por día": [[celda, ...], ...] }` (fechas como `Date`, números como `number`). */
export async function readWorkbook(buffer: Buffer): Promise<Record<string, unknown[][]>> {
  const sheets = await readXlsxFile(buffer);
  return Object.fromEntries(sheets.map((s) => [s.sheet, s.data]));
}

type TestClient = ReturnType<typeof clientFor>;

export interface ExportResponse {
  status: number;
  headers: Record<string, string>;
  /** El archivo (si fue 200) o el cuerpo crudo del error. */
  buffer: Buffer;
  /** El JSON del error (si no fue un archivo). */
  json: { error?: { code: string; message: string; details?: Record<string, unknown> } } | null;
}

/** Pide una exportación y devuelve el cuerpo sin interpretar (un .xlsx es binario). */
export async function getExport(
  client: TestClient,
  path: string,
  cookie?: string,
): Promise<ExportResponse> {
  const res = await client
    .get(path, cookie)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  const buffer = res.body as Buffer;
  const isJson = String(res.headers['content-type'] ?? '').includes('application/json');
  return {
    status: res.status,
    headers: res.headers as Record<string, string>,
    buffer,
    json: isJson ? JSON.parse(buffer.toString('utf8')) : null,
  };
}

/** Valor de una celda de una hoja leída con `readWorkbook`, buscando la fila por su primera columna. */
export function rowOf(rows: unknown[][], label: string): unknown[] {
  const row = rows.find((r) => r[0] === label);
  if (!row) throw new Error(`No hay una fila "${label}"`);
  return row;
}
