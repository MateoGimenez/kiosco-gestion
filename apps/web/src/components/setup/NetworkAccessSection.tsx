// Configuración > Acceso desde otros dispositivos (solo dueño; el cambio, solo desde esta PC).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorMessage } from '../ErrorMessage';
import { LoadingState } from '../LoadingState';
import { Notice } from '../Notice';
import { ApiError } from '../../lib/api';
import { setupApi, setupKeys } from '../../lib/setup/api';
import type { NetworkAccess } from '../../lib/setup/types';

export function NetworkAccessSection() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: setupKeys.networkAccess,
    queryFn: ({ signal }) => setupApi.networkAccess(signal),
    retry: false,
  });
  const change = useMutation({
    mutationFn: (enabled: boolean) => setupApi.setNetworkAccess(enabled),
    onSuccess: (data) => queryClient.setQueryData(setupKeys.networkAccess, data),
  });

  // 404: no existe en esta instalación (por ejemplo, en el modo de ejemplo). No se muestra nada.
  if (query.error instanceof ApiError && query.error.status === 404) return null;

  return (
    <section className="panel" aria-labelledby="network-title">
      <h2 id="network-title">Acceso desde otros dispositivos</h2>
      {query.isPending && <LoadingState label="Cargando el acceso…" />}
      {query.isError && (
        <ErrorMessage
          title="No se pudo ver el acceso desde otros dispositivos"
          message="Tus datos están a salvo. Probá de nuevo."
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isSuccess && (
        <NetworkAccessBody
          data={query.data}
          pending={change.isPending}
          error={change.error}
          onToggle={(next) => change.mutate(next)}
        />
      )}
    </section>
  );
}

interface BodyProps {
  data: NetworkAccess;
  pending: boolean;
  error: unknown;
  onToggle: (enabled: boolean) => void;
}

function NetworkAccessBody({ data, pending, error, onToggle }: BodyProps) {
  const on = data.enabled === true;
  const locked = !data.managed || !data.canChange;
  let reason: string | null = null;
  if (!data.managed) reason = 'En esta instalación no se puede cambiar desde acá.';
  else if (!data.canChange)
    reason = 'Solo se puede cambiar desde la computadora del kiosco. Entrá desde esa computadora.';

  return (
    <>
      <p>
        Con esto prendido, las tablets y los celulares del local pueden usar Kiosco por el WiFi.
        Apagado, solo se usa en esta computadora.
      </p>
      <div className="switch-row">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-describedby={reason ? 'network-reason' : undefined}
          className="switch"
          disabled={locked || pending}
          onClick={() => onToggle(!on)}
        >
          <span className="switch__track" aria-hidden="true">
            <span className="switch__thumb" />
          </span>
          <span className="switch__label">Permitir que entren otros dispositivos</span>
        </button>
        <span className={on ? 'status status--ok' : 'status status--off'}>
          {pending ? 'Cambiando…' : on ? 'Prendido' : 'Apagado'}
        </span>
      </div>
      {reason && (
        <p className="page__note" id="network-reason">
          {reason}
        </p>
      )}
      {error != null && <ErrorMessage title="No se pudo cambiar" error={error} />}

      {on && (
        <div className="network-on">
          {data.addresses.length > 0 ? (
            <>
              <p>
                <strong>En la tablet o el celular, abrí el navegador y escribí:</strong>
              </p>
              <ul className="address-list">
                {data.addresses.map((address) => (
                  <li key={address}>
                    <code className="address">{address}</code>
                  </li>
                ))}
              </ul>
              <p className="page__note">El aparato tiene que estar conectado al WiFi del local.</p>
            </>
          ) : (
            <Notice variant="warning">
              No encontramos la red del local. Revisá que esta computadora esté conectada al WiFi o
              al cable del router.
            </Notice>
          )}
          {data.ignoredNetworks.length > 0 && (
            <Notice variant="warning">
              Esta computadora también está en otra red que Kiosco no usa para las tablets. Si
              alguna no entra, avisá a quien instaló el sistema.
            </Notice>
          )}
          <Notice variant="info">
            Si la tablet no entra, puede ser que Windows tenga esta red como &quot;Pública&quot;.
            Para las tablets tiene que estar como &quot;Privada&quot;: en Windows, abrí la
            configuración de la red y elegí &quot;Red privada&quot;.
          </Notice>
        </div>
      )}
    </>
  );
}
