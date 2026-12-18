import { useState, type FormEvent } from 'react';
import { Button } from '../Button';
import { TextField } from '../TextField';
import { validateOwnerStep, type OwnerErrors, type OwnerFields } from '../../lib/setup/validation';

interface StepOwnerProps {
  values: OwnerFields;
  onChange: (values: OwnerFields) => void;
  /** Errores que vienen del servidor (por ejemplo, "ese usuario ya existe"). */
  serverErrors?: OwnerErrors;
  onNext: () => void;
}

/** Paso 1: nombre del kiosco y datos del dueño. */
export function StepOwner({ values, onChange, serverErrors, onNext }: StepOwnerProps) {
  const [errors, setErrors] = useState<OwnerErrors>({});
  const [visible, setVisible] = useState(false);
  const shown = { ...serverErrors, ...errors };
  const set = (key: keyof OwnerFields) => (event: { target: { value: string } }) => {
    onChange({ ...values, [key]: event.target.value });
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = validateOwnerStep(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      // Foco en el primer campo con error, en el orden en que se ven.
      const order: (keyof OwnerFields)[] = [
        'storeName',
        'fullName',
        'username',
        'password',
        'repeat',
      ];
      const first = order.find((key) => found[key]);
      if (first) document.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    onNext();
  }

  return (
    <form className="form setup__form" onSubmit={submit} noValidate>
      <div className="setup__intro">
        <h1 id="setup-step-title" tabIndex={-1}>
          Empecemos por tu kiosco
        </h1>
        <p>Con estos datos armamos tu usuario. Es el del dueño: puede ver y cambiar todo.</p>
      </div>
      <TextField
        name="storeName"
        label="Nombre del kiosco"
        hint="Aparece en los reportes y los pedidos."
        value={values.storeName}
        onChange={set('storeName')}
        error={shown.storeName}
        maxLength={80}
        autoComplete="organization"
      />
      <TextField
        name="fullName"
        label="Tu nombre y apellido"
        value={values.fullName}
        onChange={set('fullName')}
        error={shown.fullName}
        maxLength={80}
        autoComplete="name"
      />
      <TextField
        name="username"
        label="Usuario"
        hint="Es con el que vas a entrar. Sin acentos ni espacios. Por ejemplo: pepe"
        value={values.username}
        onChange={set('username')}
        error={shown.username}
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      <TextField
        name="password"
        label="Contraseña"
        hint="Al menos 8 caracteres. Anotala en un lugar seguro."
        type={visible ? 'text' : 'password'}
        value={values.password}
        onChange={set('password')}
        error={shown.password}
        autoComplete="new-password"
      />
      <TextField
        name="repeat"
        label="Repetí la contraseña"
        type={visible ? 'text' : 'password'}
        value={values.repeat}
        onChange={set('repeat')}
        error={shown.repeat}
        autoComplete="new-password"
      />
      <label className="check">
        <input
          type="checkbox"
          checked={visible}
          onChange={(event) => setVisible(event.target.checked)}
        />
        Mostrar contraseña
      </label>
      <div className="setup__actions">
        <Button type="submit" large>
          Seguir
        </Button>
      </div>
    </form>
  );
}
