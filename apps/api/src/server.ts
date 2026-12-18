// Arranque de la API: levanta la puerta local y, si está habilitada, la remota.
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import { createApp, type CreateAppOptions } from './app';
import type { Channel } from './channel';
import { ConfigError, loadConfig, loadRootEnvFile } from './config';
import { disconnectPrisma, getPrisma } from './db/prisma';
import type { PrismaClient } from './generated/client';
import { LocalListener } from './listener';
import { createLogger } from './logger';
import { NetworkState } from './network-state';
import { LoginLimiter } from './modules/auth/login-limiter';
import { closeBcryptWorker, setBcryptLogger, startBcryptWorker } from './modules/auth/password';
import { BackupManager } from './modules/backups/backup.service';
import { DemoManager, demoUploadsDir } from './modules/setup/demo.manager';
import { DemoActivity } from './modules/setup/demo.idle';
import { SetupState } from './modules/setup/setup.state';
import { cleanupUploads, prepareUploadsDir } from './modules/purchases/attachments.storage';
import { warnStaleCashSessions } from './modules/cash/cash.service';

function listen(
  channel: Channel,
  bind: string,
  port: number,
  shared: Omit<CreateAppOptions, 'channel'>,
): Promise<Server> {
  const { logger } = shared;
  const app = createApp({ channel, ...shared });
  return new Promise((resolve, reject) => {
    const server = app.listen(port, bind, () => {
      logger.info(`Puerta ${channel} escuchando en ${bind}:${port}`);
      resolve(server);
    });
    server.once('error', reject);
  });
}

/**
 * Espera a que PostgreSQL conteste (NF-18): después de un corte de luz o al prender la PC puede tardar unos segundos en
 * recuperarse. Si no contesta en ~1 minuto, la API sale con error (WinSW la reinicia).
 */
