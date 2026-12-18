// Primer uso (docs/api/primer-uso.md 4.1 a 4.3, ADR 009 sección 11).
import type { Request } from 'express';
import {
  DEMO_PASSWORD,
  ERROR_CODES,
  type BackupKeyPair,
  type SessionResponse,
  type SetupStatus,
} from '@kiosco/shared';
import { auditContext, writeAudit } from '../../audit';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { hashPassword } from '../auth/password';
import { createSessionRecord } from '../auth/session';
import { generateBackupKeyPair } from './backup-keygen';
import { validateBackupFolders } from './backup-folders';
import type { z } from 'zod';
import type { ApiSetupCompleteSchema } from './setup.schemas';
import { isFromThisPc } from './this-pc';

type SetupCompleteInput = z.infer<typeof ApiSetupCompleteSchema>;

const notFound = () => new AppError(404, ERROR_CODES.NOT_FOUND, 'La ruta no existe.');

async function hasOwner(ctx: AppContext): Promise<boolean> {
  return (await ctx.prisma.user.count({ where: { role: 'OWNER' } })) > 0;
}

/** `GET /api/setup/status`. */
export async function getSetupStatus(ctx: AppContext, req: Request): Promise<SetupStatus> {
  const fromThisPc = isFromThisPc(req);
  if (ctx.config.demo) {
    const users = await ctx.prisma.user.findMany({
      where: { isActive: true, username: { in: ['prueba', 'empleado'] } },
      orderBy: { id: 'asc' },
      select: { username: true, fullName: true, role: true },
    });
    return {
      needsSetup: false,
      fromThisPc,
      hasBackupKey: null,
      isDemo: true,
      demoLogins: { password: DEMO_PASSWORD, users },
    };
  }
  const needsSetup = !(await hasOwner(ctx));
  let hasBackupKey: boolean | null = null;
  if (fromThisPc) {
    const row = await ctx.prisma.setting.findUnique({
      where: { id: 1 },
      select: { backupAgeRecipient: true },
    });
    hasBackupKey = row?.backupAgeRecipient != null;
  }
  return { needsSetup, fromThisPc, hasBackupKey, isDemo: false };
}

