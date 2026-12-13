// Datos de ejemplo para probar los REPORTES a mano (etapa 7). Los llama `seed.ts`; SOLO PARA DESARROLLO.
//
// Qué carga (todo en una transacción, así que o está completo o no está):
//  - 3 usuarios de ejemplo: Ana y Beto (empleados) y Lucía (encargada). Tienen una contraseña al azar que
//    nadie conoce: no se puede entrar con ellos. Para probar como encargada o empleado, el dueño les
//    resetea la contraseña desde Usuarios. Así no hay contraseñas de ejemplo en el repositorio.
//  - 7 días de trabajo (los 7 anteriores al de hoy) con 2 o 3 cajas por día, ~170 ventas con varias líneas
//    y medios de pago, y los casos que piden los reportes (docs/api/reportes.md sección 15):
//      * ventas de MADRUGADA (después de medianoche y antes de la hora de corte): cuentan para el día anterior;
//      * ventas ANULADAS (con su devolución de efectivo cuando se había pagado en efectivo);
//      * ventas con CRÉDITO (recargo aparte) y con DESCUENTO (en $ y en %);
//      * "Varios" vendido por Ana, por Beto y por Lucía (con y sin descripción);
//      * cajas con DIFERENCIA, una abierta por Beto y cerrada por Lucía, y una con diferencia de apertura;
//      * compras a proveedores en fechas distintas, un pago parcial y una compra anulada (deuda "a una fecha").
//
// Idempotente: se reconoce por la venta marcada con un `clientRequestId` fijo. Si ya está, no hace nada.
// Si en la base ya hay cajas que no son de este seed (datos reales de prueba), NO carga nada para no mezclarse.
// Los datos son siempre los mismos (generador con semilla fija); solo las fechas se mueven con "hoy".
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
  Decimal,
  calculateSale,
  finalFromNet,
  getBusinessDate,
  roundToCents,
  toDecimal,
} from '@kiosco/shared';
import type { Prisma, PrismaClient } from '../src/generated/client';

type Tx = Prisma.TransactionClient;
type Shift = 'MORNING' | 'AFTERNOON' | 'NIGHT';
type PaymentKind = 'CASH' | 'DEBIT_CARD' | 'CREDIT_CARD' | 'QR' | 'TRANSFER';

const SAMPLE_USERS = [
  { username: 'ana', fullName: 'Ana Gómez', role: 'EMPLOYEE' },
  { username: 'beto', fullName: 'Beto Ruiz', role: 'EMPLOYEE' },
  { username: 'lucia', fullName: 'Lucía Pérez', role: 'MANAGER' },
] as const;

/** Productos que se venden en los días de ejemplo (nombres del seed principal). Sin los de las compras. */
const SALE_POOL = [
  'Gaseosa cola 1,5 L',
  'Gaseosa cola 2,25 L',
  'Gaseosa cola 500 ml',
  'Agua mineral sin gas 500 ml',
  'Cerveza rubia lata 473 ml',
  'Chocolate con leche tableta 100 g',
  'Caramelo masticable frutal x unidad',
  'Alfajor triple chocolate',
  'Alfajor de dulce de leche',
  'Chicle globo x unidad',
  'Cigarrillos box 20 suaves',
  'Cigarrillos x 10 unidades',
  'Galletitas rellenas vainilla 118 g',
  'Papas fritas clásicas 100 g',
  'Maní salado bolsa 150 g',
  'Yerba mate 500 g',
  'Leche entera sachet 1 L',
  'Detergente 750 ml',
  'Diario del día',
  'Jamón cocido por kg',
  'Queso de máquina por kg',
];
/** Los que se compran a proveedores en los días de ejemplo (no se venden, así el stock queda coherente). */
const DULCE_HOGAR = 'Distribuidora Dulce Hogar (golosinas)';
const TABACALERA = 'Tabacalera Central (cigarrillos)';
const PURCHASED = [
  'Chocolate amargo tableta 100 g',
  'Bombón relleno x unidad',
  'Pastillas de menta tubo',
  'Cigarrillos box 20 fuertes',
  'Encendedor descartable',
];

