// Fábrica de la aplicación Express. Se llama una vez por puerta (local y remota),
// así cada listener tiene su propio `channel` (ADR 003).
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import { AuditThrottle } from './audit';
import type { Channel } from './channel';
import type { AppConfig } from './config';
import type { AppContext } from './context';
import { apiNotFound, createErrorHandler } from './errors';
import type { PrismaClient } from './generated/client';
import type { LocalListener } from './listener';
import { NetworkState } from './network-state';
import { markSafeMiddleware } from './middleware/marks';
import { classifyAccess, validateHost } from './middleware/access';
import { csrfCheck, requireJsonBody } from './middleware/request-checks';
import { createAuthRouter } from './modules/auth/auth.routes';
import { LoginLimiter } from './modules/auth/login-limiter';
import { createAuditLogsRouter } from './modules/audit-logs/audit-logs.routes';
import { createBackupsRouter } from './modules/backups/backup.routes';
import { BackupManager } from './modules/backups/backup.service';
import { createImportsRouter } from './modules/imports/imports.routes';
import { createCashRouter } from './modules/cash/cash.routes';
import { createCategoriesRouter } from './modules/categories/categories.routes';
import { createHealthRouter } from './modules/health/health.routes';
import { createPaymentMethodsRouter } from './modules/payment-methods/payment-methods.routes';
import { createPricingRouter } from './modules/pricing/pricing.routes';
import { createProductsRouter } from './modules/products/products.routes';
import { createReportsRouter } from './modules/reports/reports.routes';
import { createPurchasesRouter } from './modules/purchases/purchases.routes';
import { createSuppliersRouter } from './modules/suppliers/suppliers.routes';
import { createSalesRouter } from './modules/sales/sales.routes';
import { createSettingsRouter } from './modules/settings/settings.routes';
import { DemoManager, demoUploadsDir } from './modules/setup/demo.manager';
import { createSetupRouter } from './modules/setup/setup.routes';
import { DemoActivity } from './modules/setup/demo.idle';
import { SetupState } from './modules/setup/setup.state';
import { createStockRouter } from './modules/stock/stock.routes';
import { createUsersRouter } from './modules/users/users.routes';

export interface CreateAppOptions {
  channel: Channel;
  logger: Logger;
  config: AppConfig;
  prisma: PrismaClient;
  /** Contador de intentos de login. Si no se pasa, se crea uno propio de esta puerta. */
  loginLimiter?: LoginLimiter;
  /** Copias de seguridad. Si no se pasa, se crea una propia (el servidor real pasa la suya, una para las dos puertas). */
  backups?: BackupManager;
  /** Redes y hosts del local. El servidor real pasa uno solo para las dos puertas (y lo actualiza). */
  network?: NetworkState;
  /** Dónde queda la escucha de la puerta local (para moverla sin reiniciar). */
  listenerHolder?: { listener: LocalListener | null };
  setup?: SetupState;
  demo?: DemoManager;
  /** Solo en el modo de ejemplo: anota la actividad para apagarse a los 60 minutos sin pedidos. */
  demoActivity?: DemoActivity;
  /**
   * Carpeta de las pantallas compiladas (`apps/web/dist`). Solo en producción (ADR 001 punto 4 y ADR 006 sección 5): la
   * API sirve las pantallas en el mismo puerto y devuelve `index.html` para las rutas del frontend. `null` = no se sirven.
   */
  webDir?: string | null;
  /** SOLO PARA TESTS: dirección de socket simulada (ADR 003, punto 10). */
  remoteAddressOverride?: AppContext['remoteAddressOverride'];
  /** SOLO PARA TESTS: tope de filas de la exportación a Excel. */
  reportExportMaxRows?: number;
  /** SOLO PARA TESTS: reportes JSON a la vez. */
  reportJsonMaxConcurrent?: number;
}

/** Tamaño máximo del cuerpo JSON. Alcanza de sobra para una venta con muchas líneas. */
const JSON_BODY_LIMIT = '100kb';

/**
 * Sirve las pantallas compiladas con "fallback" a `index.html` (rutas del frontend). Solo GET y HEAD, nunca bajo `/api`,
 * sin listar carpetas ni servir archivos que empiezan con punto. Los archivos de `assets/` llevan nombre con huella
 * (Vite): se pueden guardar un año; `index.html` nunca se guarda (una versión nueva se ve al recargar).
 */