/** `POST /api/setup/backup-key`. */
export async function createBackupKey(ctx: AppContext): Promise<BackupKeyPair> {
  const [owner, settings] = await Promise.all([
    hasOwner(ctx),
    ctx.prisma.setting.findUnique({ where: { id: 1 }, select: { backupAgeRecipient: true } }),
  ]);
  if (owner || settings?.backupAgeRecipient != null) throw notFound();
  const begun = ctx.setup.begin();
  if (!begun.ok) {
    throw new AppError(
      429,
      ERROR_CODES.SETUP_RATE_LIMITED,
      'Pediste muchas claves seguidas. Esperá un momento y probá de nuevo.',
      { retryAfterSeconds: begun.retryAfterSeconds },
    );
  }
  try {
    const pair = await generateBackupKeyPair(ctx.config.backup.ageBinDir);
    const createdAt = new Date(ctx.setup.setPending(pair.publicKey)).toISOString();
    // Solo el final de la pública: nunca la privada.
    ctx.logger.info(
      `Se generó un par de claves para el primer uso (final …${pair.publicKey.slice(-8)})`,
    );
    return {
      publicKey: pair.publicKey,
      privateKey: pair.privateKey,
      publicKeyTail: pair.publicKey.slice(-8),
      createdAt,
    };
  } finally {
    begun.done();
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'P2002';
}

/** `POST /api/setup/complete`. Devuelve la sesión (la cookie la arma la ruta). */
export async function completeSetup(
  ctx: AppContext,
  req: Request,
  input: SetupCompleteInput,
): Promise<{
  body: SessionResponse;
  user: { id: number; tokenVersion: number };
  session: { id: string; expiresAt: Date; maxAgeSeconds: number };
}> {
  const audit = auditContext(req);
  // Ya hay dueño: el asistente no existe más (404).
  if (await hasOwner(ctx)) throw notFound();

  // Clave (paso 2).
  const current = await ctx.prisma.setting.findUnique({
    where: { id: 1 },
    select: { backupAgeRecipient: true },
  });
  const hasKey = current?.backupAgeRecipient != null;
  if (hasKey) {
    if (input.recipient !== null) {
      throw new AppError(
        409,
        ERROR_CODES.SETUP_BACKUP_KEY_ALREADY_SET,
        'Las copias ya tienen su clave. No hace falta generar otra.',
      );
    }
  } else if (input.recipient === null || !ctx.setup.matchesPending(input.recipient)) {
    throw new AppError(
      409,
      ERROR_CODES.SETUP_KEY_NOT_GENERATED,
      'Volvé a generar la clave: la anterior venció.',
    );
  }

  // Carpetas (paso 3).
  await validateBackupFolders(
    { backupDir: input.backupDir, backupExtraDir: input.backupExtraDir },
    {
      envDir: ctx.config.backup.dir,
      tmpDir: ctx.config.backup.tmpDir,
      uploadsDir: ctx.config.uploads.dir,
    },
  );

  // Contraseña (paso 4): el hash corre en el worker, antes de la transacción.
  const passwordHash = await hashPassword(input.owner.password, ctx.config.bcryptCost);

  // Paso 5: una transacción con el bloqueo de `settings`: dos asistentes a la vez se ordenan.
  const result = await ctx.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM settings WHERE id = 1 FOR UPDATE`;
    if ((await tx.user.count({ where: { role: 'OWNER' } })) > 0) throw notFound();
    const user = await tx.user
      .create({
        data: {
          username: input.owner.username,
          fullName: input.owner.fullName,
          role: 'OWNER',
          passwordHash,
          mustChangePassword: false,
          lastLoginAt: new Date(),
        },
      })
      .catch((err: unknown) => {
        if (isUniqueViolation(err)) {
          throw new AppError(
            409,
            ERROR_CODES.USERNAME_TAKEN,
            'Ya existe un usuario con ese nombre.',
            { field: 'username' },
          );
        }
        throw err;
      });
    await tx.setting.update({
      where: { id: 1 },
      data: {
        storeName: input.storeName,
        backupDir: input.backupDir,
        backupExtraDir: input.backupExtraDir,
        ...(input.recipient !== null && !hasKey ? { backupAgeRecipient: input.recipient } : {}),
        updatedById: user.id,
      },
    });
    const common = { channel: audit.channel, ipAddress: audit.ipAddress };
    await writeAudit(tx, {
      userId: user.id,
      action: 'USER_CREATE',
      entityType: 'User',
      entityId: user.id,
      details: {
        after: {
          username: user.username,
          fullName: user.fullName,
          role: 'OWNER',
          isActive: true,
        },
      },
      ...common,
    });
    await writeAudit(tx, {
      userId: user.id,
      action: 'SETUP_COMPLETE',
      entityType: 'Setting',
      entityId: 1,
      details: {
        storeName: input.storeName,
        backupDirIsDefault: input.backupDir === null,
        hasExtraDir: input.backupExtraDir !== null,
        ...(input.recipient !== null && !hasKey
          ? { recipientTail: input.recipient.slice(-8) }
          : {}),
      },
      ...common,
    });
    const session = await createSessionRecord(tx, ctx, user.id, audit.ipAddress);
    await writeAudit(tx, {
      userId: user.id,
      action: 'LOGIN',
      entityType: 'User',
      entityId: user.id,
      details: {},
      ...common,
    });
    return { user, session };
  });

  // Paso 6: la clave pendiente ya no sirve; las copias leen la configuración nueva y hacen una enseguida.
  ctx.setup.clearPending();
  void ctx.backups
    .syncSettings()
    .then(() => ctx.backups.checkAge('STARTUP'))
    .catch((err: unknown) => ctx.logger.error({ err }, 'No se pudo preparar la primera copia'));

  const { user, session } = result;
  return {
    body: {
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: 'OWNER',
        mustChangePassword: false,
      },
      access: ctx.channel === 'remote' ? 'REMOTE' : 'LOCAL',
      expiresAt: session.expiresAt.toISOString(),
    },
    user: { id: user.id, tokenVersion: user.tokenVersion },
    session,
  };
}
