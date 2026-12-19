# Modelo de datos – Kiosco (versión 1)

> **Estado:** borrador para aprobación (Fase 2), con las respuestas de la Ronda 7 y del cliente incorporadas. Basado en `docs/requisitos.md`.
> Los puntos que dependen de algo sin decidir están marcados con **H-xx** (ver `requisitos.md`, secciones 7.2 y 7.4). El modelo está pensado para que esas respuestas **no cambien tablas**: como mucho cambian un cálculo o un `CHECK`.
> Base de datos: PostgreSQL. ORM: Prisma. El esquema real (`schema.prisma`) lo escribe el agente `base-datos` a partir de este documento.

---

## 1. Convenciones

### 1.1 Dinero: `Decimal` de Prisma (`numeric(14,2)` en PostgreSQL; totales y acumulados de caja y ventas en `numeric(18,2)`; todo importe de entrada tiene tope de 9 enteros)

**Decisión:** todo importe de dinero (precios, costos, totales, pagos, saldos) es `Decimal @db.Decimal(14, 2)`: pesos con 2 decimales, hasta 999.999.999.999,99.

**Por qué no centavos enteros:** con la inflación, un total mensual en centavos pasa rápido el límite de `Int` de Prisma (2.147.483.647 centavos = $21 millones), y usar `BigInt` complica el JSON y el código. `numeric` es exacto, se lee directo en la base y en Excel ("1440.00", no "144000"), y Prisma lo maneja con `Prisma.Decimal`.
**Contra:** en el código no se puede usar `+` ni `*` con números de JS: hay que usar los métodos de `Prisma.Decimal` (`.add()`, `.mul()`). Regla para el backend: **nunca convertir dinero a `number`**.

**Tres redondeos distintos, cada uno en una sola función compartida:**

| Redondeo | Dónde | Regla |
|---|---|---|
| Técnico, a centavos | Cálculos intermedios (costo por unidad de un bulto, neto sin IVA, reparto del descuento) | 2 decimales, "mitad hacia arriba" (`ROUND_HALF_UP`). |
| Al cobrar, a pesos enteros | Importe de cada línea de venta, descuento, recargo (PA-20) | Peso entero, **al más cercano** ($0,50 sube; H-06 a, aprobada; ADR 002). |
| Comercial, de precios | Precio sugerido (margen, compras, aumentos masivos) | Siempre **hacia arriba** al múltiplo de `Setting.priceRoundingStep` ($10) (PA-19). |

Los importes que componen lo cobrado (líneas, descuento, recargo) quedan en pesos enteros aunque la columna admita centavos; los costos y netos sí pueden tener centavos.

### 1.2 Cantidades: `Decimal(12,3)` para todo

**Decisión:** stock y cantidades (ventas, compras, movimientos, mínimos, unidades por bulto) usan `Decimal @db.Decimal(12, 3)`. Un producto **por unidad** guarda números enteros (`2.000`); uno **por peso** guarda kg con hasta 3 decimales (`0.350` = 350 g).
**Por qué:** un solo tipo para las dos unidades evita tener dos columnas o dos tablas. Que un producto por unidad tenga siempre cantidades enteras lo valida el backend (un `CHECK` no puede mirar la unidad del producto en otra tabla).

### 1.3 Porcentajes e IVA

Márgenes, recargos y aumentos: `Decimal @db.Decimal(6, 2)` (ej.: `40.00` = 40%).
Alícuota de IVA: `Decimal @db.Decimal(5, 2)` (ej.: `21.00`, `10.50`). Los valores permitidos (0; 2,5; 5; 10,5; 21; 27, que son las alícuotas que usa ARCA) se validan en el código compartido; en la base, `CHECK (>= 0 AND <= 100)`.

### 1.4 Precios con IVA, costos neto y final

El kiosco es **responsable inscripto** (PA-13):
- El **precio de venta** se guarda **final**, con IVA incluido (es lo que paga el cliente).
- Los **costos** se guardan **dos veces**: **neto** (sin IVA) y **final** (neto + IVA de la factura de compra). En las compras se carga neto + % IVA y el sistema calcula el final.
- La **ganancia** se calcula sobre el **neto**: importe neto vendido − costo neto.
- Sobre qué costo se aplica el margen (neto o final) está pendiente de **H-15**. No cambia tablas: solo la fórmula del precio sugerido.

### 1.5 Día de trabajo

El kiosco tiene tres turnos y el de noche pasa la medianoche (PA-32). Cada venta y cada caja guardan su **día de trabajo** (`businessDate`, tipo `Date`), calculado **al guardar**:
`businessDate = fecha (hora de Buenos Aires − hora de corte)`. Con corte 06:00, una venta del martes a las 02:30 queda en el lunes.
La hora de corte está en `Setting.businessDayCutoffMinutes` (360 = 06:00). Si el dueño la cambia, los registros viejos **mantienen** su día (los reportes pasados no se mueven).

### 1.6 Otras convenciones

| Tema | Convención |
|---|---|
| Nombres | Modelos Prisma en `PascalCase` singular y campos en `camelCase` (como se listan acá). En PostgreSQL, tablas y columnas en `snake_case` (plural para tablas) usando `@@map` / `@map`. Ej.: `SaleItem.unitPrice` → `sale_items.unit_price`. |
| Claves primarias | `id Int @id @default(autoincrement())`. El `id` de la venta sirve como **número de venta**. |
| Fechas y horas | `DateTime @db.Timestamptz(3)`. Zona horaria `America/Argentina/Buenos_Aires` (en `.env`). Fechas sin hora (día de trabajo, fecha de factura): `@db.Date`. |
| Creación / modificación | `createdAt` en todas las tablas; `updatedAt` en las que se editan. |
| Borrado lógico | Datos maestros (productos, categorías, subcategorías, proveedores, usuarios, medios de pago) **no se borran**: tienen `isActive`. Las operaciones (ventas, compras) **nunca se borran**: se **anulan** con `status = VOIDED`. |
| Claves foráneas | `onDelete: Restrict` por defecto. Toda columna FK lleva índice (PostgreSQL no lo crea solo). |
| `CHECK` e índices parciales | Prisma no los declara en el esquema: el agente `base-datos` los agrega a mano en el SQL de la migración. Están listados en cada tabla. |
| JSON de la API | Dinero, cantidades y porcentajes viajan como **string** (`"1440.00"`, `"0.350"`, `"21.00"`). El frontend los formatea en es-AR. |
| Enums | `enum` de Prisma para listas cortas y estables. La acción de auditoría es `String` con su lista en el código compartido. |

---

## 2. Entidades

Leyenda: **Oblig.** = obligatorio (`NOT NULL`). "→ X" = clave foránea a la tabla X.

### 2.1 `User` (users) — usuarios

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| username | String | ✅ | Nombre de usuario para el login, en minúsculas, de 3 a 30 caracteres (`a-z`, `0-9`, `.`, `_`, `-`; `docs/api/auth-usuarios.md`). **Único** entre activos y desactivados. |
| fullName | String | ✅ | Nombre y apellido para mostrar. |
| passwordHash | String | ✅ | Contraseña cifrada con bcrypt. Nunca se devuelve en la API. |
| role | `UserRole` | ✅ | `OWNER` (dueño), `MANAGER` (encargado), `EMPLOYEE` (empleado). Puede haber varios `OWNER` (PA-37). |
| isActive | Boolean | ✅ | `false` = desactivado (no puede entrar). Default `true`. |
| tokenVersion | Int | ✅ | Default 0. Se incrementa al resetear la contraseña (desde la API o con `owner:reset`) o al desactivar el usuario, para invalidar sesiones abiertas (por ejemplo, si se pierde un celular con acceso remoto). Viaja en el JWT (`tv`) y se compara en cada pedido (ADR 003); es el respaldo de la tabla `Session`, que es la que se revoca. |
| mustChangePassword | Boolean | ✅ | Default `false`. `true` al crear el usuario y al resetearle la contraseña desde la API (H-21): mientras sea `true`, la API solo deja `me`, `change-password` y `logout`. Se apaga al cambiarla. |
| lastLoginAt | DateTime | | Último ingreso. |
| createdAt / updatedAt | DateTime | ✅ | |

Restricciones: `UNIQUE(username)`; `CHECK (username = lower(username))`. La sesión dura hasta 12 h en el local y 4 h desde afuera (PA-37, ADR 003): es la duración del JWT, no un campo. El rol se relee de la base en cada pedido (no viaja en el JWT).

#### 2.1.1 `Session` (sessions) — sesiones abiertas

Una fila por cada login. El JWT lleva su `id` (claim `sid`); en cada pedido se valida que la fila exista, no esté revocada ni vencida y sea de la puerta del pedido (ADR 003, punto 4). Logout, reseteo de contraseña y desactivación la revocan.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | String(64) | ✅ | Aleatorio (32 bytes en base64url). Es el `sid` del JWT. |
| userId | Int → User | ✅ | |
| channel | `AccessChannel` | ✅ | `LOCAL` o `REMOTE` (nunca `SCRIPT`). |
| createdAt | DateTime | ✅ | |
| expiresAt | DateTime | ✅ | Vencimiento fijo: 12 h (local) o 4 h (remota) desde el login. |
| revokedAt | DateTime | | Nulo = vigente. |
| ipAddress | String | | IP de origen, solo informativa. |

Índice: `userId`. Las sesiones vencidas hace más de un día se borran al entrar alguien.

### 2.2 `Setting` (settings) — configuración general

Tabla de **una sola fila** (`id = 1`), con columnas tipadas. Solo la edita el dueño.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | Siempre 1. `CHECK (id = 1)`. |
| storeName | String(80) | ✅ | Nombre del negocio. |
| priceRoundingStep | Decimal(14,2) | ✅ | De a cuánto se redondean los precios, **siempre hacia arriba** (PA-19). Default `10.00`. `0` = sin redondeo. `CHECK (>= 0)`. |
| businessDayCutoffMinutes | Int | ✅ | Hora de corte del día de trabajo, en minutos desde las 00:00. Default `360` (06:00). `CHECK (BETWEEN 0 AND 1439)`. (PA-32) |
| backupDir | String(260) | | Carpeta de las copias (ADR 009, sección 11). `NULL` = `BACKUP_DIR` del `.env`. |
| backupExtraDir | String(260) | | Segunda carpeta de copias, por ejemplo un pendrive (ADR 009, sección 11). `NULL` = `BACKUP_EXTRA_DIR` del `.env`. |
| backupAgeRecipient | Text | | Clave pública de las copias (`age1pq1...`). `CHECK (backup_age_recipient ~ '^age1pq1[a-z0-9]+$')`. Trigger `settings_backup_key_locked` (error `BACKUP_KEY_LOCKED`): de vacía a un valor lo puede hacer cualquiera (el asistente de primer uso); cambiarla o borrarla, solo el dueño de la tabla (`kiosco_owner`). `kiosco_app` no puede quitar el trigger (ADR 009, sección 11). |
| networkAccessEnabled | Boolean | ✅ | Acceso desde otros dispositivos prendido. `DEFAULT false`. Solo se usa con `NETWORK_ACCESS_MODE=settings` (ADR 009, sección 12). |
| networkAccessCidrs | Text[] | ✅ | Redes que el dueño confirmó al prender el acceso (por ejemplo `192.168.1.0/24`). `DEFAULT` vacío. Se vacía al apagar el acceso. Una red nueva detectada después no entra sola. |
| updatedAt | DateTime | ✅ | |
| updatedById | Int → User | | Quién la cambió por última vez. |

Los recargos están en `PaymentMethod` y los márgenes en `Category`, `Subcategory` y `Product`. Lo técnico (zona horaria, base, puertos y claves de sesión) va en `.env` (sección 6). Las carpetas de copias y el acceso desde otros dispositivos están acá. Si una carpeta está en `NULL`, rige el valor del `.env`. El acceso por red solo lo decide esta tabla cuando `NETWORK_ACCESS_MODE=settings` (la PC instalada); en desarrollo y en los tests lo decide el `.env`, como antes.
La fila se crea **en la migración** (`INSERT` con `id = 1`, `storeName` "Kiosco", redondeo `10.00`, corte `360`), así `GET /api/settings` nunca da 404; los valores reales se cargan en la instalación. En la API la hora de corte viaja como `"HH:MM"` (`docs/api/productos-stock.md` 4).

