// Etapa 7: cuentas, rango, textos de Excel y esquemas de los reportes (docs/api/reportes.md, sección 14).
import { describe, expect, it } from 'vitest';
import { formatDateOnly, formatDateTime, toBuenosAiresWallClock } from '../common/datetime';
import {
  CashDifferencesExportQuerySchema,
  CashDifferencesQuerySchema,
  IdleProductsQuerySchema,
  MAX_REPORT_RANGE_DAYS,
  MiscSalesExportQuerySchema,
  ProfitReportQuerySchema,
  REPORT_EXPORT_MAX_ROWS,
  RestockExportQuerySchema,
  SalesReportQuerySchema,
  StockValuationExportQuerySchema,
  StockValuationQuerySchema,
  SupplierDebtQuerySchema,
  TopProductsExportQuerySchema,
  TopProductsQuerySchema,
  lineProfit,
  markupPercent,
  reportFileName,
  reportRangeDays,
  sanitizeSpreadsheetText,
  stockValue,
} from '../index';

describe('reportRangeDays y MAX_REPORT_RANGE_DAYS (H-81 a)', () => {
  it('cuenta los dos extremos', () => {
    expect(reportRangeDays('2026-11-02', '2026-11-03')).toBe(2);
    expect(reportRangeDays('2026-11-02', '2026-11-02')).toBe(1);
    expect(reportRangeDays('2026-01-01', '2027-01-01')).toBe(366);
  });
  it('el tope es 366 días y 20.000 filas', () => {
    expect(MAX_REPORT_RANGE_DAYS).toBe(366);
    expect(REPORT_EXPORT_MAX_ROWS).toBe(20000);
  });
});

