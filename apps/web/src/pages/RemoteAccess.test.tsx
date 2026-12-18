import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setAccessChannel } from '../lib/accessChannel';
import { ApiError } from '../lib/api';
import { friendlyMessage } from '../lib/apiMessages';
import { loginErrorContent } from '../lib/loginErrors';
import { PRODUCT_PUBLIC, SETTINGS } from '../test/catalogFixtures';
import { mockApi, renderApp, sessionReply, UNAUTHENTICATED } from '../test/helpers';

const ITEM = {
  id: 51,
  name: 'Chocolate con leche 100 g',
  barcode: null,
  saleUnit: 'UNIT',
  categoryName: 'Golosinas',
  subcategoryName: 'Chocolates',
  stockQuantity: '2.000',
  minStock: '6.000',
  shortfall: '4.000',
  isActive: true,
};

describe('Acceso desde afuera (REMOTE)', () => {
  it('la ficha deshabilita "Ajustar stock" con la nota "Solo desde el local"', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER', 'REMOTE'),
      'GET /api/products/51': () => ({ body: PRODUCT_PUBLIC }),
    });
    renderApp('/productos/51');
    const button = await screen.findByRole('button', { name: 'Ajustar stock' });
    expect(button).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Ajustar stock' })).toBeNull();
    expect(button).toHaveAccessibleDescription('Solo desde el local.');
  });

  it('desde el local sigue siendo un enlace', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER', 'LOCAL'),
      'GET /api/products/51': () => ({ body: PRODUCT_PUBLIC }),
    });
    renderApp('/productos/51');
    expect(await screen.findByRole('link', { name: 'Ajustar stock' })).toBeInTheDocument();
  });

  it('Para reponer y Stock negativo deshabilitan "Ajustar"', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER', 'REMOTE'),
      'GET /api/stock/restock': () => ({
        body: { items: [ITEM], page: 1, pageSize: 25, total: 1 },
      }),
      'GET /api/stock/negative': () => ({
        body: { items: [{ ...ITEM, stockQuantity: '-1.000' }], page: 1, pageSize: 25, total: 1 },
      }),
    });
    renderApp('/reponer');
    const user = userEvent.setup({ delay: null });
    expect(
      await screen.findByRole('button', { name: 'Ajustar Chocolate con leche 100 g' }),
    ).toBeDisabled();
    expect(screen.getByText(/Solo desde el local/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stock negativo' }));
    expect(await screen.findByText('-1')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Ajustar Chocolate con leche 100 g' }),
    ).toBeDisabled();
  });

  it('Configuración: la hora de corte queda apagada con "Solo desde el local"', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER', 'REMOTE'),
      'GET /api/settings': () => ({ body: SETTINGS }),
    });
    renderApp('/configuracion');
    const cutoff = await screen.findByLabelText('Hora de corte del día de trabajo');
    expect(cutoff).toBeDisabled();
    expect(cutoff).toHaveAccessibleDescription('Solo desde el local.');
    // El nombre y el redondeo sí se pueden cambiar desde afuera.
    expect(screen.getByLabelText('Nombre del negocio')).toBeEnabled();
  });

  it('si igual llega LOCAL_ONLY al ajustar, se muestra el motivo claro', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER', 'LOCAL'),
      'GET /api/products/51': () => ({ body: PRODUCT_PUBLIC }),
      'POST /api/products/51/stock-adjustments': () => ({
        status: 403,
        body: { error: { code: 'LOCAL_ONLY', message: 'Solo desde la puerta local.' } },
      }),
    });
    renderApp('/productos/51/ajustar');
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('radio', { name: /Rotura/ }));
    await user.type(screen.getByLabelText('Cantidad a restar'), '1');
    await user.click(screen.getByRole('button', { name: 'Revisar ajuste' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar ajuste' }));
    expect(await screen.findByText(/Esto solo se puede hacer desde el local/)).toBeInTheDocument();
  });
});

describe('Acceso desde afuera: menú, Inicio y banda (F1 a F3)', () => {
  it('desde afuera ni el menú ni Inicio ofrecen "Vender" y Inicio ofrece accesos útiles', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER', 'REMOTE'),
      'GET /api/health': () => ({ body: { status: 'ok', access: 'REMOTE' } }),
    });
    renderApp('/');
    await screen.findByText('Hola, María Gómez');
    expect(screen.queryByRole('link', { name: 'Vender' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Ir a vender' })).toBeNull();
    const quick = screen.getByRole('navigation', { name: 'Accesos rápidos' });
    expect(quick).toHaveTextContent('Reportes');
    expect(quick).toHaveTextContent('Precios');
    expect(quick).toHaveTextContent('Compras');
  });

  it('desde el local sí se ve "Vender" en el menú y "Ir a vender" en Inicio', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER', 'LOCAL'),
      'GET /api/health': () => ({ body: { status: 'ok', access: 'LOCAL' } }),
    });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Ir a vender' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Vender' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Accesos rápidos' })).toBeNull();
  });

  it('la banda explica qué no se puede hacer y a qué hora vence la sesión', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER', 'REMOTE'),
      'GET /api/health': () => ({ body: { status: 'ok', access: 'REMOTE' } }),
    });
    renderApp('/');
    const banner = await screen.findByText(/Estás entrando desde afuera del local/);
    expect(banner).toHaveTextContent(
      'Desde acá no se puede vender, manejar la caja, ajustar stock, crear usuarios ni resetear contraseñas.',
    );
    // 10:30 UTC = 07:30 en Buenos Aires.
    expect(banner).toHaveTextContent('Tu sesión vence a las 07:30.');
  });
});

