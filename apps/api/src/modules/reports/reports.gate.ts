// Límite de reportes JSON corriendo a la vez en todo el proceso (las dos puertas, local y remota, lo comparten).
// Cada reporte ocupa una conexión de la base durante su transacción (hasta ~25 s); sin tope, unos pocos
// reportes simultáneos dejarían sin conexión a las ventas y la caja (ver `MAX_DB_CONNECTIONS` en db/prisma.ts).

/** Reportes JSON a la vez. Con la exportación (1) suman 3 de las 10 conexiones: quedan 7 para el mostrador. */
export const MAX_CONCURRENT_JSON_REPORTS = 2;

/** Segundos que se sugieren esperar cuando el servidor está lleno (encabezado `Retry-After`). */
export const REPORT_BUSY_RETRY_SECONDS = 5;

/** Contador simple: el límite se pasa en cada pedido, así los tests pueden bajarlo. */
export class ReportGate {
  private running = 0;

  tryAcquire(max: number): boolean {
    if (this.running >= max) return false;
    this.running += 1;
    return true;
  }

  release(): void {
    if (this.running > 0) this.running -= 1;
  }

  get active(): number {
    return this.running;
  }
}

/** Compartido por todo el proceso. */
export const jsonReportGate = new ReportGate();
