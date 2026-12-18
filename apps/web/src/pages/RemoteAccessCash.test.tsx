// Etapa 9 (qa): pantallas de caja y de usuarios vistas desde afuera (access: 'REMOTE').
// Contrato: docs/api/acceso-remoto.md 6.1. Completa RemoteAccess.test.tsx con lo que faltaba:
// abrir/cerrar caja, ingresos y salidas apagados; ver cajas, arqueo y notas igual que adentro;
// crear usuario y resetear contraseña apagados con la nota.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CLOSED_DETAIL, OPEN_DETAIL, mockCashApi } from '../test/cashFixtures';
import { mockApi, renderApp, sessionReply } from '../test/helpers';

const REMOTE_ME = { 'GET /api/auth/me': () => sessionReply('MANAGER', 'REMOTE') };

function postBody(fetchMock: ReturnType<typeof mockCashApi>, url: string) {
  const call = fetchMock.mock.calls.find(
    ([input, init]) => String(input) === url && init?.method === 'POST',
  );
  return call ? (JSON.parse(String(call[1]?.body)) as Record<string, unknown>) : null;
}

describe('Caja desde afuera', () => {
  it('con caja abierta: "Registrar ingreso o salida" apagado, sin "Cerrar caja" y con la nota', async () => {
    mockCashApi('MANAGER', REMOTE_ME);
    renderApp('/caja');
    const move = await screen.findByRole('button', { name: 'Registrar ingreso o salida' });
    expect(move).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Cerrar caja' })).toBeNull();
    expect(
      screen.getByText('Los movimientos y el cierre se hacen solo desde el local.'),
    ).toBeInTheDocument();
    // Ver la caja y el detalle sí se puede.
    expect(screen.getByRole('link', { name: 'Ver el detalle' })).toBeInTheDocument();
  });

  it('desde el local, lo mismo está encendido (control del test anterior)', async () => {
    mockCashApi('MANAGER');
    renderApp('/caja');
    expect(await screen.findByRole('button', { name: 'Registrar ingreso o salida' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Cerrar caja' })).toBeInTheDocument();
  });

  it('sin caja abierta: dice que se abre desde el local y no manda a vender', async () => {
    mockCashApi('MANAGER', REMOTE_ME, { open: false });
    renderApp('/caja');
    expect(await screen.findByText(/La caja se abre desde el local\./)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Vender' })).toBeNull();
  });

  it('el detalle de la caja abierta muestra el arqueo y tiene los ingresos y salidas apagados', async () => {
    mockCashApi('MANAGER', {
      ...REMOTE_ME,
      'GET /api/cash-sessions/8': () => ({ body: OPEN_DETAIL }),
    });
    renderApp('/caja/8');
    expect(await screen.findByRole('region', { name: 'Arqueo del efectivo' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Registrar ingreso o salida' })).toBeDisabled();
  });

  it('cerrar la caja: aviso "Solo desde el local" y el formulario bloqueado', async () => {
    mockCashApi('MANAGER', REMOTE_ME);
    renderApp('/caja/cerrar');
    expect(
      await screen.findByText('Solo desde el local. Desde afuera no se puede cerrar la caja.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Efectivo contado/)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Revisar y cerrar' })).toBeDisabled();
  });

  it('agregar una nota al cierre SÍ se puede desde afuera', async () => {
    const fetchMock = mockCashApi('MANAGER', {
      ...REMOTE_ME,
      'GET /api/cash-sessions/8': () => ({ body: CLOSED_DETAIL }),
      'POST /api/cash-sessions/8/notes': () => ({
        status: 201,
        body: {
          id: 12,
          cashSessionId: 8,
          note: 'Revisado desde afuera.',
          user: { id: 4, fullName: 'Lucía Pérez' },
          createdAt: '2026-11-26T23:10:02.000Z',
        },
      }),
    });
    renderApp('/caja/8');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Agregar una nota'), 'Revisado desde afuera.');
    await user.click(screen.getByRole('button', { name: 'Agregar nota' }));
    await waitFor(() =>
      expect(postBody(fetchMock, '/api/cash-sessions/8/notes')).toEqual({
        note: 'Revisado desde afuera.',
      }),
    );
  });
});

describe('Usuarios desde afuera', () => {
  const OWNER_REMOTE = { 'GET /api/auth/me': () => sessionReply('OWNER', 'REMOTE') };
  const target = {
    id: 3,
    username: 'ana',
    fullName: 'Ana Núñez',
    role: 'MANAGER',
    isActive: true,
    lastLoginAt: null,
  };

  it('/usuarios/nuevo escrito a mano explica que se crea solo desde el local, sin formulario', async () => {
    mockApi(OWNER_REMOTE);
    renderApp('/usuarios/nuevo');
    expect(
      await screen.findByText('Los usuarios se crean solo desde el local.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Contraseña/)).toBeNull();
  });

  it('en la ficha de un usuario no hay botón de resetear contraseña: dice que es solo desde el local', async () => {
    mockApi({ ...OWNER_REMOTE, 'GET /api/users/3': () => ({ body: target }) });
    renderApp('/usuarios/3');
    expect(
      await screen.findByText('La contraseña se resetea solo desde el local.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resetear contraseña' })).toBeNull();
  });

  it('desde el local la ficha sí ofrece resetear la contraseña (control)', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER', 'LOCAL'),
      'GET /api/users/3': () => ({ body: target }),
    });
    renderApp('/usuarios/3');
    expect(await screen.findByRole('button', { name: 'Resetear contraseña' })).toBeInTheDocument();
  });
});
