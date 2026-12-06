// Etapa 8 (ADR 006 sección 11): los triggers de la base son una segunda barrera para la caja y la cuenta corriente de
// proveedores. Se escribe directo con SQL, salteando la API, para ver que la base rechace el dato imposible
// (error P0001 con un mensaje fijo) y que el caso válido pase.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { seedUser } from './catalog-helpers';

const prisma = createTestPrisma();
let userId: number;
let supplierId: number;
let openId: number;
let closedId: number;
let seq = 0;

beforeEach(async () => {
  await resetDatabase(prisma);
  userId = (await seedUser(prisma, 'dueno', 'OWNER')).id;
  supplierId = (await prisma.supplier.create({ data: { name: 'Distribuidora Sur' } })).id;
  // Una caja cerrada (de ayer) y la abierta de hoy: solo puede haber una abierta a la vez.
  closedId = (
    await prisma.cashSession.create({
      data: {
        shift: 'MORNING',
        businessDate: new Date('2026-11-26'),
        openedById: userId,
        openingCash: '0',
      },
    })
  ).id;
  await prisma.cashSession.update({
    where: { id: closedId },
    data: {
      status: 'CLOSED',
      closedById: userId,
      closedAt: new Date('2026-11-26T20:00:00Z'),
      countedCash: '0',
      expectedCash: '0',
      difference: '0',
    },
  });
  openId = (
    await prisma.cashSession.create({
      data: {
        shift: 'MORNING',
        businessDate: new Date('2026-11-27'),
        openedById: userId,
        openingCash: '0',
      },
    })
  ).id;
});
afterAll(() => prisma.$disconnect());

/** Espera que la base rechace el cambio con el error del trigger (P0001) y el mensaje indicado. */
async function rejects(promise: Promise<unknown>, message: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e as Error,
  );
  expect(err, 'la base tendría que haber rechazado el dato').not.toBeNull();
  const text = `${err?.message} ${JSON.stringify(err)}`;
  expect(text).toContain('P0001');
  expect(text).toContain(message);
}

const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

const insertSale = (cashSessionId: number) =>
  prisma.$executeRaw`
    INSERT INTO sales (cash_session_id, user_id, client_request_id, request_hash, business_date, subtotal, total)
    VALUES (${cashSessionId}, ${userId}, ${uuid()}::uuid, ${'a'.repeat(64)}, '2026-11-27', 1000, 1000)`;

/** Movimiento de caja que no se vincula con la cuenta corriente (un gasto). */
const insertExpense = (cashSessionId: number) =>
  prisma.$executeRaw`
    INSERT INTO cash_movements (cash_session_id, direction, reason, description, amount, user_id)
    VALUES (${cashSessionId}, 'OUT'::cash_direction, 'EXPENSE'::cash_movement_reason, 'Hielo', 800, ${userId})`;

