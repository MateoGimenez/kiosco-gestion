# API — Reportes y exportación a Excel

> Etapa 7, tarea 1. Requisitos: **REP-01 a REP-09**, **NF-07** (formato es-AR); reglas 1 a 4 de reportes (`requisitos.md` 4.8); PA-03 (quién ve costos), PA-10, PA-13, PA-31 (recargo aparte), PA-32 (día de trabajo con hora de corte), PA-34 ("sin movimiento"); H-09 a ("Varios" aparte), H-17 a (stock a costo neto); regla 4 de ventas y D5 (costo congelado en cada línea), D8 (la categoría sale de la subcategoría actual).
> Base: contrato común (`docs/api/README.md`), ADR 002 (dinero, redondeos, día de trabajo, formato), ADR 003 (**los reportes sí se ven desde afuera**, punto 6) y **ADR 008** (consultas en vivo, librería de Excel, dinero en celdas, inyección de fórmulas, límites).
> Modelo: solo lectura de `Sale`, `SaleItem`, `SalePayment`, `PaymentMethod`, `CashSession`, `CashSessionNote`, `Product`, `Subcategory`, `Category`, `Supplier`, `SupplierAccountEntry`, `Setting` (`docs/modelo-datos.md`). Sin tablas nuevas; índices a confirmar por `base-datos` (sección 12).
> Reutiliza: `GET /api/stock/restock` (REP-07, `productos-stock.md` 8.3 con el filtro `supplierId` de `proveedores.md` 6.1) y la suma de saldos de `GET /api/suppliers` (`proveedores.md` 5.1).
> **H-77 a H-81 resueltos por el dueño (2026-12-02)**, aceptando todas las recomendaciones: H-77 b, H-78 b, H-79 c, H-80 a, H-81 a (sección 11, `requisitos.md` 7.11 y `relevamiento.md` "Etapa 7"). Ya están en este contrato. El **visor de auditoría solo para el dueño** no entra en esta etapa (decisión del mismo día): queda como deuda en `plan.md`, etapa 8.

## 1. Resumen de rutas

| Método y ruta | Reporte | Acceso | Roles |
|---|---|:---:|---|
| `GET /api/reports/sales` | **REP-01** Ventas por día de trabajo, turno, caja y medio de pago (recargo aparte) | `any` | OWNER, MANAGER |
| `GET /api/reports/top-products` | **REP-02** Más vendidos | `any` | OWNER, MANAGER |
| `GET /api/reports/idle-products` | **REP-02** Sin movimiento | `any` | OWNER, MANAGER |
| `GET /api/reports/profit` | **REP-03** Ganancia sobre el neto por período y categoría | `any` | **OWNER** |
| `GET /api/reports/stock-valuation` | **REP-04** Stock valorizado a costo neto | `any` | **OWNER** |
| `GET /api/reports/cash-differences` | **REP-05** Diferencias de caja por turno y empleado | `any` | OWNER, MANAGER |
| `GET /api/reports/supplier-debt` | **REP-06** Deuda con proveedores | `any` | OWNER, MANAGER |
| `GET /api/stock/restock` | **REP-07** Para reponer (**ya existe**, sin cambios) | `any` | OWNER, MANAGER |
| `GET /api/reports/miscellaneous-sales` | **REP-08** Ventas de "Varios" | `any` | OWNER, MANAGER |
| `GET /api/reports/<reporte>/export` | **REP-09** El mismo reporte en `.xlsx` (sección 6), para los 9 de arriba (`<reporte>` = `sales`, `top-products`, `idle-products`, `profit`, `stock-valuation`, `cash-differences`, `supplier-debt`, `restock`, `miscellaneous-sales`) | `any` | Los mismos del reporte |

- Todas piden sesión. Son todas `GET`: no cambian datos (README 1.1, no piden `X-Kiosco` ni `Origin`).
- **EMPLOYEE → `403 FORBIDDEN` en todas** (matriz: "Ver reportes de ventas" ❌). **MANAGER → `403 FORBIDDEN`** en ganancia y stock valorizado, también al exportarlos (matriz y PA-03).
- **Todas son `access: 'any'`:** el dueño y el encargado ven reportes desde afuera (ADR 003 punto 6; NF-14: "los reportes del día se pueden revisar mientras el kiosco está abierto").
- **Un endpoint por reporte** (no uno solo con un parámetro `type`): cada uno tiene su esquema Zod de query y de respuesta y su lista de roles, sin `if` por tipo. La exportación sí es un patrón común (`/export` detrás de cada uno) y usa **la misma función del servicio** que el JSON.
- **Orden de registro en Express:** no hay conflicto (no hay rutas `/:id` bajo `/api/reports`). `GET /api/reports/restock/export` es la única exportación sin ruta JSON hermana bajo `/api/reports`: usa el servicio de `GET /api/stock/restock`.

## 2. Reglas comunes

### 2.1 Rango de días de trabajo

- Los reportes **por período** (ventas, más vendidos, sin movimiento, ganancia, diferencias de caja, "Varios") piden **`from` y `to` obligatorios**, en `YYYY-MM-DD`, **por día de trabajo** y **ambos incluidos** (README 5). Sin alguno → `400`. `from` posterior a `to` → `400` (`path: ['to']`).
- **Día de trabajo:** se filtra por la columna guardada `businessDate` (`Sale.businessDate`, `CashSession.businessDate`), **nunca** recalculándolo desde `createdAt`. Con corte 06:00, una venta del martes a las 02:30 está guardada con el lunes y aparece en el lunes (PA-32, ADR 002 punto 7). Si el dueño cambia la hora de corte, los reportes de días pasados **no se mueven** (modelo 1.5).
- **Largo máximo del rango:** `to − from + 1 ≤ MAX_REPORT_RANGE_DAYS` = **366** días de trabajo (**H-81 a**: hasta un año; para más, se pide año por año). Si no → `400` (`path: ['to']`, mensaje "El rango puede ser de hasta 366 días. Elegí fechas más cercanas o exportá por partes."). Es un control del esquema compartido: la pantalla lo frena antes de pedir.
- `to` puede ser hoy o un día futuro (no hay datos, no es error). La pantalla propone por defecto `from = to = currentBusinessDate` (de `GET /api/cash-sessions/current`, `caja.md` 3).
- Los reportes **"foto"** (stock valorizado, para reponer, deuda con proveedores) **no** tienen rango (**H-78 b**). Stock valorizado y para reponer muestran **solo el estado de ahora** (para guardar una foto se exporta a Excel, que dice fecha y hora). La deuda con proveedores muestra **hoy o "a una fecha"**: acepta una fecha de corte opcional `asOf` (5.7).

### 2.2 Qué ventas cuentan

- **Solo ventas `COMPLETED`.** Las **anuladas no suman** en ventas, más vendidos, ganancia ni "Varios" (regla 1 de reportes); donde tiene sentido se muestran **aparte** (cantidad e importe), sin sumar. Una venta anulada **sí** cuenta en el arqueo de su caja (su devolución es una salida de la caja abierta al anular, `caja.md` 9.1): por eso el reporte de diferencias de caja no las saca (usa lo guardado al cerrar).
- **"Varios"** (`Product.isMiscellaneous`): no tiene costo ni stock (H-09 a). Se muestra **aparte** en más vendidos y en ganancia (no entra en el ranking ni en la ganancia), tiene su propio reporte (REP-08) y nunca aparece en sin movimiento, stock valorizado ni para reponer.
- **Importes que se usan** (todos guardados en la venta, nunca recalculados con precios de hoy):
  - **Vendido (sin recargo)** = `Sale.subtotal − Sale.discountAmount` (= `amountDue` = Σ `SalePayment.amount`).
  - **Recargo** = `Sale.surchargeAmount`, **siempre aparte** (PA-31).
  - **Cobrado** = `Sale.total` = vendido + recargo.
  - **Importe de un producto** = Σ `SaleItem.lineTotal` (con IVA, **después** del descuento repartido, sin recargo). Σ `lineTotal` de todas las líneas de una venta = su `amountDue` (D6).
  - **Venta neta** de una línea = `SaleItem.lineNetTotal` (sin IVA, después del descuento).
  - **Costo** de una línea = `quantity × unitNetCost` **congelado al vender** (regla 4 de ventas, D5): **no** se usa el costo actual del producto.
- **Categoría y subcategoría** de una venta = las **actuales** del producto (D8, aprobado: "si se cambia un producto de categoría, los reportes viejos lo muestran en la nueva"). El **nombre** que se muestra es el actual del producto (se agrupa por `productId`); el nombre al vender sigue en el detalle de cada venta.

### 2.3 Forma de las respuestas

- Cada respuesta trae **`meta`** (`ReportMeta`, sección 4) con el rango, la fecha de corte, cuándo se generó y la hora de corte actual.
- **Totales:** siempre del **rango completo** (y de los filtros), **nunca de la página**. Los resúmenes (`byDay`, `byShift`, `byCategory`…) son listas cortas sin paginar. Las listas largas (por producto, por caja, por línea de "Varios") están **paginadas** como el README 5 (`page`, `pageSize` hasta 200) y traen además sus totales.
- Dinero, cantidades y porcentajes como **string** (README 3). Importes con signo (`SignedMoney`) solo donde se dice.
- **Consistencia:** todo lo de una respuesta sale de **una transacción de solo lectura** (ADR 008 punto 1): los totales siempre cuadran con las listas de la misma respuesta.
- **Visibilidad:** ningún reporte que ve el encargado tiene campos de costo, ganancia ni valor de stock: el campo **no existe** en su esquema (como `productos-stock.md` 2.3 punto 3). Ganancia y stock valorizado son rutas aparte, solo del dueño.

## 3. Visibilidad por rol

| Reporte | EMPLOYEE | MANAGER | OWNER | Origen |
|---|:---:|:---:|:---:|---|
| Ventas (REP-01) | ❌ `403` | ✅ | ✅ | REP-01, matriz "Ver reportes de ventas" |
| Más vendidos y sin movimiento (REP-02) | ❌ `403` | ✅ | ✅ | REP-02 |
| **Ganancia** (REP-03) | ❌ `403` | ❌ `403` | ✅ | REP-03, matriz "costos, ganancia y stock valorizado", PA-03 |
| **Stock valorizado** (REP-04) | ❌ `403` | ❌ `403` | ✅ | REP-04, matriz, PA-03 |
| Diferencias de caja (REP-05) | ❌ `403` | ✅ | ✅ | REP-05, matriz "Ver la diferencia del arqueo", CAJ-05 |
| Deuda con proveedores (REP-06) | ❌ `403` | ✅ | ✅ | REP-06 |
| Para reponer (REP-07) | ❌ `403` | ✅ | ✅ | REP-07 (ruta existente) |
| Ventas de "Varios" (REP-08) | ❌ `403` | ✅ | ✅ | REP-08 |
| Exportar (REP-09) | ❌ `403` | Los mismos que ve | Todos | REP-09 "según el reporte" |

**Test obligatorio (qa):** con sesión de encargado, ninguna respuesta JSON de las rutas que puede pedir contiene las claves `netCost`, `netCostPrice`, `unitNetCost`, `unitCost`, `costPrice`, `profit`, `markupPercent` ni `value` (búsqueda recursiva), y ningún `.xlsx` que puede bajar tiene columnas "Costo", "Ganancia" ni "Valor".