async function waitForDatabase(prisma: PrismaClient, logger: Logger): Promise<void> {
  const attempts = 30;
  for (let i = 1; ; i += 1) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      logger.warn({ attempt: i }, 'Esperando a que la base de datos responda');
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

/** Carpeta de las pantallas compiladas; si no está (falta `npm run build`), la API no arranca y lo dice claro. */
function resolveWebDir(): string {
  const dir = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../web/dist');
  if (!existsSync(join(dir, 'index.html'))) {
    throw new ConfigError([
      'Faltan las pantallas compiladas (apps/web/dist/index.html). Corré "npm run build" antes de iniciar el servicio.',
    ]);
  }
  return dir;
}

async function main(): Promise<void> {
  loadRootEnvFile();
  const config = loadConfig(process.env);
  const logger = createLogger(config);
  setBcryptLogger(logger);
  const prisma = getPrisma();
  await waitForDatabase(prisma, logger);
  // Adjuntos (ADR 005): la carpeta tiene que existir y poder escribirse, o la API no arranca.
  await prepareUploadsDir(config.uploads.dir);
  await cleanupUploads(prisma, config.uploads.dir, logger);
  // bcrypt corre en su propio hilo (ADR 004): se crea al arrancar y se cierra al apagar.
  startBcryptWorker();
  // Un solo contador de intentos para las dos puertas (las claves incluyen la puerta).
  // Copias de seguridad (etapa 8): se revisa la configuración SIN frenar el arranque; un error de copias no impide vender.
  const backups = new BackupManager({
    config: config.backup,
    uploadsDir: config.uploads.dir,
    logger,
    prisma,
    // Carpetas y clave de las copias salen de `settings` (con el .env como valor por defecto). No en el ejemplo.
    useSettings: !config.demo,
  });
  await backups.init();
  // Producción: la API sirve también las pantallas compiladas (un solo puerto). Sin compilar, no arranca.
  const webDir = config.nodeEnv === 'production' ? resolveWebDir() : null;
  // Acceso por red (ADR 009 sección 12). Con `settings` manda `settings.network_access_enabled`; con `env`, el .env.
  const managedNetwork = config.network.mode === 'settings' && !config.demo;
  const networkRow = managedNetwork
    ? await prisma.setting.findUnique({
        where: { id: 1 },
        select: { networkAccessEnabled: true, networkAccessCidrs: true },
      })
    : null;
  const network = NetworkState.fromConfig(
    config,
    networkRow?.networkAccessEnabled ?? false,
    undefined,
    networkRow?.networkAccessCidrs ?? [],
  );
  network.start();
  const demo = new DemoManager({
    logger,
    databaseUrl: config.demoProcess.databaseUrl,
    preferredPort: config.demoProcess.port,
    uploadsDir: demoUploadsDir(config.uploads.dir),
    nodeEnv: config.nodeEnv,
    bcryptCost: config.bcryptCost,
    logLevel: config.logLevel,
  });
  const demoActivity = config.demo ? new DemoActivity() : undefined;
  const listenerHolder: { listener: LocalListener | null } = { listener: null };
  const shared = {
    logger,
    config,
    prisma,
    loginLimiter: new LoginLimiter(config.login),
    backups,
    webDir,
    network,
    listenerHolder,
    setup: new SetupState(),
    demo,
    ...(demoActivity ? { demoActivity } : {}),
  };

  // La puerta local se puede mover entre 127.0.0.1 y 0.0.0.0 sin reiniciar (con `env`, escucha en LOCAL_BIND).
  const localApp = createApp({ channel: 'local', ...shared });
  const localListener = new LocalListener(localApp, config.local.port, logger);
  listenerHolder.listener = localListener;
  await localListener.start(
    managedNetwork ? (network.enabled ? '0.0.0.0' : '127.0.0.1') : config.local.bind,
  );
  const servers: Server[] = [];
  // La puerta remota queda apagada hasta la etapa 9 (REMOTE_ENABLED=false).
  if (config.remote.enabled) {
    servers.push(await listen('remote', config.remote.bind, config.remote.port, shared));
  }

  // NF-18: si quedó una caja abierta de un día anterior, se avisa en el log (no se cierra sola).
  try {
    await warnStaleCashSessions(prisma, logger);
  } catch (err) {
    logger.error({ err }, 'No se pudo revisar si hay una caja vieja abierta');
  }

  // Ya atiende: recién ahora se mira si la última copia es vieja (no demora el mostrador) y se prende el control cada 30 min.
  void backups.checkAge('STARTUP');
  backups.startSchedule();

  // Parada ordenada (ADR 006 sección 3.2 y 11): SIGTERM/SIGINT (WinSW manda Ctrl+C) -> se dejan de aceptar pedidos, se
  // esperan los que están en curso, se corta limpia la copia en curso (se borra su temporal) y se cierra el pool.
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} recibido: cerrando`);
    // Si algo queda colgado, se fuerza la salida antes de que WinSW corte (stoptimeout 15 s).
    setTimeout(() => process.exit(0), 10_000).unref();
    // Los pedidos largos que siguen abiertos a los 5 s se cortan (las conexiones inactivas se cierran enseguida).
    setTimeout(() => {
      servers.forEach((s) => s.closeAllConnections());
      localListener.closeAllConnections();
    }, 5000).unref();
    network.stop();
    const stoppingDemo = demo.stop();
    const closing = [
      ...localListener.closeAll(),
      ...servers.map(
        (s) =>
          new Promise<void>((resolve) => {
            s.close(() => resolve());
            s.closeIdleConnections();
          }),
      ),
    ];
    // La copia se corta ya (pg_dump se mata y se borra su temporal): no espera a los pedidos.
    const stoppingBackups = backups.stop();
    void Promise.all([...closing, stoppingBackups, stoppingDemo])
      .then(() => closeBcryptWorker())
      .then(() => disconnectPrisma())
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        logger.error({ err }, 'Error al cerrar');
        process.exit(1); // el cierre falló: se avisa con código distinto de 0
      });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  // Proceso de ejemplo (ADR 009 sección 13): muere si muere el padre (canal IPC cerrado), cuando el padre se lo pide
  // y a los 60 minutos sin pedidos.
  if (config.demo) {
    process.once('disconnect', () => shutdown('IPC cerrado'));
    process.on('message', (m: unknown) => {
      if ((m as { type?: unknown } | null)?.type === 'shutdown') shutdown('IPC');
    });
    const idleTimer = setInterval(() => {
      if (demoActivity?.isIdle()) shutdown('60 minutos sin pedidos');
    }, 60_000);
    idleTimer.unref();
  }
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) console.error(err.message);
  else console.error('No se pudo iniciar la API:', err);
  process.exit(1);
});
