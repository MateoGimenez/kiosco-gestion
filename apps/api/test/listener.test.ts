// Escucha de la puerta local que cambia sin reiniciar (ADR 009 sección 12).
import { createServer, request, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import { ListenError, LocalListener } from '../src/listener';

const logger = pino({ level: 'silent' });
const handler = (_req: unknown, res: { end: (s: string) => void }) => res.end('ok');

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as { port: number }).port;
  await new Promise((r) => s.close(r));
  return port;
}

function get(host: string, port: number): Promise<number | string> {
  return new Promise((resolve) => {
    const req = request({ host, port, path: '/', agent: false, timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.once('error', (err) => resolve((err as NodeJS.ErrnoException).code ?? 'error'));
    req.once('timeout', () => req.destroy());
    req.end();
  });
}

/** Una IP de otra placa de la PC (no loopback), si hay. */
const otherIp = Object.values(networkInterfaces())
  .flat()
  .find((n) => n && !n.internal && n.family === 'IPv4')?.address;

let listener: LocalListener | undefined;
let blocker: Server | undefined;
afterEach(async () => {
  await Promise.all(listener?.closeAll() ?? []);
  listener = undefined;
  await new Promise((r) => (blocker ? blocker.close(r) : r(null)));
  blocker = undefined;
});

describe('LocalListener', () => {
  it('abre en loopback, pasa a 0.0.0.0 y vuelve sin reiniciar', async () => {
    const port = await freePort();
    listener = new LocalListener(handler as never, port, logger);
    await listener.start('127.0.0.1');
    expect(await get('127.0.0.1', port)).toBe(200);
    if (otherIp) expect(await get(otherIp, port)).toBe('ECONNREFUSED');

    await listener.rebind('0.0.0.0');
    expect(listener.bind).toBe('0.0.0.0');
    expect(await get('127.0.0.1', port)).toBe(200);
    if (otherIp) expect(await get(otherIp, port)).toBe(200);

    await listener.rebind('127.0.0.1');
    expect(await get('127.0.0.1', port)).toBe(200);
    if (otherIp) expect(await get(otherIp, port)).toBe('ECONNREFUSED');
  });

  it('si no puede abrir la nueva, vuelve a la anterior y lanza ListenError', async () => {
    const port = await freePort();
    listener = new LocalListener(handler as never, port, logger);
    await listener.start('127.0.0.1');
    // Algo en 127.0.0.2:<puerto> impide abrir 0.0.0.0:<puerto>.
    blocker = createServer();
    await new Promise<void>((resolve, reject) => {
      blocker!.once('error', reject);
      blocker!.listen(port, '127.0.0.2', resolve);
    });
    await expect(listener.rebind('0.0.0.0')).rejects.toBeInstanceOf(ListenError);
    expect(listener.bind).toBe('127.0.0.1');
    expect(await get('127.0.0.1', port)).toBe(200);
  });

  it('si fallan la escucha nueva Y la vuelta atrás, avisa que hay que reiniciar (onFatal)', async () => {
    const port = await freePort();
    let fatal = 0;
    listener = new LocalListener(handler as never, port, logger, () => {
      fatal += 1;
    });
    await listener.start('127.0.0.1');
    // Después de arrancar, no se puede abrir ninguna escucha más (ni la nueva ni la anterior).
    (listener as unknown as { open: () => Promise<never> }).open = () =>
      Promise.reject(new Error('no se puede abrir'));
    await expect(listener.rebind('0.0.0.0')).rejects.toBeInstanceOf(ListenError);
    expect(fatal).toBe(1);
    expect(listener.bind).toBeNull();
  });

  it('cutNonLoopbackConnections no corta las conexiones de la propia PC', async () => {
    const port = await freePort();
    listener = new LocalListener(handler as never, port, logger);
    await listener.start('127.0.0.1');
    expect(await get('127.0.0.1', port)).toBe(200);
    listener.cutNonLoopbackConnections();
    expect(await get('127.0.0.1', port)).toBe(200);
  });
});