### 2.3 `PaymentMethod` (payment_methods) — medios de pago y recargos

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| kind | `PaymentMethodKind` | ✅ | `CASH`, `TRANSFER`, `QR`, `DEBIT_CARD`, `CREDIT_CARD`. **Único.** El sistema usa `CASH` para el arqueo. |
| name | String | ✅ | Nombre visible (ej.: "QR Mercado Pago"). |
| surchargePercent | Decimal(6,2) | ✅ | % de recargo. Default 0. `CHECK (>= 0)`. Crédito ≈ 10% (un único %, sin cuotas, PA-12); el resto 0. |
| isActive | Boolean | ✅ | |
| sortOrder | Int | ✅ | Orden en la pantalla de cobro. |
| updatedAt | DateTime | ✅ | |

Restricciones: `UNIQUE(kind)`; `CHECK (surcharge_percent >= 0 AND surcharge_percent <= 100)`; **recargo solo en crédito** (VEN-07, CFG-01): `CHECK (kind = 'CREDIT_CARD' OR surcharge_percent = 0)` (etapa 3).
Seed (etapa 3, `docs/api/ventas.md` 5): Efectivo, Débito, Crédito (10 %), QR Mercado Pago y Transferencia. No se crean ni se borran por la API; el dueño cambia recargo (solo crédito), `isActive` y `sortOrder` (CFG-04). Que el efectivo no se pueda desactivar lo controla el backend (provisorio, H-38).

### 2.4 `Category` (categories) — categorías

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| name | String(60) | ✅ | Ej.: "Bebidas". **Único sin distinguir mayúsculas.** |
| marginPercent | Decimal(6,2) | ✅ | Margen de la categoría: el **último** de la cadena producto → subcategoría → categoría, por eso es obligatorio. `CHECK (>= 0)`. Solo lo cambia el dueño (PA-33). El margen **inicial** lo pone quien crea la categoría, también el encargado (H-23 a). |
| isActive | Boolean | ✅ | |
| createdAt / updatedAt | DateTime | ✅ | |

Restricciones: `CREATE UNIQUE INDEX categories_name_ci ON categories (lower(name));` (en el SQL de la migración, en lugar del `@unique` de Prisma: "Bebidas" y "bebidas" son la misma).
Crean, editan, desactivan y reactivan categorías el encargado y el dueño (PA-33, H-26). No se desactiva una categoría o subcategoría con productos activos (H-27; lo controla el backend, un `CHECK` no puede mirar otra tabla).

### 2.5 `Subcategory` (subcategories) — subcategorías

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| categoryId | Int → Category | ✅ | Categoría a la que pertenece. |
| name | String(60) | ✅ | Ej.: "Gaseosas". |
| marginPercent | Decimal(6,2) | | Margen propio. `NULL` = usa el de la categoría (PA-22). `CHECK (>= 0)`. Solo lo cambia el dueño (PA-33). |
| isActive | Boolean | ✅ | |
| createdAt / updatedAt | DateTime | ✅ | |

Restricciones: `CREATE UNIQUE INDEX subcategories_category_name_ci ON subcategories (category_id, lower(name));` (en el SQL de la migración; sirve también como índice de `categoryId`). Una subcategoría no cambia de categoría (la API no lo permite).

**Margen que se usa** = `Product.marginPercent` ?? `Subcategory.marginPercent` ?? `Category.marginPercent`.

### 2.6 `Supplier` (suppliers) — proveedores

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| name | String(80) | ✅ | **Único sin distinguir mayúsculas** (etapa 5): `CREATE UNIQUE INDEX suppliers_name_ci ON suppliers (lower(name));` (como categorías). |
| phone | String(10) | | Teléfono / WhatsApp: **10 dígitos nacionales** (código de área sin 0 + número sin 15), etapa 5. El link de WhatsApp usa `549` + `phone` (`docs/api/proveedores.md` 4). `CHECK (phone ~ '^[0-9]{10}$')`. |
| email | String(120) | | |
| taxId | String(11) | | CUIT, 11 dígitos sin guiones (la API valida el dígito verificador). `CHECK (tax_id ~ '^[0-9]{11}$')`. **No es único** (H-58 b: se permite repetir con confirmación). |
| visitDays | `Weekday[]` | ✅ | Días de visita (`MON`…`SUN`). Default lista vacía. |
| notes | String(500) | | |
| isActive | Boolean | ✅ | |
| createdAt / updatedAt | DateTime | ✅ | |

El **saldo** de la cuenta corriente no se guarda acá: se calcula sumando `SupplierAccountEntry` (2.20).
Índices: `suppliers_name_ci`, `taxId` (para avisar si se repite, H-58). Crean, editan, desactivan y reactivan proveedores encargado y dueño (PRV-06; reactivar: H-59 a). Un proveedor desactivado conserva saldo y productos y no recibe compras nuevas (H-59 a).

### 2.7 `Product` (products) — productos

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| name | String(120) | ✅ | Nombre para buscar y mostrar. |
| barcode | String(50) | | Código de barras. Uno por producto (PA-11). **Único** cuando existe (entre activos y desactivados). |
| saleUnit | `SaleUnit` | ✅ | `UNIT` (por unidad) o `KG` (por peso). |
| subcategoryId | Int → Subcategory | ✅ | Subcategoría fija. La categoría sale de la subcategoría. |
| defaultSupplierId | Int → Supplier | | Proveedor habitual, uno (PA-04). **Se agrega en la etapa 5** con su propia migración (plan, R2). Se asigna desde la ficha del producto o desde el proveedor (`docs/api/proveedores.md` 6). "Varios" no tiene. Una compra no lo cambia (H-60 a). |
| netCostPrice | Decimal(14,2) | ✅ | **Costo neto** actual (sin IVA), por unidad o por kg. Es el **último** pagado (PA-05). Default 0. `CHECK (>= 0)`. |
| costPrice | Decimal(14,2) | ✅ | **Costo final** actual (neto + IVA de la última compra). Default 0. `CHECK (cost_price >= net_cost_price)`. |
| vatRatePercent | Decimal(5,2) | ✅ | **IVA de venta** del producto. Default `21.00`, editable (PA-13). No cambia lo que se cobra; se usa para la ganancia neta y para ARCA a futuro. |
| marginPercent | Decimal(6,2) | | Margen propio. `NULL` = usa el de la subcategoría o la categoría. `CHECK (>= 0)`. Solo lo cambia el dueño (H-05 a, aprobada); el cambio queda en `PriceChange` y `AuditLog` (`PRICE_CHANGE`). |
| salePrice | Decimal(14,2) | ✅ | **Precio de venta final** (con IVA), por unidad o por kg. Se **guarda**; el margen solo **sugiere** (PA-21). `CHECK (>= 0)`. |
| stockQuantity | Decimal(12,3) | ✅ | Stock actual. **Puede ser negativo** (R2). Default 0. Resumen de `StockMovement` (D4). |
| minStock | Decimal(12,3) | ✅ | Stock mínimo. Default 0. `CHECK (>= 0)`. |
| unitsPerPack | Decimal(12,3) | | **Unidades por bulto sugeridas** para cargar compras (PA-06). `CHECK (> 0)`. Si se actualiza con el último valor usado en una compra: H-07. |
| isMiscellaneous | Boolean | ✅ | `true` solo para el producto especial **"Varios"** (PA-10): precio escrito a mano al vender, **sin stock**. Default `false`. |
| isActive | Boolean | ✅ | |
| createdAt / updatedAt | DateTime | ✅ | |

Restricciones e índices:
- `UNIQUE(barcode)` (PostgreSQL permite varios `NULL`).
- Un solo "Varios": `CREATE UNIQUE INDEX ON products (is_miscellaneous) WHERE is_miscellaneous;`
- `CHECK (vat_rate_percent >= 0 AND vat_rate_percent <= 100)`.
- "Varios" sin costo ni stock: `CHECK (NOT is_miscellaneous OR (net_cost_price = 0 AND cost_price = 0 AND stock_quantity = 0))` (H-09, STK regla 5).
- **Etapa 5:** "Varios" sin proveedor: `CHECK (NOT is_miscellaneous OR default_supplier_id IS NULL)`.
- Índices: `subcategoryId`, `defaultSupplierId` (etapa 5).
- Búsqueda por nombre (`docs/api/productos-stock.md` 6.1): sin distinguir mayúsculas **ni acentos**, con `ILIKE` sobre `unaccent(lower(name))`. La migración de la etapa 2 habilita la extensión `unaccent` (viene con PostgreSQL, también en el instalador de Windows). Si se vuelve lento, índice de trigramas (`pg_trgm`) sobre esa expresión (requiere envolver `unaccent` en una función `IMMUTABLE`).
- "Para reponer": `stockQuantity <= minStock` sobre productos activos y no "Varios" (PA-26), **también con mínimo 0** (H-30 a: con stock 0 o negativo aparecen).
- Un producto desactivado conserva su stock y se puede seguir ajustando (H-31 a); reactivarlo lo devuelve a la venta (H-26 a).
- El stock **nunca** se escribe directo: solo junto con un `StockMovement`, en la misma transacción (D4, `docs/api/productos-stock.md` 8).

El producto "Varios" se crea en la instalación (seed), en una categoría y subcategoría "Varios" (H-09), con costo 0 y precio 0 (el precio se escribe al vender). De "Varios" solo se editan `name` y `vatRatePercent` (H-32 a); no se desactiva.

### 2.8 `StockMovement` (stock_movements) — historial de stock

Cada cambio de stock es una fila. **Nunca se edita ni se borra.** El producto "Varios" no genera movimientos.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| productId | Int → Product | ✅ | |
| type | `StockMovementType` | ✅ | `SALE`, `SALE_VOID`, `PURCHASE`, `PURCHASE_VOID`, `ADJUSTMENT`. |
| quantity | Decimal(12,3) | ✅ | Con signo: `+` entra, `−` sale. `CHECK (quantity <> 0)`. |
| stockAfter | Decimal(12,3) | ✅ | Stock que quedó después del movimiento. |
| unitNetCost | Decimal(14,2) | | Costo neto del producto en ese momento (para valorizar roturas, faltantes o consumo propio). |
| adjustmentReason | `StockAdjustmentReason` | | Solo en ajustes (PA-27): `BREAKAGE` (rotura), `MISSING` (faltante: robo o pérdida), `COUNT_CORRECTION` (corrección por conteo), `INITIAL_LOAD` (carga inicial), `OWN_CONSUMPTION` (consumo propio), `OTHER`. |
| note | String(500) | | Obligatoria si el motivo es `OTHER`. |
| saleItemId | Int → SaleItem | | Línea de venta que lo generó. |
| purchaseItemId | Int → PurchaseItem | | Línea de compra que lo generó. |
| userId | Int → User | ✅ | Quién lo hizo. |
| createdAt | DateTime | ✅ | |

`CHECK`s:
- `type = 'ADJUSTMENT'` ⇔ `adjustment_reason IS NOT NULL`.
- `adjustment_reason = 'OTHER'` ⇒ `note IS NOT NULL`.
- `type IN ('SALE','SALE_VOID')` ⇒ `sale_item_id IS NOT NULL`; `type IN ('PURCHASE','PURCHASE_VOID')` ⇒ `purchase_item_id IS NOT NULL`.
- `SALE` y `PURCHASE_VOID` con `quantity < 0`; `SALE_VOID` y `PURCHASE` con `quantity > 0`.
- **Signo por motivo de ajuste (H-29 b):** `adjustment_reason IN ('BREAKAGE','MISSING','OWN_CONSUMPTION')` ⇒ `quantity < 0`; `adjustment_reason = 'INITIAL_LOAD'` ⇒ `quantity > 0`; `COUNT_CORRECTION` y `OTHER`, cualquier signo (≠ 0).
- **Conteo (H-28 b):** `adjustment_reason = 'COUNT_CORRECTION'` ⇒ `stock_after >= 0`. En un conteo el usuario escribe la cantidad contada; el backend guarda `quantity = contado − stock anterior` y `stockAfter = contado`. **No hace falta una columna `countedQuantity`**: lo contado es `stockAfter`. Si lo contado es igual al stock, no se guarda movimiento (`quantity <> 0`).

Índices: `(productId, createdAt)`, `createdAt`, `saleItemId`, `purchaseItemId`, `userId`. **Etapa 5:** se agrega la FK de `purchaseItemId` → `PurchaseItem` (la columna existe desde la etapa 2 sin FK).

### 2.9 `PriceChange` (price_changes) — historial de costos y precios

