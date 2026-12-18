import { Button } from '../Button';
import { ROLE_LABELS } from '../../lib/roles';
import { DEMO_LOGINS, type SetupStatus } from '../../lib/setup/types';

interface DemoLoginsProps {
  /** Lo que mandó la API (`demoLogins`). Si no viene, se usan los usuarios fijos de ejemplo. */
  logins?: SetupStatus['demoLogins'];
  onPick: (username: string, password: string) => void;
}

/** En el login de ejemplo: los usuarios de prueba, para que nadie se trabe sin saber cómo entrar. */
export function DemoLogins({ logins, onPick }: DemoLoginsProps) {
  const password = logins?.password ?? DEMO_LOGINS.password;
  const entries =
    logins && logins.users.length > 0
      ? logins.users.map((u) => ({
          username: u.username,
          label: (ROLE_LABELS as Record<string, string>)[u.role] ?? u.fullName,
        }))
      : [
          { username: DEMO_LOGINS.owner, label: ROLE_LABELS.OWNER },
          { username: DEMO_LOGINS.employee, label: ROLE_LABELS.EMPLOYEE },
        ];
  return (
    <section className="demo-logins" aria-labelledby="demo-logins-title">
      <h2 id="demo-logins-title">Usuarios de ejemplo</h2>
      <p>
        {entries.map((entry, i) => (
          <span key={entry.username}>
            {i > 0 && ' '}
            {entry.label}: <strong>{entry.username}</strong>.
          </span>
        ))}{' '}
        Contraseña de {entries.length === 2 ? 'los dos' : 'todos'}: <strong>{password}</strong>.
      </p>
      <div className="demo-logins__actions">
        {entries.map((entry) => (
          <Button
            key={entry.username}
            variant="secondary"
            onClick={() => onPick(entry.username, password)}
          >
            Usar el {entry.label.toLowerCase()}
          </Button>
        ))}
      </div>
    </section>
  );
}
