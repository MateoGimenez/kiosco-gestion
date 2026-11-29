// Ejemplos numéricos de docs/api/precios.md sección 10 (paso de redondeo $ 10, IVA de venta 21 %).
import { describe, expect, it } from 'vitest';
import {
  calculateBulkPriceItem,
  isBelowCost,
  type BulkPriceItemChanged,
  type BulkPriceItemInput,
} from './calculate';

const base = { vatRatePercent: '21', priceRoundingStep: '10' } as const;

function run(over: Partial<BulkPriceItemInput> & Pick<BulkPriceItemInput, 'target'>) {
  return calculateBulkPriceItem({
    percent: '10',
    netCostPrice: '1000',
    costPrice: '1210',
    salePrice: '1820',
    effectiveMarginPercent: '50',
    ...base,
    ...over,
  });
}
function changed(over: Partial<BulkPriceItemInput> & Pick<BulkPriceItemInput, 'target'>) {
  const r = run(over);
  if (r.skipReason !== null) throw new Error(`Se salteó: ${r.skipReason}`);
  return r as BulkPriceItemChanged;
}
const text = (r: BulkPriceItemChanged) => ({
  net: r.after.netCostPrice.toFixed(2),
  cost: r.after.costPrice.toFixed(2),
  price: r.after.salePrice.toFixed(2),
});

describe('calculateBulkPriceItem: 10 % sobre costo (ejemplo 1)', () => {
  it('A: margen de subcategoría 50 % → sugerido 2.000, el precio sube', () => {
    const r = changed({ target: 'COST' });
    expect(text(r)).toEqual({ net: '1100.00', cost: '1331.00', price: '2000.00' });
    expect(r.suggestedPrice!.toFixed(2)).toBe('2000.00');
    expect(r.keepsPrice).toBe(false);
    expect(r.realMarginPercentAfter!.toFixed(2)).toBe('50.26');
    expect(r.isBelowCost).toBe(false);
  });

  it('B: margen propio 30 % → 870 y margen real 30,58 → 30,73', () => {
    const r = changed({
      target: 'COST',
      netCostPrice: '500',
      costPrice: '605',
      salePrice: '790',
      effectiveMarginPercent: '30',
    });
    expect(text(r)).toEqual({ net: '550.00', cost: '665.50', price: '870.00' });
    expect(r.realMarginPercentBefore!.toFixed(2)).toBe('30.58');
    expect(r.realMarginPercentAfter!.toFixed(2)).toBe('30.73');
    expect(r.salePriceChangePercent!.toFixed(2)).toBe('10.13');
  });

  it('C: margen de categoría 40 % → 1.870 (1.863,40 sube al paso)', () => {
    const r = changed({ target: 'COST', salePrice: '1700', effectiveMarginPercent: '40' });
    expect(text(r)).toEqual({ net: '1100.00', cost: '1331.00', price: '1870.00' });
    expect(r.realMarginPercentAfter!.toFixed(2)).toBe('40.50');
  });

  it('D (H-72 a): precio a mano 2.500 más alto que el sugerido 1.870 → el precio queda, el costo sube', () => {
    const r = changed({ target: 'COST', salePrice: '2500', effectiveMarginPercent: '40' });
    expect(text(r)).toEqual({ net: '1100.00', cost: '1331.00', price: '2500.00' });
    expect(r.suggestedPrice!.toFixed(2)).toBe('1870.00');
    expect(r.keepsPrice).toBe(true);
    expect(r.salePriceChangePercent!.toFixed(2)).toBe('0.00');
    expect(r.realMarginPercentAfter!.toFixed(2)).toBe('87.83');
  });

  it('variante de D: precio igual al sugerido (1.870) → queda y keepsPrice es false', () => {
    const r = changed({ target: 'COST', salePrice: '1870', effectiveMarginPercent: '40' });
    expect(r.after.salePrice.toFixed(2)).toBe('1870.00');
    expect(r.keepsPrice).toBe(false);
  });

  it('variante de D: precio 1.800 (menor) → sube a 1.870 y keepsPrice es false', () => {
    const r = changed({ target: 'COST', salePrice: '1800', effectiveMarginPercent: '40' });
    expect(r.after.salePrice.toFixed(2)).toBe('1870.00');
    expect(r.keepsPrice).toBe(false);
  });

  it('E: costo neto 0 → NO_COST', () => {
    expect(run({ target: 'COST', netCostPrice: '0', costPrice: '0', salePrice: '300' })).toEqual({
      skipReason: 'NO_COST',
    });
  });

  it('un precio que queda por keepsPrice también se controla contra el costo nuevo', () => {
    // Margen 0 %, IVA de venta 10,5 % (la compra fue con 21 %): sugerido 1.220; el precio a mano
    // 1.300 queda, pero está por debajo del costo final nuevo (1.331).
    const r = changed({
      target: 'COST',
      salePrice: '1300',
      effectiveMarginPercent: '0',
      vatRatePercent: '10.5',
    });
    expect(r.keepsPrice).toBe(true);
    expect(r.isBelowCost).toBe(true);
  });
});