## 4. Esquemas comunes (Zod en `@kiosco/shared`, carpeta nueva `reports/`)

Queries **estrictas** (parámetro desconocido → `400`); respuestas sin `strict` (README 3). `Money`, `SignedMoney`, `Quantity`, `SignedQuantity`, `Percent`, `UserRef`, `Shift` y `PaymentMethodKind` como en los otros contratos. `DateOnlySchema`, `QueryIdSchema`, `QueryBooleanSchema` y `PaginationQueryShape` ya están en `shared/common`.

```ts
// --- Constantes ---
REPORT_KINDS = ['sales', 'top-products', 'idle-products', 'profit', 'stock-valuation',
                'cash-differences', 'supplier-debt', 'restock', 'miscellaneous-sales'] as const
ReportKind = typeof REPORT_KINDS[number]
MAX_REPORT_RANGE_DAYS = 366           // H-81 a: hasta un año de días de trabajo
REPORT_EXPORT_MAX_ROWS = 20000        // filas de datos por archivo, sumando todas las hojas (ADR 008 punto 6)

// --- Rango (se mezcla en las queries de los reportes por período) ---
ReportRangeShape = {
  from: DateOnly;                     // obligatorio, día de trabajo
  to: DateOnly;                       // obligatorio, día de trabajo; from <= to; días <= MAX_REPORT_RANGE_DAYS
}
// El refine del rango va en cada query (path ['to']). Función: reportRangeDays(from, to): number (incluye los dos extremos)

SignedPercent = string                // "35.94", "-17.36" (markup de una venta a pérdida)

ReportMetaSchema = {
  report: ReportKind;
  from: string | null;                // YYYY-MM-DD; null en los reportes "foto"
  to: string | null;
  asOf: string | null;                // solo supplier-debt: fecha de corte usada (YYYY-MM-DD; hoy si no se mandó, H-78 b); null en los demás
  generatedAt: string;                // ISO UTC, cuándo se armó la respuesta
  currentBusinessDate: string;        // día de trabajo de "ahora" (como caja.md 3)
  businessDayCutoff: string;          // "HH:MM" actual. Informativo: los registros viejos conservan su día
}

CashSessionRef = {                    // caja de un reporte (solo OWNER y MANAGER la ven)
  id: number; shift: Shift; businessDate: string; status: 'OPEN' | 'CLOSED';
  openedAt: string; openedBy: UserRef; closedAt: string | null; closedBy: UserRef | null;
}
ProductRef = { id: number; name: string; barcode: string | null; saleUnit: SaleUnit; isActive: boolean }
```

Funciones nuevas de `shared` (nombres propuestos; quien las escribe puede ajustarlos avisando):

| Función | Qué hace |
|---|---|
| `reportRangeDays(from, to)` | Días de trabajo del rango, con los dos extremos (`2026-11-02`…`2026-11-03` → 2). |
| `lineProfit(lineNetTotal, quantity, unitNetCost)` | `R-1(lineNetTotal − quantity × unitNetCost)`. La misma que usa hoy `sales.mapper.ts` (se muda a `shared` y el mapper la importa). |
| `markupPercent(profit, netCost)` | `R-1(profit ÷ netCost × 100)` como string con 2 decimales; `null` si `netCost` es 0. Es el "margen sobre el costo", el mismo concepto que el margen de los productos (glosario de `requisitos.md`). |
| `stockValue(quantity, netCostPrice)` | `R-1(quantity × netCostPrice)`. |
| `sanitizeSpreadsheetText(text)` | Neutraliza un texto para una celda de Excel (ADR 008 punto 5). |
| `reportFileName(kind, { from, to } \| { asOf })` | Nombre del archivo (6.6). |
| `toBuenosAiresWallClock(instant)` | `{ year, month, day, hour, minute }` en hora de Buenos Aires (con `Intl`, como `getBusinessDate`). La usan el Excel y `formatDateTime`, que hoy vive en `apps/web/src/lib/format.ts` y se muda a `shared` (ADR 002 punto 8 ya la ubicaba ahí). |

## 5. Los reportes

### 5.1 `GET /api/reports/sales` — Ventas por día de trabajo, turno, caja y medio de pago (REP-01)

- **Roles:** OWNER, MANAGER. **Query:** `SalesReportQuerySchema`. **Sin paginar** (listas cortas: como mucho 366 días, unas 1.100 cajas por año y 5 medios de pago).
- **Qué cuenta:** ventas `COMPLETED` con `businessDate` en el rango (2.2). Con `shift`, solo las de cajas de ese turno.
- **El recargo va aparte** (PA-31): cada fila muestra lo **vendido sin recargo**, el **recargo** y lo **cobrado**.
- **Orden:** `byDay` por fecha ascendente (solo días con ventas); `byShift` siempre los tres turnos en orden Mañana, Tarde, Noche (con ceros si no hubo); `byCashSession` por `openedAt` ascendente; `byPaymentMethod` los **5 medios** por `sortOrder` (con ceros si no se usaron; también los desactivados, que pueden tener ventas viejas).
- **Cuadres que tienen que dar (test):** Σ `byDay` = Σ `byShift` = Σ `byCashSession` = `totals` (en cada importe y en `salesCount`); Σ `byPaymentMethod.amount` = `totals.amountDue`; Σ `byPaymentMethod.surchargeAmount` = `totals.surchargeAmount`; Σ `byPaymentMethod.chargedAmount` = `totals.total`.
- **Una caja puede quedar "partida" entre días:** `byDay` usa el día de cada **venta**, `byCashSession` agrupa por caja y muestra el día de la **caja** (el de su apertura). Una caja que quedó abierta de un día para otro (H-49 a) aparece entera en `byCashSession` si alguna de sus ventas cae en el rango, pero con solo las ventas del rango.

```ts
SalesReportQuerySchema = { from; to; shift?: Shift }   // + refine del rango

SalesAmounts = {
  salesCount: number;
  subtotal: Money;          // Σ Sale.subtotal
  discountAmount: Money;    // Σ Sale.discountAmount
  amountDue: Money;         // vendido sin recargo = subtotal − descuento
  surchargeAmount: Money;   // recargo de crédito, APARTE (PA-31)
  total: Money;             // cobrado = amountDue + surchargeAmount
}

SalesReportResponseSchema = {
  meta: ReportMeta;
  totals: SalesAmounts;
  voided: { salesCount: number; total: Money };          // anuladas del rango (por su businessDate): NO suman
  byDay: (SalesAmounts & { businessDate: string })[];
  byShift: (SalesAmounts & { shift: Shift })[];
  byCashSession: (SalesAmounts & { cashSession: CashSessionRef })[];
  byPaymentMethod: {
    paymentMethod: { id: number; kind: PaymentMethodKind; name: string };
    paymentCount: number;
    amount: Money;            // Σ SalePayment.amount (sin recargo)
    surchargeAmount: Money;   // Σ SalePayment.surchargeAmount (solo crédito)
    chargedAmount: Money;     // amount + surchargeAmount: lo que entró por ese medio (posnet, H-13)
  }[];
}
```

### 5.2 `GET /api/reports/top-products` — Más vendidos (REP-02)

- **Roles:** OWNER, MANAGER. **Query:** `TopProductsQuerySchema`. **Paginada** (todos los productos vendidos en el rango, el más vendido primero).
- **Qué cuenta:** líneas de ventas `COMPLETED` del rango, **sin "Varios"** (aparte en `miscellaneous`). Se agrupa por producto.
- **Columnas:** cantidad vendida (Σ `quantity`, en su unidad: unidades o kg), importe (Σ `lineTotal`), en cuántas ventas apareció y el puesto (`rank`).
- **Orden** (**H-79 c**: las dos columnas, cantidad e importe; ordenado por importe, con opción de ordenar por cantidad): `sortBy=amount` (por defecto) = importe descendente; `sortBy=quantity` = cantidad descendente. Empates: el otro criterio, después nombre y `id`. `rank` es la posición en **toda** la lista con ese orden (no en la página). Las cantidades **no se suman** en el total (mezclan unidades y kg).
- **Filtros:** `categoryId`, `subcategoryId` (se combinan con "y": una subcategoría de otra categoría da una lista vacía, como cualquier filtro, sección 8).

```ts
TopProductsQuerySchema = {
  from; to;
  categoryId?: number; subcategoryId?: number;
  sortBy?: 'amount' | 'quantity';     // default 'amount' (H-79 c)
  page?; pageSize?;
}
TopProductItemSchema = {
  rank: number;
  product: ProductRef;                // nombre ACTUAL (2.2)
  categoryName: string; subcategoryName: string;
  quantity: Quantity;                 // Σ quantity (UNIT: entero; KG: kg)
  amount: Money;                      // Σ lineTotal: con IVA, después del descuento, sin recargo
  salesCount: number;                 // ventas distintas en las que aparece
}
TopProductsResponseSchema = Paginated<TopProductItem> & {
  meta: ReportMeta;
  totals: { productCount: number; amount: Money };        // de TODOS los productos del filtro, sin "Varios"
  miscellaneous: { lineCount: number; amount: Money };     // "Varios" del rango, aparte (H-09 a). No depende de categoryId
}
```

### 5.3 `GET /api/reports/idle-products` — Sin movimiento (REP-02, PA-34)

- **Roles:** OWNER, MANAGER. **Query:** `IdleProductsQuerySchema`. **Paginada.**
- **Qué lista** (PA-34: "sin ventas en el rango del filtro de fechas, sin configuración extra"): productos que **no aparecen en ninguna línea de una venta `COMPLETED`** con `businessDate` en el rango. Un producto que solo se vendió en ventas **anuladas** cuenta como sin movimiento. Nunca "Varios".
- **Activos y desactivados:** por defecto solo **activos** (`includeInactive=false`); con `includeInactive=true` se suman los desactivados (marcados con `isActive: false`). Es un filtro de la pantalla, no una regla: la lista completa siempre se puede pedir.
- **Columnas:** producto, categoría, subcategoría, proveedor habitual, stock actual (puede ser negativo), **última venta** (`lastSoldDate`: el último `businessDate` de una venta `COMPLETED` con ese producto, de **cualquier** fecha anterior; `null` = nunca se vendió) y fecha de alta (para ver si es nuevo).
- **Orden:** `lastSoldDate` ascendente con los `null` primero (los que nunca se vendieron arriba), después nombre e `id`.
- **Filtros:** `categoryId`, `subcategoryId` (como 5.2), `supplierId` (proveedor habitual).

```ts
IdleProductsQuerySchema = {
  from; to;
  categoryId?: number; subcategoryId?: number; supplierId?: number;
  includeInactive?: 'true' | 'false';  // default false
  page?; pageSize?;
}
IdleProductItemSchema = {
  product: ProductRef;
  categoryName: string; subcategoryName: string;
  defaultSupplier: { id: number; name: string } | null;
  stockQuantity: SignedQuantity;
  lastSoldDate: string | null;          // YYYY-MM-DD (día de trabajo)
  createdAt: string;                    // ISO UTC
}
IdleProductsResponseSchema = Paginated<IdleProductItem> & { meta: ReportMeta }
```

### 5.4 `GET /api/reports/profit` — Ganancia sobre el neto (REP-03) — **solo dueño**

