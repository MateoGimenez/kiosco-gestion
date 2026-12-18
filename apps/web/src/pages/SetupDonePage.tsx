// Pantalla final del asistente: tres caminos para empezar.
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { Notice } from '../components/Notice';
import { setupApi } from '../lib/setup/api';

export function SetupDonePage() {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [demoUrl, setDemoUrl] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  async function openDemo() {
    setOpening(true);
    setError(null);
    setBlocked(false);
    try {
      const { url } = await setupApi.startDemo();
      setDemoUrl(url);
      // Se abre en otra ventana, para no perder esta. Si el navegador la bloquea, queda el enlace.
      const opened = window.open(url, '_blank', 'noopener');
      if (!opened) setBlocked(true);
    } catch (caught) {
      setError(caught);
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="page done">
      <div>
        <h1>Listo, Kiosco ya está configurado</h1>
        <p className="page__sub">¿Cómo querés empezar?</p>
      </div>

      <ul className="paths">
        <li>
          <Link className="path" to="/productos/importar">
            <span className="path__title">Importar productos desde Excel</span>
            <span className="path__text">Si ya tenés una lista de tus productos.</span>
          </Link>
        </li>
        <li>
          <Link className="path" to="/productos/nuevo">
            <span className="path__title">Cargar el primer producto</span>
            <span className="path__text">Para ir de a uno.</span>
          </Link>
        </li>
        <li>
          <button
            type="button"
            className="path"
            onClick={() => void openDemo()}
            disabled={opening}
            aria-busy={opening || undefined}
          >
            <span className="path__title">
              {opening ? 'Abriendo los datos de ejemplo…' : 'Probar con datos de ejemplo'}
            </span>
            <span className="path__text">
              Se abre en otra ventana. Los datos de ejemplo van aparte: no se mezclan con los tuyos.
            </span>
          </button>
        </li>
      </ul>

      {error != null && (
        <ErrorMessage
          title="No se abrieron los datos de ejemplo"
          error={error}
          onRetry={() => void openDemo()}
        />
      )}
      {blocked && demoUrl && (
        <Notice variant="info">
          El navegador no abrió la ventana.{' '}
          <a href={demoUrl} target="_blank" rel="noopener noreferrer">
            Abrí los datos de ejemplo acá
          </a>
          .
        </Notice>
      )}

      <div>
        <Link className="btn btn--secondary" to="/">
          Ahora no, ir al inicio
        </Link>
      </div>
    </div>
  );
}
