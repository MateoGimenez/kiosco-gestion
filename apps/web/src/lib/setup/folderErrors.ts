// Textos de BACKUP_FOLDER_INVALID según el motivo (contrato, sección 5).
import { ApiError } from '../api';
import { RECOMMENDED_BACKUP_DIR } from './types';

const BY_REASON: Record<string, string> = {
  NOT_ABSOLUTE: `Escribí la carpeta completa, empezando con la letra del disco. Por ejemplo: ${RECOMMENDED_BACKUP_DIR}`,
  FORBIDDEN_LOCATION: `Esa carpeta no se puede usar: es del sistema o de Windows. Elegí otra. Por ejemplo: ${RECOMMENDED_BACKUP_DIR}`,
  SAME_AS_MAIN: 'La carpeta del pendrive tiene que ser distinta de la principal.',
  DIFFERENT_DRIVE:
    'La carpeta principal tiene que estar en el mismo disco que Kiosco. Elegí una en ese disco.',
  IS_LINK: 'Esa carpeta es un acceso directo a otro lugar. Elegí una carpeta común.',
  NOT_WRITABLE: 'No se pudo guardar nada en esa carpeta. Revisá que exista y que tengas permiso.',
};

export interface FolderErrorInfo {
  field: 'backupDir' | 'backupExtraDir' | null;
  message: string;
}

/** Si el error es de una carpeta inválida, devuelve en qué campo y qué decir. */
export function folderErrorInfo(error: unknown): FolderErrorInfo | null {
  if (!(error instanceof ApiError) || error.code !== 'BACKUP_FOLDER_INVALID') return null;
  const field = error.details?.field;
  const reason = String(error.details?.reason ?? '');
  return {
    field: field === 'backupDir' || field === 'backupExtraDir' ? field : null,
    message: BY_REASON[reason] ?? 'No se puede usar esa carpeta. Elegí otra.',
  };
}
