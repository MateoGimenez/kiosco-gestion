import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, renderApp, sessionReply, UNAUTHENTICATED } from '../test/helpers';

const DEMO = { needsSetup: false, fromThisPc: true, hasBackupKey: null, isDemo: true };
const BANNER = 'Estás probando con datos de ejemplo.';

describe('Modo de ejemplo', () => {
  it('muestra la franja en el login y los usuarios de ejemplo', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({ body: DEMO }),
    });
    renderApp('/');
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(
      screen.getByText(/Nada de lo que hagas acá cambia tus datos reales/),
    ).toBeInTheDocument();
    expect(await screen.findByText('prueba')).toBeInTheDocument();
    expect(screen.getByText('empleado')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Usar el dueño' }));
    expect(screen.getByLabelText('Usuario')).toHaveValue('prueba');
    expect(screen.getByLabelText('Contraseña')).toHaveValue('prueba1234');
  });

  it('usa los usuarios que manda la API si vienen', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({
        body: {
          ...DEMO,
          demoLogins: {
            password: 'otra1234',
            users: [{ username: 'jefe', fullName: 'Jefe de prueba', role: 'MANAGER' }],
          },
        },
      }),
    });
    renderApp('/');
    expect(await screen.findByText('jefe')).toBeInTheDocument();
    expect(screen.getByText('otra1234')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Usar el encargado' })).toBeInTheDocument();
  });

  it('la franja sigue arriba dentro del sistema', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/setup/status': () => ({ body: DEMO }),
    });
    renderApp('/');
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(await screen.findByText(/Hola, María Gómez/)).toBeInTheDocument();
  });

  it('sin modo de ejemplo no hay franja ni usuarios de ejemplo', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({ body: { ...DEMO, isDemo: false } }),
    });
    renderApp('/');
    await screen.findByLabelText('Usuario');
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
    expect(screen.queryByText('Usuarios de ejemplo')).not.toBeInTheDocument();
  });
});
