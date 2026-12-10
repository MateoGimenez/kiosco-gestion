// Importar productos desde Excel (encargado y dueño, también desde afuera). Tres pasos:
// 1) bajar la plantilla y elegir la planilla, 2) vista previa (nada se guarda), 3) resultado.
// La confirmación manda solo el archivo, la huella, los márgenes de las categorías nuevas y la
// confirmación de venta a pérdida: nunca valores de productos (docs/api/importacion-productos.md 12).
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  IMPORT_MAX_FILE_MB,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATE_FILE_NAME,
  formatMoneyWithCents,
  newClientRequestId,
  type ProductImportPreview,
  type ProductImportResult,
} from '@kiosco/shared';
import { Button } from '../components/Button';
import { ErrorMessage } from '../components/ErrorMessage';
import { Notice } from '../components/Notice';
import { Pagination } from '../components/Pagination';
import { TextField } from '../components/TextField';
import { ImportRow } from '../components/imports/ImportRows';
import { ApiError } from '../lib/api';
import { friendlyMessage } from '../lib/apiMessages';
import { keys } from '../lib/catalog/api';
import { pricingKeys } from '../lib/pricing/api';
import { importsApi } from '../lib/imports/api';
import {
  IMPORT_FILTERS,
  categoryKey,
  checkImportFile,
  checkMargins,
  columnTitle,
  filterCounts,
  importableCount,
  lossItemsFromError,
  needsNewPreview,
  rowMatches,
  rowsText,
  type ImportFilter,
  type ServerLossItem,
} from '../lib/imports/logic';
import { useRole } from '../lib/useRole';