- **Roles:** **OWNER**. MANAGER y EMPLOYEE → `403 FORBIDDEN`. **Query:** `ProfitReportQuerySchema`. Sin paginar.
- **Qué cuenta:** líneas de ventas `COMPLETED` del rango, **sin "Varios"**.
- **Cálculo (regla 2 de reportes, PA-13, PA-31):** por línea, `profit = lineProfit(lineNetTotal, quantity, unitNetCost)` con el **costo congelado al vender** (D5). Se suman las ganancias **ya redondeadas de cada línea** (no se redondea la suma), así el total coincide al centavo con la suma de los `grossProfit` del detalle de cada venta (`ventas.md` 4.3). **El recargo no entra** (se muestra aparte en `surchargeAmount`). El descuento ya está restado en `lineNetTotal`.
- **Margen sobre el costo:** `markupPercent(profit, netCost)`; `null` si el costo es 0.
- **Agrupaciones:** `byCategory` (con sus `subcategories`), ordenadas por ganancia descendente; `byPeriod` por **día de trabajo** (`groupBy=day`, por defecto) o por **mes** (`groupBy=month`, `"YYYY-MM"` del día de trabajo), ascendente, solo períodos con ventas.
- **Aparte, sin sumar a la ganancia:** `miscellaneous` (ventas de "Varios" del rango: H-09 a) y `surchargeAmount` (recargo del rango: PA-31). Estos dos son **del rango completo**, no dependen de `categoryId`.
- **Aviso, sí suma:** `withoutCost` = líneas de productos con `unitNetCost` 0 que **no** son "Varios" (por ejemplo, un producto que se vendió antes de cargarle el costo). Su ganancia es toda su venta neta: entran igual que en el detalle de la venta (donde `lineProfit` solo es `null` en "Varios"), pero la pantalla avisa "N líneas sin costo cargado ($ X de venta neta): la ganancia está inflada en esa parte".
- **Filtro:** `categoryId` (solo esa categoría en `totals`, `byCategory`, `byPeriod` y `withoutCost`).

```ts
ProfitReportQuerySchema = { from; to; groupBy?: 'day' | 'month'; categoryId?: number }

ProfitAmounts = {
  lineCount: number;
  netSales: Money;                    // Σ lineNetTotal (sin IVA, después del descuento)
  netCost: Money;                     // Σ R-1(quantity × unitNetCost) congelado
  profit: SignedMoney;                // Σ lineProfit (puede ser negativo: ventas a pérdida)
  markupPercent: SignedPercent | null;// profit ÷ netCost × 100; null si netCost = 0
}
ProfitReportResponseSchema = {
  meta: ReportMeta;
  totals: ProfitAmounts;
  byCategory: (ProfitAmounts & {
    category: { id: number; name: string };
    subcategories: (ProfitAmounts & { subcategory: { id: number; name: string } })[];
  })[];
  byPeriod: (ProfitAmounts & { period: string })[];        // "YYYY-MM-DD" o "YYYY-MM"
  miscellaneous: { lineCount: number; amount: Money; netSales: Money };  // "Varios": Σ lineTotal y Σ lineNetTotal. NO suma
  surchargeAmount: Money;                                   // recargo del rango. NO suma (PA-31)
  withoutCost: { lineCount: number; netSales: Money };      // SÍ suma; aviso
}
```

Nota: `netCost` de cada línea se redondea a centavos antes de sumar (`R-1(quantity × unitNetCost)`), así `netSales − netCost = profit` también cuadra al centavo en cada fila y en el total.

### 5.5 `GET /api/reports/stock-valuation` — Stock valorizado a costo neto (REP-04) — **solo dueño**

- **Roles:** **OWNER**. MANAGER y EMPLOYEE → `403 FORBIDDEN`. **Query:** `StockValuationQuerySchema`. **Paginada** (un producto por fila) con totales y resumen por categoría.
- **Solo foto de ahora** (**H-78 b**: no se pide a una fecha pasada): stock actual (`Product.stockQuantity`) × **costo neto actual** (`Product.netCostPrice`, H-17 a: "costo actual", neto como la ganancia). Sin filtro de fechas.
- **Qué entra:** productos con **stock mayor que 0**, que no son "Varios". **Activos y desactivados** (REP-04 dice "stock × costo actual" sin excluir ninguno, y H-31 a permite desactivar con stock): los desactivados se marcan con `isActive: false` y tienen su subtotal aparte (`inactiveValue`), que **sí** suma al total.
- **Negativos aparte y sin restar** (REP-04): los de stock negativo **no** entran en la lista ni en el total; solo se informa cuántos hay (`negative.productCount`) y la pantalla lleva a la lista de stock negativo que ya existe (`GET /api/stock/negative`, `productos-stock.md` 8.4). En el Excel van en una hoja aparte (6.4).
- **Sin costo:** un producto con stock > 0 y costo 0 entra con valor 0 y `hasNoCost: true`; `withoutCost.productCount` los cuenta, para que el dueño sepa que el total le queda corto.
- **Valor de cada producto:** `stockValue(stockQuantity, netCostPrice)` (R-1); el total es la suma de los valores ya redondeados.
- **Orden:** valor descendente, después nombre e `id`. **Filtros:** `categoryId`, `search` (nombre o código, como `productos-stock.md` 6.2).

```ts
StockValuationQuerySchema = { categoryId?: number; search?: string; page?; pageSize? }
StockValuationItemSchema = {
  product: ProductRef;
  categoryName: string; subcategoryName: string;
  stockQuantity: Quantity;            // > 0
  netCostPrice: Money;                // costo neto actual
  value: Money;                       // R-1(stock × costo neto)
  hasNoCost: boolean;                 // netCostPrice = 0
}
StockValuationResponseSchema = Paginated<StockValuationItem> & {
  meta: ReportMeta;
  totals: { productCount: number; value: Money; activeValue: Money; inactiveValue: Money };
  byCategory: { category: { id: number; name: string }; productCount: number; value: Money }[];   // valor descendente
  withoutCost: { productCount: number };
  negative: { productCount: number };                     // aparte, NO restan
}
```

### 5.6 `GET /api/reports/cash-differences` — Diferencias de caja por turno y empleado (REP-05)

- **Roles:** OWNER, MANAGER. **Query:** `CashDifferencesQuerySchema`. **Paginada** (una fila por caja) con resúmenes.
- **Qué cuenta:** cajas **cerradas** (`status = CLOSED`) con `businessDate` (de la caja) en el rango. Las abiertas no tienen diferencia todavía y no aparecen. Los números son los **guardados al cerrar** (`expectedCash`, `countedCash`, `difference`, D9): no se recalcula nada.
- **Faltantes y sobrantes por separado:** cada resumen trae la suma de las diferencias negativas (`shortage`), la de las positivas (`surplus`) y el neto, para que un faltante y un sobrante no se "tapen" entre sí.
- **Por empleado** (**H-80 a**: la diferencia se le cuenta a quien abrió la caja): `byUser` agrupa por **quien abrió** la caja (`openedBy`), aunque la haya cerrado otra persona. En el detalle (cada fila de la lista, `cashSession.openedBy` y `cashSession.closedBy`) se ven **los dos nombres**. El filtro `userId` también es por quien abrió.
- **Diferencia de apertura** (decisión del dueño de la etapa 4): cada fila trae `openingDifference` (efectivo inicial − lo contado en el cierre anterior), informativa; **no** se suma a las diferencias de cierre.
- **Orden:** `openedAt` ascendente. **Filtros:** `shift`, `userId`, `onlyWithDifference=true` (solo `difference ≠ 0`; afecta la lista y los resúmenes).

```ts
CashDifferencesQuerySchema = {
  from; to;
  shift?: Shift;
  userId?: number;                     // quien ABRIÓ (H-80 a)
  onlyWithDifference?: 'true' | 'false';
  page?; pageSize?;
}
CashDifferenceItemSchema = {
  cashSession: CashSessionRef;         // status siempre CLOSED
  openingCash: Money;
  expectedCash: SignedMoney;
  countedCash: Money;
  difference: SignedMoney;             // countedCash − expectedCash. Negativo = faltante
  openingDifference: SignedMoney | null;
  noteCount: number;
}
DifferenceSummary = {
  sessionCount: number;
  withDifferenceCount: number;         // difference ≠ 0
  shortage: SignedMoney;               // Σ de las negativas (≤ 0)
  surplus: Money;                      // Σ de las positivas
  net: SignedMoney;                    // shortage + surplus
}
CashDifferencesResponseSchema = Paginated<CashDifferenceItem> & {
  meta: ReportMeta;
  totals: DifferenceSummary;
  byShift: (DifferenceSummary & { shift: Shift })[];      // siempre los 3 turnos
  byUser: (DifferenceSummary & { user: UserRef })[];      // por quien abrió; net ascendente (el mayor faltante primero)
}
```

### 5.7 `GET /api/reports/supplier-debt` — Deuda con proveedores (REP-06)

- **Roles:** OWNER, MANAGER (REP-06). **Query:** `SupplierDebtQuerySchema`. **Sin paginar** (son decenas de proveedores).
- **Saldo** = Σ `SupplierAccountEntry.amount` (positivo = le debemos; negativo = saldo a favor del kiosco), con la misma consulta agrupada que `GET /api/suppliers` (`proveedores.md` 5.1), más el filtro de fecha de abajo.
- **Hoy o "a una fecha"** (**H-78 b**, por ejemplo, a fin de mes): `asOf` opcional, `YYYY-MM-DD`.
  - **Sin `asOf`:** se usa **hoy** (fecha calendario de Buenos Aires, la misma que usan los pagos y la cuenta corriente, H-61). Como ningún movimiento tiene fecha futura, da el saldo actual: el mismo de `GET /api/suppliers` y de la ficha.
  - **Con `asOf`:** se suman **todos** los movimientos de la cuenta corriente (de los 6 tipos: saldo inicial, compra, anulación de compra, pago, devolución y corrección, `proveedores.md` 7.1) con **`entryDate <= asOf`** (la fecha del movimiento, no la de carga: en una compra, la del comprobante; en una anulación, la de la anulación; en un pago, la que se eligió; `modelo-datos.md` 2.20). En SQL, `SUM(amount) … WHERE entry_date <= $asOf GROUP BY supplier_id`, con el índice `(supplierId, entryDate)` que ya existe.
  - **Coincide con la cuenta corriente:** el saldo de un proveedor a `asOf` es el `balanceAfter` del **último movimiento con `entryDate <= asOf`** en `GET /api/suppliers/:id/account` (`proveedores.md` 7.2: mismo orden cronológico `entryDate`, `id`), o sea, el `balanceAfter` de la **primera fila** (la más nueva) de esa ruta pidiendo `to=asOf` (ojo: el campo `balance` de esa ruta es siempre el saldo de hoy). Sin movimientos hasta `asOf`, el saldo es 0. Test obligatorio.
  - **Una compra anulada después de `asOf`** cuenta como deuda a esa fecha (su `PURCHASE_VOID` tiene la fecha de la anulación): a esa fecha se le debía.
  - **Se calcula con lo cargado hasta ahora:** si después se carga un movimiento con fecha pasada (se permite, H-61, H-62, H-67), el saldo a esa fecha cambia, igual que en un estado de cuenta. Por eso el encabezado del Excel dice también cuándo se generó (6.2, fila 4).
  - `asOf` posterior a hoy → `400` (`path: ['asOf']`, "La fecha no puede ser posterior a hoy").
