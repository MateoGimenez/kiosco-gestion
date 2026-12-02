// Estados de carga y de error de un reporte: el contenido solo se dibuja con datos.
import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { ErrorMessage } from '../ErrorMessage';
import { LoadingState } from '../LoadingState';

interface QueryStateProps<T> {
  query: UseQueryResult<T>;
  /** Si es false, no se pidió nada todavía (por ejemplo, el rango está mal) y no se muestra nada. */
  enabled?: boolean;
  loadingLabel?: string;
  children: (data: T) => ReactNode;
}

export function QueryState<T>({
  query,
  enabled = true,
  loadingLabel = 'Armando el reporte…',
  children,
}: QueryStateProps<T>) {
  if (!enabled) return null;
  if (query.isPending) return <LoadingState label={loadingLabel} />;
  if (query.isError && query.data === undefined) {
    return (
      <ErrorMessage
        title="No se pudo armar el reporte"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (query.data === undefined) return null;
  return (
    <div className="report__body" aria-busy={query.isPlaceholderData || undefined}>
      {query.isPlaceholderData && <LoadingState label="Actualizando…" />}
      {children(query.data)}
    </div>
  );
}