describe('trigger de caja cerrada (sales y cash_movements)', () => {
  it('una venta en una caja ABIERTA pasa', async () => {
    await insertSale(openId);
    expect(await prisma.sale.count()).toBe(1);
  });

  it('una venta en una caja CERRADA se rechaza con CASH_SESSION_NOT_OPEN', async () => {
    await rejects(insertSale(closedId), 'CASH_SESSION_NOT_OPEN');
    expect(await prisma.sale.count()).toBe(0);
  });

  it('un movimiento de caja en una caja ABIERTA pasa', async () => {
    await insertExpense(openId);
    expect(await prisma.cashMovement.count()).toBe(1);
  });

  it('un movimiento de caja en una caja CERRADA se rechaza con CASH_SESSION_NOT_OPEN', async () => {
    await rejects(insertExpense(closedId), 'CASH_SESSION_NOT_OPEN');
    expect(await prisma.cashMovement.count()).toBe(0);
  });

  it('una caja que no existe la informa la clave foránea, no el trigger', async () => {
    const err = await insertSale(999_999).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(`${err?.message} ${JSON.stringify(err)}`).toContain('sales_cash_session_id_fkey');
  });

  it('con la caja ya cerrada, un cierre que llega primero hace esperar y después rechazar la venta', async () => {
    // Una conexión cierra la caja (FOR UPDATE implícito del UPDATE) y otra intenta vender: espera y falla al confirmar el cierre.
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const closing = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE cash_sessions SET status = 'CLOSED', closed_by_id = ${userId}, closed_at = now(),
               counted_cash = 0, expected_cash = 0, difference = 0 WHERE id = ${openId}`;
      await hold;
    });
    await new Promise((r) => setTimeout(r, 200));
    const selling = insertSale(openId);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await closing;
    await rejects(selling, 'CASH_SESSION_NOT_OPEN');
  });
});

describe('trigger de coherencia cash_movements <-> supplier_account_entries', () => {
  /** Asiento de cuenta (devuelve su id). Por defecto, un pago de 500 con efectivo de la caja. */
  async function entry(
    over: { type?: string; amount?: string; source?: string | null } = {},
    tx: Pick<typeof prisma, '$queryRaw'> = prisma,
  ): Promise<number> {
    const type = over.type ?? 'PAYMENT';
    const source = over.source === undefined ? 'CASH_REGISTER' : over.source;
    // La devolución siempre lleva su id y huella (CHECK supplier_account_entries_request_check).
    const requestId = type === 'REFUND' ? uuid() : null;
    const hash = requestId ? 'a'.repeat(64) : null;
    const rows = await tx.$queryRaw<{ id: number }[]>`
      INSERT INTO supplier_account_entries (supplier_id, type, amount, entry_date, payment_source, client_request_id, request_hash, user_id)
      VALUES (${supplierId}, ${type}::supplier_entry_type, ${over.amount ?? '-500'}::numeric, '2026-11-27',
              ${source}::supplier_payment_source, ${requestId}::uuid, ${hash}, ${userId})
      RETURNING id`;
    return rows[0]!.id;
  }

  const movement = (
    over: { reason: string; direction: string; entryId: number; amount?: string },
    tx: Pick<typeof prisma, '$executeRaw'> = prisma,
  ) =>
    tx.$executeRaw`
      INSERT INTO cash_movements (cash_session_id, direction, reason, description, amount, supplier_account_entry_id, user_id)
      VALUES (${openId}, ${over.direction}::cash_direction, ${over.reason}::cash_movement_reason, 'Proveedor',
              ${over.amount ?? '500'}::numeric, ${over.entryId}, ${userId})`;

  /** Asiento + movimiento en UNA transacción (como lo hace el backend). El error sale del movimiento. */
  const pair = (
    entryOver: Parameters<typeof entry>[0],
    mov: { reason: string; direction: string; amount?: string },
  ) =>
    prisma.$transaction(async (tx) => {
      const entryId = await entry(entryOver, tx);
      await movement({ ...mov, entryId }, tx);
    });

  it('un pago con su movimiento (misma transacción) pasa', async () => {
    await prisma.$transaction(async (tx) => {
      const id = await entry({}, tx);
      await movement({ reason: 'SUPPLIER_PAYMENT', direction: 'OUT', entryId: id }, tx);
    });
    expect(await prisma.cashMovement.count()).toBe(1);
  });

  it('una devolución con su movimiento (misma transacción) pasa', async () => {
    await prisma.$transaction(async (tx) => {
      const id = await entry({ type: 'REFUND', amount: '500' }, tx);
      await movement({ reason: 'SUPPLIER_REFUND', direction: 'IN', entryId: id }, tx);
    });
    expect(await prisma.cashMovement.count()).toBe(1);
  });

  it('SUPPLIER_PAYMENT con importe distinto al del asiento se rechaza', async () => {
    await rejects(
      pair({ amount: '-500' }, { reason: 'SUPPLIER_PAYMENT', direction: 'OUT', amount: '499.99' }),
      'CASH_MOVEMENT_ENTRY_MISMATCH',
    );
  });

  it('SUPPLIER_PAYMENT apuntando a una devolución (REFUND) se rechaza', async () => {
    await rejects(
      pair({ type: 'REFUND', amount: '500' }, { reason: 'SUPPLIER_PAYMENT', direction: 'OUT' }),
      'CASH_MOVEMENT_ENTRY_MISMATCH',
    );
  });

  it('SUPPLIER_REFUND apuntando a un pago (PAYMENT) se rechaza', async () => {
    await rejects(
      pair({ amount: '-500' }, { reason: 'SUPPLIER_REFUND', direction: 'IN' }),
      'CASH_MOVEMENT_ENTRY_MISMATCH',
    );
  });

  it('un pago cuyo asiento no es con efectivo de la caja se rechaza', async () => {
    // Transferencia: el asiento solo no necesita movimiento, pero un movimiento que lo nombre sí es incoherente.
    const id = await entry({ source: 'BANK_TRANSFER' });
    await rejects(
      movement({ reason: 'SUPPLIER_PAYMENT', direction: 'OUT', entryId: id }),
      'CASH_MOVEMENT_ENTRY_MISMATCH',
    );
  });

  it('SUPPLIER_PAYMENT sin vínculo lo ataja el CHECK de la tabla (no se repite en el trigger)', async () => {
    const err = await prisma.$executeRaw`
      INSERT INTO cash_movements (cash_session_id, direction, reason, description, amount, user_id)
      VALUES (${openId}, 'OUT'::cash_direction, 'SUPPLIER_PAYMENT'::cash_movement_reason, 'x', 500, ${userId})`.then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(`${err?.message} ${JSON.stringify(err)}`).toContain(
      'cash_movements_reason_direction_check',
    );
  });
});

describe('trigger diferido: un pago o devolución con efectivo de la caja tiene que tener su movimiento', () => {
  const insertEntry = (
    type: string,
    amount: string,
    source: string,
    tx: Pick<typeof prisma, '$executeRaw'>,
  ) =>
    tx.$executeRaw`
      INSERT INTO supplier_account_entries (supplier_id, type, amount, entry_date, payment_source, user_id)
      VALUES (${supplierId}, ${type}::supplier_entry_type, ${amount}::numeric, '2026-11-27', ${source}::supplier_payment_source, ${userId})`;

  it('un PAYMENT con CASH_REGISTER sin movimiento falla AL CONFIRMAR', async () => {
    await rejects(
      prisma.$transaction((tx) => insertEntry('PAYMENT', '-500', 'CASH_REGISTER', tx)),
      'SUPPLIER_ENTRY_WITHOUT_CASH_MOVEMENT',
    );
    expect(await prisma.supplierAccountEntry.count()).toBe(0);
  });

  it('un REFUND con CASH_REGISTER sin movimiento falla AL CONFIRMAR', async () => {
    await rejects(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO supplier_account_entries (supplier_id, type, amount, entry_date, payment_source, client_request_id, request_hash, user_id)
          VALUES (${supplierId}, 'REFUND'::supplier_entry_type, 500, '2026-11-27', 'CASH_REGISTER'::supplier_payment_source, ${uuid()}::uuid, ${'a'.repeat(64)}, ${userId})`;
      }),
      'SUPPLIER_ENTRY_WITHOUT_CASH_MOVEMENT',
    );
  });

  it('un PAYMENT por transferencia no necesita movimiento de caja', async () => {
    await prisma.$transaction((tx) => insertEntry('PAYMENT', '-500', 'BANK_TRANSFER', tx));
    expect(await prisma.supplierAccountEntry.count()).toBe(1);
  });

  it('una compra, un ajuste o un saldo inicial no necesitan movimiento de caja', async () => {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO supplier_account_entries (supplier_id, type, amount, entry_date, description, user_id)
        VALUES (${supplierId}, 'ADJUSTMENT'::supplier_entry_type, 100, '2026-11-27', 'Corrección', ${userId})`;
      await tx.$executeRaw`
        INSERT INTO supplier_account_entries (supplier_id, type, amount, entry_date, user_id)
        VALUES (${supplierId}, 'OPENING_BALANCE'::supplier_entry_type, 1000, '2026-11-27', ${userId})`;
    });
    expect(await prisma.supplierAccountEntry.count()).toBe(2);
  });
});