const METHOD_WEIGHTS: { kind: PaymentKind; w: number }[] = [
  { kind: 'CASH', w: 45 },
  { kind: 'DEBIT_CARD', w: 20 },
  { kind: 'CREDIT_CARD', w: 10 },
  { kind: 'QR', w: 15 },
  { kind: 'TRANSFER', w: 10 },
];

/** Diferencias de caja de ejemplo, por (día, turno). Negativo = faltante. */
const CLOSING_DIFFERENCE: Record<string, number> = {
  '1-MORNING': -150,
  '2-AFTERNOON': -300, // la abre Beto y la cierra Lucía
  '3-NIGHT': 50, // la abre Ana y la cierra Lucía
  '5-MORNING': -20,
};
/** Quién cierra cada caja cuando no es quien la abrió. */
const CLOSED_BY_LUCIA = new Set(['2-AFTERNOON', '3-NIGHT']);
/** Cajas que se abren con un efectivo inicial distinto de lo contado al cierre anterior (diferencia de apertura). */
const OPENING_OFFSET: Record<string, number> = { '4-MORNING': -200, '6-AFTERNOON': 100 };

const SHIFT_START: Record<Shift, number> = { MORNING: 6, AFTERNOON: 14, NIGHT: 22 };
const SALES_PER_SHIFT: Record<Shift, number> = { MORNING: 9, AFTERNOON: 10, NIGHT: 5 };

