// Etapa 7: la única conversión de Decimal a número (ADR 008, punto 3) y las celdas del Excel.
import { EventEmitter } from 'node:events';
import type { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import {
  buildInWorker,
  dateOnlyCell,
  dateTimeCell,
  moneyCents,
  moneyWhole,
  percentCell,
  quantityCell,
  toSpreadsheetNumber,
  writeWorkbook,
} from '../src/modules/reports/reports.xlsx';
import { readWorkbook, unzipXlsx } from './reports-helpers';

describe('toSpreadsheetNumber (excepción acotada a la regla del dinero)', () => {
  it('convierte importes con hasta 2 decimales y 12 dígitos enteros', () => {
    expect(toSpreadsheetNumber('7645.000')).toBe(7645); // ceros de más no cuentan
    expect(toSpreadsheetNumber('-0.00')).toBe(0);
    expect(Object.is(toSpreadsheetNumber('-0.00'), 0)).toBe(true);
    expect(toSpreadsheetNumber('1e3')).toBeNull();
    expect(toSpreadsheetNumber('7645.00')).toBe(7645);
    expect(toSpreadsheetNumber('2300.50')).toBe(2300.5);
    expect(toSpreadsheetNumber('-100.00')).toBe(-100);
    expect(toSpreadsheetNumber('0.00')).toBe(0);
    expect(toSpreadsheetNumber('999999999999.99')).toBe(999999999999.99);
    // Vuelve idéntico con 2 decimales (el double guarda 15 dígitos exactos).
    expect((999999999999.99).toFixed(2)).toBe('999999999999.99');
  });

  it('el valor límite: 13 dígitos enteros no entra (null)', () => {
    expect(toSpreadsheetNumber('1000000000000.00')).toBeNull();
    expect(toSpreadsheetNumber('-1000000000000.00')).toBeNull();
  });

  it('más decimales de los permitidos: null (no se redondea en silencio)', () => {
    expect(toSpreadsheetNumber('1.005')).toBeNull();
    expect(toSpreadsheetNumber('2.350', 3)).toBe(2.35);
    expect(toSpreadsheetNumber('2.3501', 3)).toBeNull();
  });
});

describe('celdas', () => {
  it('lo que no entra exacto se escribe como TEXTO con el formato es-AR', () => {
    expect(moneyCents('1234567890123.45')).toMatchObject({
      k: 's',
      v: '$ 1.234.567.890.123,45',
      a: 'right',
    });
    // Un negativo en texto sale tal cual, sin apóstrofo (lo arma el sistema) y sigue siendo celda de texto.
    const negative = moneyCents('-1234567890123.00');
    expect(negative).toMatchObject({ k: 's', v: '-$ 1.234.567.890.123,00', a: 'right' });
    expect(negative.k).not.toBe('f');
    expect(moneyCents('2300.00')).toMatchObject({
      k: 'n',
      v: 2300,
      f: '"$ "#,##0.00;"-$ "#,##0.00',
    });
    expect(moneyWhole('11154.00')).toMatchObject({ v: 11154, f: '"$ "#,##0;"-$ "#,##0' });
  });

  it('cantidades por unidad / por kg y porcentaje (35.94, no 0.3594)', () => {
    expect(quantityCell('2.000', 'UNIT')).toMatchObject({ v: 2, f: '#,##0' });
    expect(quantityCell('0.500', 'KG')).toMatchObject({ v: 0.5, f: '#,##0.000' });
    expect(percentCell('35.94')).toMatchObject({ v: 35.94, f: '0.00" %"' });
    expect(percentCell(null)).toBeNull();
  });

  it('fechas: día de trabajo a medianoche UTC; instante en hora de Buenos Aires como reloj de pared', () => {
    expect(new Date(dateOnlyCell('2026-11-02')!.v as number).toISOString()).toBe(
      '2026-11-02T00:00:00.000Z',
    );
    expect(dateOnlyCell(null)).toBeNull();
    expect(new Date(dateTimeCell('2026-11-03T05:30:00.000Z').v as number).toISOString()).toBe(
      '2026-11-03T02:30:00.000Z',
    );
  });
});

describe('writeWorkbook', () => {
  it('sanea TODOS los textos (también el nombre del negocio y el usuario) y no escribe fórmulas', async () => {
    const buffer = await writeWorkbook({
      storeName: '=Kiosco',
      generatedBy: '@Lucía',
      generatedAt: new Date('2026-11-30T18:42:00.000Z'),
      sheets: [
        {
          name: 'Prueba',
          title: '-Título',
          subtitle: '+Sub',
          columns: [{ header: '=Col', width: 10 }],
          rows: [[{ k: 's', v: 'dato' }]],
        },
      ],
    });
    const sheet = (await readWorkbook(buffer))['Prueba']!;
    expect(sheet[0]![0]).toBe("'=Kiosco");
    expect(sheet[1]![0]).toBe("'-Título");
    expect(sheet[2]![0]).toBe("'+Sub");
    expect(sheet[3]![0]).toBe('Generado por @Lucía el 30/11/2026 15:42');
    expect(sheet[5]![0]).toBe("'=Col");
    expect(unzipXlsx(buffer)['xl/worksheets/sheet1.xml']).not.toMatch(/<f[ >/]/);
  });
});

describe('buildInWorker: el worker que se comporta mal', () => {
  /** Worker falso: solo los métodos que usa buildInWorker. */
  function fakeWorker() {
    const w = new EventEmitter() as EventEmitter & {
      terminate: () => Promise<number>;
      postMessage: () => void;
    };
    w.terminate = () => Promise.resolve(0);
    w.postMessage = () => undefined;
    return w;
  }

  it('sale con código 0 sin mandar el archivo: la promesa se rechaza (no queda colgada)', async () => {
    const w = fakeWorker();
    const p = buildInWorker([], () => w as unknown as Worker);
    w.emit('exit', 0);
    await expect(p).rejects.toThrow(/sin armar el archivo/);
  });

  it('sale con código distinto de 0: también se rechaza', async () => {
    const w = fakeWorker();
    const p = buildInWorker([], () => w as unknown as Worker);
    w.emit('exit', 1);
    await expect(p).rejects.toThrow(/código 1/);
  });

  it('si ya hubo mensaje, el exit posterior no cambia el resultado', async () => {
    const w = fakeWorker();
    const p = buildInWorker([], () => w as unknown as Worker);
    w.emit('message', { id: 1, ok: true, file: new Uint8Array([1, 2, 3]) });
    w.emit('exit', 0);
    await expect(p).resolves.toEqual(Buffer.from([1, 2, 3]));
  });
});
