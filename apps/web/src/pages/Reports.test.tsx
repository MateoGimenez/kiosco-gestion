// Pantallas de reportes de la etapa 7 (API simulada con los datos de docs/api/reportes.md, sección 9).
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_REPORT_RANGE_DAYS } from '@kiosco/shared';
import { fileNameFromDisposition } from '../lib/api';
import { addDays, shortcutRange } from '../lib/reports/range';
import { mockApi, renderApp, sessionReply, type MockHandler } from '../test/helpers';
import {
  CASH_DIFFERENCES,
  CATEGORIES_LIST,
  CURRENT_CASH,
  DEBT_PAST,
  DEBT_TODAY,
  IDLE,
  MISC,
  PROFIT,
  SALES,
  STOCK,
  TOP_BY_AMOUNT,
  TOP_BY_QUANTITY,
} from '../test/reportsFixtures';

type Role = 'OWNER' | 'MANAGER' | 'EMPLOYEE';

function handlers(role: Role, extra: Record<string, MockHandler> = {}) {
  return {
    'GET /api/auth/me': () => sessionReply(role),
    'GET /api/cash-sessions/current': () => CURRENT_CASH,
    'GET /api/categories': () => ({ body: CATEGORIES_LIST }),
    'GET /api/suppliers': () => ({ body: { items: [], page: 1, pageSize: 200, total: 0 } }),
    ...extra,
  };
}

/** Pedidos de los filtros de la pantalla (sin los de apoyo que piden una sola fila). */
function mainCalls(fetchMock: ReturnType<typeof mockApi>, path: string): string[] {
  return calls(fetchMock, path).filter((url) => !url.includes('pageSize=1'));
}

/** Pedidos hechos a una ruta, como URL completa (con la query). */
function calls(fetchMock: ReturnType<typeof mockApi>, path: string): string[] {
  return fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith(path));
}