/** Id fijo y reconocible para el uuid de las ventas y compras de ejemplo. */
const uuid = (kind: number, n: number): string =>
  `5eed${String(kind).padStart(4, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const SAMPLE_HASH = '5'.repeat(64);

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dateOnly = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
/** Hora de pared de Buenos Aires (UTC-3, sin horario de verano) a instante. */
const baTime = (day: string, hour: number, minute: number): Date =>
  new Date(
    `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000-03:00`,
  );

interface ProductInfo {
  id: number;
  name: string;
  saleUnit: 'UNIT' | 'KG';
  salePrice: string;
  netCostPrice: string;
  costPrice: string;
  vatRatePercent: string;
  stock: Decimal;
}

interface LineSpec {
  product: ProductInfo | null; // null = "Varios"
  quantity: string;
  unitPrice: string;
  description: string | null;
}

interface SaleSpec {
  createdAt: Date;
  sellerKey: string;
  lines: LineSpec[];
  discount: { type: 'AMOUNT' | 'PERCENT'; value: string } | null;
  payments: { kind: PaymentKind; amount: string }[];
  voided: { by: string; minutes: number; reason: string } | null;
}

export async function ensureReportSamples(
  prisma: PrismaClient,
  owner: { id: number } | null,
): Promise<string> {
  if (!owner) return 'sin dueño: no se cargan ventas de ejemplo para los reportes.';

  const already = await prisma.sale.findUnique({ where: { clientRequestId: uuid(1, 1) } });
  if (already) return 'ventas de ejemplo para reportes: ya estaban cargadas.';
  const otherSessions = await prisma.cashSession.count();
  if (otherSessions > 0) {
    return 'ventas de ejemplo para reportes: se saltean porque ya hay cajas en la base (no se mezclan).';
  }

  const setting = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
  const cutoff = setting.businessDayCutoffMinutes;
  const today = getBusinessDate(new Date(), cutoff);

  // Usuarios de ejemplo (contraseña al azar que nadie conoce: no se puede iniciar sesión con ellos).
  const users = new Map<string, number>([['owner', owner.id]]);
  for (const u of SAMPLE_USERS) {
    const found = await prisma.user.findUnique({ where: { username: u.username } });
    if (found) {
      users.set(u.username, found.id);
      continue;
    }
    const created = await prisma.user.create({
      data: {
        username: u.username,
        fullName: u.fullName,
        role: u.role,
        passwordHash: await bcrypt.hash(randomBytes(24).toString('hex'), 4),
        mustChangePassword: true,
      },
    });
    users.set(u.username, created.id);
  }

  const dbProducts = await prisma.product.findMany();
  const byName = new Map<string, ProductInfo>();
  for (const p of dbProducts) {
    byName.set(p.name, {
      id: p.id,
      name: p.name,
      saleUnit: p.saleUnit,
      salePrice: p.salePrice.toFixed(2),
      netCostPrice: p.netCostPrice.toFixed(2),
      costPrice: p.costPrice.toFixed(2),
      vatRatePercent: p.vatRatePercent.toString(),
      stock: toDecimal(p.stockQuantity.toString()),
    });
  }
  const need = (name: string): ProductInfo => {
    const p = byName.get(name);
    if (!p) throw new Error(`Falta el producto de ejemplo "${name}": corré el seed completo.`);
    return p;
  };
  const pool = SALE_POOL.map(need);
  const misc = dbProducts.find((p) => p.isMiscellaneous);
  if (!misc) throw new Error('Falta el producto "Varios".');
  const methods = new Map((await prisma.paymentMethod.findMany()).map((m) => [m.kind, m]));

  const rnd = makeRng(20261202);
  const pickWeighted = <T extends { w: number }>(items: T[]): T => {
    let r = rnd() * items.reduce((a, b) => a + b.w, 0);
    for (const it of items) {
      r -= it.w;
      if (r < 0) return it;
    }
    return items[items.length - 1]!;
  };

  // ---------------------------------------------------------------- guion de las cajas y las ventas
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 7)); // los 7 días anteriores a hoy
  interface SessionPlan {
    key: string;
    day: string;
    shift: Shift;
    openerKey: string;
    closerKey: string;
    openedAt: Date;
    closedAt: Date;
    sales: SaleSpec[];
  }
  const plans: SessionPlan[] = [];
  let saleCounter = 0;

  days.forEach((day, i) => {
    const shifts: Shift[] =
      i === days.length - 1 ? ['MORNING', 'AFTERNOON'] : ['MORNING', 'AFTERNOON', 'NIGHT'];
    for (const shift of shifts) {
      const key = `${i}-${shift}`;
      const openerKey =
        shift === 'AFTERNOON' ? 'beto' : shift === 'NIGHT' ? 'ana' : i % 3 === 2 ? 'beto' : 'ana';
      const closerKey = CLOSED_BY_LUCIA.has(key) ? 'lucia' : openerKey;
      const startHour = SHIFT_START[shift];
      const openedAt = baTime(day, startHour, 2 + (i % 5));
      const closedAt =
        shift === 'NIGHT' ? baTime(addDays(day, 1), 3, 5) : baTime(day, startHour + 8, 0);
      const times: Date[] = [];
      if (shift === 'NIGHT') {
        // Dos antes de medianoche y tres de MADRUGADA (antes de la hora de corte): cuentan para `day`.
        times.push(baTime(day, 22, 40), baTime(day, 23, 35));
        times.push(
          baTime(addDays(day, 1), 0, 20),
          baTime(addDays(day, 1), 1, 45),
          baTime(addDays(day, 1), 2, 30),
        );
      } else {
        for (let k = 0; k < SALES_PER_SHIFT[shift]; k++) {
          const minute = 15 + Math.floor((k + rnd() * 0.8) * (440 / SALES_PER_SHIFT[shift]));
          times.push(baTime(day, startHour + Math.floor(minute / 60), minute % 60));
        }
      }
      const sales: SaleSpec[] = times.map((createdAt, k) => {
        saleCounter++;
        const n = saleCounter;
        const lines: LineSpec[] = [];
        const count = 1 + Math.floor(rnd() * 4);
        const used = new Set<number>();
        for (let l = 0; l < count; l++) {
          const p = pool[Math.floor(rnd() * pool.length)]!;
          if (used.has(p.id)) continue;
          used.add(p.id);
          const qty =
            p.saleUnit === 'KG'
              ? (0.15 + Math.floor(rnd() * 4) * 0.1).toFixed(3)
              : String(1 + Math.floor(rnd() * rnd() * 4));
          lines.push({ product: p, quantity: qty, unitPrice: p.salePrice, description: null });
        }
        // "Varios" por tres personas, con y sin descripción.
        const miscLine = (price: string, description: string | null): LineSpec => ({
          product: null,
          quantity: '1',
          unitPrice: price,
          description,
        });
        if (key === '1-MORNING' && k === 2) lines.push(miscLine('700', 'Pilas AA'));
        if (key === '2-AFTERNOON' && k === 3) lines.push(miscLine('300', 'Fotocopias'));
        if (key === '2-AFTERNOON' && k === 6) lines.push(miscLine('250', null));
        if (key === '4-AFTERNOON' && k === 4) lines.push(miscLine('1200', 'Cargador de celular'));
        if (key === '3-MORNING' && k === 5) lines.push(miscLine('450', 'Bolsa de hielo'));
        // Descuentos en $ y en %.
        let discount: SaleSpec['discount'] = null;
        if (n % 11 === 3) discount = { type: 'PERCENT', value: '10' };
        if (n % 17 === 5) discount = { type: 'AMOUNT', value: '200' };
        // Medio de pago: cada cuarta venta con crédito para tener recargo; algunas partidas en dos medios.
        const first = n % 4 === 1 ? 'CREDIT_CARD' : pickWeighted(METHOD_WEIGHTS).kind;
        const split = n % 7 === 0;
        const second = split
          ? pickWeighted(METHOD_WEIGHTS.filter((m) => m.kind !== first)).kind
          : null;
        // Anuladas: una en efectivo y otra con débito.
        let voided: SaleSpec['voided'] = null;
        if (key === '1-MORNING' && k === 4)
          voided = { by: 'lucia', minutes: 12, reason: 'Se cobró dos veces' };
        if (key === '3-AFTERNOON' && k === 5)
          voided = { by: 'owner', minutes: 25, reason: 'El cliente se arrepintió' };
        return {
          createdAt,
          sellerKey: n % 5 === 4 ? (openerKey === 'ana' ? 'beto' : 'ana') : openerKey,
          lines,
          discount,
          // Los importes de los pagos se completan al calcular la venta; acá solo el medio y la parte.
          payments: [
            { kind: first, amount: split ? 'HALF' : 'ALL' },
            ...(second ? [{ kind: second, amount: 'REST' }] : []),
          ],
          voided,
        } satisfies SaleSpec;
      });
      // Las anuladas del guion: la de la caja 1-MORNING se paga en efectivo; la de 3-AFTERNOON, con débito.
      if (key === '1-MORNING') sales[4]!.payments = [{ kind: 'CASH', amount: 'ALL' }];
      if (key === '3-AFTERNOON') sales[5]!.payments = [{ kind: 'DEBIT_CARD', amount: 'ALL' }];
      plans.push({ key, day, shift, openerKey, closerKey, openedAt, closedAt, sales });
    }
  });

  // ---------------------------------------------------------------- escribir todo
  let createdSales = 0;
  await prisma.$transaction(
    async (tx: Tx) => {
      const running = new Map<number, Decimal>(); // stock corriente por producto
      const stockOf = (p: ProductInfo): Decimal => running.get(p.id) ?? p.stock;
      const movements: Prisma.StockMovementCreateManyInput[] = [];
      let saleSeq = 0;
      let previous = null as { id: number; counted: Decimal } | null;

      for (const plan of plans) {
        // Primero se calculan las ventas (para saber cuánto efectivo entró) y después se crea la caja.
        interface Built {
          spec: SaleSpec;
          calc: ReturnType<typeof calculateSale>;
          payments: { kind: PaymentKind; amount: string }[];
          lines: LineSpec[];
        }
        const built: Built[] = [];
        for (const spec of plan.sales) {
          // Sin stock suficiente, la línea se saca (el stock de ejemplo nunca queda negativo).
          const lines = spec.lines.filter((l) => !l.product || stockOf(l.product).gte(l.quantity));
          if (lines.length === 0) continue;
          const calcLines = lines.map((l) => ({
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            vatRatePercent: l.product?.vatRatePercent ?? '21',
          }));
          // Un descuento en $ solo en ventas grandes (tiene que ser menor que el subtotal); si no, 5 %.
          const subtotal = calculateSale({ lines: calcLines }).subtotal;
          if (spec.discount?.type === 'AMOUNT' && subtotal.lt(1000)) {
            spec.discount = { type: 'PERCENT', value: '5' };
          }
          const due = calculateSale({ lines: calcLines, discount: spec.discount }).amountDue;
          const half = due.div(2).floor();
          const payments = spec.payments.map((p, idx) => ({
            kind: p.kind,
            amount:
              p.amount === 'ALL'
                ? due.toFixed(2)
                : idx === 0
                  ? half.toFixed(2)
                  : due.minus(half).toFixed(2),
          }));
          const calc = calculateSale({
            lines: calcLines,
            discount: spec.discount,
            payments: payments.map((p) => ({
              amount: p.amount,
              surchargePercent: methods.get(p.kind)!.surchargePercent.toString(),
            })),
          });
          for (const l of lines)
            if (l.product) running.set(l.product.id, stockOf(l.product).minus(l.quantity));
          built.push({ spec, calc, payments, lines });
        }
        // Se deshace el descuento del stock: se vuelve a aplicar al crear cada venta (en orden), con su movimiento.
        for (const b of built)
          for (const l of b.lines)
            if (l.product) running.set(l.product.id, stockOf(l.product).plus(l.quantity));

        // Efectivo que entró (y salió por devoluciones) en la caja.
        let cashIn = toDecimal('0');
        let cashOut = toDecimal('0');
        for (const b of built) {
          const cash = b.calc.payments
            .map((p, idx) => (b.payments[idx]!.kind === 'CASH' ? p.amount : toDecimal('0')))
            .reduce((a, c) => a.plus(c), toDecimal('0'));
          cashIn = cashIn.plus(cash);
          if (b.spec.voided) cashOut = cashOut.plus(cash);
        }
        const expense =
          plan.shift === 'AFTERNOON' && plan.key !== '0-AFTERNOON'
            ? toDecimal('800')
            : toDecimal('0');
        cashOut = cashOut.plus(expense);

        const offset = OPENING_OFFSET[plan.key] ?? 0;
        const openingCash = previous
          ? Decimal.max(previous.counted.plus(offset), 0)
          : toDecimal('5000');
        const expected = openingCash.plus(cashIn).minus(cashOut);
        const counted = Decimal.max(expected.plus(CLOSING_DIFFERENCE[plan.key] ?? 0), 0);
        // La caja se abre primero y se cierra al final: el trigger de la base (ADR 006 sección 11) no deja cargar ventas
        // ni movimientos en una caja ya cerrada. Los datos del cierre se guardan recién cuando terminó de cargarse todo.
        const closing = {
          status: 'CLOSED' as const,
          closedById: users.get(plan.closerKey)!,
          closedAt: plan.closedAt,
          countedCash: counted.toFixed(2),
          expectedCash: expected.toFixed(2),
          difference: counted.minus(expected).toFixed(2),
          closingNote: CLOSING_DIFFERENCE[plan.key] ? 'Diferencia de ejemplo' : null,
        };
        const session = await tx.cashSession.create({
          data: {
            shift: plan.shift,
            businessDate: dateOnly(getBusinessDate(plan.openedAt, cutoff)),
            openedById: users.get(plan.openerKey)!,
            openedAt: plan.openedAt,
            openingCash: openingCash.toFixed(2),
            status: 'OPEN',
            previousCashSessionId: previous?.id ?? null,
            openingDifference: previous ? openingCash.minus(previous.counted).toFixed(2) : null,
            createdAt: plan.openedAt,
          },
        });
        if (CLOSING_DIFFERENCE[plan.key]) {
          await tx.cashSessionNote.create({
            data: {
              cashSessionId: session.id,
              note: 'Se revisó el cierre: queda la diferencia anotada (ejemplo).',
              userId: users.get('lucia')!,
              createdAt: plan.closedAt,
            },
          });
        }
        if (!expense.isZero()) {
          await tx.cashMovement.create({
            data: {
              cashSessionId: session.id,
              direction: 'OUT',
              reason: 'EXPENSE',
              description: 'Compra de hielo y bolsas (ejemplo)',
              amount: expense.toFixed(2),
              userId: users.get(plan.openerKey)!,
              createdAt: new Date(plan.openedAt.getTime() + 3_600_000),
            },
          });
        }

        for (const b of built) {
          saleSeq++;
          const { spec, calc } = b;
          const voidedAt = spec.voided
            ? new Date(spec.createdAt.getTime() + spec.voided.minutes * 60_000)
            : null;
          const sale = await tx.sale.create({
            data: {
              cashSessionId: session.id,
              userId: users.get(spec.sellerKey)!,
              clientRequestId: uuid(1, saleSeq),
              requestHash: SAMPLE_HASH,
              businessDate: dateOnly(getBusinessDate(spec.createdAt, cutoff)),
              status: spec.voided ? 'VOIDED' : 'COMPLETED',
              subtotal: calc.subtotal.toFixed(2),
              discountAmount: calc.discountAmount.toFixed(2),
              discountPercent: calc.discountPercent ? calc.discountPercent.toFixed(2) : null,
              discountReason: calc.discountAmount.isZero() ? null : 'Descuento de ejemplo',
              surchargeAmount: calc.surchargeAmount.toFixed(2),
              total: calc.total.toFixed(2),
              voidedAt,
              voidedById: spec.voided ? users.get(spec.voided.by)! : null,
              voidReason: spec.voided?.reason ?? null,
              createdAt: spec.createdAt,
              items: {
                create: b.lines.map((l, idx) => {
                  const r = calc.lines[idx]!;
                  return {
                    productId: l.product?.id ?? misc.id,
                    productName: l.product?.name ?? 'Varios',
                    customDescription: l.description,
                    saleUnit: l.product?.saleUnit ?? 'UNIT',
                    quantity: l.quantity,
                    unitPrice: l.unitPrice,
                    unitNetCost: l.product?.netCostPrice ?? '0',
                    unitCost: l.product?.costPrice ?? '0',
                    vatRatePercent: l.product?.vatRatePercent ?? '21',
                    lineSubtotal: r.lineSubtotal.toFixed(2),
                    discountAmount: r.discountAmount.toFixed(2),
                    lineTotal: r.lineTotal.toFixed(2),
                    lineNetTotal: r.lineNetTotal.toFixed(2),
                  };
                }),
              },
              payments: {
                create: b.payments.map((p, idx) => {
                  const c = calc.payments[idx]!;
                  return {
                    paymentMethodId: methods.get(p.kind)!.id,
                    amount: p.amount,
                    surchargeBase: c.surchargeBase.toFixed(2),
                    surchargePercent: c.surchargePercent.toFixed(2),
                    surchargeAmount: c.surchargeAmount.toFixed(2),
                  };
                }),
              },
            },
            include: { items: { orderBy: { id: 'asc' } } },
          });
          // Stock: la venta resta; si se anuló, la anulación lo devuelve ("Varios" no mueve stock).
          sale.items.forEach((item, idx) => {
            const l = b.lines[idx]!;
            if (!l.product) return;
            const after = stockOf(l.product).minus(l.quantity);
            running.set(l.product.id, after);
            movements.push({
              productId: l.product.id,
              type: 'SALE',
              quantity: `-${l.quantity}`,
              stockAfter: after.toFixed(3),
              unitNetCost: l.product.netCostPrice,
              saleItemId: item.id,
              userId: users.get(spec.sellerKey)!,
              createdAt: spec.createdAt,
            });
            if (spec.voided) {
              const back = after.plus(l.quantity);
              running.set(l.product.id, back);
              movements.push({
                productId: l.product.id,
                type: 'SALE_VOID',
                quantity: l.quantity,
                stockAfter: back.toFixed(3),
                unitNetCost: l.product.netCostPrice,
                saleItemId: item.id,
                userId: users.get(spec.voided.by)!,
                createdAt: voidedAt!,
              });
            }
          });
          if (spec.voided) {
            const cash = b.calc.payments
              .map((p, idx) => (b.payments[idx]!.kind === 'CASH' ? p.amount : toDecimal('0')))
              .reduce((a, c) => a.plus(c), toDecimal('0'));
            if (cash.gt(0)) {
              await tx.cashMovement.create({
                data: {
                  cashSessionId: session.id,
                  direction: 'OUT',
                  reason: 'SALE_VOID_REFUND',
                  description: `Devolución por anulación de la venta #${sale.id}`,
                  amount: cash.toFixed(2),
                  saleId: sale.id,
                  userId: users.get(spec.voided.by)!,
                  createdAt: voidedAt!,
                },
              });
            }
          }
        }
        await tx.cashSession.update({ where: { id: session.id }, data: closing });
        previous = { id: session.id, counted };
      }

      createdSales = saleSeq;
      // Compras y cuenta corriente de dos proveedores, en fechas distintas.
      await loadPurchases(tx, byName, users, today, running, movements);

      await tx.stockMovement.createMany({ data: movements });
      for (const [productId, stock] of running) {
        await tx.product.update({
          where: { id: productId },
          data: { stockQuantity: stock.toFixed(3) },
        });
      }
    },
    { timeout: 120_000, maxWait: 30_000 },
  );

  return `ventas de ejemplo para reportes: ${plans.length} cajas, ${createdSales} ventas, compras y pagos a proveedores (días ${days[0]} a ${days[6]}).`;
}

