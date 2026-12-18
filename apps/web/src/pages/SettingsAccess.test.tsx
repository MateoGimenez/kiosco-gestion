import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SETTINGS } from '../test/catalogFixtures';
import { mockApi, renderApp, sessionReply } from '../test/helpers';

const OFF = {
  managed: true,
  enabled: false,
  addresses: [],
  networks: [],
  pendingNetworks: ['192.168.1.0/24'],
  ignoredNetworks: [],
  canChange: true,
};
const ON = {
  ...OFF,
  enabled: true,
  addresses: ['http://192.168.1.34:3700'],
  networks: ['192.168.1.0/24'],
  pendingNetworks: [],
};
const FOLDERS = {
  backupDir: 'C:\\KioscoCopias',
  backupDirIsDefault: true,
  backupExtraDir: 'E:\\KioscoCopias',
  extraDirAvailable: false,
  canChange: true,
};

function base(extra: Parameters<typeof mockApi>[0]) {
  return mockApi({
    'GET /api/auth/me': () => sessionReply('OWNER'),
    'GET /api/settings': () => ({ body: SETTINGS }),
    'GET /api/settings/payment-methods': () => ({ body: { items: [] } }),
    ...extra,
  });
}

describe('Configuración: acceso desde otros dispositivos', () => {
  it('viene apagado; al prenderlo muestra la dirección y el aviso de la red Pública', async () => {
    let sent: unknown;
    base({
      'GET /api/settings/network-access': () => ({ body: OFF }),
      'PUT /api/settings/network-access': (init) => {
        sent = JSON.parse(String(init?.body));
        return { body: ON };
      },
    });
    renderApp('/configuracion');
    const user = userEvent.setup({ delay: null });
    const toggle = await screen.findByRole('switch', {
      name: /Permitir que entren otros dispositivos/,
    });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Apagado')).toBeInTheDocument();
    expect(screen.queryByText('http://192.168.1.34:3700')).not.toBeInTheDocument();

    await user.click(toggle);
    // Antes de prender se elige la red del local (la que parece el WiFi viene marcada).
    expect(sent).toBeUndefined();
    expect(screen.getByRole('checkbox', { name: 'Red del local: 192.168.1.x' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Prender el acceso' }));
    expect(await screen.findByText('http://192.168.1.34:3700')).toBeInTheDocument();
    expect(sent).toEqual({ enabled: true, cidrs: ['192.168.1.0/24'] });
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/Windows tenga esta red como "Pública"/)).toBeInTheDocument();
  });

  it('desde otro equipo queda deshabilitado y explica por qué', async () => {
    base({ 'GET /api/settings/network-access': () => ({ body: { ...OFF, canChange: false } }) });
    renderApp('/configuracion');
    const toggle = await screen.findByRole('switch');
    expect(toggle).toBeDisabled();
    expect(
      screen.getByText(/Solo se puede cambiar desde la computadora del kiosco/),
    ).toBeInTheDocument();
  });

  it('si el cambio falla, dice que todo sigue como estaba', async () => {
    base({
      'GET /api/settings/network-access': () => ({ body: OFF }),
      'PUT /api/settings/network-access': () => ({
        status: 503,
        body: { error: { code: 'NETWORK_LISTEN_FAILED', message: 'x' } },
      }),
    });
    renderApp('/configuracion');
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('switch'));
    await user.click(screen.getByRole('button', { name: 'Prender el acceso' }));
    expect(await screen.findByText(/Todo sigue como estaba/)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });

  it('con más de una red explica que se marque solo la del WiFi y manda solo las marcadas', async () => {
    let sent: unknown;
    base({
      'GET /api/settings/network-access': () => ({
        body: { ...OFF, pendingNetworks: ['172.20.0.0/16', '192.168.1.0/24'] },
      }),
      'PUT /api/settings/network-access': (init) => {
        sent = JSON.parse(String(init?.body));
        return { body: ON };
      },
    });
    renderApp('/configuracion');
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('switch'));
    expect(screen.getByText(/Marcá solo la del WiFi del local/)).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'Red del local: 172.20.0.0/16' }),
    ).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Prender el acceso' }));
    await screen.findByText('http://192.168.1.34:3700');
    expect(sent).toEqual({ enabled: true, cidrs: ['192.168.1.0/24'] });
  });

  it('con el acceso prendido avisa de una red nueva y no entra hasta confirmarla', async () => {
    let sent: unknown;
    base({
      'GET /api/settings/network-access': () => ({
        body: { ...ON, pendingNetworks: ['172.20.0.0/16'] },
      }),
      'PUT /api/settings/network-access': (init) => {
        sent = JSON.parse(String(init?.body));
        return { body: { ...ON, networks: ['192.168.1.0/24', '172.20.0.0/16'] } };
      },
    });
    renderApp('/configuracion');
    const user = userEvent.setup({ delay: null });
    expect(
      await screen.findByText(
        /Encontramos otra red conectada a esta computadora. No puede entrar hasta que la confirmes/,
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirmar esta red' }));
    await waitFor(() =>
      expect(sent).toEqual({ enabled: true, cidrs: ['192.168.1.0/24', '172.20.0.0/16'] }),
    );
    await waitFor(() => expect(screen.queryByText(/Encontramos otra red/)).not.toBeInTheDocument());
  });

  it('si no hay ninguna red detectada, no prende y avisa', async () => {
    base({ 'GET /api/settings/network-access': () => ({ body: { ...OFF, pendingNetworks: [] } }) });
    renderApp('/configuracion');
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('switch'));
    expect(screen.getByText(/No encontramos la red del local/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prender el acceso' })).toBeDisabled();
  });

  it('en el modo de ejemplo (404) la sección no aparece', async () => {
    base({});
    renderApp('/configuracion');
    await screen.findByText('Configuración');
    await screen.findByLabelText('Nombre del negocio');
    expect(screen.queryByText('Acceso desde otros dispositivos')).not.toBeInTheDocument();
  });
});

describe('Configuración: carpetas de las copias', () => {
  it('muestra el pendrive desconectado y guarda cambios', async () => {
    let sent: unknown;
    base({
      'GET /api/settings/network-access': () => ({ body: OFF }),
      'GET /api/settings/backup-folders': () => ({ body: FOLDERS }),
      'PUT /api/settings/backup-folders': (init) => {
        sent = JSON.parse(String(init?.body));
        return { body: { ...FOLDERS, backupExtraDir: 'F:\\Copias', extraDirAvailable: true } };
      },
    });
    renderApp('/configuracion');
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByText(/El pendrive no está enchufado/)).toBeInTheDocument();
    const usb = screen.getByLabelText('Carpeta en el pendrive (opcional)');
    await user.clear(usb);
    await user.type(usb, 'F:\\Copias');
    await user.click(screen.getByRole('button', { name: 'Guardar carpetas' }));
    expect(
      await screen.findByText(/Las próximas copias van a las carpetas nuevas/),
    ).toBeInTheDocument();
    expect(sent).toEqual({ backupDir: null, backupExtraDir: 'F:\\Copias' });
  });

  it('si la carpeta no sirve, dice por qué en el campo', async () => {
    base({
      'GET /api/settings/network-access': () => ({ body: OFF }),
      'GET /api/settings/backup-folders': () => ({ body: { ...FOLDERS, extraDirAvailable: true } }),
      'PUT /api/settings/backup-folders': () => ({
        status: 422,
        body: {
          error: {
            code: 'BACKUP_FOLDER_INVALID',
            message: 'x',
            details: { field: 'backupExtraDir', reason: 'NOT_WRITABLE' },
          },
        },
      }),
    });
    renderApp('/configuracion');
    const user = userEvent.setup({ delay: null });
    const usb = await screen.findByLabelText('Carpeta en el pendrive (opcional)');
    await user.clear(usb);
    await user.type(usb, 'G:\\Nada');
    await user.click(screen.getByRole('button', { name: 'Guardar carpetas' }));
    const field = usb.parentElement as HTMLElement;
    expect(
      await within(field).findByText(/No se pudo guardar nada en esa carpeta/),
    ).toBeInTheDocument();
  });

  it('desde otro equipo los campos quedan deshabilitados', async () => {
    base({
      'GET /api/settings/network-access': () => ({ body: OFF }),
      'GET /api/settings/backup-folders': () => ({ body: { ...FOLDERS, canChange: false } }),
    });
    renderApp('/configuracion');
    expect(await screen.findByLabelText('Carpeta principal')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Guardar carpetas' })).not.toBeInTheDocument();
  });
});