- **Qué entra:** proveedores **activos y desactivados** con saldo a esa fecha distinto de 0 (un desactivado conserva su saldo, H-59 a). Con `includeZero=true`, también los de saldo 0 a esa fecha. `isActive` es el estado de **hoy** (no se guarda historia de activaciones).
- **Columnas:** proveedor (con `isActive` y el teléfono de WhatsApp, como en la ficha), saldo a esa fecha, fecha de la última compra y del último pago **hasta `asOf` incluido**: `lastPurchaseDate` = `entryDate` del último `PURCHASE` con `entryDate <= asOf` que **no estaba anulado a esa fecha** (sin `PURCHASE_VOID` con `entryDate <= asOf`); `lastPaymentDate` = `entryDate` del último `PAYMENT` con `entryDate <= asOf`.
- **Orden:** saldo descendente (el que más se le debe primero; los saldos a favor al final), después nombre. **Filtro:** `search` (nombre).

```ts
SupplierDebtQuerySchema = {
  asOf?: DateOnly;                    // H-78 b. Default: hoy (Buenos Aires). Futura → 400 (path ['asOf'])
  includeZero?: 'true' | 'false';     // default false
  search?: string;
}
SupplierDebtItemSchema = {
  supplier: { id: number; name: string; isActive: boolean; whatsappPhone: string | null };
  balance: SignedMoney;               // Σ amount con entryDate <= asOf
  lastPurchaseDate: string | null;    // último PURCHASE con entryDate <= asOf, no anulado a esa fecha
  lastPaymentDate: string | null;     // último PAYMENT con entryDate <= asOf
}
SupplierDebtResponseSchema = {
  meta: ReportMeta;                   // asOf = la fecha usada SIEMPRE (también sin asOf en la query: hoy)
  items: SupplierDebtItem[];
  totals: {
    supplierCount: number;
    owed: Money;                      // Σ saldos positivos: lo que el kiosco debe
    inFavor: SignedMoney;             // Σ saldos negativos (≤ 0): lo que le deben al kiosco
    net: SignedMoney;                 // owed + inFavor
  };
}
```

### 5.8 Para reponer (REP-07): se reutiliza `GET /api/stock/restock`

- **Sin ruta nueva para la pantalla:** el reporte usa `GET /api/stock/restock` tal como está (`productos-stock.md` 8.3, con `supplierId` de `proveedores.md` 6.1): productos activos, no "Varios", con `stockQuantity <= minStock` (PA-26, H-30 a), con lo que falta para el mínimo. No tiene costos.
- **Nuevo:** solo la exportación, `GET /api/reports/restock/export`, con **la misma query** (`StockListQuerySchema` sin `page`/`pageSize`) y el mismo servicio. Es **solo una foto de ahora** (H-78 b: sin fecha pasada).

### 5.9 `GET /api/reports/miscellaneous-sales` — Ventas de "Varios" (REP-08 y deuda B4)

- **Roles:** OWNER, MANAGER (REP-08). **Query:** `MiscSalesQuerySchema`. **Paginada** (una fila por línea de "Varios").
- **Qué lista:** cada línea de "Varios" de ventas `COMPLETED` del rango, con lo que pide REP-08: fecha y hora, precio, usuario (quien vendió) y descripción si la tiene. Las líneas de ventas anuladas no se listan; se informan aparte (`voided`).
- **Resumen por vendedor** (**H-77 b**, resuelve la deuda B4 de la etapa 3; dentro de este mismo reporte, sin pantalla nueva): `byUser` trae, por cada persona que vendió "Varios" en el rango (quien hizo la venta, `Sale.userId`), la **cantidad** de líneas de "Varios" (`lineCount`) y el **importe** (`amount` = Σ `lineTotal`, sin recargo, como `totals`). Sale de la misma consulta que la lista, agrupada por usuario.
  - Solo ventas `COMPLETED` (las anuladas van en `voided`, que no se reparte por persona). Solo aparecen personas con al menos una línea; incluye usuarios desactivados (vendieron en el rango).
  - **Orden:** importe descendente, después cantidad descendente, nombre e `id`. **Sin paginar** (son pocas personas) y siempre del **rango completo**, no de la página.
  - **Cuadre (test):** Σ `byUser.lineCount` = `totals.lineCount` y Σ `byUser.amount` = `totals.amount`.
  - El filtro `userId` deja una sola persona en la lista, en `totals` y en `byUser` (una fila, o ninguna si no vendió "Varios").
  - No incluye "qué parte de lo vendido por cada persona fue Varios" (%): era la opción c) de H-77, no elegida.
- **Orden de la lista:** `createdAt` ascendente.

```ts
MiscSalesQuerySchema = { from; to; userId?: number; page?; pageSize? }
MiscSaleItemSchema = {
  saleId: number; saleItemId: number;
  businessDate: string; createdAt: string;
  cashSession: { id: number; shift: Shift };
  user: UserRef;                       // quien vendió (Sale.userId)
  customDescription: string | null;    // "qué era" (H-09)
  quantity: Quantity;
  unitPrice: Money;                    // el precio escrito a mano
  lineSubtotal: Money;                 // R-2(cantidad × precio)
  discountAmount: Money;               // parte del descuento de la venta (D6)
  lineTotal: Money;                    // lo cobrado por esta línea, sin recargo
}
MiscSalesResponseSchema = Paginated<MiscSaleItem> & {
  meta: ReportMeta;
  totals: { lineCount: number; amount: Money };          // Σ lineTotal
  voided: { lineCount: number; amount: Money };          // de ventas anuladas: NO suman
  byUser: {                                               // H-77 b: resumen por vendedor, sin paginar
    user: UserRef;                                        // quien vendió (Sale.userId)
    lineCount: number;                                    // líneas de "Varios" de ventas COMPLETED del rango
    amount: Money;                                        // Σ lineTotal de esas líneas (sin recargo)
  }[];                                                    // importe desc, cantidad desc, nombre, id
}
```

## 6. Exportación a Excel (REP-09, NF-07; ADR 008)

### 6.1 Ruta

`GET /api/reports/<reporte>/export?<los mismos filtros>`

