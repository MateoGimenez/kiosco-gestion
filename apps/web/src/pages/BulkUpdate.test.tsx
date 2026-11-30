// Pantallas del aumento masivo (etapa 6): vista previa, destildar, confirmar, 409 y pérdida (API simulada).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CreateBulkPriceUpdateRequestSchema } from '@kiosco/shared';
import { checkBulkPercent } from '../lib/pricing/bulk';
import { CATEGORIES, SETTINGS } from '../test/catalogFixtures';
import { mockApi, renderApp, sessionReply, type MockHandler } from '../test/helpers';
import {
  BULK_DETAIL,
  PREVIEW_COST,
  PREVIEW_COST_2,
  PREVIEW_EMPTY,
  PREVIEW_PRICE_LOSS,
} from '../test/pricingFixtures';
import type { BulkPricePreview } from '../lib/pricing/types';

const SUPPLIERS = [
  { id: 3, name: 'Distribuidora Sur', isActive: true },
  { id: 4, name: 'Mayorista Viejo', isActive: false },
];

/** Las vistas previas se entregan en orden; la última se repite. */
function handlers(previews: BulkPricePreview[], extra: Record<string, MockHandler> = {}) {
  let calls = 0;
  return {
    'GET /api/auth/me': () => sessionReply('MANAGER'),
    'GET /api/suppliers': () => ({
      body: { items: SUPPLIERS, page: 1, pageSize: 200, total: SUPPLIERS.length },
    }),
    'GET /api/categories': () => ({ body: { items: CATEGORIES } }),
    'GET /api/settings': () => ({ body: SETTINGS }),
    'GET /api/bulk-price-updates/preview': () => ({
      body: previews[Math.min(calls++, previews.length - 1)],
    }),
    ...extra,
  };
}

type User = ReturnType<typeof userEvent.setup>;

async function askPreview(user: User, percent = '10') {
  await user.selectOptions(await screen.findByLabelText('Proveedor'), '3');
  await user.type(screen.getByLabelText('Porcentaje de aumento (%)'), percent);
  await user.click(screen.getByRole('button', { name: 'Ver vista previa' }));
  await screen.findByRole('heading', { name: 'Vista previa' });
}

const rowCheckbox = (name: string) => screen.getByRole('checkbox', { name: `Incluir ${name}` });
const summary = () => screen.getByRole('status', { name: 'Resumen del aumento' });

