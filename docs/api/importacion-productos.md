# API — Importación de productos desde Excel

> Etapa 8, tarea 1. Requisitos: **STK-09** (importar con plantilla de columnas fijas; el stock inicial entra como "carga inicial"), **H-14 a** (se actualiza el existente y se crean las categorías que falten, con vista previa obligatoria y resumen de errores; encargado y dueño), PA-38; stock de productos que ya existen **se ignora** (decidido por el dueño el 2026-11-18, `plan.md` 5).
> Base: contrato común (`docs/api/README.md`), ADR 002 (dinero), ADR 003 (puertas: **importar Excel desde afuera ✅**, `relevamiento.md` "Etapa 1"), ADR 005 (subidas `multipart`), **ADR 006** (lectura del archivo, sección 12), **ADR 007** (vista previa y confirmación con huella).
> Reglas ya aprobadas que se reusan: alta de producto (`productos-stock.md` 6.4), venta a pérdida con confirmación (`productos-stock.md` 7.4), márgenes solo del dueño salvo el inicial de una categoría (H-05, H-23), costo a mano con el IVA del producto (H-24, H-25), no se usa un producto desactivado sin reactivarlo (H-57, mismo criterio).
> Modelo: `Product`, `Category`, `Subcategory`, `StockMovement` (`ADJUSTMENT` / `INITIAL_LOAD`), `PriceChange` (`source = IMPORT`), `AuditLog` (`PRODUCT_IMPORT`). **Sin tablas nuevas.**
> **Decidido por el dueño (2026-12-06):** H-82 a (en un producto que ya existe la planilla cambia todo menos el stock), H-83 a (margen de cada categoría nueva en la vista previa), H-84 b (sin código: se busca por nombre igual), H-85 a (se importan las filas sin errores) y las tres decisiones prudentes (no se reactivan desactivados, producto repetido en la planilla = error en todas sus filas, celda vacía nunca borra). Detalle y dónde quedó cada una: sección 14. No queda nada pendiente.
> **Ajustes de coherencia (2026-12-10, sin reglas nuevas):** (1) venta a pérdida en filas `UPDATE`: se pide confirmación solo si la fila cambia precio, costo o IVA, como en `productos-stock.md` 7.4 (4.3, aviso nuevo `WARN_ALREADY_BELOW_COST`); (2) `.xls` y planilla con contraseña de apertura dan el mismo `400 IMPORT_FILE_TYPE_NOT_ALLOWED` (10.1, ADR 006 sección 12).

## 1. Resumen de rutas

| Método y ruta | Qué hace | Acceso | Roles | Cuerpo |
|---|---|:---:|---|---|
| `GET /api/product-imports/template` | Descarga la plantilla `.xlsx` | `any` | OWNER, MANAGER | — |
| `POST /api/product-imports/preview` | Lee la planilla y devuelve la **vista previa** (no guarda nada) | `any` | OWNER, MANAGER | `multipart` |
| `POST /api/product-imports` | **Confirma** la importación (vuelve a subir el mismo archivo + la huella) | `any` | OWNER, MANAGER | `multipart` |

- Empleado → `403 FORBIDDEN`. Todas piden sesión. Desde afuera **sí** (decisión del dueño, etapa 1). Esto incluye el **stock inicial de productos nuevos**, igual que el alta de un producto con `initialStock` (`POST /api/products` es `access: 'any'`); lo que es solo local es el **ajuste** de stock de un producto existente (`productos-stock.md` 8.2), y la importación nunca lo hace.
- Las dos `POST` son **rutas de subida** (`body: 'multipart'`, ADR 003 punto 5): `X-Kiosco` y `Origin` obligatorios, `Content-Type: multipart/form-data`. La vista previa es `POST` porque lleva un archivo, pero **no cambia datos**.
- **Costos:** son rutas de precios (como el alta de producto): el encargado **sí** ve costos acá (PA-03, `productos-stock.md` 2.1).

## 2. Permisos dentro de la planilla

| Columna | Encargado | Dueño | Origen |
|---|:---:|:---:|---|
| Todas menos "Margen propio %" | ✅ | ✅ | H-14 a ("como cargar productos"), H-24 (costo a mano) |
| **Margen propio %** | ❌ → error **de la fila** `ROW_MARGIN_OWNER_ONLY` (no de todo el archivo) | ✅ | H-05 a |
| **Margen de una categoría nueva** (se escribe en la vista previa, no en la planilla, 4.4) | ✅ (margen **inicial**, como al crear una categoría) | ✅ | H-23 a, H-83 a |

## 3. La plantilla

### 3.1 Archivo

`GET /api/product-imports/template` arma un `.xlsx` con `write-excel-file` (ADR 008) con tres hojas:

| Hoja | Contenido |
|---|---|
| **Productos** | Solo la fila de títulos (fila 1), en negrita y fija. La columna "Código de barras" con formato **Texto** (para que Excel no le saque los ceros de adelante ni la muestre como `7,79E+12`). |
| **Instrucciones** | Qué va en cada columna (la tabla de 3.2 en lenguaje simple), que el stock de un producto que ya existe no cambia, y que la fila 1 no se toca. |
| **Categorías** | Las categorías y subcategorías **activas** de hoy (solo nombres, sin márgenes), para copiar y pegar sin errores de tipeo. |

Nombre del archivo: `plantilla-productos.xlsx`. Respuesta: `200` con `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment`, `Cache-Control: no-store`. Textos con `sanitizeSpreadsheetText` (ADR 008 punto 5). Sin auditoría.

### 3.2 Columnas (fijas, en este orden, en la hoja "Productos")

| # | Título exacto | Campo | Producto nuevo | Producto que ya existe | Formato aceptado |
|---|---|---|---|---|---|
| A | Código de barras | `barcode` | Opcional | **Es la clave para encontrarlo** (4.1) | Texto o número entero (`BarcodeSchema`: 1 a 50 caracteres visibles, sin espacios). |
| B | Nombre | `name` | **Obligatorio** | **Obligatorio** (si es distinto, se cambia, H-82 a; sin código, es la clave, H-84 b) | 1 a 120 caracteres. |
| C | Categoría | `category` | **Obligatorio** | **Obligatorio** (si es otra, el producto se mueve) | 1 a 60 caracteres. |
| D | Subcategoría | `subcategory` | **Obligatorio** | **Obligatorio** | 1 a 60 caracteres. |
| E | Unidad de venta | `saleUnit` | **Obligatorio**: `Unidad` o `Kg` | Vacío = no cambia | Sin distinguir mayúsculas. |
| F | IVA % | `vatRatePercent` | Vacío = 21 (PA-13, como el alta) | Vacío = no cambia | 0; 2,5; 5; 10,5; 21; 27 (`VAT_RATES`). |
| G | Costo neto (sin IVA) | `netCostPrice` | Vacío = 0 (como el alta) | Vacío = no cambia | Dinero ≥ 0, hasta 2 decimales, 9 enteros. |
| H | Precio de venta (con IVA) | `salePrice` | **Obligatorio** (el usuario confirma el precio, D7) | Vacío = no cambia | Dinero ≥ 0, hasta 2 decimales. |
| I | Margen propio % | `marginPercent` | Vacío = hereda (solo dueño, 2) | Vacío = no cambia (solo dueño, 2) | `PercentInputSchema`. |
| J | Stock mínimo | `minStock` | Vacío = 0 | Vacío = no cambia | Cantidad ≥ 0 (entera si es `Unidad`). |
| K | Unidades por bulto | `unitsPerPack` | Vacío = sin valor | Vacío = no cambia | Cantidad > 0 (entera si es `Unidad`). |
| L | Stock inicial | `initialStock` | Vacío o 0 = sin stock; > 0 = ajuste "carga inicial" (STK-09) | **Se ignora** (aviso `WARN_STOCK_IGNORED`; decidido 2026-11-18) | Cantidad ≥ 0 (entera si es `Unidad`). |

- **Títulos:** la fila 1 tiene que tener exactamente estos 12 títulos en este orden (se comparan sin mayúsculas, sin acentos y sin espacios de más). Si no → `422 IMPORT_TEMPLATE_MISMATCH` con `details: { expected: [...], found: [...] }` y no se lee nada más. Columnas de más a la derecha **vacías** se ignoran; con algún dato → el mismo error.
- **Solo la primera hoja** que se llame "Productos" (si no hay, la primera hoja del libro).
- **Filas totalmente vacías** se saltean (no cuentan ni dan error). Hasta **5.000 filas** con datos (`IMPORT_MAX_ROWS`).
- **Vaciar un valor** de un producto existente (por ejemplo, quitarle el código o las unidades por bulto) **no** se hace con la planilla: vacío siempre es "no cambia" (**decidido por el dueño, 2026-12-06**). Se hace en la ficha del producto.
- **No hay columnas** para proveedor habitual, desactivar ni stock de existentes: eso se hace en la ficha (fuera del alcance de H-14).

### 3.3 Cómo se lee cada celda

