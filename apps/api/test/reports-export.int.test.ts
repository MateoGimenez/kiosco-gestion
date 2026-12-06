// Etapa 7: exportación a Excel (docs/api/reportes.md, sección 6 y 9.3 I). Los datos de 9.2 se arman una vez.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { REPORT_KINDS } from '@kiosco/shared';
import { createTestPrisma, resetDatabase } from './db/test-db';
import { buildTestApp, clientFor } from './helpers';
import {
  getExport,
  readWorkbook,
  rowOf,
  setupReportsWorld,
  unzipXlsx,
  type ReportsWorld,
} from './reports-helpers';
import type { AppContext } from '../src/context';
import { AppError } from '../src/errors';
import { exportGate } from '../src/modules/reports/reports.export';
import { runReadOnly } from '../src/modules/reports/reports.tx';

const prisma = createTestPrisma();
let w: ReportsWorld;
beforeAll(async () => {
  await resetDatabase(prisma);
  w = await setupReportsWorld(prisma);
});
afterAll(() => prisma.$disconnect());

const RANGE = 'from=2026-11-02&to=2026-11-03';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const exportOf = (path: string, cookie = w.owner) => getExport(w.client, path, cookie);

/** Los 9 reportes con su query y el nombre de archivo esperado (6.6). */
const EXPORTS: { kind: string; query: string; fileName: string }[] = [
  { kind: 'sales', query: `?${RANGE}`, fileName: 'ventas-2026-11-02-al-2026-11-03.xlsx' },
  {
    kind: 'top-products',
    query: `?${RANGE}`,
    fileName: 'mas-vendidos-2026-11-02-al-2026-11-03.xlsx',
  },
  {
    kind: 'idle-products',
    query: `?${RANGE}`,
    fileName: 'sin-movimiento-2026-11-02-al-2026-11-03.xlsx',
  },
  { kind: 'profit', query: `?${RANGE}`, fileName: 'ganancia-2026-11-02-al-2026-11-03.xlsx' },
  {
    kind: 'cash-differences',
    query: `?${RANGE}`,
    fileName: 'diferencias-de-caja-2026-11-02-al-2026-11-03.xlsx',
  },
  {
    kind: 'miscellaneous-sales',
    query: `?${RANGE}`,
    fileName: 'ventas-varios-2026-11-02-al-2026-11-03.xlsx',
  },
  {
    kind: 'supplier-debt',
    query: '?asOf=2026-11-02',
    fileName: 'deuda-proveedores-2026-11-02.xlsx',
  },
  { kind: 'stock-valuation', query: '', fileName: '' },
  { kind: 'restock', query: '', fileName: '' },
];

