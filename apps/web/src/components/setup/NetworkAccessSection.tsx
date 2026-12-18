// Configuración > Acceso desde otros dispositivos (solo dueño; el cambio, solo desde esta PC).
// Al prender, el dueño confirma qué red es la del local: solo las confirmadas pueden entrar.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../Button';
import { ErrorMessage } from '../ErrorMessage';
import { LoadingState } from '../LoadingState';
import { Notice } from '../Notice';
import { ApiError } from '../../lib/api';
import { setupApi, setupKeys } from '../../lib/setup/api';
import type { NetworkAccess } from '../../lib/setup/types';

/** "192.168.1.0/24" -> "192.168.1.x". Si no es una red común, se muestra tal cual. */
function networkLabel(cidr: string): string {
  const match = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\/24$/.exec(cidr);
  return match ? `${match[1]}.x` : cidr;
}

/** La red que casi seguro es el WiFi del local (las de casa: 192.168.x.x); si no, la primera. */
function suggestedNetwork(networks: string[]): string | undefined {
  return networks.find((n) => n.startsWith('192.168.')) ?? networks[0];
}

export function NetworkAccessSection() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: setupKeys.networkAccess,
    queryFn: ({ signal }) => setupApi.networkAccess(signal),
    retry: false,
  });
  const change = useMutation({
    mutationFn: (vars: { enabled: boolean; cidrs?: string[] }) =>
      setupApi.setNetworkAccess(vars.enabled, vars.cidrs),
    onSuccess: (data) => queryClient.setQueryData(setupKeys.networkAccess, data),
    onError: (error) => {
      // Las redes de la PC cambiaron: se vuelven a pedir para mostrar las de ahora.
      if (error instanceof ApiError && error.code === 'NETWORK_CIDRS_NOT_DETECTED')
        void query.refetch();
    },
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
          onChange={(enabled, cidrs) => change.mutate({ enabled, ...(cidrs ? { cidrs } : {}) })}
        />
      )}
    </section>
  );
}

interface BodyProps {
  data: NetworkAccess;
  pending: boolean;
  error: unknown;
  onChange: (enabled: boolean, cidrs?: string[]) => void;
}

function NetworkAccessBody({ data, pending, error, onChange }: BodyProps) {
  const on = data.enabled === true;
  const locked = !data.managed || !data.canChange;
  // "Elegir redes": panel que se abre al querer prender, antes de mandar nada.
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  let reason: string | null = null;
  if (!data.managed) reason = 'En esta instalación no se puede cambiar desde acá.';
  else if (!data.canChange)
    reason = 'Solo se puede cambiar desde la computadora del kiosco. Entrá desde esa computadora.';

  function toggle() {
    if (on) {
      onChange(false);
      return;
    }
    if (choosing) {
      setChoosing(false);
      return;
    }
    const suggested = suggestedNetwork(data.pendingNetworks);
    setPicked(suggested ? [suggested] : []);
    setChoosing(true);
  }

  const showChooser = !on && choosing;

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
          onClick={toggle}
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

      {showChooser && (
        <div className="network-choose">
          {data.pendingNetworks.length === 0 ? (
            <Notice variant="warning">
              No encontramos la red del local. Revisá que esta computadora esté conectada al WiFi o
              al cable del router.
            </Notice>
          ) : (
            <fieldset className="choice-group">
              <legend>¿Cuál es la red del local?</legend>
              {data.pendingNetworks.length > 1 && (
                <p className="page__note">
                  Esta computadora está en más de una red. Marcá solo la del WiFi del local: las
                  tablets van a poder entrar por ahí.
                </p>
              )}
              {data.pendingNetworks.map((cidr) => (
                <label className="check" key={cidr}>
                  <input
                    type="checkbox"
                    checked={picked.includes(cidr)}
                    onChange={(event) =>
                      setPicked((prev) =>
                        event.target.checked ? [...prev, cidr] : prev.filter((c) => c !== cidr),
                      )
                    }
                  />
                  Red del local: {networkLabel(cidr)}
                </label>
              ))}
            </fieldset>
          )}
          <div className="form__actions">
            <Button variant="secondary" onClick={() => setChoosing(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button
              loading={pending}
              disabled={picked.length === 0}
              onClick={() => {
                onChange(true, picked);
                setChoosing(false);
              }}
            >
              Prender el acceso
            </Button>
          </div>
        </div>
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
              <p className="page__note">
                Pueden entrar los dispositivos de {data.networks.map(networkLabel).join(' y ')}.
                Tienen que estar conectados al WiFi del local.
              </p>
            </>
          ) : (
            <Notice variant="warning">
              No encontramos la red del local. Revisá que esta computadora esté conectada al WiFi o
              al cable del router.
            </Notice>
          )}
          {data.pendingNetworks.length > 0 && (
            <div className="notice notice--warning" role="status">
              <p>
                Encontramos otra red conectada a esta computadora. No puede entrar hasta que la
                confirmes.
              </p>
              <ul className="pending-list">
                {data.pendingNetworks.map((cidr) => (
                  <li key={cidr}>
                    <span>Red: {networkLabel(cidr)}</span>
                    <Button
                      variant="secondary"
                      disabled={pending || locked}
                      onClick={() => onChange(true, [...data.networks, cidr])}
                    >
                      Confirmar esta red
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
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