| Caso | Regla | Si no se cumple |
|---|---|---|
| Celda numérica (lo normal en precios y cantidades) | Se pasa a texto con `spreadsheetNumberToDecimalString` (ADR 006 punto 12) y se valida con el mismo esquema de la API. | Más decimales de los permitidos (por ejemplo, el resultado de una fórmula) → error de la fila `ROW_NUMBER_INVALID` en esa columna. Nunca se redondea en silencio. |
| Celda de texto con un número | Coma decimal y **sin** separador de miles: `1440`, `1440,50`, `0,350`. También se acepta punto decimal **solo** si no hay coma y hay como mucho 2 decimales en dinero (`1440.50`). | `1.440,50` o `1.440` → `ROW_NUMBER_INVALID` ("Escribí el número sin puntos de miles"). En cantidades, `1.440` es ambiguo (¿1440 o 1,44 kg?) y se rechaza siempre. |
| Código de barras como **número** | Se convierte a texto entero sin exponente (`7790895000997`). | Aviso `WARN_BARCODE_AS_NUMBER` ("Si el código empezaba con 0, se perdió: dale formato Texto a la columna"). Si tiene decimales → `ROW_BARCODE_INVALID`. |
| Celda con **fórmula** | Se usa el valor calculado que guardó Excel. | Igual que una celda numérica. |
| Fechas, booleanos o errores de Excel (`#N/A`) | — | `ROW_CELL_TYPE_INVALID` en esa columna. |
| Textos | `trim`; se sacan caracteres de control. | Largo fuera de rango → `ROW_TEXT_TOO_LONG` / obligatorio vacío → `ROW_REQUIRED`. |

## 4. Qué hace con cada fila

### 4.1 Cómo se encuentra el producto que ya existe

1. **Con código de barras:** se busca un producto con ese `barcode` **exacto** (activo o no; el código es único entre todos, `productos-stock.md` 9 regla 3).
2. **Sin código de barras (H-84 b, decidido por el dueño 2026-12-06):** se busca por **nombre igual**, sin distinguir mayúsculas ni acentos, entre **todos** los productos **sin código** (activos y desactivados, "Varios" incluido):
   - uno solo → es ese (`matchedBy: 'NAME'`);
   - más de uno → error de la fila `ROW_NAME_AMBIGUOUS` (`details: { productIds: [60, 61] }`, también los desactivados): no se adivina cuál es;
   - ninguno → producto nuevo (`CREATE`). Si además hay un producto **con** código y el mismo nombre normalizado, la fila lleva el aviso `WARN_SAME_NAME_WITH_BARCODE` (`details: { productIds }`): no se lo toca (la clave de ese producto es su código), pero queda a la vista por si es el mismo y a la fila le falta el código.
3. **Nombre normalizado** (una sola función en `shared`, `normalizeImportProductName`, que usan la búsqueda del punto 2 y las repetidas de 4.2): `trim` → espacios seguidos pasan a uno → minúsculas → sin tildes ni diéresis (Unicode `NFD` y se quitan las marcas `U+0300` a `U+036F`). Sigue el criterio de la búsqueda de productos por nombre (sin mayúsculas ni acentos, `productos-stock.md` 6.1): por eso la ñ cuenta como n. Ejemplos: `"  PAN DE  Cámpo "` → `"pan de campo"`; `"Turrón Misky"` → `"turron misky"`. **Se compara en la API, no en SQL:** en la misma transacción de la vista previa (y de la confirmación) se leen una vez `id`, `name`, `barcode`, `isActive` e `isMiscellaneous` de **todos** los productos (unos miles, liviano) y se arma un mapa por nombre normalizado (separando con y sin código). Así la planilla, sus repetidas y la base usan **exactamente la misma función**; si la búsqueda fuera en SQL con `unaccent`, sus reglas no coinciden del todo con las de JavaScript (espacios del medio, algunos caracteres) y una fila podría ser "repetida" en la planilla pero no encontrar su producto, o al revés. Por eso **no hace falta un índice** por nombre normalizado.
4. El producto **"Varios"** nunca se importa: si una fila lo encuentra (por nombre) → `ROW_MISC_PRODUCT`.
5. **Producto desactivado** encontrado (por código o por nombre) → error `ROW_PRODUCT_INACTIVE` ("Está desactivado: reactivalo desde su ficha o sacá la fila"). Mismo criterio que comprar un producto desactivado (H-57 a). **Decidido por el dueño (2026-12-06):** la importación no reactiva ni cambia nada de un producto desactivado.

### 4.2 Filas repetidas dentro de la planilla

Dos o más filas con el **mismo código de barras**, o (sin código) con el **mismo nombre normalizado** (4.1 punto 3), son un error en **todas** esas filas: `ROW_DUPLICATE_IN_FILE` con `details: { rowNumbers: [8, 9] }`. No se elige "la última": la persona decide cuál queda. **Decidido por el dueño (2026-12-06).** Una fila con código y otra sin código con el mismo nombre **no** son repetidas (tienen claves distintas).

### 4.3 Acción de cada fila

| `action` | Cuándo | Qué se va a hacer al confirmar |
|---|---|---|
| `CREATE` | No se encontró el producto y la fila no tiene errores. | Alta como `productos-stock.md` 6.4: `costPrice = finalFromNet(neto, IVA de la fila)`; `salePrice` tal cual; `stockQuantity = 0` y, si `initialStock > 0`, un `StockMovement` `ADJUSTMENT` / `INITIAL_LOAD` (`unitNetCost` = neto) con `stockQuantity = initialStock`. Sin `PriceChange` (no hay valor anterior). |
| `UPDATE` | Se encontró, la fila no tiene errores y **algún** valor cambia. | **H-82 a (decidido por el dueño 2026-12-06):** se cambian los campos con valor distinto del actual: nombre (también si solo cambian mayúsculas o tildes: queda como está en la planilla), subcategoría (y categoría), unidad, IVA, costo neto (y el final, con el IVA que queda, H-25), precio, margen propio (solo si importa el dueño, sección 2), mínimo, unidades por bulto. Si cambió costo neto, costo final, precio o margen: **un** `PriceChange` `IMPORT` (4.5). **Nunca el stock.** |
| `UNCHANGED` | Se encontró y todos los valores ya son iguales (o vacíos). | Nada. |
| `ERROR` | Cualquier error de la fila (sección 10.2). | Nada con esa fila. **H-85 a (decidido por el dueño 2026-12-06): las demás sí se importan**; las filas con error quedan listadas para corregirlas en Excel y volver a importar. |

Reglas que se aplican igual que en las rutas de productos:
- **Productos por unidad:** mínimo, bulto y stock inicial enteros → si no, `ROW_NOT_WHOLE` (en la columna).
- **Pasar un existente a `Unidad`:** stock, mínimo y bulto actuales enteros; si no → `ROW_SALE_UNIT_NOT_WHOLE` (como `422 SALE_UNIT_NOT_WHOLE` de `productos-stock.md` 6.5).
- **Venta a pérdida** (`productos-stock.md` 7.4: se confirma **al poner** ese precio; `isBelowCost` de `shared` decide si queda a pérdida). Con el producto como quedaría después de la fila:

  | Fila | ¿Queda a pérdida? | Resultado |
  |---|---|---|
  | `CREATE` (fija precio y costo) | Sí | `WARN_BELOW_COST`, `isBelowCost: true`, va en `belowCostRowNumbers`: la confirmación pide `confirmBelowCost: true` (8.1 paso 8). |
  | `UPDATE` cuyos `changes` incluyen `salePrice`, `netCostPrice`, `costPrice` o `vatRatePercent` | Sí | Igual que `CREATE`: pide confirmación. Vale también si ya estaba a pérdida y el precio cambia pero sigue abajo (como el aumento masivo, `precios.md` 4.4). |
  | `UPDATE` que **no** cambia ninguno de esos cuatro (solo nombre, categoría, unidad, margen, mínimo o bulto) | Sí (ya lo estaba) | **No pide nada**: `isBelowCost: false`, no va en `belowCostRowNumbers`. Lleva el aviso informativo `WARN_ALREADY_BELOW_COST`. Cambiar solo el margen no lo dispara (7.4). |
  | `UNCHANGED` | Sí (ya lo estaba) | Solo el aviso informativo `WARN_ALREADY_BELOW_COST`. |
  | Cualquiera | No | Nada. |

  Con costo 0 no se controla (lo resuelve `isBelowCost`). Las filas `ERROR` no llevan ninguno de los dos avisos.
- **Costo final enorme** que no entra en la columna → `ROW_NUMBER_INVALID` en "Costo neto".

### 4.4 Categorías y subcategorías

