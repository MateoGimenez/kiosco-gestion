// Script de volumen para medir los reportes (etapa 7, docs/api/reportes.md sección 12 y 7).
//
// Qué hace: crea una base APARTE (por defecto `kiosco_volume`), le aplica las migraciones y le carga UN AÑO
// de datos realistas de un kiosco: ~180.000 ventas con 1 a 8 líneas y uno o dos medios de pago (5 % anuladas,
// algunas con descuento, crédito con recargo y "Varios"), 3 cajas por día con sus diferencias, ~2.000 productos
// con ventas muy desparejas (pocos productos venden mucho, ~150 no se venden nunca), compras y pagos a 40
// proveedores. Al final corre ANALYZE, como haría el autovacuum en una base real.
//
// NUNCA toca `kiosco_dev` ni `kiosco_test`: el nombre de la base tiene que empezar con "kiosco_volume".
//
// Uso (desde la raíz del repo, con PostgreSQL prendido y .env con DATABASE_URL):
//   npm run db:volume:load                 crea, migra y carga `kiosco_volume` (tarda 2 a 4 minutos)
//   npm run db:volume:drop                 borra `kiosco_volume`
//   npm run db:volume:load -- --db=kiosco_volume_2 --days=120     otra base u otro largo (1 a 366 días)
//
// Para medir: conectarse con `psql` a la base kiosco_volume (mismo usuario y clave que DATABASE_URL) y correr EXPLAIN (ANALYZE, BUFFERS) de las
// consultas de los reportes. Los datos son siempre los mismos (generador con semilla fija).
//
// La URL del servidor sale de DATABASE_URL (solo se usa para conectarse; se cambia el nombre de la base).
// Los usuarios que crea tienen un hash de contraseña falso: no sirven para iniciar sesión.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { calculateSale, getBusinessDate, roundToCents, toDecimal } from '@kiosco/shared';

const API_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const rootEnv = resolve(API_DIR, '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// ---------------------------------------------------------------------------------------------------------
// Argumentos y seguridad
// ---------------------------------------------------------------------------------------------------------
const command = process.argv[2];
const arg = (name: string, fallback: string): string => {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};
const DB_NAME = arg('db', 'kiosco_volume');
const DAYS = Number(arg('days', '366'));

if (command !== 'load' && command !== 'drop') {
  console.error('Uso: tsx scripts/volume-reports.ts <load|drop> [--db=kiosco_volume] [--days=366]');
  process.exit(1);
}
if (!/^kiosco_volume[a-z0-9_]*$/.test(DB_NAME)) {
  console.error(
    `Por seguridad, la base tiene que llamarse "kiosco_volume..." (pediste "${DB_NAME}").`,
  );
  process.exit(1);
}
if (!Number.isInteger(DAYS) || DAYS < 1 || DAYS > 366) {
  console.error('--days tiene que ser un entero de 1 a 366.');
  process.exit(1);
}
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) {
  console.error('Falta DATABASE_URL (ver .env.example).');
  process.exit(1);
}
function urlFor(database: string): string {
  const u = new URL(baseUrl!);
  u.pathname = `/${database}`;
  return u.toString();
}
const volumeUrl = urlFor(DB_NAME);

