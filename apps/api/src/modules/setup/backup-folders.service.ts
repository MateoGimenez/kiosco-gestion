// `GET` y `PUT /api/settings/backup-folders` (docs/api/primer-uso.md 4.6).
import type { Request } from 'express';
import type { BackupFolders } from '@kiosco/shared';
import { auditContext, writeAudit } from '../../audit';
import type { AppContext } from '../../context';
import { isDriveConnected, validateBackupFolders } from './backup-folders';
import { isFromThisPc } from './this-pc';

async function describe(ctx: AppContext, req: Request): Promise<BackupFolders> {
  const row = await ctx.prisma.setting.findUniqueOrThrow({
    where: { id: 1 },
    select: { backupDir: true, backupExtraDir: true },
  });
  const extra = row.backupExtraDir ?? ctx.config.backup.extraDir;
  return {
    backupDir: row.backupDir ?? ctx.config.backup.dir ?? '',
    backupDirIsDefault: row.backupDir === null,
    backupExtraDir: extra,
    extraDirAvailable: extra ? await isDriveConnected(extra) : null,
    canChange: isFromThisPc(req),
  };
}

export const getBackupFolders = describe;

export async function updateBackupFolders(
  ctx: AppContext,
  req: Request,
  input: { backupDir: string | null; backupExtraDir: string | null },
): Promise<BackupFolders> {
  await validateBackupFolders(input, {
    envDir: ctx.config.backup.dir,
    tmpDir: ctx.config.backup.tmpDir,
    uploadsDir: ctx.config.uploads.dir,
  });
  const audit = auditContext(req);
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM settings WHERE id = 1 FOR UPDATE`;
    const before = await tx.setting.findUniqueOrThrow({
      where: { id: 1 },
      select: { backupDir: true, backupExtraDir: true },
    });
    await tx.setting.update({
      where: { id: 1 },
      data: {
        backupDir: input.backupDir,
        backupExtraDir: input.backupExtraDir,
        updatedById: req.user?.id ?? null,
      },
    });
    await writeAudit(tx, {
      userId: req.user?.id ?? null,
      action: 'BACKUP_FOLDERS_CHANGED',
      entityType: 'Setting',
      entityId: 1,
      details: {
        before: { backupDir: before.backupDir, backupExtraDir: before.backupExtraDir },
        after: { backupDir: input.backupDir, backupExtraDir: input.backupExtraDir },
      },
      channel: audit.channel,
      ipAddress: audit.ipAddress,
    });
  });
  // Las copias empiezan a usar las carpetas nuevas sin reiniciar.
  await ctx.backups.syncSettings();
  return describe(ctx, req);
}
