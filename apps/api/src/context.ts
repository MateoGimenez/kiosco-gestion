// Dependencias compartidas de la aplicación (se inyectan en createApp, así los tests las reemplazan).
import type { Logger } from 'pino';
import type { AuditThrottle } from './audit';
import type { Channel } from './channel';
import type { AppConfig } from './config';
import type { PrismaClient } from './generated/client';
import type { LoginLimiter } from './modules/auth/login-limiter';
import type { BackupManager } from './modules/backups/backup.service';

export interface AppContext {
  channel: Channel;
  config: AppConfig;
  prisma: PrismaClient;
  logger: Logger;
  loginLimiter: LoginLimiter;
  /** Copias de seguridad (etapa 8): una sola por proceso, compartida por las dos puertas. */
  backups: BackupManager;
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