// ---------------------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------------------
/** Generador pseudoaleatorio con semilla (mulberry32): mismos datos en cada corrida. */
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
const rnd = makeRng(20261202);
const int = (min: number, max: number): number => min + Math.floor(rnd() * (max - min + 1));
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
function weighted<T>(items: readonly T[], weights: readonly number[]): T {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rnd() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]!;
    if (r < 0) return items[i]!;
  }
  return items[items.length - 1]!;
}
const uuidFor = (prefix: string, n: number): string =>
  `${prefix}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const HASH64 = '0'.repeat(64);
const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type Col = [name: string, type: string];
/** Inserta filas en lote con `unnest` (mucho más rápido que fila por fila). */
async function bulk(
  client: pg.Client,
  table: string,
  cols: Col[],
  rows: unknown[][],
  batch = 4000,
): Promise<void> {
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch);
    const arrays = cols.map((_, c) => chunk.map((r) => r[c] ?? null));
    const names = cols.map(([n]) => `"${n}"`).join(', ');
    const unnest = cols.map(([, t], c) => `$${c + 1}::${t}[]`).join(', ');
    await client.query(`INSERT INTO "${table}" (${names}) SELECT * FROM unnest(${unnest})`, arrays);
  }
}

async function adminClient(): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: urlFor('postgres') });
  await c.connect();
  return c;
}

async function dropDatabase(): Promise<void> {
  const admin = await adminClient();
  try {
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [DB_NAME],
    );
    await admin.query(`DROP DATABASE IF EXISTS "${DB_NAME}"`);
    console.log(`Base ${DB_NAME} borrada.`);
  } finally {
    await admin.end();
  }
}

// ---------------------------------------------------------------------------------------------------------
// Datos base
// ---------------------------------------------------------------------------------------------------------
const CATEGORIES: { name: string; subs: string[]; vat: number; margin: number }[] = [
  { name: 'Bebidas', subs: ['Gaseosas', 'Aguas', 'Jugos', 'Cervezas'], vat: 21, margin: 35 },
  {
    name: 'Golosinas',
    subs: ['Chocolates', 'Caramelos', 'Alfajores', 'Chicles'],
    vat: 21,
    margin: 45,
  },
  { name: 'Cigarrillos', subs: ['Cigarrillos', 'Encendedores'], vat: 21, margin: 12 },
  {
    name: 'Almacén',
    subs: ['Galletitas', 'Snacks', 'Infusiones', 'Panificados', 'Conservas'],
    vat: 21,
    margin: 30,
  },
  { name: 'Lácteos', subs: ['Leches', 'Yogures', 'Quesos'], vat: 10.5, margin: 25 },
  { name: 'Fiambrería', subs: ['Fiambres y quesos'], vat: 10.5, margin: 30 },
  { name: 'Limpieza', subs: ['Limpieza del hogar', 'Perfumería'], vat: 21, margin: 38 },
  { name: 'Diarios y revistas', subs: ['Diarios y revistas'], vat: 0, margin: 15 },
  { name: 'Varios', subs: ['Varios'], vat: 21, margin: 0 },
];
const N_PRODUCTS = 2000;
const N_NEVER_SOLD = 150;
const N_SUPPLIERS = 40;
const SALES_PER_DAY = 510; // ~474 reales por la variación de cada día y los domingos más flojos: ~180.000 en 366 días
const SHIFTS = [
  { shift: 'MORNING', hour: 6, share: 0.4 },
  { shift: 'AFTERNOON', hour: 14, share: 0.38 },
  { shift: 'NIGHT', hour: 22, share: 0.22 },
] as const;
const CUTOFF_MINUTES = 360;
const LINES_WEIGHTS = [34, 28, 16, 9, 6, 4, 2, 1];
const METHODS = [
  { id: 1, kind: 'CASH', pct: '0', w: 45 },
  { id: 2, kind: 'DEBIT_CARD', pct: '0', w: 20 },
  { id: 3, kind: 'CREDIT_CARD', pct: '10', w: 10 },
  { id: 4, kind: 'QR', pct: '0', w: 15 },
  { id: 5, kind: 'TRANSFER', pct: '0', w: 10 },
] as const;
const DIFFS = ['-300', '-100', '-50', '-20', '-10', '10', '20', '30', '50', '200'];

interface Product {
  id: number;
  name: string;
  unit: 'UNIT' | 'KG';
  net: string;
  cost: string;
  vat: string;
  price: string;
  supplierId: number;
}

async function load(): Promise<void> {
  const t0 = Date.now();
  await dropDatabase();
  const admin = await adminClient();
  try {
    await admin.query(`CREATE DATABASE "${DB_NAME}"`);
  } finally {
    await admin.end();
  }
  console.log(`Base ${DB_NAME} creada. Aplicando migraciones...`);
  // prisma.config.ts toma DATABASE_URL del entorno (loadEnvFile no pisa lo ya definido).
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: API_DIR,
    env: { ...process.env, DATABASE_URL: volumeUrl },
    stdio: 'inherit',
  });

  const db = new pg.Client({ connectionString: volumeUrl });
  await db.connect();
  try {
    // Base de prueba descartable: las cajas se cargan ya cerradas y con todas sus ventas de un tirón, cosa que los triggers
    // de "caja abierta" (ADR 006 sección 11) no admiten. Se apagan solo durante la carga y se vuelven a prender al final.
    const cashTriggers = [
      ['sales', 'sales_cash_session_open'],
      ['cash_movements', 'cash_movements_cash_session_open'],
    ] as const;
    for (const [table, trg] of cashTriggers)
      await db.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trg}`);
    try {
      await generate(db);
    } finally {
      for (const [table, trg] of cashTriggers)
        await db.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trg}`);
    }
    console.log('ANALYZE...');
    await db.query('ANALYZE');
  } finally {
    await db.end();
  }
  console.log(
    `Listo en ${Math.round((Date.now() - t0) / 1000)} s. Base: ${DB_NAME} (misma conexión que DATABASE_URL, con otro nombre de base).`,
  );
}

async function generate(db: pg.Client): Promise<void> {
  const now = new Date();
  const lastDay = addDays(getBusinessDate(now, CUTOFF_MINUTES), -1);
  const firstDay = addDays(lastDay, -(DAYS - 1));
  console.log(`Días de trabajo: ${firstDay} a ${lastDay} (${DAYS}).`);

  // Prisma llena `updated_at` desde el cliente (no tiene DEFAULT en la base): acá, solo en esta base de
  // prueba, se le pone un DEFAULT para poder cargar con SQL directo.
  for (const t of [
    'users',
    'categories',
    'subcategories',
    'products',
    'suppliers',
    'cash_sessions',
  ]) {
    await db.query(`ALTER TABLE "${t}" ALTER COLUMN "updated_at" SET DEFAULT now()`);
  }

  // --- Usuarios -------------------------------------------------------------------------------------
  const userRows: unknown[][] = [
    [1, 'dueno', 'Dueño Volumen', 'OWNER'],
    [2, 'encargada1', 'Encargada Uno', 'MANAGER'],
    [3, 'encargado2', 'Encargado Dos', 'MANAGER'],
    [4, 'ana', 'Ana', 'EMPLOYEE'],
    [5, 'beto', 'Beto', 'EMPLOYEE'],
    [6, 'carla', 'Carla', 'EMPLOYEE'],
    [7, 'diego', 'Diego', 'EMPLOYEE'],
  ];
  await bulk(
    db,
    'users',
    [
      ['id', 'int'],
      ['username', 'text'],
      ['full_name', 'text'],
      ['role', 'user_role'],
      ['password_hash', 'text'],
    ],
    userRows.map((r) => [...r, 'x-sin-login']),
  );
  const employees = [4, 5, 6, 7];
  const managers = [1, 2, 3];

  // --- Categorías, subcategorías, proveedores ---------------------------------------------------------
  const catRows: unknown[][] = [];
  const subRows: unknown[][] = [];
  const subMeta: { id: number; vat: number; margin: number; isMisc: boolean }[] = [];
  CATEGORIES.forEach((c, ci) => {
    catRows.push([ci + 1, c.name, String(c.margin)]);
    for (const s of c.subs) {
      const id = subRows.length + 1;
      subRows.push([id, ci + 1, s]);
      subMeta.push({ id, vat: c.vat, margin: c.margin, isMisc: c.name === 'Varios' });
    }
  });
  await bulk(
    db,
    'categories',
    [
      ['id', 'int'],
      ['name', 'text'],
      ['margin_percent', 'numeric'],
    ],
    catRows,
  );
  await bulk(
    db,
    'subcategories',
    [
      ['id', 'int'],
      ['category_id', 'int'],
      ['name', 'text'],
    ],
    subRows,
  );

  const supplierRows: unknown[][] = [];
  for (let s = 1; s <= N_SUPPLIERS; s++)
    supplierRows.push([s, `Proveedor ${String(s).padStart(2, '0')}`]);
  await bulk(
    db,
    'suppliers',
    [
      ['id', 'int'],
      ['name', 'text'],
    ],
    supplierRows,
  );

  // --- Productos --------------------------------------------------------------------------------------
  // Id 1 = "Varios". Del 2 al N_PRODUCTS+1, productos reales; el orden de popularidad es el orden de id
  // mezclado, así los populares no quedan todos juntos.
  const sellable = subMeta.filter((s) => !s.isMisc);
  const products: Product[] = [];
  const productRows: unknown[][] = [];
  const miscSub = subMeta.find((s) => s.isMisc)!;
  productRows.push([
    1,
    'Varios',
    null,
    'UNIT',
    miscSub.id,
    '0',
    '0',
    '21',
    '0',
    '0',
    null,
    true,
    true,
  ]);
  for (let i = 0; i < N_PRODUCTS; i++) {
    const id = i + 2;
    const sub = pick(sellable);
    const unit: 'UNIT' | 'KG' = rnd() < 0.05 ? 'KG' : 'UNIT';
    const netNum = Math.round(
      Math.min(15000, Math.max(40, Math.exp(6.4 + rnd() * 2.2 + (unit === 'KG' ? 1 : 0)))),
    );
    const vat = String(sub.vat);
    const net = netNum.toFixed(2);
    const cost = roundToCents(toDecimal(net).times(1 + sub.vat / 100)).toFixed(2);
    const margin = sub.margin + int(-5, 15);
    const price = String(Math.ceil((netNum * (1 + margin / 100) * (1 + sub.vat / 100)) / 10) * 10);
    const supplierId = (id % N_SUPPLIERS) + 1;
    const never = i >= N_PRODUCTS - N_NEVER_SOLD; // los últimos no se venden nunca
    const inactive = never && i % 3 === 0; // ~50 desactivados
    productRows.push([
      id,
      `Producto ${String(id).padStart(4, '0')}`,
      `299${String(id).padStart(9, '0')}0`,
      unit,
      sub.id,
      net,
      cost,
      vat,
      price,
      String(int(0, 60)),
      supplierId,
      false,
      !inactive,
    ]);
    products.push({
      id,
      name: `Producto ${String(id).padStart(4, '0')}`,
      unit,
      net,
      cost,
      vat,
      price,
      supplierId,
    });
  }
  await bulk(
    db,
    'products',
    [
      ['id', 'int'],
      ['name', 'text'],
      ['barcode', 'text'],
      ['sale_unit', 'sale_unit'],
      ['subcategory_id', 'int'],
      ['net_cost_price', 'numeric'],
      ['cost_price', 'numeric'],
      ['vat_rate_percent', 'numeric'],
      ['sale_price', 'numeric'],
      ['stock_quantity', 'numeric'],
      ['default_supplier_id', 'int'],
      ['is_miscellaneous', 'boolean'],
      ['is_active', 'boolean'],
    ],
    productRows,
  );

  // Popularidad: Zipf mezclada. Los últimos N_NEVER_SOLD productos tienen peso 0.
  const order = products.slice(0, N_PRODUCTS - N_NEVER_SOLD);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const cum: number[] = [];
  order.reduce((acc, _p, i) => {
    const w = 1 / Math.pow(i + 1, 0.85);
    cum.push(acc + w);
    return acc + w;
  }, 0);
  const cumTotal = cum[cum.length - 1]!;
  const pickProduct = (): Product => {
    const r = rnd() * cumTotal;
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid]! < r) lo = mid + 1;
      else hi = mid;
    }
    return order[lo]!;
  };

  // --- Compras y cuenta corriente de proveedores ---------------------------------------------------------
  await loadPurchases(db, products, firstDay, lastDay);

  // --- Cajas y ventas, día por día ---------------------------------------------------------------------
  let saleId = 0;
  let itemId = 0;
  let payId = 0;
  let sessionId = 0;
  let moveId = 0;
  let prevSession: { id: number; counted: string } | null = null;
  let totalSales = 0;
  let totalItems = 0;

  for (let d = 0; d < DAYS; d++) {
    const day = addDays(firstDay, d);
    const dayTotal = Math.max(
      150,
      Math.round(SALES_PER_DAY * (0.8 + rnd() * 0.4) * (d % 7 === 6 ? 0.8 : 1)),
    );
    const sessionRows: unknown[][] = [];
    const saleRows: unknown[][] = [];
    const itemRows: unknown[][] = [];
    const payRows: unknown[][] = [];
    const moveRows: unknown[][] = [];

    for (const sh of SHIFTS) {
      sessionId++;
      const openedAt = new Date(
        Date.parse(`${day}T00:00:00Z`) + (sh.hour + 3) * 3_600_000 + int(0, 10) * 60_000,
      );
      const closedAt = new Date(openedAt.getTime() + 8 * 3_600_000 + int(0, 20) * 60_000);
      const openedBy = pick(employees);
      const closedBy = rnd() < 0.85 ? openedBy : pick(managers);
      const nSales = Math.round(dayTotal * sh.share);
      let cashIn = 0;
      let cashOut = 0;

      // Instantes de venta dentro del turno, en orden.
      const times = Array.from(
        { length: nSales },
        () => openedAt.getTime() + 60_000 + Math.floor(rnd() * (8 * 3_600_000 - 120_000)),
      ).sort((a, b) => a - b);
      for (const ts of times) {
        saleId++;
        const createdAt = new Date(ts);
        const sellerId = rnd() < 0.8 ? openedBy : pick(employees);

        // Líneas
        const nLines = weighted([1, 2, 3, 4, 5, 6, 7, 8], LINES_WEIGHTS);
        const chosen = new Map<
          number,
          { p: Product | null; qty: string; price: string; desc: string | null }
        >();
        for (let k = 0; k < nLines; k++) {
          const p = pickProduct();
          if (chosen.has(p.id)) continue;
          const qty =
            p.unit === 'KG'
              ? (int(100, 1500) / 1000).toFixed(3)
              : String(weighted([1, 2, 3, 4, 6], [70, 20, 6, 3, 1]));
          chosen.set(p.id, { p, qty, price: p.price, desc: null });
        }
        const hasMisc = rnd() < 0.03;
        const lines = [...chosen.values()];
        if (hasMisc) {
          lines.push({
            p: null,
            qty: '1',
            price: String(int(2, 60) * 50),
            desc:
              rnd() < 0.7
                ? pick(['Pilas AA', 'Bolsa', 'Fotocopia', 'Recarga', 'Lapicera', 'Cargador'])
                : null,
          });
        }

        // Descuento (4 %), cobro (1 o 2 medios) y anulación (5 %)
        const subtotalGuess = calculateSale({
          lines: lines.map((l) => ({
            quantity: l.qty,
            unitPrice: l.price,
            vatRatePercent: l.p?.vat ?? '21',
          })),
        }).subtotal;
        let discount: { type: 'AMOUNT' | 'PERCENT'; value: string } | null = null;
        if (rnd() < 0.04) {
          discount =
            rnd() < 0.5
              ? { type: 'PERCENT', value: String(pick([5, 10])) }
              : {
                  type: 'AMOUNT',
                  value: String(
                    Math.min(Math.floor(subtotalGuess.toNumber() / 3), pick([100, 200, 500])),
                  ),
                };
          if (discount.type === 'AMOUNT' && Number(discount.value) < 1) discount = null;
        }
        const due = calculateSale({
          lines: lines.map((l) => ({
            quantity: l.qty,
            unitPrice: l.price,
            vatRatePercent: l.p?.vat ?? '21',
          })),
          discount,
        }).amountDue;
        const m1 = weighted(
          METHODS,
          METHODS.map((m) => m.w),
        );
        const split = rnd() < 0.15 && due.gte(1000);
        const paymentsIn: { method: (typeof METHODS)[number]; amount: string }[] = [];
        if (split) {
          const m2 = pick(METHODS.filter((m) => m.id !== m1.id));
          const first = due.div(2).floor();
          paymentsIn.push(
            { method: m1, amount: first.toFixed(2) },
            { method: m2, amount: due.minus(first).toFixed(2) },
          );
        } else {
          paymentsIn.push({ method: m1, amount: due.toFixed(2) });
        }
        const calc = calculateSale({
          lines: lines.map((l) => ({
            quantity: l.qty,
            unitPrice: l.price,
            vatRatePercent: l.p?.vat ?? '21',
          })),
          discount,
          payments: paymentsIn.map((p) => ({ amount: p.amount, surchargePercent: p.method.pct })),
        });

        const voided = rnd() < 0.05;
        const voidedAt = voided ? new Date(ts + int(2, 30) * 60_000) : null;
        saleRows.push([
          saleId,
          sessionId,
          sellerId,
          uuidFor('5', saleId),
          HASH64,
          day,
          voided ? 'VOIDED' : 'COMPLETED',
          calc.subtotal.toFixed(2),
          calc.discountAmount.toFixed(2),
          calc.discountPercent ? calc.discountPercent.toFixed(2) : null,
          calc.discountAmount.isZero() ? null : 'Descuento de ejemplo',
          calc.surchargeAmount.toFixed(2),
          calc.total.toFixed(2),
          voidedAt?.toISOString() ?? null,
          voided ? pick(managers) : null,
          voided ? 'Error de cobro (ejemplo)' : null,
          createdAt.toISOString(),
        ]);
        lines.forEach((l, i) => {
          itemId++;
          const r = calc.lines[i]!;
          itemRows.push([
            itemId,
            saleId,
            l.p?.id ?? 1,
            l.p?.name ?? 'Varios',
            l.desc,
            l.p?.unit ?? 'UNIT',
            l.qty,
            l.price,
            l.p?.net ?? '0',
            l.p?.cost ?? '0',
            l.p?.vat ?? '21',
            r.lineSubtotal.toFixed(2),
            r.discountAmount.toFixed(2),
            r.lineTotal.toFixed(2),
            r.lineNetTotal.toFixed(2),
          ]);
        });
        paymentsIn.forEach((p, i) => {
          payId++;
          const c = calc.payments[i]!;
          payRows.push([
            payId,
            saleId,
            p.method.id,
            p.amount,
            c.surchargeBase.toFixed(2),
            p.method.pct,
            c.surchargeAmount.toFixed(2),
          ]);
          if (p.method.kind === 'CASH') {
            cashIn += Number(p.amount);
            if (voided) {
              cashOut += Number(p.amount); // la devolución sale de la caja (PA-17)
              moveId++;
              moveRows.push([
                moveId,
                sessionId,
                'OUT',
                'SALE_VOID_REFUND',
                'Devolución por anulación',
                p.amount,
                saleId,
                pick(managers),
                voidedAt!.toISOString(),
              ]);
            }
          }
        });
        totalItems += lines.length;
      }
      totalSales += times.length;

      // Un gasto en efectivo por caja, la mayoría de los turnos.
      if (rnd() < 0.6) {
        const amount = int(2, 30) * 100;
        cashOut += amount;
        moveId++;
        moveRows.push([
          moveId,
          sessionId,
          'OUT',
          'EXPENSE',
          'Gasto menor (ejemplo)',
          amount.toFixed(2),
          null,
          openedBy,
          new Date(openedAt.getTime() + 3_600_000).toISOString(),
        ]);
      }

      // Arqueo
      const openingCash = prevSession ? prevSession.counted : '10000.00';
      const expected = Number(openingCash) + cashIn - cashOut;
      const diff = rnd() < 0.85 ? 0 : Number(pick(DIFFS));
      const counted = Math.max(0, expected + diff);
      const nextOpening = counted.toFixed(2);
      sessionRows.push([
        sessionId,
        sh.shift,
        day,
        openedBy,
        openedAt.toISOString(),
        openingCash,
        closedBy,
        closedAt.toISOString(),
        counted.toFixed(2),
        expected.toFixed(2),
        (counted - expected).toFixed(2),
        prevSession?.id ?? null,
        prevSession ? '0.00' : null,
      ]);
      prevSession = { id: sessionId, counted: nextOpening };
    }

    await bulk(
      db,
      'cash_sessions',
      [
        ['id', 'int'],
        ['shift', 'shift'],
        ['business_date', 'date'],
        ['opened_by_id', 'int'],
        ['opened_at', 'timestamptz'],
        ['opening_cash', 'numeric'],
        ['closed_by_id', 'int'],
        ['closed_at', 'timestamptz'],
        ['counted_cash', 'numeric'],
        ['expected_cash', 'numeric'],
        ['difference', 'numeric'],
        ['previous_cash_session_id', 'int'],
        ['opening_difference', 'numeric'],
        ['status', 'cash_session_status'],
      ],
      sessionRows.map((r) => [...r, 'CLOSED']),
    );
    await bulk(
      db,
      'sales',
      [
        ['id', 'int'],
        ['cash_session_id', 'int'],
        ['user_id', 'int'],
        ['client_request_id', 'uuid'],
        ['request_hash', 'text'],
        ['business_date', 'date'],
        ['status', 'sale_status'],
        ['subtotal', 'numeric'],
        ['discount_amount', 'numeric'],
        ['discount_percent', 'numeric'],
        ['discount_reason', 'text'],
        ['surcharge_amount', 'numeric'],
        ['total', 'numeric'],
        ['voided_at', 'timestamptz'],
        ['voided_by_id', 'int'],
        ['void_reason', 'text'],
        ['created_at', 'timestamptz'],
      ],
      saleRows,
    );
    await bulk(
      db,
      'sale_items',
      [
        ['id', 'int'],
        ['sale_id', 'int'],
        ['product_id', 'int'],
        ['product_name', 'text'],
        ['custom_description', 'text'],
        ['sale_unit', 'sale_unit'],
        ['quantity', 'numeric'],
        ['unit_price', 'numeric'],
        ['unit_net_cost', 'numeric'],
        ['unit_cost', 'numeric'],
        ['vat_rate_percent', 'numeric'],
        ['line_subtotal', 'numeric'],
        ['discount_amount', 'numeric'],
        ['line_total', 'numeric'],
        ['line_net_total', 'numeric'],
      ],
      itemRows,
    );
    await bulk(
      db,
      'sale_payments',
      [
        ['id', 'int'],
        ['sale_id', 'int'],
        ['payment_method_id', 'int'],
        ['amount', 'numeric'],
        ['surcharge_base', 'numeric'],
        ['surcharge_percent', 'numeric'],
        ['surcharge_amount', 'numeric'],
      ],
      payRows,
    );
    await bulk(
      db,
      'cash_movements',
      [
        ['id', 'int'],
        ['cash_session_id', 'int'],
        ['direction', 'cash_direction'],
        ['reason', 'cash_movement_reason'],
        ['description', 'text'],
        ['amount', 'numeric'],
        ['sale_id', 'int'],
        ['user_id', 'int'],
        ['created_at', 'timestamptz'],
      ],
      moveRows,
    );
    if (d % 30 === 29) console.log(`  ${d + 1}/${DAYS} días (${totalSales} ventas)`);
  }

  // Las secuencias quedan después del último id cargado a mano.
  for (const [table, max] of [
    ['users', 7],
    ['categories', CATEGORIES.length],
    ['subcategories', subRows.length],
    ['suppliers', N_SUPPLIERS],
    ['products', N_PRODUCTS + 1],
    ['cash_sessions', sessionId],
    ['sales', saleId],
    ['sale_items', itemId],
    ['sale_payments', payId],
    ['cash_movements', moveId],
  ] as const) {
    await db.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), $1)`, [max]);
  }
  console.log(`Ventas: ${totalSales}, líneas: ${totalItems}, cajas: ${sessionId}.`);
}

