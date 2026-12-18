// Dependencias compartidas de la aplicación (se inyectan en createApp, así los tests las reemplazan).
import type { Logger } from 'pino';
import type { AuditThrottle } from './audit';
import type { Channel } from './channel';
import type { AppConfig } from './config';
import type { PrismaClient } from './generated/client';
import type { LocalListener } from './listener';
import type { NetworkState } from './network-state';
import type { LoginLimiter } from './modules/auth/login-limiter';
import type { BackupManager } from './modules/backups/backup.service';
import type { DemoManager } from './modules/setup/demo.manager';
import type { SetupState } from './modules/setup/setup.state';

export interface AppContext {
  channel: Channel;
  config: AppConfig;
  prisma: PrismaClient;
  logger: Logger;
  loginLimiter: LoginLimiter;
  /** Copias de seguridad (etapa 8): una sola por proceso, compartida por las dos puertas. */
  backups: BackupManager;
  /** Redes y nombres de `Host` que valen como "el local" ahora (cambian con el acceso por red, ADR 009 sección 12). */
  network: NetworkState;
  /** La escucha de la puerta local, para moverla sin reiniciar. Se completa después de crear la app. */
  listenerHolder: { listener: LocalListener | null };
  /** Primer uso: clave pendiente y límite de pedidos (en memoria). */
  setup: SetupState;
  /** Proceso de datos de ejemplo (solo la API real lo arranca). */
  demo: DemoManager;
  /** Límite de 1 fila por minuto para ACCESS_DENIED y LOGIN_LOCKED. */
  auditThrottle: AuditThrottle;
  /** SOLO PARA TESTS: tope de filas de la exportación a Excel (por defecto `REPORT_EXPORT_MAX_ROWS`). */
  reportExportMaxRows?: number | undefined;
  /** SOLO PARA TESTS: reportes JSON a la vez (por defecto `MAX_CONCURRENT_JSON_REPORTS`). */
  reportJsonMaxConcurrent?: number | undefined;
  /**
   * Solo para tests: dirección del socket a usar en lugar de la real, para probar la
   * clasificación por IP (ADR 003, punto 10). El servidor real nunca lo pasa.
   */
  remoteAddressOverride?: ((req: import('express').Request) => string | undefined) | undefined;
}
