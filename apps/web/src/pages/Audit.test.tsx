// Etapa 8: visor de auditoría (solo el dueño), filtros en la URL y detalle.
import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderApp, sessionReply } from '../test/helpers';

const ITEM = {
  id: 91,
  createdAt: '2026-12-02T04:30:00.000Z',
  action: 'SALE_VOID',
  entityType: 'Sale',
  entityId: '1532',
  channel: 'LOCAL',
  ipAddress: '192.168.1.20',
  user: { id: 3, username: 'lucia', fullName: 'Lucía Pérez', isActive: true },
  hasDetails: true,
};
const DENIED = {
  id: 92,
  createdAt: '2026-12-03T14:00:00.000Z',
  action: 'ACCESS_DENIED',
  entityType: 'Route',
  entityId: '/api/users',
  channel: 'REMOTE',
  ipAddress: '181.0.0.9',
  user: null,
  hasDetails: false,
};
const USERS = {
  items: [
    { id: 1, username: 'dueno', fullName: 'Dueño', role: 'OWNER', isActive: true },
    { id: 3, username: 'lucia', fullName: 'Lucía Pérez', role: 'EMPLOYEE', isActive: true },
    { id: 4, username: 'viejo', fullName: 'Pedro Viejo', role: 'EMPLOYEE', isActive: false },
  ],
};

function lastAuditUrl(fetchMock: ReturnType<typeof mockApi>): URL {
  const calls = fetchMock.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.startsWith('/api/audit-logs?'));
  return new URL(calls[calls.length - 1] ?? '', 'http://x');
}

function setup(items = [ITEM, DENIED]) {
  return mockApi({
    'GET /api/auth/me': () => sessionReply('OWNER'),
    'GET /api/users': () => ({ body: USERS }),
    'GET /api/audit-logs': () => ({ body: { items, page: 1, pageSize: 50, total: items.length } }),
    'GET /api/audit-logs/91': () => ({
      body: {
        ...ITEM,
        details: {
          reason: 'Error de carga',
          before: { total: '1500.00', status: 'OK' },
          after: { total: '0.00', status: 'VOIDED' },
          previewHash: 'abc',
        },
      },
    }),
  });
}

