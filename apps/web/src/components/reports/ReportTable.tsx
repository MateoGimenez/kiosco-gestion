// Tabla de un reporte. Las anchas se desplazan de costado con la primera columna fija;
// las cortas (`stack`) pasan a una ficha por fila en el celular.
import type { ReactNode } from 'react';

export interface ReportColumn<T> {
  key: string;
  header: string;
  /** Números y importes van alineados a la derecha. */
  numeric?: boolean;
  render: (row: T) => ReactNode;
  /** Celda del pie (el total del rango completo, nunca el de la página). */
  footer?: ReactNode;
}

interface ReportTableProps<T> {
  /** Nombre de la tabla: lo lee el lector de pantalla. */
  caption: string;
  columns: readonly ReportColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string | number;
  stack?: boolean;
  rowClassName?: (row: T) => string | undefined;
}

export function ReportTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  stack = false,
  rowClassName,
}: ReportTableProps<T>) {
  const hasFooter = columns.some((c) => c.footer !== undefined);
  return (
    <div className="rtable__wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className={`rtable${stack ? ' rtable--stack' : ''}`}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={c.numeric ? 'rtable__num' : undefined}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className={rowClassName?.(row)}>
              {columns.map((c, index) =>
                index === 0 ? (
                  <th key={c.key} scope="row" data-label={c.header}>
                    {c.render(row)}
                  </th>
                ) : (
                  <td
                    key={c.key}
                    data-label={c.header}
                    className={c.numeric ? 'rtable__num' : undefined}
                  >
                    {c.render(row)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
        {hasFooter && (
          <tfoot>
            <tr>
              {columns.map((c, index) =>
                index === 0 ? (
                  <th key={c.key} scope="row">
                    {c.footer ?? 'Total'}
                  </th>
                ) : (
                  <td
                    key={c.key}
                    data-label={c.header}
                    className={c.numeric ? 'rtable__num' : undefined}
                  >
                    {c.footer}
                  </td>
                ),
              )}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