- Se buscan por nombre **sin distinguir mayúsculas** (como sus índices únicos, `modelo-datos.md` 2.4 y 2.5); la subcategoría, dentro de su categoría.
- **No existe la categoría** → se crea (H-14 a). Su margen es obligatorio (PRE-02). **H-83 a (decidido por el dueño 2026-12-06):** la vista previa lista las categorías nuevas (`newCategories`, con las filas en que aparece cada una) y la persona **escribe el margen de cada una** antes de confirmar; viajan en la confirmación como `newCategoryMargins` (5, 8.1 pasos 2 y 6, 9). Lo puede hacer **también el encargado**: es el margen **inicial**, como al crear una categoría (H-23 a, `productos-stock.md` 5.2); después solo lo cambia el dueño. Mismo formato que ese alta (`PercentInputSchema`, 0 a 9999,99). El margen de la categoría **no cambia ningún precio** de la planilla (el precio es el de la columna H; el margen solo sugiere, D7): por eso no afecta los avisos de las filas ni la huella.
- **No existe la subcategoría** → se crea **sin margen propio** (hereda el de la categoría), igual que cuando la crea el encargado (`productos-stock.md` 5.4).
- **Existe pero está desactivada** (categoría o subcategoría) → error de la fila `ROW_CATEGORY_INACTIVE` / `ROW_SUBCATEGORY_INACTIVE` (como `422 SUBCATEGORY_INACTIVE` del alta). No se reactivan solas.
- La categoría y subcategoría de "Varios" se pueden usar como cualquier otra (solo no se desactivan, H-09).
- Un nombre de categoría nueva que solo difiere en mayúsculas de otra fila ("bebidas" y "Bebidas") es **la misma**; se crea con la forma de la **primera** fila en que aparece.

### 4.5 Historial de precios y bajas de precio (H-82 a)

**`PriceChange` con origen `IMPORT`** (`modelo-datos.md` 2.9; el valor ya existe en `PriceChangeSource`):

- **Uno por producto `UPDATE`** al que le cambió al menos uno de: costo neto, costo final (también si cambió solo por el IVA, H-25), precio o margen propio. Si solo cambiaron nombre, categoría, unidad, mínimo o bulto, no hay `PriceChange` (esos cambios quedan en la auditoría, sección 11).
- Columnas: `source = 'IMPORT'`; `old*` / `new*` de neto, final, precio y margen (los que no cambiaron, iguales antes y después; cumple `price_changes_something_changed_check`); `purchaseId` y `bulkPriceUpdateId` en `NULL` (cumple la doble implicancia de la etapa 6); `userId` = quien importa; `createdAt` = la hora de la transacción (la misma para todos los de esa importación).
- Los productos `CREATE` no llevan `PriceChange` (no hay valor anterior; como el alta, `modelo-datos.md` 2.9).
- En el historial de precios de la ficha (`precios.md` 9) se ven con el origen **"Importación"**, quién y cuándo, y el antes → después.

**Bajas de precio.** Con la planilla se pueden **bajar** precios (H-82 a lo permite a sabiendas: las bajas masivas por % siguen afuera, PA-23). Decisión del dueño: **queda a la vista en la vista previa**. Concretamente:

- Toda fila `UPDATE` cuyo precio **nuevo es menor** que el actual lleva el aviso `WARN_PRICE_DOWN` (`details: { before, after }`) y su número va en `priceDownRowNumbers`; `totals.priceDown` las cuenta.
- La pantalla las muestra **arriba de todo** ("3 productos bajan de precio"), con un filtro propio ("Bajan de precio") y el antes → después resaltado (12).
- **No pide una confirmación aparte**: el dueño eligió que quede a la vista, no que se confirme (la confirmación de la importación es el botón "Importar"). **Sí** pide la de venta a pérdida si el precio nuevo queda **por debajo del costo** (4.3, 8.1 paso 8; una baja de precio siempre cambia `salePrice`): esa regla es la de siempre (cierre de la etapa 2) y vale igual para altas y cambios.
- Una baja de **costo** (neto o final) no lleva aviso: no cambia lo que se cobra y se ve en el antes → después.

## 5. Esquemas (van a Zod en `@kiosco/shared`, carpeta nueva `imports/`)

```ts
IMPORT_MAX_ROWS = 5000;                // filas con datos
IMPORT_MAX_FILE_MB = 5;                // tamaño del .xlsx (constante, no .env)
IMPORT_TEMPLATE_COLUMNS = [            // títulos exactos, en orden (3.2)
  'Código de barras', 'Nombre', 'Categoría', 'Subcategoría', 'Unidad de venta', 'IVA %',
  'Costo neto (sin IVA)', 'Precio de venta (con IVA)', 'Margen propio %', 'Stock mínimo',
  'Unidades por bulto', 'Stock inicial',
] as const;

ImportColumnSchema = 'barcode' | 'name' | 'category' | 'subcategory' | 'saleUnit' | 'vatRatePercent'
  | 'netCostPrice' | 'salePrice' | 'marginPercent' | 'minStock' | 'unitsPerPack' | 'initialStock';

ImportRowActionSchema = 'CREATE' | 'UPDATE' | 'UNCHANGED' | 'ERROR';

ImportIssueSchema = {
  column: ImportColumn | null;         // null = de toda la fila
  code: ImportRowErrorCode | ImportRowWarningCode;   // 10.2
  message: string;                     // en español, listo para mostrar
  details: Record<string, unknown> | null;   // ej.: { rowNumbers: [8, 9] } o { productIds: [60, 61] }
}

ImportRowValuesSchema = {              // lo que quedaría (normalizado); null = celda vacía
  barcode: string | null; name: string | null;
  categoryName: string | null; subcategoryName: string | null;
  saleUnit: SaleUnit | null; vatRatePercent: Percent | null;
  netCostPrice: Money | null;
  costPrice: Money | null;             // calculado (neto + IVA que queda); null si la fila tiene error
  salePrice: Money | null; marginPercent: Percent | null;
  minStock: Quantity | null; unitsPerPack: Quantity | null; initialStock: Quantity | null;
}

ImportFieldChangeSchema = {            // solo en UPDATE
  field: 'name' | 'subcategory' | 'saleUnit' | 'vatRatePercent' | 'netCostPrice' | 'costPrice'
       | 'salePrice' | 'marginPercent' | 'minStock' | 'unitsPerPack';
  before: string | null;               // ej.: "1450.00"; en subcategory, "Bebidas › Gaseosas"
  after: string | null;
}

ImportPreviewRowSchema = {
  rowNumber: number;                   // número de fila de Excel (los datos empiezan en 2)
  action: ImportRowAction;
  matchedBy: 'BARCODE' | 'NAME' | null;
  product: { id: number; name: string } | null;   // el existente encontrado
  values: ImportRowValues;
  changes: ImportFieldChange[];        // [] si no es UPDATE
  errors: ImportIssue[];               // [] si no es ERROR
  warnings: ImportIssue[];
  isBelowCost: boolean;                // true = la fila pide confirmación de venta a pérdida (4.3): CREATE, o UPDATE que
                                       // cambia precio, costo o IVA, y queda a pérdida. Un producto que ya estaba a
                                       // pérdida y la fila no toca esos datos: false (solo WARN_ALREADY_BELOW_COST)
}

ProductImportPreviewSchema = {
  previewHash: string;                 // 64 hex (sección 9)
  fileName: string;                    // nombre original limpio (como ADR 005), solo para mostrar
  totals: { rows: number; create: number; update: number; unchanged: number; error: number;
            withWarnings: number; initialStockRows: number;
            priceDown: number };       // filas UPDATE cuyo precio baja (4.5)
  newCategories: { name: string; rowNumbers: number[] }[];   // necesitan margen (H-83 a); orden alfabético;
                                                              // rowNumbers: filas sin error que la usan
  newSubcategories: { categoryName: string; name: string; isInNewCategory: boolean }[];
  belowCostRowNumbers: number[];       // filas con isBelowCost: true (las que piden confirmación, 4.3)
  priceDownRowNumbers: number[];       // H-82 a: filas UPDATE con WARN_PRICE_DOWN (4.5)
  rows: ImportPreviewRow[];            // TODAS las filas con datos, por rowNumber
}

// Confirmación: multipart con dos partes, "payload" (texto JSON) y "file" (el mismo .xlsx).
ConfirmProductImportPayloadSchema = {  // estricto
  previewHash: string;                 // /^[0-9a-f]{64}$/
  clientRequestId: string;             // UUID, uno nuevo por cada vista previa
  newCategoryMargins: { name: CategoryName; marginPercent: PercentInput }[];
                                       // H-83 a: uno por cada newCategories de la vista previa; default []; hasta 200;
                                       // sin nombres repetidos (sin mayúsculas); marginPercent como en POST /api/categories
  confirmBelowCost?: boolean;          // default false
}
// No hay casilla para las bajas de precio (4.5): se ven en la vista previa y no se confirman aparte.

ProductImportResultSchema = {
  isReplay: boolean;
  importedAt: string;                  // ISO
  auditLogId: number;
  totals: { created: number; updated: number; unchanged: number; skippedWithErrors: number;
            initialStockMovements: number; newCategories: number; newSubcategories: number };
  createdProducts: { rowNumber: number; productId: number; name: string }[];
  updatedProducts: { rowNumber: number; productId: number; name: string }[];
  skippedRowNumbers: number[];         // filas con error que no se importaron (H-85 a)
  newCategories: { categoryId: number; name: string; marginPercent: Percent }[];   // H-83 a
}
```

- Dinero, cantidades y porcentajes como string (README 3). Las respuestas se validan sin `strict`.
- La **pantalla nunca manda valores de productos**: la confirmación solo manda el archivo, la huella, los márgenes de las categorías nuevas y la confirmación de venta a pérdida (ADR 007).

