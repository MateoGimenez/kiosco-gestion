import { Button } from '../Button';
import { DEMO_LOGINS } from '../../lib/setup/types';

interface DemoLoginsProps {
  onPick: (username: string, password: string) => void;
}

/** En el login de ejemplo: los usuarios de prueba, para que nadie se trabe sin saber cómo entrar. */
export function DemoLogins({ onPick }: DemoLoginsProps) {
  return (
    <section className="demo-logins" aria-labelledby="demo-logins-title">
      <h2 id="demo-logins-title">Usuarios de ejemplo</h2>
      <p>
        Dueño: <strong>{DEMO_LOGINS.owner}</strong>. Empleado:{' '}
        <strong>{DEMO_LOGINS.employee}</strong>. Contraseña de los dos:{' '}
        <strong>{DEMO_LOGINS.password}</strong>.
      </p>
      <div className="demo-logins__actions">
        <Button variant="secondary" onClick={() => onPick(DEMO_LOGINS.owner, DEMO_LOGINS.password)}>
          Usar el dueño
        </Button>
        <Button
          variant="secondary"
          onClick={() => onPick(DEMO_LOGINS.employee, DEMO_LOGINS.password)}
        >
          Usar el empleado
        </Button>
      </div>
    </section>
  );
}
