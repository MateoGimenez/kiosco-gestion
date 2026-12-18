// Instalador (ADR 009 sección 11): la clave pública de las copias en `settings`.
//  - CHECK de formato (age1pq1 + minúsculas y números).
//  - Trigger BACKUP_KEY_LOCKED: de vacía a un valor puede cualquiera; cambiarla o borrarla, solo el dueño de la tabla.
// Para simular a `kiosco_app` se crea un rol de prueba SIN ser dueño y se usa `SET LOCAL ROLE` dentro de una transacción.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';

const prisma = createTestPrisma();
const APP_ROLE = 'kiosco_test_app_role';
const KEY_A = 'age1pq1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq0aaaa';
const KEY_B = 'age1pq1zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz9bbbb';

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${APP_ROLE}`);
  await prisma.$executeRawUnsafe(`CREATE ROLE ${APP_ROLE} NOLOGIN`);
  // Como kiosco_app: SELECT y UPDATE en settings; sin TRIGGER y sin ser dueño.
  await prisma.$executeRawUnsafe(`GRANT SELECT, UPDATE ON settings TO ${APP_ROLE}`);
});
beforeEach(() => resetDatabase(prisma));
afterAll(async () => {
  await prisma.$executeRawUnsafe(`REVOKE ALL ON settings FROM ${APP_ROLE}`);
  await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${APP_ROLE}`);
  await prisma.$disconnect();
});

/** Corre un UPDATE sobre la clave como el rol de prueba (no dueño). */
function updateAsApp(value: string | null) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
    await tx.$executeRaw`UPDATE settings SET backup_age_recipient = ${value} WHERE id = 1`;
  });
}

async function currentKey(): Promise<string | null> {
  const s = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
  return s.backupAgeRecipient;
}

async function rejects(promise: Promise<unknown>, text: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e as Error,
  );
  expect(err, 'la base tendría que haber rechazado el cambio').not.toBeNull();
  expect(String(err?.message) + JSON.stringify(err)).toContain(text);
}

describe('columnas nuevas de settings', () => {
  it('tienen los valores por defecto', async () => {
    const s = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
    expect(s.backupDir).toBeNull();
    expect(s.backupExtraDir).toBeNull();
    expect(s.backupAgeRecipient).toBeNull();
    expect(s.networkAccessEnabled).toBe(false);
  });
});

describe('CHECK del formato de la clave', () => {
  it('acepta una clave age1pq1...', async () => {
    await prisma.setting.update({ where: { id: 1 }, data: { backupAgeRecipient: KEY_A } });
    expect(await currentKey()).toBe(KEY_A);
  });

  it.each(['age1abc', 'AGE1PQ1abc', 'age1pq1', 'age1pq1ABC', 'age1pq1ab-c', ' age1pq1abc'])(
    'rechaza %j',
    async (bad) => {
      await rejects(
        prisma.setting.update({ where: { id: 1 }, data: { backupAgeRecipient: bad } }),
        'settings_backup_age_recipient_format',
      );
      expect(await currentKey()).toBeNull();
    },
  );
});

describe('trigger BACKUP_KEY_LOCKED', () => {
  it('de vacía a un valor anda, también para quien no es dueño', async () => {
    await updateAsApp(KEY_A);
    expect(await currentKey()).toBe(KEY_A);
  });

  it('el dueño de la tabla puede cambiarla y borrarla', async () => {
    await prisma.setting.update({ where: { id: 1 }, data: { backupAgeRecipient: KEY_A } });
    await prisma.setting.update({ where: { id: 1 }, data: { backupAgeRecipient: KEY_B } });
    expect(await currentKey()).toBe(KEY_B);
    await prisma.setting.update({ where: { id: 1 }, data: { backupAgeRecipient: null } });
    expect(await currentKey()).toBeNull();
  });

  it('quien no es dueño no puede cambiarla ni borrarla', async () => {
    await prisma.setting.update({ where: { id: 1 }, data: { backupAgeRecipient: KEY_A } });
    await rejects(updateAsApp(KEY_B), 'BACKUP_KEY_LOCKED');
    await rejects(updateAsApp(null), 'BACKUP_KEY_LOCKED');
    expect(await currentKey()).toBe(KEY_A);
  });

  it('quien no es dueño puede escribir otras columnas y repetir la misma clave', async () => {
    await prisma.setting.update({ where: { id: 1 }, data: { backupAgeRecipient: KEY_A } });
    await updateAsApp(KEY_A);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_ROLE}`);
      await tx.$executeRaw`UPDATE settings SET store_name = 'Otro', backup_dir = 'D:\\Copias' WHERE id = 1`;
    });
    const s = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
    expect(s.storeName).toBe('Otro');
    expect(s.backupDir).toBe('D:\\Copias');
    expect(s.backupAgeRecipient).toBe(KEY_A);
  });

  it('el rol de prueba no es dueño de la tabla ni tiene TRIGGER', async () => {
    const [row] = await prisma.$queryRaw<{ owner: boolean; trig: boolean }[]>`
      SELECT (SELECT relowner = (SELECT oid FROM pg_roles WHERE rolname = ${APP_ROLE}) FROM pg_class WHERE relname = 'settings') AS owner,
             has_table_privilege(${APP_ROLE}, 'settings', 'TRIGGER') AS trig`;
    expect(row).toEqual({ owner: false, trig: false });
  });

  it('la función es SECURITY INVOKER', async () => {
    const [row] = await prisma.$queryRaw<{ prosecdef: boolean }[]>`
      SELECT prosecdef FROM pg_proc WHERE proname = 'trg_settings_backup_key_locked'`;
    expect(row?.prosecdef).toBe(false);
  });
});