Una fila cada vez que cambia el costo (neto o final), el precio o el margen propio de un producto.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| productId | Int → Product | ✅ | |
| source | `PriceChangeSource` | ✅ | `MANUAL`, `PURCHASE`, `BULK_UPDATE`, `IMPORT`. |
| oldNetCostPrice / newNetCostPrice | Decimal(14,2) | ✅ | Costo neto antes y después. |
| oldCostPrice / newCostPrice | Decimal(14,2) | ✅ | Costo final antes y después. |
| oldSalePrice / newSalePrice | Decimal(14,2) | ✅ | Precio de venta (final) antes y después. |
| oldMarginPercent / newMarginPercent | Decimal(6,2) | | Margen propio antes y después (`NULL` = usaba / usa el heredado). |
| purchaseId | Int → Purchase | | Si vino de una compra. |
| bulkPriceUpdateId | Int → BulkPriceUpdate | | Si vino de un aumento masivo. |
| userId | Int → User | ✅ | |
| createdAt | DateTime | ✅ | |

`CHECK`: `source = 'PURCHASE'` ⇒ `purchase_id IS NOT NULL`; `source = 'BULK_UPDATE'` ⇒ `bulk_price_update_id IS NOT NULL`. **Etapa 6** (`docs/api/precios.md` 13): se reemplazan por la doble implicancia `((source = 'PURCHASE') = (purchase_id IS NOT NULL)) AND ((source = 'BULK_UPDATE') = (bulk_price_update_id IS NOT NULL))`, y se agregan `price_changes_something_changed_check` (al menos un valor distinto entre antes y después) y `price_changes_amounts_check` (importes `>= 0`; costo final `>=` neto, antes y después).
El **alta** de un producto no crea `PriceChange` (no hay valor anterior): sus valores iniciales quedan en `AuditLog` (`PRODUCT_CREATE`). En la etapa 2 las columnas `purchaseId` y `bulkPriceUpdateId` se pueden crear sin FK (las tablas llegan en las etapas 5 y 6) o agregarse en esas etapas; lo decide base-datos, manteniendo los `CHECK`.
Índices: `(productId, createdAt)`, `createdAt`, `purchaseId`, `bulkPriceUpdateId`.
**Etapa 5:** FK de `purchaseId` → `Purchase`. Una compra crea **un** `PriceChange` `PURCHASE` por producto cuyo costo neto o final cambió, con precio y margen iguales antes y después (en la etapa 5 la compra no cambia precios, R3; la etapa 6 agrega elegir el precio).
**Etapa 6:** FK de `bulkPriceUpdateId` → `BulkPriceUpdate`. El precio elegido **después** de una compra (COM-06, `docs/api/precios.md` 8.2) crea **otra** fila `PURCHASE` de la misma compra, con el costo igual y el precio distinto: la fila del costo es la primera (menor `id`) de ese producto en esa compra. Un aumento masivo crea una fila `BULK_UPDATE` por producto. El historial por producto (PRE-06) es `GET /api/products/:id/price-changes`.
Los cambios de IVA del producto se registran en `AuditLog` (no afectan precios).

### 2.10 `BulkPriceUpdate` (bulk_price_updates) — aumentos masivos

Cabecera de cada aumento; el detalle por producto queda en `PriceChange`. **Etapa 6** (`docs/api/precios.md` 4 a 7 y 13; ADR 007). Decisiones del dueño H-72 a H-76 (2026-11-27, `requisitos.md` 7.10): ya están en esta tabla.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | También es el número de aumento. |
| scope | `BulkUpdateScope` | ✅ | `SUPPLIER` (por proveedor habitual) o `CATEGORY`. |
| supplierId | Int → Supplier | | Obligatorio si `scope = SUPPLIER`. |
| categoryId | Int → Category | | Obligatorio si `scope = CATEGORY`. |
| subcategoryId | Int → Subcategory | | Opcional, solo con `scope = CATEGORY`: el aumento se limita a una subcategoría (H-74 c). Que sea de esa categoría lo controla el backend. |
| target | `BulkUpdateTarget` | ✅ | Elegido en cada aumento (PA-23): `COST` (sube costo neto y final en el mismo %, y el precio se recalcula con margen, IVA y redondeo; el precio cambia solo si el sugerido es más alto que el actual, si no queda igual y el costo sube igual, H-72 a) o `SALE_PRICE` (sube el precio y se redondea hacia arriba). |
| percent | Decimal(6,2) | ✅ | `CHECK (percent > 0 AND percent <= 100)`: **solo aumentos** (PA-23), hasta 100 % por aumento (H-75 a). |
| priceRoundingStep | Decimal(14,2) | ✅ | Paso de redondeo usado (copia de `Setting`), para explicar los precios después. `CHECK (>= 0)`. |
| productsAffected | Int | ✅ | Cantidad de productos modificados (sin los destildados). `CHECK (> 0)`. |
| productsExcluded | Int | ✅ | Cantidad de productos destildados en la vista previa, que no se tocaron (H-74 c). Default 0. `CHECK (>= 0)`. Cuáles fueron queda en la auditoría (`excludedProductIds`). |
| previewHash | Char(64) | ✅ | Huella de la vista previa confirmada (ADR 007). `CHECK (preview_hash ~ '^[0-9a-f]{64}$')`. |
| clientRequestId | Uuid | ✅ | Contra doble clic y reintentos, como `Sale` y `Purchase`. **Único.** |
| requestHash | Char(64) | ✅ | SHA-256 del pedido validado; nunca sale en la API. |
| userId | Int → User | ✅ | |
| createdAt | DateTime | ✅ | |

`CHECK`: `(scope = 'SUPPLIER' AND supplier_id IS NOT NULL AND category_id IS NULL AND subcategory_id IS NULL) OR (scope = 'CATEGORY' AND category_id IS NOT NULL AND supplier_id IS NULL)`.
Índices: `UNIQUE(clientRequestId)`, `supplierId`, `categoryId`, `subcategoryId`, `userId`, `createdAt`.
La vista previa no se guarda: se calcula, se muestra con su huella y solo al confirmar se crea el registro (ADR 007). Un aumento no se anula.

### 2.11 `CashSession` (cash_sessions) — caja por turno

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| shift | `Shift` | ✅ | Turno: `MORNING` (Mañana), `AFTERNOON` (Tarde), `NIGHT` (Noche). Se elige al abrir (PA-32). |
| businessDate | Date | ✅ | Día de trabajo, calculado con `openedAt` y la hora de corte (1.5). |
| openedById | Int → User | ✅ | Quién abrió. |
| openedAt | DateTime | ✅ | |
| openingCash | Decimal(14,2) | ✅ | Efectivo inicial, lo escribe quien abre (PA-30). `CHECK (>= 0)`. |
| status | `CashSessionStatus` | ✅ | `OPEN` o `CLOSED`. |
| closedById | Int → User | | Quién cerró (puede no ser quien abrió: H-04). |
| closedAt | DateTime | | |
| countedCash | Decimal(14,2) | | Efectivo contado a ciegas (solo efectivo, PA-28). |
| expectedCash | Decimal(18,2) | | Efectivo esperado, **calculado y guardado al cerrar** (foto fija). |
| difference | Decimal(18,2) | | `countedCash − expectedCash`. Negativo = faltante. La API solo lo muestra a encargado y dueño; solo se informa (PA-30). |
| previousCashSessionId | Int → CashSession | | Cierre inmediatamente anterior a esta apertura, guardado al abrir. Null si no había. |
| openingDifference | Decimal(18,2) | | `openingCash − countedCash` de esa caja anterior, guardado al abrir (foto fija). Null si no había. Solo lo ven encargado y dueño. |
| closingNote | String | | Nota de quien cierra (opcional, la escribe al cerrar). |
| createdAt / updatedAt | DateTime | ✅ | |

`CHECK`s:
- Si `status = 'CLOSED'` ⇒ `closed_at`, `closed_by_id`, `counted_cash`, `expected_cash` y `difference` no nulos; si `OPEN` ⇒ todos nulos.
- `opening_cash >= 0`; `counted_cash IS NULL OR counted_cash >= 0`.
- **Etapa 4:** `difference IS NULL OR difference = counted_cash - expected_cash`.
- **Etapa 4:** `status = 'CLOSED' OR closing_note IS NULL`.
- **Etapa 4: se quita** `expected_cash >= 0` (estaba en la migración de la etapa 3). El esperado **puede ser negativo**: por ejemplo, abrir con $0 y anular una venta en efectivo de otro turno (la devolución sale de esta caja y el sistema no controla que haya efectivo, `docs/api/ventas.md` 7). Con ese `CHECK`, cerrar esa caja fallaría y, como hay una sola caja abierta, no se podría abrir otra.

Quién cierra: quien la abrió, un encargado o el dueño, contando a ciegas igual (H-04 b). La API no muestra `expectedCash` ni `difference` (ni `openingCash`) al empleado en ninguna respuesta (`docs/api/caja.md` 2.1).

**Una sola caja abierta en todo el kiosco** (PA-02), con índice único parcial en el SQL de la migración:
`CREATE UNIQUE INDEX cash_sessions_single_open ON cash_sessions ((true)) WHERE status = 'OPEN';`
Si dos personas intentan abrir caja a la vez, la base rechaza la segunda.

Cálculo al cerrar (en una transacción):
`expectedCash = openingCash + Σ (amount + surchargeAmount) de los pagos en efectivo de las ventas de esta caja + Σ CashMovement IN − Σ CashMovement OUT`.
- "En efectivo" = medio con `kind = CASH`. Su recargo es siempre 0 (`CHECK` de `payment_methods`), así que la suma es la de `amount`: **el recargo del crédito no entra** (queda en el posnet). Es la misma cuenta que usa la anulación para devolver (`Σ chargedAmount` en efectivo).
- **El vuelto no entra:** `SalePayment.amount` en efectivo es lo que queda en la caja, no lo que entregó el cliente.
- `difference = countedCash − expectedCash` (negativo = faltante). Los dos se guardan al cerrar y no se recalculan.
- Ejemplos numéricos: `docs/api/caja.md` 9.2.

Las ventas anuladas **siguen contando** acá: su devolución en efectivo es un `CashMovement` de salida (`SALE_VOID_REFUND`) en la caja abierta al anular (PA-17). Así una caja cerrada nunca cambia.

Índices: `cash_sessions_single_open`, `businessDate`, `(openedById, openedAt)`.

### 2.12 `CashSessionNote` (cash_session_notes) — notas agregadas a un cierre

Un cierre no se corrige; solo se le **agregan notas** (PA-30). Solo se agregan filas.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| cashSessionId | Int → CashSession | ✅ | |
| note | String | ✅ | Hasta 500 caracteres (lo valida la API). `CHECK (btrim(note) <> '')`. |
| userId | Int → User | ✅ | Encargado o dueño (CAJ-08: los que ven la diferencia). También desde afuera (ADR 003 punto 6). |
| createdAt | DateTime | ✅ | |

Índices: `cashSessionId`, `userId` (toda FK lleva índice, 1.6).
Solo se agregan a cajas **cerradas** (CAJ-08: "a un cierre hecho"): lo controla el backend, porque un `CHECK` no puede mirar otra tabla. Sin `updatedAt`: no se editan ni se borran.

### 2.13 `CashMovement` (cash_movements) — ingresos y salidas de efectivo

Los registran encargado y dueño (PA-29), nunca desde afuera del local (PA-01).

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| cashSessionId | Int → CashSession | ✅ | Caja abierta en la que se registró. |
| direction | `CashDirection` | ✅ | `IN` (ingreso) u `OUT` (salida). |
| reason | `CashMovementReason` | ✅ | (PA-29) `SUPPLIER_PAYMENT` (pago a proveedor), `OWNER_WITHDRAWAL` (retiro del dueño), `EXPENSE` (gasto), `CASH_CONTRIBUTION` (aporte de cambio), `SALE_VOID_REFUND` (devolución por anulación), `OTHER`; **cierre de la etapa 5 (H-65):** `SUPPLIER_REFUND` (devolución del proveedor, siempre `IN`). |
| description | String | ✅ | Detalle escrito por el usuario (ej.: "Pago luz"). En `SALE_VOID_REFUND` lo arma el sistema ("Anulación de la venta #N"). |
| amount | Decimal(14,2) | ✅ | Siempre positivo; el sentido lo da `direction`. `CHECK (amount > 0)`. |
| supplierAccountEntryId | Int → SupplierAccountEntry | | Si es un pago a proveedor (`SUPPLIER_PAYMENT`) o una devolución del proveedor (`SUPPLIER_REFUND`). **Único.** La FK se agrega en la etapa 5 (la columna existe desde la etapa 3). |
| saleId | Int → Sale | | Si es la devolución de una venta anulada. |
| userId | Int → User | ✅ | Quién lo registró. |
| createdAt | DateTime | ✅ | |