- **Roles:** los del reporte (3). **Acceso:** `any`.
- **Query:** el esquema del reporte **sin** `page` ni `pageSize` (`.omit()`; mandarlos → `400`). El orden (`sortBy`) se respeta.
- **Qué hace:** llama a **la misma función del servicio** que el JSON, pidiendo todas las filas (hasta el límite), y arma el archivo desde ese mismo resultado. Por eso los totales del Excel **son** los de la pantalla para los mismos datos.
- **Response 200:** el archivo, con:
  - `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
  - `Content-Disposition: attachment; filename="ventas-2026-11-02-al-2026-11-03.xlsx"` (6.6)
  - `Cache-Control: no-store` (como toda la API) y `X-Content-Type-Options: nosniff` (`helmet`).
- **Errores:** en **JSON** con el formato común (README 4), nunca un archivo a medias: `400`, `403 FORBIDDEN`, `422 REPORT_TOO_LARGE`, `503 SERVER_BUSY`, `503 REPORT_TIMEOUT` (sección 8).
- **Auditoría (decidida el 2026-12-02, recomendada por `seguridad`):** toda exportación deja una fila `REPORT_EXPORT` con el usuario, `details: { report, filters, rowCount }`, la puerta (`channel`) y la IP, después de generar el archivo. **Nunca** lleva importes ni contenido del archivo. Si escribir la fila falla, el archivo se entrega igual y el error va al log. Un 400, 403, 422 o 503 no deja fila. Se audita porque un Excel con ganancia o costos es información sensible que sale del sistema (y puede salir desde afuera). Ver un reporte en pantalla **no** se audita.

### 6.2 Estructura del archivo

Cada hoja tiene el mismo encabezado y después una tabla:

| Fila | Contenido |
|---|---|
| 1 | Nombre del negocio (`Setting.storeName`, CFG-05), en negrita |
| 2 | Título del reporte (por ejemplo, "Ventas por día de trabajo") |
| 3 | Rango: "Días de trabajo del 02/11/2026 al 03/11/2026 (cada día empieza a las 06:00)" · en stock valorizado y para reponer: "Situación al 30/11/2026 15:42" · en la deuda con proveedores, **siempre** la fecha usada (`meta.asOf`, H-78 b): "Saldos al 02/11/2026 (movimientos con fecha hasta ese día, incluido)" · y los filtros usados ("Turno: Mañana", "Categoría: Bebidas", "Ordenado por: Importe"…) |
| 4 | "Generado por Lucía Pérez el 30/11/2026 15:42" |
| 5 | (vacía) |
| 6 | Encabezados de las columnas, en negrita. Las filas 1 a 6 quedan **fijas** al bajar (`stickyRowsCount: 6`) |
| 7… | Datos, en el mismo orden que la pantalla |
| última | **Total**, en negrita, con los totales del servidor (nunca fórmulas, ADR 008 punto 3) |

- Nombres de las hojas en español, de hasta 31 caracteres y sin `[ ] : * ? / \` (los pone el código, no el usuario).
- Ancho de columnas fijo por columna (lo define backend), para que se lea sin acomodar.
- Sin fórmulas, sin imágenes, sin macros, sin enlaces.

### 6.3 Números, fechas y textos

Como dice el ADR 008 puntos 3 a 5, en resumen:
- Dinero, cantidades y porcentajes como **celdas numéricas** con formato es-AR (tabla del ADR 008 punto 4): lo cobrado a nivel venta sin centavos (`$ 11.154`), el resto con centavos (`$ 2.300,00`); cantidades por unidad sin decimales y por kg con 3; porcentajes como `35,94 %`.
- Días de trabajo como fecha `dd/mm/aaaa`; instantes como `dd/mm/aaaa hh:mm` en **hora de Buenos Aires**.
- **Todo texto** pasa por `sanitizeSpreadsheetText` (inyección de fórmulas, ADR 008 punto 5).
- Booleanos como texto "Sí" / "No" (por ejemplo, "Activo").

### 6.4 Hojas de cada reporte

| Reporte | Hojas (y columnas principales) |
|---|---|
| `sales` | **Resumen** (filas: Ventas, Subtotal, Descuentos, Vendido sin recargo, Recargo de crédito, Cobrado, Anuladas: cantidad e importe, "no suman") · **Por día** (Día de trabajo, Ventas, Vendido, Recargo, Cobrado) · **Por turno** · **Por caja** (Caja, Día, Turno, Abrió, Cerró, Ventas, Vendido, Recargo, Cobrado) · **Por medio de pago** (Medio, Pagos, Monto sin recargo, Recargo, Cobrado) |
| `top-products` | **Más vendidos** (Puesto, Producto, Código, Categoría, Subcategoría, Cantidad, Unidad, Importe, Ventas), en el orden pedido (`sortBy`, H-79 c; la fila 3 dice "Ordenado por: Importe" o "Cantidad") + fila "Varios (aparte)" debajo del total |
| `idle-products` | **Sin movimiento** (Producto, Código, Categoría, Subcategoría, Proveedor, Stock, Última venta, Alta, Activo) |
| `profit` | **Resumen** (Venta neta, Costo, Ganancia, Margen sobre costo; aparte: Recargo, "Varios", Líneas sin costo) · **Por categoría** (Categoría, Subcategoría, Líneas, Venta neta, Costo, Ganancia, Margen) · **Por día** o **Por mes** |
| `stock-valuation` | **Stock valorizado** (Producto, Código, Categoría, Subcategoría, Stock, Unidad, Costo neto, Valor, Activo, Sin costo) · **Por categoría** · **Stock negativo (no resta)** (Producto, Categoría, Stock, Costo neto) |
| `cash-differences` | **Cajas** (Caja, Día, Turno, Abrió, Cerró, Efectivo inicial, Esperado, Contado, Diferencia, Diferencia de apertura, Notas) · **Por turno** · **Por empleado** (Empleado, Cajas, Con diferencia, Faltantes, Sobrantes, Neto), con la aclaración "Según quién abrió la caja" (H-80 a) |
| `supplier-debt` | **Deuda** (Proveedor, Activo, Saldo, Última compra, Último pago) con filas de total "Le debemos", "Nos deben" y "Neto". Todo a la fecha `asOf` (H-78 b): la fila 3 dice "Saldos al …" y el archivo se llama con esa fecha (6.6) |
| `restock` | **Para reponer** (Producto, Código, Categoría, Subcategoría, Proveedor, Stock, Mínimo, Falta) |
| `miscellaneous-sales` | **Ventas de Varios** (Fecha y hora, Día de trabajo, Venta #, Turno, Vendió, Descripción, Cantidad, Precio, Descuento, Importe) · **Por vendedor** (H-77 b: Vendedor, Cantidad de Varios, Importe; mismo orden que `byUser`, con fila **Total** = la de la primera hoja) |

### 6.5 Límites

- **Rango:** el mismo del reporte: hasta 366 días de trabajo (2.1, H-81 a).
- **Filas:** hasta `REPORT_EXPORT_MAX_ROWS` (20.000) filas de datos sumando todas las hojas. Si se pasa → `422 REPORT_TOO_LARGE` con `details: { "maxRows": 20000 }`, sin generar nada. Con el volumen esperado solo pasa con "Varios" o "sin movimiento" de rangos largos.
- **Una exportación por vez** en todo el servidor; otra al mismo tiempo → `503 SERVER_BUSY` con `details: { "retryAfterSeconds": 5 }` y `Retry-After`.
- **Tiempo:** la consulta tiene 15 s como máximo (ADR 008 punto 1) → `503 REPORT_TIMEOUT`.

### 6.6 Nombre del archivo

`reportFileName` de `shared`. Solo letras minúsculas sin acentos, números y guiones (sin el nombre del negocio, que puede tener cualquier carácter):

| Reporte | Ejemplo |
|---|---|
| `sales` | `ventas-2026-11-02-al-2026-11-03.xlsx` (si `from = to`: `ventas-2026-11-02.xlsx`) |
| `top-products` | `mas-vendidos-2026-11-02-al-2026-11-03.xlsx` |
| `idle-products` | `sin-movimiento-2026-11-02-al-2026-11-03.xlsx` |
| `profit` | `ganancia-2026-11-02-al-2026-11-03.xlsx` |
| `stock-valuation` | `stock-valorizado-2026-11-30.xlsx` (fecha de hoy) |
| `cash-differences` | `diferencias-de-caja-2026-11-02-al-2026-11-03.xlsx` |
| `supplier-debt` | `deuda-proveedores-2026-11-30.xlsx` (la fecha usada, `meta.asOf`: la elegida o hoy) |
| `restock` | `para-reponer-2026-11-30.xlsx` |
| `miscellaneous-sales` | `ventas-varios-2026-11-02-al-2026-11-03.xlsx` |

## 7. Consultas pesadas y rapidez del mostrador

- **Una transacción de solo lectura por pedido**, con `statement_timeout` de 15 s (ADR 008 punto 1).
- **Consultas agregadas en SQL**, una por resumen (nunca una consulta por día, por caja o por producto). Paginación con `LIMIT/OFFSET` sobre la consulta agregada y el total con `count(*) OVER ()` o una consulta aparte.
- **Meta de rapidez** (para `base-datos` y `backend`): con un año de datos de prueba (180.000 ventas, 450.000 líneas, 2.000 productos, 1.100 cajas), cada reporte de **366 días** responde en **menos de 2 s** en la PC de desarrollo, y exportar 20.000 filas **no atrasa más de 300 ms** un paso de una venta (ADR 008 punto 6).
- El Excel se arma en memoria (con 20.000 filas son unos pocos MB) y se manda con `res.send(buffer)`.
- **Límite de pedidos a la vez**: como mucho **2 reportes JSON** corriendo al mismo tiempo en todo el servidor (más 1 exportación, que va aparte); si está lleno, `503 SERVER_BUSY` con `Retry-After: 5`. El pool de la base es de 10 conexiones, así que quedan 7 libres para el mostrador. El pedido inválido (400) no ocupa lugar.
- Fechas de reportes (`from`, `to`, `asOf`): año **2000 o posterior** (`400` si no).
- **No hay caché** de reportes (README 1.1: `no-store`): cada pedido calcula de nuevo. Con dos o tres usuarios no hace falta.

## 8. Errores

Comunes: `400 VALIDATION_ERROR` (falta `from`/`to`, fecha inválida, `from > to`, rango más largo que `MAX_REPORT_RANGE_DAYS`, `asOf` futura, parámetro desconocido, `page` en una exportación), `401`, `403 FORBIDDEN` (empleado en todas; encargado en ganancia y stock valorizado).

| HTTP | `code` | Mensaje sugerido | Dónde |
|---|---|---|---|
| 422 | `REPORT_TOO_LARGE` | El Excel tendría más de 20.000 filas. Elegí un rango más corto o más filtros. `details: { "maxRows": 20000 }` | 6 |
| 503 | `SERVER_BUSY` (ya existe, ADR 004) | Se está armando otro Excel. Probá de nuevo en unos segundos. `details: { "retryAfterSeconds": 5 }` | 6 |
| 503 | `REPORT_TIMEOUT` | El reporte tardó demasiado. Probá con un rango más corto. | Todas |

- Un `categoryId`, `subcategoryId`, `supplierId` o `userId` que no existe (o una subcategoría que no es de la categoría elegida) **no** es error: el reporte sale vacío (es un filtro, como en `GET /api/sales`). La pantalla solo ofrece las subcategorías de la categoría elegida.
- Códigos nuevos a `ERROR_CODES` en `shared`: `REPORT_TOO_LARGE`, `REPORT_TIMEOUT`. Acción de auditoría nueva (decidida el 2026-12-02): `REPORT_EXPORT`, en `AUDIT_ACTIONS` de `shared`.

## 9. Datos de ejemplo y resultados esperados (tests obligatorios de `qa`)

Todos los importes salen de las funciones de `shared` (ADR 002). Hora de corte **06:00**; Buenos Aires = UTC−3. Crédito con 10 % de recargo.

### 9.1 Catálogo

| Producto | Categoría › Subcategoría | Unidad | IVA | Costo neto | Precio | Stock hoy | Activo |
|---|---|---|---:|---:|---:|---:|:---:|
| Alfajor triple | Golosinas › Alfajores | UNIT | 21 % | 700,00 | 1.210 | 10 | ✅ |
| Gaseosa 500 ml | Bebidas › Gaseosas | UNIT | 21 % | 1.500,00 | 2.420 | 3 | ✅ |
| Queso de máquina por kg | Almacén › Fiambres | KG | 10,5 % | 4.000,00 | 6.630 | 2,350 | ✅ |
| Chicle menta | Golosinas › Chicles | UNIT | 21 % | 100,00 | 300 | **−4** | ✅ |
| Galletitas | Almacén › Galletitas | UNIT | 21 % | **0,00** | 900 | 6 | ✅ |
| Jugo viejo | Bebidas › Jugos | UNIT | 21 % | 300,00 | 800 | 5 | ❌ |
| Varios | Varios › Varios | — | 21 % | 0,00 | — | — | ✅ |

Las galletitas tienen una sola venta, del día de trabajo **30/10/2026** (antes del rango). El chicle y el jugo nunca se vendieron.

### 9.2 Cajas y ventas (rango del **02/11/2026 al 03/11/2026**)

| # | Cuándo (hora de Buenos Aires) | `createdAt` (UTC) | Caja | Qué | Pago | Estado |
|---|---|---|---|---|---|---|
| V1 | lun 02/11 10:00 | `2026-11-02T13:00:00.000Z` | #1 | 1 alfajor ($ 1.210) | Efectivo 1.210 | ✅ |
| V2 | lun 02/11 11:00 | `2026-11-02T14:00:00.000Z` | #1 | 1 gaseosa ($ 2.420) | Crédito 2.420 → recargo 242, se cobran 2.662 | ✅ |
| V3 | **mar 03/11 02:30** | `2026-11-03T05:30:00.000Z` | #2 | 0,500 kg de queso (R-2(3.315) = $ 3.315) + "Varios" $ 700 "Pila AA" | Débito 4.015 | ✅ — **día de trabajo 02/11** |
| V4 | mar 03/11 03:00 | `2026-11-03T06:00:00.000Z` | #2 | 2 alfajores ($ 2.420) | Efectivo 2.420 | ❌ anulada a las 04:00 por Lucía (devolución de $ 2.420 en la caja #2) |
| V5 | mar 03/11 09:00 | `2026-11-03T12:00:00.000Z` | #3 | 1 gaseosa + 1 alfajor = 3.630, descuento 10 % = 363 (gaseosa 242, alfajor 121) | Efectivo 3.267 | ✅ |

| Caja | Turno | Día de trabajo | Abrió → cerró | Inicial | Esperado | Contado | Diferencia | Dif. de apertura |
|---|---|---|---|---:|---:|---:|---:|---:|
| #1 | Mañana | 02/11 | Ana → Ana | 5.000 | 6.210 | 6.110 | **−100** | — |
| #2 | Noche (abre lun 22:00) | 02/11 | Beto → **Lucía** | 3.000 | 3.000 (3.000 + 2.420 de V4 − 2.420 de la devolución) | 3.050 | **+50** | −3.110 (3.000 − 6.110) |
| #3 | Mañana | 03/11 | Ana → Ana | 5.000 | 8.267 | 8.267 | 0 | +1.950 (5.000 − 3.050) |

Líneas (neto = `lineTotal ÷ (1 + IVA)`, R-1; ganancia = neto − cantidad × costo congelado):

| Línea | `lineTotal` | `lineNetTotal` | Costo | Ganancia |
|---|---:|---:|---:|---:|
| V1 alfajor | 1.210,00 | 1.000,00 | 700,00 | **300,00** (ejemplo de `requisitos.md` regla 2) |
| V2 gaseosa | 2.420,00 | 2.000,00 | 1.500,00 | 500,00 (el recargo de 242 **no** suma) |
| V3 queso | 3.315,00 | 3.000,00 | 2.000,00 | 1.000,00 |
| V3 Varios | 700,00 | 578,51 | — | aparte |
| V5 gaseosa | 2.178,00 | 1.800,00 | 1.500,00 | 300,00 |
| V5 alfajor | 1.089,00 | 900,00 | 700,00 | 200,00 |
| V4 (anulada) | 2.420,00 | 2.000,00 | 1.400,00 | **no cuenta** (600,00) |

### 9.3 Resultados esperados

**A. Ventas (`/api/reports/sales?from=2026-11-02&to=2026-11-03`)**
- `totals`: `salesCount` 4, `subtotal` "11275.00", `discountAmount` "363.00", `amountDue` "10912.00", `surchargeAmount` "242.00", `total` "11154.00".
- `voided`: 1 venta, "2420.00" (no suma).
- `byDay`: 02/11 → 3 ventas, `amountDue` "7645.00", recargo "242.00", `total` "7887.00" (**V3, de las 02:30 del martes, cuenta en el lunes**); 03/11 → 1 venta, "3267.00", "0.00", "3267.00".
- `byShift`: Mañana 3 ventas, "6897.00" + "242.00" = "7139.00"; Tarde 0; Noche 1 venta, "4015.00".
- `byCashSession`: #1 "3630.00" + "242.00" = "3872.00"; #2 "4015.00" (sin V4); #3 "3267.00".
- `byPaymentMethod`: Efectivo 2 pagos "4477.00"; Débito 1 "4015.00"; Crédito 1, `amount` "2420.00", recargo "242.00", `chargedAmount` "2662.00"; QR y Transferencia 0. Σ `amount` = "10912.00"; Σ `chargedAmount` = "11154.00".
- Con `shift=NIGHT`: `totals.amountDue` "4015.00" y solo la caja #2.
- Con `from=to=2026-11-03`: no aparece V3 (es del 02/11).

**B. Más vendidos (mismo rango)**
- `sortBy=amount`: 1) Gaseosa: cantidad "2.000", importe "4598.00" (2.420 + 2.178), 2 ventas; 2) Queso: "0.500", "3315.00", 1 venta; 3) Alfajor: "2.000" (V1 + V5; V4 anulada no), "2299.00", 2 ventas.
- `totals`: 3 productos, "10212.00"; `miscellaneous`: 1 línea, "700.00". 10.212 + 700 = 10.912 = `amountDue` de A.
- `sortBy=quantity`: Gaseosa y Alfajor empatan en 2 → desempata el importe (Gaseosa primero), después el Queso (0,500).

**C. Sin movimiento (mismo rango)**
- Activos: Chicle menta (`lastSoldDate: null`) primero, después Galletitas (`lastSoldDate: "2026-10-30"`). No aparecen Alfajor, Gaseosa, Queso ni "Varios".
- Con `includeInactive=true`: se suma Jugo viejo (`isActive: false`, `lastSoldDate: null`).
- Un producto vendido **solo** en una venta anulada del rango aparece como sin movimiento.

**D. Ganancia (dueño, mismo rango)**
- `totals`: `lineCount` 5, `netSales` "8700.00", `netCost` "6400.00", `profit` "2300.00", `markupPercent` "35.94" (2.300 ÷ 6.400 = 35,9375 %).
- `byCategory`: Almacén "1000.00" (venta neta 3.000, costo 2.000, 50,00 %); Bebidas "800.00" (3.800 / 3.000 / 26,67 %); Golosinas "500.00" (1.900 / 1.400 / 35,71 %).
- `byPeriod` (`groupBy=day`): 02/11 "1800.00" (6.000 / 4.200 / 42,86 %); 03/11 "500.00" (2.700 / 2.200 / 22,73 %). Con `groupBy=month`: "2026-11" → "2300.00".
- Aparte: `miscellaneous` 1 línea, `amount` "700.00", `netSales` "578.51"; `surchargeAmount` "242.00"; `withoutCost` 0 líneas.
- **El recargo no suma:** si sumara, la ganancia daría 2.542. **Las anuladas no suman:** con V4 daría 2.900.
- **Coincide con el detalle:** Σ `grossProfit` de `GET /api/sales/:id` (dueño) de V1, V2, V3 y V5 = 300 + 500 + 1.000 + 500 = **2.300**.
- **Costo congelado:** si después de las ventas se sube el costo neto del alfajor a $ 800, la ganancia sigue en 2.300.
- Con `categoryId` de Bebidas: `totals.profit` "800.00"; `miscellaneous` y `surchargeAmount` siguen iguales (son del rango completo).

**E. Stock valorizado (dueño, foto de ahora)**
- Lista (valor descendente): Queso 2,350 × 4.000 = "9400.00"; Alfajor 10 × 700 = "7000.00"; Gaseosa 3 × 1.500 = "4500.00"; Jugo viejo 5 × 300 = "1500.00" (`isActive: false`); Galletitas 6 × 0 = "0.00" (`hasNoCost: true`).
- `totals`: 5 productos, `value` "22400.00", `activeValue` "20900.00", `inactiveValue` "1500.00". `withoutCost.productCount` 1. `negative.productCount` 1 (Chicle, −4).
- **Los negativos no restan:** si restaran, daría 22.000. **Costo neto, no final** (H-17 a): con el final, el alfajor valdría 8.470.
- `byCategory`: Almacén "9400.00" (2 productos), Golosinas "7000.00" (1; el chicle no entra), Bebidas "6000.00" (2).
- Redondeo: 0,333 kg × $ 4.999,99 = 1.664,99667 → **"1665.00"**.

**F. Diferencias de caja (mismo rango)**
- Lista: #1 (−100), #2 (+50, abrió Beto y cerró Lucía), #3 (0), con sus diferencias de apertura (—, −3.110, +1.950).
- `totals`: 3 cajas, 2 con diferencia, `shortage` "-100.00", `surplus` "50.00", `net` "-50.00".
- `byShift`: Mañana 2 cajas, faltante −100, neto −100; Tarde 0; Noche 1 caja, sobrante 50, neto 50.
- `byUser` (por quien abrió, H-80 a): Ana 2 cajas, neto "-100.00"; Beto 1 caja, neto "50.00". **Lucía no aparece** (cerró la #2 pero no abrió ninguna); la fila de la caja #2 muestra `openedBy` Beto y `closedBy` Lucía.
- Con `userId` de Beto: solo la caja #2 y `byUser` con Beto; con `userId` de Lucía: lista vacía (filtra por quien abrió).
- Con `onlyWithDifference=true`: solo #1 y #2, `sessionCount` 2.

**G. Deuda con proveedores**

| Proveedor | Movimientos (`entryDate`) | Saldo hoy |
|---|---|---:|
| Distribuidora Sur | compra +40.300 (01/11); pago −10.000 (02/11); pago −5.000 (03/11) | 25.300 |
| Lácteos Norte | compra +15.000 y "pagar ahora" −15.000 (01/11); anulación de la compra −15.000 (02/11) | −15.000 |
| Golosinas SA | compra +1.000 (20/10); pago −1.000 (25/10) | 0 |
| Viejo proveedor (desactivado) | saldo inicial +2.000 (31/10) | 2.000 |

- Sin `asOf`: Distribuidora Sur "25300.00", Viejo proveedor "2000.00", Lácteos Norte "-15000.00" (en ese orden); Golosinas SA no aparece. `totals`: 3 proveedores, `owed` "27300.00", `inFavor` "-15000.00", `net` "12300.00". Con `includeZero=true`: 4 proveedores, Golosinas SA con "0.00" antes de Lácteos Norte.
- `asOf=2026-11-02`: Sur "30300.00", Viejo "2000.00", Lácteos "-15000.00" → `owed` "32300.00", `net` "17300.00".
- `asOf=2026-11-01`: Sur "40300.00", Viejo "2000.00" (Lácteos da 0 y no aparece) → `owed` "42300.00", `inFavor` "0.00".
- **Coincide con la cuenta corriente** (5.7): Sur a `asOf=2026-11-02` = "30300.00" = `balanceAfter` del pago del 02/11 en `GET /api/suppliers/:id/account` (la primera fila con `to=2026-11-02`; el `balance` de esa ruta sigue en "25300.00").
- **Últimas fechas a una fecha:** con `asOf=2026-11-01` e `includeZero=true`, Lácteos Norte "0.00" con `lastPurchaseDate` "2026-11-01" (a esa fecha no estaba anulada) y `lastPaymentDate` "2026-11-01"; con `asOf=2026-11-02` (o sin `asOf`), `lastPurchaseDate` `null` (la anulación del 02/11 ya cuenta). Sur con `asOf=2026-11-02`: `lastPaymentDate` "2026-11-02"; sin `asOf`: "2026-11-03".
- Sin `asOf`: `meta.asOf` = hoy.
- **Movimiento cargado después con fecha pasada:** si hoy se carga un pago de Sur por $ 300 con fecha 01/11, `asOf=2026-11-01` pasa a "40000.00" (y sin `asOf`, "25000.00").
- `asOf` de mañana → `400` (`path: ['asOf']`).

**H. "Varios" (mismo rango)**
- Una línea: V3, día 02/11, `createdAt` `2026-11-03T05:30:00.000Z`, Beto, "Pila AA", 1 × 700, `lineTotal` "700.00". `totals` 1 / "700.00"; `voided` 0; `byUser`: Beto 1 / "700.00".
- Con dos líneas más de Ana ($ 300 "Bolsa" y $ 250 sin descripción) en el rango: `byUser` Beto 1 línea "700.00" primero, Ana 2 líneas "550.00" después (orden por importe, aunque Ana tenga más líneas); `totals` 3 / "1250.00" (= Σ `byUser`). Con `pageSize=1`, `byUser` y `totals` no cambian.
- Con `userId` de Ana: 2 líneas en la lista, `totals` 2 / "550.00", `byUser` solo Ana. Con `userId` de alguien que no vendió "Varios": todo vacío y `byUser` `[]`.
- Una línea de "Varios" de una venta **anulada** de Ana va en `voided` y no suma en su fila de `byUser`.

**I. Excel**
- `sales/export` del rango: hoja **Resumen** con Vendido sin recargo = **10912** (número, formato `"$ "#,##0`), Recargo **242**, Cobrado **11154**, Anuladas 1 / 2420; hoja **Por día** con 2 filas y el total 10912 / 242 / 11154. Son los mismos números que A.
- `profit/export` (dueño): Ganancia **2300**, Margen **35,94** (número 35.94 con formato `0.00" %"`); como encargado → `403` JSON.
- `miscellaneous-sales/export`: la celda "Fecha y hora" de V3 es la fecha **03/11/2026 02:30** y "Día de trabajo" **02/11/2026**. Hoja **Por vendedor**: Beto, 1, **700**, y la fila Total 1 / 700 (la misma de H).
- `supplier-debt/export?asOf=2026-11-02`: archivo `deuda-proveedores-2026-11-02.xlsx`, fila 3 "Saldos al 02/11/2026 (movimientos con fecha hasta ese día, incluido)", Sur **30300**, "Le debemos" **32300**, "Neto" **17300** (los mismos números que G).
- `cash-differences/export`: hoja **Por empleado** con Ana y Beto (no Lucía) y la aclaración "Según quién abrió la caja"; en la hoja **Cajas**, la #2 con Abrió Beto y Cerró Lucía.
- **Inyección:** con descripciones de "Varios" `=HYPERLINK("http://x","clic")`, `+5491123456789`, `-50 % promo`, `@SUMA(A1)` y `＝1+1`, las celdas son de **texto** y empiezan con `'` (`'=HYPERLINK(...)`, etc.); el XML de la hoja no tiene ningún elemento `<f>` (fórmula). "Pila AA" queda igual.
- Nombre: `ventas-2026-11-02-al-2026-11-03.xlsx` en `Content-Disposition`.

