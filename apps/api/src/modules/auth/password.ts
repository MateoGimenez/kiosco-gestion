// Contraseñas con bcryptjs (ADR 001, 003 punto 7 y ADR 004). El costo sale de BCRYPT_COST.
// bcrypt gasta mucha CPU: corre en UN worker_thread aparte (el mostrador no se entera), de a una
// operación, con una cola corta. Si la cola se llena, 503 SERVER_BUSY.
import { Worker } from 'node:worker_threads';
import bcrypt from 'bcryptjs';
import type { Logger } from 'pino';
import { ERROR_CODES } from '@kiosco/shared';
import { AppError } from '../../errors';

/** Cuántas operaciones de bcrypt corren a la vez: el worker hace una por vez (ADR 004). */
const BCRYPT_CONCURRENCY = 1;
/** Cuántas pueden esperar su turno; más que esto se rechaza. */
const BCRYPT_MAX_QUEUE = 16;

/** Cola con concurrencia limitada. Exportada para poder probarla con otros números. */
export class LimitedQueue {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly concurrency: number,
    private readonly maxWaiting: number,
  ) {}

  /** Corre `task` cuando haya lugar. Si la cola de espera está llena, lanza 503 SERVER_BUSY. */
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      if (this.waiting.length >= this.maxWaiting) {
        throw new AppError(
          503,
          ERROR_CODES.SERVER_BUSY,
          'El sistema está ocupado. Probá de nuevo en unos segundos.',
          { retryAfterSeconds: 5 },
        );
      }
      // El lugar se traspasa directo al siguiente (running no baja entre uno y otro).
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }

  /** Estado actual (tests). */
  get stats(): { running: number; waiting: number } {
    return { running: this.running, waiting: this.waiting.length };
  }
}

/**
 * Tiempo máximo de UNA operación de bcrypt en el worker (ADR 006 sección 11, deuda B1). Constante del código, sin variable
 * de `.env` (como el ADR 004). Un login normal tarda menos de 1 s: si pasa de esto, el worker está colgado.
 */
export const BCRYPT_OP_TIMEOUT_MS = 10_000;

const bcryptQueue = new LimitedQueue(BCRYPT_CONCURRENCY, BCRYPT_MAX_QUEUE);

// --- Worker ---------------------------------------------------------------------------------

type WorkerRequest =
  | { op: 'hash'; password: string; cost: number }
  | { op: 'compare'; password: string; hash: string };
type WorkerResponse =
  { id: number; ok: true; result: string | boolean } | { id: number; ok: false };

interface Pending {
  resolve: (value: string | boolean) => void;
  reject: (err: unknown) => void;
  /** Corta la operación si el worker no contesta a tiempo (B1). */
  timer: NodeJS.Timeout;
}

/** Lo mínimo que se usa de un worker: así los tests pueden poner uno falso. */
export type BcryptWorkerLike = Pick<Worker, 'postMessage' | 'terminate' | 'unref' | 'on' | 'once'>;

let worker: BcryptWorkerLike | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
let opTimeoutMs = BCRYPT_OP_TIMEOUT_MS;
let createWorker: () => BcryptWorkerLike = () => new Worker(workerUrl());
let log: Pick<Logger, 'error'> | null = null;

/** El servidor le pasa su logger (el módulo no lo tiene). Sin logger, el aviso va a la consola. Nunca lleva datos de contraseñas. */
export function setBcryptLogger(logger: Pick<Logger, 'error'>): void {
  log = logger;
}

/** SOLO PARA TESTS: un worker falso y/o otro tiempo máximo. Sin argumentos, vuelve a lo normal y cierra el worker. */
export function configureBcryptWorkerForTests(options?: {
  createWorker?: () => BcryptWorkerLike;
  timeoutMs?: number;
}): void {
  failPending();
  worker = null;
  createWorker = options?.createWorker ?? (() => new Worker(workerUrl()));
  opTimeoutMs = options?.timeoutMs ?? BCRYPT_OP_TIMEOUT_MS;
}

const busyError = () =>
  new AppError(
    503,
    ERROR_CODES.SERVER_BUSY,
    'El sistema está ocupado. Probá de nuevo en unos segundos.',
    { retryAfterSeconds: 5 },
  );

/** Desde `src` (dev, tests) el worker es .ts; desde el build (`dist/server.mjs`) es .mjs. */
function workerUrl(): URL {
  const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'mjs';
  return new URL(`./bcrypt.worker.${ext}`, import.meta.url);
}

/** Rechaza todo lo pendiente con 503: el worker se cayó, se reinició o se cerró. */
function failPending(): void {
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(busyError());
  }
  pending.clear();
}

type GoneReason = 'error' | 'exit' | 'timeout';

/**
 * ÚNICO lugar donde se maneja que un worker dejó de servir (B2): `error`, `exit` y el corte por tiempo (B1) pasan por acá.
 * Si ese worker ya no es el actual (otro evento de la misma caída, o ya se reemplazó), NO hace nada: así una caída rechaza
 * lo pendiente UNA sola vez y deja un solo worker nuevo (el `error` seguido de `exit` de un mismo hilo no rechaza lo que
 * se pidió al worker nuevo).
 * Decisión B1: ante un tiempo agotado SIEMPRE se termina el worker y se crea otro: bcrypt corre sincrónico y no se puede
 * cancelar, así que un hilo colgado trabaría todos los logins que vengan; reiniciarlo es la única forma de destrabarlo.
 */
