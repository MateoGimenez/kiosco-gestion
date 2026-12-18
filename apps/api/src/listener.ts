// Escucha de la puerta local que se puede mover entre `127.0.0.1` y `0.0.0.0` sin reiniciar el proceso
// (ADR 009 sección 12): cierra la escucha actual, abre la nueva y, si falla, vuelve a la anterior.
import { createServer, type RequestListener, type Server } from 'node:http';
import type { Socket } from 'node:net';
import ipaddr from 'ipaddr.js';
import type { Logger } from 'pino';

export class ListenError extends Error {
  constructor(message = 'No se pudo abrir la escucha.') {
    super(message);
    this.name = 'ListenError';
  }
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  try {
    const ip = address.includes('%') ? address.split('%')[0]! : address;
    if (!ipaddr.isValid(ip)) return false;
    return ipaddr.process(ip).range() === 'loopback';
  } catch {
    return false;
  }
}

export class LocalListener {
  private server: Server | null = null;
  private currentBind: string | null = null;
  private readonly sockets = new Set<Socket>();
  /** Todas las escuchas que siguen abiertas (la actual y las ya cerradas que todavía atienden pedidos en curso). */
  private readonly all = new Set<Server>();

  constructor(
    private readonly handler: RequestListener,
    private readonly port: number,
    private readonly logger: Logger,
    /** Si no se puede abrir ni la escucha nueva ni la anterior, la API queda sin atender: se sale (WinSW reinicia). */
    private readonly onFatal: () => void = () => process.exit(1),
  ) {}

  get bind(): string | null {
    return this.currentBind;
  }

  /** Abre la escucha en la dirección dada. */
  async start(bind: string): Promise<void> {
    this.server = await this.open(bind);
    this.currentBind = bind;
    this.logger.info(`Puerta local escuchando en ${bind}:${this.port}`);
  }

  /**
   * Cambia la dirección de escucha. Si no se puede abrir la nueva, vuelve a la anterior y lanza ListenError.
   * Los pedidos que están en curso (por ejemplo, el que pidió el cambio) terminan; las conexiones inactivas se cierran.
   */
  async rebind(bind: string): Promise<void> {
    const previous = this.currentBind;
    if (previous === bind) return;
    this.stopListening();
    try {
      this.server = await this.open(bind);
      this.currentBind = bind;
    } catch (err) {
      this.logger.error({ err }, 'No se pudo abrir la nueva escucha: se vuelve a la anterior');
      if (previous) {
        try {
          this.server = await this.open(previous);
          this.currentBind = previous;
        } catch (err2) {
          this.server = null;
          this.currentBind = null;
          this.logger.error(
            { err: err2 },
            'No se pudo abrir la nueva escucha ni volver a la anterior: se reinicia la API',
          );
          this.onFatal();
        }
      }
      throw new ListenError();
    }
    this.logger.info(`Puerta local escuchando en ${bind}:${this.port}`);
  }

  /** Corta las conexiones que no vienen de la propia PC (al apagar el acceso, las de otros equipos se cortan). */
  cutNonLoopbackConnections(): void {
    for (const socket of this.sockets) {
      if (!isLoopbackAddress(socket.remoteAddress)) socket.destroy();
    }
  }

  /** Parada ordenada: deja de aceptar y cierra las conexiones inactivas. */
  closeAll(): Promise<void>[] {
    this.server = null;
    this.currentBind = null;
    return [...this.all].map(
      (s) =>
        new Promise<void>((resolve) => {
          s.close(() => resolve());
          s.closeIdleConnections();
        }),
    );
  }

  /** Los pedidos largos que siguen abiertos se cortan. */
  closeAllConnections(): void {
    for (const s of this.all) s.closeAllConnections();
  }

  private stopListening(): void {
    const server = this.server;
    this.server = null;
    this.currentBind = null;
    if (!server) return;
    server.close();
    server.closeIdleConnections();
  }

  private open(bind: string): Promise<Server> {
    return new Promise((resolve, reject) => {
      const server = createServer(this.handler);
      this.all.add(server);
      server.once('close', () => this.all.delete(server));
      server.on('connection', (socket) => {
        this.sockets.add(socket);
        socket.once('close', () => this.sockets.delete(socket));
      });
      server.once('error', (err) => {
        this.all.delete(server);
        reject(err);
      });
      server.listen(this.port, bind, () => {
        resolve(server);
      });
    });
  }
}
