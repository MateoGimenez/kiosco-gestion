// Deuda B1 y B2 del worker de bcrypt (ADR 006 sección 11 y ADR 004). Con un worker FALSO que se puede colgar o caer.
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BCRYPT_OP_TIMEOUT_MS,
  configureBcryptWorkerForTests,
  getDummyHash,
  hashPassword,
  verifyPassword,
  type BcryptWorkerLike,
} from '../src/modules/auth/password';

/** Worker falso: guarda lo que le llega y contesta lo que el test quiera. */
class FakeWorker extends EventEmitter {
  posted: { id: number; op: string }[] = [];
  terminated = false;
  constructor(private readonly behavior: 'answer' | 'hang') {
    super();
  }
  unref() {
    return this;
  }
  postMessage(msg: { id: number; op: string }) {
    this.posted.push(msg);
    if (this.behavior === 'answer') {
      setImmediate(() =>
        this.emit('message', {
          id: msg.id,
          ok: true,
          result: msg.op === 'hash' ? 'hash-ok' : true,
        }),
      );
    }
  }
  terminate() {
    this.terminated = true;
    return Promise.resolve(0);
  }
}

function setup(behaviors: ('answer' | 'hang')[], timeoutMs = 60) {
  const created: FakeWorker[] = [];
  const factory = vi.fn(() => {
    const w = new FakeWorker(behaviors[Math.min(created.length, behaviors.length - 1)]!);
    created.push(w);
    return w as unknown as BcryptWorkerLike;
  });
  configureBcryptWorkerForTests({ createWorker: factory, timeoutMs });
  return { created, factory };
}

afterEach(() => configureBcryptWorkerForTests());

describe('B1: tiempo máximo por operación', () => {
  it('el tiempo máximo es una constante de 10 segundos', () => {
    expect(BCRYPT_OP_TIMEOUT_MS).toBe(10_000);
  });

  it('con un worker que nunca contesta, la operación da 503 SERVER_BUSY y el siguiente login funciona', async () => {
    const { created, factory } = setup(['hang', 'answer']);
    const started = Date.now();
    await expect(verifyPassword('clave', 'hash')).rejects.toMatchObject({
      status: 503,
      code: 'SERVER_BUSY',
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
    // El worker colgado se terminó y se creó otro para lo que venga.
    expect(created[0]!.terminated).toBe(true);
    await expect(verifyPassword('clave', 'hash')).resolves.toBe(true);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('una operación que contesta a tiempo no se corta', async () => {
    const { factory } = setup(['answer'], 500);
    await expect(hashPassword('clave', 4)).resolves.toBe('hash-ok');
    await new Promise((r) => setTimeout(r, 600)); // pasa el tiempo máximo sin pendientes: no pasa nada
    expect(factory).toHaveBeenCalledTimes(1);
  });
});

describe('B2: una caída rechaza lo pendiente una sola vez y deja un solo worker nuevo', () => {
  it('`error` seguido de `exit` del mismo worker', async () => {
    const { created, factory } = setup(['hang', 'answer'], 5_000);
    const first = verifyPassword('clave', 'hash');
    const second = verifyPassword('otra', 'hash'); // espera en la cola (concurrencia 1)
    const results = Promise.allSettled([first, second]);
    await new Promise((r) => setImmediate(r));
    const dead = created[0]!;
    dead.emit('error', new Error('se cayó'));
    dead.emit('exit', 1);
    const [r1, r2] = await results;
    expect(r1).toMatchObject({ status: 'rejected', reason: { status: 503, code: 'SERVER_BUSY' } });
    // La segunda pasó al worker nuevo y NO fue rechazada por el `exit` repetido del viejo.
    expect(r2).toMatchObject({ status: 'fulfilled', value: true });
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('un `exit` tardío del worker viejo no rechaza lo pedido al nuevo', async () => {
    const { created, factory } = setup(['hang', 'answer'], 5_000);
    const first = verifyPassword('a', 'h');
    await new Promise((r) => setImmediate(r));
    const dead = created[0]!;
    dead.emit('error', new Error('x'));
    await expect(first).rejects.toMatchObject({ status: 503 });
    const next = verifyPassword('b', 'h'); // crea el worker nuevo
    dead.emit('exit', 1); // llega tarde
    await expect(next).resolves.toBe(true);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('el corte por tiempo y un `exit` posterior tampoco duplican nada', async () => {
    const { created, factory } = setup(['hang', 'answer']);
    await expect(verifyPassword('a', 'h')).rejects.toMatchObject({ status: 503 });
    created[0]!.emit('exit', 0);
    await expect(verifyPassword('b', 'h')).resolves.toBe(true);
    expect(factory).toHaveBeenCalledTimes(2);
  });
});

/** Worker falso que atiende de a UNO, en orden, y tarda `workMs` en cada mensaje (como el hilo real de bcrypt). */
class SequentialWorker extends EventEmitter {
  private chain: Promise<void> = Promise.resolve();
  terminated = false;
  constructor(private readonly workMs: number) {
    super();
  }
  unref() {
    return this;
  }
  postMessage(msg: { id: number; op: string }) {
    this.chain = this.chain.then(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            if (!this.terminated)
              this.emit('message', {
                id: msg.id,
                ok: true,
                result: msg.op === 'hash' ? 'hash-ok' : true,
              });
            resolve();
          }, this.workMs),
        ),
    );
  }
  terminate() {
    this.terminated = true;
    return Promise.resolve(0);
  }
}

describe('hallazgo 10: el tiempo máximo cuenta desde que la operación EMPIEZA, no desde que se pide', () => {
  it('un relleno pedido mientras otra operación está en el worker no se corta por esa espera, y nada se reinicia', async () => {
    const created: SequentialWorker[] = [];
    const factory = vi.fn(() => {
      const w = new SequentialWorker(250);
      created.push(w);
      return w as unknown as BcryptWorkerLike;
    });
    configureBcryptWorkerForTests({ createWorker: factory, timeoutMs: 300 });
    const login = verifyPassword('clave', 'hash'); // ocupa el worker 250 ms
    await new Promise((r) => setTimeout(r, 100));
    // Pedido a mitad de la anterior: espera su turno (150 ms) y recién después trabaja 250 ms (< 300).
    const dummy = getDummyHash(9);
    await expect(login).resolves.toBe(true);
    await expect(dummy).resolves.toBe('hash-ok');
    expect(factory).toHaveBeenCalledTimes(1);
    expect(created[0]!.terminated).toBe(false);
  });

  it('una operación que de verdad se cuelga sigue dando 503 y reinicia el worker (B1)', async () => {
    const { created } = setup(['hang', 'answer'], 60);
    await expect(verifyPassword('clave', 'hash')).rejects.toMatchObject({ status: 503 });
    expect(created[0]!.terminated).toBe(true);
  });

  it('si la operación colgada tenía otra esperando su turno, esa otra no se rechaza: corre en el worker nuevo', async () => {
    const { created } = setup(['hang', 'answer'], 80);
    const first = verifyPassword('clave', 'hash'); // se cuelga
    await new Promise((r) => setTimeout(r, 10));
    const dummy = getDummyHash(11); // directo al worker: espera su turno detrás de la colgada
    await expect(first).rejects.toMatchObject({ status: 503 });
    await expect(dummy).resolves.toBe('hash-ok');
    expect(created).toHaveLength(2);
  });
});