describe('Menú y permisos', () => {
  it('el encargado ve los reportes menos Ganancia y Stock valorizado', async () => {
    mockApi(handlers('MANAGER'));
    renderApp('/reportes');
    await screen.findByRole('heading', { name: 'Reportes' });
    const menu = within(screen.getByRole('main'));
    for (const name of [
      /^VentasLo vendido/,
      /^Más vendidos/,
      /^Sin movimiento/,
      /Diferencias de caja/,
    ]) {
      expect(menu.getByRole('link', { name })).toBeInTheDocument();
    }
    expect(menu.getByRole('link', { name: /Deuda con proveedores/ })).toBeInTheDocument();
    expect(menu.getByRole('link', { name: /Para reponer/ })).toHaveAttribute('href', '/reponer');
    expect(menu.queryByRole('link', { name: /Ganancia/ })).not.toBeInTheDocument();
    expect(menu.queryByRole('link', { name: /Stock valorizado/ })).not.toBeInTheDocument();
  });

  it('el dueño ve también Ganancia y Stock valorizado', async () => {
    mockApi(handlers('OWNER'));
    renderApp('/reportes');
    expect(await screen.findByRole('link', { name: /Ganancia/ })).toHaveAttribute(
      'href',
      '/reportes/ganancia',
    );
    expect(screen.getByRole('link', { name: /Stock valorizado/ })).toBeInTheDocument();
  });

  it('el menú principal tiene "Reportes" para el encargado y no para el empleado', async () => {
    mockApi(handlers('MANAGER'));
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Principal' });
    expect(within(nav).getByRole('link', { name: 'Reportes' })).toBeInTheDocument();
  });

  it('el empleado no ve el menú ni abre los reportes', async () => {
    mockApi(handlers('EMPLOYEE'));
    renderApp('/reportes/ventas');
    expect(await screen.findByText('No tenés permiso para ver esta pantalla')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Reportes' })).not.toBeInTheDocument();
  });

  it.each(['/reportes/ganancia', '/reportes/stock-valorizado'])(
    'la ruta %s no abre para el encargado y no pide nada',
    async (path) => {
      const fetchMock = mockApi(handlers('MANAGER'));
      renderApp(path);
      expect(
        await screen.findByText('No tenés permiso para ver esta pantalla'),
      ).toBeInTheDocument();
      expect(calls(fetchMock, '/api/reports')).toHaveLength(0);
    },
  );
});

describe('Filtro de días de trabajo', () => {
  it('pide hoy por defecto y avisa antes de pedir un rango de más de 366 días', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', { 'GET /api/reports/sales': () => ({ body: SALES }) }),
    );
    renderApp('/reportes/ventas');
    await screen.findByLabelText('Totales del rango');
    expect(calls(fetchMock, '/api/reports/sales')[0]).toBe(
      '/api/reports/sales?from=2026-11-03&to=2026-11-03',
    );
    expect(screen.getByText('Cada día de trabajo empieza a las 06:00.')).toBeInTheDocument();

    const before = calls(fetchMock, '/api/reports/sales').length;
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2025-01-01' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `El rango puede ser de hasta ${MAX_REPORT_RANGE_DAYS} días. Elegí fechas más cercanas o exportá por partes.`,
    );
    // Nada se pidió con el rango largo, y exportar queda apagado.
    expect(calls(fetchMock, '/api/reports/sales')).toHaveLength(before);
    expect(screen.getByRole('button', { name: 'Exportar a Excel' })).toBeDisabled();
  });

  it('"desde" posterior a "hasta" se marca y los atajos arman el rango', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', { 'GET /api/reports/sales': () => ({ body: SALES }) }),
    );
    renderApp('/reportes/ventas');
    const user = userEvent.setup({ delay: null });
    await screen.findByLabelText('Totales del rango');
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-11-10' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La fecha final no puede ser anterior a la inicial.',
    );

    await user.click(screen.getByRole('button', { name: 'Este mes' }));
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/sales').at(-1)).toBe(
        '/api/reports/sales?from=2026-11-01&to=2026-11-03',
      ),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ayer' }));
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/sales').at(-1)).toBe(
        '/api/reports/sales?from=2026-11-02&to=2026-11-02',
      ),
    );
  });

  it('los atajos (lunes a hoy, mes anterior)', () => {
    // 2026-11-03 es martes.
    expect(shortcutRange('week', '2026-11-03')).toEqual({ from: '2026-11-02', to: '2026-11-03' });
    expect(shortcutRange('week', '2026-11-08')).toEqual({ from: '2026-11-02', to: '2026-11-08' });
    expect(shortcutRange('previousMonth', '2026-01-15')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(shortcutRange('yesterday', '2026-03-01')).toEqual({
      from: '2026-02-28',
      to: '2026-02-28',
    });
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('Ventas', () => {
  it('muestra vendido, recargo aparte y cobrado, anuladas aparte y las secciones', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', { 'GET /api/reports/sales': () => ({ body: SALES }) }),
    );
    renderApp('/reportes/ventas');
    const totals = await screen.findByRole('list', { hidden: true, name: '' }).catch(() => null);
    expect(totals).toBeNull();
    const strip = await screen.findByLabelText('Totales del rango');
    expect(strip).toHaveTextContent('Vendido$ 10.912');
    expect(strip).toHaveTextContent('Recargo de crédito$ 242');
    expect(strip).toHaveTextContent('Cobrado$ 11.154');
    expect(strip).toHaveTextContent('Ventas4');
    expect(screen.getByText(/Anuladas: 1 venta por \$ 2\.420 \(no suman\)/)).toBeInTheDocument();

    // Por día: la venta de las 02:30 del martes cuenta en el lunes (2 filas y el total).
    const byDay = screen.getByRole('table', { name: 'Ventas por día de trabajo' });
    expect(within(byDay).getByText('02/11/2026')).toBeInTheDocument();
    expect(within(byDay).getByText('$ 7.887')).toBeInTheDocument();
    expect(within(byDay).getAllByText('$ 11.154')).toHaveLength(1); // el total del rango, no de una fila

    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: 'Por caja' }));
    const byCash = screen.getByRole('table', { name: 'Ventas por caja' });
    expect(within(byCash).getByRole('link', { name: /02\/11\/2026 · Mañana/ })).toHaveAttribute(
      'href',
      '/caja/1',
    );
    await user.click(screen.getByRole('button', { name: 'Por medio de pago' }));
    const byMethod = screen.getByRole('table', { name: 'Ventas por medio de pago' });
    expect(within(byMethod).getByText('$ 2.662')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Turno'), 'NIGHT');
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/sales').at(-1)).toContain('shift=NIGHT'),
    );
  });

  it('sin ventas: estado vacío; con error: mensaje y reintento', async () => {
    let fail = true;
    mockApi(
      handlers('MANAGER', {
        'GET /api/reports/sales': () =>
          fail
            ? {
                status: 503,
                body: {
                  error: {
                    code: 'REPORT_TIMEOUT',
                    message: 'El reporte tardó demasiado. Probá con un rango más corto.',
                  },
                },
              }
            : {
                body: {
                  ...SALES,
                  totals: { ...SALES.totals, salesCount: 0, amountDue: '0.00', total: '0.00' },
                  byDay: [],
                },
              },
      }),
    );
    renderApp('/reportes/ventas');
    expect(await screen.findByText('No se pudo armar el reporte')).toBeInTheDocument();
    expect(screen.getByText(/tardó demasiado/)).toBeInTheDocument();
    fail = false;
    await userEvent
      .setup({ delay: null })
      .click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('No hubo ventas en estas fechas')).toBeInTheDocument();
  });
});

