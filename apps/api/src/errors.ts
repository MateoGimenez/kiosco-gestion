// Errores de la aplicación y manejo centralizado (docs/api/README.md, punto 4).
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { ZodError, type z } from 'zod';
import { ERROR_CODES, type ApiErrorBody } from '@kiosco/shared';
import { markSafeMiddleware } from './middleware/marks';

/** Error "esperado" de la app: se traduce tal cual a la respuesta HTTP. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

function body(code: string, message: string, details?: Record<string, unknown>): ApiErrorBody {
  return { error: { code, message, ...(details ? { details } : {}) } };
}

/** 404 en JSON para cualquier ruta de /api/* que no existe. */
export const apiNotFound: RequestHandler = markSafeMiddleware((_req, _res, next) => {
  next(new AppError(404, ERROR_CODES.NOT_FOUND, 'La ruta no existe.'));
});

/** Falló la validación de una RESPUESTA (error nuestro, no del cliente): siempre es un 500 genérico. */
export class ResponseValidationError extends Error {
  constructor(public readonly zodError: ZodError) {
    super('La respuesta no cumple su esquema.');
    this.name = 'ResponseValidationError';
  }
}

/** Valida y recorta una respuesta con el esquema del rol; si falla, no es un 400 sino un error interno. */
export function parseResponse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) throw new ResponseValidationError(result.error);
  return result.data;
}

/** Convierte un error de Zod en el formato `details.fields` del contrato. */
function zodDetails(err: ZodError): Record<string, unknown> {
  return {
    fields: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  };
}

/** Códigos de Prisma de "no se pudo conectar" (P1001, P1002, P1008, P1017) y errores de red. */
function isDatabaseUnavailable(err: unknown): boolean {
  const e = err as { name?: string; code?: string; message?: string } | null;
  if (!e) return false;
  if (e.name === 'PrismaClientInitializationError') return true;
  if (
    e.code &&
    ['P1001', 'P1002', 'P1008', 'P1017', 'ECONNREFUSED', 'ECONNRESET'].includes(e.code)
  ) {
    return true;
  }
  return /ECONNREFUSED|Can't reach database|Connection terminated/i.test(e.message ?? '');
}

/** `RAISE EXCEPTION ... ERRCODE = 'P0001'` de los triggers (el mensaje es un código, como `CASH_SESSION_NOT_OPEN`). */
export function isTriggerViolation(err: unknown): boolean {
  const e = err as {
    code?: string;
    message?: string;
    meta?: { code?: string; driverAdapterError?: { cause?: { originalCode?: string } } };
  } | null;
  if (!e) return false;
  if (
    e.code === 'P0001' ||
    e.meta?.code === 'P0001' ||
    e.meta?.driverAdapterError?.cause?.originalCode === 'P0001'
  ) {
    return true;
  }
  // Según cómo llegue el error de PostgreSQL, el código solo aparece en el texto.
  return /\bP0001\b/.test(e.message ?? '');
}

/** Manejador final de errores. Nunca filtra stack, SQL ni detalles internos al cliente. */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  // Express necesita los 4 parámetros para reconocerlo como manejador de errores.
  return (err: unknown, req, res, _next) => {
    if (res.headersSent) {
      // La respuesta ya empezó: no se puede cambiar; se corta la conexión.
      req.socket.destroy();
      return;
    }

    if (err instanceof AppError) {
      res.status(err.status).json(body(err.code, err.message, err.details));
      return;
    }
    if (err instanceof ResponseValidationError) {
      // Detalle completo solo al log; al cliente, el mensaje genérico (sin nombres de campos internos).
      logger.error({ err, issues: err.zodError.issues }, 'Una respuesta no cumple su esquema');
      res
        .status(500)
        .json(body(ERROR_CODES.INTERNAL_ERROR, 'Ocurrió un error inesperado. Probá de nuevo.'));
      return;
    }
    if (err instanceof ZodError) {
      res
        .status(400)
        .json(body(ERROR_CODES.VALIDATION_ERROR, 'Hay datos inválidos.', zodDetails(err)));
      return;
    }

    // Errores del parser de JSON (los marca body-parser con `type`).
    const parserType = (err as { type?: unknown } | null)?.type;
    if (parserType === 'entity.parse.failed') {
      res
        .status(400)
        .json(body(ERROR_CODES.VALIDATION_ERROR, 'El cuerpo del pedido no es un JSON válido.'));
      return;
    }
    if (parserType === 'entity.too.large') {
      res.status(413).json(body(ERROR_CODES.PAYLOAD_TOO_LARGE, 'El pedido es demasiado grande.'));
      return;
    }

    // La base no responde (conexión rechazada o cortada): 503 en cualquier ruta.
    if (isDatabaseUnavailable(err)) {
      logger.error({ err }, 'La base de datos no responde');
      res
        .status(503)
        .json(body(ERROR_CODES.DATABASE_UNAVAILABLE, 'No se puede conectar con la base de datos.'));
      return;
    }

    // Una segunda barrera de la base saltó (triggers de caja cerrada y de coherencia con la cuenta corriente,
    // ADR 006 sección 11): el backend ya lo controla antes, así que es un error NUESTRO. 500 genérico y registro.
    if (isTriggerViolation(err)) {
      logger.error(
        { err, trigger: true },
        'Una regla de la base de datos (trigger) rechazó la operación',
      );
      res
        .status(500)
        .json(body(ERROR_CODES.INTERNAL_ERROR, 'Ocurrió un error inesperado. Probá de nuevo.'));
      return;
    }

    // Cualquier otra cosa es un error inesperado: se registra completo y al cliente va el genérico.
    logger.error({ err }, 'Error inesperado');
    res
      .status(500)
      .json(body(ERROR_CODES.INTERNAL_ERROR, 'Ocurrió un error inesperado. Probá de nuevo.'));
  };
}
