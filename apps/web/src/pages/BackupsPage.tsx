// Copias de seguridad (encargado y dueño, también desde afuera). Solo lectura: las copias se hacen
// solas y restaurar se hace en la PC (docs/api/copias-y-auditoria.md 5).
import { BACKUP_REASON_LABELS, formatDateTime, type BackupStatus } from '@kiosco/shared';
import { Badge } from '../components/Badge';
import { ErrorMessage } from '../components/ErrorMessage';
import { LoadingState } from '../components/LoadingState';
import { Notice } from '../components/Notice';
import { isFullStatus } from '../lib/backups/api';
import {
  BACKUP_ERROR_HINTS,
  ENCRYPTION_TEXT,
  KEY_CHECK_TEXT,
  KEY_MISSING_TEXT,
  KEY_SECOND_COPY_TEXT,
  RESTORE_HOWTO_TEXT,
  restoreTestText,
  sizeText,
  whenText,
} from '../lib/backups/labels';
import { useBackupStatus } from '../lib/backups/useBackupStatus';

interface Headline {
  tone: 'ok' | 'warn' | 'bad' | 'off';
  badge: string;
  title: string;
  detail: string | null;
}

function headline(status: BackupStatus): Headline {
  const hint = status.errorCode ? BACKUP_ERROR_HINTS[status.errorCode] : null;
  switch (status.state) {
    case 'OK':
      return {
        tone: 'ok',
        badge: 'Funcionando',
        title: status.lastSuccess
          ? `Todo bien · última copia ${whenText(status.lastSuccess.createdAt)}`
          : 'Todo bien',
        detail: null,
      };
    case 'RUNNING':
      return {
        tone: 'off',
        badge: 'En curso',
        title: 'Haciendo una copia…',
        detail: status.hasPendingRun ? 'Hay otra copia esperando para después de esta.' : null,
      };
    case 'FAILED':
      return {
        tone: 'bad',
        badge: 'Con problemas',
        title: `La última copia falló${
          status.lastAttempt ? ` (${whenText(status.lastAttempt.finishedAt)})` : ''
        }`,
        detail: `${hint ? `${hint} ` : ''}Avisale a quien instaló el sistema.`,
      };
    case 'STALE':
      return {
        tone: 'warn',
        badge: 'Atrasada',
        title: status.lastSuccess
          ? `La última copia tiene más de ${status.maxAgeHours} horas`
          : 'Todavía no hay ninguna copia',
        detail: status.lastSuccess
          ? `Es del ${formatDateTime(status.lastSuccess.createdAt)}. Si sigue así, avisale a quien instaló el sistema.`
          : 'Si sigue así, avisale a quien instaló el sistema.',
      };
    case 'NOT_CONFIGURED':
      return {
        tone: 'bad',
        badge: 'Sin copias',
        title: 'Las copias de seguridad no están funcionando',
        detail: `${hint ? `${hint} ` : ''}Avisale a quien instaló el sistema.`,
      };
  }
}

const EXTRA_DIR_TEXT: Record<'OK' | 'FAILED' | 'NOT_FOUND', string> = {
  OK: 'Última copia en el pendrive',
  FAILED: 'La última copia en el pendrive falló',
  NOT_FOUND: 'No está conectado',
};

export function BackupsPage() {
  const status = useBackupStatus();
  const data = status.data && isFullStatus(status.data) ? status.data : null;

  return (
    <div className="page">
      <div>
        <h1>Copias de seguridad</h1>
        <p className="page__sub">
          El sistema guarda una copia solo: al cerrar cada caja y al prender la PC.
        </p>
      </div>

      {status.isPending && <LoadingState label="Cargando el estado de las copias…" />}
      {status.isError && (
        <ErrorMessage
          title="No se pudo cargar el estado de las copias"
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      )}

      {data && <BackupsContent status={data} />}
    </div>
  );
}

