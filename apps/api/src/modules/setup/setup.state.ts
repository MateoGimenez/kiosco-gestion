// Estado en memoria del primer uso: la clave pública pendiente (60 min) y el límite de pedidos de claves.
// Nunca se guarda acá una clave privada.

/** Cuánto vale la clave pendiente desde que se generó. */
export const PENDING_KEY_TTL_MS = 60 * 60_000;
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX = 5;

export type BeginResult = { ok: true; done: () => void } | { ok: false; retryAfterSeconds: number };

export class SetupState {
  private pending: { publicKey: string; createdAt: number } | null = null;
  private attempts: number[] = [];
  private inFlight = false;

  constructor(private readonly now: () => number = Date.now) {}

  /** Reserva un pedido de claves: como máximo 5 cada 10 minutos y uno a la vez. */
  begin(): BeginResult {
    const now = this.now();
    this.attempts = this.attempts.filter((t) => now - t < RATE_WINDOW_MS);
    if (this.inFlight) return { ok: false, retryAfterSeconds: 5 };
    if (this.attempts.length >= RATE_MAX) {
      const oldest = this.attempts[0]!;
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000)),
      };
    }
    this.attempts.push(now);
    this.inFlight = true;
    return {
      ok: true,
      done: () => {
        this.inFlight = false;
      },
    };
  }

  /** Guarda la pública pendiente (cada llamada reemplaza la anterior). */
  setPending(publicKey: string): number {
    const createdAt = this.now();
    this.pending = { publicKey, createdAt };
    return createdAt;
  }

  /** ¿`recipient` es la pública pendiente y no venció? */
  matchesPending(recipient: string): boolean {
    const p = this.pending;
    if (!p) return false;
    if (this.now() - p.createdAt > PENDING_KEY_TTL_MS) {
      this.pending = null;
      return false;
    }
    return p.publicKey === recipient;
  }

  clearPending(): void {
    this.pending = null;
  }
}