describe('Aumento masivo: vista previa', () => {
  it('muestra antes y después, "queda igual" y los que no cambian, con todo tildado', async () => {
    const fetchMock = mockApi(handlers([PREVIEW_COST]));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);

    // La vista previa es un GET con solo el filtro (nunca exclusiones).
    const url = String(fetchMock.mock.calls.find(([u]) => String(u).includes('/preview'))?.[0]);
    expect(url).toBe(
      '/api/bulk-price-updates/preview?scope=SUPPLIER&supplierId=3&target=COST&percent=10',
    );

    expect(summary()).toHaveTextContent('Se van a cambiar 4 de 4 productos');
    expect(summary()).toHaveTextContent('1 mantiene su precio');
    expect(summary()).not.toHaveTextContent('pérdida');
    for (const box of screen.getAllByRole('checkbox', { name: /^Incluir / })) {
      expect(box).toBeChecked();
    }

    const rowA = screen.getByText('Chocolate Águila 100 g').closest('li')!;
    expect(rowA).toHaveTextContent('$ 1.000,00 → $ 1.100,00');
    expect(rowA).toHaveTextContent('$ 1.820 → $ 2.000');

    // H-72 a: el costo sube y el precio puesto a mano queda.
    const rowD = screen.getByText('Chicle importado').closest('li')!;
    expect(rowD).toHaveTextContent('$ 1.000,00 → $ 1.100,00');
    expect(rowD).toHaveTextContent('$ 2.500');
    expect(rowD).toHaveTextContent(
      'Queda igual: el precio actual es más alto que el sugerido ($ 1.870)',
    );

    expect(screen.getByText('Los productos desactivados no se tocan.')).toBeInTheDocument();
    const skipped = screen.getByText('No cambian (1)');
    await user.click(skipped);
    expect(screen.getByText('Bombón sin costo')).toBeInTheDocument();
    expect(screen.getByText('No tiene costo cargado')).toBeInTheDocument();
    // Los que no cambian no tienen casilla.
    expect(screen.queryByRole('checkbox', { name: /Bombón/ })).not.toBeInTheDocument();
  });

  it('destildar actualiza el resumen "N de M" y con 0 tildados no deja aplicar', async () => {
    mockApi(handlers([PREVIEW_COST]));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);

    await user.click(rowCheckbox('Chicle importado'));
    expect(summary()).toHaveTextContent('Se van a cambiar 3 de 4 productos');
    expect(summary()).not.toHaveTextContent('mantiene su precio');
    expect(screen.getByText('Chicle importado').closest('li')).toHaveTextContent('No cambia');
    expect(screen.getByRole('button', { name: 'Aplicar aumento a 3 productos' })).toBeEnabled();

    // Con uno destildado, la casilla de arriba tilda todos; con todos tildados, destilda todos.
    const all = screen.getByRole('checkbox', { name: 'Todos los productos de la lista' });
    await user.click(all);
    expect(summary()).toHaveTextContent('Se van a cambiar 4 de 4 productos');
    await user.click(all);
    for (const box of screen.getAllByRole('checkbox', { name: /^Incluir / })) {
      expect(box).not.toBeChecked();
    }
    expect(summary()).toHaveTextContent('Tildá al menos un producto');
    expect(screen.getByRole('button', { name: /^Aplicar aumento/ })).toBeDisabled();

    await user.click(all);
    expect(summary()).toHaveTextContent('Se van a cambiar 4 de 4 productos');
  });

  it('cambiar el filtro invalida la vista previa', async () => {
    mockApi(handlers([PREVIEW_COST]));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    await user.type(screen.getByLabelText('Porcentaje de aumento (%)'), '5');
    expect(screen.queryByRole('heading', { name: 'Vista previa' })).not.toBeInTheDocument();
  });

  it('si el filtro cambia con la vista previa en camino, la respuesta vieja no se muestra', async () => {
    const fetchMock = mockApi(handlers([PREVIEW_COST]));
    const base = fetchMock.getMockImplementation()!;
    // La primera vista previa queda en vuelo hasta que se la suelta a mano.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/preview') && !held) {
        held = true;
        return gate.then(() => base(input, init));
      }
      return base(input, init);
    });
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(await screen.findByLabelText('Proveedor'), '3');
    await user.type(screen.getByLabelText('Porcentaje de aumento (%)'), '10');
    await user.click(screen.getByRole('button', { name: 'Ver vista previa' }));
    // Con el pedido en vuelo, la persona cambia el porcentaje.
    await user.type(screen.getByLabelText('Porcentaje de aumento (%)'), '5');
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('heading', { name: 'Vista previa' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Aplicar aumento/ })).not.toBeInTheDocument();
  });

  it('sin productos: avisa y no ofrece aplicar', async () => {
    mockApi(handlers([PREVIEW_EMPTY]));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    expect(screen.getByText('No hay productos para aumentar.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Aplicar aumento/ })).not.toBeInTheDocument();
  });

  it('por categoría ofrece solo subcategorías activas y manda la elegida', async () => {
    const fetchMock = mockApi(handlers([PREVIEW_COST]));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('radio', { name: 'Por categoría' }));
    await user.selectOptions(screen.getByLabelText('Categoría'), '2');
    const sub = screen.getByLabelText('Subcategoría (opcional)');
    expect(within(sub).getByRole('option', { name: 'Todas' })).toBeInTheDocument();
    await user.selectOptions(sub, '5');
    await user.click(screen.getByRole('radio', { name: /^El precio/ }));
    await user.type(screen.getByLabelText('Porcentaje de aumento (%)'), '10');
    await user.click(screen.getByRole('button', { name: 'Ver vista previa' }));
    await screen.findByRole('heading', { name: 'Vista previa' });
    const url = String(fetchMock.mock.calls.find(([u]) => String(u).includes('/preview'))?.[0]);
    expect(url).toBe(
      '/api/bulk-price-updates/preview?scope=CATEGORY&categoryId=2&subcategoryId=5&target=SALE_PRICE&percent=10',
    );
  });

  it('el proveedor desactivado se puede elegir y viene marcado', async () => {
    mockApi(handlers([PREVIEW_COST]));
    renderApp('/pricing/aumento-masivo');
    expect(
      await screen.findByRole('option', { name: 'Mayorista Viejo (desactivado)' }),
    ).toBeInTheDocument();
  });
});