describe('Más vendidos', () => {
  it('ordena por importe de entrada y se puede ordenar por cantidad; Varios va aparte', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', {
        'GET /api/reports/top-products': () => ({
          body: calls(fetchMock, '/api/reports/top-products').some((u) =>
            u.includes('sortBy=quantity'),
          )
            ? TOP_BY_QUANTITY
            : TOP_BY_AMOUNT,
        }),
      }),
    );
    renderApp('/reportes/mas-vendidos');
    const table = await screen.findByRole('table', { name: 'Productos más vendidos' });
    expect(screen.getByLabelText('Ordenar por')).toHaveValue('amount');
    expect(calls(fetchMock, '/api/reports/top-products')[0]).toContain('sortBy=amount');
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('1. Gaseosa 500 ml');
    expect(rows[2]).toHaveTextContent('0,500 kg');
    expect(rows[2]).toHaveTextContent('$ 3.315');
    expect(screen.getByText(/Varios \(aparte\): 1 venta por \$ 700/)).toBeInTheDocument();
    expect(screen.getByLabelText('Totales del rango')).toHaveTextContent('$ 10.212');

    await userEvent
      .setup({ delay: null })
      .selectOptions(screen.getByLabelText('Ordenar por'), 'quantity');
    await waitFor(() =>
      expect(within(screen.getByRole('table')).getAllByRole('row')[2]).toHaveTextContent(
        'Alfajor triple',
      ),
    );
    expect(calls(fetchMock, '/api/reports/top-products').at(-1)).toContain('sortBy=quantity');
    expect(calls(fetchMock, '/api/reports/top-products').at(-1)).toContain('page=1');
  });

  it('la subcategoría solo ofrece las de la categoría elegida', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', { 'GET /api/reports/top-products': () => ({ body: TOP_BY_AMOUNT }) }),
    );
    renderApp('/reportes/mas-vendidos');
    const user = userEvent.setup({ delay: null });
    await screen.findByRole('table');
    const sub = screen.getByLabelText('Subcategoría');
    expect(sub).toBeDisabled();
    await user.selectOptions(await screen.findByLabelText('Categoría'), '2');
    expect(within(sub).queryByRole('option', { name: 'Fiambres' })).not.toBeInTheDocument();
    await user.selectOptions(sub, '21');
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/top-products').at(-1)).toContain(
        'categoryId=2&subcategoryId=21',
      ),
    );
  });
});

describe('Sin movimiento', () => {
  it('lista con "Nunca" y pide los desactivados al tildar la casilla', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', { 'GET /api/reports/idle-products': () => ({ body: IDLE }) }),
    );
    renderApp('/reportes/sin-movimiento');
    const table = await screen.findByRole('table', { name: 'Productos sin movimiento' });
    expect(
      screen.getByText(/no se vendieron entre el 03\/11\/2026 y el 03\/11\/2026/),
    ).toBeInTheDocument();
    expect(within(table).getByText('Nunca')).toBeInTheDocument();
    expect(within(table).getByText('30/10/2026')).toBeInTheDocument();
    expect(within(table).getByText('Sin proveedor habitual')).toBeInTheDocument();
    await userEvent.setup({ delay: null }).click(screen.getByLabelText('Incluir desactivados'));
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/idle-products').at(-1)).toContain(
        'includeInactive=true',
      ),
    );
  });
});