async function loadPurchases(
  db: pg.Client,
  products: Product[],
  firstDay: string,
  lastDay: string,
): Promise<void> {
  const purchaseRows: unknown[][] = [];
  const itemRows: unknown[][] = [];
  const entryRows: unknown[][] = [];
  const bySupplier = new Map<number, Product[]>();
  for (const p of products)
    bySupplier.set(p.supplierId, [...(bySupplier.get(p.supplierId) ?? []), p]);

  // Saldo inicial a 10 proveedores, el día anterior al primero.
  for (let s = 1; s <= 10; s++) {
    entryRows.push([
      s,
      s,
      'OPENING_BALANCE',
      String(int(5, 80) * 1000) + '.00',
      addDays(firstDay, -1),
      null,
      null,
      'Saldo inicial',
      1,
    ]);
  }
  let entryId = 10;
  let purchaseId = 0;
  let itemId = 0;
  const days = Math.round((Date.parse(lastDay) - Date.parse(firstDay)) / 86_400_000) + 1;
  for (let d = 0; d < days; d++) {
    const day = addDays(firstDay, d);
    for (let k = 0; k < (rnd() < 0.2 ? 4 : 3); k++) {
      purchaseId++;
      const supplierId = int(1, N_SUPPLIERS);
      const pool = bySupplier.get(supplierId)!;
      const n = int(4, 14);
      let netTotal = toDecimal('0');
      let vatTotal = toDecimal('0');
      const used = new Set<number>();
      for (let i = 0; i < n; i++) {
        const p = pick(pool);
        if (used.has(p.id)) continue;
        used.add(p.id);
        itemId++;
        const pack = rnd() < 0.3 && p.unit === 'UNIT';
        let qty: string;
        let unitNet: string;
        let lineNet: string;
        let packCount: string | null = null;
        let unitsPerPack: string | null = null;
        let packNet: string | null = null;
        if (pack) {
          packCount = String(int(1, 8));
          unitsPerPack = String(pick([6, 12, 24]));
          packNet = roundToCents(toDecimal(p.net).times(unitsPerPack)).toFixed(2);
          qty = toDecimal(packCount).times(unitsPerPack).toFixed(3);
          unitNet = roundToCents(toDecimal(packNet).div(unitsPerPack)).toFixed(2);
          lineNet = toDecimal(packCount).times(packNet).toFixed(2);
        } else {
          qty = p.unit === 'KG' ? (int(2, 20) + int(0, 9) / 10).toFixed(3) : String(int(6, 48));
          unitNet = p.net;
          lineNet = roundToCents(toDecimal(qty).times(unitNet)).toFixed(2);
        }
        const unitCost = roundToCents(
          toDecimal(unitNet).times(toDecimal('1').plus(toDecimal(p.vat).div(100))),
        ).toFixed(2);
        const lineTotal = roundToCents(
          toDecimal(lineNet).times(toDecimal('1').plus(toDecimal(p.vat).div(100))),
        );
        netTotal = netTotal.plus(lineNet);
        vatTotal = vatTotal.plus(lineTotal.minus(lineNet));
        itemRows.push([
          itemId,
          purchaseId,
          p.id,
          pack ? 'PACK' : 'UNIT',
          packCount,
          unitsPerPack,
          packNet,
          qty,
          unitNet,
          p.vat,
          unitCost,
          lineNet,
          lineTotal.toFixed(2),
          unitNet,
          unitCost,
        ]);
      }
      const other = rnd() < 0.2 ? toDecimal(String(int(1, 20) * 100)) : toDecimal('0');
      const total = netTotal.plus(vatTotal).plus(other);
      const voided = rnd() < 0.03;
      const createdAt = new Date(Date.parse(`${day}T15:00:00Z`));
      purchaseRows.push([
        purchaseId,
        supplierId,
        uuidFor('6', purchaseId),
        HASH64,
        pick(['INVOICE', 'DELIVERY_NOTE']),
        String(10000 + purchaseId),
        day,
        netTotal.toFixed(2),
        vatTotal.toFixed(2),
        other.toFixed(2),
        total.toFixed(2),
        voided ? 'VOIDED' : 'CONFIRMED',
        2,
        voided ? new Date(createdAt.getTime() + 3_600_000).toISOString() : null,
        voided ? 2 : null,
        voided ? 'Cargada dos veces (ejemplo)' : null,
        createdAt.toISOString(),
      ]);
      entryId++;
      entryRows.push([
        entryId,
        supplierId,
        'PURCHASE',
        total.toFixed(2),
        day,
        purchaseId,
        null,
        null,
        2,
      ]);
      if (voided) {
        entryId++;
        entryRows.push([
          entryId,
          supplierId,
          'PURCHASE_VOID',
          total.neg().toFixed(2),
          day,
          purchaseId,
          null,
          null,
          2,
        ]);
      } else if (rnd() < 0.7) {
        // Pago días después (nunca en el futuro).
        const payDay = addDays(day, int(0, 20));
        if (payDay <= lastDay) {
          entryId++;
          entryRows.push([
            entryId,
            supplierId,
            'PAYMENT',
            total.neg().toFixed(2),
            payDay,
            null,
            pick(['BANK_TRANSFER', 'CASH_OUTSIDE_REGISTER']),
            null,
            2,
          ]);
        }
      }
    }
  }
  await bulk(
    db,
    'purchases',
    [
      ['id', 'int'],
      ['supplier_id', 'int'],
      ['client_request_id', 'uuid'],
      ['request_hash', 'text'],
      ['document_type', 'purchase_document_type'],
      ['document_number', 'text'],
      ['document_date', 'date'],
      ['net_total', 'numeric'],
      ['vat_total', 'numeric'],
      ['other_charges_amount', 'numeric'],
      ['total', 'numeric'],
      ['status', 'purchase_status'],
      ['user_id', 'int'],
      ['voided_at', 'timestamptz'],
      ['voided_by_id', 'int'],
      ['void_reason', 'text'],
      ['created_at', 'timestamptz'],
    ],
    purchaseRows,
  );
  await bulk(
    db,
    'purchase_items',
    [
      ['id', 'int'],
      ['purchase_id', 'int'],
      ['product_id', 'int'],
      ['quantity_mode', 'purchase_quantity_mode'],
      ['pack_count', 'numeric'],
      ['units_per_pack', 'numeric'],
      ['pack_net_cost', 'numeric'],
      ['quantity', 'numeric'],
      ['unit_net_cost', 'numeric'],
      ['vat_rate_percent', 'numeric'],
      ['unit_cost', 'numeric'],
      ['line_net_total', 'numeric'],
      ['line_total', 'numeric'],
      ['previous_net_cost_price', 'numeric'],
      ['previous_cost_price', 'numeric'],
    ],
    itemRows,
  );
  await bulk(
    db,
    'supplier_account_entries',
    [
      ['id', 'int'],
      ['supplier_id', 'int'],
      ['type', 'supplier_entry_type'],
      ['amount', 'numeric'],
      ['entry_date', 'date'],
      ['purchase_id', 'int'],
      ['payment_source', 'supplier_payment_source'],
      ['description', 'text'],
      ['user_id', 'int'],
    ],
    entryRows,
  );
  for (const [table, max] of [
    ['purchases', purchaseId],
    ['purchase_items', itemId],
    ['supplier_account_entries', entryId],
  ] as const) {
    await db.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), $1)`, [max]);
  }
  console.log(
    `Compras: ${purchaseId}, líneas de compra: ${itemId}, movimientos de cuenta: ${entryId}.`,
  );
}

try {
  if (command === 'drop') await dropDatabase();
  else await load();
} catch (error) {
  console.error(error);
  process.exit(1);
}