## 6. `GET /api/product-imports/template` — Plantilla

- **Sesión:** sí. **Acceso:** `any`. **Roles:** OWNER, MANAGER.
- **Response 200:** el `.xlsx` (3.1).
- **Errores:** `401`, `403 FORBIDDEN`, `503 SERVER_BUSY` (comparte el turno de "una exportación a la vez" del ADR 008). **Auditoría:** no.

## 7. `POST /api/product-imports/preview` — Vista previa

- **Sesión:** sí. **Acceso:** `any`. **Roles:** OWNER, MANAGER. **Cuerpo:** `multipart/form-data` con **una** parte `file`.
- **Qué hace** (no escribe nada; una transacción de solo lectura `REPEATABLE READ` para que todas las filas se comparen contra la misma foto de la base):
  1. Sesión y rol **antes** de leer el cuerpo (como los adjuntos, ADR 005 punto 3).
  2. Leer el archivo en memoria con tope de `IMPORT_MAX_FILE_MB` (5 MB). Tipo real: empieza con `PK\x03\x04` y contiene `xl/workbook.xml`; suma de tamaños descomprimidos ≤ 50 MB (ADR 006 punto 12).
  3. Leer la hoja en un `worker_thread` con límite de memoria y 20 s como máximo.
  4. Títulos (3.2), cantidad de filas, celdas (3.3), búsqueda de productos y categorías (4), acciones y avisos.
  5. Calcular la huella (sección 9).
- **Response 200:** `ProductImportPreviewSchema`.
- **Errores:** sección 10.1. **Auditoría:** no (no cambia nada).
- **Una lectura a la vez** en todo el sistema (vista previa o confirmación): si llega otra → `503 SERVER_BUSY`, `retryAfterSeconds: 5`.

## 8. `POST /api/product-imports` — Confirmar

- **Sesión:** sí. **Acceso:** `any`. **Roles:** OWNER, MANAGER. **Cuerpo:** `multipart/form-data` con las partes `payload` (texto JSON, `ConfirmProductImportPayloadSchema`) y `file` (el **mismo** archivo de la vista previa).
- **Response 201** (nueva) o **200** (reintento): `ProductImportResultSchema`.

### 8.1 Qué hace, en este orden

| # | Paso | Si falla |
|---|---|---|
| 1 | Sesión, rol; leer las partes (tope 5 MB el archivo, 100 KB el `payload`); `payload` con Zod. | `400 VALIDATION_ERROR`, `400 IMPORT_FILE_REQUIRED`, `400 IMPORT_FILE_TOO_LARGE`, `400 IMPORT_FILE_TYPE_NOT_ALLOWED` |
| 2 | **Reintento:** buscar una auditoría `PRODUCT_IMPORT` con ese `clientRequestId` (`details.clientRequestId`, sobre el índice `(action, createdAt)`). Mismo usuario + misma `previewHash` + mismo `fileSha256` + mismos márgenes de categorías nuevas (comparados normalizados: nombre sin mayúsculas, margen como `Decimal`) → `200` con el resumen guardado e `isReplay: true`, sin hacer nada. Otro usuario, otra huella, otro archivo u otros márgenes → rechazar. | `409 IMPORT_REQUEST_ID_REUSED` (`details: { importedAt }`) |
| 3 | Leer el archivo como en la vista previa (7 pasos 2 y 3). | `422 IMPORT_FILE_UNREADABLE`, etc. (10.1) |
| 4 | Abrir la transacción (tiempo máximo 60 s): `pg_advisory_xact_lock` de importación (una a la vez); leer categorías y subcategorías (`FOR SHARE`); leer y **bloquear** los productos encontrados (`FOR NO KEY UPDATE`, por `id`, como el aumento masivo). | — |
| 5 | Recalcular la vista previa con la base bloqueada y su huella. Distinta de `previewHash` → no se guarda nada. | `409 IMPORT_PREVIEW_OUTDATED` |
| 6 | H-83 a: `newCategoryMargins` tiene que tener **exactamente** las categorías de `newCategories` **recalculadas** en el paso 5 (comparando sin mayúsculas): ni de menos ni de más. El formato de cada margen ya se validó en el paso 1. | `422 IMPORT_NEW_CATEGORY_MARGINS_MISMATCH`, `details: { missing: [...], unexpected: [...] }` |
| 7 | No queda ninguna fila `CREATE` ni `UPDATE`. Con filas `ERROR` y alguna para importar, se sigue (H-85 a). | `422 IMPORT_NOTHING_TO_DO` |
| 8 | Alguna fila tiene `isBelowCost: true` en la vista previa **recalculada** del paso 5 (4.3: `CREATE`, o `UPDATE` que cambia precio, costo o IVA, y queda a pérdida) y no vino `confirmBelowCost: true`. Las de `WARN_ALREADY_BELOW_COST` no cuentan. | `422 PRICE_BELOW_COST`, forma **en lista** (`productos-stock.md` 7.4) con `rowNumber` además: `details.items: [{ rowNumber, productId \| null, name, salePrice, costPrice, realMarginPercent }]` |
| 9 | Crear las categorías nuevas con el margen de `newCategoryMargins` (H-83 a; con el nombre como aparece en la primera fila, 4.4) y las subcategorías nuevas (sin margen). | Choque de nombre con otra creada recién (`P2002`) → deshacer todo y `409 IMPORT_PREVIEW_OUTDATED` |
| 10 | Crear los productos `CREATE` (`INSERT ... RETURNING id`, en orden de `rowNumber`) y, para los que tienen stock inicial, sus `StockMovement` `INITIAL_LOAD` (`createMany`), con `stockQuantity` igual al stock inicial. | Choque de código de barras (`P2002`) → deshacer todo y `409 IMPORT_PREVIEW_OUTDATED` |
| 11 | Actualizar los productos `UPDATE` (una sentencia con `UPDATE ... FROM (VALUES ...)`) y un `PriceChange` `IMPORT` por cada uno al que le cambió costo neto, costo final, precio o margen (`createMany`, 4.5). El stock no se toca (H-82 a). | — |
| 12 | Auditar (sección 11). | — |

- **Las filas `ERROR` y `UNCHANGED` no se tocan** (H-85 a). La respuesta lista las `ERROR` en `skippedRowNumbers` para que la pantalla las muestre.
- **Bloqueos:** con sentencias por lote, la transacción dura pocos segundos aun con 5.000 filas. Una venta de un producto que se está actualizando **espera** ese rato; si su precio cambió con el carrito armado, el cobro frena y el cajero confirma (H-33 a). El manual recomienda importar con el kiosco tranquilo.
- **Las ventas ya hechas no cambian** (PRE-07).

### 8.2 Reintentos: `clientRequestId`

La pantalla genera un UUID **por vista previa**. Si se corta el WiFi después de confirmar y se reintenta con el mismo id, el paso 2 devuelve lo que ya se hizo (`200`, `isReplay: true`). Si se reintenta con **otro** id, la huella ya no coincide (los productos ya cambiaron) y responde `409 IMPORT_PREVIEW_OUTDATED`: **la misma planilla nunca se aplica dos veces por error**. Una confirmación rechazada (`409`, `422`) no guarda nada, así que su id se puede volver a usar (por ejemplo, después de tildar "confirmo los precios a pérdida" o de completar un margen que faltaba). Una vez que una confirmación **salió bien**, ese id queda atado a sus márgenes: reintentarlo con otros márgenes da `409 IMPORT_REQUEST_ID_REUSED` (la categoría ya se creó con el primero; para cambiarlo, el dueño lo edita en Categorías).

## 9. La huella (ADR 007)

`previewHash = SHA-256` (hex) del texto JSON de, en este orden exacto:

```text
{ "v": 1, "role": "OWNER" | "MANAGER",
  "rows": [ [rowNumber, action, productId | null, matchedBy | null,
             barcode, name, categoryName, subcategoryName, saleUnit, vatRatePercent,
             netCostPrice, costPrice, salePrice, marginPercent, minStock, unitsPerPack, initialStock,
             [[field, before, after], ...],                ← changes, en el orden de ImportFieldChange
             [errorCode, ...], [warningCode, ...]], ... ],  ← por rowNumber ascendente
  "newCategories": [name, ...],                             ← normalizados, orden alfabético
  "newSubcategories": [[categoryName, name], ...] }         ← normalizados, orden alfabético
```

- Valores como en la respuesta (dinero `"1440.00"`, cantidades `"2.000"`, `null` si vacío). La calcula **solo el backend** (`node:crypto`).
- **Cubre** todo lo que puede cambiar el resultado: el contenido del archivo (a través de las filas normalizadas), los valores actuales de cada producto encontrado (los `before`), categorías creadas o desactivadas entre medio, productos nuevos con el mismo código, y el **rol** de quien importa (cambia los errores de margen).
- **Cubre** las bajas de precio (H-82 a): van en los `changes` (`salePrice` antes y después) y en el código `WARN_PRICE_DOWN` de cada fila.
- **No cubre** los márgenes de las categorías nuevas (H-83 a) ni `confirmBelowCost`: los escribe la persona **después** de ver la vista previa, se mandan aparte y se validan contra la lista recalculada (8.1 pasos 6 y 8), como los destildados del aumento masivo (ADR 007 punto 6). Sí cubre **qué** categorías son nuevas (`newCategories`): si alguien crea "Quesos" a mano entre la vista previa y la confirmación, la huella cambia y responde `409`. Los márgenes no cambian ningún resultado de fila (4.4), así que dejarlos fuera no permite confirmar algo distinto de lo que se vio.

