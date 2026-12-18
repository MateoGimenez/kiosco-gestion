import { useState, type FormEvent } from 'react';
import { Button } from '../Button';
import { TextField } from '../TextField';
import { RECOMMENDED_BACKUP_DIR } from '../../lib/setup/types';
import { validateFolder } from '../../lib/setup/validation';

export interface FolderValues {
  useDefaultDir: boolean;
  customDir: string;
  useUsb: boolean;
  usbDir: string;
}

interface StepFoldersProps {
  values: FolderValues;
  onChange: (values: FolderValues) => void;
  serverErrors?: { customDir?: string; usbDir?: string };
  onBack: () => void;
  onNext: () => void;
}

/** Paso 2: carpeta de las copias de seguridad y pendrive opcional. */
export function StepFolders({ values, onChange, serverErrors, onBack, onNext }: StepFoldersProps) {
  const [errors, setErrors] = useState<{ customDir?: string; usbDir?: string }>({});
  const shown = { ...serverErrors, ...errors };
  const patch = (next: Partial<FolderValues>) => {
    onChange({ ...values, ...next });
    setErrors({});
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (!values.useDefaultDir) {
      const problem = validateFolder(values.customDir);
      if (problem) found.customDir = problem;
    }
    if (values.useUsb) {
      const problem = validateFolder(values.usbDir);
      if (problem) found.usbDir = problem;
      else if (
        !values.useDefaultDir
          ? values.usbDir.trim().toLowerCase() === values.customDir.trim().toLowerCase()
          : values.usbDir.trim().toLowerCase() === RECOMMENDED_BACKUP_DIR.toLowerCase()
      )
        found.usbDir = 'La carpeta del pendrive tiene que ser distinta de la principal.';
    }
    setErrors(found);
    if (found.customDir) return document.querySelector<HTMLElement>('[name="customDir"]')?.focus();
    if (found.usbDir) return document.querySelector<HTMLElement>('[name="usbDir"]')?.focus();
    onNext();
  }

  return (
    <form className="form setup__form" onSubmit={submit} noValidate>
      <div className="setup__intro">
        <h1 id="setup-step-title" tabIndex={-1}>
          ¿Dónde guardamos las copias de seguridad?
        </h1>
        <p>
          Kiosco hace copias de tus datos solo, para que no pierdas nada si se rompe la computadora.
        </p>
      </div>

      <fieldset className="choice-group">
        <legend>Carpeta de las copias</legend>
        <label className="choice">
          <input
            type="radio"
            name="folder"
            checked={values.useDefaultDir}
            onChange={() => patch({ useDefaultDir: true })}
          />
          <span>
            <strong>Usar la recomendada</strong> <span className="tag">Recomendada</span>
            <code className="choice__path">{RECOMMENDED_BACKUP_DIR}</code>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="folder"
            checked={!values.useDefaultDir}
            onChange={() => patch({ useDefaultDir: false })}
          />
          <span>
            <strong>Elegir otra carpeta</strong>
          </span>
        </label>
        {!values.useDefaultDir && (
          <TextField
            name="customDir"
            label="Carpeta"
            hint="Escribila completa, con la letra del disco. Por ejemplo: D:\Copias"
            value={values.customDir}
            onChange={(event) => patch({ customDir: event.target.value })}
            error={shown.customDir}
            autoComplete="off"
            spellCheck={false}
          />
        )}
      </fieldset>

      <fieldset className="choice-group">
        <legend>Copia extra (opcional)</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={values.useUsb}
            onChange={(event) => patch({ useUsb: event.target.checked })}
          />
          Guardar también una copia en un pendrive
        </label>
        {values.useUsb && (
          <TextField
            name="usbDir"
            label="Carpeta en el pendrive"
            hint="Por ejemplo: E:\KioscoCopias. Si el pendrive no está enchufado, la copia igual se hace en la carpeta principal."
            value={values.usbDir}
            onChange={(event) => patch({ usbDir: event.target.value })}
            error={shown.usbDir}
            autoComplete="off"
            spellCheck={false}
          />
        )}
      </fieldset>

      <details className="fold">
        <summary>¿Cómo hago para que las copias suban a Google Drive?</summary>
        <ol>
          <li>Abrí Google Drive para escritorio (el ícono al lado del reloj).</li>
          <li>
            Entrá a Preferencias y buscá la opción para agregar una carpeta de tu computadora.
          </li>
          <li>
            Elegí{' '}
            <code>
              {values.useDefaultDir
                ? RECOMMENDED_BACKUP_DIR
                : values.customDir.trim() || RECOMMENDED_BACKUP_DIR}
            </code>
            .
          </li>
        </ol>
        <p>Podés hacerlo después: las copias se guardan en la carpeta de todos modos.</p>
      </details>

      <div className="setup__actions">
        <Button variant="secondary" large onClick={onBack}>
          Atrás
        </Button>
        <Button type="submit" large>
          Seguir
        </Button>
      </div>
    </form>
  );
}