describe('rango en las queries de los reportes por período', () => {
  const ok = { from: '2026-11-02', to: '2026-11-03' };
  it('acepta un rango válido', () => {
    expect(SalesReportQuerySchema.safeParse(ok).success).toBe(true);
  });
  it('from posterior a to: error en `to`', () => {
    const r = SalesReportQuerySchema.safeParse({ from: '2026-11-03', to: '2026-11-02' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['to']);
  });
  it('366 días entra y 367 no (error en `to`)', () => {
    expect(SalesReportQuerySchema.safeParse({ from: '2026-01-01', to: '2027-01-01' }).success).toBe(
      true,
    );
    const r = SalesReportQuerySchema.safeParse({ from: '2026-01-01', to: '2027-01-02' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['to']);
    expect(r.error?.issues[0]?.message).toContain('366');
  });
  it('fecha inexistente o faltante: error', () => {
    expect(SalesReportQuerySchema.safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(
      false,
    );
    expect(SalesReportQuerySchema.safeParse({ to: '2026-03-01' }).success).toBe(false);
    expect(SalesReportQuerySchema.safeParse({ from: '2026-03-01' }).success).toBe(false);
  });
  it('el mismo control está en las 6 queries por período', () => {
    const long = { from: '2026-01-01', to: '2027-01-02' };
    for (const schema of [
      SalesReportQuerySchema,
      TopProductsQuerySchema,
      IdleProductsQuerySchema,
      ProfitReportQuerySchema,
      CashDifferencesQuerySchema,
      MiscSalesExportQuerySchema,
    ]) {
      expect(schema.safeParse(long).success).toBe(false);
    }
  });
  it('estrictas: un parámetro desconocido es error', () => {
    expect(SalesReportQuerySchema.safeParse({ ...ok, foo: '1' }).success).toBe(false);
  });
});

describe('esquemas de query', () => {
  const ok = { from: '2026-11-02', to: '2026-11-03' };
  it('sortBy: por defecto amount; fuera de la lista, error (H-79 c)', () => {
    expect(TopProductsQuerySchema.parse(ok).sortBy).toBe('amount');
    expect(TopProductsQuerySchema.parse({ ...ok, sortBy: 'quantity' }).sortBy).toBe('quantity');
    expect(TopProductsQuerySchema.safeParse({ ...ok, sortBy: 'name' }).success).toBe(false);
  });
  it('la exportación no acepta page ni pageSize', () => {
    expect(TopProductsExportQuerySchema.safeParse({ ...ok, page: '1' }).success).toBe(false);
    expect(TopProductsExportQuerySchema.safeParse({ ...ok, pageSize: '10' }).success).toBe(false);
    expect(TopProductsExportQuerySchema.parse(ok).sortBy).toBe('amount');
    expect(CashDifferencesExportQuerySchema.safeParse({ ...ok, page: '2' }).success).toBe(false);
    expect(StockValuationExportQuerySchema.safeParse({ page: '2' }).success).toBe(false);
    expect(RestockExportQuerySchema.safeParse({ pageSize: '10' }).success).toBe(false);
    expect(RestockExportQuerySchema.safeParse({ supplierId: '3' }).success).toBe(true);
  });
  it('stock valorizado: no hay fecha (asOf es parámetro desconocido)', () => {
    expect(StockValuationQuerySchema.safeParse({ asOf: '2026-11-01' }).success).toBe(false);
    expect(RestockExportQuerySchema.safeParse({ asOf: '2026-11-01' }).success).toBe(false);
  });
  it('deuda con proveedores: asOf opcional con formato válido', () => {
    expect(SupplierDebtQuerySchema.safeParse({}).success).toBe(true);
    expect(SupplierDebtQuerySchema.safeParse({ asOf: '2026-11-02' }).success).toBe(true);
    expect(SupplierDebtQuerySchema.safeParse({ asOf: '02/11/2026' }).success).toBe(false);
    expect(SupplierDebtQuerySchema.parse({ includeZero: 'true' }).includeZero).toBe(true);
    expect(SupplierDebtQuerySchema.parse({}).includeZero).toBe(false);
  });
  it('ganancia: groupBy day por defecto', () => {
    expect(ProfitReportQuerySchema.parse(ok).groupBy).toBe('day');
    expect(ProfitReportQuerySchema.safeParse({ ...ok, groupBy: 'year' }).success).toBe(false);
  });
});

describe('lineProfit (9.2)', () => {
  it('las líneas del ejemplo', () => {
    expect(lineProfit('1000.00', '1', '700.00').toFixed(2)).toBe('300.00');
    expect(lineProfit('2000.00', '1', '1500.00').toFixed(2)).toBe('500.00');
    expect(lineProfit('3000.00', '0.500', '4000.00').toFixed(2)).toBe('1000.00');
    expect(lineProfit('1800.00', '1', '1500.00').toFixed(2)).toBe('300.00');
    expect(lineProfit('900.00', '1', '700.00').toFixed(2)).toBe('200.00');
    // La venta anulada (V4): 2 alfajores, neto 2.000, costo congelado 1.400 -> 600 (no cuenta).
    expect(lineProfit('2000.00', '2', '700.00').toFixed(2)).toBe('600.00');
  });
  it('puede dar negativo y redondea a centavos', () => {
    expect(lineProfit('100.00', '1', '150.00').toFixed(2)).toBe('-50.00');
    expect(lineProfit('10.00', '0.333', '10.01').toFixed(2)).toBe('6.67');
  });
});

describe('markupPercent', () => {
  it('los ejemplos del contrato', () => {
    expect(markupPercent('2300.00', '6400.00')).toBe('35.94');
    expect(markupPercent('500.00', '1400.00')).toBe('35.71');
    expect(markupPercent('800.00', '3000.00')).toBe('26.67');
  });
  it('costo 0 -> null; pérdida -> con signo', () => {
    expect(markupPercent('100.00', '0.00')).toBeNull();
    expect(markupPercent('-50.00', '288.00')).toBe('-17.36');
  });
});

describe('stockValue', () => {
  it('stock × costo neto, a centavos', () => {
    expect(stockValue('2.350', '4000.00').toFixed(2)).toBe('9400.00');
    expect(stockValue('0.333', '4999.99').toFixed(2)).toBe('1665.00');
    expect(stockValue('6', '0.00').toFixed(2)).toBe('0.00');
  });
});

describe('sanitizeSpreadsheetText (inyección de fórmulas)', () => {
  it('antepone apóstrofo a los textos peligrosos', () => {
    expect(sanitizeSpreadsheetText('=HYPERLINK("http://x","clic")')).toBe(
      `'=HYPERLINK("http://x","clic")`,
    );
    expect(sanitizeSpreadsheetText('+5491123456789')).toBe("'+5491123456789");
    expect(sanitizeSpreadsheetText('-50 % promo')).toBe("'-50 % promo");
    expect(sanitizeSpreadsheetText('@SUMA(A1)')).toBe("'@SUMA(A1)");
    expect(sanitizeSpreadsheetText('＝1+1')).toBe("'＝1+1");
    expect(sanitizeSpreadsheetText('＋1')).toBe("'＋1");
    expect(sanitizeSpreadsheetText('－1')).toBe("'－1");
    expect(sanitizeSpreadsheetText('＠x')).toBe("'＠x");
    expect(sanitizeSpreadsheetText('\t=1')).toBe("'\t=1");
    expect(sanitizeSpreadsheetText('\r=1')).toBe("'\r=1");
  });
  it('deja igual los textos normales y el vacío', () => {
    expect(sanitizeSpreadsheetText('Pila AA')).toBe('Pila AA');
    expect(sanitizeSpreadsheetText('')).toBe('');
    expect(sanitizeSpreadsheetText('a=b')).toBe('a=b');
  });
  it('saca los caracteres de control (menos tab, salto de línea y retorno)', () => {
    expect(sanitizeSpreadsheetText('Pi\u0000la\u0007 A\u001FA')).toBe('Pila AA');
    expect(sanitizeSpreadsheetText('a\nb\tc')).toBe('a\nb\tc');
    expect(sanitizeSpreadsheetText('a￾b￿')).toBe('ab');
    // Se saca primero el control y después se mira el primer carácter.
    expect(sanitizeSpreadsheetText('\u0000=1')).toBe("'=1");
  });
});

describe('reportFileName (6.6)', () => {
  const range = { from: '2026-11-02', to: '2026-11-03' };
  it('los ejemplos del contrato', () => {
    expect(reportFileName('sales', range)).toBe('ventas-2026-11-02-al-2026-11-03.xlsx');
    expect(reportFileName('top-products', range)).toBe(
      'mas-vendidos-2026-11-02-al-2026-11-03.xlsx',
    );
    expect(reportFileName('idle-products', range)).toBe(
      'sin-movimiento-2026-11-02-al-2026-11-03.xlsx',
    );
    expect(reportFileName('profit', range)).toBe('ganancia-2026-11-02-al-2026-11-03.xlsx');
    expect(reportFileName('cash-differences', range)).toBe(
      'diferencias-de-caja-2026-11-02-al-2026-11-03.xlsx',
    );
    expect(reportFileName('miscellaneous-sales', range)).toBe(
      'ventas-varios-2026-11-02-al-2026-11-03.xlsx',
    );
    expect(reportFileName('stock-valuation', { asOf: '2026-11-30' })).toBe(
      'stock-valorizado-2026-11-30.xlsx',
    );
    expect(reportFileName('supplier-debt', { asOf: '2026-11-02' })).toBe(
      'deuda-proveedores-2026-11-02.xlsx',
    );
    expect(reportFileName('restock', { asOf: '2026-11-30' })).toBe('para-reponer-2026-11-30.xlsx');
  });
  it('con from = to, una sola fecha', () => {
    expect(reportFileName('sales', { from: '2026-11-02', to: '2026-11-02' })).toBe(
      'ventas-2026-11-02.xlsx',
    );
  });
});

describe('hora de Buenos Aires', () => {
  it('toBuenosAiresWallClock', () => {
    expect(toBuenosAiresWallClock(new Date('2026-11-03T05:30:00.000Z'))).toEqual({
      year: 2026,
      month: 11,
      day: 3,
      hour: 2,
      minute: 30,
    });
    // Medianoche UTC es las 21:00 del día anterior.
    expect(toBuenosAiresWallClock(new Date('2026-01-01T00:00:00.000Z'))).toMatchObject({
      year: 2025,
      month: 12,
      day: 31,
      hour: 21,
    });
  });
  it('formatDateTime y formatDateOnly', () => {
    expect(formatDateTime('2026-11-03T05:30:00.000Z')).toBe('03/11/2026, 02:30');
    expect(formatDateOnly('2026-11-02')).toBe('02/11/2026');
  });
});