describe('Ganancia (solo dueño)', () => {
  it('muestra los totales, lo que no suma y despliega las subcategorías', async () => {
    mockApi(handlers('OWNER', { 'GET /api/reports/profit': () => ({ body: PROFIT }) }));
    renderApp('/reportes/ganancia');
    const strip = await screen.findByLabelText('Totales del rango');
    expect(strip).toHaveTextContent('Venta neta$ 8.700,00');
    expect(strip).toHaveTextContent('Costo$ 6.400,00');
    expect(strip).toHaveTextContent('Ganancia$ 2.300,00');
    expect(strip).toHaveTextContent('Margen sobre el costo35,94 %');
    expect(
      screen.getByText(/Recargo de crédito \$ 242 \(no suma a la ganancia\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Varios: 1 venta por \$ 700 \(no entran en la ganancia\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sin costo cargado/)).not.toBeInTheDocument();

    const user = userEvent.setup({ delay: null });
    const byCategory = screen.getByRole('table', { name: 'Ganancia por categoría y subcategoría' });
    expect(within(byCategory).queryByText('Fiambres')).not.toBeInTheDocument();
    await user.click(within(byCategory).getByRole('button', { name: /Almacén/ }));
    expect(within(byCategory).getByText('Fiambres')).toBeInTheDocument();
    const byDay = screen.getByRole('table', { name: 'Ganancia por día' });
    expect(within(byDay).getByText('42,86 %')).toBeInTheDocument();
  });

  it('avisa de las líneas sin costo y marca la ganancia negativa con signo', async () => {
    mockApi(
      handlers('OWNER', {
        'GET /api/reports/profit': () => ({
          body: {
            ...PROFIT,
            totals: { ...PROFIT.totals, profit: '-120.50', markupPercent: '-17.36' },
            withoutCost: { lineCount: 2, netSales: '1500.00' },
          },
        }),
      }),
    );
    renderApp('/reportes/ganancia');
    expect(
      await screen.findByText(
        /2 líneas de productos sin costo cargado: la ganancia está inflada en \$ 1\.500,00/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Totales del rango')).toHaveTextContent('Ganancia-$ 120,50');
  });
});

describe('Stock valorizado (solo dueño)', () => {
  it('total, avisos, link al stock negativo y búsqueda', async () => {
    const fetchMock = mockApi(
      handlers('OWNER', { 'GET /api/reports/stock-valuation': () => ({ body: STOCK }) }),
    );
    renderApp('/reportes/stock-valorizado');
    const strip = await screen.findByLabelText('Valor del stock');
    expect(strip).toHaveTextContent('$ 22.400,00');
    expect(strip).toHaveTextContent('de productos activos $ 20.900,00 · desactivados $ 1.500,00');
    expect(screen.getByText(/1 producto sin costo cargado \(valen \$ 0 acá\)/)).toBeInTheDocument();
    expect(screen.getByText(/1 producto con stock negativo: no restan/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver stock negativo' })).toHaveAttribute(
      'href',
      '/reponer?list=negative',
    );
    expect(screen.getByText(/Stock de hoy × costo neto actual \(sin IVA\)/)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Valor del stock por producto' });
    expect(within(table).getByText('2,350 kg')).toBeInTheDocument();
    expect(within(table).getByText('Desactivado')).toBeInTheDocument();
    expect(within(table).getByText('Sin costo')).toBeInTheDocument();

    await userEvent
      .setup({ delay: null })
      .type(screen.getByLabelText('Buscar por nombre o código'), 'queso');
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/stock-valuation').at(-1)).toContain('search=queso'),
    );
  });
});

describe('Diferencias de caja', () => {
  it('cuenta según quién abrió y muestra los dos nombres en cada caja', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', {
        'GET /api/reports/cash-differences': () => ({ body: CASH_DIFFERENCES }),
      }),
    );
    renderApp('/reportes/diferencias-de-caja');
    const strip = await screen.findByLabelText('Totales del rango');
    expect(strip).toHaveTextContent('Faltantes-$ 100');
    expect(strip).toHaveTextContent('Sobrantes$ 50');
    expect(strip).toHaveTextContent('Neto-$ 50');
    expect(strip).toHaveTextContent('2 de 3');

    expect(screen.getByText('Según quién abrió la caja.')).toBeInTheDocument();
    const byUser = screen.getByRole('table', {
      name: 'Diferencias por empleado, según quién abrió la caja',
    });
    expect(within(byUser).getByText('Ana Pérez')).toBeInTheDocument();
    expect(within(byUser).getByText('Beto Ruiz')).toBeInTheDocument();
    expect(within(byUser).queryByText('Lucía Pérez')).not.toBeInTheDocument();

    const cash2 = screen.getByRole('link', { name: /02\/11\/2026 · Noche/ }).closest('tr')!;
    expect(cash2).toHaveTextContent('Abrió Beto Ruiz');
    expect(cash2).toHaveTextContent('Cerró Lucía Pérez');
    expect(cash2).toHaveTextContent('+$ 50 (sobra)');
    expect(cash2).toHaveTextContent('-$ 3.110');
    const cash1 = screen.getByRole('link', { name: /02\/11\/2026 · Mañana/ }).closest('tr')!;
    expect(cash1).toHaveTextContent('-$ 100 (falta)');

    // El filtro "Abrió" manda userId y la casilla pide solo las que tienen diferencia.
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(screen.getByLabelText('Abrió'), '6');
    await waitFor(() =>
      expect(mainCalls(fetchMock, '/api/reports/cash-differences').at(-1)).toContain('userId=6'),
    );
    await user.click(screen.getByLabelText('Solo con diferencia'));
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/cash-differences').at(-1)).toContain(
        'onlyWithDifference=true',
      ),
    );
    // Sigue ofreciendo a todos aunque el resumen se haya achicado.
    expect(screen.getByRole('option', { name: 'Ana Pérez' })).toBeInTheDocument();
  });
});

