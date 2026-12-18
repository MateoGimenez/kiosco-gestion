// Estado de "primer uso / modo de ejemplo" que la pantalla pidió al abrir (lo provee RootGate).
// No vive en la caché de consultas: esa caché se vacía cada vez que se corta la sesión.
import { createContext, useContext } from 'react';
import type { SetupStatus } from './types';

export interface SetupStatusValue {
  /** `null` = no se pudo saber: la app sigue como siempre. */
  status: SetupStatus | null;
  /** Lo llama el asistente al terminar, para que la app deje de mostrarlo. */
  markSetupDone: () => void;
}

export const SetupStatusContext = createContext<SetupStatusValue>({
  status: null,
  markSetupDone: () => undefined,
});

export function useSetupStatus(): SetupStatus | null {
  return useContext(SetupStatusContext).status;
}

export function useMarkSetupDone(): () => void {
  return useContext(SetupStatusContext).markSetupDone;
}