`CHECK`s (sentido de cada motivo):
- `SUPPLIER_PAYMENT` ⇒ `direction = 'OUT' AND supplier_account_entry_id IS NOT NULL`.
- `SALE_VOID_REFUND` ⇒ `direction = 'OUT' AND sale_id IS NOT NULL`.
- **Cierre de la etapa 5 (H-65):** `SUPPLIER_REFUND` ⇒ `direction = 'IN' AND supplier_account_entry_id IS NOT NULL`.
- `OWNER_WITHDRAWAL`, `EXPENSE` ⇒ `direction = 'OUT'`.
- `CASH_CONTRIBUTION` ⇒ `direction = 'IN'`.
- `OTHER` ⇒ cualquiera de los dos.
- **Etapa 4:** `sale_id IS NULL OR reason = 'SALE_VOID_REFUND'` y `supplier_account_entry_id IS NULL OR reason = 'SUPPLIER_PAYMENT'` (cada vínculo solo con su motivo). **Cierre de la etapa 5:** este último pasa a `reason IN ('SUPPLIER_PAYMENT','SUPPLIER_REFUND')` (SQL en `docs/api/proveedores.md` 15.7).
- **Etapa 4:** `btrim(description) <> ''` (CAJ-06: descripción obligatoria).

**A mano** (encargado y dueño) solo se registran `OWNER_WITHDRAWAL`, `EXPENSE`, `CASH_CONTRIBUTION` y `OTHER` (`docs/api/caja.md` 11). `SALE_VOID_REFUND` lo crea solo la anulación de una venta; `SUPPLIER_PAYMENT` lo crea solo el pago a proveedor con `paymentSource = CASH_REGISTER` (pago suelto o "pagar ahora" de una compra; CAJ-07, `docs/api/proveedores.md` 8), siempre en la caja abierta y nunca desde afuera; `SUPPLIER_REFUND` lo crea solo la devolución del proveedor con `paymentSource = CASH_REGISTER` (H-65, `docs/api/proveedores.md` 15, `docs/api/caja.md` 11.4), con las mismas reglas. Los movimientos no se editan ni se borran.

Índices: `cashSessionId`, `createdAt`, `saleId`, `userId`; `UNIQUE(supplierAccountEntryId)`; **etapa 4:** índice único parcial `cash_movements_one_refund_per_sale ON cash_movements (sale_id) WHERE reason = 'SALE_VOID_REFUND'` (una sola devolución por venta; en SQL, para no cambiar la relación de Prisma).

### 2.14 `Sale` (sales) — ventas

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | También es el **número de venta**. |
| cashSessionId | Int → CashSession | ✅ | La caja abierta (única) al momento de cobrar. |
| userId | Int → User | ✅ | Quién vendió (cualquier usuario, PA-02). |
| clientRequestId | Uuid | ✅ | Identificador que genera la pantalla por carrito, para que un doble clic o un reintento no creen dos ventas (etapa 3, `docs/api/ventas.md` 2.4). **Único.** |
| requestHash | Char(64) | ✅ | SHA-256 del pedido de cobro ya validado. Si llega el mismo `clientRequestId` con otro pedido, se rechaza (`409`). Nunca se devuelve en la API. |
| businessDate | Date | ✅ | Día de trabajo, calculado con `createdAt` y la hora de corte (1.5). |
| status | `SaleStatus` | ✅ | `COMPLETED` o `VOIDED` (anulada). |
| subtotal | Decimal(18,2) | ✅ | Suma de `lineSubtotal` (pesos enteros). |
| discountAmount | Decimal(18,2) | ✅ | Descuento manual sobre el total, en $ (pesos enteros). Default 0. (PA-15) |
| discountPercent | Decimal(6,2) | | Si el descuento se cargó en %, el % usado (informativo). |
| discountReason | String | | Motivo opcional. |
| surchargeAmount | Decimal(18,2) | ✅ | Suma de los recargos de los pagos. Default 0. |
| total | Decimal(18,2) | ✅ | Lo cobrado: `subtotal − discountAmount + surchargeAmount`. |
| voidedAt | DateTime | | |
| voidedById | Int → User | | Quién anuló (encargado o dueño). |
| voidReason | String | | Motivo de la anulación. |
| createdAt | DateTime | ✅ | Fecha y hora de la venta. |

`CHECK`s:
- `subtotal > 0`; `discount_amount >= 0 AND discount_amount < subtotal` (H-10 b, aprobada: no hay ventas de $0).
- `surcharge_amount >= 0`.
- `total = subtotal - discount_amount + surcharge_amount`.
- `status = 'VOIDED'` ⇔ (`voided_at`, `voided_by_id` y `void_reason` no nulos).

Índices: `businessDate` (reportes), `createdAt`, `cashSessionId`, `(userId, createdAt)`, `voidedById`; `UNIQUE(clientRequestId)`.

### 2.15 `SaleItem` (sale_items) — líneas de venta (con "foto" de precio, costo e IVA)

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| saleId | Int → Sale | ✅ | |
| productId | Int → Product | ✅ | |
| productName | String | ✅ | Nombre del producto **al vender**. |
| customDescription | String | | Solo "Varios": qué se vendió (opcional, propuesto en H-09). |
| saleUnit | `SaleUnit` | ✅ | Unidad al vender. |
| quantity | Decimal(12,3) | ✅ | `CHECK (quantity > 0)`. Peso escrito a mano para productos por kg (PA-09). |
| unitPrice | Decimal(14,2) | ✅ | Precio final **congelado** al vender (en "Varios", el escrito a mano). |
| unitNetCost | Decimal(14,2) | ✅ | Costo neto **congelado** al vender (0 en "Varios"). Base de la ganancia. |
| unitCost | Decimal(14,2) | ✅ | Costo final **congelado** al vender (por si H-17 elige valorizar con costo final). |
| vatRatePercent | Decimal(5,2) | ✅ | IVA del producto **congelado** al vender. |
| lineSubtotal | Decimal(14,2) | ✅ | `quantity × unitPrice`, redondeado al **peso entero** (PA-20, H-06). |
| discountAmount | Decimal(14,2) | ✅ | Parte del descuento de la venta que le toca a esta línea (reparto proporcional, D6). Default 0. |
| lineTotal | Decimal(14,2) | ✅ | `lineSubtotal − discountAmount`. Lo cobrado por esta línea, **con IVA** y sin recargo. |
| lineNetTotal | Decimal(14,2) | ✅ | `lineTotal ÷ (1 + vatRatePercent/100)`, a centavos. Lo cobrado **sin IVA**. Base de la ganancia y de ARCA. |

`CHECK`s: `unit_price >= 0`, `unit_net_cost >= 0`, `unit_cost >= unit_net_cost`, `discount_amount >= 0`, `line_total = line_subtotal - discount_amount`, `line_net_total <= line_total`.
Índices: `saleId`, `productId`.

**Ganancia de la línea** (PA-13, PA-31) = `lineNetTotal − quantity × unitNetCost`. El recargo no entra.
Ejemplo: se cobran $1.210 por un producto con IVA 21% y costo neto $700 → `lineNetTotal` = $1.000 → ganancia $300.

### 2.16 `SalePayment` (sale_payments) — pagos de la venta (pago mixto y recargo)

Una venta tiene **uno o más** pagos (H-10 b: no hay ventas de $0). La pantalla manda `amount` (**sin** recargo); el monto con recargo que se cobra con ese medio (`amount + surchargeAmount`, lo del posnet, H-13) no se guarda: se calcula en la respuesta como `chargedAmount` (`docs/api/ventas.md` 2.2).

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| saleId | Int → Sale | ✅ | |
| paymentMethodId | Int → PaymentMethod | ✅ | |
| amount | Decimal(14,2) | ✅ | Parte de la venta (ya con el descuento) que cubre este pago, **sin** recargo. `CHECK (amount > 0)`. |
| surchargeBase | Decimal(14,2) | ✅ | Lo que valía esta parte **antes del descuento**: `amount × subtotal ÷ (subtotal − discountAmount)`, a centavos. Igual a `amount` si no hubo descuento. |
| surchargePercent | Decimal(6,2) | ✅ | % de recargo del medio de pago, **congelado** al vender (0 salvo crédito). |
| surchargeAmount | Decimal(14,2) | ✅ | `surchargeBase × surchargePercent / 100`, redondeado al **peso entero**. `CHECK (>= 0)`. |

**Regla del recargo (PA-14): se calcula antes del descuento y solo sobre la parte pagada con crédito.**
Ejemplo (pago mixto): subtotal $10.000, descuento $1.000 → quedan $9.000.

| Pago | amount | surchargeBase | % | surchargeAmount | Se cobra |
|---|---:|---:|---:|---:|---:|
| Efectivo | 4.500 | 5.000 | 0 | 0 | 4.500 |
| Crédito | 4.500 | 5.000 | 10 | 500 | 5.000 (en el posnet) |
| **Venta** | 9.000 | | | **500** | **9.500** = `Sale.total` |

Con todo en crédito: `amount` 9.000 → `surchargeBase` 10.000 → recargo 1.000 → total $10.000. (Reparto proporcional en pago mixto: H-11 a, aprobada.)

Reglas que valida el backend en la transacción (cruzan filas, no se pueden poner en un `CHECK`): `Σ amount = subtotal − discountAmount` y `Σ surchargeAmount = sale.surchargeAmount`.
Índices: `saleId`, `paymentMethodId`.

### 2.17 `Purchase` (purchases) — compras

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| supplierId | Int → Supplier | ✅ | |
| clientRequestId | Uuid | ✅ | **Etapa 5.** Identificador que genera la pantalla por formulario, para que un doble clic o un reintento no carguen dos veces la compra (como `Sale`, `docs/api/compras.md` 5.3). **Único.** |
| requestHash | Char(64) | ✅ | **Etapa 5.** SHA-256 del pedido ya validado; mismo id con otro pedido → `409`. Nunca se devuelve en la API. |
| documentType | `PurchaseDocumentType` | ✅ | `INVOICE` (factura), `DELIVERY_NOTE` (remito), `OTHER`. |
| documentNumber | String(30) | | Número de factura/remito (opcional, COM-01). |
| documentDate | Date | ✅ | Fecha del comprobante (no futura, H-61 a). Es la fecha del movimiento `PURCHASE` de la cuenta corriente. |
| netTotal | Decimal(14,2) | ✅ | Suma de `lineNetTotal`. |
| vatTotal | Decimal(14,2) | ✅ | IVA de la compra, **calculado por alícuota** sobre la suma de los netos de cada alícuota (como una factura A): `Σ R-1(Σ lineNetTotal de la alícuota × alícuota/100)` (etapa 5, `docs/api/compras.md` 4.2). No es la suma de `lineTotal − lineNetTotal` (podría diferir en centavos de la factura). |
| otherChargesAmount | Decimal(14,2) | ✅ | Percepciones, flete u otros cargos que suman a la deuda pero **no** al costo de los productos (**H-16 a, aprobada**). Default 0. `CHECK (>= 0)`. |
| total | Decimal(14,2) | ✅ | Lo que se le debe al proveedor: `netTotal + vatTotal + otherChargesAmount`. Mayor que 0 (H-63 a). |
| notes | String(500) | | |
| status | `PurchaseStatus` | ✅ | `CONFIRMED` o `VOIDED`. Una compra mal cargada se anula y se carga de nuevo; no se edita (PA-25). |
| userId | Int → User | ✅ | Quién la cargó. |
| voidedAt / voidedById / voidReason | | | Igual que en `Sale`. |
| createdAt | DateTime | ✅ | |

`CHECK`s: `total = net_total + vat_total + other_charges_amount`; `net_total >= 0`, `vat_total >= 0`, `total > 0` (etapa 5); `status = 'VOIDED'` ⇔ campos de anulación no nulos.
Índices: `UNIQUE(clientRequestId)`, `(supplierId, documentDate)`, `documentDate`, `(supplierId, documentType, documentNumber)` (para **avisar** si se carga dos veces el mismo comprobante: la API pide confirmación, `422 DUPLICATE_DOCUMENT`; no es único porque los remitos pueden repetir número), `userId`, `voidedById`.