function BackupsContent({ status }: { status: BackupStatus }) {
  const head = headline(status);
  const last = status.lastSuccess;
  return (
    <>
      <section
        className={`backup-status backup-status--${head.tone}`}
        aria-labelledby="backup-state"
      >
        <Badge tone={head.tone}>{head.badge}</Badge>
        <h2 id="backup-state" className="backup-status__title">
          {head.title}
        </h2>
        {head.detail && <p>{head.detail}</p>}
      </section>

      {status.clockWarning && (
        <Notice variant="warning">
          La fecha de la PC parece estar mal: revisala. Mientras tanto no se borran copias viejas.
        </Notice>
      )}

      <div className="backup-grid">
        <section className="panel panel--wide" aria-labelledby="backup-last">
          <h2 id="backup-last">Última copia</h2>
          {last ? (
            <dl className="backup-facts">
              <div>
                <dt>Fecha y hora</dt>
                <dd>{formatDateTime(last.createdAt)}</dd>
              </div>
              <div>
                <dt>Motivo</dt>
                <dd>{BACKUP_REASON_LABELS[last.reason]}</dd>
              </div>
              <div>
                <dt>Tamaño</dt>
                <dd>{sizeText(last.sizeBytes)}</dd>
              </div>
            </dl>
          ) : (
            <p>Todavía no hay copias guardadas.</p>
          )}
          <p className="page__note">Google Drive la sube cuando hay internet.</p>
        </section>

        <section className="panel panel--wide" aria-labelledby="backup-extras">
          <h2 id="backup-extras">Adjuntos y pendrive</h2>
          <dl className="backup-facts">
            <div>
              <dt>Adjuntos</dt>
              <dd>
                {new Intl.NumberFormat('es-AR').format(status.attachments.fileCount)}{' '}
                {status.attachments.fileCount === 1 ? 'archivo' : 'archivos'},{' '}
                {sizeText(status.attachments.totalBytes)}
              </dd>
            </div>
            <div>
              <dt>Pendrive</dt>
              <dd>
                {!status.extraDir.isConfigured
                  ? 'No configurado'
                  : status.extraDir.lastResult
                    ? EXTRA_DIR_TEXT[status.extraDir.lastResult]
                    : 'Todavía no se hizo ninguna copia'}
                {status.extraDir.isConfigured && status.extraDir.lastCopyAt && (
                  <> · última copia: {formatDateTime(status.extraDir.lastCopyAt)}</>
                )}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="panel panel--wide backup-crypto" aria-labelledby="backup-crypto">
        <h2 id="backup-crypto">Cifrado y prueba de restauración</h2>
        <p>{ENCRYPTION_TEXT}</p>
        <dl className="backup-facts">
          <div>
            <dt>Clave en uso</dt>
            <dd>
              {status.encryption.recipientHint ? (
                <>
                  <span>termina en </span>
                  <code className="backup-crypto__key">{status.encryption.recipientHint}</code>
                </>
              ) : (
                <span className="backup-crypto__missing">{KEY_MISSING_TEXT}</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Última prueba de restauración</dt>
            <dd
              className={
                status.lastRestoreTest?.result === 'FAILED' ? 'backup-crypto__missing' : undefined
              }
            >
              {restoreTestText(status.lastRestoreTest)}
            </dd>
          </div>
        </dl>
        {status.encryption.recipientHint && <p className="page__note">{KEY_CHECK_TEXT}</p>}
        <p className="page__note">{RESTORE_HOWTO_TEXT}</p>
        <p className="page__note">{KEY_SECOND_COPY_TEXT}</p>
      </section>

      <section className="stack" aria-labelledby="backup-list">
        <h2 id="backup-list">Copias guardadas</h2>
        <p className="page__note">
          Se guardan todas las de los últimos 7 días y una por día hasta 30 días.
        </p>
        {status.copies.length === 0 ? (
          <div className="empty">
            <p className="empty__title">Todavía no hay copias guardadas</p>
            <p>La primera se hace al cerrar la caja o al prender la PC.</p>
          </div>
        ) : (
          <ul className="plist plist--backups" aria-label="Copias guardadas">
            <li className="plist__head" aria-hidden="true">
              <span>Fecha y hora</span>
              <span>Motivo</span>
              <span className="plist__num">Tamaño</span>
            </li>
            {status.copies.map((copy) => (
              <li key={copy.fileName} className="plist__row">
                <div className="plist__who">
                  <span className="plist__name">{formatDateTime(copy.createdAt)}</span>
                </div>
                <div>
                  <span className="plist__label">Motivo</span>
                  {BACKUP_REASON_LABELS[copy.reason]}
                </div>
                <div className="plist__num">
                  <span className="plist__label">Tamaño</span>
                  {sizeText(copy.sizeBytes)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="page__note">
        Para restaurar una copia, seguí el manual (se hace en la PC, con la ayuda de quien instaló
        el sistema).
      </p>
    </>
  );
}