describe('Deuda con proveedores: "Saldos al"', () => {
  beforeEach(() => {
    // Hoy (calendario de Buenos Aires) = 30/11/2026; los temporizadores siguen reales.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T15:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('por defecto es hoy; no deja días futuros; con fecha pasada cambia el título y se vuelve a hoy', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', {
        'GET /api/reports/supplier-debt': () => ({
          body: calls(fetchMock, '/api/reports/supplier-debt').at(-1)?.includes('asOf=')
            ? DEBT_PAST
            : DEBT_TODAY,
        }),
      }),
    );
    renderApp('/reportes/deuda-proveedores');
    const strip = await screen.findByLabelText('Totales');
    expect(strip).toHaveTextContent('Le debemos$ 27.300,00');
    expect(strip).toHaveTextContent('Nos deben$ 15.000,00');
    expect(strip).toHaveTextContent('Neto$ 12.300,00');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Deuda con proveedores' }),
    ).toBeInTheDocument();
    expect(calls(fetchMock, '/api/reports/supplier-debt')[0]).toBe('/api/reports/supplier-debt');

    // Los saldos a favor se dicen con texto, los desactivados también.
    expect(screen.getByText('$ 15.000,00 a favor')).toBeInTheDocument();
    expect(screen.getByText('Desactivado')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Volver a hoy' })).not.toBeInTheDocument();

    const input = screen.getByLabelText('Saldos al');
    expect(input).toHaveAttribute('max', '2026-11-30');

    // Un día futuro se rechaza y no se pide nada.
    const before = calls(fetchMock, '/api/reports/supplier-debt').length;
    fireEvent.change(input, { target: { value: '2026-12-01' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Elegí un día de hoy o anterior');
    expect(calls(fetchMock, '/api/reports/supplier-debt')).toHaveLength(before);
    expect(screen.getByRole('button', { name: 'Exportar a Excel' })).toBeDisabled();

    // Un día pasado: título, aclaración y saldos de esa fecha.
    fireEvent.change(input, { target: { value: '2026-11-02' } });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Deuda con proveedores al 02/11/2026' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Movimientos con fecha hasta ese día, incluido.')).toBeInTheDocument();
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/supplier-debt').at(-1)).toBe(
        '/api/reports/supplier-debt?asOf=2026-11-02',
      ),
    );
    expect(await screen.findByText('$ 30.300,00')).toBeInTheDocument();
    expect(screen.getByLabelText('Totales')).toHaveTextContent('Le debemos$ 32.300,00');

    await userEvent.click(screen.getByRole('button', { name: 'Volver a hoy' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Deuda con proveedores' }),
    ).toBeInTheDocument();
    expect(input).toHaveValue('');
    await waitFor(() =>
      expect(calls(fetchMock, '/api/reports/supplier-debt').at(-1)).toBe(
        '/api/reports/supplier-debt',
      ),
    );
  });

  it('el Excel sale a la fecha elegida', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', {
        'GET /api/reports/supplier-debt': () => ({ body: DEBT_PAST }),
        'GET /api/reports/supplier-debt/export': () => ({ body: {} }),
      }),
    );
    stubDownload();
    renderApp('/reportes/deuda-proveedores');
    await screen.findByLabelText('Totales');
    fireEvent.change(screen.getByLabelText('Saldos al'), { target: { value: '2026-11-02' } });
    await screen.findByRole('heading', { name: 'Deuda con proveedores al 02/11/2026' });
    await userEvent.click(screen.getByRole('button', { name: 'Exportar a Excel' }));
    await screen.findByText(/Listo, se bajó deuda-proveedores-2026-11-02\.xlsx/);
    expect(calls(fetchMock, '/api/reports/supplier-debt/export')).toEqual([
      '/api/reports/supplier-debt/export?asOf=2026-11-02',
    ]);
  });
});