### 2.18 `PurchaseItem` (purchase_items) — líneas de compra (por unidad o por bulto, neto + IVA)

Se guarda **lo que se cargó** (bultos o unidades) y también lo **convertido a unidades de venta**, que es lo que mueve stock y costos.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| purchaseId | Int → Purchase | ✅ | |
| productId | Int → Product | ✅ | |
| quantityMode | `PurchaseQuantityMode` | ✅ | `UNIT` (por unidad o kg) o `PACK` (por bulto), elegido en cada línea (PA-06). |
| packCount | Decimal(12,3) | | Solo `PACK`: cantidad de bultos, **entera** (etapa 5). `CHECK (> 0)`. |
| unitsPerPack | Decimal(12,3) | | Solo `PACK`: unidades por bulto **en esta compra** (sugeridas desde el producto, editables). `CHECK (> 0)`. |
| packNetCost | Decimal(14,2) | | Solo `PACK`: costo neto de un bulto. `CHECK (>= 0)`. |
| quantity | Decimal(12,3) | ✅ | Cantidad en **unidades de venta** (o kg). En `PACK` = `packCount × unitsPerPack`. `CHECK (> 0)`. |
| unitNetCost | Decimal(14,2) | ✅ | Costo neto por unidad. En `PACK` = `R-1(packNetCost ÷ unitsPerPack)` (al centavo, mitad hacia arriba; el error es de medio centavo por unidad como mucho y **no** cambia el total de la línea). `CHECK (>= 0)`. |
| vatRatePercent | Decimal(5,2) | ✅ | IVA de esta línea según la factura (sugerido desde el producto; 0 si la factura no discrimina IVA). |
| unitCost | Decimal(14,2) | ✅ | Costo final por unidad = `R-1(unitNetCost × (1 + vatRatePercent/100))`, desde el `unitNetCost` ya redondeado (misma función que el costo cargado a mano). Lo calcula el sistema. |
| lineNetTotal | Decimal(14,2) | ✅ | En `UNIT` = `R-1(quantity × unitNetCost)`; en `PACK` = `packCount × packNetCost` (exacto: así coincide con la factura aunque el costo por unidad tenga redondeo). |
| lineTotal | Decimal(14,2) | ✅ | `R-1(lineNetTotal × (1 + vatRatePercent/100))`. **Informativo** desde la etapa 5: el IVA de la compra se calcula por alícuota (2.17). |
| previousNetCostPrice | Decimal(14,2) | ✅ | Costo neto que tenía el producto antes (para el aviso "subió X%"). |
| previousCostPrice | Decimal(14,2) | ✅ | Costo final que tenía el producto antes. |

`CHECK`s:
- `quantity_mode = 'PACK'` ⇔ (`pack_count`, `units_per_pack` y `pack_net_cost` no nulos).
- `quantity_mode = 'PACK'` ⇒ `quantity = pack_count * units_per_pack`.
- **Etapa 5:** `quantity_mode = 'PACK'` ⇒ `line_net_total = pack_count * pack_net_cost` y `pack_count = trunc(pack_count)`.
- `vat_rate_percent BETWEEN 0 AND 100`; `line_total >= line_net_total`.
- **Etapa 5:** `unit_cost >= unit_net_cost`; `line_net_total >= 0`.

Índices: `purchaseId`, `productId`.
El mismo producto puede estar en dos líneas (H-64 a); el costo que queda en el producto es el de la última línea con costo > 0. Una línea con costo 0 no cambia el costo del producto (H-63 a).

### 2.19 `PurchaseAttachment` (purchase_attachments) — fotos/archivos de la factura

Los archivos se guardan **en disco** (carpeta `UPLOADS_DIR` de `.env`), no dentro de la base.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| purchaseId | Int → Purchase | ✅ | |
| originalFileName | String(120) | ✅ | Nombre con el que se subió, limpio (sin carpetas ni caracteres de control). **Solo para mostrar**: nunca se usa para armar una ruta. |
| storedFileName | String(40) | ✅ | Nombre generado por el sistema: 32 caracteres hexadecimales aleatorios + extensión **del tipo detectado**. **Único.** `CHECK (stored_file_name ~ '^[0-9a-f]{32}\.(jpg|png|pdf)$')`. Nunca sale en la API. |
| mimeType | String | ✅ | El **detectado por los primeros bytes** (ADR 005), no el que manda el navegador. `CHECK (mime_type IN ('image/jpeg','image/png','application/pdf'))`. |
| sizeBytes | Int | ✅ | `CHECK (size_bytes > 0)`. Máximo `UPLOAD_MAX_MB` (10 MB), lo controla la API. |
| uploadedById | Int → User | ✅ | |
| createdAt | DateTime | ✅ | |
| deletedAt | DateTime | | **Etapa 5 (H-54 b).** Borrado lógico: la fila queda (qué hubo, quién lo subió y quién lo borró) y el **archivo se borra del disco** (`docs/api/compras.md` 8.4). Nulo = vigente. |
| deletedById | Int → User | | Quién lo borró (encargado o dueño). |

`CHECK ((deleted_at IS NULL) = (deleted_by_id IS NULL))`.
Índices: `purchaseId`; `UNIQUE(storedFileName)`; `uploadedById`; `deletedById`. Hasta 10 adjuntos **vigentes** por compra (tope técnico de la API). Las listas y el detalle solo muestran los vigentes. Las copias de seguridad incluyen esta carpeta. Detalle: ADR 005.

### 2.20 `SupplierAccountEntry` (supplier_account_entries) — cuenta corriente con proveedores

Cada fila es un movimiento "debe/haber". **Saldo = suma de `amount`**: positivo = le debemos.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| supplierId | Int → Supplier | ✅ | |
| type | `SupplierEntryType` | ✅ | `OPENING_BALANCE` (saldo inicial, etapa 5), `PURCHASE` (suma deuda), `PAYMENT` (pago), `PURCHASE_VOID` (anulación de compra), `REFUND` (devolución del proveedor, cierre de la etapa 5, H-65: `+`, baja el saldo a favor), `ADJUSTMENT` (corrección). |
| amount | Decimal(14,2) | ✅ | Con signo: `+` aumenta la deuda, `−` la reduce. `CHECK (amount <> 0)`. |
| entryDate | Date | ✅ | Fecha del movimiento. En `PURCHASE`, la del comprobante; en `PURCHASE_VOID`, la de la anulación; en un pago con efectivo de la caja, hoy. |
| purchaseId | Int → Purchase | | Para `PURCHASE` y `PURCHASE_VOID`, y para el pago hecho con "pagar ahora" (PA-07). |
| paymentSource | `SupplierPaymentSource` | | Solo pagos (PA-08) y devoluciones (por dónde entró la plata, H-65): `CASH_REGISTER` (efectivo de la caja: genera `CashMovement`), `CASH_OUTSIDE_REGISTER` (efectivo de afuera de la caja), `BANK_TRANSFER`, `OTHER`. |
| reference | String(100) | | Ej.: número de transferencia. |
| description | String(200) | | En `ADJUSTMENT`, el **motivo** (obligatorio). |
| clientRequestId | Uuid | | **Etapa 5.** Solo en los pagos sueltos (`POST /api/suppliers/:id/payments`) y, siempre, en las devoluciones (`POST /api/suppliers/:id/refunds`): evita registrar dos veces lo mismo (`docs/api/proveedores.md` 8.3 y 15.5). **Único** (PostgreSQL permite varios `NULL`). |
| requestHash | Char(64) | | **Etapa 5.** Huella del pedido del pago; nula si `clientRequestId` es nulo. Nunca se devuelve en la API. |
| userId | Int → User | ✅ | |
| createdAt | DateTime | ✅ | |

`CHECK`s:
- `PURCHASE`: `amount > 0 AND purchase_id IS NOT NULL`.
- `PURCHASE_VOID`: `amount < 0 AND purchase_id IS NOT NULL`.
- `PAYMENT`: `amount < 0 AND payment_source IS NOT NULL`.
- `payment_source IS NULL` si `type <> 'PAYMENT'` (**cierre de la etapa 5:** si `type NOT IN ('PAYMENT','REFUND')`).
- **Cierre de la etapa 5 (H-65):** `REFUND`: `amount > 0 AND payment_source IS NOT NULL AND purchase_id IS NULL AND client_request_id IS NOT NULL`.
- **Etapa 5:** `type IN ('OPENING_BALANCE','ADJUSTMENT')` ⇒ `purchase_id IS NULL`.
- **Etapa 5:** `type = 'ADJUSTMENT'` ⇒ `description IS NOT NULL AND btrim(description) <> ''` (motivo obligatorio).
- **Etapa 5:** `client_request_id IS NULL OR type = 'PAYMENT'` (**cierre de la etapa 5:** `type IN ('PAYMENT','REFUND')`); `(client_request_id IS NULL) = (request_hash IS NULL)`.

Restricciones e índices: índice único parcial `UNIQUE (purchase_id, type) WHERE type IN ('PURCHASE','PURCHASE_VOID')` (una deuda y como mucho una anulación por compra), **etapa 5:** índice único parcial `UNIQUE (supplier_id) WHERE type = 'OPENING_BALANCE'` (un saldo inicial por proveedor), `UNIQUE(clientRequestId)`, `(supplierId, entryDate)`, `purchaseId`, `userId`. **Etapa 7:** el reporte de deuda con proveedores "a una fecha" (H-78 b, `docs/api/reportes.md` 5.7) suma `amount` con `entryDate <= fecha` usando el mismo índice `(supplierId, entryDate)`; sin columnas nuevas.

**Quién crea cada tipo** (`docs/api/proveedores.md` 7): `OPENING_BALANCE` y `ADJUSTMENT` solo el dueño (decisión del plan, sección 5 punto 5), con cualquier signo; `PURCHASE` y `PURCHASE_VOID`, la compra y su anulación; `PAYMENT`, encargado y dueño (con `CASH_REGISTER`, solo en el local); `REFUND`, encargado y dueño (H-70 a, también con el proveedor desactivado), con cualquiera de los 4 orígenes (H-67 b), sin compra (H-69 a), con `CASH_REGISTER` solo en el local y con su `CashMovement` `IN` / `SUPPLIER_REFUND`. Los movimientos no se editan ni se borran: un error se corrige con un `ADJUSTMENT`.

### 2.21 `AuditLog` (audit_logs) — auditoría

**Solo se agregan filas**; el sistema no ofrece editarlas ni borrarlas.

