// Datos simulados de los reportes de la etapa 7: los ejemplos de docs/api/reportes.md, sección 9.

export const META = {
  generatedAt: '2026-11-30T18:42:00.000Z',
  currentBusinessDate: '2026-11-03',
  businessDayCutoff: '06:00',
  asOf: null,
};
const meta = (report: string, extra: Record<string, unknown> = {}) => ({
  ...META,
  report,
  from: '2026-11-02',
  to: '2026-11-03',
  ...extra,
});

const ANA = { id: 5, fullName: 'Ana Pérez' };
const BETO = { id: 6, fullName: 'Beto Ruiz' };
const LUCIA = { id: 7, fullName: 'Lucía Pérez' };

export const CURRENT_CASH = {
  body: {
    cashSession: null,
    currentBusinessDate: '2026-11-03',
    isFromPreviousBusinessDay: false,
    canClose: false,
  },
};

const zero = {
  salesCount: 0,
  subtotal: '0.00',
  discountAmount: '0.00',
  amountDue: '0.00',
  surchargeAmount: '0.00',
  total: '0.00',
};

/** 9.3 A */
export const SALES = {
  meta: meta('sales'),
  totals: {
    salesCount: 4,
    subtotal: '11275.00',
    discountAmount: '363.00',
    amountDue: '10912.00',
    surchargeAmount: '242.00',
    total: '11154.00',
  },
  voided: { salesCount: 1, total: '2420.00' },
  byDay: [
    {
      businessDate: '2026-11-02',
      salesCount: 3,
      subtotal: '7645.00',
      discountAmount: '0.00',
      amountDue: '7645.00',
      surchargeAmount: '242.00',
      total: '7887.00',
    },
    {
      businessDate: '2026-11-03',
      salesCount: 1,
      subtotal: '3630.00',
      discountAmount: '363.00',
      amountDue: '3267.00',
      surchargeAmount: '0.00',
      total: '3267.00',
    },
  ],
  byShift: [
    {
      shift: 'MORNING',
      salesCount: 3,
      subtotal: '7260.00',
      discountAmount: '363.00',
      amountDue: '6897.00',
      surchargeAmount: '242.00',
      total: '7139.00',
    },
    { shift: 'AFTERNOON', ...zero },
    {
      shift: 'NIGHT',
      salesCount: 1,
      subtotal: '4015.00',
      discountAmount: '0.00',
      amountDue: '4015.00',
      surchargeAmount: '0.00',
      total: '4015.00',
    },
  ],
  byCashSession: [
    {
      cashSession: {
        id: 1,
        shift: 'MORNING',
        businessDate: '2026-11-02',
        status: 'CLOSED',
        openedAt: '2026-11-02T12:00:00.000Z',
        openedBy: ANA,
        closedAt: '2026-11-02T20:00:00.000Z',
        closedBy: ANA,
      },
      salesCount: 2,
      subtotal: '3630.00',
      discountAmount: '0.00',
      amountDue: '3630.00',
      surchargeAmount: '242.00',
      total: '3872.00',
    },
    {
      cashSession: {
        id: 2,
        shift: 'NIGHT',
        businessDate: '2026-11-02',
        status: 'CLOSED',
        openedAt: '2026-11-03T01:00:00.000Z',
        openedBy: BETO,
        closedAt: '2026-11-03T09:00:00.000Z',
        closedBy: LUCIA,
      },
      salesCount: 1,
      subtotal: '4015.00',
      discountAmount: '0.00',
      amountDue: '4015.00',
      surchargeAmount: '0.00',
      total: '4015.00',
    },
  ],
  byPaymentMethod: [
    {
      paymentMethod: { id: 1, kind: 'CASH', name: 'Efectivo' },
      paymentCount: 2,
      amount: '4477.00',
      surchargeAmount: '0.00',
      chargedAmount: '4477.00',
    },
    {
      paymentMethod: { id: 2, kind: 'DEBIT_CARD', name: 'Débito' },
      paymentCount: 1,
      amount: '4015.00',
      surchargeAmount: '0.00',
      chargedAmount: '4015.00',
    },
    {
      paymentMethod: { id: 3, kind: 'CREDIT_CARD', name: 'Crédito' },
      paymentCount: 1,
      amount: '2420.00',
      surchargeAmount: '242.00',
      chargedAmount: '2662.00',
    },
  ],
};

