// Visor de auditoría, solo para el dueño (docs/api/copias-y-auditoria.md 4). Query estricta; respuestas no estrictas.
import { z } from 'zod';
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from './audit';
import { DateOnlySchema, PageSchema, PaginatedSchema, QueryIdSchema } from './common/schemas';
import { MAX_REPORT_RANGE_DAYS } from './reports/constants';
import {
  REPORT_RANGE_ORDER_MESSAGE,
  REPORT_RANGE_TOO_LONG_MESSAGE,
  reportRangeDays,
} from './reports/range';

export const AUDIT_CHANNELS = ['LOCAL', 'REMOTE', 'SCRIPT'] as const;
export const AuditChannelSchema = z.enum(AUDIT_CHANNELS);
export type AuditChannel = z.infer<typeof AuditChannelSchema>;

/** Nombre en español de cada puerta (la pantalla las muestra así). */
export const AUDIT_CHANNEL_LABELS: Record<AuditChannel, string> = {
  LOCAL: 'Local',
  REMOTE: 'Remota',
  SCRIPT: 'Consola',
};

export const AuditActionSchema = z.enum(
  Object.values(AUDIT_ACTIONS) as [
    (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
    ...(typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS][],
  ],
);
export const AuditEntityTypeSchema = z.enum(AUDIT_ENTITY_TYPES);

/** Cantidad de registros por página: 1 a 100, 50 por defecto. */
export const AUDIT_MAX_PAGE_SIZE = 100;
const AuditPageSizeSchema = z
  .string()
  .regex(/^\d{1,3}$/, 'Tiene que ser un número entre 1 y 100.')
  .transform(Number)
  .refine((n) => n >= 1 && n <= AUDIT_MAX_PAGE_SIZE, 'Tiene que ser un número entre 1 y 100.');

export const AuditLogListQuerySchema = z
  .strictObject({
    page: PageSchema.default(1),
    pageSize: AuditPageSizeSchema.default(50),
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
    userId: QueryIdSchema.optional(),
    action: AuditActionSchema.optional(),
    channel: AuditChannelSchema.optional(),
    entityType: AuditEntityTypeSchema.optional(),
    /** Los ids de los registros son enteros: solo dígitos, sin ceros a la izquierda. */
    entityId: z
      .string()
      .regex(/^[1-9][0-9]{0,9}$/, 'Tiene que ser un número entero positivo.')
      .optional(),
  })
  .superRefine((q, ctx) => {
    if ((q.from === undefined) !== (q.to === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [q.from === undefined ? 'from' : 'to'],
        message: 'Mandá las dos fechas (desde y hasta) o ninguna.',
      });
    } else if (q.from !== undefined && q.to !== undefined) {
      if (q.from > q.to) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: REPORT_RANGE_ORDER_MESSAGE });
      } else if (reportRangeDays(q.from, q.to) > MAX_REPORT_RANGE_DAYS) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: REPORT_RANGE_TOO_LONG_MESSAGE });
      }
    }
    if (q.entityId !== undefined && q.entityType === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['entityId'],
        message: 'El número de registro necesita el tipo de registro.',
      });
    }
  });
export type AuditLogListQuery = z.infer<typeof AuditLogListQuerySchema>;

export const AuditLogUserRefSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  fullName: z.string(),
  isActive: z.boolean(),
});
export type AuditLogUserRef = z.infer<typeof AuditLogUserRefSchema>;

export const AuditLogListItemSchema = z.object({
  id: z.number().int(),
  createdAt: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  channel: AuditChannelSchema,
  ipAddress: z.string().nullable(),
  user: AuditLogUserRefSchema.nullable(),
  hasDetails: z.boolean(),
});
export type AuditLogListItem = z.infer<typeof AuditLogListItemSchema>;

export const AuditLogListResponseSchema = PaginatedSchema(AuditLogListItemSchema);
export type AuditLogListResponse = z.infer<typeof AuditLogListResponseSchema>;

export const AuditLogDetailSchema = AuditLogListItemSchema.extend({
  details: z.record(z.string(), z.unknown()).nullable(),
});
export type AuditLogDetail = z.infer<typeof AuditLogDetailSchema>;