interface PurchaseLine {
  name: string;
  quantity: string;
}

async function loadPurchases(
  tx: Tx,
  products: Map<string, ProductInfo>,
  users: Map<string, number>,
  today: string,
  running: Map<number, Decimal>,
  movements: Prisma.StockMovementCreateManyInput[],
): Promise<void> {
  const ownerId = users.get('owner')!;
  const find = async (name: string) => {
    const s = await tx.supplier.findFirst({ where: { name } });
    if (!s) throw new Error(`Falta el proveedor de ejemplo "${name}": corré el seed completo.`);
    return s;
  };
  const dulce = await find(DULCE_HOGAR);
  const tabacalera = await find(TABACALERA);
  for (const name of PURCHASED)
    if (!products.has(name)) throw new Error(`Falta el producto "${name}".`);

  let n = 0;
  /** Crea una compra (con sus líneas, stock y la deuda). Devuelve el total y el id. */
  const purchase = async (
    supplierId: number,
    day: string,
    lines: PurchaseLine[],
    opts: { other?: string; voidedOn?: string } = {},
  ): Promise<{ id: number; total: Decimal }> => {
    n++;
    let netTotal = toDecimal('0');
    let vatTotal = toDecimal('0');
    const rows = lines.map((l) => {
      const p = products.get(l.name)!;
      const lineNet = roundToCents(toDecimal(l.quantity).times(p.netCostPrice));
      const lineTotal = roundToCents(
        lineNet.times(toDecimal('1').plus(toDecimal(p.vatRatePercent).div(100))),
      );
      netTotal = netTotal.plus(lineNet);
      vatTotal = vatTotal.plus(lineTotal.minus(lineNet));
      return { l, p, lineNet, lineTotal };
    });
    const other = toDecimal(opts.other ?? '0');
    const total = netTotal.plus(vatTotal).plus(other);
    const at = new Date(`${day}T15:00:00.000Z`);
    const voided = opts.voidedOn ? new Date(`${opts.voidedOn}T15:00:00.000Z`) : null;
    const created = await tx.purchase.create({
      data: {
        supplierId,
        clientRequestId: uuid(2, n),
        requestHash: SAMPLE_HASH,
        documentType: 'INVOICE',
        documentNumber: `0001-${String(1000 + n).padStart(8, '0')}`,
        documentDate: dateOnly(day),
        netTotal: netTotal.toFixed(2),
        vatTotal: vatTotal.toFixed(2),
        otherChargesAmount: other.toFixed(2),
        total: total.toFixed(2),
        status: voided ? 'VOIDED' : 'CONFIRMED',
        userId: ownerId,
        voidedAt: voided,
        voidedById: voided ? ownerId : null,
        voidReason: voided ? 'Cargada por error (ejemplo)' : null,
        createdAt: at,
        items: {
          create: rows.map(({ l, p, lineNet, lineTotal }) => ({
            productId: p.id,
            quantityMode: 'UNIT',
            quantity: l.quantity,
            unitNetCost: p.netCostPrice,
            vatRatePercent: p.vatRatePercent,
            unitCost: finalFromNet(p.netCostPrice, p.vatRatePercent).toFixed(2),
            lineNetTotal: lineNet.toFixed(2),
            lineTotal: lineTotal.toFixed(2),
            previousNetCostPrice: p.netCostPrice,
            previousCostPrice: p.costPrice,
          })),
        },
      },
      include: { items: { orderBy: { id: 'asc' } } },
    });
    created.items.forEach((item, idx) => {
      const { l, p } = rows[idx]!;
      const stock = (running.get(p.id) ?? p.stock).plus(l.quantity);
      running.set(p.id, stock);
      movements.push({
        productId: p.id,
        type: 'PURCHASE',
        quantity: l.quantity,
        stockAfter: stock.toFixed(3),
        unitNetCost: p.netCostPrice,
        purchaseItemId: item.id,
        userId: ownerId,
        createdAt: at,
      });
      if (voided) {
        const back = stock.minus(l.quantity);
        running.set(p.id, back);
        movements.push({
          productId: p.id,
          type: 'PURCHASE_VOID',
          quantity: `-${l.quantity}`,
          stockAfter: back.toFixed(3),
          unitNetCost: p.netCostPrice,
          purchaseItemId: item.id,
          userId: ownerId,
          createdAt: voided,
        });
      }
    });
    await tx.supplierAccountEntry.create({
      data: {
        supplierId,
        type: 'PURCHASE',
        amount: total.toFixed(2),
        entryDate: dateOnly(day),
        purchaseId: created.id,
        userId: ownerId,
        createdAt: at,
      },
    });
    if (opts.voidedOn) {
      await tx.supplierAccountEntry.create({
        data: {
          supplierId,
          type: 'PURCHASE_VOID',
          amount: total.neg().toFixed(2),
          entryDate: dateOnly(opts.voidedOn),
          purchaseId: created.id,
          userId: ownerId,
          createdAt: voided!,
        },
      });
    }
    return { id: created.id, total };
  };
  const pay = async (
    supplierId: number,
    day: string,
    amount: Decimal,
    purchaseId: number | null,
  ) => {
    await tx.supplierAccountEntry.create({
      data: {
        supplierId,
        type: 'PAYMENT',
        amount: amount.neg().toFixed(2),
        entryDate: dateOnly(day),
        paymentSource: 'BANK_TRANSFER',
        reference: 'Transferencia de ejemplo',
        purchaseId,
        userId: ownerId,
        createdAt: new Date(`${day}T16:00:00.000Z`),
      },
    });
  };

  // Dulce Hogar: dos compras en fechas distintas y un pago parcial en una tercera. Queda debiendo.
  const first = await purchase(dulce.id, addDays(today, -6), [
    { name: 'Chocolate amargo tableta 100 g', quantity: '20' },
    { name: 'Bombón relleno x unidad', quantity: '100' },
    { name: 'Pastillas de menta tubo', quantity: '48' },
  ]);
  await purchase(
    dulce.id,
    addDays(today, -3),
    [
      { name: 'Chocolate amargo tableta 100 g', quantity: '10' },
      { name: 'Pastillas de menta tubo', quantity: '24' },
    ],
    { other: '1500' },
  );
  await pay(
    dulce.id,
    addDays(today, -2),
    first.total.times('0.6').div(100).floor().times(100),
    null,
  );

  // Tabacalera: una compra pagada en el momento (saldo 0) y otra anulada al día siguiente (saldo 0 también).
  const paidNow = await purchase(tabacalera.id, addDays(today, -5), [
    { name: 'Encendedor descartable', quantity: '20' },
    { name: 'Cigarrillos box 20 fuertes', quantity: '10' },
  ]);
  await pay(tabacalera.id, addDays(today, -5), paidNow.total, paidNow.id);
  await purchase(
    tabacalera.id,
    addDays(today, -4),
    [{ name: 'Cigarrillos box 20 fuertes', quantity: '5' }],
    { voidedOn: addDays(today, -3) },
  );
}