const product = (id: number, name: string, saleUnit = 'UNIT', isActive = true) => ({
  id,
  name,
  barcode: null,
  saleUnit,
  isActive,
});

/** 9.3 B (orden por importe) */
export const TOP_BY_AMOUNT = {
  meta: meta('top-products'),
  items: [
    {
      rank: 1,
      product: product(2, 'Gaseosa 500 ml'),
      categoryName: 'Bebidas',
      subcategoryName: 'Gaseosas',
      quantity: '2.000',
      amount: '4598.00',
      salesCount: 2,
    },
    {
      rank: 2,
      product: product(3, 'Queso de máquina por kg', 'KG'),
      categoryName: 'Almacén',
      subcategoryName: 'Fiambres',
      quantity: '0.500',
      amount: '3315.00',
      salesCount: 1,
    },
    {
      rank: 3,
      product: product(1, 'Alfajor triple'),
      categoryName: 'Golosinas',
      subcategoryName: 'Alfajores',
      quantity: '2.000',
      amount: '2299.00',
      salesCount: 2,
    },
  ],
  page: 1,
  pageSize: 25,
  total: 3,
  totals: { productCount: 3, amount: '10212.00' },
  miscellaneous: { lineCount: 1, amount: '700.00' },
};
export const TOP_BY_QUANTITY = {
  ...TOP_BY_AMOUNT,
  items: [TOP_BY_AMOUNT.items[0], TOP_BY_AMOUNT.items[2], TOP_BY_AMOUNT.items[1]].map(
    (item, i) => ({ ...item, rank: i + 1 }),
  ),
};

/** 9.3 C */
export const IDLE = {
  meta: meta('idle-products'),
  items: [
    {
      product: product(4, 'Chicle menta'),
      categoryName: 'Golosinas',
      subcategoryName: 'Chicles',
      defaultSupplier: null,
      stockQuantity: '-4.000',
      lastSoldDate: null,
      createdAt: '2026-10-01T15:00:00.000Z',
    },
    {
      product: product(5, 'Galletitas'),
      categoryName: 'Almacén',
      subcategoryName: 'Galletitas',
      defaultSupplier: { id: 3, name: 'Distribuidora Sur' },
      stockQuantity: '6.000',
      lastSoldDate: '2026-10-30',
      createdAt: '2026-09-15T15:00:00.000Z',
    },
  ],
  page: 1,
  pageSize: 25,
  total: 2,
};

const amounts = (
  lineCount: number,
  netSales: string,
  netCost: string,
  profit: string,
  markupPercent: string | null,
) => ({ lineCount, netSales, netCost, profit, markupPercent });

/** 9.3 D */
export const PROFIT = {
  meta: meta('profit'),
  totals: amounts(5, '8700.00', '6400.00', '2300.00', '35.94'),
  byCategory: [
    {
      category: { id: 1, name: 'Almacén' },
      ...amounts(1, '3000.00', '2000.00', '1000.00', '50.00'),
      subcategories: [
        {
          subcategory: { id: 11, name: 'Fiambres' },
          ...amounts(1, '3000.00', '2000.00', '1000.00', '50.00'),
        },
      ],
    },
    {
      category: { id: 2, name: 'Bebidas' },
      ...amounts(2, '3800.00', '3000.00', '800.00', '26.67'),
      subcategories: [
        {
          subcategory: { id: 21, name: 'Gaseosas' },
          ...amounts(2, '3800.00', '3000.00', '800.00', '26.67'),
        },
      ],
    },
    {
      category: { id: 3, name: 'Golosinas' },
      ...amounts(2, '1900.00', '1400.00', '500.00', '35.71'),
      subcategories: [
        {
          subcategory: { id: 31, name: 'Alfajores' },
          ...amounts(2, '1900.00', '1400.00', '500.00', '35.71'),
        },
      ],
    },
  ],
  byPeriod: [
    { period: '2026-11-02', ...amounts(3, '6000.00', '4200.00', '1800.00', '42.86') },
    { period: '2026-11-03', ...amounts(2, '2700.00', '2200.00', '500.00', '22.73') },
  ],
  miscellaneous: { lineCount: 1, amount: '700.00', netSales: '578.51' },
  surchargeAmount: '242.00',
  withoutCost: { lineCount: 0, netSales: '0.00' },
};

