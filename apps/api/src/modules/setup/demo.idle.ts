// Actividad del proceso de ejemplo: se apaga solo a los 60 minutos sin pedidos (ADR 009 sección 13).
import type { RequestHandler } from 'express';
import { markSafeMiddleware } from '../../middleware/marks';

export const DEMO_IDLE_MS = 60 * 60_000;

export class DemoActivity {
  private last: number;

  constructor(private readonly now: () => number = Date.now) {
    this.last = this.now();
  }

  touch(): void {
    this.last = this.now();
  }

  isIdle(): boolean {
    return this.now() - this.last >= DEMO_IDLE_MS;
  }

  /** Middleware que anota cada pedido. */
  get middleware(): RequestHandler {
    return markSafeMiddleware((_req, _res, next) => {
      this.touch();
      next();
    });
  }
}
