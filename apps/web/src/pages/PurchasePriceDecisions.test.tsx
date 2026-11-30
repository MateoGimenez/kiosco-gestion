// Precios después de una compra (etapa 6, H-76 a): el aviso al guardar y la misma decisión desde el detalle.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CostChange } from '@kiosco/shared';
import { PRODUCT_PUBLIC } from '../test/catalogFixtures';
import { mockApi, renderApp, sessionReply, type MockHandler } from '../test/helpers';
import { COST_CHANGE_COLA, COST_CHANGE_LOSS } from '../test/pricingFixtures';

const SUPPLIER = {
  id: 3,
  name: 'Bebidas del Sur',
  phone: null,
  whatsappPhone: null,
  email: null,
  taxId: null,
  visitDays: [],
  notes: null,
  isActive: true,
  balance: '0.00',
  hasOpeningBalance: false,
  defaultProductCount: 2,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};
const PURCHASE = {
  id: 21,
  status: 'CONFIRMED',
  supplier: { id: 3, name: 'Bebidas del Sur' },
  documentType: 'INVOICE_A',
  documentNumber: 'A-0001',
  documentDate: '2026-11-27',
  netTotal: '20000.00',
  vatTotal: '4200.00',
  vatBreakdown: [{ vatRatePercent: '21.00', netAmount: '20000.00', vatAmount: '4200.00' }],
  otherChargesAmount: '0.00',
  total: '24200.00',
  notes: null,
  user: { id: 4, fullName: 'Lucía Pérez' },
  createdAt: '2026-11-28T13:00:00.000Z',
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  items: [],
  attachments: [],
  payNowPayments: [],
  costChanges: [COST_CHANGE_COLA, COST_CHANGE_LOSS],
};

type User = ReturnType<typeof userEvent.setup>;

function updated(change: CostChange, salePrice: string): CostChange {
  return {
    ...change,
    currentSalePrice: salePrice,
    matchesSuggestedPrice: salePrice === change.suggestedPrice,
    priceUpdate: {
      priceChangeId: 131,
      previousSalePrice: change.currentSalePrice,
      salePrice,
      user: { id: 1, fullName: 'María Gómez' },
      createdAt: '2026-11-28T14:00:00.000Z',
    },
  };
}

function savedResponse(costChanges: CostChange[]) {
  return {
    status: 201,
    body: {
      purchase: PURCHASE,
      isReplay: false,
      costChanges,
      supplierBalance: '24200.00',
    },
  };
}

function handlers(extra: Record<string, MockHandler> = {}) {
  return {
    'GET /api/auth/me': () => sessionReply('MANAGER'),
    'GET /api/suppliers': () => ({ body: { items: [SUPPLIER], page: 1, pageSize: 200, total: 1 } }),
    'GET /api/products/search': () => ({
      body: {
        matchedBy: 'BARCODE',
        isInactiveBarcode: false,
        items: [
          {
            id: 12,
            name: 'Gaseosa cola 500 ml',
            barcode: '7790001',
            saleUnit: 'UNIT',
            salePrice: '1450',
            stockQuantity: '4',
            isMiscellaneous: false,
          },
        ],
      },
    }),
    'GET /api/products/12': () => ({
      body: { ...PRODUCT_PUBLIC, id: 12, name: 'Gaseosa cola 500 ml', defaultSupplier: null },
    }),
    ...extra,
  };
}

/** Carga una compra mínima y la guarda: queda el aviso con los cambios de costo. */
async function saveAPurchase(user: User) {
  await screen.findByRole('option', { name: /Bebidas del Sur/ });
  await user.selectOptions(screen.getByLabelText('Proveedor'), '3');
  await user.type(screen.getByLabelText(/Buscar el producto/), '7790001{Enter}');
  await user.type(await screen.findByLabelText('Cantidad'), '24');
  await user.type(screen.getByLabelText('Costo sin IVA por unidad'), '833,33');
  await user.click(screen.getByRole('button', { name: 'Guardar la compra' }));
  await screen.findByRole('heading', { name: 'Compra guardada' });
}

const rowOf = (name: string) => screen.getByRole('link', { name }).closest('li')!;