describe('Cada exportación responde un .xlsx con su nombre y los encabezados de seguridad', () => {
  for (const e of EXPORTS) {
    it(e.kind, async () => {
      const res = await exportOf(`/api/reports/${e.kind}/export${e.query}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe(XLSX);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      const disposition = res.headers['content-disposition'] ?? '';
      expect(disposition).toMatch(/^attachment; filename="[a-z0-9-]+\.xlsx"$/);
      if (e.fileName) expect(disposition).toContain(`filename="${e.fileName}"`);
      // Los "foto" se llaman con la fecha de hoy.
      else expect(disposition).toMatch(/-\d{4}-\d{2}-\d{2}\.xlsx"$/);
      // Es un zip (.xlsx) de verdad.
      expect(res.buffer.subarray(0, 2).toString('latin1')).toBe('PK');
    });
  }

  it('con from = to, el nombre lleva una sola fecha', async () => {
    const res = await exportOf('/api/reports/sales/export?from=2026-11-02&to=2026-11-02');
    expect(res.headers['content-disposition']).toContain('filename="ventas-2026-11-02.xlsx"');
  });

  it('cubre los 9 reportes de REPORT_KINDS', () => {
    expect(EXPORTS.map((e) => e.kind).sort()).toEqual([...REPORT_KINDS].sort());
  });
});

describe('Estructura de cada hoja (6.2)', () => {
  it('encabezado de 4 filas, fila vacía, encabezados de columna y filas fijas', async () => {
    const res = await exportOf(`/api/reports/sales/export?${RANGE}`);
    const wb = await readWorkbook(res.buffer);
    expect(Object.keys(wb)).toEqual([
      'Resumen',
      'Por día',
      'Por turno',
      'Por caja',
      'Por medio de pago',
    ]);
    const sheet = wb['Por día']!;
    expect(sheet[0]![0]).toBe('Kiosco');
    expect(sheet[1]![0]).toBe('Ventas por día de trabajo');
    expect(sheet[2]![0]).toBe(
      'Días de trabajo del 02/11/2026 al 03/11/2026 (cada día empieza a las 06:00)',
    );
    expect(String(sheet[3]![0])).toMatch(
      /^Generado por Usuario dueno el \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/,
    );
    expect(sheet[4]!.every((c) => c === null)).toBe(true);
    expect(sheet[5]).toEqual(['Día de trabajo', 'Ventas', 'Vendido', 'Recargo', 'Cobrado']);
    // Las 6 primeras filas quedan fijas al bajar.
    const xml = unzipXlsx(res.buffer);
    expect(xml['xl/worksheets/sheet2.xml']).toMatch(/<pane[^>]*ySplit="6"/);
    // Los nombres de hoja: hasta 31 caracteres y sin [ ] : * ? / \
    for (const name of Object.keys(wb)) {
      expect(name.length).toBeLessThanOrEqual(31);
      expect(name).not.toMatch(/[[\]:*?/\\]/);
    }
  });

  it('en las "foto" la fila 3 dice "Situación al ..." y en la deuda, "Saldos al ..."', async () => {
    const stock = await readWorkbook(
      (await exportOf('/api/reports/stock-valuation/export')).buffer,
    );
    expect(String(stock['Stock valorizado']![2]![0])).toMatch(
      /^Situación al \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/,
    );
    const debt = await readWorkbook(
      (await exportOf('/api/reports/supplier-debt/export?asOf=2026-11-02')).buffer,
    );
    expect(debt['Deuda']![2]![0]).toBe(
      'Saldos al 02/11/2026 (movimientos con fecha hasta ese día, incluido)',
    );
    // Sin asOf: siempre dice la fecha usada.
    const today = await readWorkbook((await exportOf('/api/reports/supplier-debt/export')).buffer);
    expect(String(today['Deuda']![2]![0])).toMatch(/^Saldos al \d{2}\/\d{2}\/\d{4} \(movimientos/);
  });

  it('los filtros se ven en la fila 3 ("Turno: Noche", "Ordenado por: Cantidad")', async () => {
    const sales = await readWorkbook(
      (await exportOf(`/api/reports/sales/export?${RANGE}&shift=NIGHT`)).buffer,
    );
    expect(String(sales['Resumen']![2]![0])).toContain('Turno: Noche');
    const top = await readWorkbook(
      (
        await exportOf(
          `/api/reports/top-products/export?${RANGE}&sortBy=quantity&categoryId=${w.categories.bebidas}`,
        )
      ).buffer,
    );
    const line = String(top['Más vendidos']![2]![0]);
    expect(line).toContain('Ordenado por: Cantidad');
    expect(line).toContain('Categoría: Bebidas');
  });
});

describe('I. Mismos totales que la pantalla (9.3 I)', () => {
  it('ventas: Vendido 10912, Recargo 242, Cobrado 11154, Anuladas 1 / 2420; Por día con su total', async () => {
    const res = await exportOf(`/api/reports/sales/export?${RANGE}`);
    const wb = await readWorkbook(res.buffer);
    const resumen = wb['Resumen']!;
    expect(rowOf(resumen, 'Vendido sin recargo')[1]).toBe(10912);
    expect(rowOf(resumen, 'Recargo de crédito')[1]).toBe(242);
    expect(rowOf(resumen, 'Cobrado')[1]).toBe(11154);
    expect(rowOf(resumen, 'Anuladas: cantidad (no suman)')[1]).toBe(1);
    expect(rowOf(resumen, 'Anuladas: importe (no suman)')[1]).toBe(2420);
    const porDia = wb['Por día']!;
    expect(porDia.slice(6, 9).map((r) => r.slice(1))).toEqual([
      [3, 7645, 242, 7887],
      [1, 3267, 0, 3267],
      [4, 10912, 242, 11154],
    ]);
    expect((porDia[6]![0] as Date).toISOString()).toBe('2026-11-02T00:00:00.000Z');
    // El mismo número que la respuesta JSON.
    const json = (await w.client.get(`/api/reports/sales?${RANGE}`, w.owner)).body;
    expect(rowOf(resumen, 'Cobrado')[1]).toBe(Number(json.totals.total));
  });

  it('los números son celdas numéricas con formato es-AR y no hay ninguna fórmula', async () => {
    const res = await exportOf(`/api/reports/sales/export?${RANGE}`);
    const xml = unzipXlsx(res.buffer);
    const styles = xml['xl/styles.xml']!;
    expect(styles).toContain('&quot;$ &quot;#,##0;&quot;-$ &quot;#,##0');
    expect(styles).toContain('dd/mm/yyyy');
    const sheet = xml['xl/worksheets/sheet1.xml']!;
    // "Vendido sin recargo" = 10912 como número (t="n" o sin t), no como texto.
    expect(sheet).toMatch(/<v>10912<\/v>/);
    expect(sheet).not.toContain('<f>');
    expect(sheet).not.toMatch(/<f[ >]/);
  });

  it('ninguna de las 9 exportaciones tiene fórmulas', async () => {
    for (const e of EXPORTS) {
      const res = await exportOf(`/api/reports/${e.kind}/export${e.query}`);
      const xml = unzipXlsx(res.buffer);
      for (const [name, content] of Object.entries(xml)) {
        if (name.startsWith('xl/worksheets/'))
          expect(content, `${e.kind} ${name}`).not.toMatch(/<f[ >/]/);
      }
    }
  });

  it('ganancia: 2300 y margen 35.94 (número con formato 0.00 " %"); el encargado recibe 403 en JSON', async () => {
    const res = await exportOf(`/api/reports/profit/export?${RANGE}`);
    const wb = await readWorkbook(res.buffer);
    expect(rowOf(wb['Resumen']!, 'Ganancia')[1]).toBe(2300);
    expect(rowOf(wb['Resumen']!, 'Margen sobre costo')[1]).toBe(35.94);
    expect(rowOf(wb['Resumen']!, 'Costo')[1]).toBe(6400);
    expect(unzipXlsx(res.buffer)['xl/styles.xml']).toContain('0.00&quot; %&quot;');
    expect(rowOf(wb['Por categoría']!, 'Total')[5]).toBe(2300);
    const denied = await exportOf(`/api/reports/profit/export?${RANGE}`, w.manager);
    expect(denied.status).toBe(403);
    expect(denied.json?.error?.code).toBe('FORBIDDEN');
    expect(denied.headers['content-type']).toContain('application/json');
  });

  it('"Varios": la fecha y hora de V3 es 03/11/2026 02:30 y el día de trabajo, 02/11/2026', async () => {
    const wb = await readWorkbook(
      (await exportOf(`/api/reports/miscellaneous-sales/export?${RANGE}`)).buffer,
    );
    const row = wb['Ventas de Varios']![6]!;
    // Hora "de reloj de pared" de Buenos Aires escrita como UTC: no depende de la zona de la PC.
    expect((row[0] as Date).toISOString()).toBe('2026-11-03T02:30:00.000Z');
    expect((row[1] as Date).toISOString()).toBe('2026-11-02T00:00:00.000Z');
    expect(row.slice(2)).toEqual([3, 'Noche', 'Beto', 'Pila AA', 1, 700, 0, 700]);
    const porVendedor = wb['Por vendedor']!;
    expect(porVendedor[6]).toEqual(['Beto', 1, 700]);
    expect(rowOf(porVendedor, 'Total').slice(1)).toEqual([1, 700]);
    const styles = unzipXlsx(
      (await exportOf(`/api/reports/miscellaneous-sales/export?${RANGE}`)).buffer,
    )['xl/styles.xml']!;
    expect(styles).toContain('dd/mm/yyyy hh:mm');
  });

  it('deuda a una fecha: Sur 30300, "Le debemos" 32300, "Neto" 17300 (los mismos de G)', async () => {
    const res = await exportOf('/api/reports/supplier-debt/export?asOf=2026-11-02');
    expect(res.headers['content-disposition']).toContain('deuda-proveedores-2026-11-02.xlsx');
    const sheet = (await readWorkbook(res.buffer))['Deuda']!;
    expect(sheet[2]![0]).toBe(
      'Saldos al 02/11/2026 (movimientos con fecha hasta ese día, incluido)',
    );
    expect(rowOf(sheet, 'Distribuidora Sur')[2]).toBe(30300);
    expect(rowOf(sheet, 'Le debemos')[2]).toBe(32300);
    expect(rowOf(sheet, 'Nos deben')[2]).toBe(-15000);
    expect(rowOf(sheet, 'Neto')[2]).toBe(17300);
    // El mismo que la pantalla.
    const json = (await w.client.get('/api/reports/supplier-debt?asOf=2026-11-02', w.owner)).body;
    expect(rowOf(sheet, 'Neto')[2]).toBe(Number(json.totals.net));
  });

  it('asOf de mañana en la exportación: 400 en JSON, nunca un archivo', async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const res = await exportOf(`/api/reports/supplier-debt/export?asOf=${tomorrow}`);
    expect(res.status).toBe(400);
    expect(res.json?.error?.code).toBe('VALIDATION_ERROR');
  });

  it('diferencias de caja: Cajas con la #2 (abrió Beto, cerró Lucía); Por empleado con Ana y Beto, sin Lucía', async () => {
    const wb = await readWorkbook(
      (await exportOf(`/api/reports/cash-differences/export?${RANGE}`)).buffer,
    );
    const cajas = wb['Cajas']!;
    expect(cajas[7]!.slice(0, 5)).toEqual([
      `#${w.cash.c2}`,
      expect.any(Date),
      'Noche',
      'Beto',
      'Lucía',
    ]);
    expect(cajas[7]!.slice(5)).toEqual([3000, 3000, 3050, 50, -3110, 0]);
    const empleados = wb['Por empleado']!;
    expect(empleados[2]![0]).toContain('Según quién abrió la caja');
    expect(empleados.slice(6, 8).map((r) => r[0])).toEqual(['Ana', 'Beto']);
    expect(empleados.some((r) => r[0] === 'Lucía')).toBe(false);
    expect(rowOf(empleados, 'Total').slice(1)).toEqual([3, 2, -100, 50, -50]);
  });

  it('stock valorizado: lista, por categoría y la hoja de negativos aparte', async () => {
    const wb = await readWorkbook((await exportOf('/api/reports/stock-valuation/export')).buffer);
    expect(Object.keys(wb)).toEqual([
      'Stock valorizado',
      'Por categoría',
      'Stock negativo (no resta)',
    ]);
    expect(rowOf(wb['Stock valorizado']!, 'Total')[7]).toBe(22400);
    expect(rowOf(wb['Stock valorizado']!, 'Activos')[7]).toBe(20900);
    expect(rowOf(wb['Stock valorizado']!, 'Desactivados')[7]).toBe(1500);
    expect(rowOf(wb['Stock valorizado']!, 'Queso de máquina por kg').slice(4, 8)).toEqual([
      2.35,
      'kg',
      4000,
      9400,
    ]);
    expect(wb['Stock negativo (no resta)']![6]).toEqual(['Chicle menta', 'Golosinas', -4, 100]);
  });

  it('para reponer y sin movimiento y más vendidos: filas y totales', async () => {
    const restock = await readWorkbook((await exportOf('/api/reports/restock/export')).buffer);
    expect(restock['Para reponer']![6]).toEqual([
      'Chicle menta',
      null,
      'Golosinas',
      'Chicles',
      null,
      -4,
      0,
      4,
    ]);
    const idle = await readWorkbook(
      (await exportOf(`/api/reports/idle-products/export?${RANGE}`)).buffer,
    );
    expect(idle['Sin movimiento']![6]![0]).toBe('Chicle menta');
    expect(idle['Sin movimiento']![6]![6]).toBe('Nunca');
    expect((idle['Sin movimiento']![7]![6] as Date).toISOString()).toBe('2026-10-30T00:00:00.000Z');
    const top = await readWorkbook(
      (await exportOf(`/api/reports/top-products/export?${RANGE}`)).buffer,
    );
    const sheet = top['Más vendidos']!;
    expect(sheet[6]).toEqual([
      1,
      'Gaseosa 500 ml',
      null,
      'Bebidas',
      'Gaseosas',
      2,
      'unidades',
      4598,
      2,
    ]);
    expect(rowOf(sheet, 'Total')[7]).toBe(10212);
    expect(rowOf(sheet, 'Varios (aparte)')[7]).toBe(700);
  });

  it('el orden pedido (sortBy=quantity) se respeta en el archivo', async () => {
    const top = await readWorkbook(
      (await exportOf(`/api/reports/top-products/export?${RANGE}&sortBy=quantity`)).buffer,
    );
    expect(top['Más vendidos']!.slice(6, 9).map((r) => r[1])).toEqual([
      'Gaseosa 500 ml',
      'Alfajor triple',
      'Queso de máquina por kg',
    ]);
  });

  it('el encargado: ningún archivo que puede bajar tiene columnas de costo, ganancia ni valor', async () => {
    for (const e of EXPORTS.filter((x) => !['profit', 'stock-valuation'].includes(x.kind))) {
      const res = await exportOf(`/api/reports/${e.kind}/export${e.query}`, w.manager);
      expect(res.status, e.kind).toBe(200);
      const wb = await readWorkbook(res.buffer);
      for (const rows of Object.values(wb)) {
        const header = (rows[5] ?? []).map(String);
        for (const forbidden of [
          'Costo',
          'Costo neto',
          'Ganancia',
          'Valor',
          'Margen sobre costo',
        ]) {
          expect(header, `${e.kind}: ${forbidden}`).not.toContain(forbidden);
        }
      }
    }
  });
});