function onWorkerGone(gone: BcryptWorkerLike, reason: GoneReason): void {
  if (worker !== gone) return;
  worker = null;
  // Sin datos: solo el motivo (los mensajes del worker traen contraseñas).
  const message = `El worker de bcrypt se ${reason === 'timeout' ? 'reinició por tiempo agotado' : 'cayó'} (${reason}).`;
  if (log) log.error({ reason }, message);
  else console.error(message);
  if (reason === 'timeout') void Promise.resolve(gone.terminate()).catch(() => undefined);
  failPending();
}

function getWorker(): BcryptWorkerLike {
  if (worker) return worker;
  const w = createWorker();
  // No mantiene vivo el proceso por sí solo: el apagado lo cierra con `closeBcryptWorker`.
  w.unref();
  w.on('message', (msg: WorkerResponse) => {
    const p = pending.get(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error('bcrypt falló.'));
  });
  w.once('error', () => onWorkerGone(w, 'error'));
  w.once('exit', () => onWorkerGone(w, 'exit'));
  worker = w;
  return w;
}

/**
 * Al worker le llega UNA operación por vez: el hilo de bcrypt es sincrónico, así que lo que se manda mientras otra
 * trabaja solo espera. Esa espera NO cuenta para el tiempo máximo (B1) ni se rechaza si el worker se reinicia por otra
 * operación: el reloj arranca recién cuando la operación se le entrega al worker.
 */
let workerTail: Promise<unknown> | null = null;

function callWorker(request: WorkerRequest): Promise<string | boolean> {
  // Sin nada en vuelo se le entrega ya mismo (sin esperar un turno del bucle de eventos).
  const run = workerTail ? workerTail.then(() => callWorkerNow(request)) : callWorkerNow(request);
  const tail: Promise<unknown> = run.then(
    () => undefined,
    () => undefined,
  );
  workerTail = tail;
  void tail.then(() => {
    if (workerTail === tail) workerTail = null;
  });
  return run;
}

function callWorkerNow(request: WorkerRequest): Promise<string | boolean> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    let target: BcryptWorkerLike;
    try {
      target = getWorker();
    } catch (err) {
      reject(err);
      return;
    }
    // B1: si el worker no contesta a tiempo, esta operación y las pendientes dan 503 y se reinicia el worker.
    const timer = setTimeout(() => onWorkerGone(target, 'timeout'), opTimeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      target.postMessage({ id, ...request });
    } catch (err) {
      clearTimeout(timer);
      pending.delete(id);
      reject(err);
    }
  });
}

/** Crea el worker al arrancar la API (si no, se crea con el primer login). */
export function startBcryptWorker(): void {
  getWorker();
}

/** Cierra el worker al apagar el servidor. Lo pendiente da 503. Se puede volver a usar después (crea otro). */
export async function closeBcryptWorker(): Promise<void> {
  const w = worker;
  worker = null;
  failPending();
  if (w) await w.terminate();
}

export function hashPassword(password: string, cost: number): Promise<string> {
  return bcryptQueue.run(async () => (await callWorker({ op: 'hash', password, cost })) as string);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcryptQueue.run(
    async () => (await callWorker({ op: 'compare', password, hash })) as boolean,
  );
}

/** Costo con el que se generó un hash guardado (NaN si no es un hash bcrypt válido). */
export function hashCost(hash: string): number {
  try {
    return bcrypt.getRounds(hash);
  } catch {
    return Number.NaN;
  }
}

/** Último costo visto en un hash guardado de verdad (el del relleno tiene que parecerse a ese). */
let lastStoredCost: number | undefined;

export function noteStoredCost(hash: string): void {
  const cost = hashCost(hash);
  if (Number.isInteger(cost)) lastStoredCost = cost;
}

const dummyHashes = new Map<number, Promise<string>>();

/**
 * Hash de relleno para comparar cuando el usuario no existe, así el login tarda lo mismo y no
 * revela quién existe. Usa el costo de los hashes guardados (el último visto) y, si todavía no
 * vio ninguno, el configurado: así, si BCRYPT_COST cambia, el relleno no delata a los inexistentes.
 */
export function getDummyHash(configuredCost: number): Promise<string> {
  const cost = lastStoredCost ?? configuredCost;
  let hash = dummyHashes.get(cost);
  if (!hash) {
    // Una sola vez por costo: va directo al worker (que hace una operación por vez), sin pasar por la cola.
    hash = callWorker({
      op: 'hash',
      password: `relleno-${Math.random()}-${Date.now()}`,
      cost,
    }) as Promise<string>;
    dummyHashes.set(cost, hash);
    // Si falló (worker caído), no se queda guardado el error: el próximo login lo vuelve a pedir.
    hash.catch(() => dummyHashes.delete(cost));
  }
  return hash;
}
