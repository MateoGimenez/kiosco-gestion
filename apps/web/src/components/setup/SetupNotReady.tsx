import { Button } from '../Button';

/** Se ve en una tablet o celular cuando la computadora del kiosco todavía no terminó el asistente. */
export function SetupNotReady() {
  return (
    <main className="login">
      <div className="login__card">
        <p className="login__brand">Kiosco</p>
        <h1>Kiosco todavía no está listo</h1>
        <p>Terminá la configuración en la computadora del kiosco.</p>
        <p className="page__note">Cuando esté lista, volvé a abrir esta página.</p>
        <Button variant="secondary" large onClick={() => window.location.reload()}>
          Volver a mirar
        </Button>
      </div>
    </main>
  );
}