describe('Ventas de "Varios"', () => {
  it('resumen por vendedor del rango completo (importe primero) y filtro por vendedor', async () => {
    const fetchMock = mockApi(
      handlers('MANAGER', { 'GET /api/reports/miscellaneous-sales': () => ({ body: MISC }) }),
    );
    renderApp('/reportes/ventas-varios');
    const byUser = await screen.findByRole('table', { name: 'Ventas de Varios por vendedor' });
    const rows = within(byUser).getAllByRole('row');
    // Beto (1 línea, $ 700) antes que Ana (2 líneas, $ 550): manda el importe.
    expect(rows[1]).toHaveTextContent('Beto Ruiz');
    expect(rows[1]).toHaveTextContent('$ 700,00');
    expect(rows[2]).toHaveTextContent('Ana Pérez');
    expect(rows[2]).toHaveTextContent('$ 550,00');
    // El total del resumen es el del reporte.
    expect(rows[3]).toHaveTextContent('Total');
    expect(rows[3]).toHaveTextContent('3');
    expect(rows[3]).toHaveTextContent('$ 1.250,00');
    expect(screen.getByLabelText('Totales del rango')).toHaveTextContent('$ 1.250,00');

    const detail = screen.getByRole('table', { name: 'Líneas de Varios' });
    // La venta de las 02:30 del martes se ve con su hora real.
    expect(within(detail).getByText('03/11/2026, 02:30')).toBeInTheDocument();
    expect(within(detail).getByText('Pila AA')).toBeInTheDocument();
    expect(within(detail).getByText('Sin descripción')).toBeInTheDocument();
    expect(within(detail).getByRole('link', { name: '#11' })).toHaveAttribute('href', '/ventas/11');

    await userEvent.setup({ delay: null }).selectOptions(screen.getByLabelText('Vendedor'), '5');
    await waitFor(() =>
      expect(mainCalls(fetchMock, '/api/reports/miscellaneous-sales').at(-1)).toContain('userId=5'),
    );
    expect(screen.getByRole('option', { name: 'Beto Ruiz' })).toBeInTheDocument();
  });

  it('sin Varios en el rango: estado vacío', async () => {
    mockApi(
      handlers('MANAGER', {
        'GET /api/reports/miscellaneous-sales': () => ({
          body: {
            ...MISC,
            items: [],
            total: 0,
            totals: { lineCount: 0, amount: '0.00' },
            byUser: [],
          },
        }),
      }),
    );
    renderApp('/reportes/ventas-varios');
    expect(await screen.findByText('No se vendió nada como Varios')).toBeInTheDocument();
  });
});

/** Reemplaza lo que usa el navegador para guardar un archivo y anota el nombre con el que se guardó. */
function stubDownload() {
  const saved: string[] = [];
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
  return saved;
}