## 10. Errores

### 10.1 Del pedido (HTTP)

| HTTP | `code` | Cuándo | `details` |
|---|---|---|---|
| `400` | `VALIDATION_ERROR` | `payload` inválido (falta la huella, UUID mal formado, margen sin formato, nombres repetidos, campo desconocido). | `fields` |
| `400` | `IMPORT_FILE_REQUIRED` | No vino la parte `file`, o vino vacía, o vinieron dos. | — |
| `400` | `IMPORT_FILE_TOO_LARGE` | Más de 5 MB. | `{ maxMb: 5 }` |
| `400` | `IMPORT_FILE_TYPE_NOT_ALLOWED` | No es un `.xlsx` sin cifrar: `.xls` viejo, `.xlsx` **con contraseña de apertura** (Excel lo guarda en el mismo envase OLE que el `.xls`, y no se distinguen sin abrirlo: ADR 006 sección 12), `.csv`, `.ods` o un archivo renombrado. Mensaje sugerido: "El archivo tiene que ser una planilla de Excel .xlsx sin contraseña. Si es un .xls o tiene contraseña, abrilo en Excel y guardalo como .xlsx sin contraseña." | — |
| `401` | `UNAUTHENTICATED` | Sin sesión. | — |
| `403` | `FORBIDDEN` | Empleado. | — |
| `409` | `IMPORT_PREVIEW_OUTDATED` | Algo cambió entre la vista previa y la confirmación (8.1 pasos 5, 9 y 10). La pantalla pide una vista previa nueva con el mismo archivo. | — |
| `409` | `IMPORT_REQUEST_ID_REUSED` | Mismo `clientRequestId` que una importación ya hecha, con otro archivo, otra huella, otro usuario u otros márgenes de categorías nuevas. | `{ importedAt }` |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | No es `multipart/form-data`. | — |
| `422` | `IMPORT_FILE_UNREADABLE` | El `.xlsx` está dañado, descomprimido pesa más de 50 MB, o la lectura pasó los 20 s o la memoria. (La contraseña de apertura va por `IMPORT_FILE_TYPE_NOT_ALLOWED`; la protección de hoja sin contraseña de apertura se lee normalmente.) | — |
| `422` | `IMPORT_TEMPLATE_MISMATCH` | Los títulos no son los de la plantilla. | `{ expected: string[], found: string[] }` |
| `422` | `IMPORT_EMPTY` | No hay ninguna fila con datos. | — |
| `422` | `IMPORT_TOO_MANY_ROWS` | Más de 5.000 filas con datos. | `{ max: 5000, found }` |
| `422` | `IMPORT_NEW_CATEGORY_MARGINS_MISMATCH` | 8.1 paso 6. | `{ missing, unexpected }` |
| `422` | `IMPORT_NOTHING_TO_DO` | 8.1 paso 7. | — |
| `422` | `PRICE_BELOW_COST` | 8.1 paso 8 (ya existe). | `{ items }` |
| `503` | `SERVER_BUSY` | Otra lectura o importación en curso. | `{ retryAfterSeconds: 5 }` |

Códigos nuevos para `ERROR_CODES`: `IMPORT_FILE_REQUIRED`, `IMPORT_FILE_TOO_LARGE`, `IMPORT_FILE_TYPE_NOT_ALLOWED`, `IMPORT_FILE_UNREADABLE`, `IMPORT_TEMPLATE_MISMATCH`, `IMPORT_EMPTY`, `IMPORT_TOO_MANY_ROWS`, `IMPORT_PREVIEW_OUTDATED`, `IMPORT_REQUEST_ID_REUSED`, `IMPORT_NEW_CATEGORY_MARGINS_MISMATCH`, `IMPORT_NOTHING_TO_DO`. (No hay `IMPORT_HAS_ERRORS`: con H-85 a las filas con error no frenan la importación.)

### 10.2 De cada fila (van en `rows[].errors` y `rows[].warnings`, no son respuestas HTTP)

Constantes en `shared` (`IMPORT_ROW_ERROR_CODES`, `IMPORT_ROW_WARNING_CODES`) con su mensaje en español.

| Tipo | `code` | Mensaje sugerido |
|---|---|---|
| Error | `ROW_REQUIRED` | Falta este dato (obligatorio). |
| Error | `ROW_TEXT_TOO_LONG` | Es demasiado largo (máximo N caracteres). |
| Error | `ROW_CELL_TYPE_INVALID` | Esta celda no tiene un valor válido (¿es una fecha o un error de Excel?). |
| Error | `ROW_NUMBER_INVALID` | No es un número válido: sin puntos de miles y con hasta N decimales. |
| Error | `ROW_BARCODE_INVALID` | El código de barras no es válido (sin espacios, hasta 50 caracteres). |
| Error | `ROW_SALE_UNIT_INVALID` | La unidad tiene que ser "Unidad" o "Kg". |
| Error | `ROW_VAT_INVALID` | El IVA tiene que ser 0; 2,5; 5; 10,5; 21 o 27. |
| Error | `ROW_NOT_WHOLE` | Este producto se vende por unidad: usá números enteros. |
| Error | `ROW_SALE_UNIT_NOT_WHOLE` | Para venderlo por unidad, el stock y el mínimo actuales tienen que ser enteros. |
| Error | `ROW_PRICE_REQUIRED` | Para un producto nuevo hace falta el precio de venta. |
| Error | `ROW_MARGIN_OWNER_ONLY` | Solo el dueño puede cargar el margen propio. Dejá la celda vacía. |
| Error | `ROW_DUPLICATE_IN_FILE` | Este producto está repetido en la planilla (filas …). Dejá una sola. |
| Error | `ROW_NAME_AMBIGUOUS` | Hay N productos sin código con este nombre: no se sabe cuál es. Cambiá el nombre de uno desde su ficha, o cargá el cambio a mano. (H-84 b) |
| Error | `ROW_PRODUCT_INACTIVE` | El producto está desactivado: reactivalo desde su ficha o sacá la fila. |
| Error | `ROW_MISC_PRODUCT` | El producto "Varios" no se importa. |
| Error | `ROW_CATEGORY_INACTIVE` / `ROW_SUBCATEGORY_INACTIVE` | La categoría (o subcategoría) está desactivada. |
| Error | `ROW_STOCK_NEGATIVE` | El stock inicial no puede ser negativo. |
| Aviso | `WARN_STOCK_IGNORED` | El producto ya existe: el stock no cambia. Para corregirlo, usá un ajuste. |
| Aviso | `WARN_BARCODE_AS_NUMBER` | El código vino como número: si empezaba con 0, se perdió. |
| Aviso | `WARN_BELOW_COST` | El precio queda por debajo del costo (venta a pérdida): confirmalo antes de importar. (4.3; pide `confirmBelowCost`) |
| Aviso | `WARN_ALREADY_BELOW_COST` | Este producto ya se vende por debajo del costo. La planilla no cambia su precio ni su costo. (4.3; informativo, no pide nada) |
| Aviso | `WARN_PRICE_DOWN` | El precio baja: de $ X a $ Y. (H-82 a, 4.5) |
| Aviso | `WARN_SAME_NAME_WITH_BARCODE` | Ya hay un producto con este nombre que tiene código de barras: se va a crear otro. Si es el mismo, escribí su código en la fila. (H-84 b, 4.1) |
| Aviso | `WARN_NEW_CATEGORY` / `WARN_NEW_SUBCATEGORY` | Se va a crear la categoría (o subcategoría) "…". |

Una fila puede tener **varios** errores (se informan todos los de sus celdas, para corregir de una vez).

## 11. Auditoría

En la misma transacción (README 8):

- **`PRODUCT_IMPORT`** (ya en la lista de `modelo-datos.md` 2.21), `entityType` `ProductImport`, `entityId` `null`, `details`:
  ```text
  { clientRequestId, previewHash, fileSha256, fileName, totals,
    created: [{ rowNumber, productId, barcode, name, netCostPrice, salePrice, initialStock }],
    updated: [{ rowNumber, productId, matchedBy, changes: { <campo>: [antes, después] } }],
    newCategories: [{ categoryId, name, marginPercent }],      ← H-83 a: el margen que escribió quien importó
    newSubcategoryIds, belowCostProductIds, priceDownProductIds, skippedRowNumbers }
                                   ← belowCostProductIds: solo las filas con isBelowCost: true (las confirmadas, 4.3)
  ```
  `updated[].changes` tiene **todos** los campos cambiados (nombre, subcategoría, unidad, IVA, costos, precio, margen, mínimo, bulto: H-82 a), no solo los de precio; los de precio además quedan en `PriceChange`. `matchedBy` (`BARCODE` / `NAME`) deja ver cuáles se encontraron por nombre (H-84 b).
  (Hasta 5.000 filas: es un solo registro grande, a propósito, en vez de miles de `PRODUCT_CREATE`.) **Nunca** el contenido del archivo ni la huella del pedido.