| Campo | Tipo | Oblig. | Descripción |
|---|---|:---:|---|
| id | Int | ✅ | |
| userId | Int → User | | Quién (vacío en un login fallido con usuario inexistente, en un acceso rechazado sin sesión y en lo que hace el script `owner:reset`). |
| action | String | ✅ | Ej.: `SALE_VOID`, `DISCOUNT_APPLIED`, `STOCK_ADJUST`, `PRICE_CHANGE`, `BULK_PRICE_UPDATE`, `PRODUCT_CREATE`, `PRODUCT_UPDATE` (incluye cambios de IVA, subcategoría y desactivación), `CATEGORY_CREATE`, `CATEGORY_UPDATE`, `SUBCATEGORY_CREATE`, `SUBCATEGORY_UPDATE` (incluyen cambios de margen), `PRODUCT_IMPORT`, `CASH_SESSION_OPEN`, `CASH_SESSION_CLOSE`, `CASH_SESSION_NOTE`, `CASH_MOVEMENT_IN`, `CASH_MOVEMENT_OUT`, `PURCHASE_CREATE`, `PURCHASE_VOID`, `PURCHASE_ATTACHMENT_ADD`, `PURCHASE_ATTACHMENT_DELETE`, `SUPPLIER_CREATE`, `SUPPLIER_UPDATE`, `PRODUCT_SUPPLIER_ASSIGN`, `SUPPLIER_PAYMENT`, `SUPPLIER_REFUND` (cierre de la etapa 5, H-65), `SUPPLIER_OPENING_BALANCE`, `SUPPLIER_ACCOUNT_ADJUST` (etapa 5: `docs/api/compras.md` 10 y `docs/api/proveedores.md` 12), `PURCHASE_PRICE_UPDATE` (etapa 6: precios elegidos después de una compra, `docs/api/precios.md` 8.2), `REPORT_EXPORT` (etapa 7, **decidida (2026-12-02)**: toda exportación de un reporte a Excel; `details` con reporte, filtros y cantidad de filas, sin importes; `docs/api/reportes.md` 6.1), `LOGIN`, `LOGIN_FAILED`, `LOGIN_LOCKED`, `LOGOUT`, `ACCESS_DENIED`, `USER_CREATE`, `USER_UPDATE` (incluye desactivar, reactivar y cambio de rol), `PASSWORD_RESET`, `PASSWORD_CHANGE`, `PASSWORD_CHANGE_FAILED`, `SETTINGS_UPDATE`, `PAYMENT_METHOD_UPDATE` (etapa 3: recargo, activación y orden de un medio de pago), `BACKUP_RESTORE_TEST` y `BACKUP_KEY_CHANGED` (2026-12-10, copias cifradas: `entityType = Backup`, `channel = SCRIPT`, sin usuario; ADR 006 6.7). Instalador de Windows (2026-12-19, ADR 009; todas con `entityType = Setting` y `entityId = 1`): `SETUP_COMPLETE` (fin del asistente de primer uso, sección 11), `BACKUP_FOLDERS_CHANGED` (cambio de las carpetas de copias, `docs/api/primer-uso.md` 4.6) y `NETWORK_ACCESS_CHANGED` (acceso desde otros dispositivos prendido o apagado, sección 12). Detalle de los de login y usuarios en `docs/api/auth-usuarios.md`; `ACCESS_DENIED` en el ADR 003 punto 8. |
| entityType | String | ✅ | Tabla afectada (ej.: `Sale`). En `ACCESS_DENIED`, `Route`. |
| entityId | String | | Id del registro afectado. En `ACCESS_DENIED`, la ruta (ej.: `POST /api/sales`). |
| details | Json | | Valores antes/después y datos útiles (ej.: motivo). Nunca contraseñas ni tokens. |
| channel | `AccessChannel` | ✅ | Por qué puerta se hizo: `LOCAL` (mostrador y WiFi), `REMOTE` (Tailscale) o `SCRIPT` (consola de la PC: `owner:reset`, `backup:test-restore`, y el cambio de clave de las copias que detecta el propio servicio). Es lo que distingue un acceso remoto (H-01, ADR 003). |
| ipAddress | String | | IP de origen, **informativa**: en la puerta local, la del equipo; en la remota, la que informa `tailscale serve`; vacía en `SCRIPT`. Nunca se usa para decidir permisos (ADR 003 punto 8). |
| createdAt | DateTime | ✅ | |

Índices: `createdAt`, `(userId, createdAt)`, `(entityType, entityId)`, `(action, createdAt)` (para revisar logins fallidos y accesos rechazados).
**Etapa 8 (ADR 006 2.3):** el usuario de base de la aplicación (`kiosco_app`) solo tiene `SELECT` e `INSERT` sobre esta tabla (sin `UPDATE`, `DELETE` ni `TRUNCATE`). Solo el dueño la consulta, con el visor de `docs/api/copias-y-auditoria.md` 4.

### 2.22 Enums

| Enum | Valores |
|---|---|
| `UserRole` | `OWNER`, `MANAGER`, `EMPLOYEE` |
| `AccessChannel` | `LOCAL`, `REMOTE`, `SCRIPT` (ADR 003) |
| `PaymentMethodKind` | `CASH`, `TRANSFER`, `QR`, `DEBIT_CARD`, `CREDIT_CARD` |
| `SaleUnit` | `UNIT`, `KG` |
| `Weekday` | `MON`, `TUE`, `WED`, `THU`, `FRI`, `SAT`, `SUN` |
| `Shift` | `MORNING`, `AFTERNOON`, `NIGHT` |
| `StockMovementType` | `SALE`, `SALE_VOID`, `PURCHASE`, `PURCHASE_VOID`, `ADJUSTMENT` |
| `StockAdjustmentReason` | `BREAKAGE`, `MISSING`, `COUNT_CORRECTION`, `INITIAL_LOAD`, `OWN_CONSUMPTION`, `OTHER` |
| `PriceChangeSource` | `MANUAL`, `PURCHASE`, `BULK_UPDATE`, `IMPORT` |
| `BulkUpdateScope` | `SUPPLIER`, `CATEGORY` |
| `BulkUpdateTarget` | `COST`, `SALE_PRICE` |
| `CashSessionStatus` | `OPEN`, `CLOSED` |
| `CashDirection` | `IN`, `OUT` |
| `CashMovementReason` | `SUPPLIER_PAYMENT`, `OWNER_WITHDRAWAL`, `EXPENSE`, `CASH_CONTRIBUTION`, `SALE_VOID_REFUND`, `OTHER`, `SUPPLIER_REFUND` (cierre de la etapa 5) |
| `SaleStatus` | `COMPLETED`, `VOIDED` |
| `PurchaseDocumentType` | `INVOICE`, `DELIVERY_NOTE`, `OTHER` |
| `PurchaseStatus` | `CONFIRMED`, `VOIDED` |
| `PurchaseQuantityMode` | `UNIT`, `PACK` |
| `SupplierEntryType` | `OPENING_BALANCE` (etapa 5), `PURCHASE`, `PAYMENT`, `PURCHASE_VOID`, `ADJUSTMENT`, `REFUND` (cierre de la etapa 5) |
| `SupplierPaymentSource` | `CASH_REGISTER`, `CASH_OUTSIDE_REGISTER`, `BANK_TRANSFER`, `OTHER` |

---

## 3. Diagrama entidad-relación

Se muestran las claves y los campos principales; el detalle está en la sección 2.

```mermaid
erDiagram
    User ||--o{ CashSession : "abre"
    User ||--o{ Sale : "vende"
    User ||--o{ StockMovement : "registra"
    User ||--o{ AuditLog : "genera"
    User ||--o{ Session : "abre"

    Category ||--o{ Subcategory : "contiene"
    Subcategory ||--o{ Product : "clasifica"
    Supplier |o--o{ Product : "proveedor habitual"

    Product ||--o{ StockMovement : "historial"
    Product ||--o{ PriceChange : "historial"
    BulkPriceUpdate ||--o{ PriceChange : "detalle"
    Supplier |o--o{ BulkPriceUpdate : "por proveedor"
    Category |o--o{ BulkPriceUpdate : "por categoria"
    Subcategory |o--o{ BulkPriceUpdate : "por subcategoria"

    CashSession ||--o{ Sale : "contiene"
    CashSession ||--o{ CashMovement : "tiene"
    CashSession ||--o{ CashSessionNote : "notas"
    User ||--o{ CashSessionNote : "escribe"
    User ||--o{ CashMovement : "registra"
    Sale ||--|{ SaleItem : "lineas"
    Sale ||--o{ SalePayment : "pagos"
    PaymentMethod ||--o{ SalePayment : "medio"
    Product ||--o{ SaleItem : "vendido en"
    SaleItem ||--o{ StockMovement : "genera"
    Sale |o--o{ CashMovement : "devolucion"

    Supplier ||--o{ Purchase : "provee"
    Purchase ||--|{ PurchaseItem : "lineas"
    Purchase ||--o{ PurchaseAttachment : "adjuntos"
    Product ||--o{ PurchaseItem : "comprado en"
    PurchaseItem ||--o{ StockMovement : "genera"
    Purchase |o--o{ PriceChange : "cambia costo"

    Supplier ||--o{ SupplierAccountEntry : "cuenta corriente"
    Purchase |o--o{ SupplierAccountEntry : "deuda y pago"
    SupplierAccountEntry |o--o| CashMovement : "pago en efectivo"
    User ||--o{ Purchase : "carga"
    User ||--o{ SupplierAccountEntry : "registra"

    User {
        int id PK
        string username UK
        string role
        int tokenVersion
        boolean isActive
    }
    Setting {
        int id PK
        decimal priceRoundingStep
        int businessDayCutoffMinutes
    }
    PaymentMethod {
        int id PK
        string kind UK
        decimal surchargePercent
    }
    Category {
        int id PK
        string name UK
        decimal marginPercent
    }
    Subcategory {
        int id PK
        int categoryId FK
        string name
        decimal marginPercent
    }
    Supplier {
        int id PK
        string name UK
        string phone
        string taxId
        string visitDays
        boolean isActive
    }
    Product {
        int id PK
        string barcode UK
        string saleUnit
        int subcategoryId FK
        int defaultSupplierId FK
        decimal netCostPrice
        decimal costPrice
        decimal vatRatePercent
        decimal marginPercent
        decimal salePrice
        decimal stockQuantity
        decimal minStock
        decimal unitsPerPack
        boolean isMiscellaneous
    }
    StockMovement {
        int id PK
        int productId FK
        string type
        string adjustmentReason
        decimal quantity
        decimal stockAfter
    }
    PriceChange {
        int id PK
        int productId FK
        string source
        decimal newNetCostPrice
        decimal newCostPrice
        decimal newSalePrice
    }
    BulkPriceUpdate {
        int id PK
        string scope
        int supplierId FK
        int categoryId FK
        int subcategoryId FK
        string target
        decimal percent
        int productsAffected
        int productsExcluded
    }
    CashSession {
        int id PK
        string shift
        date businessDate
        int openedById FK
        string status
        decimal openingCash
        int closedById FK
        decimal countedCash
        decimal expectedCash
        decimal difference
        string closingNote
    }
    CashSessionNote {
        int id PK
        int cashSessionId FK
        int userId FK
        string note
        datetime createdAt
    }
    CashMovement {
        int id PK
        int cashSessionId FK
        string direction
        string reason
        decimal amount
        int saleId FK
        int userId FK
    }
    Sale {
        int id PK
        int cashSessionId FK
        int userId FK
        string clientRequestId UK
        date businessDate
        string status
        decimal subtotal
        decimal discountAmount
        decimal surchargeAmount
        decimal total
    }
    SaleItem {
        int id PK
        int saleId FK
        int productId FK
        decimal quantity
        decimal unitPrice
        decimal unitNetCost
        decimal vatRatePercent
        decimal lineTotal
        decimal lineNetTotal
    }
    SalePayment {
        int id PK
        int saleId FK
        int paymentMethodId FK
        decimal amount
        decimal surchargeBase
        decimal surchargePercent
        decimal surchargeAmount
    }
    Purchase {
        int id PK
        int supplierId FK
        string clientRequestId UK
        date documentDate
        decimal netTotal
        decimal vatTotal
        decimal otherChargesAmount
        decimal total
        string status
    }
    PurchaseItem {
        int id PK
        int purchaseId FK
        int productId FK
        string quantityMode
        decimal packCount
        decimal unitsPerPack
        decimal quantity
        decimal unitNetCost
        decimal vatRatePercent
        decimal unitCost
    }
    PurchaseAttachment {
        int id PK
        int purchaseId FK
        string storedFileName UK
        string mimeType
        int sizeBytes
        datetime deletedAt
    }
    SupplierAccountEntry {
        int id PK
        int supplierId FK
        string type
        decimal amount
        date entryDate
        string paymentSource
        int purchaseId FK
        string clientRequestId UK
    }
    Session {
        string id PK
        int userId FK
        string channel
        datetime expiresAt
        datetime revokedAt
    }
    AuditLog {
        int id PK
        int userId FK
        string action
        string entityType
        string channel
        string ipAddress
        json details
    }
```

---

## 4. Cómo se usan juntas las tablas (operaciones clave)

Cada operación se hace en **una sola transacción de PostgreSQL** (todo o nada, NF-11): si se corta la luz en el medio, al volver la operación no existe; nunca queda a medias (NF-18).

**Venta** (detalle y orden exacto de los controles: `docs/api/ventas.md` 6.1)
1. Si ya existe una venta con ese `clientRequestId`: devolverla (mismo pedido) o rechazar (`409`, otro pedido). El índice único resuelve dos pedidos simultáneos.
2. Verificar que hay **una caja abierta** (leída con `FOR SHARE`, para que un cierre espere) y que el pedido no viene de un acceso remoto (ruta `access: 'local'`, ADR 003).
3. Por cada línea: congelar nombre, precio, costo neto, costo final e IVA **leídos de la base** (en "Varios", el precio escrito); `lineSubtotal` al peso entero.
4. Descuento (si hay) en pesos enteros y menor que el subtotal (H-10 b); repartirlo entre las líneas (D6); calcular `lineTotal` y `lineNetTotal`.
5. Pagos: calcular `surchargeBase` y `surchargeAmount` de cada pago (2.16); comparar el total con el que mostró la pantalla (`expectedTotal`); validar `Σ amount = subtotal − descuento`.
6. Crear `Sale` (con `businessDate`, `clientRequestId`, `requestHash`) + `SaleItem` + `SalePayment`.
7. Por cada línea que no sea "Varios", en orden de `productId`: `StockMovement` `SALE` (negativo) y actualizar `Product.stockQuantity` en la misma sentencia (puede quedar negativo).
8. Si hubo descuento: `AuditLog` `DISCOUNT_APPLIED`.

