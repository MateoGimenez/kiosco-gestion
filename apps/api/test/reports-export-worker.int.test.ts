// Etapa 7 (hallazgo de QA): si el worker del Excel muere sin mandar el archivo, la exportación falla con un
// error controlado y el lugar se libera (la siguiente exportación anda; no queda todo en 503 SERVER_BUSY).
import { EventEmitter } from 'node:events';
import type { Worker } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { getExport, setupReportsWorld, type ReportsWorld } from './reports-helpers';

// Mientras `broken.on` esté activo, armar el Excel usa un worker falso que sale con código 0 sin mandar nada.
const broken = vi.hoisted(() => ({ on: true }));
vi.mock('../src/modules/reports/reports.xlsx', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/modules/reports/reports.xlsx')>();
  return {
    ...original,
    writeWorkbook: (spec: Parameters<typeof original.writeWorkbook>[0]) => {
      if (!broken.on) return original.writeWorkbook(spec);
      const w = new EventEmitter() as EventEmitter & Record<string, unknown>;
      w.terminate = () => Promise.resolve(0);
      w.postMessage = () => setImmediate(() => w.emit('exit', 0));
      return original.buildInWorker([], () => w as unknown as Worker);
    },
  };
});

const prisma = createTestPrisma();
let w: ReportsWorld;
beforeAll(async () => {
  await resetDatabase(prisma);
  w = await setupReportsWorld(prisma);
});
afterAll(() => prisma.$disconnect());

describe('worker del Excel que sale sin mandar el archivo', () => {
  it('la exportación falla (no se cuelga) y la siguiente funciona', async () => {
    const path = '/api/reports/sales/export?from=2026-11-02&to=2026-11-03';
    const failed = await getExport(w.client, path, w.owner);
    expect(failed.status).toBe(500);
    broken.on = false;
    const ok = await getExport(w.client, path, w.owner);
    expect(ok.status).toBe(200);
  });
});
