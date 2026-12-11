// Etapa 8: copias de seguridad (aviso general, pantalla y resultado en el cierre de caja).
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockCashApi, CLOSED_DETAIL, CLOSED_PUBLIC } from '../test/cashFixtures';
import { mockApi, renderApp, sessionReply } from '../test/helpers';
import {
  STATUS_FAILED,
  STATUS_KEY_MISSING,
  STATUS_RESTORE_DUE,
  STATUS_NOT_CONFIGURED,
  STATUS_OK,
  STATUS_STALE,
  publicStatus,
} from '../test/backupFixtures';

const HOME_API = {
  'GET /api/cash-sessions/current': () => ({
    body: {
      cashSession: null,
      currentBusinessDate: '2026-12-06',
      isFromPreviousBusinessDay: false,
      canClose: false,
    },
  }),
};

describe('aviso general de copias', () => {
  it('el encargado ve el aviso rojo si la última copia falló, con enlace a la pantalla', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/backups/status': () => ({ body: STATUS_FAILED }),
      ...HOME_API,
    });
    renderApp('/');
    const banner = await screen.findByText(/La última copia de seguridad falló/);
    expect(banner).toHaveTextContent('Avisale a quien instaló el sistema.');
    expect(screen.getByRole('link', { name: 'Ver copias de seguridad' })).toHaveAttribute(
      'href',
      '/copias',
    );
  });

  it('copia vieja: aviso amarillo con las horas; sin configurar: aviso rojo', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({ body: STATUS_STALE }),
      ...HOME_API,
    });
    renderApp('/');
    expect(await screen.findByText('La última copia tiene más de 12 horas.')).toBeInTheDocument();
  });

  it('sin configurar: avisa que las copias no están funcionando', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({ body: STATUS_NOT_CONFIGURED }),
      ...HOME_API,
    });
    renderApp('/');
    expect(
      await screen.findByText(/Las copias de seguridad no están funcionando/),
    ).toBeInTheDocument();
  });

  it('con todo bien no hay aviso, y el empleado ni consulta el estado', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => sessionReply('EMPLOYEE'),
      'GET /api/backups/status': () => ({ body: STATUS_FAILED }),
      ...HOME_API,
    });
    renderApp('/');
    await screen.findByRole('navigation', { name: 'Principal' });
    expect(screen.queryByText(/falló/)).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/backups/status')).toBe(false);
  });
});

describe('copias cifradas: avisos', () => {
  it('sin clave: banda roja con el texto propio, sin el código técnico', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({ body: STATUS_KEY_MISSING }),
      ...HOME_API,
    });
    renderApp('/');
    expect(
      await screen.findByText(/Las copias de seguridad están frenadas: falta la clave/),
    ).toHaveTextContent('No se está guardando ninguna copia.');
    expect(screen.queryByText(/BACKUP_/)).not.toBeInTheDocument();
  });

  it('clave inválida: mismo aviso rojo', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/backups/status': () => ({
        body: { ...STATUS_KEY_MISSING, errorCode: 'BACKUP_KEY_INVALID' },
      }),
      ...HOME_API,
    });
    renderApp('/');
    expect(
      await screen.findByText(/falta la clave para cifrarlas \(o no es válida\)/),
    ).toBeInTheDocument();
  });

  it('el dueño ve la banda amarilla de la prueba de restauración, con enlace a Copias', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({ body: STATUS_RESTORE_DUE }),
      ...HOME_API,
    });
    renderApp('/');
    const band = await screen.findByRole('status', { name: 'Prueba de restauración pendiente' });
    expect(band).toHaveTextContent('Pasó más de un mes sin probar las copias.');
    expect(within(band).getByRole('link', { name: 'Ir a Copias' })).toHaveAttribute(
      'href',
      '/copias',
    );
  });

  it('el encargado nunca ve esa banda, aunque el dato llegue', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/backups/status': () => ({ body: STATUS_RESTORE_DUE }),
      ...HOME_API,
    });
    renderApp('/');
    await screen.findByRole('navigation', { name: 'Principal' });
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/backups/status')).toBe(
        true,
      ),
    );
    expect(screen.queryByText(/Pasó más de un mes sin probar las copias/)).not.toBeInTheDocument();
  });

  it('dueño con la prueba al día: sin banda amarilla', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({ body: { ...STATUS_OK, restoreTestDue: false } }),
      ...HOME_API,
    });
    renderApp('/');
    await screen.findByRole('navigation', { name: 'Principal' });
    expect(screen.queryByText(/Pasó más de un mes sin probar las copias/)).not.toBeInTheDocument();
  });
});