- **`CATEGORY_CREATE`** y **`SUBCATEGORY_CREATE`** por cada una creada (como `productos-stock.md` 5.2 y 5.4: la categoría con `details.after: { name, marginPercent }`, así queda quién puso el margen inicial, H-23 a), con `details.viaImport: true` y el `clientRequestId` de la importación (así se las relaciona con su `PRODUCT_IMPORT`).
- Los `StockMovement` `INITIAL_LOAD` y los `PriceChange` `IMPORT` quedan en sus tablas (historial de stock y de precios, `precios.md` 9) con el usuario y la hora.
- La vista previa, la plantilla y los rechazos no se auditan (los `403 FORBIDDEN` tampoco, como en el resto de la API).

## 12. Qué muestra cada pantalla (para `frontend`, siempre con `/impeccable`)

Pantalla **"Importar productos"** (menú de Productos; encargado y dueño; también desde afuera):

1. **Paso 1 — Archivo:** botón "Descargar plantilla", explicación corta (qué columnas, que el stock de los que ya existen no cambia, que conviene importar con el kiosco tranquilo) y el campo para elegir el `.xlsx` (solo `.xlsx`, hasta 5 MB). Al elegirlo, se pide la vista previa.
2. **Paso 2 — Vista previa:**
   - Resumen arriba: "Se van a crear 5 productos, cambiar 2, sin cambios 1, con errores 8".
   - **Bajas de precio (H-82 a):** si `totals.priceDown > 0`, una línea destacada debajo del resumen: "3 productos bajan de precio" con enlace al filtro. Sin casilla de confirmación (4.5).
   - Filtros por tipo (Todos / Nuevos / Cambian / **Bajan de precio** / Sin cambios / Con errores / Con avisos) y la tabla con número de fila de Excel, código, nombre, categoría › subcategoría, precio y lo que pasa con esa fila. En "Cambian", el antes → después de **cada** campo que cambia (nombre, categoría, unidad, IVA, costos, precio, margen, mínimo, bulto; dinero en es-AR), con la baja de precio resaltada (flecha hacia abajo y color, sin depender solo del color). Los encontrados por nombre (H-84 b) dicen "encontrado por nombre". En "Con errores", cada error con la columna y el mensaje.
   - **Categorías nuevas (H-83 a):** un campo de margen % por cada una, obligatorio, con las filas que la usan ("Quesos — filas 6 y 20"). Para el encargado, la ayuda: "Es el margen inicial de la categoría; después solo lo cambia el dueño". Las subcategorías nuevas se listan como información (heredan el margen de su categoría).
   - Si `belowCostRowNumbers` no está vacía: la lista y la casilla "Confirmo los precios por debajo del costo" (como el aumento masivo). Las filas con `WARN_ALREADY_BELOW_COST` se ven como aviso en "Con avisos", **sin** casilla.
   - Botón "Importar N productos" (crear + cambiar), deshabilitado si no hay nada para importar o faltan márgenes. Con errores (H-85 a): aviso "Las filas con errores no se importan. Podés corregirlas en Excel y volver a importar la planilla: lo que ya se importó va a aparecer como 'sin cambios'".
   - Con muchas filas la tabla se pagina **en la pantalla** (la respuesta trae todas).
3. **Paso 3 — Resultado:** "Se crearon 5 productos y se cambiaron 2", la lista de filas que no se importaron, y enlaces a la lista de productos.
- `409 IMPORT_PREVIEW_OUTDATED`: "Algo cambió desde la vista previa. La volvemos a calcular" y se pide otra con el **mismo** archivo (la pantalla lo conserva en memoria).
- Celular: la tabla pasa a tarjetas por fila; los filtros quedan arriba.

## 13. Casos de test (para `qa`) con datos concretos

### 13.1 Catálogo de partida (seed del test)

| Dato | Valores |
|---|---|
| Categorías | "Bebidas" (margen 40) › "Gaseosas"; "Golosinas" (40) › "Chocolates" (50); "Almacén" (30) › "Panificados"; "Fiambres" (35) **desactivada** › "Salames". |
| Producto 12 | "Coca-Cola 500 ml", código `7790895000997`, Unidad, IVA 21, neto 800,00, final 968,00, precio 1.450,00, mínimo 6, **stock 10**, sin bulto, Bebidas › Gaseosas. |
| Producto 51 | "Chocolate Águila 100 g", código `7790580123456`, Unidad, IVA 21, neto 1.000,00, final 1.210,00, precio 1.820,00, mínimo 6, stock 24, Golosinas › Chocolates. |
| Producto 60 | "Pan de campo", **sin código**, Kg, IVA 21, neto 1.500,00, precio 3.000,00, Almacén › Panificados. |
| Producto 70 | "Alfajor viejo", código `7790000000070`, **desactivado**, Golosinas › Chocolates. |

### 13.2 Planilla de prueba (hoja "Productos"; columnas A a L de 3.2)

| Fila | A código | B nombre | C cat. | D subcat. | E unidad | F IVA | G neto | H precio | I margen | J mín. | K bulto | L stock | Resultado esperado |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2 | 7790895000997 | Coca-Cola 500 ml | Bebidas | Gaseosas | Unidad | 21 | 850 | 1500 | | 6 | 6 | 50 | `UPDATE` (por código): neto 800→850, final 968→1028,50, precio 1450→1500, bulto —→6; `WARN_STOCK_IGNORED` (stock sigue en 10) |
| 3 | 7790580123456 | Chocolate Águila 100 g | Golosinas | Chocolates | Unidad | 21 | 1000 | 1820 | | 6 | | | `UNCHANGED` |
| 4 | 7791234000011 | Agua Villavicencio 1,5 L | Bebidas | Aguas | Unidad | 21 | 700 | 1250 | | 12 | | 24 | `CREATE`, subcategoría nueva "Aguas", stock inicial 24 |
| 5 | 7791234000028 | Yerba Playadito 1 kg | Almacén | Yerbas | Unidad | 21 | 3000 | 5200 | | 4 | 10 | 8 | `CREATE`, subcategoría nueva "Yerbas" |
| 6 | 7791234000035 | Queso cremoso | Quesos | Cremosos | Kg | 21 | 6000 | 11000 | | 2,5 | | 3,250 (texto) | `CREATE`, **categoría nueva** "Quesos" (pide margen), stock 3,250 kg |
| 7 | | Pan de campo | Almacén | Panificados | Kg | | | 3200 | | | | | `UPDATE` (por **nombre**, H-84 b): precio 3000→3200 |
| 8 | 7791234000042 | Turrón Misky | Golosinas | Turrones | Unidad | 21 | 200 | 350 | | | | | `ERROR` `ROW_DUPLICATE_IN_FILE` (filas 8 y 9) |
| 9 | 7791234000042 | Turrón Misky x2 | Golosinas | Turrones | Unidad | 21 | 380 | 650 | | | | | `ERROR` `ROW_DUPLICATE_IN_FILE` (filas 8 y 9) |
| 10 | | Caramelos sueltos | Golosinas | Caramelos | Unidad | 21 | 10 | 30 | | | | 500 | `CREATE` (sin código, sin coincidencia), subcategoría nueva "Caramelos" |
| 11 | 7790000000070 | Alfajor viejo | Golosinas | Chocolates | Unidad | 21 | 300 | 600 | | | | | `ERROR` `ROW_PRODUCT_INACTIVE` |
| 12 | 7791234000059 | Salame | Fiambres | Salames | Kg | 21 | 9000 | 16000 | | | | | `ERROR` `ROW_CATEGORY_INACTIVE` |
| 13 | 7791234000066 | Gaseosa limón | Bebidas | Gaseosas | Unidad | 21 | 500 | | | | | | `ERROR` `ROW_PRICE_REQUIRED` |
| 14 | 7791234000073 | Chicle | Golosinas | Chicles | Unidad | 21 | 50 | 80 | | 1,5 | | | `ERROR` `ROW_NOT_WHOLE` (columna J) |
| 15 | 7791234000080 | Galletitas | Almacén | Galletitas | Paquete | 21 | 400 | 700 | | | | | `ERROR` `ROW_SALE_UNIT_INVALID` |
| 16 | 7791234000097 | Vino tinto | Bebidas | Vinos | Unidad | 19 | 2000 | 3500 | | | | | `ERROR` `ROW_VAT_INVALID` |
| 17 | 7791234000103 | Maní salado | Golosinas | Snacks | Unidad | 21 | 800 | 700 | | | | | `CREATE` con `WARN_BELOW_COST` (precio 700 < final 968) |
| 18 | (vacía) | | | | | | | | | | | | se saltea, no cuenta |

