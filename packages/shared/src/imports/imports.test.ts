import { describe, expect, it } from 'vitest';
import {
  ConfirmProductImportPayloadSchema,
  IMPORT_COLUMNS,
  IMPORT_ISSUE_MESSAGES,
  IMPORT_ROW_ERROR_CODES,
  IMPORT_ROW_WARNING_CODES,
  IMPORT_TEMPLATE_COLUMNS,
  SpreadsheetNumberError,
  importIssueMessage,
  normalizeImportProductName,
  parseSpreadsheetNumberText,
  spreadsheetNumberToDecimalString,
} from '..';

describe('normalizeImportProductName (4.1 punto 3, caso 28)', () => {
  it('saca espacios de más, mayúsculas y tildes', () => {
    expect(normalizeImportProductName('  PAN DE  Cámpo ')).toBe('pan de campo');
    expect(normalizeImportProductName('Turrón')).toBe('turron');
    expect(normalizeImportProductName('Ñandú')).toBe('nandu');
    expect(normalizeImportProductName('Turrón Misky')).toBe('turron misky');
  });
  it('"Pan de campo" y " pan de cámpo " son el mismo nombre', () => {
    expect(normalizeImportProductName('Pan de campo')).toBe(
      normalizeImportProductName(' pan de cámpo '),
    );
  });
});

describe('spreadsheetNumberToDecimalString (caso 22)', () => {
  it('usa la representación más corta', () => {
    expect(spreadsheetNumberToDecimalString(1234.56)).toBe('1234.56');
    expect(spreadsheetNumberToDecimalString(0.1)).toBe('0.1');
    expect(spreadsheetNumberToDecimalString(7790895000997)).toBe('7790895000997');
    expect(spreadsheetNumberToDecimalString(-0)).toBe('0');
  });
  it('rechaza notación científica y valores no finitos', () => {
    expect(() => spreadsheetNumberToDecimalString(1e21)).toThrow(SpreadsheetNumberError);
    expect(() => spreadsheetNumberToDecimalString(Number.NaN)).toThrow(SpreadsheetNumberError);
    expect(() => spreadsheetNumberToDecimalString(Infinity)).toThrow(SpreadsheetNumberError);
  });
  it('una fórmula tipo =1000/3 deja más decimales de los permitidos (lo corta el esquema de dinero)', () => {
    expect(spreadsheetNumberToDecimalString(1000 / 3)).toBe('333.3333333333333');
  });
});

describe('parseSpreadsheetNumberText (3.3)', () => {
  it('acepta coma decimal sin miles', () => {
    expect(parseSpreadsheetNumberText('1440', 'money')).toBe('1440');
    expect(parseSpreadsheetNumberText('1440,50', 'money')).toBe('1440.50');
    expect(parseSpreadsheetNumberText('0,350', 'quantity')).toBe('0.350');
    expect(parseSpreadsheetNumberText('3,250', 'quantity')).toBe('3.250');
  });
  it('punto decimal solo en dinero y con hasta 2 decimales', () => {
    expect(parseSpreadsheetNumberText('1440.50', 'money')).toBe('1440.50');
    expect(parseSpreadsheetNumberText('1.440', 'money')).toBeNull();
    expect(parseSpreadsheetNumberText('1.440', 'quantity')).toBeNull();
    expect(parseSpreadsheetNumberText('1.5', 'quantity')).toBeNull();
  });
  it('rechaza miles con punto y coma, signos y texto', () => {
    expect(parseSpreadsheetNumberText('1.440,50', 'money')).toBeNull();
    expect(parseSpreadsheetNumberText('-5', 'money')).toBeNull();
    expect(parseSpreadsheetNumberText('abc', 'money')).toBeNull();
    expect(parseSpreadsheetNumberText('', 'money')).toBeNull();
  });
});

describe('constantes y mensajes', () => {
  it('hay 12 columnas y cada una tiene su campo', () => {
    expect(IMPORT_TEMPLATE_COLUMNS).toHaveLength(12);
    expect(IMPORT_COLUMNS).toHaveLength(12);
  });
  it('todo código de fila tiene mensaje', () => {
    for (const c of [...IMPORT_ROW_ERROR_CODES, ...IMPORT_ROW_WARNING_CODES]) {
      expect(IMPORT_ISSUE_MESSAGES[c].length).toBeGreaterThan(5);
    }
  });
  it('completa los datos del mensaje', () => {
    expect(importIssueMessage('WARN_PRICE_DOWN', { before: '1450,00', after: '1400,00' })).toBe(
      'El precio baja: de $ 1450,00 a $ 1400,00.',
    );
  });
});

describe('ConfirmProductImportPayloadSchema', () => {
  const base = {
    previewHash: 'a'.repeat(64),
    clientRequestId: '4f1f2e0a-6d0f-4f6e-9a7b-1b2c3d4e5f60',
  };
  it('completa los valores por defecto', () => {
    const p = ConfirmProductImportPayloadSchema.parse(base);
    expect(p.newCategoryMargins).toEqual([]);
    expect(p.confirmBelowCost).toBe(false);
  });
  it('rechaza márgenes inválidos, nombres repetidos y campos desconocidos (caso 33)', () => {
    const bad = (extra: object) =>
      ConfirmProductImportPayloadSchema.safeParse({ ...base, ...extra });
    expect(bad({ newCategoryMargins: [{ name: 'Quesos', marginPercent: '-5' }] }).success).toBe(
      false,
    );
    expect(bad({ newCategoryMargins: [{ name: 'Quesos', marginPercent: '10.555' }] }).success).toBe(
      false,
    );
    expect(
      bad({
        newCategoryMargins: [
          { name: 'Quesos', marginPercent: '35' },
          { name: 'quesos', marginPercent: '40' },
        ],
      }).success,
    ).toBe(false);
    expect(bad({ extra: 1 }).success).toBe(false);
    expect(bad({ previewHash: 'xyz' }).success).toBe(false);
    expect(bad({ newCategoryMargins: [{ name: 'Quesos', marginPercent: '35' }] }).success).toBe(
      true,
    );
  });
});