describe('Acceso desde afuera: login (F4, F5)', () => {
  it('el login muestra el aviso cuando /api/health dice REMOTE', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/health': () => ({ body: { status: 'ok', access: 'REMOTE' } }),
    });
    renderApp('/login');
    expect(
      await screen.findByText('Acceso desde afuera del local: solo dueño y encargado.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['LOCAL', { status: 'ok', access: 'LOCAL' }],
    ['sin el campo', { status: 'ok' }],
  ])('el login no muestra el aviso con %s', async (_name, body) => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/health': () => ({ body }),
    });
    renderApp('/login');
    await screen.findByLabelText('Usuario');
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/health')).toBe(true),
    );
    expect(screen.queryByText(/Acceso desde afuera del local/)).toBeNull();
  });

  it('el login desde afuera avisa que en el local se puede seguir entrando si hay bloqueo', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/health': () => ({ body: { status: 'ok', access: 'REMOTE' } }),
      'POST /api/auth/login': () => ({
        status: 429,
        body: {
          error: {
            code: 'LOGIN_LOCKED',
            message: 'Demasiados intentos.',
            details: { retryAfterSeconds: 840 },
          },
        },
      }),
    });
    renderApp('/login');
    const user = userEvent.setup({ delay: null });
    await screen.findByText(/Acceso desde afuera del local/);
    await user.type(await screen.findByLabelText('Usuario'), 'maria');
    await user.type(screen.getByLabelText('Contraseña'), 'x{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'En el local podés seguir entrando.',
    );
  });

  it('después de entrar desde afuera no se aterriza en /vender', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/health': () => ({ body: { status: 'ok', access: 'REMOTE' } }),
      'POST /api/auth/login': () => sessionReply('OWNER', 'REMOTE'),
    });
    const { router } = renderApp('/vender');
    const user = userEvent.setup({ delay: null });
    await user.type(await screen.findByLabelText('Usuario'), 'maria');
    await user.type(screen.getByLabelText('Contraseña'), 'clave{Enter}');
    await screen.findByText('Hola, María Gómez');
    expect(router.state.location.pathname).toBe('/');
  });

  it('desde el local, entrar vuelve a la pantalla de donde venía (/vender)', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'POST /api/auth/login': () => sessionReply('OWNER', 'LOCAL'),
      'GET /api/cash-sessions/current': () => ({ body: { cashSession: null } }),
    });
    const { router } = renderApp('/vender');
    const user = userEvent.setup({ delay: null });
    await user.type(await screen.findByLabelText('Usuario'), 'maria');
    await user.type(screen.getByLabelText('Contraseña'), 'clave{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/vender'));
  });
});

describe('Acceso desde afuera: mensajes (F6, F7)', () => {
  afterEach(() => setAccessChannel('LOCAL'));
  const localOnly = new ApiError(403, 'LOCAL_ONLY', 'Solo desde la puerta local.');

  it('LOCAL_ONLY cambia según la puerta', () => {
    expect(friendlyMessage(localOnly)).toContain('Conectate al WiFi del local');
    setAccessChannel('REMOTE');
    expect(friendlyMessage(localOnly)).toBe(
      'Esto solo se puede hacer desde el local. Si estás en el local, entrá con la dirección del local (no la de Tailscale).',
    );
  });

  it('LOGIN_LOCKED desde afuera suma "En el local podés seguir entrando."', () => {
    const locked = new ApiError(429, 'LOGIN_LOCKED', 'x', { retryAfterSeconds: 60 });
    expect(loginErrorContent(locked).body).toBe('Probá de nuevo en 1 minuto.');
    expect(loginErrorContent(locked, true).body).toBe(
      'Probá de nuevo en 1 minuto. En el local podés seguir entrando.',
    );
  });

  it('el empleado que entra desde afuera ve el motivo claro', () => {
    expect(loginErrorContent(localOnly, true).title).toBe(
      'Tu usuario solo puede entrar desde el local',
    );
    expect(loginErrorContent(localOnly, true).body).not.toMatch(/WiFi/);
  });
});

describe('Acceso desde afuera: pantallas de caja y venta (V)', () => {
  it('/vender escrito a mano muestra "Solo desde el local"', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER', 'REMOTE'),
      'GET /api/cash-sessions/current': () => ({ body: { cashSession: null } }),
    });
    renderApp('/vender');
    expect(await screen.findByRole('heading', { name: 'Solo desde el local' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Vender: solo desde el local' })).toBeDisabled();
  });

  it('cerrar caja sin caja abierta no manda a vender desde afuera', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER', 'REMOTE'),
      'GET /api/cash-sessions/current': () => ({ body: { cashSession: null } }),
    });
    renderApp('/caja/cerrar');
    expect(await screen.findByRole('link', { name: 'Ver las cajas' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ir a vender' })).toBeNull();
  });
});
