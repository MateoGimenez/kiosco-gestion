// Por qué puerta entró la persona: "LOCAL" (dentro del local) o "REMOTE" (desde afuera, por Tailscale).
// Lo decide el servidor (sesión o /api/health); acá solo se recuerda para elegir textos.
// Es solo comodidad visual: el backend es el que bloquea de verdad.
export type AccessChannel = 'LOCAL' | 'REMOTE';

let current: AccessChannel = 'LOCAL';

/** Puerta de la sesión actual (para los mensajes de error que se arman fuera de un componente). */
export function getAccessChannel(): AccessChannel {
  return current;
}

export function setAccessChannel(channel: AccessChannel): void {
  current = channel;
}

/** Normaliza el valor que manda la API ("LOCAL" | "REMOTE"; acepta minúsculas). Si no viene: `null`. */
export function parseAccessChannel(value: unknown): AccessChannel | null {
  if (typeof value !== 'string') return null;
  const upper = value.toUpperCase();
  return upper === 'LOCAL' || upper === 'REMOTE' ? upper : null;
}