**Anulación de venta** (encargado o dueño)
1. `Sale.status = VOIDED` + quién, cuándo y motivo.
2. Por cada línea que no sea "Varios": `StockMovement` `SALE_VOID` (positivo).
3. Si tuvo pagos en efectivo: `CashMovement` `OUT` / `SALE_VOID_REFUND` por lo cobrado en efectivo, en la **caja abierta en ese momento** (PA-17). Sin caja abierta no se anula (H-03 a; el plan lo pide para toda venta, pregunta H-41). Desde afuera no se anula (H-02 a, ADR 003). Detalle: `docs/api/ventas.md` 7.
4. `AuditLog` `SALE_VOID`.

**Compra** (detalle y orden exacto: `docs/api/compras.md` 5.2)
1. Si ya existe una compra con ese `clientRequestId`: devolverla (mismo pedido) o rechazar (`409`).
2. Bloquear el proveedor (`FOR NO KEY UPDATE`; serializa todo lo que cambia su saldo); si hay "pagar ahora" con efectivo de la caja, leer la caja abierta con `FOR SHARE`; bloquear los productos por `id`.
3. Por cada línea (`calculatePurchase` de `shared`): si es `PACK`, convertir a unidades (`quantity = bultos × unidades por bulto`, `unitNetCost = R-1(costo del bulto ÷ unidades)`); calcular `unitCost`, `lineNetTotal` (en `PACK`, bultos × costo del bulto), `lineTotal`; guardar costos anteriores. Totales: IVA **por alícuota**, otros cargos aparte (H-16 a).
4. Crear `Purchase` + `PurchaseItem`. Los adjuntos se suben después, uno por pedido (`PurchaseAttachment`, ADR 005).
5. Por cada línea: `StockMovement` `PURCHASE`; actualizar `Product.netCostPrice` y `Product.costPrice` con el **último costo** (PA-05) y `Product.unitsPerPack` con el último usado en un bulto (H-07 a); si el costo cambió, **un** `PriceChange` (`source = PURCHASE`) por producto. La compra no cambia el precio de venta (R3); desde la etapa 6 el precio se elige **después**, en otra transacción (siguiente operación).
6. `SupplierAccountEntry` `PURCHASE` por `total`, con la fecha del comprobante (PA-07).
7. Si se marcó **"pagar ahora"**: también el pago (paso siguiente), en la misma transacción.

**Precios después de una compra** (etapa 6, COM-06; `docs/api/precios.md` 8.2)
1. Bloquear la compra (`FOR SHARE`; anulada → no se hace nada) y los productos elegidos (`FOR UPDATE`, por `id`); el costo de cada uno tiene que seguir siendo el que dejó esa compra.
2. Por cada precio que cambia: `Product.salePrice` y un `PriceChange` `PURCHASE` con esa `purchaseId` (costo igual, precio distinto). Margen sin cambios (PA-21). A pérdida, solo con confirmación.
3. `AuditLog` `PURCHASE_PRICE_UPDATE`.

**Pago a proveedor** (`docs/api/proveedores.md` 8)
1. Bloquear el proveedor; con `CASH_REGISTER`, que no venga de la puerta remota (`403 LOCAL_ONLY`) y que haya caja abierta (`FOR SHARE`).
2. `SupplierAccountEntry` `PAYMENT` (monto negativo, con `paymentSource`).
3. Si `paymentSource = CASH_REGISTER`: `CashMovement` `OUT` / `SUPPLIER_PAYMENT` vinculado, en la caja abierta.

**Devolución del proveedor** (H-65; `docs/api/proveedores.md` 15)
1. Bloquear el proveedor; con `CASH_REGISTER`, que no venga de la puerta remota (`403 LOCAL_ONLY`) y que haya caja abierta (`FOR SHARE`).
2. `SupplierAccountEntry` `REFUND` (monto positivo: baja el saldo a favor, con `paymentSource`).
3. Si `paymentSource = CASH_REGISTER`: `CashMovement` `IN` / `SUPPLIER_REFUND` vinculado, en la caja abierta (sube el esperado).

**Saldo inicial y correcciones** (solo el dueño)
1. `SupplierAccountEntry` `OPENING_BALANCE` (uno por proveedor) o `ADJUSTMENT` (con motivo), con cualquier signo. No tocan la caja.

**Anulación de compra** (PA-25; `docs/api/compras.md` 7)
1. Bloquear la compra (`FOR UPDATE`), el proveedor y los productos.
2. `Purchase.status = VOIDED`; `StockMovement` `PURCHASE_VOID` por línea (el stock puede quedar negativo); `SupplierAccountEntry` `PURCHASE_VOID` por `−total`. Los costos, precios y unidades por bulto **no** se revierten; los pagos tampoco (H-55 a).

**Apertura y cierre de caja** (detalle y orden exacto: `docs/api/caja.md` 4 y 10.1)
1. Abrir: elegir turno, cargar efectivo inicial, calcular `businessDate`. El índice único rechaza una segunda caja abierta.
2. Cerrar (quien abrió, un encargado o el dueño, H-04 b; nunca desde afuera):
   1. Bloquear la caja con `SELECT ... WHERE id = :id FOR UPDATE`: espera a las ventas, anulaciones y movimientos en curso (que la leen con `FOR SHARE`); los que lleguen después ya la ven cerrada.
   2. Si ya está `CLOSED` → `409` (no se cierra dos veces).
   3. Sumar con SQL: pagos en efectivo de todas las ventas de esta caja (también las anuladas), movimientos `IN` y `OUT` de esta caja.
   4. Guardar `countedCash` (lo contado a ciegas), `expectedCash`, `difference`, `closingNote`, `closedAt`, `closedById`; `status = CLOSED`.
   5. `AuditLog` `CASH_SESSION_CLOSE`.
3. Después de confirmar el cierre (fuera de la transacción): **copia de seguridad** (sección 6, etapa 8).

**Movimiento de caja a mano** (encargado o dueño, solo en el local)
1. Caja abierta con `FOR SHARE` (sin caja → `422`).
2. `CashMovement` con motivo coherente con el sentido; `AuditLog` `CASH_MOVEMENT_IN` / `CASH_MOVEMENT_OUT`.

**Nota de cierre** (encargado o dueño, también desde afuera)
1. La caja tiene que estar `CLOSED`.
2. `CashSessionNote`; `AuditLog` `CASH_SESSION_NOTE`. La caja no se toca.

**Aumento masivo** (etapa 6; `docs/api/precios.md` 5 y 6, ADR 007)
1. Calcular la vista previa (no se guarda) con su huella (`previewHash`).
2. Al confirmar: bloquear los productos que entran (`FOR NO KEY UPDATE`, por `id`), recalcular y comparar la huella (distinta → `409`, nada se guarda); crear `BulkPriceUpdate`; actualizar costos y/o precio de los tildados en una sentencia y crear un `PriceChange` (`source = BULK_UPDATE`) por cada uno; `AuditLog` `BULK_PRICE_UPDATE`. Los destildados (H-74 c) no entran en la huella: se validan contra la lista recalculada y no se tocan (sin `PriceChange`). Solo productos activos (H-73 a), nunca "Varios", hasta 2000 (contados antes de destildar).

**Importación de productos desde Excel** (PA-38; H-14; etapa 8, `docs/api/importacion-productos.md` 8)
1. Leer la planilla y mostrar vista previa con errores y su huella (no guarda nada, ADR 007).
2. Al confirmar (mismo archivo + huella): una importación a la vez (`pg_advisory_xact_lock`); bloquear los productos encontrados (`FOR NO KEY UPDATE`, por `id`); recalcular y comparar la huella (distinta → `409`); crear las categorías (con el margen escrito en la vista previa, H-83 a) y subcategorías que falten; crear los productos nuevos, con su stock inicial como `StockMovement` `ADJUSTMENT` / `INITIAL_LOAD`; actualizar los existentes **sin tocar su stock** (decidido 2026-11-18) y un `PriceChange` (`source = IMPORT`, sin `purchaseId` ni `bulkPriceUpdateId`) por cada uno al que le cambió costo neto, costo final, precio o margen (H-82 a: la planilla cambia todo menos el stock); los productos sin código se encuentran por nombre normalizado (H-84 b) y las filas con error se saltean (H-85 a); `AuditLog` `PRODUCT_IMPORT` (con el `clientRequestId` para los reintentos), más `CATEGORY_CREATE` / `SUBCATEGORY_CREATE`. Sin tablas nuevas.

---

## 5. Lo que queda preparado para el futuro (sin implementarlo)

### 5.1 Facturación electrónica ARCA (factura A y B)
El kiosco es **responsable inscripto** (PA-13): en el futuro emitirá **factura B** (consumidor final) y **factura A** (cliente responsable inscripto, con IVA discriminado).
- Cada línea de venta ya guarda `vatRatePercent`, `lineTotal` (con IVA) y `lineNetTotal` (sin IVA): con eso se arma el detalle de IVA por alícuota que pide ARCA.
- Se agregaría una tabla `FiscalDocument` vinculada a `Sale`: tipo (factura A/B, nota de crédito A/B), punto de venta, número, CAE y vencimiento, CUIT y condición frente al IVA del comprador (para la A), estado del envío y respuesta de ARCA. **No hay que tocar `Sale`.**
- Como no hay clientes registrados (R5), los datos del comprador de la factura A se guardarían en el comprobante.
- Una anulación de venta facturada generaría una nota de crédito.
- `Setting` sumaría CUIT del kiosco, punto de venta y certificado (este último en `.env` o archivo protegido, nunca en la base).
- El recargo de crédito tendría que facturarse como un concepto más, con su IVA: se define cuando se haga ARCA.

### 5.2 Varias sucursales
- Se agregaría `Branch` y `branchId` en `CashSession`, `Sale`, `Purchase` y `StockMovement` (migración con valor por defecto = sucursal actual).
- El stock pasaría de `Product.stockQuantity` a `ProductStock(branchId, productId)`. Como todo cambio de stock pasa por `StockMovement` y por un único servicio del backend, el cambio queda en un solo lugar.
- El índice de "una sola caja abierta" pasaría a ser "una por sucursal".
- No se agrega nada ahora: hay una sola sucursal (R6).

### 5.3 Acceso remoto
El acceso remoto con Tailscale (PA-01) solo suma **`AuditLog.channel`** (por qué puerta se hizo cada acción). Se apoya además en `AuditLog.ipAddress` (informativa) y `User.tokenVersion` (cerrar sesiones si se pierde un celular). Cómo distingue el servidor un acceso remoto (H-01) se resuelve en el backend, **por la puerta** por la que entra el pedido (ADR 003), no en la base. Con el kiosco cerrado la PC está apagada y no hay acceso.

---

## 6. Copias de seguridad, arranque y `.env`

Con la PC que **se apaga al cerrar** y **sin UPS** (PA-36). **Detalle completo en el ADR 006** (etapa 8) y el contrato `docs/api/copias-y-auditoria.md`.

