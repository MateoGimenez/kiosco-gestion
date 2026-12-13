// Lector de `multipart/form-data` de la importación (ADR 005 punto 3, importacion-productos.md 8.1 paso 1). Con `busboy`,
// EN MEMORIA y con tope: una parte `file` (el `.xlsx`, hasta 5 MB) y, solo en la confirmación, una parte `payload`
// (texto JSON, hasta 100 KB). Se llama DESPUÉS de sesión y rol (los middlewares de la ruta). Si el archivo pasa el tope,
// se corta la lectura en ese momento.
import type { Request } from 'express';
import busboy from 'busboy';
import { ERROR_CODES, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_FILE_MB } from '@kiosco/shared';
import { AppError } from '../../errors';
import { fieldsError } from '../../lib/owner-fields';
import { cleanOriginalFileName } from '../purchases/attachments.storage';

export const IMPORT_PAYLOAD_MAX_BYTES = 100 * 1024;
/** Lo que se tolera de "envoltorio" del multipart además del archivo y el payload. */
const MULTIPART_OVERHEAD = 64 * 1024;

export interface ImportUpload {
  bytes: Buffer;
  /** Nombre original limpio (solo para mostrar). */
  fileName: string;
  /** Texto de la parte `payload` (solo en la confirmación). */
  payloadText: string | null;
}

const fileRequired = () =>
  new AppError(400, ERROR_CODES.IMPORT_FILE_REQUIRED, 'Falta el archivo de la planilla (.xlsx).');
const tooLarge = () =>
  new AppError(
    400,
    ERROR_CODES.IMPORT_FILE_TOO_LARGE,
    `El archivo pesa más de ${IMPORT_MAX_FILE_MB} MB.`,
    { maxMb: IMPORT_MAX_FILE_MB },
  );
const badForm = (message: string) =>
  fieldsError(400, ERROR_CODES.VALIDATION_ERROR, 'El pedido no es válido.', [
    { path: 'payload', message },
  ]);

export function readImportUpload(
  req: Request,
  options: { allowPayload: boolean },
): Promise<ImportUpload> {
  // Atajo: si el pedido ya declara un tamaño imposible, ni se empieza a leer.
  const declared = Number(req.headers['content-length']);
  const maxTotal =
    IMPORT_MAX_FILE_BYTES +
    (options.allowPayload ? IMPORT_PAYLOAD_MAX_BYTES : 0) +
    MULTIPART_OVERHEAD;
  if (Number.isFinite(declared) && declared > maxTotal) {
    req.resume();
    req.res?.setHeader('Connection', 'close');
    return Promise.reject(tooLarge());
  }

  return new Promise<ImportUpload>((resolve, reject) => {
    let parser: busboy.Busboy;
    try {
      parser = busboy({
        headers: req.headers,
        limits: {
          fileSize: IMPORT_MAX_FILE_BYTES,
          files: 2,
          fields: options.allowPayload ? 2 : 0,
          fieldSize: IMPORT_PAYLOAD_MAX_BYTES,
          parts: 4,
          headerPairs: 20,
        },
        preservePath: true,
        defParamCharset: 'utf8',
      });
    } catch {
      reject(fileRequired());
      return;
    }

    let settled = false;
    let file: { bytes: Buffer; name: string } | null = null;
    let fileParts = 0;
    let payloadText: string | null = null;

    const finish = (err: AppError | null) => {
      if (settled) return;
      settled = true;
      // Se deja de leer el resto del cuerpo y se cierra la conexión después de responder.
      req.unpipe(parser);
      req.resume();
      if (err) {
        req.res?.setHeader('Connection', 'close');
        reject(err);
        return;
      }
      if (!file || file.bytes.length === 0 || fileParts !== 1) {
        reject(fileRequired());
        return;
      }
      if (options.allowPayload && payloadText === null) {
        reject(badForm('Falta el campo "payload".'));
        return;
      }
      resolve({
        bytes: file.bytes,
        fileName: cleanOriginalFileName(file.name, 'xlsx'),
        payloadText,
      });
    };

    parser.on('file', (fieldName, stream, info) => {
      if (fieldName !== 'file') {
        // Un archivo en otro campo es lo mismo que no mandar el archivo.
        stream.resume();
        finish(fileRequired());
        return;
      }
      fileParts += 1;
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('limit', () => finish(tooLarge()));
      stream.on('error', () => finish(fileRequired()));
      stream.on('end', () => {
        if (settled) return;
        file = { bytes: Buffer.concat(chunks), name: info.filename ?? '' };
      });
    });
    parser.on('field', (name, value, info) => {
      if (!options.allowPayload || name !== 'payload') {
        finish(badForm('Mandá solo el archivo.'));
        return;
      }
      if (info.valueTruncated) {
        finish(badForm('El payload es demasiado grande.'));
        return;
      }
      payloadText = value;
    });
    parser.on('fieldsLimit', () => finish(badForm('Hay campos de más.')));
    parser.on('filesLimit', () => finish(fileRequired()));
    parser.on('partsLimit', () => finish(badForm('Hay partes de más.')));
    parser.on('error', () => finish(fileRequired()));
    parser.on('close', () => finish(null));
    req.on('error', () => finish(fileRequired()));
    req.pipe(parser);
  });
}
