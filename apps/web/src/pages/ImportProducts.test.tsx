// Etapa 8: importar productos desde Excel (plantilla, vista previa, confirmación y resultado).
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp, sessionReply, type MockHandler } from '../test/helpers';
import { PREVIEW, PREVIEW_LOSS, RESULT, xlsx } from '../test/importFixtures';

const PRODUCTS_API = {
  'GET /api/products': () => ({ body: { items: [], page: 1, pageSize: 25, total: 0 } }),
  'GET /api/categories': () => ({ body: { items: [] } }),
};

function setup(role: 'OWNER' | 'MANAGER' | 'EMPLOYEE', extra: Record<string, MockHandler> = {}) {
  return mockApi({
    'GET /api/auth/me': () => sessionReply(role),
    'POST /api/product-imports/preview': () => ({ body: PREVIEW }),
    ...PRODUCTS_API,
    ...extra,
  });
}

/** Las partes del multipart de un pedido. */
function formOf(fetchMock: ReturnType<typeof mockApi>, url: string) {
  const call = fetchMock.mock.calls.find(
    ([u, init]) => String(u) === url && init?.method === 'POST',
  );
  return call?.[1]?.body instanceof FormData ? call[1].body : null;
}
function payloadOf(fetchMock: ReturnType<typeof mockApi>) {
  const form = formOf(fetchMock, '/api/product-imports');
  return JSON.parse(String(form?.get('payload'))) as Record<string, unknown>;
}

async function chooseFile(user: ReturnType<typeof userEvent.setup>, file = xlsx()) {
  await user.upload(await screen.findByLabelText(/Elegir planilla de Excel/), file);
}

describe('Importar productos: quién entra', () => {
  it('el empleado no ve el botón en Productos y la ruta le dice que no tiene permiso', async () => {
    setup('EMPLOYEE');
    renderApp('/productos/importar');
    expect(await screen.findByText(/No tenés permiso/)).toBeInTheDocument();
  });

  it('el empleado no ve "Importar desde Excel" en Productos; el encargado sí', async () => {
    setup('EMPLOYEE');
    renderApp('/productos');
    await screen.findByRole('heading', { name: 'Productos' });
    expect(screen.queryByRole('link', { name: 'Importar desde Excel' })).not.toBeInTheDocument();
  });

  it('el encargado llega desde Productos', async () => {
    setup('MANAGER');
    renderApp('/productos');
    expect(await screen.findByRole('link', { name: 'Importar desde Excel' })).toHaveAttribute(
      'href',
      '/productos/importar',
    );
  });
});

describe('Importar productos: paso 1, archivo', () => {
  it('baja la plantilla', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const fetchMock = setup('MANAGER', {
      'GET /api/product-imports/template': () => ({
        body: {},
        headers: { 'Content-Disposition': 'attachment; filename="plantilla-productos.xlsx"' },
      }),
    });
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Descargar plantilla' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u]) => String(u) === '/api/product-imports/template'),
      ).toBe(true),
    );
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
  });

  it('rechaza un archivo que no es .xlsx sin llamar al servidor', async () => {
    const fetchMock = setup('MANAGER');
    renderApp('/productos/importar');
    const user = userEvent.setup({ applyAccept: false });
    await chooseFile(user, new File(['a,b'], 'lista.csv', { type: 'text/csv' }));
    expect(await screen.findByText(/Tiene que ser un archivo de Excel \.xlsx/)).toBeInTheDocument();
    expect(formOf(fetchMock, '/api/product-imports/preview')).toBeNull();
  });

  it('un error del servidor se explica con palabras simples', async () => {
    setup('MANAGER', {
      'POST /api/product-imports/preview': () => ({
        status: 422,
        body: {
          error: {
            code: 'IMPORT_TEMPLATE_MISMATCH',
            message: 'x',
            details: { expected: ['A'], found: ['Z'] },
          },
        },
      }),
    });
    renderApp('/productos/importar');
    await chooseFile(userEvent.setup());
    expect(
      await screen.findByText(/Los títulos de la fila 1 no son los de la plantilla/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Títulos que encontramos: Z/)).toBeInTheDocument();
  });
});