/** 9.3 E */
export const STOCK = {
  meta: { ...META, report: 'stock-valuation', from: null, to: null },
  items: [
    {
      product: product(3, 'Queso de máquina por kg', 'KG'),
      categoryName: 'Almacén',
      subcategoryName: 'Fiambres',
      stockQuantity: '2.350',
      netCostPrice: '4000.00',
      value: '9400.00',
      hasNoCost: false,
    },
    {
      product: product(1, 'Alfajor triple'),
      categoryName: 'Golosinas',
      subcategoryName: 'Alfajores',
      stockQuantity: '10.000',
      netCostPrice: '700.00',
      value: '7000.00',
      hasNoCost: false,
    },
    {
      product: product(6, 'Jugo viejo', 'UNIT', false),
      categoryName: 'Bebidas',
      subcategoryName: 'Jugos',
      stockQuantity: '5.000',
      netCostPrice: '300.00',
      value: '1500.00',
      hasNoCost: false,
    },
    {
      product: product(5, 'Galletitas'),
      categoryName: 'Almacén',
      subcategoryName: 'Galletitas',
      stockQuantity: '6.000',
      netCostPrice: '0.00',
      value: '0.00',
      hasNoCost: true,
    },
  ],
  page: 1,
  pageSize: 25,
  total: 4,
  totals: { productCount: 5, value: '22400.00', activeValue: '20900.00', inactiveValue: '1500.00' },
  byCategory: [
    { category: { id: 1, name: 'Almacén' }, productCount: 2, value: '9400.00' },
    { category: { id: 3, name: 'Golosinas' }, productCount: 1, value: '7000.00' },
    { category: { id: 2, name: 'Bebidas' }, productCount: 2, value: '6000.00' },
  ],
  withoutCost: { productCount: 1 },
  negative: { productCount: 1 },
};

const summary = (
  sessionCount: number,
  withDifferenceCount: number,
  shortage: string,
  surplus: string,
  net: string,
) => ({ sessionCount, withDifferenceCount, shortage, surplus, net });

/** 9.3 F */
export const CASH_DIFFERENCES = {
  meta: meta('cash-differences'),
  items: [
    {
      cashSession: {
        id: 1,
        shift: 'MORNING',
        businessDate: '2026-11-02',
        status: 'CLOSED',
        openedAt: '2026-11-02T12:00:00.000Z',
        openedBy: ANA,
        closedAt: '2026-11-02T20:00:00.000Z',
        closedBy: ANA,
      },
      openingCash: '5000.00',
      expectedCash: '6210.00',
      countedCash: '6110.00',
      difference: '-100.00',
      openingDifference: null,
      noteCount: 1,
    },
    {
      cashSession: {
        id: 2,
        shift: 'NIGHT',
        businessDate: '2026-11-02',
        status: 'CLOSED',
        openedAt: '2026-11-03T01:00:00.000Z',
        openedBy: BETO,
        closedAt: '2026-11-03T09:00:00.000Z',
        closedBy: LUCIA,
      },
      openingCash: '3000.00',
      expectedCash: '3000.00',
      countedCash: '3050.00',
      difference: '50.00',
      openingDifference: '-3110.00',
      noteCount: 0,
    },
    {
      cashSession: {
        id: 3,
        shift: 'MORNING',
        businessDate: '2026-11-03',
        status: 'CLOSED',
        openedAt: '2026-11-03T12:00:00.000Z',
        openedBy: ANA,
        closedAt: '2026-11-03T20:00:00.000Z',
        closedBy: ANA,
      },
      openingCash: '5000.00',
      expectedCash: '8267.00',
      countedCash: '8267.00',
      difference: '0.00',
      openingDifference: '1950.00',
      noteCount: 0,
    },
  ],
  page: 1,
  pageSize: 25,
  total: 3,
  totals: summary(3, 2, '-100.00', '50.00', '-50.00'),
  byShift: [
    { shift: 'MORNING', ...summary(2, 1, '-100.00', '0.00', '-100.00') },
    { shift: 'AFTERNOON', ...summary(0, 0, '0.00', '0.00', '0.00') },
    { shift: 'NIGHT', ...summary(1, 1, '0.00', '50.00', '50.00') },
  ],
  byUser: [
    { user: ANA, ...summary(2, 1, '-100.00', '0.00', '-100.00') },
    { user: BETO, ...summary(1, 1, '0.00', '50.00', '50.00') },
  ],
};

