// `npm run backup:now`: hace una copia de seguridad ahora, desde la consola de la PC (ADR 006 6.2 punto 4).
// Sirve antes de actualizar el sistema. Usa el mismo archivo de bloqueo que el servicio: si el servicio está haciendo
// una copia, espera a que termine. Sale con código 0 si la copia quedó guardada y 1 si falló. No hay botón en la web.
import { loadConfig, loadRootEnvFile, ConfigError } from '../src/config';
import { disconnectPrisma, getPrisma } from '../src/db/prisma';
import { createLogger } from '../src/logger';
import { BackupManager } from '../src/modules/backups/backup.service';

async function main(): Promise<number> {
  loadRootEnvFile();
  const config = loadConfig(process.env);
  const logger = createLogger(config);
  const prisma = getPrisma();
  const manager = new BackupManager({
    config: config.backup,
    uploadsDir: config.uploads.dir,
    logger,
    prisma,
    // Carpetas y clave de las copias salen de `settings` (con el .env como valor por defecto).
    useSettings: true,
  });
  await manager.init();
  const outcome = await manager.runNow('MANUAL');
  if (outcome.result === 'OK') {
    console.log(`Copia guardada: ${outcome.fileName}`);
    return 0;
  }
  console.error(
    `No se pudo hacer la copia (${outcome.errorCode}). El detalle está en el registro.`,
  );
  return 1;
}

main()
  .then(async (code) => {
    await disconnectPrisma();
    process.exit(code);
  })
  .catch(async (err: unknown) => {
    if (err instanceof ConfigError) console.error(err.message);
    else console.error('No se pudo hacer la copia:', err instanceof Error ? err.name : 'error');
    await disconnectPrisma().catch(() => undefined);
    process.exit(1);
  });