## 10. Ya definido por documentos aprobados (no se pregunta)

| Tema | Decisión | Origen |
|---|---|---|
| La ganancia usa el **costo del momento de la venta** | Cada línea guarda `unitNetCost` congelado al vender; cambiar el costo después no cambia la ganancia pasada. | Regla 4 de ventas, D5, `ventas.md` 4.3 (`lineProfit`) |
| El encargado ve la deuda con proveedores | Sí: REP-06 dice "Encargado, Dueño"; ya ve los saldos en Proveedores. | REP-06, PRV-06 |
| Ganancia y stock valorizado | Solo el dueño; el encargado ve costos solo en compras y precios. | Matriz, PA-03, REP-03, REP-04 |
| El empleado no ve reportes | `403` en todas. | Matriz |
| Reportes desde afuera | Sí, dueño y encargado. | ADR 003 punto 6, NF-14 |
| Día de trabajo | Por la hora de corte, guardado en cada venta y caja; no se recalcula si cambia el corte. | PA-32, D18, ADR 002 punto 7 |
| Anuladas | No suman; se pueden listar aparte. | Regla 1 de reportes |
| Recargo | Aparte; no suma a la ganancia. | PA-31 |
| "Varios" | Costo 0, aparte, fuera de la ganancia. | H-09 a |
| Stock valorizado | A costo neto; negativos aparte y sin restar. | H-17 a, REP-04 |
| "Sin movimiento" | Sin ventas en el rango, sin configuración extra. | PA-34 |
| Categoría en reportes | La actual del producto. | D8 |
| Formato | es-AR: `$ 1.440`, `dd/mm/aaaa`, 24 h, Buenos Aires. | NF-07 |