describe('Exportar a Excel', () => {
  const salesHandlers = (exportReply: () => ReturnType<MockHandler>) =>
    handlers('MANAGER', {
      'GET /api/reports/sales': () => ({ body: SALES }),
      'GET /api/reports/sales/export': exportReply,
    });
  const click = async () => {
    const user = userEvent.setup({ delay: null });
    await screen.findByLabelText('Totales del rango');
    await user.click(screen.getByRole('button', { name: 'Exportar a Excel' }));
    return user;
  };

  afterEach(() => vi.restoreAllMocks());

  it('baja el archivo con el nombre del servidor, con los mismos filtros de la pantalla', async () => {
    const saved = stubDownload();
    const fetchMock = mockApi(
      salesHandlers(() => ({
        body: {},
        headers: { 'Content-Disposition': 'attachment; filename="ventas-2026-11-03.xlsx"' },
      })),
    );
    renderApp('/reportes/ventas');
    await click();
    expect(await screen.findByText('Listo, se bajó ventas-2026-11-03.xlsx.')).toBeInTheDocument();
    expect(saved).toEqual(['ventas-2026-11-03.xlsx']);
    expect(calls(fetchMock, '/api/reports/sales/export')).toEqual([
      '/api/reports/sales/export?from=2026-11-03&to=2026-11-03',
    ]);
  });

  it('mientras baja, el botón queda apagado y dice "Armando el Excel…"', async () => {
    stubDownload();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fetchMock = mockApi(salesHandlers(() => ({ body: {} })));
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).includes('/export')) await gate;
      return original(input, init);
    });
    renderApp('/reportes/ventas');
    await click();
    const busy = await screen.findByRole('button', { name: 'Armando el Excel…' });
    expect(busy).toBeDisabled();
    release();
    expect(await screen.findByRole('button', { name: 'Exportar a Excel' })).toBeEnabled();
  });

  it('REPORT_TOO_LARGE: dice que son demasiadas filas, sin reintento', async () => {
    mockApi(
      salesHandlers(() => ({
        status: 422,
        body: { error: { code: 'REPORT_TOO_LARGE', message: 'x', details: { maxRows: 20000 } } },
      })),
    );
    renderApp('/reportes/ventas');
    await click();
    expect(
      await screen.findByText(
        'Son demasiadas filas para un Excel: elegí menos días o más filtros.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('SERVER_BUSY: ofrece reintentar y al reintentar baja el archivo', async () => {
    const saved = stubDownload();
    let busy = true;
    mockApi(
      salesHandlers(() =>
        busy
          ? {
              status: 503,
              body: {
                error: { code: 'SERVER_BUSY', message: 'x', details: { retryAfterSeconds: 5 } },
              },
            }
          : { body: {} },
      ),
    );
    renderApp('/reportes/ventas');
    const user = await click();
    expect(
      await screen.findByText('Se está armando otro Excel, probá en unos segundos.'),
    ).toBeInTheDocument();
    busy = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    await screen.findByText(/Listo, se bajó/);
    expect(saved).toHaveLength(1);
    expect(screen.queryByText(/otro Excel/)).not.toBeInTheDocument();
  });

  it('REPORT_TIMEOUT y 400 de rango: mensajes claros', async () => {
    let reply: ReturnType<MockHandler> = {
      status: 503,
      body: { error: { code: 'REPORT_TIMEOUT', message: 'x' } },
    };
    mockApi(salesHandlers(() => reply));
    renderApp('/reportes/ventas');
    const user = await click();
    expect(await screen.findByText('Tardó demasiado: probá con menos días.')).toBeInTheDocument();
    reply = {
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message:
            'El rango puede ser de hasta 366 días. Elegí fechas más cercanas o exportá por partes.',
        },
      },
    };
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText(/El rango puede ser de hasta 366 días/)).toBeInTheDocument();
  });

  it('Para reponer: el botón exporta con el proveedor elegido', async () => {
    const saved = stubDownload();
    const fetchMock = mockApi(
      handlers('MANAGER', {
        'GET /api/stock/restock': () => ({ body: { items: [], page: 1, pageSize: 25, total: 0 } }),
        'GET /api/suppliers': () => ({
          body: {
            items: [{ id: 3, name: 'Distribuidora Sur', isActive: true }],
            page: 1,
            pageSize: 200,
            total: 1,
          },
        }),
        'GET /api/reports/restock/export': () => ({ body: {} }),
      }),
    );
    renderApp('/reponer');
    const user = userEvent.setup({ delay: null });
    await screen.findByRole('option', { name: 'Distribuidora Sur' });
    await user.selectOptions(screen.getByLabelText('Proveedor'), '3');
    await user.click(screen.getByRole('button', { name: 'Exportar a Excel' }));
    await screen.findByText(/Listo, se bajó para-reponer-/);
    expect(calls(fetchMock, '/api/reports/restock/export')).toEqual([
      '/api/reports/restock/export?supplierId=3',
    ]);
    expect(saved[0]).toMatch(/^para-reponer-\d{4}-\d{2}-\d{2}\.xlsx$/);
  });

  it('lee el nombre del Content-Disposition', () => {
    expect(fileNameFromDisposition('attachment; filename="ventas-2026-11-02.xlsx"')).toBe(
      'ventas-2026-11-02.xlsx',
    );
    expect(fileNameFromDisposition(null)).toBeNull();
  });
});