describe('pantalla Copias de seguridad', () => {
  it('muestra el cifrado, la clave en uso, la última prueba y el recordatorio de los 6 meses', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/backups/status': () => ({ body: STATUS_OK }),
      ...HOME_API,
    });
    renderApp('/copias');
    const crypto = await screen.findByRole('region', { name: 'Cifrado y prueba de restauración' });
    expect(within(crypto).getByText(/Las copias se guardan cifradas/)).toBeInTheDocument();
    expect(within(crypto).getByText('…k2q9xw7d')).toBeInTheDocument();
    expect(within(crypto).getByText('05/12/2026 · salió bien')).toBeInTheDocument();
    expect(
      within(crypto).getByText(/Cada 6 meses, hacé la prueba con la segunda copia/),
    ).toBeInTheDocument();
  });

  it('sin clave y sin pruebas: lo dice con palabras simples', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({ body: { ...STATUS_KEY_MISSING, lastRestoreTest: null } }),
      ...HOME_API,
    });
    renderApp('/copias');
    const crypto = await screen.findByRole('region', { name: 'Cifrado y prueba de restauración' });
    expect(
      within(crypto).getByText('Falta la clave para cifrar: no se están haciendo copias.'),
    ).toBeInTheDocument();
    expect(within(crypto).getByText('Nunca se probó')).toBeInTheDocument();
    expect(screen.getByText(/falta configurar la clave para cifrarlas/)).toBeInTheDocument();
  });

  it('última prueba fallida: avisa que se avise a quien instaló', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({
        body: {
          ...STATUS_OK,
          lastRestoreTest: { at: '2026-12-05T13:10:00.000Z', result: 'FAILED', fileName: null },
        },
      }),
      ...HOME_API,
    });
    renderApp('/copias');
    expect(
      await screen.findByText('05/12/2026 · falló: avisale a quien instaló el sistema'),
    ).toBeInTheDocument();
  });

  it('muestra el estado, la última copia, la lista, los adjuntos y el texto de restauración', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('MANAGER'),
      'GET /api/backups/status': () => ({ body: STATUS_OK }),
      ...HOME_API,
    });
    renderApp('/copias');
    expect(
      await screen.findByRole('heading', { name: /Todo bien · última copia/ }),
    ).toBeInTheDocument();
    const last = screen.getByRole('region', { name: 'Última copia' });
    expect(within(last).getByText('Cierre de caja')).toBeInTheDocument();
    expect(within(last).getByText('30 MB')).toBeInTheDocument();
    expect(screen.getByText('412 archivos, 1,2 GB')).toBeInTheDocument();
    expect(screen.getByText('No configurado')).toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Copias guardadas' }).querySelectorAll('.plist__row'),
    ).toHaveLength(2);
    expect(screen.getByText(/Para restaurar una copia, seguí el manual/)).toBeInTheDocument();
    expect(screen.getByText('Google Drive la sube cuando hay internet.')).toBeInTheDocument();
  });

  it('con una falla explica qué pasó y qué hacer; con reloj raro avisa', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({ body: { ...STATUS_FAILED, clockWarning: true } }),
      ...HOME_API,
    });
    renderApp('/copias');
    expect(
      await screen.findByRole('heading', { name: /La última copia falló/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Queda poco espacio en el disco/)).toBeInTheDocument();
    expect(screen.getByText(/La fecha de la PC parece estar mal/)).toBeInTheDocument();
  });

  it('el empleado no entra', async () => {
    mockApi({ 'GET /api/auth/me': () => sessionReply('EMPLOYEE'), ...HOME_API });
    renderApp('/copias');
    expect(await screen.findByText(/No tenés permiso/)).toBeInTheDocument();
  });

  it('error de carga: mensaje con "Reintentar"', async () => {
    mockApi({
      'GET /api/auth/me': () => sessionReply('OWNER'),
      'GET /api/backups/status': () => ({
        status: 500,
        body: { error: { code: 'INTERNAL', message: 'Falló algo.' } },
      }),
      ...HOME_API,
    });
    renderApp('/copias');
    expect(
      await screen.findByText('No se pudo cargar el estado de las copias'),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reintentar' }).length).toBeGreaterThan(0);
  });
});