- **Cuándo:** (1) después de cerrar cada caja; (2) al arrancar el sistema, si la copia más reciente tiene más de **12 horas** (`BACKUP_MAX_AGE_HOURS`); (3) un control cada 30 minutos con la misma regla (cubre el "inicio rápido" de Windows, que hiberna en lugar de apagar, ADR 006 6.2). No hay copia programada de noche.
- **Qué:** volcado de la base (`pg_dump -Fc`, con el usuario de solo lectura `kiosco_backup`) en **un archivo por copia**, y la carpeta de adjuntos como **espejo incremental** (cada adjunto se copia una sola vez; los borrados quedan 30 días en `adjuntos-borrados\`). Un archivo por copia con todos los adjuntos haría crecer cada copia sin límite (ADR 006 6.1).
- **Dónde:** `BACKUP_DIR` (`bases\`, `adjuntos\`, `adjuntos-borrados\`), una carpeta local que sube la app de **Google Drive para escritorio** (PA-35). Opcional `BACKUP_EXTRA_DIR` (pendrive). Sin API de Google ni claves.
- **Seguridad ante cortes:** la copia se escribe en `BACKUP_TMP_DIR` (misma unidad, **fuera** de la carpeta que sube Drive), se verifica con `pg_restore --list`, se cifra ahí mismo y recién ahí se mueve a `BACKUP_DIR` con su nombre final (`kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.age`). Un archivo a medias nunca tiene un nombre válido ni se sube.
- **Cifradas (decisión del dueño, 2026-12-10; ADR 006 6.7):** los empleados usan la misma sesión de Windows que lee la carpeta de copias, así que todo lo que va a `BACKUP_DIR` y al pendrive se cifra con **`age` 1.3.2** y una **clave pública** post-cuántica (`BACKUP_AGE_RECIPIENT`): la base en un `.dump.age` por copia y cada adjunto en su propio `<nombre>.age` (el espejo sigue siendo incremental). La PC **no puede abrir** sus copias: la **clave privada** la guarda el dueño fuera de la PC, en dos lugares; si se pierden las dos, no se puede abrir ninguna copia. Sin clave pública **no se hacen copias** (nunca en claro) y la pantalla avisa (`BACKUP_KEY_MISSING`). El `.dump` está en claro solo unos segundos en `BACKUP_TMP_DIR`, que el usuario de Windows del kiosco no puede leer. **Prueba de restauración cada mes** por consola (`npm run backup:test-restore`), sobre una base aparte **`kiosco_prueba`** (vacía entre pruebas; la crea `setup-database.sql`); queda registrada en `audit_logs` como `BACKUP_RESTORE_TEST`. Decididos por el dueño (2026-12-10): **H-87 a)** aviso al dueño si pasaron más de 31 días sin una prueba exitosa o la última falló (se calcula desde `audit_logs`, sin tablas nuevas) y **H-88 b)** la segunda copia de la clave se prueba cada 6 meses.
- **Cuántas (H-18 b, decidida):** todas las de los últimos 7 días y la más nueva de cada día hasta 30 días; con protecciones si el reloj de la PC está mal (ADR 006 6.4). Reemplaza a `BACKUP_KEEP` (ya no existe: la regla va fija en el código).
- **Cómo se sabe la fecha de la última copia:** por el nombre de los archivos de la carpeta (no hace falta tabla). Si una copia falla, queda en el log del servidor y se avisa en pantalla a encargado y dueño; quien cierra la caja ve si su copia quedó guardada (NF-04).
- **Restaurar:** solo por consola en la PC, nunca desde la web, **descifrando primero** con la clave privada del dueño (ADR 006 sección 7).
- **Arranque:** PostgreSQL y el backend son servicios de Windows con inicio automático (WinSW, con la cuenta de servicio virtual `NT SERVICE\kiosco-api`: sin contraseña y sin permisos de administrador; ADR 006 3.3, cambiado el 2026-12-11). PostgreSQL se recupera solo de un apagado brusco con su registro de cambios (no desactivar `fsync` ni `full_page_writes`). Al arrancar, si hay una caja `OPEN` de un día anterior, se avisa para cerrarla normalmente (`caja.md` 14).
- **Usuarios de base (ADR 006 2.3):** `kiosco_owner` (dueño de las tablas, migraciones), `kiosco_app` (la aplicación: en `audit_logs` solo `SELECT` e `INSERT`; sin `TRUNCATE` ni DDL) y `kiosco_backup` (solo lectura: `SELECT` sobre las tablas y secuencias de `public`, **sin** `pg_read_all_data`, 2026-12-11). Los tres se crean **sin contraseña** con `setup-database.sql` y la contraseña se pone con `\password` dentro de `psql` (nunca en la línea de comandos). En desarrollo y CI sigue habiendo un solo usuario.
- **Bases en la PC del kiosco:** `kiosco` (la real) y, desde el 2026-12-10, `kiosco_prueba` (dueña `kiosco_owner`, `CONNECT` solo para `kiosco_owner`, **vacía** salvo durante la prueba mensual; ADR 006 6.7.9). Sin tablas nuevas en el esquema.

Variables de `.env` relacionadas con datos (para `.env.example`): `DATABASE_URL`, `TZ=America/Argentina/Buenos_Aires`, `UPLOADS_DIR`, `UPLOAD_MAX_MB=10`, `BACKUP_DIR`, `BACKUP_TMP_DIR`, `BACKUP_EXTRA_DIR` (opcional), `BACKUP_MAX_AGE_HOURS=12`, `BACKUP_DATABASE_URL`, `PG_BIN_DIR`, y desde el 2026-12-10 `BACKUP_AGE_RECIPIENT` (clave **pública** `age1pq1…`; obligatoria si hay `BACKUP_DIR`) y `AGE_BIN_DIR` (carpeta de `age`; vacía = `PATH`) (ADR 006 sección 4 y 6.7). La clave **privada** nunca va en el `.env` ni se guarda en la PC (la única excepción son unos segundos, en la carpeta `restaurar` solo para administradores, si la prueba mensual se hace tipeando la clave del papel con `--key-prompt`; ADR 006 6.7.9). `MIGRATION_DATABASE_URL` **no** va en el `.env`: la arma el script de actualización en la consola. Las de login y redes (`JWT_SECRET`, `SESSION_HOURS`, `LOCAL_CIDRS`, etc.) están en el ADR 003 punto 11.

**Etapa 8 (segunda barrera en la base, `base-datos`, ADR 006 sección 11):** trigger `BEFORE INSERT` en `sales` y `cash_movements` que rechaza una caja que no está `OPEN`; trigger en `cash_movements` que exige que un `SUPPLIER_PAYMENT` / `SUPPLIER_REFUND` apunte a un movimiento `PAYMENT` / `REFUND` con efectivo de la caja y el mismo importe, y uno diferido en `supplier_account_entries` que exige el movimiento de caja de un pago o devolución con efectivo de la caja.

---

## 7. Decisiones de diseño

| # | Decisión | Por qué | En contra / cuidado |
|---|---|---|---|
| D1 | **Dinero en `Decimal(14,2)`**, no centavos enteros. | Exacto, legible en la base y en Excel, sin el límite de `Int` que la inflación haría alcanzable. | Hay que usar `Prisma.Decimal` en el backend y mandar strings en el JSON. |
| D2 | **Cantidades en `Decimal(12,3)`** para unidad, kg y unidades por bulto. | Un solo tipo para todos los casos; gramos de precisión. | El backend valida que los productos por unidad tengan cantidades enteras. |
| D3 | **Ids `Int` autoincrementales.** | Lo más simple; el id de la venta es su número. | Si algún día hubiera sincronización entre bases separadas, habría que pasar a UUID (no previsto). |
| D4 | **Stock = historial de movimientos + número actual en el producto**, actualizados en la misma transacción. | El historial explica cada cambio; el número guardado hace rápidas la venta y las listas. | Si alguien tocara la base a mano podrían desincronizarse; se puede agregar un chequeo que compare ambos. |
| D5 | **"Foto" de precio, costo neto y final, IVA, nombre y % de recargo en cada venta.** | Cambiar precios, costos, IVA o recargos no altera ventas pasadas ni la ganancia histórica. | Datos repetidos a propósito. |
| D6 | **El descuento se reparte entre las líneas** al guardar, proporcional al importe; el centavo de diferencia va a la última línea. | La ganancia por categoría (sobre el neto) sale exacta con una suma simple. | Un cálculo más al guardar la venta. |
| D7 | **El precio de venta (final, con IVA) se guarda**; el margen solo sugiere, con la cadena producto → subcategoría → categoría. | El usuario confirma el precio (R3) y lo puede cambiar a mano sin perder el margen guardado (PA-21). | Si cambia un margen, los precios no se recalculan solos (es lo pedido). |
| D8 | **Cada producto guarda solo la subcategoría**; la categoría se obtiene a través de ella. | Imposible que un producto tenga una subcategoría de otra categoría. | Los reportes por categoría necesitan un join más. Si se cambia un producto de categoría, los reportes viejos lo muestran en la nueva. |
| D9 | **Las cajas cerradas no se modifican**; las correcciones son notas (`CashSessionNote`) y la devolución de una venta anulada es una salida de la caja abierta. | El arqueo de cada turno queda fijo y confiable (PA-17, PA-30). | — |
| D10 | **Cuenta corriente con proveedores como lista de movimientos con signo**; el saldo se calcula. | El saldo siempre coincide con su historial. | Calcular el saldo es una suma; con este volumen no importa. |
| D11 | **Adjuntos en disco**, no en la base, con nombre aleatorio y tipo verificado por los primeros bytes (ADR 005). | La base queda chica y rápida. | El backup incluye la carpeta (sección 6). |
| D12 | **Configuración general en una tabla de una sola fila** con columnas tipadas (redondeo, hora de corte); recargos en `PaymentMethod`, márgenes en categoría, subcategoría y producto. | Cada dato tiene su tipo y validación. | Agregar un ajuste nuevo requiere una migración (sencilla). |
| D13 | **Borrado lógico (`isActive`) en datos maestros; anulación (`VOIDED`) en operaciones.** | No se pierde historial ni se rompen reportes viejos. | Las búsquedas filtran por activos. |
| D14 | **Auditoría en una tabla aparte, solo de agregado**, además del historial de stock, precios y caja. | Un único lugar para ver "quién hizo qué", con la puerta (`channel`) para distinguir accesos remotos y la IP como dato informativo. | Algunos datos quedan repetidos. |
| D15 | **Sin tablas de clientes, pedidos a proveedores ni sucursales.** | No hay fiado (R5); los pedidos solo generan un texto (R3, H-12); hay una sola sucursal (R6). | Si cambian esas respuestas se agregan después. |
| D16 | **`CHECK`s e índices parciales escritos a mano en la migración** (incluido el de "una sola caja abierta"). | Protegen los datos aunque haya un error en el backend; la base impide dos cajas abiertas aunque dos personas aprieten a la vez. | Prisma no los muestra en `schema.prisma`: hay que documentarlos en la migración. |
| D17 | **Costo guardado dos veces (neto y final) e IVA en producto, línea de compra y línea de venta.** | Responsable inscripto: la ganancia es sobre el neto (PA-13), ARCA necesita el IVA por línea, y H-15/H-17 se pueden resolver sin cambiar tablas. | Más columnas; el backend calcula el final siempre desde neto + IVA, nunca a mano. |
| D18 | **Día de trabajo guardado en cada venta y caja** (`businessDate`), con hora de corte configurable. | Reportes simples y rápidos por día con el turno noche después de medianoche (PA-32); cambiar la hora de corte no mueve el pasado. | Si se configura mal la hora de corte, las ventas de ese período quedan en el día equivocado (por eso la hora tiene que caer con el kiosco cerrado). |
| D19 | **En la compra se guarda lo cargado (bultos) y lo convertido (unidades).** | Se puede revisar contra la factura y el stock siempre está en unidades de venta (PA-06). | Algunos campos vacíos en líneas por unidad. |
| D20 | **Lo que se cobra va en pesos enteros**, con una función de redondeo única. | Regla PA-20 aplicada siempre igual en línea, descuento y recargo. | La dirección del redondeo depende de H-06. |
| D21 | **"Varios" es un producto más**, marcado con `isMiscellaneous`, en vez de líneas sin producto. | Las ventas y reportes no necesitan casos especiales de "línea sin producto"; queda fácil de listar para revisar (PA-10). | El backend no le genera movimientos de stock y le pide precio a mano. |
| D22 | **Backups por evento (cierre de caja y arranque)** y no por horario, escritos en una carpeta sincronizada por Google Drive. | La PC se apaga al cerrar y no hay UPS (PA-35, PA-36); no hace falta guardar claves de Google. | Si se apaga la PC enseguida después del último cierre, la copia sube a Drive recién al día siguiente. |
| D23 | **Copias cifradas con clave pública** (`age`, 2026-12-10): la PC solo tiene la clave que cierra; la que abre la guarda el dueño fuera de la PC. | Los empleados usan la misma sesión de Windows que lee la carpeta de copias (A1); ni la PC ni quien la controle pueden abrir las copias. | Si se pierden las dos copias de la clave privada, ninguna copia se puede abrir; restaurar tiene un paso más; prueba mensual. |
