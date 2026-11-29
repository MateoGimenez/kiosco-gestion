// Historial de precios en la ficha del producto (etapa 6, PRE-06): origen con link, quién, cuándo y qué cambió.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PRODUCT_PUBLIC, PRODUCT_WITH_COST } from '../../test/catalogFixtures';
import { mockApi, renderApp, sessionReply } from '../../test/helpers';
import { HISTORY_ITEMS } from '../../test/pricingFixtures';

describe('Historial de precios', () => {
  it('el encargado ve origen, quién, fecha y solo resalta lo que cambió', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/products/51': () => ({ body: PRODUCT_PUBLIC }),
      'GET /api/products/51/price-changes': () => ({
        body: { items: HISTORY_ITEMS, page: 1, pageSize: 10, total: 3 },
      }),
    });
    renderApp('/productos/51');
    const list = await screen.findByRole('list', { name: 'Cambios de precio' });

    const bulk = screen.getByRole('link', { name: 'Aumento n.º 7 (+10 % sobre el costo)' });
    expect(bulk).toHaveAttribute('href', '/pricing/aumentos/7');
    const bulkRow = bulk.closest('li')!;
    expect(bulkRow).toHaveTextContent('Lucía Pérez');
    expect(bulkRow).toHaveTextContent('28/11/2026, 10:00');
    expect(bulkRow).toHaveTextContent('$ 1.000,00→ cambió a $ 1.100,00');
    expect(bulkRow).toHaveTextContent('$ 1.210,00→ cambió a $ 1.331,00');
    expect(bulkRow).toHaveTextContent('$ 1.900→ cambió a $ 2.000');
    // El margen no cambió: sin flecha y atenuado.
    expect(bulkRow).toHaveTextContent('El de su subcategoría o categoría');
    expect(bulkRow.textContent).not.toMatch(/categoría→ cambió/);

    const purchase = screen.getByRole('link', { name: 'Compra n.º 21 · Distribuidora Sur' });
    expect(purchase).toHaveAttribute('href', '/compras/21');
    // Compra que solo cambió el costo: el precio no lleva flecha.
    expect(purchase.closest('li')).toHaveTextContent('$ 900,00→ cambió a $ 1.000,00');
    expect(purchase.closest('li')!.textContent).not.toMatch(/\$ 1\.900 → cambió/);

    const manual = screen.getByText('A mano').closest('li')!;
    expect(manual).toHaveTextContent('Pedro Gómez');
    expect(manual).toHaveTextContent('$ 1.820→ cambió a $ 1.900');
    expect(manual).toHaveTextContent('El de su subcategoría o categoría→ cambió a 45 %');
    expect(list.querySelectorAll('.hist__same').length).toBeGreaterThan(0);

    const historyCall = fetchMock.mock.calls.find(([u]) => String(u).includes('price-changes'));
    expect(String(historyCall?.[0])).toBe('/api/products/51/price-changes?page=1&pageSize=10');
  });

  it('pagina el historial', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/products/51': () => ({ body: PRODUCT_WITH_COST }),
      'GET /api/products/51/price-changes': () => ({
        body: { items: HISTORY_ITEMS, page: 1, pageSize: 10, total: 25 },
      }),
    });
    renderApp('/productos/51');
    await screen.findByRole('list', { name: 'Cambios de precio' });
    expect(screen.getByText('Mostrando 1 a 10 de 25')).toBeInTheDocument();
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u]) => String(u) === '/api/products/51/price-changes?page=2&pageSize=10',
        ),
      ).toBe(true),
    );
  });

  it('sin cambios muestra el estado vacío y con un error deja reintentar', async () => {
    let fail = true;
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/products/51': () => ({ body: PRODUCT_PUBLIC }),
      'GET /api/products/51/price-changes': () =>
        fail
          ? { status: 500, body: { error: { code: 'INTERNAL', message: 'Falló.' } } }
          : { body: { items: [], page: 1, pageSize: 10, total: 0 } },
    });
    renderApp('/productos/51');
    expect(await screen.findByText('No se pudo cargar el historial')).toBeInTheDocument();
    fail = false;
    await userEvent
      .setup({ delay: null })
      .click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Todavía no hay cambios de precio.')).toBeInTheDocument();
  });

  it('el empleado no ve el historial ni lo pide', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => sessionReply('EMPLOYEE'),
      'GET /api/products/51': () => ({ body: PRODUCT_PUBLIC }),
    });
    renderApp('/productos/51');
    await screen.findByRole('heading', { name: PRODUCT_PUBLIC.name });
    expect(screen.queryByRole('heading', { name: 'Historial de precios' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('price-changes'))).toBe(false);
  });
});