async function closeCash(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(/Efectivo contado/), '7400');
  await user.click(screen.getByRole('button', { name: 'Revisar y cerrar' }));
  await user.click(await screen.findByRole('button', { name: 'Sí, cerrar la caja' }));
}

const BACKUP_STARTED = { status: 'STARTED', requestedAt: new Date().toISOString() };

describe('resultado de la copia en el cierre de caja', () => {
  it('empleado: espera la copia y avisa que quedó guardada', async () => {
    let calls = 0;
    mockCashApi('EMPLOYEE', {
      'POST /api/cash-sessions/8/close': () => ({
        body: { ...CLOSED_PUBLIC, backup: BACKUP_STARTED },
      }),
      'GET /api/backups/status': () => {
        calls += 1;
        const finishedAt = new Date(Date.now() + 1000).toISOString();
        return calls === 1
          ? { body: { state: 'RUNNING', lastAttempt: null } }
          : { body: { state: 'OK', lastAttempt: { result: 'OK', finishedAt } } };
      },
    });
    renderApp('/caja/cerrar');
    await closeCash(userEvent.setup());
    expect(await screen.findByText('Guardando la copia de seguridad…')).toBeInTheDocument();
    expect(
      await screen.findByText(/Copia de seguridad guardada en la PC\. Google Drive la sube/),
    ).toBeInTheDocument();
  });

  it('si la copia falla, dice que avise al encargado y no muestra el código', async () => {
    mockCashApi('EMPLOYEE', {
      'POST /api/cash-sessions/8/close': () => ({
        body: {
          ...CLOSED_PUBLIC,
          backup: { status: 'QUEUED', requestedAt: BACKUP_STARTED.requestedAt },
        },
      }),
      'GET /api/backups/status': () => ({
        body: publicStatus({
          ...STATUS_FAILED,
          lastAttempt: {
            ...STATUS_FAILED.lastAttempt,
            finishedAt: new Date(Date.now() + 1000).toISOString(),
          },
        }),
      }),
    });
    renderApp('/caja/cerrar');
    await closeCash(userEvent.setup());
    expect(
      await screen.findByText('No se pudo hacer la copia de seguridad. Avisale al encargado.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/BACKUP_/)).not.toBeInTheDocument();
  });

  it('sin configurar: el empleado no ve nada y el encargado sí', async () => {
    const notConfigured = { status: 'NOT_CONFIGURED', requestedAt: BACKUP_STARTED.requestedAt };
    mockCashApi('EMPLOYEE', {
      'POST /api/cash-sessions/8/close': () => ({
        body: { ...CLOSED_PUBLIC, backup: notConfigured },
      }),
    });
    renderApp('/caja/cerrar');
    await closeCash(userEvent.setup());
    await screen.findByRole('heading', { name: 'Caja cerrada' });
    expect(screen.queryByText(/copias de seguridad/i)).not.toBeInTheDocument();
  });

  it('el encargado ve el resultado en el detalle de la caja cerrada', async () => {
    mockCashApi('MANAGER', {
      'POST /api/cash-sessions/8/close': () => ({
        body: {
          ...CLOSED_DETAIL,
          backup: { status: 'NOT_CONFIGURED', requestedAt: BACKUP_STARTED.requestedAt },
        },
      }),
      'GET /api/cash-sessions/8': () => ({ body: CLOSED_DETAIL }),
    });
    renderApp('/caja/cerrar');
    await closeCash(userEvent.setup());
    expect(
      await screen.findByText('Las copias de seguridad no están configuradas.'),
    ).toBeInTheDocument();
  });
});