function mountWebApp(app: Express, webDir: string): void {
  const files = express.static(webDir, {
    index: false,
    dotfiles: 'ignore',
    fallthrough: true,
    setHeaders: (res, path) => {
      if (/[\\/]assets[\\/]/.test(path))
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
      else res.set('Cache-Control', 'no-cache');
    },
  });
  app.use(markSafeMiddleware(files));
  app.use(
    markSafeMiddleware((req, res, next) => {
      // Solo `/api` y `/api/...` son la API (`/apiary` es una pantalla). Un archivo estático que no existe
      // (`/assets/...` o con extensión de archivo, como `.js`, `.css`, `.png`) es 404: devolverle `index.html`
      // con 200 hace que el navegador intente ejecutar HTML como si fuera un script.
      const isApi = req.path === '/api' || req.path.startsWith('/api/');
      const looksLikeFile =
        /^\/assets\//.test(req.path) || /\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(req.path);
      const isPage = (req.method === 'GET' || req.method === 'HEAD') && !isApi && !looksLikeFile;
      if (!isPage) {
        next();
        return;
      }
      res.set('Cache-Control', 'no-cache');
      res.sendFile('index.html', { root: webDir, dotfiles: 'deny' }, (err) => {
        if (err) next(err);
      });
    }),
  );
}

export function createApp(options: CreateAppOptions): Express {
  const { channel, logger, config, prisma } = options;
  const ctx: AppContext = {
    channel,
    config,
    prisma,
    logger,
    loginLimiter: options.loginLimiter ?? new LoginLimiter(config.login),
    backups:
      options.backups ??
      new BackupManager({
        config: config.backup,
        uploadsDir: config.uploads.dir,
        logger,
        prisma,
      }),
    network: options.network ?? NetworkState.fromConfig(config),
    listenerHolder: options.listenerHolder ?? { listener: null },
    setup: options.setup ?? new SetupState(),
    demo:
      options.demo ??
      new DemoManager({
        logger,
        databaseUrl: config.demoProcess.databaseUrl,
        preferredPort: config.demoProcess.port,
        uploadsDir: demoUploadsDir(config.uploads.dir),
        nodeEnv: config.nodeEnv,
        bcryptCost: config.bcryptCost,
        logLevel: config.logLevel,
      }),
    auditThrottle: new AuditThrottle(),
    remoteAddressOverride: options.remoteAddressOverride,
    reportExportMaxRows: options.reportExportMaxRows,
    reportJsonMaxConcurrent: options.reportJsonMaxConcurrent,
  };
  const app = express();

  // Sin proxy confiable: las IP y encabezados X-Forwarded-* no se usan para decidir nada (ADR 003).
  // No hay variable para cambiarlo.
  app.set('trust proxy', false);
  app.disable('x-powered-by');

  // CSP sin fuentes externas (ADR 003): el frontend no carga nada de internet.
  const csp = {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'font-src': ["'self'", 'data:'],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:'],
      // La puerta local es HTTP (WiFi del local): sin "upgrade-insecure-requests", que dejaría
      // las pantallas sin cargar. La remota es HTTPS.
      ...(channel === 'local' ? { 'upgrade-insecure-requests': null } : {}),
    },
  };
  app.use(
    helmet({
      contentSecurityPolicy: csp,
      // Sin HSTS en la local (HTTP); con HSTS en la remota.
      ...(channel === 'local' ? { hsts: false } : {}),
    }),
  );

  // Orden de los controles (ADR 003, punto 5): puerta y red -> Host -> registro -> CSRF ->
  // cuerpo -> (por ruta) sesión, rol, puerta de la ruta y validación.
  if (options.demoActivity) app.use(options.demoActivity.middleware);
  app.use(classifyAccess(ctx));
  app.use(validateHost(ctx));
  app.use(pinoHttp({ logger }));
  app.use(csrfCheck(ctx));
  app.use(requireJsonBody);
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  // Nada de /api se guarda en disco ni en cachés (hay costos y márgenes en las respuestas).
  app.use(
    '/api',
    markSafeMiddleware((_req, res, next) => {
      res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
      next();
    }),
  );

  // Sin CORS a propósito (ADR 001): no se responde nunca Access-Control-Allow-*.
  app.use(createHealthRouter(ctx));
  app.use(createAuthRouter(ctx));
  app.use(createUsersRouter(ctx));
  app.use(createSettingsRouter(ctx));
  app.use(createSetupRouter(ctx));
  app.use(createCategoriesRouter(ctx));
  app.use(createProductsRouter(ctx));
  app.use(createStockRouter(ctx));
  app.use(createCashRouter(ctx));
  app.use(createPaymentMethodsRouter(ctx));
  app.use(createSalesRouter(ctx));
  app.use(createSuppliersRouter(ctx));
  app.use(createPurchasesRouter(ctx));
  app.use(createPricingRouter(ctx));
  app.use(createReportsRouter(ctx));
  app.use(createBackupsRouter(ctx));
  app.use(createAuditLogsRouter(ctx));
  app.use(createImportsRouter(ctx));
  // Acá se montan los módulos de cada etapa (products, sales...). Toda ruta nueva se
  // registra con `defineRoute`: un test falla si alguna no declara `access`.

  app.use('/api', apiNotFound);
  if (options.webDir) mountWebApp(app, options.webDir);
  app.use(createErrorHandler(logger));
  return app;
}
