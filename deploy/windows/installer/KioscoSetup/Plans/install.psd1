# Plan "install": lista ordenada de pasos (ADR 009 5.2). "update" (guía 09) queda reservado: se escribirá en otra etapa
# como Plans\update.psd1 reusando app.package, db.migrate, service.permissions, service.start y verify.health.
@{
  Steps = @(
    'preflight.admin', 'preflight.sac', 'preflight.logging', 'preflight.wer', 'preflight.root', 'preflight.copyrun',
    'preflight.pending', 'preflight.reboot', 'preflight.artifacts',
    'windows.timezone', 'windows.region', 'windows.faststartup', 'windows.sleep', 'windows.network', 'windows.dailyuser',
    'postgres.detect', 'postgres.install', 'postgres.superpassword', 'postgres.inspect', 'postgres.conf', 'postgres.hba', 'postgres.restart',
    'node.install', 'app.package',
    'db.setup', 'db.credentials',
    'db.migrate', 'db.seedproduction', 'db.owner',
    'tools.stage', 'service.install', 'service.permissions', 'service.start', 'network.firewall', 'network.envhosts',
    'backup.keydrive', 'backup.keygen', 'backup.setkey', 'backup.extradir', 'backup.test0', 'backup.test0paper',
    'verify.service', 'verify.health', 'verify.dailyuser', 'verify.encrypted', 'verify.postgres', 'verify.nosecrets',
    'manual.checklist', 'final.complete'
  )
}