describe('Auditoría: quién la ve', () => {
  for (const role of ['EMPLOYEE', 'MANAGER'] as const) {
    it(`${role}: no ve el menú y la ruta directa dice que no tiene permiso`, async () => {
      mockApi({
        'GET /api/auth/me': () => sessionReply(role),
        'GET /api/backups/status': () => ({ body: {} }),
      });
      renderApp('/auditoria');
      expect(await screen.findByText(/No tenés permiso/)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Auditoría' })).not.toBeInTheDocument();
    });
  }

  it('el dueño ve el menú y la lista', async () => {
    setup();
    renderApp('/auditoria');
    await userEvent
      .setup({ delay: null })
      .click(await screen.findByRole('button', { name: /Sistema/ }));
    expect(await screen.findByRole('link', { name: 'Auditoría' })).toBeInTheDocument();
    // La acción sale en el filtro y en la fila de la lista.
    await waitFor(() =>
      expect(screen.getAllByText('Anulación de venta').length).toBeGreaterThanOrEqual(2),
    );
  });
});

describe('Auditoría: lista y filtros', () => {
  it('por defecto pide los últimos 7 días y muestra persona, acción, registro y puerta en español', async () => {
    const fetchMock = setup();
    renderApp('/auditoria');
    const list = await screen.findByRole('list', { name: 'Registros de auditoría' });
    const first = within(list).getAllByRole('listitem')[0]!;
    expect(first).toHaveTextContent('Lucía Pérez');
    expect(first).toHaveTextContent('Venta 1532');
    expect(first).toHaveTextContent('Local');
    expect(first).toHaveTextContent('02/12/2026, 01:30');
    // Acceso rechazado: resaltado con texto, y sin persona.
    const denied = within(list).getAllByRole('listitem')[1]!;
    expect(denied).toHaveTextContent('Rechazado');
    expect(denied).toHaveTextContent('Sin sesión');
    const url = lastAuditUrl(fetchMock);
    expect(url.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(url.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(url.searchParams.get('pageSize')).toBe('50');
  });

  it('los filtros quedan en la URL y se mandan a la API', async () => {
    const fetchMock = setup();
    const { router } = renderApp('/auditoria');
    const user = userEvent.setup();
    await screen.findByText('Anulación de venta');

    await user.selectOptions(screen.getByLabelText('Tipo de acción'), 'SALE_VOID');
    await user.selectOptions(screen.getByLabelText('Puerta'), 'REMOTE');
    await user.selectOptions(screen.getByLabelText('Persona'), '3');
    await waitFor(() => expect(router.state.location.search).toContain('action=SALE_VOID'));
    expect(router.state.location.search).toContain('channel=REMOTE');
    expect(router.state.location.search).toContain('userId=3');
    await waitFor(() => {
      const url = lastAuditUrl(fetchMock);
      expect(url.searchParams.get('action')).toBe('SALE_VOID');
      expect(url.searchParams.get('channel')).toBe('REMOTE');
      expect(url.searchParams.get('userId')).toBe('3');
    });
  });

  it('el desplegable de acciones está agrupado y los usuarios desactivados van al final', async () => {
    setup();
    renderApp('/auditoria');
    const select = await screen.findByLabelText('Tipo de acción');
    const groups = Array.from(select.querySelectorAll('optgroup')).map((g) => g.label);
    expect(groups[0]).toBe('Ventas');
    expect(groups).toContain('Reportes e importaciones');
    const persons = await screen.findByLabelText('Persona');
    await waitFor(() => expect(within(persons).getAllByRole('option')).toHaveLength(4));
    const options = within(persons).getAllByRole('option');
    expect(options[options.length - 1]).toHaveTextContent('Pedro Viejo (desactivado)');
  });

  it('al abrir con filtros en la URL, los conserva (volver atrás o recargar)', async () => {
    const fetchMock = setup();
    renderApp('/auditoria?from=2026-12-01&to=2026-12-03&action=LOGIN&channel=LOCAL');
    await screen.findByText('Anulación de venta');
    const url = lastAuditUrl(fetchMock);
    expect(url.searchParams.get('from')).toBe('2026-12-01');
    expect(url.searchParams.get('to')).toBe('2026-12-03');
    expect(url.searchParams.get('action')).toBe('LOGIN');
    expect(screen.getByLabelText('Desde')).toHaveValue('2026-12-01');
    expect(screen.getByLabelText('Puerta')).toHaveValue('LOCAL');
  });

  it('buscar "Venta 1532" pasa las fechas a "Todas las fechas" y muestra el historial', async () => {
    const fetchMock = setup();
    const { router } = renderApp('/auditoria');
    const user = userEvent.setup();
    await screen.findByText('Anulación de venta');

    await user.selectOptions(screen.getByLabelText('Buscar un registro'), 'Sale');
    await user.type(screen.getByLabelText('Número'), '1532');
    await user.click(screen.getByRole('button', { name: 'Buscar' }));

    expect(
      await screen.findByRole('heading', { name: 'Historial de la venta 1532' }),
    ).toBeInTheDocument();
    expect(router.state.location.search).toContain('entityType=Sale');
    expect(router.state.location.search).toContain('entityId=1532');
    expect(router.state.location.search).toContain('dates=all');
    expect(router.state.location.search).not.toContain('from=');
    await waitFor(() => {
      const url = lastAuditUrl(fetchMock);
      expect(url.searchParams.get('entityType')).toBe('Sale');
      expect(url.searchParams.get('entityId')).toBe('1532');
      expect(url.searchParams.has('from')).toBe(false);
      expect(url.searchParams.has('to')).toBe(false);
    });
    expect(screen.getByText(/^Todas las fechas ·/)).toBeInTheDocument();

    // Las fechas se pueden volver a poner.
    await user.click(screen.getByRole('button', { name: 'Últimos 7 días' }));
    await waitFor(() => expect(router.state.location.search).toContain('from='));
    expect(router.state.location.search).not.toContain('dates=all');
  });

  it('"Limpiar filtros" vuelve a los últimos 7 días', async () => {
    const fetchMock = setup();
    const { router } = renderApp('/auditoria?dates=all&action=LOGIN&channel=REMOTE');
    const user = userEvent.setup();
    await screen.findByText('Anulación de venta');
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() => expect(lastAuditUrl(fetchMock).searchParams.has('from')).toBe(true));
    expect(lastAuditUrl(fetchMock).searchParams.has('action')).toBe(false);
  });

  it('"Limpiar filtros" y enseguida otro filtro: solo queda el nuevo', async () => {
    const fetchMock = setup();
    const { router } = renderApp('/auditoria?dates=all&action=LOGIN&channel=REMOTE');
    await screen.findByText('Anulación de venta');
    // Los dos cambios en el mismo instante, sin dejar que se dibuje la pantalla entre uno y otro.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
      fireEvent.change(screen.getByLabelText('Puerta'), { target: { value: 'LOCAL' } });
    });
    await waitFor(() => expect(router.state.location.search).toBe('?channel=LOCAL'));
    await waitFor(() => {
      const url = lastAuditUrl(fetchMock);
      expect(url.searchParams.get('channel')).toBe('LOCAL');
      expect(url.searchParams.has('action')).toBe(false);
    });
  });

  it('un rango invertido se marca sin llamar al servidor', async () => {
    const fetchMock = setup();
    renderApp('/auditoria?from=2026-12-01&to=2026-12-03');
    await screen.findByText('Anulación de venta');
    const user = userEvent.setup();
    const calls = () =>
      fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/audit-logs?')).length;
    const before = calls();
    const to = screen.getByLabelText('Hasta');
    await user.clear(to);
    await user.type(to, '2026-11-01');
    expect(
      await screen.findByText('La fecha final no puede ser anterior a la inicial.'),
    ).toBeInTheDocument();
    expect(calls()).toBe(before);
  });

  it('sin resultados: "No hay registros con estos filtros"', async () => {
    setup([]);
    renderApp('/auditoria');
    expect(await screen.findByText('No hay registros con estos filtros')).toBeInTheDocument();
  });

  it('error de carga con "Reintentar"', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/users': () => ({ body: USERS }),
      'GET /api/audit-logs': () => ({
        status: 503,
        body: { error: { code: 'REPORT_TIMEOUT', message: 'Tardó demasiado.' } },
      }),
    });
    renderApp('/auditoria');
    expect(await screen.findByText('No se pudo cargar la auditoría')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });
});

describe('Auditoría: detalle', () => {
  it('muestra "Campo: antes → después" con dinero en es-AR y los datos técnicos plegados', async () => {
    setup();
    renderApp('/auditoria/91');
    expect(await screen.findByRole('heading', { name: 'Anulación de venta' })).toBeInTheDocument();
    const changes = screen.getByRole('region', { name: 'Qué cambió' });
    expect(changes).toHaveTextContent('Total: $ 1.500,00 → $ 0,00');
    expect(changes).toHaveTextContent('status: OK → VOIDED');
    expect(screen.getByText('Error de carga')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Venta 1532' })).toHaveAttribute(
      'href',
      '/ventas/1532',
    );
    const tech = screen.getByText('Ver datos técnicos').closest('details')!;
    expect(tech).not.toHaveAttribute('open');
  });
});
