import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { STATUS_OK } from '../test/backupFixtures';
import { mockApi, renderApp, sessionReply, UNAUTHENTICATED } from '../test/helpers';

describe('AppLayout', () => {
  it('el empleado no ve "Usuarios" y el dueño sí', async () => {
    mockApi({ 'GET /api/auth/me': () => sessionReply('EMPLOYEE'), 'GET /api/health': () => ({}) });
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Principal' });
    expect(within(nav).getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Usuarios' })).toBeNull();
  });

  it('el empleado que entra a /usuarios por la dirección ve un aviso de permiso', async () => {
    mockApi({ 'GET /api/auth/me': () => sessionReply('EMPLOYEE') });
    renderApp('/usuarios');
    expect(await screen.findByText('No tenés permiso para ver esta pantalla')).toBeInTheDocument();
  });

  it('el dueño ve "Usuarios" y su nombre y rol', async () => {
    mockApi({ 'GET /api/auth/me': () => sessionReply('OWNER'), 'GET /api/health': () => ({}) });
    renderApp('/');
    await userEvent
      .setup({ delay: null })
      .click(await screen.findByRole('button', { name: /Sistema/ }));
    expect(await screen.findByRole('link', { name: 'Usuarios' })).toBeInTheDocument();
    expect(screen.getByText('María Gómez')).toBeInTheDocument();
    expect(screen.getByText('Dueño')).toBeInTheDocument();
  });

  it('"Cambiar usuario" cierra la sesión, vacía la caché y vuelve al login', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/health': () => ({}),
      'POST /api/auth/logout': () => ({ status: 204 }),
    });
    const { queryClient } = renderApp('/');
    queryClient.setQueryData(['users'], { items: [{ id: 9 }] });

    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: 'Cambiar usuario' }));

    expect(await screen.findByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/logout',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('si el cierre de sesión falla por red, igual vuelve al login, limpia la caché y avisa', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/health': () => ({}),
      'POST /api/auth/logout': () => ({
        status: 500,
        body: { error: { code: 'INTERNAL', message: 'Falló.' } },
      }),
    });
    const { queryClient } = renderApp('/');
    queryClient.setQueryData(['users'], { items: [{ id: 9 }] });

    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: 'Cambiar usuario' }));

    expect(await screen.findByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(screen.getByRole('status')).toHaveTextContent('la sesión pudo quedar abierta');
  });

  it('un 401 en cualquier pedido vuelve al login', async () => {
    let healthCalls = 0;
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/health': () => {
        healthCalls += 1;
        return UNAUTHENTICATED;
      },
    });
    renderApp('/');
    await waitFor(() => expect(healthCalls).toBeGreaterThan(0));
    expect(await screen.findByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Tu sesión terminó');
  });

  describe('menú "Sistema"', () => {
    const API = {
      'GET /api/health': () => ({}),
      'GET /api/backups/status': () => ({ body: STATUS_OK }),
    };

    async function openMenu(role: 'OWNER' | 'MANAGER', path = '/') {
      mockApi({ 'GET /api/auth/me': () => sessionReply(role), ...API });
      renderApp(path);
      const user = userEvent.setup({ delay: null });
      const button = await screen.findByRole('button', { name: /Sistema/ });
      return { user, button };
    }

    it('el dueño ve Copias, Auditoría, Usuarios y Configuración, y ya no están sueltos en el menú', async () => {
      const { user, button } = await openMenu('OWNER');
      const nav = screen.getByRole('navigation', { name: 'Principal' });
      expect(within(nav).queryByRole('link', { name: 'Usuarios' })).toBeNull();
      expect(button).toHaveAttribute('aria-expanded', 'false');
      await user.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      const names = within(screen.getByRole('link', { name: 'Copias' }).parentElement!)
        .getAllByRole('link')
        .map((link) => link.textContent);
      expect(names).toEqual(['Copias', 'Auditoría', 'Usuarios', 'Configuración']);
    });

    it('el encargado ve solo Copias', async () => {
      const { user, button } = await openMenu('MANAGER');
      await user.click(button);
      expect(screen.getByRole('link', { name: 'Copias' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Auditoría' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Usuarios' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Configuración' })).toBeNull();
    });

    it('el empleado no ve el menú Sistema', async () => {
      mockApi({ 'GET /api/auth/me': () => sessionReply('EMPLOYEE'), ...API });
      renderApp('/');
      await screen.findByRole('navigation', { name: 'Principal' });
      expect(screen.queryByRole('button', { name: /Sistema/ })).toBeNull();
    });

    it('con teclado: flecha abajo abre y va a la primera opción, flechas se mueven y Escape cierra', async () => {
      const { user, button } = await openMenu('OWNER');
      button.focus();
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('link', { name: 'Copias' })).toHaveFocus();
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('link', { name: 'Auditoría' })).toHaveFocus();
      await user.keyboard('{End}');
      expect(screen.getByRole('link', { name: 'Configuración' })).toHaveFocus();
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('link', { name: 'Copias' })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('link', { name: 'Copias' })).toBeNull();
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveFocus();
    });

    it('con Enter abre, y al elegir una opción va a esa pantalla y se cierra', async () => {
      const { user, button } = await openMenu('MANAGER');
      button.focus();
      await user.keyboard('{Enter}');
      await user.click(screen.getByRole('link', { name: 'Copias' }));
      expect(
        await screen.findByRole('heading', { name: 'Copias de seguridad' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Copias' })).toBeNull();
      // Con la pantalla activa, el botón queda marcado.
      expect(screen.getByRole('button', { name: /Sistema/ })).toHaveAttribute(
        'aria-current',
        'true',
      );
    });

    it('en una pantalla de Sistema, la opción activa queda marcada como página actual', async () => {
      const { user, button } = await openMenu('OWNER', '/copias');
      await user.click(button);
      expect(screen.getByRole('link', { name: 'Copias' })).toHaveAttribute('aria-current', 'page');
      expect(screen.getByRole('link', { name: 'Auditoría' })).not.toHaveAttribute('aria-current');
    });
  });
});