**Vista previa esperada:** `totals` = 16 filas, 5 `CREATE` (4, 5, 6, 10, 17), 2 `UPDATE` (2, 7), 1 `UNCHANGED` (3), 8 `ERROR` (8, 9, 11, 12, 13, 14, 15, 16); `newCategories` = [{ name: "Quesos", rowNumbers: [6] }]; `priceDownRowNumbers` = [] y `totals.priceDown` = 0; `newSubcategories` = Aguas (Bebidas), Caramelos (Golosinas), Cremosos (Quesos, `isInNewCategory`), Snacks (Golosinas), Yerbas (Almacén); `belowCostRowNumbers` = [17]. La base **no cambió** (contar productos, movimientos y `PriceChange` antes y después).

**Confirmación** con `newCategoryMargins: [{ "name": "Quesos", "marginPercent": "35" }]` y `confirmBelowCost: true` → `201`:
- 5 productos nuevos; Queso cremoso con `stockQuantity` 3,250 y un `INITIAL_LOAD` de 3,250; Agua 24; Yerba 8; Caramelos 500; Maní sin stock (sin movimiento). 4 `StockMovement` `INITIAL_LOAD` en total.
- Producto 12: neto 850,00, final 1.028,50, precio 1.500,00, bulto 6, **stock 10** (sin movimiento nuevo); **un** `PriceChange` `IMPORT` (800→850, 968→1028,50, 1450→1500). Producto 60: precio 3.200,00 y un `PriceChange` `IMPORT`. Producto 51 sin cambios ni `PriceChange`.
- Categoría "Quesos" con margen 35,00; 5 subcategorías nuevas sin margen propio. Un `PRODUCT_IMPORT` con `totals.created = 5`, `updated = 2`, `skippedRowNumbers = [8, 9, 11, 12, 13, 14, 15, 16]`, `newCategories = [{ categoryId, name: "Quesos", marginPercent: "35.00" }]` y la fila 7 con `matchedBy: "NAME"`; un `CATEGORY_CREATE` (con `marginPercent` 35,00 y el usuario que importó) y 5 `SUBCATEGORY_CREATE`. La respuesta trae `newCategories` con el mismo margen.

### 13.3 Otros casos

| # | Caso | Esperado |
|---|---|---|
| 1 | Confirmar el ejemplo **sin** `newCategoryMargins` | `422 IMPORT_NEW_CATEGORY_MARGINS_MISMATCH`, `missing: ["Quesos"]`; nada guardado. |
| 2 | Confirmar sin `confirmBelowCost` | `422 PRICE_BELOW_COST` con `items[0].rowNumber = 17`; nada guardado. |
| 3 | Entre la vista previa y la confirmación, otro usuario cambia el precio del producto 12 a 1.480 | `409 IMPORT_PREVIEW_OUTDATED`; nada guardado. |
| 4 | Confirmar dos veces con el mismo `clientRequestId` | La segunda: `200`, `isReplay: true`, mismo resumen; sin productos duplicados. |
| 5 | Confirmar de nuevo la misma planilla con **otro** `clientRequestId` y la huella vieja | `409 IMPORT_PREVIEW_OUTDATED`. Pidiendo una vista previa nueva: filas 2, 3, 4, 5, 6, 7, 10, 17 como `UNCHANGED` (la fila 2 con `WARN_STOCK_IGNORED`; la 17 con `WARN_ALREADY_BELOW_COST` y `belowCostRowNumbers = []`) y las mismas 8 con error → confirmar da `422 IMPORT_NOTHING_TO_DO`. |
| 6 | La planilla de 13.2 la importa el **encargado** con "35" en la columna I de la fila 5 | Fila 5 `ERROR` `ROW_MARGIN_OWNER_ONLY`; el resto igual. Con el **dueño**: fila 5 `CREATE` con margen propio 35,00. |
| 7 | Dos productos sin código llamados "Pan de campo" en la base | Fila 7: `ROW_NAME_AMBIGUOUS` con los dos ids. |
| 8 | Código como número `7790895000997` (celda numérica) | Encuentra el producto 12; aviso `WARN_BARCODE_AS_NUMBER`. |
| 9 | Precio `1440,505` (texto) o `=1000/3` (fórmula) | `ROW_NUMBER_INVALID` en la columna H. |
| 10 | Precio `1.440` (texto) | `ROW_NUMBER_INVALID` ("sin puntos de miles"). |
| 11 | Títulos cambiados ("Precio" en lugar de "Precio de venta (con IVA)") | `422 IMPORT_TEMPLATE_MISMATCH` con `expected` y `found`. |
| 12 | Archivo `.csv`, `.xls`, un `.xlsx` **con contraseña de apertura** (guardado así con Excel o LibreOffice) o un `.txt` renombrado a `.xlsx` | `400 IMPORT_FILE_TYPE_NOT_ALLOWED` en todos. |
| 13 | `.xlsx` de 6 MB | `400 IMPORT_FILE_TOO_LARGE` (sin leer el resto del cuerpo). |
| 14 | "Bomba zip" (`.xlsx` de 100 KB que descomprimido pesa 1 GB) | `422 IMPORT_FILE_UNREADABLE`, la API sigue respondiendo y la memoria no sube. |
| 15 | 5.001 filas con datos | `422 IMPORT_TOO_MANY_ROWS`. |
| 16 | Solo la fila de títulos | `422 IMPORT_EMPTY`. |
| 17 | Empleado | `403 FORBIDDEN` en las tres rutas. |
| 18 | Encargado por la **puerta remota** | Las tres rutas funcionan (stock inicial incluido). |
| 19 | Sin `X-Kiosco` u `Origin` | `403 CSRF_CHECK_FAILED`. |
| 20 | Dos vistas previas a la vez | Una responde y la otra `503 SERVER_BUSY`. |
| 21 | Nombres con caracteres que empiezan con `=` en la plantilla de categorías | Se escriben con apóstrofo (ADR 008 punto 5). |
| 22 | Test unitario de `spreadsheetNumberToDecimalString` | `1234.56` → `"1234.56"`; `0.1` → `"0.1"`; `1e21` → error; `7790895000997` → `"7790895000997"`. |
| 23 | **H-82 a, baja de precio:** planilla con una sola fila, la del producto 12 con precio **1400** (el resto igual al catálogo) | `UPDATE` con `changes` `salePrice` 1450.00 → 1400.00, aviso `WARN_PRICE_DOWN`, `priceDownRowNumbers = [2]`, `totals.priceDown = 1`. Confirmar **sin** `confirmBelowCost` → `201` (no hay casilla para bajas); un `PriceChange` `IMPORT` con precio 1450 → 1400 y neto/final iguales antes y después; stock sigue en 10. |
| 24 | Igual que 23 con precio **900** (menor que el final 968,00) | `WARN_PRICE_DOWN` **y** `WARN_BELOW_COST`; sin `confirmBelowCost` → `422 PRICE_BELOW_COST` con `rowNumber: 2`; con `true` → `201`. |
| 25 | **H-82 a, solo IVA:** producto 12 con IVA **10,5** y el resto igual | `UPDATE`: IVA 21 → 10,5, costo final 968,00 → 884,00 (neto 800 × 1,105), precio igual; **un** `PriceChange` `IMPORT` (cambió el costo final). |
| 26 | **H-82 a, sin precio:** producto 12 con otro nombre ("Coca-Cola 500ml") y otro mínimo (12) | `UPDATE` de nombre y mínimo; **sin** `PriceChange`; el cambio queda en `PRODUCT_IMPORT.details.updated[].changes`. |
| 27 | **H-82 a, margen:** el **dueño** importa el producto 12 con "45" en la columna I (no tenía margen propio) | `UPDATE` con margen `null` → 45,00 y un `PriceChange` `IMPORT` con `oldMarginPercent` `NULL` y `newMarginPercent` 45,00. Con el **encargado**: `ROW_MARGIN_OWNER_ONLY`. |
| 28 | **H-84 b, normalización:** fila sin código con nombre `" pan de cámpo "` | Encuentra el producto 60 (`matchedBy: "NAME"`); `changes` incluye el nombre "Pan de campo" → "pan de cámpo" (con el `trim` de 3.3: el nombre queda como lo escribió la fila, H-82 a, y se ve en la vista previa). Unitario de `normalizeImportProductName`: `"  PAN DE  Cámpo "` → `"pan de campo"`; `"Turrón"` → `"turron"`; `"Ñandú"` → `"nandu"`. |
| 29 | **H-84 b, mismo nombre con código:** fila sin código "Coca-Cola 500 ml" | `CREATE` con aviso `WARN_SAME_NAME_WITH_BARCODE` (`productIds: [12]`); el producto 12 no cambia. |
| 30 | **H-84 b, desactivado:** el único producto sin código llamado "Pan de campo" está desactivado | Fila `ERROR` `ROW_PRODUCT_INACTIVE` (no se crea otro). |
| 31 | **H-84 b + 4.2:** dos filas sin código "Pan de campo" y "pan de campo" | Las dos `ROW_DUPLICATE_IN_FILE`. |
| 32 | **H-83 a, encargado:** el ejemplo de 13.2 lo confirma el encargado con margen 35 para "Quesos" | `201`; el `CATEGORY_CREATE` tiene el `userId` del encargado y margen 35,00. |
| 33 | **H-83 a, margen inválido o de más:** `marginPercent` `"-5"` / `"10.555"`; o un margen para "Lácteos" que no es nueva | `400 VALIDATION_ERROR` / `422 IMPORT_NEW_CATEGORY_MARGINS_MISMATCH` con `unexpected: ["Lácteos"]`. |
| 34 | **H-83 a, reintento:** después del `201` del ejemplo, repetir con el mismo `clientRequestId` y margen 40 para "Quesos" | `409 IMPORT_REQUEST_ID_REUSED`; "Quesos" sigue con 35,00. Con margen 35 → `200`, `isReplay: true`. |
| 35 | **Ya a pérdida, solo nombre** (4.3): en el seed, producto 12 con precio **900** (final 968,00). Planilla con una fila: el producto 12 con nombre "Coca-Cola 500ml" y el resto igual | `UPDATE` (nombre), `WARN_ALREADY_BELOW_COST`, **sin** `WARN_BELOW_COST`, `isBelowCost: false`, `belowCostRowNumbers = []`. Confirmar **sin** `confirmBelowCost` → `201`; `belowCostProductIds = []` en la auditoría. |
| 36 | Igual que 35 pero la fila trae todo igual al catálogo | `UNCHANGED` con `WARN_ALREADY_BELOW_COST`; confirmar → `422 IMPORT_NOTHING_TO_DO`. |
| 37 | Igual que 35, el **dueño** con "45" en la columna I (solo cambia el margen) | `UPDATE` con `PriceChange` `IMPORT` (margen); `WARN_ALREADY_BELOW_COST`; sin `confirmBelowCost` → `201` (cambiar solo el margen no pide confirmación, `productos-stock.md` 7.4). |
| 38 | Igual que 35 pero con IVA **27** (costo final 968,00 → 1.016,00; precio 900) | `UPDATE`, `WARN_BELOW_COST`, `isBelowCost: true`, `belowCostRowNumbers = [2]`; sin `confirmBelowCost` → `422 PRICE_BELOW_COST` con `rowNumber: 2`; con `true` → `201`. Lo mismo con precio **920** e IVA 21 (sube, pero sigue a pérdida). |

