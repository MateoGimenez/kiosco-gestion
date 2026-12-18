// `npm run backup:test-restore -- --key E:\clave-copias-kiosco.txt` (ADR 006 6.7.9): prueba mensual de restauración.
// Abre la copia más nueva con la clave privada del dueño y la restaura en la base `kiosco_prueba`.
//   --key <archivo>   clave privada (el pendrive); NUNCA se copia al disco
//   --key-prompt      tipear la clave del papel (no se escribe en ningún archivo: va directo a age por entrada estándar)
//   --file <ruta>     probar un .dump.age puntual (por ejemplo, bajado de Google Drive)
// Pide la contraseña de `kiosco_owner` por consola (oculta). Sale con 0 si salió bien y 1 si falló.
import { dirname, join } from 'node:path';
import { applyBackupOverrides, loadConfig, loadRootEnvFile, ConfigError } from '../src/config';
import { disconnectPrisma, getPrisma } from '../src/db/prisma';
import { createConsolePrompter } from '../src/lib/console-prompt';
import { runRestoreTest } from '../src/modules/backups/backup.restore-test';

interface Args {
  key?: string;
  keyPrompt: boolean;
  file?: string;
}

function parseArgs(argv: string[]): Args | null {
  const args: Args = { keyPrompt: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--key-prompt') args.keyPrompt = true;
    else if (a === '--key' && argv[i + 1]) args.key = argv[++i]!;
    else if (a === '--file' && argv[i + 1]) args.file = argv[++i]!;
    else return null;
  }
  return args.key || args.keyPrompt ? args : null;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (!args || (args.key && args.keyPrompt)) {
    console.error(
      'Uso: npm run backup:test-restore -- (--key <archivo de la clave> | --key-prompt) [--file <copia .dump.age>]',
    );
    return 2;
  }
  loadRootEnvFile();
  const config = loadConfig(process.env);
  // Carpeta y clave pública salen de `settings` (el .env es el valor por defecto), como en las copias.
  const settingsRow = await getPrisma()
    .setting.findUnique({
      where: { id: 1 },
      select: { backupDir: true, backupExtraDir: true, backupAgeRecipient: true },
    })
    .catch(() => null);
  const backup = settingsRow ? applyBackupOverrides(config.backup, settingsRow) : config.backup;
  if (!backup.dir || !backup.tmpDir) {
    console.error('Las copias no están configuradas (BACKUP_DIR vacío).');
    return 1;
  }
  const prompter = await createConsolePrompter();
  const prisma = getPrisma();
  try {
    console.log(
      'Prueba de restauración de las copias (se corre solo en la PC, como administrador).',
    );
    const keyText = args.keyPrompt
      ? await prompter.askHidden('Escribí la clave privada (AGE-SECRET-KEY-PQ-1...): ')
      : undefined;
    const ownerPassword = await prompter.askHidden('Contraseña de kiosco_owner: ');
    const outcome = await runRestoreTest({
      config: backup,
      uploadsDir: config.uploads.dir,
      // La carpeta de trabajo está al lado de backup-tmp (C:\kiosco\data\restaurar), solo para administradores.
      workDir: join(dirname(backup.tmpDir), 'restaurar'),
      ...(args.key ? { keyFile: args.key } : {}),
      ...(keyText !== undefined ? { keyText } : {}),
      ...(args.file ? { file: args.file } : {}),
      ownerPassword,
      audit: prisma,
      say: (m) => console.log(m),
    });
    return outcome.result === 'OK' ? 0 : 1;
  } finally {
    prompter.close();
    await disconnectPrisma();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    if (err instanceof ConfigError) console.error(err.message);
    else
      console.error('No se pudo completar la prueba:', err instanceof Error ? err.name : 'error');
    process.exit(1);
  });
