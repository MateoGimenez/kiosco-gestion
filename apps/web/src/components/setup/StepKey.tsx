import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../Button';
import { ErrorMessage } from '../ErrorMessage';
import { LoadingState } from '../LoadingState';
import { Notice } from '../Notice';
import { TextField } from '../TextField';
import { groupKey, keyFileContent, saveKeyFile, sheetSentence } from '../../lib/setup/keyFile';
import type { BackupKeyPair } from '../../lib/setup/types';
import { KEY_CHECK_LENGTH, keyTailMatches } from '../../lib/setup/validation';

export type KeyState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; pair: BackupKeyPair }
  /** La instalación ya tiene clave (settings.backup_age_recipient): no se crea otra. */
  | { status: 'already-set' };

interface StepKeyProps {
  keyState: KeyState;
  storeName: string;
  submitting: boolean;
  /** Error al terminar (ya armado por el asistente, con sus botones). */
  submitError?: ReactNode;
  onRetryKey: () => void;
  onBack: () => void;
  onFinish: () => void;
}

/** Paso 3: la clave de recuperación de las copias y cómo guardarla. */
export function StepKey({
  keyState,
  storeName,
  submitting,
  submitError,
  onRetryKey,
  onBack,
  onFinish,
}: StepKeyProps) {
  const [typed, setTyped] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const pair = keyState.status === 'ready' ? keyState.pair : null;
  const grouped = pair ? groupKey(pair.privateKey, KEY_CHECK_LENGTH) : null;
  const info = pair
    ? { storeName, createdAt: pair.createdAt, publicKeyTail: pair.publicKeyTail }
    : null;

  async function saveToUsb() {
    if (!pair || !info) return;
    setSaveNote(null);
    setSaveError(null);
    try {
      const result = await saveKeyFile(keyFileContent(info, pair.privateKey));
      if (result === 'saved')
        setSaveNote('Listo. Revisá que el archivo haya quedado en el pendrive y no en esta PC.');
    } catch {
      setSaveError('No se pudo guardar el archivo. Probá de nuevo o usá Imprimir.');
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pair && !keyTailMatches(pair.privateKey, typed)) {
      setMismatch(true);
      return;
    }
    onFinish();
  }

  const canFinish =
    keyState.status === 'already-set' ||
    (pair !== null && typed.replace(/\s+/g, '').length === KEY_CHECK_LENGTH);

  return (
    <form className="form setup__form" onSubmit={submit} noValidate>
      <div className="setup__intro">
        <h1 id="setup-step-title" tabIndex={-1}>
          La clave de las copias
        </h1>
        {keyState.status !== 'already-set' && (
          <p className="setup__lead">Sin esta clave, las copias de seguridad no se pueden abrir.</p>
        )}
      </div>

      {keyState.status === 'loading' && <LoadingState label="Creando tu clave…" />}
      {keyState.status === 'error' && (
        <ErrorMessage
          title="No se pudo crear la clave"
          error={keyState.error}
          onRetry={onRetryKey}
        />
      )}
      {keyState.status === 'already-set' && (
        <Notice variant="success">
          Esta computadora ya tiene su clave de copias. No hace falta crear otra. Tocá Terminar para
          entrar.
        </Notice>
      )}

      {pair && info && (
        <>
          <div className="key-box">
            <p className="key-box__label">Tu clave</p>
            <p className="key-box__value" data-testid="backup-key">
              <span className="key-prefix">{grouped?.prefix}</span>
              {grouped?.head}
              <mark>{grouped?.tail}</mark>
            </p>
          </div>
          <div className="key-actions">
            <Button variant="secondary" large onClick={() => window.print()}>
              Imprimir
            </Button>
            <Button variant="secondary" large onClick={() => void saveToUsb()}>
              Guardar en pendrive
            </Button>
          </div>
          <p className="page__note">
            Al guardar en pendrive se abre una ventana: elegí el pendrive, no la PC.
          </p>
          {saveNote && <Notice variant="success">{saveNote}</Notice>}
          {saveError && <ErrorMessage title="No se guardó el archivo" message={saveError} />}
          <Notice variant="warning">
            Guardala lejos de esta computadora. No la dejes en la PC, ni en Google Drive, ni en el
            mail.
          </Notice>
          <TextField
            label="Para seguir, escribí los últimos 6 caracteres de la clave"
            hint="Son los que están marcados arriba. Así comprobamos que la guardaste."
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setMismatch(false);
            }}
            error={
              mismatch
                ? 'No son esos. Mirá bien el final de la clave y escribilos de nuevo.'
                : undefined
            }
            maxLength={KEY_CHECK_LENGTH + 4}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            name="keyTail"
          />
          {/* La hoja que sale por la impresora: solo se ve al imprimir (ver setup.css). */}
          <section className="key-sheet" aria-hidden="true">
            <h2>Clave de las copias de seguridad</h2>
            <p>{sheetSentence(info)}</p>
            <p className="key-sheet__key">
              <span className="key-prefix">{grouped?.prefix}</span>
              {grouped?.head}
              {grouped?.tail}
            </p>
          </section>
        </>
      )}

      {submitError}

      <div className="setup__actions">
        <Button variant="secondary" large onClick={onBack} disabled={submitting}>
          Atrás
        </Button>
        <Button type="submit" large loading={submitting} disabled={!canFinish}>
          {submitting ? 'Guardando…' : 'Terminar'}
        </Button>
      </div>
    </form>
  );
}