## 11. Decisiones del dueño (H-77 a H-81, 2026-12-02)

Eran preguntas pendientes (`requisitos.md` 7.11); no estaban en el relevamiento. **El dueño aceptó todas las recomendaciones** (`relevamiento.md` "Etapa 7") y ya están en este contrato. La última columna dice dónde quedaron; la tabla conserva las opciones como registro. Ninguna cambia tablas.

| H | Pregunta | Opciones | Decisión (= recomendación) | Dónde |
|---|---|---|---|---|
| H-77 | **Deuda B4: ¿hace falta ver las ventas de "Varios" por vendedor?** Hoy la lista de ventas marca "con Varios", pero no hay un total por persona. "Varios" lleva precio a mano, así que es donde más fácil se puede esconder un error o un abuso. | a) No: alcanza con la lista de "Varios" (REP-08), que muestra quién vendió cada uno y se filtra por persona. b) Sí, dentro del mismo reporte de "Varios": un resumen con cantidad e importe por vendedor, sin pantalla nueva. c) b) y además qué parte de lo vendido por cada persona fue "Varios" (%). | **b)**: sale de la misma consulta y deja ver de un vistazo si alguien usa "Varios" mucho más que el resto. | `byUser` (5.9), hoja "Por vendedor" (6.4), pantalla (13 punto 12), ej. 9.3 H e I |
| H-78 | **Reportes "de ahora": stock valorizado, deuda con proveedores y para reponer.** El pedido dice que todos los reportes tienen filtro de fechas, pero estos tres muestran cómo está todo hoy. ¿Hace falta verlos a una fecha pasada? | a) No: los tres muestran hoy; para guardar una foto se exporta a Excel (el archivo dice fecha y hora). b) La deuda con proveedores también "a una fecha" (por ejemplo, a fin de mes); stock valorizado y para reponer, solo hoy. c) Los tres a una fecha pasada (el stock y el costo de ese día se reconstruyen con los historiales). | **b)**: la deuda a una fecha sale exacta y fácil (es la suma de la cuenta corriente hasta ese día); reconstruir stock y costos pasados es mucho más trabajo y puede no coincidir con lo que había de verdad. | `asOf` y cálculo (5.7), `meta.asOf` (4), Excel (6.2 fila 3, 6.4, 6.6), pantalla (13 punto 10), ej. 9.3 G e I; 5.5 y 5.8 sin fechas (2.1) |
| H-79 | **"Más vendidos": ¿más vendidos según qué?** | a) Por cantidad de unidades. b) Por importe vendido (con IVA, después del descuento, sin recargo). c) Las dos columnas, ordenado por importe y con opción de ordenar por cantidad. | **c)**: las unidades no se pueden comparar entre productos por kg y por unidad; el importe sí, y con las dos columnas se elige. | `sortBy` (5.2), Excel (6.4), pantalla (13 punto 5), ej. 9.3 B |
| H-80 | **Diferencias de caja "por empleado": ¿a quién se le cuenta la diferencia?** Una caja la abre una persona y la puede cerrar otra (H-04: el encargado cierra la que dejó abierta un empleado). | a) A quien abrió la caja (el responsable del turno); en el detalle se ven los dos nombres. b) A quien la cerró (quien contó la plata). c) Dos resúmenes: uno por quien abrió y otro por quien cerró. | **a)**: quien abre declara el efectivo inicial y atiende el turno; contarla a quien cerró le cargaría al encargado las diferencias de cajas ajenas. | `byUser` y `userId` por `openedBy`; `openedBy` y `closedBy` en cada fila (5.6), Excel (6.4), pantalla (13 punto 9), ej. 9.3 F e I |
| H-81 | **¿Hasta cuántos días se puede pedir un reporte de una vez?** | a) Hasta 1 año (366 días de trabajo); para más, se pide año por año. b) Hasta 3 meses (92 días). c) Sin tope. | **a)**: un año sale en segundos y alcanza para comparar meses; sin tope, un rango de años pedido por error puede poner lenta la PC del mostrador mientras se calcula. | `MAX_REPORT_RANGE_DAYS = 366` (2.1, 4, 6.5), ADR 008 punto 6, pantalla (13 punto 2), tests (14) |

**Fuera de esta etapa (decisión del dueño, 2026-12-02):** el **visor de auditoría solo para el dueño** queda para más adelante; está anotado como deuda en `plan.md`, etapa 8 (sección 15).

## 12. Cambios al modelo y a la base (para `base-datos`)

- **Sin tablas ni columnas nuevas, sin migración obligatoria.** `modelo-datos.md` 2.21 suma la acción de auditoría `REPORT_EXPORT` (es un `String`, no hace falta migración).
- **Índices: medir antes de agregar.** Con los índices actuales (`sales (business_date, created_at)`, `sales (cash_session_id, created_at)`, `sale_items (sale_id)`, `sale_items (product_id)`, `sale_payments (sale_id)`, `cash_sessions (business_date)`, `supplier_account_entries (supplier_id, entry_date)`) se espera llegar a la meta de la sección 7. Tarea: armar un **script de volumen** (un año: 180.000 ventas, 450.000 líneas, 2.000 productos, 1.100 cajas, 5 % anuladas) en una base aparte (nunca en `kiosco_dev` ni `kiosco_test` de los tests), correr `EXPLAIN (ANALYZE, BUFFERS)` de cada consulta de 366 días y agregar **solo** lo que haga falta. Candidatos, si el plan lo pide:
  - `sales (business_date) WHERE status = 'COMPLETED'` (índice parcial) para ventas, más vendidos y ganancia;
  - `sale_items (product_id, sale_id)` para "sin movimiento" y la última venta de cada producto.
- Si se agrega un índice, va en una migración propia (`reports_indexes`) con su motivo comentado y el `EXPLAIN` antes/después en el informe.

## 13. Qué muestra cada pantalla (para `frontend`, siempre con `/impeccable`)

Solo encargado y dueño (el empleado no ve el menú; el servidor igual da `403`). Funciona igual desde afuera. Números con las funciones de `shared` (`formatMoney` para lo cobrado, `formatMoneyWithCents` para netos, costos, ganancia, valor y caja), nunca `Number()` sobre importes.

1. **Menú "Reportes"** con una tarjeta por reporte y una línea de qué muestra. El dueño ve además **Ganancia** y **Stock valorizado**; al encargado no le aparecen.
2. **Barra de filtros común** (reportes por período): "Desde" y "Hasta" (días de trabajo), atajos **Hoy**, **Ayer**, **Esta semana** (lunes a hoy), **Este mes**, **Mes anterior**, y la aclaración "Cada día de trabajo empieza a las 06:00" (con la hora de `meta.businessDayCutoff`). Por defecto, hoy (`currentBusinessDate`). Valida con el esquema compartido: más de 366 días o "desde" posterior a "hasta" se marcan antes de pedir, con el mensaje "El rango puede ser de hasta 366 días…" (H-81 a). Cambiar un filtro vuelve a la página 1.
3. **Botón "Exportar a Excel"** en cada reporte: baja el archivo con `fetch` (para poder mostrar los errores en JSON) y lo guarda con el nombre de `Content-Disposition`; mientras baja, el botón queda deshabilitado con "Armando el Excel…". Errores por `code`: `REPORT_TOO_LARGE` → "Son demasiadas filas para un Excel: elegí menos días o más filtros"; `SERVER_BUSY` → "Se está armando otro Excel, probá en unos segundos"; `REPORT_TIMEOUT` → "Tardó demasiado: probá con menos días".
4. **Ventas:** tarjetas arriba con **Vendido** (sin recargo), **Recargo de crédito** (aparte) y **Cobrado**, más cantidad de ventas y descuentos; una línea gris "Anuladas: N por $ X (no suman)". Pestañas o secciones **Por día**, **Por turno**, **Por caja** (con link al detalle de la caja) y **Por medio de pago**. Filtro de turno.
5. **Más vendidos:** tabla con puesto, producto, categoría, cantidad (con su unidad: "2" o "0,500 kg"), importe y ventas; selector "Ordenar por: Importe / Cantidad", con Importe elegido de entrada (H-79 c; el orden elegido va también al Excel). Debajo del total: "Varios (aparte): N ventas por $ X". Filtros de categoría y subcategoría.
6. **Sin movimiento:** tabla con producto, categoría, proveedor, stock, "Última venta" ("Nunca" si es `null`) y alta; casilla "Incluir desactivados"; filtros de categoría, subcategoría y proveedor. Texto: "Productos que no se vendieron entre el … y el …".
7. **Ganancia (solo dueño):** tarjetas **Venta neta**, **Costo**, **Ganancia** y **Margen sobre el costo**; aparte, en gris, "Recargo de crédito $ X (no suma a la ganancia)" y "Varios: N ventas por $ X (no entran en la ganancia)". Si `withoutCost.lineCount > 0`, aviso: "N líneas de productos sin costo cargado: la ganancia está inflada en $ X". Tabla por categoría que se despliega en subcategorías; tabla por día o por mes (selector). Una ganancia negativa en rojo.
8. **Stock valorizado (solo dueño):** total grande con "de productos activos $ X · desactivados $ Y"; avisos "N productos sin costo cargado (valen $ 0 acá)" y "N productos con stock negativo: no restan" con link a **Stock negativo**. Resumen por categoría y tabla por producto con búsqueda. Texto: "Stock de hoy × costo neto actual (sin IVA)".
9. **Diferencias de caja:** tarjetas **Faltantes**, **Sobrantes** y **Neto**, y "N de M cajas con diferencia"; resúmenes **Por turno** y **Por empleado**, con la aclaración "Según quién abrió la caja" (H-80 a); tabla de cajas con **abrió y cerró** (los dos nombres), esperado, contado, diferencia (faltante en rojo), diferencia de apertura y cantidad de notas, con link al detalle de la caja. Filtros de turno, empleado ("Abrió") y "Solo con diferencia".
10. **Deuda con proveedores:** totales **Le debemos**, **Nos deben** y **Neto**; tabla con proveedor (marca "Desactivado"), saldo (a favor en otro color), última compra y último pago, con link a la cuenta corriente (la pantalla del proveedor no cambia: ahí, la columna de saldo del último movimiento con fecha hasta el día elegido muestra el mismo número); campo de fecha **"Saldos al"** (H-78 b): por defecto hoy, no deja elegir días futuros, y cuando no es hoy el título dice "Deuda con proveedores al dd/mm/aaaa" con la aclaración "Movimientos con fecha hasta ese día, incluido" y un botón "Volver a hoy". Casilla "Mostrar los de saldo 0". El Excel sale a la fecha elegida.
11. **Para reponer:** la pantalla que ya existe (`RestockPage`), con el botón "Exportar a Excel" agregado.
12. **Ventas de "Varios":** resumen **Por vendedor** arriba (H-77 b): una fila por persona con **cantidad de Varios** e **importe**, el que más importe tiene primero, siempre del rango completo (no de la página) y con el total igual al del reporte; en celular, tarjetas. Debajo, la tabla de líneas con fecha y hora, venta (link), vendedor, descripción ("Sin descripción" si es `null`), cantidad, precio e importe; filtro de vendedor (filtra la tabla, el total y el resumen).
13. **Celular:** las tarjetas de totales se apilan; las tablas se desplazan de costado con la primera columna fija, o pasan a tarjetas por fila; los filtros se pliegan en "Filtros". Siempre se ve el total del rango, no el de la página.