/** 9.3 G, sin `asOf` */
export const DEBT_TODAY = {
  meta: { ...META, report: 'supplier-debt', from: null, to: null, asOf: '2026-11-30' },
  items: [
    {
      supplier: { id: 3, name: 'Distribuidora Sur', isActive: true, whatsappPhone: null },
      balance: '25300.00',
      lastPurchaseDate: '2026-11-01',
      lastPaymentDate: '2026-11-03',
    },
    {
      supplier: { id: 9, name: 'Viejo proveedor', isActive: false, whatsappPhone: null },
      balance: '2000.00',
      lastPurchaseDate: null,
      lastPaymentDate: null,
    },
    {
      supplier: { id: 4, name: 'Lácteos Norte', isActive: true, whatsappPhone: null },
      balance: '-15000.00',
      lastPurchaseDate: null,
      lastPaymentDate: '2026-11-01',
    },
  ],
  totals: { supplierCount: 3, owed: '27300.00', inFavor: '-15000.00', net: '12300.00' },
};
/** 9.3 G con `asOf=2026-11-02` */
export const DEBT_PAST = {
  meta: { ...DEBT_TODAY.meta, asOf: '2026-11-02' },
  items: [
    { ...DEBT_TODAY.items[0], balance: '30300.00', lastPaymentDate: '2026-11-02' },
    DEBT_TODAY.items[1],
    DEBT_TODAY.items[2],
  ],
  totals: { supplierCount: 3, owed: '32300.00', inFavor: '-15000.00', net: '17300.00' },
};

/** 9.3 H con dos líneas más de Ana */
export const MISC = {
  meta: meta('miscellaneous-sales'),
  items: [
    {
      saleId: 11,
      saleItemId: 101,
      businessDate: '2026-11-02',
      createdAt: '2026-11-03T05:30:00.000Z',
      cashSession: { id: 2, shift: 'NIGHT' },
      user: BETO,
      customDescription: 'Pila AA',
      quantity: '1.000',
      unitPrice: '700.00',
      lineSubtotal: '700.00',
      discountAmount: '0.00',
      lineTotal: '700.00',
    },
    {
      saleId: 12,
      saleItemId: 102,
      businessDate: '2026-11-03',
      createdAt: '2026-11-03T13:00:00.000Z',
      cashSession: { id: 3, shift: 'MORNING' },
      user: ANA,
      customDescription: 'Bolsa',
      quantity: '1.000',
      unitPrice: '300.00',
      lineSubtotal: '300.00',
      discountAmount: '0.00',
      lineTotal: '300.00',
    },
    {
      saleId: 13,
      saleItemId: 103,
      businessDate: '2026-11-03',
      createdAt: '2026-11-03T14:00:00.000Z',
      cashSession: { id: 3, shift: 'MORNING' },
      user: ANA,
      customDescription: null,
      quantity: '1.000',
      unitPrice: '250.00',
      lineSubtotal: '250.00',
      discountAmount: '0.00',
      lineTotal: '250.00',
    },
  ],
  page: 1,
  pageSize: 25,
  total: 3,
  totals: { lineCount: 3, amount: '1250.00' },
  voided: { lineCount: 0, amount: '0.00' },
  byUser: [
    { user: BETO, lineCount: 1, amount: '700.00' },
    { user: ANA, lineCount: 2, amount: '550.00' },
  ],
};

export const CATEGORIES_LIST = {
  items: [
    {
      id: 1,
      name: 'Almacén',
      isActive: true,
      subcategories: [{ id: 11, name: 'Fiambres', isActive: true }],
    },
    {
      id: 2,
      name: 'Bebidas',
      isActive: true,
      subcategories: [{ id: 21, name: 'Gaseosas', isActive: true }],
    },
  ],
};