describe('Importar productos: paso 2, vista previa', () => {
  it('pide la vista previa al elegir el archivo y muestra el resumen', async () => {
    const fetchMock = setup('MANAGER');
    renderApp('/productos/importar');
    await chooseFile(userEvent.setup());
    expect(await screen.findByRole('heading', { name: 'Vista previa' })).toBeInTheDocument();
    expect(formOf(fetchMock, '/api/product-imports/preview')?.get('file')).toBeInstanceOf(File);
    const summary = screen.getByText(/Se van a crear/);
    expect(summary).toHaveTextContent(
      'Se van a crear 1 producto, cambiar 2, sin cambios 1, con errores 2.',
    );
  });

  it('destaca "1 producto baja de precio" y lo filtra, con el antes y el después en es-AR', async () => {
    setup('MANAGER');
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    expect(await screen.findByText('1 producto baja de precio')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver cuáles' }));
    const rows = screen.getByRole('list', { name: 'Filas de la planilla' });
    expect(rows.querySelectorAll('.imp-row')).toHaveLength(1);
    expect(rows).toHaveTextContent('Pan de campo');
    expect(rows).toHaveTextContent('$ 3.000,00');
    expect(rows).toHaveTextContent('$ 2.800,00');
    expect(rows).toHaveTextContent('baja');
    // Sin casilla para confirmar la baja.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    // Se encontró por nombre.
    expect(rows).toHaveTextContent('Encontrado por nombre');
  });

  it('los errores se listan con la columna y el mensaje, y avisan que esas filas no se importan', async () => {
    setup('MANAGER');
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    await screen.findByRole('heading', { name: 'Vista previa' });
    expect(screen.getByText(/Las filas con errores no se importan/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Con errores/ }));
    const rows = screen.getByRole('list', { name: 'Filas de la planilla' });
    expect(rows.querySelectorAll('.imp-row')).toHaveLength(2);
    expect(rows).toHaveTextContent(
      'Código de barras: Este producto está repetido en la planilla (filas 8 y 9)',
    );
    expect(rows).toHaveTextContent(
      'Precio de venta (con IVA): Para un producto nuevo hace falta el precio de venta.',
    );
    expect(rows.querySelector('[data-row-number="13"]')).not.toBeNull();
  });

  it('muestra el antes → después de cada campo que cambia, y el aviso del stock que se ignora', async () => {
    setup('MANAGER');
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    await screen.findByRole('heading', { name: 'Vista previa' });
    await user.click(screen.getByRole('radio', { name: /Cambian/ }));
    const row = screen
      .getByRole('list', { name: 'Filas de la planilla' })
      .querySelector('[data-row-number="2"]')!;
    expect(row).toHaveTextContent('Costo neto$ 800,00→$ 850,00');
    expect(row).toHaveTextContent('Precio$ 1.450,00→$ 1.500,00');
    expect(row).toHaveTextContent('el stock no cambia');
  });

  it('la categoría nueva pide margen, con la ayuda del encargado, y no deja importar sin él', async () => {
    const fetchMock = setup('MANAGER');
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    await screen.findByRole('heading', { name: 'Vista previa' });
    expect(
      screen.getByText(/Es el margen inicial de la categoría; después solo lo cambia el dueño/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Quesos — fila 6/)).toBeInTheDocument();
    expect(screen.getByText('Quesos › Cremosos (en categoría nueva)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Importar 3 productos' }));
    expect(await screen.findByText('Escribí el margen de esta categoría.')).toBeInTheDocument();
    expect(formOf(fetchMock, '/api/product-imports')).toBeNull();

    await user.type(screen.getByLabelText(/Quesos — fila 6/), 'mucho');
    await user.click(screen.getByRole('button', { name: 'Importar 3 productos' }));
    expect(await screen.findByText(/escribí solo números/i)).toBeInTheDocument();
    expect(formOf(fetchMock, '/api/product-imports')).toBeNull();
  });
});

