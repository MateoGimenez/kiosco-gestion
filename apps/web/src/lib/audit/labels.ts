// Textos de la lista y del detalle de auditoría.
import { AUDIT_ACTION_LABELS, type AuditLogListItem } from '@kiosco/shared';

/** Nombre de la acción en español (si llegara una nueva que no está en la lista, se muestra el código). */
export function actionLabel(action: string): string {
  return (AUDIT_ACTION_LABELS as Record<string, { label: string }>)[action]?.label ?? action;
}

/** Quién hizo la acción, según lo que haya en el registro. */
export function whoText(item: Pick<AuditLogListItem, 'user' | 'channel' | 'action'>): string {
  if (item.user)
    return item.user.isActive ? item.user.fullName : `${item.user.fullName} (desactivado)`;
  if (item.channel === 'SCRIPT') return 'Consola de la PC';
  if (item.action === 'LOGIN_FAILED') return 'Usuario inexistente';
  return 'Sin sesión';
}