e2e: descargar la plantilla, subir la planilla 13.2 (archivo de prueba en `e2e/fixtures/`), ver el resumen, escribir el margen de "Quesos", tildar la confirmación de pérdida, importar y ver el resultado; buscar "Queso cremoso" en el mostrador. Segundo e2e: subir la planilla del caso 23, ver "1 producto baja de precio" y el filtro "Bajan de precio", importar sin casilla extra y ver "Importación" en el historial de precios del producto.

## 14. Frenar y preguntar (etapa 8) — resueltos por el dueño (2026-12-06)

El dueño aceptó todas las recomendaciones (`requisitos.md` 7.12, `relevamiento.md` "Etapa 8"). La tabla conserva las opciones como registro.

| H | Pregunta | Opciones | Decisión | Dónde quedó |
|---|---|---|---|---|
| H-82 | ¿Qué cambia la planilla en un producto que **ya existe**? H-14 dice "se actualiza", pero no qué. Con la planilla se pueden **bajar** precios de muchos productos a la vez (las bajas masivas por % quedaron afuera, PA-23). | a) Todo lo que traiga la planilla menos el stock: nombre, categoría, unidad, IVA, costo, precio, mínimo y bulto (margen solo el dueño); cada cambio de costo o precio queda en el historial como "Importación". b) Solo datos generales; costos y precios de los existentes no se tocan. c) Como a), pero los precios solo si **suben**. | **a)**. Las bajas de precio quedan a la vista en la vista previa (aviso, contador y filtro), **sin** confirmación aparte; la de venta a pérdida sigue igual. | 3.2, 4.3, 4.5, 5, 8.1 paso 11, 9, 10.2, 11, 12, 13.3 casos 23 a 27 |
| H-83 | Toda categoría necesita un margen (PRE-02). Si la planilla trae una **categoría nueva**, ¿qué margen lleva? | a) En la vista previa se escribe el margen de cada categoría nueva (también el encargado: es el margen inicial, H-23). b) Un solo margen para todas las nuevas. c) Una columna "Margen de la categoría" en la planilla. | **a)**. Viaja en `newCategoryMargins`, fuera de la huella (no cambia ningún resultado de fila), se valida contra la lista recalculada y queda en la auditoría y en el reintento. | 2, 4.4, 5, 8.1 pasos 2, 6 y 9, 8.2, 9, 11, 12, 13.3 casos 1, 32 a 34 |
| H-84 | Filas **sin código de barras** (fiambres, pan, sueltos): ¿cómo se sabe si el producto ya existe? | a) Siempre es nuevo. b) Se busca por nombre igual (sin mayúsculas ni acentos) entre los productos sin código: uno → se actualiza; varios → error de esa fila; ninguno → se crea. c) Las filas sin código no se importan. | **b)**, con el nombre normalizado de 4.1 punto 3 (el mismo de la búsqueda de productos) y el aviso `WARN_SAME_NAME_WITH_BARCODE`. | 4.1, 4.2, 10.2, 11, 13.3 casos 7, 28 a 31 |
| H-85 | Si la planilla tiene **filas con errores**, ¿se importan las demás? | a) Sí: se importan las filas sin errores y las otras quedan listadas. b) No: hasta que se corrijan todas, no se importa nada. | **a)**. No existe `IMPORT_HAS_ERRORS`. | 4.3, 8.1 paso 7, 10.1, 12 |

**Decisiones prudentes, aceptadas por el dueño (2026-12-06):** la importación **no reactiva** productos, categorías ni subcategorías desactivados (4.1 punto 5, 4.4); un producto **repetido en la planilla** es error en **todas** esas filas (4.2); una **celda vacía nunca borra** un valor (3.2).

**Ya definido por documentos aprobados (no se preguntó):** importan encargado y dueño (H-14 a); se crean las categorías y subcategorías que falten (H-14 a); vista previa obligatoria con errores (H-14 a); el stock de los existentes se ignora (2026-11-18); stock inicial de los nuevos como "carga inicial" (STK-09); también desde afuera (etapa 1); margen propio solo el dueño (H-05); margen inicial de una categoría nueva lo pone quien la crea (H-23); venta a pérdida con confirmación (cierre de la etapa 2); `PriceChange` con origen `IMPORT` (modelo 2.9).

## 15. Notas para los demás agentes

- **base-datos:** sin tablas ni columnas nuevas. Verificar que el índice `(action, created_at)` de `audit_logs` alcanza para buscar `PRODUCT_IMPORT` por `clientRequestId` (son pocas filas). Seed de test con el catálogo de 13.1. Confirmar que `price_changes` acepta `source = 'IMPORT'` con `purchase_id` y `bulk_price_update_id` en `NULL` (doble implicancia de la etapa 6). **No** hace falta un índice por nombre normalizado: la búsqueda de H-84 b se hace en la API (4.1 punto 3).
- **backend:** esquemas de la sección 5 en `shared/imports/`; `read-excel-file` a `dependencies` con versión exacta (ADR 006 punto 12); lectura en `worker_thread` con límites; `spreadsheetNumberToDecimalString` y `normalizeImportProductName` (4.1 punto 3) en un solo lugar cada una, con test; la búsqueda y las acciones de la sección 4 (incluidos `WARN_PRICE_DOWN` y `WARN_SAME_NAME_WITH_BARCODE`) en **una** función que usan la vista previa y la confirmación (como `calculateBulkPriceItem`); `PriceChange` `IMPORT` según 4.5; reintento que compara también los márgenes (8.1 paso 2); rutas `body: 'multipart'` con `busboy` (como los adjuntos); el `PRICE_BELOW_COST` con `rowNumber`; auditoría de la sección 11. Plantilla con `write-excel-file`. **Ajuste 2026-12-10:** venta a pérdida en `UPDATE` solo si cambia precio, costo o IVA, y `WARN_ALREADY_BELOW_COST` (4.3); mensaje de `IMPORT_FILE_TYPE_NOT_ALLOWED` que cubre `.xls` y contraseña (10.1).
- **frontend:** sección 12 (línea y filtro de bajas de precio, márgenes de categorías nuevas con su ayuda para el encargado, "encontrado por nombre"). El archivo elegido queda en memoria para la confirmación y para pedir otra vista previa después de un `409`. Mensajes por `code` (10). En el historial de precios, el origen `IMPORT` se muestra "Importación" (`precios.md` 14).
- **qa:** sección 13 completa (la planilla de 13.2 se arma en el test con `write-excel-file` y se guarda también como archivo para el e2e); "la vista previa no cambia nada"; los casos 23 a 34 de las decisiones del dueño (H-82 a H-85).
- **documentacion:** guía del manual "Importar productos desde Excel" (plantilla, columnas, qué cambia en un producto que ya existe y que el stock no cambia, que las bajas de precio se ven antes de importar, productos sin código buscados por nombre, margen de las categorías nuevas, que las filas con error no se importan y se corrigen volviendo a importar, errores comunes: puntos de miles, códigos como número, títulos cambiados).