## 14. Casos de test (para `qa`)

- **Unitarios (`shared`):** `reportRangeDays` (02→03 = 2; 01/01/2026 → 01/01/2027 = 366); el refine del rango (`from > to` → error en `to`; 366 días ok; 367 → error; fecha inexistente → error); `MAX_REPORT_RANGE_DAYS` = 366 (H-81 a); `lineProfit` con las líneas de 9.2 (incluida V4: 600); `markupPercent` (2.300 / 6.400 → "35.94"; 500 / 1.400 → "35.71"; 800 / 3.000 → "26.67"; costo 0 → `null`; ganancia negativa → con `-`); `stockValue` (2,350 × 4.000 → "9400.00"; 0,333 × 4.999,99 → "1665.00"); `sanitizeSpreadsheetText` (los textos de 9.3 I; "Pila AA" igual; tabulación y retorno de carro al principio; caracteres de control en el medio se sacan; texto vacío queda vacío); `reportFileName` (los ejemplos de 6.6, también `from = to`); `toBuenosAiresWallClock` (`2026-11-03T05:30:00.000Z` → 03/11/2026 02:30); los esquemas de query (estrictos: parámetro desconocido → error; `page` en el de exportación → error; `sortBy` fuera de la lista → error; `sortBy` ausente → `amount`; `asOf` con formato inválido → error).
- **Integración** (con los datos de la sección 9, armados a propósito en el test):
  - A a H completos, con los números de 9.3. En especial los del plan: **la venta de las 02:30 cuenta para el día anterior** (A, `byDay` y el filtro de un solo día); **las anuladas se excluyen** (A `voided`, B alfajor, D 2.300 y no 2.900, H); **la ganancia del ejemplo de `requisitos.md`** ($ 1.210 con IVA 21 % y costo neto $ 700 → **$ 300**: con `from=to=2026-11-02` y `categoryId` de Golosinas, `profit` "300.00"); **el recargo fuera de la ganancia** (D: 2.300 y no 2.542; `surchargeAmount` "242.00" aparte); **stock valorizado sin negativos** (E: 22.400 y no 22.000).
  - Los cuadres de 5.1 (Σ por día = Σ por turno = Σ por caja = totales; medios de pago) y el de 5.9 (Σ `byUser` = `totals` en "Varios").
  - **Las cinco decisiones del dueño (sección 11):** H-77 b resumen por vendedor (9.3 H: orden, filtro, anuladas fuera, no cambia con la página); H-78 b deuda a una fecha (9.3 G: `asOf` pasado, mismo saldo que la cuenta corriente con `to`, últimas fechas, movimiento cargado después con fecha pasada, `meta.asOf` = hoy sin `asOf`, futura → `400`) y stock valorizado y para reponer **sin** parámetro de fecha (`asOf` ahí → `400` por esquema estricto); H-79 c `sortBy` (9.3 B); H-80 a por quien abrió (9.3 F, también el filtro `userId`); H-81 a 366 ok y 367 `400` en las 6 rutas por período y en sus `/export`.
  - Ganancia = Σ `grossProfit` del detalle de las ventas (D), y costo congelado (D, subir el costo después).
  - Cambiar la hora de corte a 03:00 después de cargar las ventas: los reportes del rango **no cambian** (V3 sigue en el 02/11).
  - **Permisos:** **encargado pidiendo ganancia o stock valorizado → `403 FORBIDDEN`**, también sus `/export`; empleado → `403` en las 9 rutas JSON nuevas, en `GET /api/stock/restock` y en las 9 exportaciones; encargado y dueño por la puerta remota → `200` (`access: 'any'`); la búsqueda recursiva de claves de costo de la sección 3 en las respuestas del encargado.
  - Validación: sin `from` → `400`; `from > to` → `400`; 367 días → `400`; `asOf` de mañana → `400`; `subcategoryId` de otra categoría o `categoryId` inexistente → `200` vacío.
  - Paginación: los totales no cambian entre `page=1` y `page=2`; `rank` sigue en la segunda página.
  - **Excel:** cada `/export` responde `200` con el `Content-Type` y el nombre de 6.6; el archivo se abre (con `read-excel-file` o leyendo el XML) y tiene **los mismos totales que la pantalla** (9.3 I, para ventas, ganancia, stock valorizado, diferencias de caja, deuda con proveedores con `asOf` y la hoja "Por vendedor" de "Varios"); celdas numéricas con el formato de 6.3; fechas en hora de Buenos Aires; la inyección de 9.3 I; ninguna fórmula; más de 20.000 filas → `422 REPORT_TOO_LARGE` (con un tope de prueba inyectado, sin crear 20.000 filas si el test lo permite); dos exportaciones a la vez → una `200` y la otra `503 SERVER_BUSY`; con la auditoría aprobada, una fila `REPORT_EXPORT` con el reporte, los filtros y la puerta.
  - Ningún reporte cambia datos: después de pedir todos, `sales`, `cash_sessions`, `products` y `supplier_account_entries` quedan iguales.
- **e2e (plan):** como encargado, abrir **Reportes › Ventas**, filtrar el rango de los datos del seed, ver los totales, **descargar el Excel** y comprobar el nombre del archivo y que se baja; ver que **Ganancia** y **Stock valorizado** no aparecen en el menú. Como dueño, abrir **Ganancia** y ver el total. Recomendado además: el aviso de rango de más de 366 días, el resumen **Por vendedor** de "Varios" y la deuda con proveedores con **"Saldos al"** en una fecha pasada.
- **"Cómo probarlo"** del plan (etapa 7), recorrido como el dueño.

## 15. Notas para los demás agentes

- **base-datos:** sección 12 (script de volumen, `EXPLAIN`, índices solo si hacen falta; incluir la consulta de la deuda con `asOf`). Seed: que las ventas de ejemplo cubran al menos una semana, con una venta de madrugada (antes de las 06:00), una anulada, una con crédito, una con descuento, **"Varios" de al menos dos vendedores distintos** (uno con descripción), una caja con diferencia **abierta por una persona y cerrada por otra**, y movimientos de proveedores en **días distintos** (una compra y pagos posteriores), para que el dueño pueda recorrer "Cómo probarlo".
- **backend:**
  - Módulo `apps/api/src/modules/reports/`: `reports.routes.ts` (una ruta por reporte + su `/export`, todas `access: 'any'` con sus roles), `reports.service.ts` (una función por reporte que devuelve el modelo de la respuesta y acepta "todas las filas" para la exportación), `reports.sql.ts` (consultas con `$queryRaw` y `Prisma.sql`, ADR 008 punto 1) y `reports.xlsx.ts` (arma las hojas de 6.4 desde el modelo, con `toSpreadsheetNumber` y `sanitizeSpreadsheetText`).
  - `shared/reports/`: constantes, esquemas y funciones de la sección 4. Mudar `lineProfit` de `sales.mapper.ts` a `shared` (el mapper la importa) y `formatDateTime` de `apps/web` a `shared` (con `toBuenosAiresWallClock`).
  - `write-excel-file` con versión exacta en `apps/api` (ADR 008 punto 2); `read-excel-file` solo como `devDependency` si qa lo usa. Correr `npm audit` al agregarlas.
  - Transacción de solo lectura `REPEATABLE READ` con `statement_timeout` de 15 s; traducir el error de tiempo de PostgreSQL (`57014`) a `503 REPORT_TIMEOUT`. Semáforo de una exportación. `REPORT_TOO_LARGE` con `LIMIT máximo + 1`.
  - Medir con el script de la etapa 3 que exportar 20.000 filas no atrase más de 300 ms una venta (ADR 008 punto 6); si se pasa, la generación va a un `worker_thread`.
  - `.env.example`: **sin variables nuevas**.
- **frontend (`/impeccable`):** sección 13. Arrancar con datos simulados a partir de los ejemplos de la sección 9. El menú y las tarjetas de ganancia y stock valorizado dependen del rol de `GET /api/auth/me` (el bloqueo real es del servidor).
- **seguridad:** revisar en especial que cada reporte y cada exportación respete el rol (ganancia y stock valorizado solo el dueño; la búsqueda recursiva de la sección 3), la inyección de fórmulas (ADR 008 punto 5 y 9.3 I), que no haya SQL armado con texto de la pantalla (`sortBy` por mapa fijo), los límites (rango, filas, una exportación por vez, tiempo máximo) y la auditoría de `REPORT_EXPORT` (decidida el 2026-12-02). Revisar también la excepción de `number` del ADR 008 punto 3.
- **documentacion:** manual "Reportes": qué muestra cada uno y cómo se calcula (día de trabajo con la hora de corte, anuladas fuera, recargo aparte, "Varios" aparte, ganancia sobre el neto con el costo del momento de la venta, stock a costo neto sin negativos), cómo exportar y que el Excel se ve con coma decimal si Windows está en español (Argentina).
- **Fuera de esta etapa (decisión del dueño, 2026-12-02):** el **visor de auditoría solo para el dueño** no entra en la etapa 7 (no es un reporte de REP-01 a REP-09). Queda como deuda en `plan.md`, etapa 8; su contrato se escribe al empezar esa tarea.
