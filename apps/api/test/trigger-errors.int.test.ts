// Los errores P0001 de los triggers (segunda barrera de la base, ADR 006 sección 11) son un error NUESTRO: el backend
// ya controla la caja cerrada antes de escribir. Si el trigger salta, la API responde 500 genérico y lo deja en el registro.
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createErrorHandler, isTriggerViolation } from '../src/errors';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { seedUser } from './catalog-helpers';

const prisma = createTestPrisma();
let closedId: number;
let userId: number;

beforeEach(async () => {
  await resetDatabase(prisma);
  userId = (await seedUser(prisma, 'dueno', 'OWNER')).id;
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
});
afterAll(() => prisma.$disconnect());

const insertSale = () =>
  prisma.$executeRaw`
    INSERT INTO sales (cash_session_id, user_id, client_request_id, request_hash, business_date, subtotal, total)
    VALUES (${closedId}, ${userId}, '00000000-0000-4000-8000-000000000001'::uuid, ${'a'.repeat(64)}, '2026-11-27', 1000, 1000)`;

describe('P0001 de los triggers', () => {
  it('se reconoce el error real de la base', async () => {
    const err = await insertSale().then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).not.toBeNull();
    expect(isTriggerViolation(err)).toBe(true);
    // Otros errores de la base no se confunden con un trigger.
    expect(isTriggerViolation(new Error('otra cosa'))).toBe(false);
    expect(isTriggerViolation({ code: 'P2002' })).toBe(false);
    expect(isTriggerViolation(null)).toBe(false);
  });

  it('el manejador central responde 500 genérico (sin el código del trigger) y lo registra', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'trace' }, { write: (s: string) => void lines.push(s) });
    const app = express();
    app.get('/api/x', async () => {
      await insertSale();
    });
    app.use(createErrorHandler(logger));
    const res = await request(app).get('/api/x');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Ocurrió un error inesperado. Probá de nuevo.' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/CASH_SESSION_NOT_OPEN|P0001|trigger/i);
    const logged = lines.map(
      (l) => JSON.parse(l) as { level: number; msg: string; trigger?: boolean },
    );
    const entry = logged.find((l) => l.trigger === true);
    expect(entry).toMatchObject({ level: 50 });
    expect(entry!.msg).toMatch(/trigger/i);
  });
});