describe('Límites: filas, una exportación a la vez, tiempo máximo y solo lectura', () => {
  it('más filas que el tope: 422 REPORT_TOO_LARGE con maxRows, en JSON y sin archivo', async () => {
    const small = clientFor(buildTestApp('local', { prisma, reportExportMaxRows: 2 }), 'local');
    const res = await getExport(small, `/api/reports/top-products/export?${RANGE}`, w.owner);
    expect(res.status).toBe(422);
    expect(res.json?.error).toMatchObject({ code: 'REPORT_TOO_LARGE', details: { maxRows: 2 } });
    // Con un tope que alcanza, sale.
    const ok = clientFor(buildTestApp('local', { prisma, reportExportMaxRows: 3 }), 'local');
    expect((await getExport(ok, `/api/reports/top-products/export?${RANGE}`, w.owner)).status).toBe(
      200,
    );
  });

  it('dos exportaciones a la vez: una sale y la otra recibe 503 SERVER_BUSY con Retry-After', async () => {
    // Un Prisma que demora el comienzo de la transacción, para que las dos se pisen sin depender del azar.
    const slow = new Proxy(prisma, {
      get(target, prop, receiver) {
        if (prop === '$transaction') {
          return async (...args: unknown[]) => {
            await new Promise((r) => setTimeout(r, 300));
            return (target.$transaction as (...a: unknown[]) => unknown)(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const slowClient = clientFor(buildTestApp('local', { prisma: slow }), 'local');
    const [a, b] = await Promise.all([
      getExport(slowClient, `/api/reports/sales/export?${RANGE}`, w.owner),
      (async () => {
        await new Promise((r) => setTimeout(r, 80));
        return getExport(slowClient, `/api/reports/top-products/export?${RANGE}`, w.owner);
      })(),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 503]);
    const busy = a.status === 503 ? a : b;
    expect(busy.json?.error).toMatchObject({
      code: 'SERVER_BUSY',
      details: { retryAfterSeconds: 5 },
    });
    expect(busy.headers['retry-after']).toBe('5');
    // Después de terminar, el lugar se libera.
    expect((await exportOf(`/api/reports/sales/export?${RANGE}`)).status).toBe(200);
  });

  it('reportes JSON: con el límite lleno, el pedido extra recibe 503 SERVER_BUSY y después vuelve a andar', async () => {
    const slow = new Proxy(prisma, {
      get(target, prop, receiver) {
        if (prop === '$transaction') {
          return async (...args: unknown[]) => {
            await new Promise((r) => setTimeout(r, 400));
            return (target.$transaction as (...a: unknown[]) => unknown)(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const limited = clientFor(
      buildTestApp('local', { prisma: slow, reportJsonMaxConcurrent: 2 }),
      'local',
    );
    const url = `/api/reports/sales?${RANGE}`;
    const [a, b, c] = await Promise.all([
      limited.get(url, w.owner),
      limited.get(url, w.owner),
      (async () => {
        await new Promise((r) => setTimeout(r, 100));
        return limited.get(url, w.owner);
      })(),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(c.status).toBe(503);
    expect(c.body.error).toMatchObject({ code: 'SERVER_BUSY', details: { retryAfterSeconds: 5 } });
    expect(c.headers['retry-after']).toBe('5');
    // Al terminar los anteriores, el lugar se libera.
    expect((await limited.get(url, w.owner)).status).toBe(200);
    // Un pedido inválido no ocupa lugar ni da "ocupado".
    expect(
      (await limited.get('/api/reports/sales?from=2026-11-03&to=2026-11-02', w.owner)).status,
    ).toBe(400);
  });

  it('un pedido inválido no ocupa el lugar ni da "ocupado"', async () => {
    expect(exportGate.tryAcquire()).toBe(true);
    try {
      const bad = await exportOf('/api/reports/sales/export?from=2026-11-03&to=2026-11-02');
      expect(bad.status).toBe(400);
    } finally {
      exportGate.release();
    }
  });

  it('una consulta que pasa el tiempo máximo se corta con 503 REPORT_TIMEOUT', async () => {
    const ctx = { prisma } as unknown as AppContext;
    const err = await runReadOnly(ctx, (tx) => tx.$queryRaw`SELECT pg_sleep(2)`, 150).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: 503, code: 'REPORT_TIMEOUT' });
  });

  it('la transacción es de solo lectura: un INSERT falla', async () => {
    const ctx = { prisma } as unknown as AppContext;
    await expect(
      runReadOnly(
        ctx,
        (tx) =>
          tx.$executeRaw`INSERT INTO categories (name, margin_percent, updated_at) VALUES ('x', 1, now())`,
      ),
    ).rejects.toThrow(/read-only/i);
  });
});

describe('Auditoría REPORT_EXPORT (decidida el 2026-12-02)', () => {
  // La auditoría es de solo agregar (no se puede borrar): cada test mira solo las filas nuevas.
  let baseline = 0;
  const exportLogs = () =>
    prisma.auditLog.findMany({
      where: { action: 'REPORT_EXPORT', id: { gt: baseline } },
      orderBy: { id: 'asc' },
    });
  beforeEach(async () => {
    const last = await prisma.auditLog.aggregate({ _max: { id: true } });
    baseline = Number(last._max.id ?? 0);
  });

  it('una exportación deja una fila con usuario, reporte, filtros, filas, puerta e IP', async () => {
    const res = await exportOf(`/api/reports/profit/export?${RANGE}`);
    expect(res.status).toBe(200);
    const logs = await exportLogs();
    expect(logs).toHaveLength(1);
    const log = logs[0]!;
    expect(log).toMatchObject({
      userId: w.ownerId,
      entityType: 'Report',
      entityId: 'profit',
      channel: 'LOCAL',
    });
    expect(log.ipAddress).toBeTruthy();
    const details = log.details as {
      report: string;
      filters: Record<string, unknown>;
      rowCount: number;
    };
    expect(details.report).toBe('profit');
    expect(details.filters).toMatchObject({ from: '2026-11-02', to: '2026-11-03' });
    expect(details.rowCount).toBeGreaterThan(0);
    expect(Object.keys(details).sort()).toEqual(['filters', 'report', 'rowCount']);
  });

  it('no guarda importes ni contenido del archivo (ganancia 2300, costo 6400)', async () => {
    await exportOf(`/api/reports/profit/export?${RANGE}`);
    await exportOf(`/api/reports/sales/export?${RANGE}`);
    const logs = await exportLogs();
    expect(logs).toHaveLength(2);
    for (const log of logs) {
      const text = JSON.stringify(log.details);
      expect(text).not.toMatch(/2300|6400|profit"?:\s*"?\d|total|cost|margin/i);
    }
  });

  it('un 403 (encargado) o un 400 (filtro inválido) no dejan fila', async () => {
    const denied = await exportOf(`/api/reports/profit/export?${RANGE}`, w.manager);
    expect(denied.status).toBe(403);
    const bad = await exportOf('/api/reports/sales/export?from=2026-11-03&to=2026-11-02');
    expect(bad.status).toBe(400);
    expect(await exportLogs()).toHaveLength(0);
  });

  it('si falla escribir la auditoría, el archivo se entrega igual y se loguea el error', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'error' }, {
      write: (chunk: string) => void lines.push(chunk),
    } as never);
    const client = clientFor(buildTestApp('local', { prisma, logger }), 'local');
    const spy = vi.spyOn(prisma.auditLog, 'create').mockRejectedValueOnce(new Error('boom'));
    try {
      const res = await getExport(client, `/api/reports/sales/export?${RANGE}`, w.owner);
      expect(res.status).toBe(200);
      expect(res.buffer.subarray(0, 2).toString('latin1')).toBe('PK');
    } finally {
      spy.mockRestore();
    }
    expect(lines.join('')).toContain('No se pudo auditar REPORT_EXPORT');
    expect(await exportLogs()).toHaveLength(0);
  });
});
