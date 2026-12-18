// Validación de lo que escribe la persona en el asistente. Usa las reglas de `@kiosco/shared`.
import { FullNameSchema, PasswordSchema, UsernameSchema } from '@kiosco/shared';
import { RECOMMENDED_BACKUP_DIR } from './types';

export interface OwnerFields {
  storeName: string;
  fullName: string;
  username: string;
  password: string;
  repeat: string;
}
export type OwnerErrors = Partial<Record<keyof OwnerFields, string>>;

function firstIssue(
  result: { success: true } | { success: false; error: { issues: { message: string }[] } },
) {
  return result.success ? null : (result.error.issues[0]?.message ?? 'Revisá este dato.');
}

/** Paso 1: nombre del kiosco y datos del dueño. Devuelve un mensaje por campo con error. */
export function validateOwnerStep(values: OwnerFields): OwnerErrors {
  const errors: OwnerErrors = {};
  const store = values.storeName.trim();
  if (store === '') errors.storeName = 'Escribí el nombre del kiosco.';
  else if (store.length > 80) errors.storeName = 'Puede tener hasta 80 caracteres.';

  const nameIssue = firstIssue(FullNameSchema.safeParse(values.fullName));
  if (nameIssue)
    errors.fullName = values.fullName.trim() === '' ? 'Escribí tu nombre.' : 'Es demasiado largo.';

  const userIssue = firstIssue(UsernameSchema.safeParse(values.username));
  if (userIssue) errors.username = values.username.trim() === '' ? 'Elegí un usuario.' : userIssue;

  if (values.password === '') errors.password = 'Elegí una contraseña.';
  else {
    const passIssue = firstIssue(PasswordSchema.safeParse(values.password));
    if (passIssue) errors.password = passIssue;
  }
  if (!errors.password && values.repeat !== values.password)
    errors.repeat = 'No es igual a la contraseña. Escribila de nuevo.';
  return errors;
}

/** Carpeta de copias: ruta de Windows con letra de unidad (contrato, `BackupFolderPathSchema`). */
export function validateFolder(raw: string): string | null {
  const value = raw.trim();
  if (value === '') return 'Escribí la carpeta.';
  if (value.startsWith('\\\\'))
    return 'No se puede usar una carpeta de otra computadora. Elegí una de esta PC o de un pendrive.';
  if (!/^[A-Za-z]:\\/.test(value))
    return `Escribila completa, empezando con la letra del disco. Por ejemplo: ${RECOMMENDED_BACKUP_DIR}`;
  if (value.length < 3 || value.length > 200) return 'Tiene que tener hasta 200 caracteres.';
  if (value.split('\\').includes('..')) return 'No puede tener ".." adentro.';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(value)) return 'Tiene caracteres que no se pueden usar.';
  return null;
}

/** ¿Lo escrito son los últimos 6 caracteres de la clave? Sin importar mayúsculas ni espacios. */
export function keyTailMatches(privateKey: string, typed: string): boolean {
  const clean = typed.replace(/\s+/g, '');
  return (
    clean.length === KEY_CHECK_LENGTH &&
    privateKey.slice(-KEY_CHECK_LENGTH).toLowerCase() === clean.toLowerCase()
  );
}

export const KEY_CHECK_LENGTH = 6;
