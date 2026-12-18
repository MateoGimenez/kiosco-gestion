// Asistente de primer uso: se abre solo en la computadora del kiosco cuando todavía no hay dueño.
// Tres pasos (ADR 009, sección 11): 1 kiosco y dueño, 2 carpeta de copias, 3 clave de las copias.
// La clave privada vive solo en la memoria de esta pantalla: no se guarda en ningún lado.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../components/Button';
import { ErrorMessage } from '../components/ErrorMessage';
import { StepFolders, type FolderValues } from '../components/setup/StepFolders';
import { StepKey, type KeyState } from '../components/setup/StepKey';
import { StepOwner } from '../components/setup/StepOwner';
import { SetupStepper } from '../components/setup/SetupStepper';
import { ApiError } from '../lib/api';
import { friendlyMessage } from '../lib/apiMessages';
import { useAuth } from '../lib/auth-context';
import { setupApi } from '../lib/setup/api';
import { folderErrorInfo } from '../lib/setup/folderErrors';
import { useMarkSetupDone, useSetupStatus } from '../lib/setup/status-context';
import type { OwnerFields } from '../lib/setup/validation';

const TOTAL_STEPS = 3;

export function SetupWizardPage() {
  const status = useSetupStatus();
  const navigate = useNavigate();
  const markSetupDone = useMarkSetupDone();
  const { refreshSession, reload } = useAuth();
  const [step, setStep] = useState(1);
  const [owner, setOwner] = useState<OwnerFields>({
    storeName: '',
    fullName: '',
    username: '',
    password: '',
    repeat: '',
  });
  const [folders, setFolders] = useState<FolderValues>({
    useDefaultDir: true,
    customDir: '',
    useUsb: false,
    usbDir: '',
  });
  const [keyState, setKeyState] = useState<KeyState>(
    status?.hasBackupKey ? { status: 'already-set' } : { status: 'loading' },
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [ownerServerErrors, setOwnerServerErrors] = useState<{ username?: string }>({});
  const [folderServerErrors, setFolderServerErrors] = useState<{
    customDir?: string;
    usbDir?: string;
  }>({});
  const titleRef = useRef<HTMLDivElement>(null);
  // Evita pedir dos claves (React en desarrollo corre los efectos dos veces).
  const keyRequested = useRef(false);

  const createKey = useCallback(async () => {
    setKeyState({ status: 'loading' });
    try {
      const pair = await setupApi.createBackupKey();
      setKeyState({ status: 'ready', pair });
    } catch (error) {
      setKeyState({ status: 'error', error });
    }
  }, []);

  // La clave se crea al llegar al paso 3, una sola vez; si se vuelve atrás y adelante, es la misma.
  useEffect(() => {
    if (step === 3 && keyState.status === 'loading' && !keyRequested.current) {
      keyRequested.current = true;
      void createKey();
    }
  }, [step, keyState.status, createKey]);

  // Al cambiar de paso el foco va al título (lo lee el lector de pantalla) y se vuelve arriba.
  useEffect(() => {
    // Paso 1: el cursor queda en el primer campo. En los otros, en el título (lo lee el lector de pantalla).
    const target =
      step === 1
        ? titleRef.current?.querySelector<HTMLElement>('input[name="storeName"]')
        : titleRef.current?.querySelector<HTMLElement>('#setup-step-title');
    target?.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0 });
  }, [step]);

  function go(next: number) {
    setSubmitError(null);
    setStep(next);
  }

  function retryKey() {
    void createKey();
  }

  function newKey() {
    setSubmitError(null);
    void createKey();
  }

  async function finish() {
    if (submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await setupApi.complete({
        storeName: owner.storeName.trim(),
        owner: {
          username: owner.username.trim().toLowerCase(),
          fullName: owner.fullName.trim(),
          password: owner.password,
        },
        backupDir: folders.useDefaultDir ? null : folders.customDir.trim(),
        backupExtraDir: folders.useUsb ? folders.usbDir.trim() : null,
        recipient: keyState.status === 'ready' ? keyState.pair.publicKey : null,
      });
      // Ya quedó la sesión iniciada: se pide a la API para que toda la app la tome.
      if (!(await refreshSession())) reload();
      void navigate('/primer-uso/listo', { replace: true });
      markSetupDone();
    } catch (error) {
      const folder = folderErrorInfo(error);
      if (error instanceof ApiError && error.code === 'USERNAME_TAKEN') {
        setOwnerServerErrors({ username: 'Ese usuario ya existe. Elegí otro.' });
        go(1);
      } else if (folder) {
        setFolderServerErrors({
          ...(folder.field === 'backupExtraDir'
            ? { usbDir: folder.message }
            : { customDir: folder.message }),
        });
        go(2);
      } else {
        setSubmitError(error);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="setup">
      <header className="setup__header">
        <p className="login__brand">Kiosco</p>
        <SetupStepper step={step} total={TOTAL_STEPS} />
      </header>
      <div className="setup__card screen-only" ref={titleRef}>
        {step === 1 && (
          <StepOwner
            values={owner}
            onChange={(values) => {
              setOwner(values);
              setOwnerServerErrors({});
            }}
            serverErrors={ownerServerErrors}
            onNext={() => go(2)}
          />
        )}
        {step === 2 && (
          <StepFolders
            values={folders}
            onChange={(values) => {
              setFolders(values);
              setFolderServerErrors({});
            }}
            serverErrors={folderServerErrors}
            onBack={() => go(1)}
            onNext={() => go(3)}
          />
        )}
        {step === 3 && (
          <StepKey
            keyState={keyState}
            storeName={owner.storeName.trim()}
            submitting={submitting}
            submitError={submitError ? renderSubmitError(submitError, finish, newKey) : null}
            onRetryKey={retryKey}
            onBack={() => go(2)}
            onFinish={() => void finish()}
          />
        )}
      </div>
    </main>
  );
}

/** Qué decir si falla "Terminar": qué pasó, si algo se guardó y qué hacer. */
function renderSubmitError(
  error: unknown,
  retry: () => Promise<void>,
  newKey: () => void,
): ReactNode {
  if (error instanceof ApiError && error.code === 'SETUP_KEY_NOT_GENERATED') {
    return (
      <div className="error-message" role="alert">
        <p className="error-message__title">La clave venció</p>
        <p>{friendlyMessage(error)} La clave anterior ya no sirve: imprimí o guardá la nueva.</p>
        <Button variant="secondary" onClick={newKey}>
          Crear una clave nueva
        </Button>
      </div>
    );
  }
  if (error instanceof ApiError && error.status === 404) {
    return (
      <div className="error-message" role="alert">
        <p className="error-message__title">La configuración ya estaba terminada</p>
        <p>Otra persona la terminó antes. No se guardó nada de lo que escribiste.</p>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Ir a entrar
        </Button>
      </div>
    );
  }
  const retryable = !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
  return (
    <ErrorMessage
      title="No se pudo terminar la configuración"
      message={`${friendlyMessage(error)}${error instanceof ApiError && error.code === 'NETWORK_ERROR' ? ' No se guardó nada.' : ''}`}
      {...(retryable ? { onRetry: () => void retry() } : {})}
    />
  );
}