describe('Porcentaje (H-75 a)', () => {
  it.each([
    ['0', 'mayor que 0'],
    ['100,01', 'Máximo 100 %'],
    ['150', 'Máximo 100 %'],
    ['-5', 'mayor que 0'],
    ['abc', 'solo números'],
    ['', 'Escribí el porcentaje'],
  ])('"%s" no sirve', (text, message) => {
    const check = checkBulkPercent(text);
    expect(check.value).toBeNull();
    expect(check.error).toContain(message);
  });
  it.each([
    ['8', '8'],
    ['12,5', '12.5'],
    ['100', '100'],
  ])('"%s" sirve y se manda como %s', (text, sent) => {
    expect(checkBulkPercent(text).value).toBe(sent);
  });

  it('no pide la vista previa con un porcentaje que no sirve', async () => {
    const fetchMock = mockApi(handlers([PREVIEW_COST]));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(await screen.findByLabelText('Proveedor'), '3');
    await user.type(screen.getByLabelText('Porcentaje de aumento (%)'), '150{Enter}');
    expect(
      await screen.findByText('Máximo 100 % por aumento. Si necesitás más, hacé dos aumentos.'),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/preview'))).toBe(false);
  });
});

describe('Aumento masivo: confirmar', () => {
  it('manda solo filtro, huella, destildados y clientRequestId; nunca precios', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      handlers([PREVIEW_COST], {
        'POST /api/bulk-price-updates': (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return {
            status: 201,
            body: {
              isReplay: false,
              bulkPriceUpdate: { ...BULK_DETAIL, productsAffected: 3, productsExcluded: 1 },
            },
          };
        },
      }),
    );
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    await user.click(rowCheckbox('Chicle importado'));
    await user.click(screen.getByRole('button', { name: 'Aplicar aumento a 3 productos' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(
      '¿Aplicar un aumento de 10 % sobre el costo a 3 productos de Distribuidora Sur?',
    );
    expect(dialog).toHaveTextContent('1 producto sin tildar no cambia');
    expect(dialog).not.toHaveTextContent('a pérdida');
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar aumento' }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    const body = bodies[0]!;
    expect(body).toEqual({
      scope: 'SUPPLIER',
      supplierId: 3,
      target: 'COST',
      percent: '10',
      clientRequestId: expect.any(String),
      previewHash: 'a'.repeat(64),
      excludedProductIds: [54],
    });
    // Es válido para el esquema estricto del servidor y no lleva ningún precio ni costo.
    expect(CreateBulkPriceUpdateRequestSchema.safeParse(body).success).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/salePrice|costPrice|netCost|2000|1870/);

    expect(await screen.findByText(/Listo: se actualizaron 3 productos/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver el aumento' })).toHaveAttribute(
      'href',
      '/pricing/aumentos/7',
    );
  });

  it('el reintento después de un error usa el mismo clientRequestId', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      handlers([PREVIEW_COST], {
        'POST /api/bulk-price-updates': (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          if (bodies.length === 1) {
            return { status: 500, body: { error: { code: 'INTERNAL', message: 'Falló.' } } };
          }
          return { status: 201, body: { isReplay: false, bulkPriceUpdate: BULK_DETAIL } };
        },
      }),
    );
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    await user.click(screen.getByRole('button', { name: 'Aplicar aumento a 4 productos' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar aumento' }));
    await within(dialog).findByRole('alert');
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar aumento' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]?.clientRequestId).toBe(bodies[0]?.clientRequestId);
    expect(bodies[1]?.previewHash).toBe(bodies[0]?.previewHash);
  });

  it('409: recarga la vista previa sin aplicar y conserva los destildados que siguen', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      handlers([PREVIEW_COST, PREVIEW_COST_2], {
        'POST /api/bulk-price-updates': (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          if (bodies.length === 1) {
            return {
              status: 409,
              body: { error: { code: 'BULK_PREVIEW_OUTDATED', message: 'Cambió.' } },
            };
          }
          return { status: 201, body: { isReplay: false, bulkPriceUpdate: BULK_DETAIL } };
        },
      }),
    );
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    // Se destildan D (sigue en la lista nueva) y C (ya no está).
    await user.click(rowCheckbox('Chicle importado'));
    await user.click(rowCheckbox('Caramelos masticables'));
    await user.click(screen.getByRole('button', { name: 'Aplicar aumento a 2 productos' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Aplicar aumento' }),
    );

    expect(
      await screen.findByText(/Los precios cambiaron desde la vista previa/),
    ).toBeInTheDocument();
    // Nueva vista previa: A, B, D y el producto nuevo H. D sigue destildado y H aparece tildado.
    await screen.findByText('Garrapiñada');
    expect(rowCheckbox('Chicle importado')).not.toBeChecked();
    expect(rowCheckbox('Garrapiñada')).toBeChecked();
    expect(summary()).toHaveTextContent('Se van a cambiar 3 de 4 productos');
    expect(bodies).toHaveLength(1);

    // Al confirmar de nuevo va la huella nueva, un id nuevo y solo D destildado.
    await user.click(screen.getByRole('button', { name: 'Aplicar aumento a 3 productos' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Aplicar aumento' }),
    );
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ previewHash: 'b'.repeat(64), excludedProductIds: [54] });
    expect(bodies[1]?.clientRequestId).not.toBe(bodies[0]?.clientRequestId);
  });
});

describe('Aumento masivo: venta a pérdida', () => {
  const post = (bodies: Record<string, unknown>[]) => (init: RequestInit | undefined) => {
    bodies.push(JSON.parse(String(init?.body)));
    return { status: 201, body: { isReplay: false, bulkPriceUpdate: BULK_DETAIL } };
  };

  it('pide confirmar nombrando los productos a pérdida y manda confirmBelowCost', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(handlers([PREVIEW_PRICE_LOSS], { 'POST /api/bulk-price-updates': post(bodies) }));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    expect(summary()).toHaveTextContent('1 queda a pérdida');
    expect(screen.getByText('Gomitas').closest('li')).toHaveTextContent('A pérdida');

    await user.click(screen.getByRole('button', { name: 'Aplicar aumento a 2 productos' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('1 producto quedaría a pérdida');
    const list = within(dialog).getByRole('list', { name: 'Productos a pérdida' });
    expect(list).toHaveTextContent('Gomitas');
    expect(list).toHaveTextContent('Precio $ 1.100');
    expect(list).toHaveTextContent('Costo con IVA $ 1.210,00');
    expect(list).toHaveTextContent('Margen real -9,09 %');
    expect(bodies).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Aplicar igual, a pérdida' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ confirmBelowCost: true, excludedProductIds: [] });
  });

  it('si se destilda el que queda a pérdida, no pide confirmación ni la manda', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(handlers([PREVIEW_PRICE_LOSS], { 'POST /api/bulk-price-updates': post(bodies) }));
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    await user.click(rowCheckbox('Gomitas'));
    expect(summary()).not.toHaveTextContent('pérdida');
    await user.click(screen.getByRole('button', { name: 'Aplicar aumento a 1 producto' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).not.toHaveTextContent('pérdida');
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar aumento' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty('confirmBelowCost');
    expect(bodies[0]?.excludedProductIds).toEqual([57]);
  });

  it('si el servidor avisa pérdida (422 en lista), muestra la lista y deja confirmar', async () => {
    const bodies: Record<string, unknown>[] = [];
    mockApi(
      handlers([PREVIEW_COST], {
        'POST /api/bulk-price-updates': (init) => {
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
                        salePrice: '1100.00',
                        costPrice: '1210.00',
                        realMarginPercent: '-9.09',
                      },
                    ],
                  },
                },
              },
            };
          }
          return { status: 201, body: { isReplay: false, bulkPriceUpdate: BULK_DETAIL } };
        },
      }),
    );
    renderApp('/pricing/aumento-masivo');
    const user = userEvent.setup({ delay: null });
    await askPreview(user);
    await user.click(screen.getByRole('button', { name: 'Aplicar aumento a 4 productos' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Aplicar aumento' }),
    );
    const list = await screen.findByRole('list', { name: 'Productos a pérdida' });
    expect(list).toHaveTextContent('Gomitas');
    await user.click(screen.getByRole('button', { name: 'Aplicar igual, a pérdida' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ confirmBelowCost: true });
    expect(bodies[1]?.clientRequestId).toBe(bodies[0]?.clientRequestId);
  });
});

describe('Aumentos anteriores', () => {
  const LIST_ITEM = (({ items: _items, ...rest }) => rest)(BULK_DETAIL);

  it('lista con filtro, porcentaje, cantidad y sin tildar, y entra al detalle', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/bulk-price-updates': () => ({
        body: { items: [LIST_ITEM], page: 1, pageSize: 25, total: 1 },
      }),
      'GET /api/bulk-price-updates/7': () => ({ body: BULK_DETAIL }),
    });
    renderApp('/pricing/aumentos');
    const link = await screen.findByRole('link', { name: /Aumento n\.º 7/ });
    const row = link.closest('li')!;
    expect(row).toHaveTextContent('Distribuidora Sur');
    expect(row).toHaveTextContent('10 % el costo');
    expect(row).toHaveTextContent('3 cambiaron');
    expect(row).toHaveTextContent('1 sin tildar');
    expect(row).toHaveTextContent('Lucía Pérez');

    await userEvent.setup({ delay: null }).click(link);
    expect(await screen.findByRole('heading', { name: 'Aumento n.º 7' })).toBeInTheDocument();
    expect(screen.getByText('1 producto sin tildar no cambió.')).toBeInTheDocument();
    const item = screen.getByRole('link', { name: 'Chicle importado' }).closest('li')!;
    expect(item).toHaveTextContent('$ 1.000,00 → $ 1.100,00');
    expect(item).toHaveTextContent('$ 2.500');
    expect(item).toHaveTextContent('Quedó igual');
  });

  it('sin aumentos muestra el estado vacío', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/bulk-price-updates': () => ({
        body: { items: [], page: 1, pageSize: 25, total: 0 },
      }),
    });
    renderApp('/pricing/aumentos');
    expect(
      await screen.findByText('Todavía no se hizo ningún aumento masivo.'),
    ).toBeInTheDocument();
  });
});

describe('Permisos', () => {
  it('el empleado no ve el aumento masivo ni pide nada', async () => {
    const fetchMock = mockApi({ 'GET /api/auth/me': () => sessionReply('EMPLOYEE') });
    renderApp('/pricing/aumento-masivo');
    expect(
      await screen.findByRole('heading', { name: 'No tenés permiso para ver esta pantalla' }),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('bulk-price-updates'))).toBe(
      false,
    );
  });

  it('el encargado llega desde Precios', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/products': () => ({ body: { items: [], page: 1, pageSize: 25, total: 0 } }),
    });
    renderApp('/pricing');
    expect(await screen.findByRole('link', { name: 'Aumento masivo' })).toHaveAttribute(
      'href',
      '/pricing/aumento-masivo',
    );
    expect(screen.getByRole('link', { name: 'Aumentos anteriores' })).toHaveAttribute(
      'href',
      '/pricing/aumentos',
    );
  });
});
