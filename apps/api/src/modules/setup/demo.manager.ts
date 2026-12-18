// Proceso de datos de ejemplo (ADR 009 sección 13): un hijo `node server.mjs` con la base `kiosco_demo`.
// Reglas que no se pueden romper:
//  - El entorno del hijo se arma A MANO. NUNCA se hereda `process.env` (tiene las contraseñas reales).
//  - Muere si muere el padre (canal IPC), a los 60 min sin pedidos (lo controla el hijo) y en la parada ordenada.
//  - Uno solo a la vez: un segundo `start` devuelve la misma dirección.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import { ERROR_CODES } from '@kiosco/shared';
import { AppError } from '../../errors';

export interface DemoManagerOptions {
  logger: Logger;
  /** `DEMO_DATABASE_URL`. Sin ella el ejemplo no está instalado. */
  databaseUrl: string | null;
  /** `DEMO_PORT`: el que se prefiere; si está ocupado se toma otro libre. */
  preferredPort: number | null;
  /** Carpeta de adjuntos del ejemplo (`...\demo\uploads`). */
  uploadsDir: string;
  /** Datos no secretos que el hijo necesita. */
  nodeEnv: string;
  bcryptCost: number;
  logLevel: string;
  /** Archivo que arranca el hijo. Por defecto, `server.mjs` al lado de este código compilado. */
  entry?: string;
  /** Cuánto se espera a `/api/health` del hijo. */
  healthTimeoutMs?: number;
}

/** Variables del sistema que el hijo necesita para funcionar en Windows; nada más se copia del entorno propio. */
const PASS_THROUGH = ['SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'TZ'];

export function defaultServerEntry(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), 'server.mjs');
}

/** Un puerto libre en 127.0.0.1: el preferido si se puede, si no cualquiera. */
export function pickFreePort(preferred: number | null): Promise<number> {
  const tryListen = (port: number) =>
    new Promise<number>((resolvePort, reject) => {
      const srv = createServer();
      srv.once('error', reject);
      srv.listen(port, '127.0.0.1', () => {
        const address = srv.address();
        const chosen = typeof address === 'object' && address ? address.port : port;
        srv.close(() => resolvePort(chosen));
      });
    });
  return (preferred ? tryListen(preferred) : Promise.reject(new Error('sin preferido'))).catch(() =>
    tryListen(0),
  );
}

export class DemoManager {
  private child: ChildProcess | null = null;
  private port: number | null = null;
  private starting: Promise<string> | null = null;

  constructor(private readonly options: DemoManagerOptions) {}

  get available(): boolean {
    return this.options.databaseUrl !== null;
  }

  get running(): boolean {
    return this.child !== null && this.port !== null && !this.starting;
  }

  /** Entorno del hijo, armado a mano. Visible para los tests. */
  buildEnv(port: number): Record<string, string> {
    const o = this.options;
    const env: Record<string, string> = {};
    for (const name of PASS_THROUGH) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
    return {
      ...env,
      NODE_ENV: o.nodeEnv,
      LOG_LEVEL: o.logLevel,
      KIOSCO_DEMO: 'true',
      DATABASE_URL: o.databaseUrl ?? '',
      // Otra clave en cada arranque: las sesiones del ejemplo no valen en la base real.
      JWT_SECRET: randomBytes(48).toString('base64url'),
      BCRYPT_COST: String(o.bcryptCost),
      LOCAL_BIND: '127.0.0.1',
      LOCAL_PORT: String(port),
      // La puerta remota no se abre, pero su puerto no puede coincidir con el de la local.
      REMOTE_PORT: port === 3001 ? '3002' : '3001',
      LOCAL_CIDRS: '127.0.0.1/32,::1/128',
      LOCAL_ALLOWED_HOSTS: 'localhost',
      NETWORK_ACCESS_MODE: 'env',
      UPLOADS_DIR: o.uploadsDir,
    };
  }

  /** Arranca el ejemplo (o devuelve el que ya corre). */
  async start(): Promise<{ url: string; startedNow: boolean }> {
    if (this.starting) return { url: await this.starting, startedNow: false };
    if (this.child && this.port !== null) return { url: this.urlFor(this.port), startedNow: false };
    this.starting = this.spawnAndWait();
    try {
      return { url: await this.starting, startedNow: true };
    } finally {
      this.starting = null;
    }
  }

  private urlFor(port: number): string {
    return `http://localhost:${port}/`;
  }

  private async spawnAndWait(): Promise<string> {
    const { logger } = this.options;
    const fail = (): AppError =>
      new AppError(
        503,
        ERROR_CODES.DEMO_START_FAILED,
        'No se pudieron abrir los datos de ejemplo. Tus datos reales no se tocaron.',
      );
    let child: ChildProcess;
    let port: number;
    try {
      port = await pickFreePort(this.options.preferredPort);
      child = spawn(process.execPath, [this.options.entry ?? defaultServerEntry()], {
        env: this.buildEnv(port),
        // Canal IPC: si el padre muere, el hijo se entera y se apaga.
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        windowsHide: true,
        shell: false,
      });
    } catch (err) {
      logger.error({ err }, 'No se pudo arrancar el proceso de ejemplo');
      throw fail();
    }
    this.child = child;
    this.port = port;
    child.once('exit', (code) => {
      logger.info({ code }, 'El proceso de ejemplo terminó');
      if (this.child === child) {
        this.child = null;
        this.port = null;
      }
    });
    child.once('error', (err) => logger.error({ err }, 'Falló el proceso de ejemplo'));
    const ok = await this.waitForHealth(port, child, this.options.healthTimeoutMs ?? 30_000);
    if (!ok) {
      this.kill();
      logger.error('El proceso de ejemplo no respondió a tiempo');
      throw fail();
    }
    logger.info({ port }, 'Datos de ejemplo abiertos');
    return this.urlFor(port);
  }

  private async waitForHealth(
    port: number,
    child: ChildProcess,
    timeoutMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) return false;
      if (await this.pingHealth(port)) return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  }

  private pingHealth(port: number): Promise<boolean> {
    return new Promise((resolvePing) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/health',
          // El ejemplo solo acepta el nombre `localhost`.
          headers: { host: `localhost:${port}` },
          timeout: 2000,
        },
        (res) => {
          res.resume();
          resolvePing(res.statusCode === 200);
        },
      );
      req.once('timeout', () => req.destroy());
      req.once('error', () => resolvePing(false));
      req.end();
    });
  }

  private kill(): void {
    const child = this.child;
    this.child = null;
    this.port = null;
    if (child && child.exitCode === null) child.kill();
  }

  /** Parada ordenada de la API: le pide al hijo que cierre y, si no lo hace, lo corta. */
  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolveStop) => {
      const timer = setTimeout(() => {
        child.kill();
        resolveStop();
      }, 4000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolveStop();
      });
      if (child.connected) child.send({ type: 'shutdown' }, () => undefined);
      else child.kill();
    });
    this.child = null;
    this.port = null;
  }
}

/** Carpeta de adjuntos del ejemplo, hermana de la carpeta de adjuntos reales. */
export function demoUploadsDir(uploadsDir: string): string {
  return join(dirname(uploadsDir), 'demo', 'uploads');
}
