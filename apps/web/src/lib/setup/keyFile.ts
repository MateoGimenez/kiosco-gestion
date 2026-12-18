// Texto de la hoja impresa y del archivo de la clave de las copias (ADR 006 6.7.5, punto 5).
import { formatDateTime } from '@kiosco/shared';

export const KEY_FILE_NAME = 'clave-copias-kiosco.txt';

interface SheetInfo {
  storeName: string;
  createdAt: string;
  publicKeyTail: string;
}

/** Fecha sin la hora: "18/12/2026". */
function dayOf(iso: string): string {
  return formatDateTime(iso).split(',')[0] ?? '';
}

/** El texto de la hoja, tal como lo definió el ADR. */
export function sheetSentence({ storeName, createdAt, publicKeyTail }: SheetInfo): string {
  return (
    `Clave para abrir las copias de seguridad del kiosco ${storeName}. ` +
    `Creada el ${dayOf(createdAt)}. ` +
    `La pantalla Copias muestra "clave …${publicKeyTail}". ` +
    'No la guardes en la PC del kiosco, ni en Google Drive, ni en el mail. ' +
    'Si perdés esta y la otra copia, no se puede abrir ninguna copia.'
  );
}

/** Contenido del archivo `clave-copias-kiosco.txt`. */
export function keyFileContent(info: SheetInfo, privateKey: string): string {
  return `${sheetSentence(info)}\r\n\r\n${privateKey}\r\n`;
}

/**
 * Guarda el archivo. Con el selector de archivos del navegador la persona elige el pendrive;
 * si el navegador no lo tiene, se baja como un archivo común.
 */
export async function saveKeyFile(content: string): Promise<'saved' | 'cancelled'> {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const picker = (
    window as unknown as {
      showSaveFilePicker?: (options: unknown) => Promise<{
        createWritable: () => Promise<{
          write: (b: Blob) => Promise<void>;
          close: () => Promise<void>;
        }>;
      }>;
    }
  ).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: KEY_FILE_NAME,
        types: [{ description: 'Archivo de texto', accept: { 'text/plain': ['.txt'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'saved';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      throw error;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = KEY_FILE_NAME;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return 'saved';
}

const KEY_PREFIX = 'AGE-SECRET-KEY-PQ-1';

/**
 * La clave para leerla y copiarla a mano: el prefijo fijo entero y, después, bloques de 4
 * caracteres separados por espacios. `tail` son los últimos `tailLength` caracteres (los que se
 * piden para seguir). Solo cambia lo que se ve: el archivo y la API usan la clave exacta.
 */
export function groupKey(
  key: string,
  tailLength: number,
): { prefix: string; head: string; tail: string } {
  const prefix = key.startsWith(KEY_PREFIX) ? KEY_PREFIX : '';
  const rest = key.slice(prefix.length);
  const cut = rest.length - tailLength;
  const group = (start: number, end: number) => {
    let out = '';
    for (let i = start; i < end; i++) out += (i > 0 && i % 4 === 0 ? ' ' : '') + rest[i];
    return out;
  };
  // El espacio que cae justo antes de la parte resaltada se queda en la primera parte.
  const head = group(0, cut) + (cut % 4 === 0 ? ' ' : '');
  return { prefix, head, tail: group(cut, rest.length).replace(/^ /, '') };
}
