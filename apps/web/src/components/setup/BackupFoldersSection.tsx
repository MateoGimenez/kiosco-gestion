// Configuración > Carpetas de las copias (solo dueño; el cambio, solo desde esta PC).
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../Button';
import { ErrorMessage } from '../ErrorMessage';
import { LoadingState } from '../LoadingState';
import { Notice } from '../Notice';
import { TextField } from '../TextField';
import { ApiError } from '../../lib/api';
import { setupApi, setupKeys } from '../../lib/setup/api';
import { folderErrorInfo } from '../../lib/setup/folderErrors';
import { RECOMMENDED_BACKUP_DIR, type BackupFolders } from '../../lib/setup/types';
import { validateFolder } from '../../lib/setup/validation';

export function BackupFoldersSection() {
  const query = useQuery({
    queryKey: setupKeys.backupFolders,
    queryFn: ({ signal }) => setupApi.backupFolders(signal),
    retry: false,
  });
  if (query.error instanceof ApiError && query.error.status === 404) return null;

  return (
    <section className="panel" aria-labelledby="folders-title">
      <h2 id="folders-title">Carpetas de las copias</h2>
      {query.isPending && <LoadingState label="Cargando las carpetas…" />}
      {query.isError && (
        <ErrorMessage
          title="No se pudieron ver las carpetas de las copias"
          message="Tus datos y tus copias están a salvo. Probá de nuevo."
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isSuccess && <FoldersForm data={query.data} />}
    </section>
  );
}

function FoldersForm({ data }: { data: BackupFolders }) {
  const queryClient = useQueryClient();
  // Vacío = la recomendada (principal) o sin pendrive (extra).
  const [main, setMain] = useState(data.backupDirIsDefault ? '' : data.backupDir);
  const [usb, setUsb] = useState(data.backupExtraDir ?? '');
  const [errors, setErrors] = useState<{ main?: string; usb?: string }>({});
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: () =>
      setupApi.setBackupFolders({
        backupDir: main.trim() === '' ? null : main.trim(),
        backupExtraDir: usb.trim() === '' ? null : usb.trim(),
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(setupKeys.backupFolders, next);
      setSaved(true);
    },
    onError: (error) => {
      const folder = folderErrorInfo(error);
      if (folder)
        setErrors(
          folder.field === 'backupExtraDir' ? { usb: folder.message } : { main: folder.message },
        );
    },
  });

  const locked = !data.canChange;
  const unchanged =
    main.trim() === (data.backupDirIsDefault ? '' : data.backupDir) &&
    usb.trim() === (data.backupExtraDir ?? '');

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const found: typeof errors = {};
    if (main.trim() !== '') {
      const problem = validateFolder(main);
      if (problem) found.main = problem;
    }
    if (usb.trim() !== '') {
      const problem = validateFolder(usb);
      if (problem) found.usb = problem;
    }
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  const serverFolderError = save.error && !folderErrorInfo(save.error) ? save.error : null;

  return (
    <form className="form" onSubmit={submit} noValidate>
      <p>
        Carpeta donde se guardan las copias ahora: <code className="address">{data.backupDir}</code>
        {data.backupDirIsDefault && ' (la recomendada)'}
      </p>
      {data.backupExtraDir && data.extraDirAvailable === false && (
        <Notice variant="warning">
          El pendrive no está enchufado. La copia igual se hace en la carpeta principal.
        </Notice>
      )}
      {saved && (
        <Notice variant="success">Listo. Las próximas copias van a las carpetas nuevas.</Notice>
      )}
      <TextField
        label="Carpeta principal"
        hint={`Dejalo vacío para usar la recomendada: ${RECOMMENDED_BACKUP_DIR}`}
        value={main}
        onChange={(event) => {
          setMain(event.target.value);
          setSaved(false);
          setErrors((prev) => ({ ...prev, main: undefined }));
        }}
        error={errors.main}
        disabled={locked}
        autoComplete="off"
        spellCheck={false}
      />
      <TextField
        label="Carpeta en el pendrive (opcional)"
        hint="Por ejemplo: E:\KioscoCopias. Dejalo vacío si no usás pendrive."
        value={usb}
        onChange={(event) => {
          setUsb(event.target.value);
          setSaved(false);
          setErrors((prev) => ({ ...prev, usb: undefined }));
        }}
        error={errors.usb}
        disabled={locked}
        autoComplete="off"
        spellCheck={false}
      />
      {locked && (
        <p className="page__note">
          Solo se pueden cambiar desde la computadora del kiosco. Entrá desde esa computadora.
        </p>
      )}
      {serverFolderError != null && (
        <ErrorMessage title="No se pudo guardar" error={serverFolderError} />
      )}
      {!locked && (
        <div className="form__actions">
          <Button type="submit" large loading={save.isPending} disabled={unchanged}>
            {unchanged ? 'Sin cambios para guardar' : 'Guardar carpetas'}
          </Button>
        </div>
      )}
    </form>
  );
}