const PAGE_SIZE = 50;

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** Una vista previa pedida, con el id que identifica este intento de confirmar (un reintento lo repite). */
interface PreviewSession {
  preview: ProductImportPreview;
  requestId: string;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function ImportProductsPage() {
  const queryClient = useQueryClient();
  const role = useRole();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | undefined>();
  const [session, setSession] = useState<PreviewSession | null>(null);
  const [result, setResult] = useState<{
    data: ProductImportResult;
    preview: ProductImportPreview;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<ImportFilter>('all');
  const [page, setPage] = useState(1);
  const [margins, setMargins] = useState<Record<string, string>>({});
  const [showMarginErrors, setShowMarginErrors] = useState(false);
  const [confirmLoss, setConfirmLoss] = useState(false);
  const [serverLoss, setServerLoss] = useState<ServerLossItem[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLHeadingElement>(null);
  // Solo vale la respuesta del último pedido de vista previa.
  const latestToken = useRef(0);

  const template = useMutation({
    mutationFn: async () => {
      const { blob, fileName } = await importsApi.template();
      saveBlob(blob, fileName ?? IMPORT_TEMPLATE_FILE_NAME);
    },
  });

  const loadPreview = useMutation({
    mutationFn: ({ target }: { target: File; token: number }) => importsApi.preview(target),
    onSuccess: (preview, { token }) => {
      if (token !== latestToken.current) return;
      setSession({ preview, requestId: newClientRequestId() });
      setServerLoss(null);
    },
  });

  function requestPreview(target: File) {
    latestToken.current += 1;
    loadPreview.mutate({ target, token: latestToken.current });
  }

  const confirm = useMutation({
    mutationFn: () => {
      if (!file || !session) throw new Error('No hay vista previa.');
      const check = checkMargins(session.preview.newCategories, margins);
      return importsApi.confirm(file, {
        previewHash: session.preview.previewHash,
        clientRequestId: session.requestId,
        newCategoryMargins: check.margins,
        ...(confirmLoss ? { confirmBelowCost: true } : {}),
      });
    },
    onSuccess: (data) => {
      if (!session) return;
      setResult({ data, preview: session.preview });
      setSession(null);
      void queryClient.invalidateQueries({ queryKey: keys.products });
      void queryClient.invalidateQueries({ queryKey: keys.categories });
      void queryClient.invalidateQueries({ queryKey: pricingKeys.historyAll });
      void queryClient.invalidateQueries({ queryKey: ['pricing'] });
    },
    onError: (error) => {
      const loss = lossItemsFromError(error);
      if (loss) {
        setServerLoss(loss);
        return;
      }
      if (needsNewPreview(error) && file) {
        // Algo cambió: se pide otra vista previa con el mismo archivo (queda en memoria).
        setNotice(friendlyMessage(error));
        setSession(null);
        requestPreview(file);
      }
    },
  });

  // Al aparecer la vista previa, el foco va a su título.
  useEffect(() => {
    if (session) previewRef.current?.focus();
  }, [session]);

  function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    const error = checkImportFile(chosen);
    setFileError(error ?? undefined);
    if (error) return;
    reset(false);
    setFile(chosen);
    requestPreview(chosen);
  }

  /** Vuelve al paso 1. */
  function reset(clearFile = true) {
    latestToken.current += 1;
    setSession(null);
    setResult(null);
    setNotice(null);
    setMargins({});
    setShowMarginErrors(false);
    setConfirmLoss(false);
    setServerLoss(null);
    setFilter('all');
    setPage(1);
    loadPreview.reset();
    confirm.reset();
    if (clearFile) {
      setFile(null);
      setFileError(undefined);
    }
  }

  const preview = session?.preview ?? null;
  const priceDownRows = useMemo(() => new Set(preview?.priceDownRowNumbers ?? []), [preview]);
  const visibleRows = useMemo(
    () => (preview ? preview.rows.filter((r) => rowMatches(r, filter, priceDownRows)) : []),
    [preview, filter, priceDownRows],
  );
  const pageRows = visibleRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const marginCheck = preview ? checkMargins(preview.newCategories, margins) : null;
  const lossRows = preview
    ? preview.rows.filter((r) => r.isBelowCost && (r.action === 'CREATE' || r.action === 'UPDATE'))
    : [];
  const count = preview ? importableCount(preview) : 0;

  let blocker: string | null = null;
  if (preview && count === 0) blocker = 'No hay filas nuevas ni con cambios para importar.';
  else if (marginCheck && !marginCheck.complete)
    blocker = 'Escribí el margen de cada categoría nueva.';
  else if (lossRows.length > 0 && !confirmLoss)
    blocker = 'Tildá la confirmación de los precios por debajo del costo.';

  function tryImport() {
    if (marginCheck && !marginCheck.complete) {
      setShowMarginErrors(true);
      return;
    }
    confirm.mutate();
  }

  const step = result ? 3 : preview || loadPreview.isPending ? 2 : 1;
  const confirmError =
    confirm.isError && !lossItemsFromError(confirm.error) && !needsNewPreview(confirm.error)
      ? confirm.error
      : null;

  return (
    <div className="page imp">
      <Link to="/productos" className="back-link">
        ‹ Volver a Productos
      </Link>
      <div>
        <h1>Importar productos</h1>
        <p className="page__sub">
          Cargá o actualizá muchos productos de una vez con una planilla de Excel. Antes de guardar,
          ves qué pasa con cada fila.
        </p>
      </div>

      <ol className="imp-steps" aria-label="Pasos de la importación">
        {(['Archivo', 'Vista previa', 'Resultado'] as const).map((label, i) => (
          <li
            key={label}
            className={`imp-steps__item${step === i + 1 ? ' is-current' : ''}${step > i + 1 ? ' is-done' : ''}`}
            aria-current={step === i + 1 ? 'step' : undefined}
          >
            <span className="imp-steps__n" aria-hidden="true">
              {i + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      {notice && <Notice variant="warning">{notice}</Notice>}

      {/* Paso 1 */}
      {!result && (
        <section className="panel panel--wide imp-upload" aria-labelledby="imp-file-title">
          <h2 id="imp-file-title">{file ? 'Planilla elegida' : 'Elegí la planilla'}</h2>
          {!preview && (
            <ul className="imp-help">
              <li>
                Bajá la plantilla, completala en Excel (una fila por producto) y subila acá. No
                cambies los títulos de la fila 1.
              </li>
              <li>
                El stock de los productos que ya existen no cambia. Para corregirlo, usá un ajuste
                de stock.
              </li>
              <li>
                Hasta {new Intl.NumberFormat('es-AR').format(IMPORT_MAX_ROWS)} filas y{' '}
                {IMPORT_MAX_FILE_MB} MB. Conviene importar con el kiosco tranquilo.
              </li>
            </ul>
          )}
          <div className="imp-upload__actions">
            <Button
              variant="secondary"
              loading={template.isPending}
              onClick={() => template.mutate()}
            >
              Descargar plantilla
            </Button>
            <label className="btn btn--primary imp-upload__pick">
              <input
                ref={inputRef}
                type="file"
                className="imp-upload__input"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="Elegir planilla de Excel (.xlsx, hasta 5 MB)"
                onChange={pickFile}
              />
              {file ? 'Elegir otra planilla' : 'Elegir planilla'}
            </label>
            {file && <span className="imp-upload__name">{file.name}</span>}
          </div>
          {template.isError && (
            <ErrorMessage
              title="No se pudo bajar la plantilla"
              error={template.error}
              onRetry={() => template.mutate()}
            />
          )}
          {fileError && (
            <p className="field__error" role="alert">
              {fileError}
            </p>
          )}
          {loadPreview.isPending && (
            <div className="loading-state" role="status">
              <span className="spinner" aria-hidden="true" />
              <span>Leyendo la planilla…</span>
            </div>
          )}
          {loadPreview.isError && <PreviewError error={loadPreview.error} />}
        </section>
      )}

      {/* Paso 2 */}
      {preview && session && (
        <section className="stack" aria-labelledby="imp-preview-title">
          <div>
            <h2 id="imp-preview-title" ref={previewRef} tabIndex={-1}>
              Vista previa
            </h2>
            <p className="imp-summary" role="status">
              Se van a crear <strong>{preview.totals.create}</strong>{' '}
              {plural(preview.totals.create, 'producto', 'productos')}, cambiar{' '}
              <strong>{preview.totals.update}</strong>, sin cambios{' '}
              <strong>{preview.totals.unchanged}</strong>, con errores{' '}
              <strong>{preview.totals.error}</strong>.
            </p>
          </div>

          {preview.totals.priceDown > 0 && (
            <div className="imp-pricedown">
              <p>
                <strong>
                  {preview.totals.priceDown}{' '}
                  {plural(preview.totals.priceDown, 'producto baja', 'productos bajan')} de precio
                </strong>
                . Revisá que sea a propósito: no hace falta confirmarlo aparte.
              </p>
              <Button
                variant="secondary"
                onClick={() => {
                  setFilter('priceDown');
                  setPage(1);
                }}
              >
                Ver cuáles
              </Button>
            </div>
          )}

          {preview.totals.error > 0 && (
            <Notice variant="warning">
              Las filas con errores no se importan. Podés corregirlas en Excel y volver a importar
              la planilla: lo que ya se importó va a aparecer como "sin cambios".
            </Notice>
          )}

          {preview.newCategories.length > 0 && (
            <section className="panel panel--wide imp-cats" aria-labelledby="imp-cats-title">
              <h3 id="imp-cats-title">Categorías nuevas: elegí el margen</h3>
              <p className="page__note">
                {role === 'MANAGER'
                  ? 'Es el margen inicial de la categoría; después solo lo cambia el dueño.'
                  : 'Es el margen con el que se crea cada categoría. Lo podés cambiar después en Categorías.'}{' '}
                No cambia ningún precio de la planilla: solo sugiere precios en las próximas
                compras.
              </p>
              <div className="imp-cats__list">
                {preview.newCategories.map((category) => {
                  const key = categoryKey(category.name);
                  return (
                    <TextField
                      key={key}
                      label={`${category.name} — ${rowsText(category.rowNumbers)}`}
                      hint="Margen en %"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="Por ejemplo, 40"
                      value={margins[key] ?? ''}
                      error={showMarginErrors ? marginCheck?.errors[key] : undefined}
                      onChange={(e) => setMargins((m) => ({ ...m, [key]: e.target.value }))}
                    />
                  );
                })}
              </div>
            </section>
          )}

          {preview.newSubcategories.length > 0 && (
            <section className="imp-subcats" aria-labelledby="imp-subcats-title">
              <h3 id="imp-subcats-title">Subcategorías nuevas</h3>
              <p className="page__note">Heredan el margen de su categoría.</p>
              <ul className="imp-subcats__list">
                {preview.newSubcategories.map((s) => (
                  <li key={`${s.categoryName}-${s.name}`}>
                    {s.categoryName} › {s.name}
                    {s.isInNewCategory ? ' (en categoría nueva)' : ''}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {lossRows.length > 0 && (
            <section className="imp-loss" aria-labelledby="imp-loss-title">
              <h3 id="imp-loss-title">
                {lossRows.length} {plural(lossRows.length, 'producto queda', 'productos quedan')} a
                pérdida
              </h3>
              <p>El precio de venta queda por debajo de lo que cuesta.</p>
              <ul className="loss-list" aria-label="Productos a pérdida" tabIndex={0}>
                {(
                  serverLoss ??
                  lossRows.map((r) => ({
                    rowNumber: r.rowNumber,
                    name: r.values.name ?? '',
                    salePrice: r.values.salePrice ?? '',
                    costPrice: r.values.costPrice ?? '',
                  }))
                ).map((item, i) => (
                  <li key={`${item.rowNumber}-${i}`} className="loss-list__item">
                    <span className="loss-list__name">
                      {item.rowNumber !== null && `Fila ${item.rowNumber} · `}
                      {item.name}
                    </span>
                    <span className="loss-list__nums">
                      Precio {item.salePrice ? formatMoneyWithCents(item.salePrice) : '—'} · Costo
                      con IVA {item.costPrice ? formatMoneyWithCents(item.costPrice) : '—'}
                    </span>
                  </li>
                ))}
              </ul>
              <label className="imp-check">
                <input
                  type="checkbox"
                  checked={confirmLoss}
                  onChange={(e) => setConfirmLoss(e.target.checked)}
                />
                Confirmo los precios por debajo del costo
              </label>
            </section>
          )}

          <div className="imp-filters">
            <div className="segmented" role="radiogroup" aria-label="Qué filas mostrar">
              {IMPORT_FILTERS.map(({ value, label }) => {
                const n = filterCounts(preview)[value];
                return (
                  <label
                    key={value}
                    className={`segmented__item${filter === value ? ' is-on' : ''}`}
                  >
                    <input
                      type="radio"
                      name="import-filter"
                      checked={filter === value}
                      onChange={() => {
                        setFilter(value);
                        setPage(1);
                      }}
                    />
                    {label} ({n})
                  </label>
                );
              })}
            </div>
          </div>

          {visibleRows.length === 0 ? (
            <div className="empty">
              <p className="empty__title">No hay filas de este tipo</p>
              <p>Probá con otro filtro.</p>
            </div>
          ) : (
            <ul className="imp-rows" aria-label="Filas de la planilla">
              {pageRows.map((row) => (
                <ImportRow
                  key={row.rowNumber}
                  row={row}
                  priceDown={priceDownRows.has(row.rowNumber)}
                />
              ))}
            </ul>
          )}
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={visibleRows.length}
            onPage={setPage}
          />

          {confirmError && (
            <ErrorMessage
              title="No se pudo importar"
              error={confirmError}
              {...(confirmError instanceof ApiError && confirmError.code === 'NETWORK_ERROR'
                ? { onRetry: () => confirm.mutate() }
                : {})}
            />
          )}

          <div className="applybar">
            <div className="applybar__summary">
              <p className="applybar__main">
                {count === 0 ? (
                  'No hay nada para importar'
                ) : (
                  <>
                    Se van a importar <strong>{count}</strong>{' '}
                    {plural(count, 'producto', 'productos')}
                  </>
                )}
              </p>
              {blocker && <p id="imp-blocker">{blocker}</p>}
            </div>
            <div className="imp-apply__buttons">
              <Button variant="secondary" onClick={() => reset()}>
                Cancelar
              </Button>
              <Button
                large
                loading={confirm.isPending}
                disabled={count === 0 || (lossRows.length > 0 && !confirmLoss)}
                aria-describedby={blocker ? 'imp-blocker' : undefined}
                onClick={tryImport}
              >
                Importar {count} {plural(count, 'producto', 'productos')}
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Paso 3 */}
      {result && (
        <ImportResult result={result.data} preview={result.preview} onAgain={() => reset()} />
      )}
    </div>
  );
}

function PreviewError({ error }: { error: unknown }) {
  const found = error instanceof ApiError ? error.details?.found : undefined;
  return (
    <>
      <ErrorMessage title="No se pudo armar la vista previa" error={error} />
      {error instanceof ApiError &&
        error.code === 'IMPORT_TEMPLATE_MISMATCH' &&
        Array.isArray(found) && (
          <p className="page__note">Títulos que encontramos: {found.map(String).join(' · ')}</p>
        )}
    </>
  );
}

function ImportResult({
  result,
  preview,
  onAgain,
}: {
  result: ProductImportResult;
  preview: ProductImportPreview;
  onAgain: () => void;
}) {
  const t = result.totals;
  const skipped = preview.rows.filter((r) => result.skippedRowNumbers.includes(r.rowNumber));
  return (
    <section className="stack" aria-labelledby="imp-result-title">
      <div className="panel panel--wide imp-result" role="status">
        <h2 id="imp-result-title">
          {result.isReplay ? 'Esta planilla ya estaba importada' : 'Importación lista'}
        </h2>
        <p className="imp-result__main">
          Se {plural(t.created, 'creó', 'crearon')} <strong>{t.created}</strong>{' '}
          {plural(t.created, 'producto', 'productos')} y se{' '}
          {plural(t.updated, 'cambió', 'cambiaron')} <strong>{t.updated}</strong>.
        </p>
        {result.isReplay && <p>No se aplicó de nuevo: ya se había importado antes.</p>}
        <ul className="imp-help">
          {t.unchanged > 0 && <li>{t.unchanged} sin cambios.</li>}
          {t.initialStockMovements > 0 && (
            <li>{t.initialStockMovements} con stock inicial cargado.</li>
          )}
          {result.newCategories.map((c) => (
            <li key={c.categoryId}>
              Categoría nueva: {c.name} (margen {c.marginPercent} %).
            </li>
          ))}
          {t.newSubcategories > 0 && (
            <li>
              {t.newSubcategories}{' '}
              {plural(t.newSubcategories, 'subcategoría nueva', 'subcategorías nuevas')}.
            </li>
          )}
        </ul>
        <div className="form__actions">
          <Link className="btn btn--primary btn--large" to="/productos">
            Ver los productos
          </Link>
          <Button variant="secondary" large onClick={onAgain}>
            Importar otra planilla
          </Button>
        </div>
      </div>

      {skipped.length > 0 && (
        <section aria-labelledby="imp-skipped-title" className="stack">
          <h3 id="imp-skipped-title">
            {skipped.length}{' '}
            {plural(skipped.length, 'fila no se importó', 'filas no se importaron')}
          </h3>
          <p className="page__note">
            Corregilas en Excel y volvé a importar la planilla: lo que ya se importó va a aparecer
            como "sin cambios".
          </p>
          <ul className="imp-skipped">
            {skipped.map((row) => (
              <li key={row.rowNumber}>
                <strong>
                  Fila {row.rowNumber}
                  {row.values.name ? ` · ${row.values.name}` : ''}
                </strong>
                <ul>
                  {row.errors.map((e, i) => (
                    <li key={`${e.code}-${i}`}>
                      {columnTitle(e.column) ? `${columnTitle(e.column)}: ` : ''}
                      {e.message}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
