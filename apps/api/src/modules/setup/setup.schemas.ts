// Esquemas de entrada del primer uso con la regla de "ruta absoluta" del sistema donde corre la API
// (Windows en la PC del kiosco; en Linux, para poder probar). Las demás reglas son las de `@kiosco/shared`.
import {
  BackupFoldersUpdateSchema,
  SetupCompleteRequestSchema,
  makeBackupFolderPathSchema,
} from '@kiosco/shared';

const folder =
  process.platform === 'win32'
    ? makeBackupFolderPathSchema(/^[A-Za-z]:\\/, 'Tiene que empezar con la letra de la unidad.')
    : makeBackupFolderPathSchema(/^\//, 'Tiene que ser una ruta completa.');

export const ApiSetupCompleteSchema = SetupCompleteRequestSchema.extend({
  backupDir: folder.nullable(),
  backupExtraDir: folder.nullable(),
});

export const ApiBackupFoldersUpdateSchema = BackupFoldersUpdateSchema.extend({
  backupDir: folder.nullable(),
  backupExtraDir: folder.nullable(),
});