describe('calculateBulkPriceItem: 10 % sobre precio (ejemplo 2)', () => {
  const price = (salePrice: string, over: Partial<BulkPriceItemInput> = {}) =>
    changed({ target: 'SALE_PRICE', salePrice, ...over });

  it('redondea hacia arriba al paso y un múltiplo exacto queda', () => {
    expect(price('1820').after.salePrice.toFixed(2)).toBe('2010.00'); // 2.002
    expect(price('790').after.salePrice.toFixed(2)).toBe('870.00'); // 869
    expect(price('1700').after.salePrice.toFixed(2)).toBe('1870.00'); // 1.870 exacto
    expect(price('2500').after.salePrice.toFixed(2)).toBe('2750.00');
  });

  it('no toca los costos ni sugiere nada, y keepsPrice es siempre false', () => {
    const r = price('1820');
    expect(r.after.netCostPrice.toFixed(2)).toBe('1000.00');
    expect(r.after.costPrice.toFixed(2)).toBe('1210.00');
    expect(r.suggestedPrice).toBeNull();
    expect(r.keepsPrice).toBe(false);
  });

  it('E: con costo 0 entra y no se controla la pérdida', () => {
    const r = price('300', { netCostPrice: '0', costPrice: '0' });
    expect(r.after.salePrice.toFixed(2)).toBe('330.00');
    expect(r.isBelowCost).toBe(false);
    expect(r.realMarginPercentAfter).toBeNull();
  });

  it('G: a pérdida (1.000 → 1.100 con costo final 1.210, margen real −9,09 %)', () => {
    const r = price('1000');
    expect(r.after.salePrice.toFixed(2)).toBe('1100.00');
    expect(r.isBelowCost).toBe(true);
    expect(r.realMarginPercentAfter!.toFixed(2)).toBe('-9.09');
  });

  it('percent 100 duplica (G pasa a 2.000)', () => {
    expect(price('1000', { percent: '100' }).after.salePrice.toFixed(2)).toBe('2000.00');
  });

  it('precio 0 → ZERO_PRICE; con paso 0 y un valor mínimo sin cambio → NO_CHANGE', () => {
    expect(run({ target: 'SALE_PRICE', salePrice: '0' })).toEqual({ skipReason: 'ZERO_PRICE' });
    expect(
      run({ target: 'SALE_PRICE', salePrice: '0.01', percent: '1', priceRoundingStep: '0' }),
    ).toEqual({ skipReason: 'NO_CHANGE' });
  });

  it('paso 0: solo redondeo técnico a centavos, sin redondeo comercial', () => {
    const r = price('1820', { priceRoundingStep: '0', percent: '1.5' });
    expect(r.after.salePrice.toFixed(2)).toBe('1847.30');
  });
});

describe('calculateBulkPriceItem: ejemplo 3 (8 % sobre costo)', () => {
  it('Coca-Cola: neto 900, final 1.089, sugerido 1.640 y precio 1.640', () => {
    const r = changed({
      target: 'COST',
      percent: '8',
      netCostPrice: '833.33',
      costPrice: '1008.33',
      salePrice: '1520',
    });
    expect(text(r)).toEqual({ net: '900.00', cost: '1089.00', price: '1640.00' });
    expect(r.suggestedPrice!.toFixed(2)).toBe('1640.00');
  });
});

describe('isBelowCost', () => {
  it('precio menor que el costo final → pérdida', () => {
    expect(isBelowCost('1000', '1000', '1210', '21')).toBe(true);
  });
  it('precio igual al costo final: margen real 0, no es pérdida', () => {
    expect(isBelowCost('1210', '1000', '1210', '21')).toBe(false);
  });
  it('costo neto 0: nunca', () => {
    expect(isBelowCost('1', '0', '0', '21')).toBe(false);
  });
  it('margen real negativo con precio sobre el costo final (IVA de venta mayor)', () => {
    // Costo final 1.000 (factura C, sin IVA), venta con 21 %: 1.000 / 1,21 = 826 < neto 1.000.
    expect(isBelowCost('1000', '1000', '1000', '21')).toBe(true);
  });
  it('precio mayor y margen positivo → no es pérdida', () => {
    expect(isBelowCost('1700', '1000', '1210', '21')).toBe(false);
  });
});