describe('Aviso después de guardar la compra', () => {
  it('muestra costo anterior y nuevo, precio actual, sugerido y margen, con las tres opciones', async () => {
    mockApi(handlers({ 'POST /api/purchases': () => savedResponse([COST_CHANGE_COLA]) }));
    renderApp('/compras/nueva');
    const user = userEvent.setup({ delay: null });
    await saveAPurchase(user);

    expect(screen.getByText(/Cambió el costo de 1 producto/)).toBeInTheDocument();
    const row = rowOf('Gaseosa cola 500 ml');
    expect(row).toHaveTextContent('$ 780,00 → $ 833,33');
    expect(row).toHaveTextContent('+6,84 %');
    expect(row).toHaveTextContent('Precio actual$ 1.450');
    expect(row).toHaveTextContent('Precio sugerido$ 1.520');
    expect(row).toHaveTextContent('Margen real hoy43,8 %');
    expect(row).not.toHaveTextContent('A pérdida');

    // Las tres opciones; "Dejar igual" viene marcada: si no se elige nada, no cambia nada.
    expect(
      within(row).getByRole('radio', { name: 'Usar el sugerido ($ 1.520)' }),
    ).not.toBeChecked();
    expect(within(row).getByRole('radio', { name: 'Otro precio' })).not.toBeChecked();
    expect(within(row).getByRole('radio', { name: 'Dejar igual' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Guardar precios' })).toBeDisabled();
    expect(
      screen.getByText('Podés decidir los precios después desde el detalle de la compra.'),
    ).toBeInTheDocument();
  });

  it('marca en rojo el precio que ya queda a pérdida con el costo nuevo', async () => {
    mockApi(
      handlers({
        'POST /api/purchases': () => savedResponse([COST_CHANGE_COLA, COST_CHANGE_LOSS]),
      }),
    );
    renderApp('/compras/nueva');
    await saveAPurchase(userEvent.setup({ delay: null }));
    const row = rowOf('Gomitas');
    expect(row).toHaveClass('is-loss');
    expect(row).toHaveTextContent('A pérdida');
    expect(row).toHaveTextContent('Margen real hoy-17,36 %');
    expect(rowOf('Gaseosa cola 500 ml')).not.toHaveClass('is-loss');
  });

  it('usar el sugerido manda solo ese producto con el sugerido que se mostró', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      handlers({
        'POST /api/purchases': () => savedResponse([COST_CHANGE_COLA, COST_CHANGE_LOSS]),
        'POST /api/purchases/21/price-updates': (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return {
            body: {
              purchaseId: 21,
              results: [
                {
                  productId: 12,
                  productName: 'Gaseosa cola 500 ml',
                  mode: 'SUGGESTED',
                  previousSalePrice: '1450.00',
                  salePrice: '1520.00',
                  changed: true,
                  priceChangeId: 131,
                  realMarginPercent: '50.74',
                  isBelowCost: false,
                },
              ],
              costChanges: [updated(COST_CHANGE_COLA, '1520.00'), COST_CHANGE_LOSS],
            },
          };
        },
      }),
    );
    renderApp('/compras/nueva');
    const user = userEvent.setup({ delay: null });
    await saveAPurchase(user);
    await user.click(
      within(rowOf('Gaseosa cola 500 ml')).getByRole('radio', { name: /Usar el sugerido/ }),
    );
    expect(rowOf('Gaseosa cola 500 ml')).toHaveTextContent('Margen real con este precio: 50,74 %');
    await user.click(screen.getByRole('button', { name: 'Guardar 1 precio' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      items: [{ productId: 12, mode: 'SUGGESTED', salePrice: '1520.00' }],
    });
    expect(await screen.findByText(/Listo: se cambió 1 precio/)).toBeInTheDocument();
    expect(rowOf('Gaseosa cola 500 ml')).toHaveTextContent(
      'Precio cambiado a $ 1.520 por María Gómez',
    );
  });

  it('"Otro precio" muestra el margen real en vivo y manda el precio escrito', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      handlers({
        'POST /api/purchases': () => savedResponse([COST_CHANGE_COLA]),
        'POST /api/purchases/21/price-updates': (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return { body: { purchaseId: 21, results: [], costChanges: [COST_CHANGE_COLA] } };
        },
      }),
    );
    renderApp('/compras/nueva');
    const user = userEvent.setup({ delay: null });
    await saveAPurchase(user);
    const row = rowOf('Gaseosa cola 500 ml');
    await user.click(within(row).getByRole('radio', { name: 'Otro precio' }));
    await user.type(screen.getByLabelText('Precio de venta de Gaseosa cola 500 ml'), '1500,50');
    // (1.500,50 ÷ 1,21 − 833,33) ÷ 833,33 = 48,81 %
    expect(row).toHaveTextContent('Margen real con este precio: 48,81 %');
    await user.click(screen.getByRole('button', { name: 'Guardar 1 precio' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ items: [{ productId: 12, mode: 'MANUAL', salePrice: '1500.5' }] });
  });

  it('"Usar todos los sugeridos" y un precio a pérdida piden confirmación con la lista', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      handlers({
        'POST /api/purchases': () => savedResponse([COST_CHANGE_COLA, COST_CHANGE_LOSS]),
        'POST /api/purchases/21/price-updates': (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          if (bodies.length === 1) {
            return {
              status: 422,
              body: {
                error: {
                  code: 'PRICE_BELOW_COST',
                  message: 'x',
                  details: {
                    items: [
                      {
                        productId: 57,
                        name: 'Gomitas',
                        salePrice: '1150.00',
                        costPrice: '1210.00',
                        realMarginPercent: '-4.96',
                      },
                    ],
                  },
                },
              },
            };
          }
          return {
            body: {
              purchaseId: 21,
              results: [],
              costChanges: [COST_CHANGE_COLA, COST_CHANGE_LOSS],
            },
          };
        },
      }),
    );
    renderApp('/compras/nueva');
    const user = userEvent.setup({ delay: null });
    await saveAPurchase(user);
    await user.click(screen.getByRole('button', { name: 'Usar todos los sugeridos' }));
    await user.click(screen.getByRole('button', { name: 'Guardar 2 precios' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Hay precios que quedan a pérdida');
    expect(within(dialog).getByRole('list', { name: 'Productos a pérdida' })).toHaveTextContent(
      'Gomitas',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Guardar igual, a pérdida' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]).not.toHaveProperty('confirmBelowCost');
    expect(bodies[1]).toMatchObject({ confirmBelowCost: true });
    expect((bodies[1]?.items as unknown[]).length).toBe(2);
  });

  it('si el sugerido cambió (409), muestra el nuevo y pide guardar de nuevo', async () => {
    const bodies: { items: { salePrice: string }[] }[] = [];
    mockApi(
      handlers({
        'POST /api/purchases': () => savedResponse([COST_CHANGE_COLA]),
        'POST /api/purchases/21/price-updates': (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          if (bodies.length === 1) {
            return {
              status: 409,
              body: {
                error: {
                  code: 'SUGGESTED_PRICE_CHANGED',
                  message: 'x',
                  details: { items: [{ productId: 12, suggestedPrice: '1530.00' }] },
                },
              },
            };
          }
          return { body: { purchaseId: 21, results: [], costChanges: [COST_CHANGE_COLA] } };
        },
      }),
    );
    renderApp('/compras/nueva');
    const user = userEvent.setup({ delay: null });
    await saveAPurchase(user);
    await user.click(screen.getByRole('radio', { name: /Usar el sugerido/ }));
    await user.click(screen.getByRole('button', { name: 'Guardar 1 precio' }));
    expect(await screen.findByText(/El precio sugerido cambió/)).toBeInTheDocument();
    expect(rowOf('Gaseosa cola 500 ml')).toHaveTextContent('Precio sugerido$ 1.530');
    expect(bodies).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Guardar 1 precio' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]?.items[0]?.salePrice).toBe('1530.00');
  });

  it('cerrar sin decidir no manda nada y recuerda dónde decidir después', async () => {
    const bodies: unknown[] = [];
    mockApi(
      handlers({
        'POST /api/purchases': () => savedResponse([COST_CHANGE_COLA]),
        'POST /api/purchases/21/price-updates': (init) => {
          bodies.push(init?.body);
          return { body: {} };
        },
      }),
    );
    renderApp('/compras/nueva');
    const user = userEvent.setup({ delay: null });
    await saveAPurchase(user);
    await user.click(screen.getByRole('button', { name: 'Cerrar sin cambiar precios' }));
    expect(
      screen.getByText(
        /Los precios quedaron como estaban\. Podés decidir los precios después desde el detalle de la compra/,
      ),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });
});

describe('Decidir después, desde el detalle de la compra', () => {
  it('mientras el costo sea el de la compra, se puede elegir el precio', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/purchases/21': () => ({ body: PURCHASE }),
      'POST /api/purchases/21/price-updates': (init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return {
          body: {
            purchaseId: 21,
            results: [],
            costChanges: [updated(COST_CHANGE_COLA, '1520.00'), COST_CHANGE_LOSS],
          },
        };
      },
    });
    renderApp('/compras/21');
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByRole('heading', { name: 'Cambios de costo' })).toBeInTheDocument();
    // En el detalle no hay "cerrar": no es un aviso.
    expect(
      screen.queryByRole('button', { name: 'Cerrar sin cambiar precios' }),
    ).not.toBeInTheDocument();
    expect(rowOf('Gomitas')).toHaveClass('is-loss');

    await user.click(
      within(rowOf('Gaseosa cola 500 ml')).getByRole('radio', { name: /Usar el sugerido/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Guardar 1 precio' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      items: [{ productId: 12, mode: 'SUGGESTED', salePrice: '1520.00' }],
    });
    // Ya decidido: el detalle lo muestra, y mientras se pueda, se puede cambiar de nuevo.
    expect(await screen.findByText(/Precio cambiado a/)).toHaveTextContent(
      'Precio cambiado a $ 1.520 por María Gómez',
    );
    expect(
      within(rowOf('Gaseosa cola 500 ml')).getByRole('radio', { name: 'Otro precio' }),
    ).toBeEnabled();
  });

  it('si el costo cambió después, es solo lectura y manda a Precios', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/purchases/21': () => ({
        body: {
          ...PURCHASE,
          costChanges: [
            {
              ...COST_CHANGE_COLA,
              canUpdatePrice: false,
              cannotUpdateReason: 'COST_CHANGED_SINCE',
            },
          ],
        },
      }),
    });
    renderApp('/compras/21');
    await screen.findByRole('heading', { name: 'Cambios de costo' });
    const row = rowOf('Gaseosa cola 500 ml');
    expect(row).toHaveTextContent('El costo cambió después de esta compra.');
    expect(within(row).getByRole('link', { name: 'Precios' })).toHaveAttribute(
      'href',
      '/pricing/12',
    );
    expect(within(row).queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Guardar/ })).not.toBeInTheDocument();
  });

  it('si el costo cambió después, no marca pérdida ni muestra el margen aunque venga a pérdida', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/purchases/21': () => ({
        body: {
          ...PURCHASE,
          costChanges: [
            {
              ...COST_CHANGE_LOSS,
              canUpdatePrice: false,
              cannotUpdateReason: 'COST_CHANGED_SINCE',
              isBelowCost: true,
            },
          ],
        },
      }),
    });
    renderApp('/compras/21');
    await screen.findByRole('heading', { name: 'Cambios de costo' });
    const row = rowOf('Gomitas');
    expect(row).not.toHaveClass('is-loss');
    expect(row).not.toHaveTextContent('A pérdida');
    expect(row).not.toHaveTextContent('Margen real hoy');
    expect(row).not.toHaveTextContent('no cubre el costo');
    expect(row).toHaveTextContent('El costo cambió después de esta compra.');
    expect(within(row).getByRole('link', { name: 'Precios' })).toBeInTheDocument();
  });

  it('una compra anulada dice por qué no se puede cambiar el precio', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/purchases/21': () => ({
        body: {
          ...PURCHASE,
          status: 'VOIDED',
          voidedAt: '2026-11-29T10:00:00.000Z',
          voidedBy: { id: 1, fullName: 'María Gómez' },
          voidReason: 'Cargada de más',
          costChanges: [
            { ...COST_CHANGE_COLA, canUpdatePrice: false, cannotUpdateReason: 'PURCHASE_VOIDED' },
          ],
        },
      }),
    });
    renderApp('/compras/21');
    await screen.findByRole('heading', { name: 'Cambios de costo' });
    expect(rowOf('Gaseosa cola 500 ml')).toHaveTextContent('Compra anulada');
  });
});

describe('Sin sugerido (costo $ 0)', () => {
  it('solo ofrece escribir el precio o dejarlo igual', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/purchases/21': () => ({
        body: {
          ...PURCHASE,
          costChanges: [
            {
              ...COST_CHANGE_COLA,
              newNetCostPrice: '0.00',
              newCostPrice: '0.00',
              suggestedPrice: null,
              realMarginPercent: null,
              netCostChangePercent: '-100.00',
            },
          ],
        },
      }),
    });
    renderApp('/compras/21');
    await screen.findByRole('heading', { name: 'Cambios de costo' });
    const row = rowOf('Gaseosa cola 500 ml');
    expect(row).toHaveTextContent('Sin sugerido (costo $ 0)');
    expect(within(row).getByRole('radio', { name: 'Usar el sugerido' })).toBeDisabled();
    expect(within(row).getByRole('radio', { name: 'Otro precio' })).toBeEnabled();
  });
});
