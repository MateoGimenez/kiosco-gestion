// Datos simulados de la importación (siguen la planilla de prueba de docs/api/importacion-productos.md 13.2).
const VALUES = {
  barcode: null,
  name: null,
  categoryName: null,
  subcategoryName: null,
  saleUnit: 'UNIT',
  vatRatePercent: '21.00',
  netCostPrice: null,
  costPrice: null,
  salePrice: null,
  marginPercent: null,
  minStock: null,
  unitsPerPack: null,
  initialStock: null,
};

function row(rowNumber: number, action: string, extra: Record<string, unknown> = {}) {
  return {
    rowNumber,
    action,
    matchedBy: null,
    product: null,
    changes: [],
    errors: [],
    warnings: [],
    isBelowCost: false,
    ...extra,
    values: { ...VALUES, ...((extra.values as object) ?? {}) },
  };
}

export const PREVIEW_HASH = 'a'.repeat(64);

export const ROWS = [
  row(2, 'UPDATE', {
    matchedBy: 'BARCODE',
    product: { id: 12, name: 'Coca-Cola 500 ml' },
    values: {
      barcode: '7790895000997',
      name: 'Coca-Cola 500 ml',
      categoryName: 'Bebidas',
      subcategoryName: 'Gaseosas',
      salePrice: '1500.00',
    },
    changes: [
      { field: 'netCostPrice', before: '800.00', after: '850.00' },
      { field: 'salePrice', before: '1450.00', after: '1500.00' },
    ],
    warnings: [
      {
        column: 'initialStock',
        code: 'WARN_STOCK_IGNORED',
        message: 'El producto ya existe: el stock no cambia. Para corregirlo, usá un ajuste.',
        details: null,
      },
    ],
  }),
  row(3, 'UNCHANGED', {
    matchedBy: 'BARCODE',
    product: { id: 51, name: 'Chocolate Águila 100 g' },
    values: {
      barcode: '7790580123456',
      name: 'Chocolate Águila 100 g',
      categoryName: 'Golosinas',
      subcategoryName: 'Chocolates',
      salePrice: '1820.00',
    },
  }),
  row(6, 'CREATE', {
    values: {
      barcode: '7791234000035',
      name: 'Queso cremoso',
      categoryName: 'Quesos',
      subcategoryName: 'Cremosos',
      saleUnit: 'KG',
      salePrice: '11000.00',
      initialStock: '3.250',
    },
  }),
  row(7, 'UPDATE', {
    matchedBy: 'NAME',
    product: { id: 60, name: 'Pan de campo' },
    values: {
      name: 'Pan de campo',
      categoryName: 'Almacén',
      subcategoryName: 'Panificados',
      saleUnit: 'KG',
      salePrice: '2800.00',
    },
    changes: [{ field: 'salePrice', before: '3000.00', after: '2800.00' }],
    warnings: [
      {
        column: 'salePrice',
        code: 'WARN_PRICE_DOWN',
        message: 'El precio baja: de $ 3000.00 a $ 2800.00.',
        details: { before: '3000.00', after: '2800.00' },
      },
    ],
  }),
  row(8, 'ERROR', {
    values: {
      barcode: '7791234000042',
      name: 'Turrón Misky',
      categoryName: 'Golosinas',
      subcategoryName: 'Turrones',
      salePrice: '350.00',
    },
    errors: [
      {
        column: 'barcode',
        code: 'ROW_DUPLICATE_IN_FILE',
        message: 'Este producto está repetido en la planilla (filas 8 y 9). Dejá una sola.',
        details: { rowNumbers: [8, 9] },
      },
    ],
  }),
  row(13, 'ERROR', {
    values: {
      barcode: '7791234000066',
      name: 'Gaseosa limón',
      categoryName: 'Bebidas',
      subcategoryName: 'Gaseosas',
    },
    errors: [
      {
        column: 'salePrice',
        code: 'ROW_PRICE_REQUIRED',
        message: 'Para un producto nuevo hace falta el precio de venta.',
        details: null,
      },
    ],
  }),
];

export const PREVIEW = {
  previewHash: PREVIEW_HASH,
  fileName: 'productos.xlsx',
  totals: {
    rows: 6,
    create: 1,
    update: 2,
    unchanged: 1,
    error: 2,
    withWarnings: 2,
    initialStockRows: 1,
    priceDown: 1,
  },
  newCategories: [{ name: 'Quesos', rowNumbers: [6] }],
  newSubcategories: [{ categoryName: 'Quesos', name: 'Cremosos', isInNewCategory: true }],
  belowCostRowNumbers: [],
  priceDownRowNumbers: [7],
  rows: ROWS,
};

/** Una planilla sin categorías nuevas, con una fila a pérdida. */
export const PREVIEW_LOSS = {
  ...PREVIEW,
  newCategories: [],
  newSubcategories: [],
  belowCostRowNumbers: [17],
  rows: [
    row(17, 'CREATE', {
      isBelowCost: true,
      values: {
        barcode: '7791234000103',
        name: 'Maní salado',
        categoryName: 'Golosinas',
        subcategoryName: 'Snacks',
        salePrice: '700.00',
        costPrice: '968.00',
      },
      warnings: [
        {
          column: null,
          code: 'WARN_BELOW_COST',
          message: 'El precio queda por debajo del costo (venta a pérdida).',
          details: null,
        },
      ],
    }),
  ],
  totals: {
    rows: 1,
    create: 1,
    update: 0,
    unchanged: 0,
    error: 0,
    withWarnings: 1,
    initialStockRows: 0,
    priceDown: 0,
  },
  priceDownRowNumbers: [],
};

export const RESULT = {
  isReplay: false,
  importedAt: '2026-12-06T21:00:00.000Z',
  auditLogId: 77,
  totals: {
    created: 1,
    updated: 2,
    unchanged: 1,
    skippedWithErrors: 2,
    initialStockMovements: 1,
    newCategories: 1,
    newSubcategories: 1,
  },
  createdProducts: [{ rowNumber: 6, productId: 90, name: 'Queso cremoso' }],
  updatedProducts: [
    { rowNumber: 2, productId: 12, name: 'Coca-Cola 500 ml' },
    { rowNumber: 7, productId: 60, name: 'Pan de campo' },
  ],
  skippedRowNumbers: [8, 13],
  newCategories: [{ categoryId: 30, name: 'Quesos', marginPercent: '40.50' }],
};

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export function xlsx(name = 'productos.xlsx') {
  return new File([new Uint8Array([0x50, 0x4b, 3, 4])], name, { type: XLSX_MIME });
}