describe('Importar productos: confirmar y resultado', () => {
  it('manda solo archivo, huella, márgenes e id (nunca valores de productos) y muestra el resultado', async () => {
    const fetchMock = setup('OWNER', {
      'POST /api/product-imports': () => ({ status: 201, body: RESULT }),
    });
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    await screen.findByRole('heading', { name: 'Vista previa' });
    expect(screen.getByText(/Lo podés cambiar después en Categorías/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Quesos — fila 6/), '40,5');
    await user.click(screen.getByRole('button', { name: 'Importar 3 productos' }));

    expect(await screen.findByRole('heading', { name: 'Importación lista' })).toBeInTheDocument();
    const payload = payloadOf(fetchMock);
    expect(payload).toEqual({
      previewHash: 'a'.repeat(64),
      clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      newCategoryMargins: [{ name: 'Quesos', marginPercent: '40.5' }],
    });
    expect(formOf(fetchMock, '/api/product-imports')?.get('file')).toBeInstanceOf(File);

    expect(screen.getByText(/Se creó/)).toHaveTextContent('Se creó 1 producto y se cambiaron 2.');
    expect(screen.getByText('Categoría nueva: Quesos (margen 40.50 %).')).toBeInTheDocument();
    expect(screen.getByText('2 filas no se importaron')).toBeInTheDocument();
    expect(screen.getByText(/Fila 8 · Turrón Misky/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver los productos' })).toHaveAttribute(
      'href',
      '/productos',
    );
  });

  it('con filas a pérdida pide la casilla y manda confirmBelowCost', async () => {
    const fetchMock = setup('MANAGER', {
      'POST /api/product-imports/preview': () => ({ body: PREVIEW_LOSS }),
      'POST /api/product-imports': () => ({ status: 201, body: RESULT }),
    });
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    await screen.findByText('1 producto queda a pérdida');
    expect(screen.getByRole('list', { name: 'Productos a pérdida' })).toHaveTextContent(
      'Fila 17 · Maní salado',
    );
    const button = screen.getByRole('button', { name: 'Importar 1 producto' });
    expect(button).toBeDisabled();
    await user.click(
      screen.getByRole('checkbox', { name: 'Confirmo los precios por debajo del costo' }),
    );
    expect(button).toBeEnabled();
    await user.click(button);
    await screen.findByRole('heading', { name: 'Importación lista' });
    expect(payloadOf(fetchMock)).toMatchObject({ confirmBelowCost: true, newCategoryMargins: [] });
  });

  it('IMPORT_PREVIEW_OUTDATED: avisa y vuelve a pedir la vista previa con el mismo archivo', async () => {
    let previews = 0;
    const fetchMock = setup('OWNER', {
      'POST /api/product-imports/preview': () => {
        previews += 1;
        return { body: PREVIEW_LOSS };
      },
      'POST /api/product-imports': () => ({
        status: 409,
        body: { error: { code: 'IMPORT_PREVIEW_OUTDATED', message: 'Cambió.' } },
      }),
    });
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    await screen.findByText('1 producto queda a pérdida');
    await user.click(screen.getByRole('checkbox', { name: /Confirmo/ }));
    await user.click(screen.getByRole('button', { name: 'Importar 1 producto' }));
    expect(
      await screen.findByText('Algo cambió desde la vista previa. La volvemos a calcular.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(previews).toBe(2));
    const previewFiles = fetchMock.mock.calls
      .filter(([u]) => String(u) === '/api/product-imports/preview')
      .map(([, init]) => (init?.body as FormData).get('file') as File);
    expect(previewFiles[1]?.name).toBe('productos.xlsx');
    expect(await screen.findByRole('heading', { name: 'Vista previa' })).toBeInTheDocument();
  });

  it('si falla un pedido, el reintento usa el mismo clientRequestId', async () => {
    let attempts = 0;
    const fetchMock = setup('OWNER', {
      'POST /api/product-imports/preview': () => ({ body: PREVIEW_LOSS }),
      'POST /api/product-imports': () => {
        attempts += 1;
        return attempts === 1
          ? {
              status: 503,
              body: {
                error: {
                  code: 'SERVER_BUSY',
                  message: 'Ocupado.',
                  details: { retryAfterSeconds: 5 },
                },
              },
            }
          : { status: 200, body: { ...RESULT, isReplay: true } };
      },
    });
    renderApp('/productos/importar');
    const user = userEvent.setup();
    await chooseFile(user);
    await screen.findByText('1 producto queda a pérdida');
    await user.click(screen.getByRole('checkbox', { name: /Confirmo/ }));
    await user.click(screen.getByRole('button', { name: 'Importar 1 producto' }));
    expect(await screen.findByText('No se pudo importar')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Importar 1 producto' }));
    expect(
      await screen.findByRole('heading', { name: 'Esta planilla ya estaba importada' }),
    ).toBeInTheDocument();
    const ids = fetchMock.mock.calls
      .filter(([u, init]) => String(u) === '/api/product-imports' && init?.method === 'POST')
      .map(
        ([, init]) =>
          JSON.parse(String((init?.body as FormData).get('payload'))).clientRequestId as string,
      );
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });
});
