import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, sessionReply, UNAUTHENTICATED } from '../test/helpers';

const PRIVATE_KEY = 'AGE-SECRET-KEY-PQ-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQABC234';
const PAIR = {
  publicKey: 'age1pq1abc',
  privateKey: PRIVATE_KEY,
  publicKeyTail: 'abcd1234',
  createdAt: '2026-12-18T15:00:00.000Z',
};
const NEEDS_SETUP = { needsSetup: true, fromThisPc: true, hasBackupKey: false, isDemo: false };

afterEach(() => vi.unstubAllGlobals());

async function fillOwner(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('Nombre del kiosco'), 'Kiosco Don Pepe');
  await user.type(screen.getByLabelText('Tu nombre y apellido'), 'José Pérez');
  await user.type(screen.getByLabelText('Usuario'), 'pepe');
  await user.type(screen.getByLabelText('Contraseña'), 'unaClaveLarga');
  await user.type(screen.getByLabelText('Repetí la contraseña'), 'unaClaveLarga');
  await user.click(screen.getByRole('button', { name: 'Seguir' }));
}

describe('Asistente de primer uso', () => {
  it('desde otra PC avisa que hay que terminar en la computadora del kiosco', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({
        body: { ...NEEDS_SETUP, fromThisPc: false, hasBackupKey: null },
      }),
    });
    renderApp('/');
    expect(await screen.findByText('Kiosco todavía no está listo')).toBeInTheDocument();
    expect(
      screen.getByText('Terminá la configuración en la computadora del kiosco.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Paso 1 de 3')).not.toBeInTheDocument();
  });

  it('valida el paso 1: campos vacíos, contraseña corta y contraseñas distintas', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({ body: NEEDS_SETUP }),
    });
    renderApp('/');
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByText('Paso 1 de 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Seguir' }));
    expect(await screen.findByText('Escribí el nombre del kiosco.')).toBeInTheDocument();
    expect(screen.getByText('Elegí un usuario.')).toBeInTheDocument();
    expect(screen.getByText('Elegí una contraseña.')).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre del kiosco')).toHaveFocus();

    await user.type(screen.getByLabelText('Nombre del kiosco'), 'Kiosco');
    await user.type(screen.getByLabelText('Tu nombre y apellido'), 'Ana');
    await user.type(screen.getByLabelText('Usuario'), 'ana');
    await user.type(screen.getByLabelText('Contraseña'), 'corta');
    await user.type(screen.getByLabelText('Repetí la contraseña'), 'otra');
    await user.click(screen.getByRole('button', { name: 'Seguir' }));
    expect(await screen.findByText('Tiene que tener al menos 8 caracteres.')).toBeInTheDocument();
    expect(screen.getByText('Paso 1 de 3')).toBeInTheDocument();

    // "Mostrar contraseña" muestra las dos.
    await user.click(screen.getByLabelText('Mostrar contraseña'));
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText('Repetí la contraseña')).toHaveAttribute('type', 'text');
  });

  it('paso 2: la carpeta recomendada viene elegida y una carpeta rara se rechaza', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({ body: NEEDS_SETUP }),
    });
    renderApp('/');
    const user = userEvent.setup({ delay: null });
    await fillOwner(user);
    expect(await screen.findByText('Paso 2 de 3')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Usar la recomendada/ })).toBeChecked();
    expect(screen.getAllByText('C:\\KioscoCopias').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('radio', { name: /Elegir otra carpeta/ }));
    await user.type(screen.getByLabelText('Carpeta'), 'copias');
    await user.click(screen.getByRole('button', { name: 'Seguir' }));
    expect(await screen.findByText(/empezando con la letra del disco/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /pendrive/ }));
    expect(screen.getByLabelText('Carpeta en el pendrive')).toBeInTheDocument();
  });

  it('paso 3: no hay botón Copiar, hay que escribir los últimos 6 caracteres y se termina', async () => {
    let body: unknown;
    let done = false;
    mockApi({
      'GET /api/auth/me': () => (done ? sessionReply('OWNER') : UNAUTHENTICATED),
      'GET /api/setup/status': () => ({ body: NEEDS_SETUP }),
      'POST /api/setup/backup-key': () => ({ body: PAIR }),
      'POST /api/setup/complete': (init) => {
        body = JSON.parse(String(init?.body));
        done = true;
        return sessionReply('OWNER');
      },
    });
    renderApp('/');
    const user = userEvent.setup({ delay: null });
    await fillOwner(user);
    await user.click(await screen.findByRole('button', { name: 'Seguir' }));

    expect(await screen.findByText('Paso 3 de 3')).toBeInTheDocument();
    // La clave se ve en bloques de 4 separados por espacios.
    const shown = (await screen.findByTestId('backup-key')).textContent ?? '';
    expect(shown).toMatch(/^AGE-SECRET-KEY-PQ-1[A-Z0-9]{4} /);
    expect(shown.replace(/ /g, '')).toBe(PRIVATE_KEY);
    expect(
      shown
        .split(' ')
        .slice(1, -1)
        .every((g) => g.length === 4),
    ).toBe(true);
    expect(
      screen.getByText(/Sin esta clave, las copias de seguridad no se pueden abrir/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Imprimir' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar en pendrive' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /copiar/i })).not.toBeInTheDocument();
    // La hoja imprimible lleva el texto del ADR 006 con los últimos 8 de la clave pública.
    expect(document.querySelector('.key-sheet')).toHaveTextContent('clave …abcd1234');

    const finish = screen.getByRole('button', { name: 'Terminar' });
    expect(finish).toBeDisabled();
    const tail = screen.getByLabelText(/últimos 6 caracteres/);
    await user.type(tail, 'ZZZZZZ');
    expect(finish).toBeEnabled();
    await user.click(finish);
    expect(
      await screen.findByText('No son esos. Mirá bien el final de la clave y escribilos de nuevo.'),
    ).toBeInTheDocument();
    expect(body).toBeUndefined();

    await user.clear(tail);
    await user.type(tail, 'abc234');
    await user.click(screen.getByRole('button', { name: 'Terminar' }));
    expect(await screen.findByText('Listo, Kiosco ya está configurado')).toBeInTheDocument();
    expect(body).toEqual({
      storeName: 'Kiosco Don Pepe',
      owner: { username: 'pepe', fullName: 'José Pérez', password: 'unaClaveLarga' },
      backupDir: null,
      backupExtraDir: null,
      recipient: 'age1pq1abc',
    });
    // Los tres caminos.
    expect(screen.getByRole('link', { name: /Importar productos desde Excel/ })).toHaveAttribute(
      'href',
      '/productos/importar',
    );
    expect(screen.getByRole('link', { name: /Cargar el primer producto/ })).toHaveAttribute(
      'href',
      '/productos/nuevo',
    );
    expect(screen.getByRole('button', { name: /Probar con datos de ejemplo/ })).toBeInTheDocument();
  });

  it('"Guardar en pendrive" baja clave-copias-kiosco.txt y avisa que se elija el pendrive', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({ body: NEEDS_SETUP }),
      'POST /api/setup/backup-key': () => ({ body: PAIR }),
    });
    const createUrl = vi.fn(() => 'blob:x');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }),
    );
    let downloaded = '';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloaded = this.download;
    });
    renderApp('/');
    const user = userEvent.setup({ delay: null });
    await fillOwner(user);
    await user.click(await screen.findByRole('button', { name: 'Seguir' }));
    await screen.findByTestId('backup-key');
    expect(screen.getByText(/elegí el pendrive, no la PC/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Guardar en pendrive' }));
    await waitFor(() => expect(downloaded).toBe('clave-copias-kiosco.txt'));
    expect(
      await screen.findByText(/Revisá que el archivo haya quedado en el pendrive/),
    ).toBeInTheDocument();
    click.mockRestore();
  });

  it('si el usuario ya existe vuelve al paso 1 con el aviso en el campo', async () => {
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({ body: NEEDS_SETUP }),
      'POST /api/setup/backup-key': () => ({ body: PAIR }),
      'POST /api/setup/complete': () => ({
        status: 409,
        body: { error: { code: 'USERNAME_TAKEN', message: 'x', details: { field: 'username' } } },
      }),
    });
    renderApp('/');
    const user = userEvent.setup({ delay: null });
    await fillOwner(user);
    await user.click(await screen.findByRole('button', { name: 'Seguir' }));
    await screen.findByTestId('backup-key');
    await user.type(screen.getByLabelText(/últimos 6 caracteres/), 'ABC234');
    await user.click(screen.getByRole('button', { name: 'Terminar' }));
    expect(await screen.findByText('Paso 1 de 3')).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Usuario').parentElement as HTMLElement).getByText(
        'Ese usuario ya existe. Elegí otro.',
      ),
    ).toBeInTheDocument();
  });

  it('si no se pudo crear la clave, explica y deja reintentar', async () => {
    let calls = 0;
    mockApi({
      'GET /api/auth/me': () => UNAUTHENTICATED,
      'GET /api/setup/status': () => ({ body: NEEDS_SETUP }),
      'POST /api/setup/backup-key': () => {
        calls += 1;
        return calls === 1
          ? { status: 503, body: { error: { code: 'BACKUP_KEYGEN_FAILED', message: 'x' } } }
          : { body: PAIR };
      },
    });
    renderApp('/');
    const user = userEvent.setup({ delay: null });
    await fillOwner(user);
    await user.click(await screen.findByRole('button', { name: 'Seguir' }));
    expect(await screen.findByText('No se pudo crear la clave')).toBeInTheDocument();
    expect(screen.getByText(/No se guardó nada/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByTestId('backup-key')).toBeInTheDocument();
  });
});
