// Puerta de entrada de toda la app: antes de mostrar cualquier pantalla pregunta si falta el
// asistente de primer uso o si estamos en los datos de ejemplo (GET /api/setup/status).
// Si la pregunta falla, la app sigue como siempre: un error acá nunca debe frenar las ventas.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet } from 'react-router';
import { LoadingState } from '../components/LoadingState';
import { DemoBanner } from '../components/setup/DemoBanner';
import { SetupNotReady } from '../components/setup/SetupNotReady';
import { setupApi } from '../lib/setup/api';
import { SetupStatusContext, type SetupStatusValue } from '../lib/setup/status-context';
import type { SetupStatus } from '../lib/setup/types';
import { SetupWizardPage } from '../pages/SetupWizardPage';

type Loaded = { done: false } | { done: true; status: SetupStatus | null };

export function RootGate() {
  const [loaded, setLoaded] = useState<Loaded>({ done: false });

  useEffect(() => {
    const controller = new AbortController();
    setupApi
      .status(controller.signal)
      .then((status) => setLoaded({ done: true, status }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setLoaded({ done: true, status: null });
      });
    return () => controller.abort();
  }, []);

  const markSetupDone = useCallback(
    () =>
      setLoaded((prev) =>
        prev.done && prev.status
          ? { done: true, status: { ...prev.status, needsSetup: false, hasBackupKey: true } }
          : prev,
      ),
    [],
  );
  const status = loaded.done ? loaded.status : null;
  const value = useMemo<SetupStatusValue>(
    () => ({ status, markSetupDone }),
    [status, markSetupDone],
  );

  if (!loaded.done) {
    return (
      <div className="fullscreen">
        <LoadingState label="Abriendo el sistema…" />
      </div>
    );
  }

  let content;
  if (status?.needsSetup) {
    content = status.fromThisPc ? <SetupWizardPage /> : <SetupNotReady />;
  } else {
    content = <Outlet />;
  }

  return (
    <SetupStatusContext.Provider value={value}>
      {status?.isDemo && <DemoBanner />}
      {content}
    </SetupStatusContext.Provider>
  );
}
