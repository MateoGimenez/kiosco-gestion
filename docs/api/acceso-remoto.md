# API — Acceso remoto (etapa 9)

> Etapa 9, tarea 1 (parte del arquitecto). Revisado por `seguridad` el 2026-12-18 (M1 a M3 y bajos incorporados) y actualizado con las decisiones del dueño del 2026-12-18 (H-89 a, H-90 c). Decisiones técnicas: **ADR 009** (Tailscale real) sobre el **ADR 003** (dos puertas, cookies, CSRF, `Host`). Requisitos: `requisitos.md` sección 3 ("Acceso desde afuera"), NF-14 a NF-17, VEN-15, CAJ-08, CAJ-09, PRV-06, PRV-07, USR-03, USR-07, H-02, H-20, H-55 i), H-67; `relevamiento.md` "Etapa 2: cierre" (ajuste de stock y hora de corte, solo desde el local).
> Vale todo lo de `docs/api/README.md`. Este documento **no agrega rutas**: agrega un campo a `GET /api/health`, un rechazo nuevo en cada puerta (encabezados de proxy en la local, Funnel en la remota), un dato más en la auditoría y un arreglo en usuarios, y fija el comportamiento de la pantalla y la lista de tests.

## 1. Resumen

- La puerta remota (`127.0.0.1:3001`) se prende en la PC con `REMOTE_ENABLED=true` y la alimenta **solo** `tailscale serve` (ADR 009 sección 4). Todo lo que entra por ahí es **remoto**.
- **En el kiosco queda apagada** (`REMOTE_ENABLED=false`, el valor por defecto) hasta que el dueño elija el plan de Tailscale (H-90 c, ADR 009 sección 14). Todo este contrato se implementa y se prueba igual: los tests arman la puerta remota sin Tailscale (sección 7.1), y B6 protege la puerta local desde ya.
- **Ninguna ruta cambia de `access`.** Se revisaron las 90 rutas registradas en la app contra los requisitos (sección 4): las 8 rutas `local` y los 5 bloqueos parciales del servicio están bien. Lo que falta es chico (sección 5).
- El empleado no entra desde afuera; dueño y encargado hacen desde afuera todo lo que su rol permite **menos** vender, anular ventas, manejar la caja, mover efectivo de la caja por pagos o devoluciones de proveedores, crear usuarios, resetear contraseñas, subir de rol o reactivar usuarios, ajustar stock y cambiar la hora de corte.

## 2. Cómo sabe la pantalla por qué puerta entró

| Dónde | Campo | Valores | Estado |
|---|---|---|---|
| `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password` | `access` de `SessionResponseSchema` | `"LOCAL"` \| `"REMOTE"` | **Ya existe** (`auth-usuarios.md` 3). |
| `GET /api/health` (sin sesión) | `access` (**nuevo**) | `"LOCAL"` \| `"REMOTE"` | **Nuevo** (backend B2). Para mostrar el aviso en la pantalla de login, antes de tener sesión. |

`GET /api/health` queda así (se agrega un campo, no se cambia nada; `docs/api/README.md` 9):

```jsonc
// 200
{ "status": "ok", "access": "REMOTE" }
// 503: igual que hoy (DATABASE_UNAVAILABLE), sin `access`
```

- `access` es la puerta por la que entró **ese** pedido (la decide la puerta, como siempre). No es un dato interno: quien pregunta ya sabe por dónde entró.
- La pantalla **no** deduce la puerta por `https:` ni por el nombre `*.ts.net`: si algún día se pasa a HTTPS adentro (ADR 003 opción b), eso dejaría de servir.

## 3. Errores de esta etapa

Todos existen; solo cambia que ahora se ven de verdad desde afuera.

| HTTP | `code` | Cuándo | Qué hace la pantalla |
|---|---|---|---|
| 403 | `LOCAL_ONLY` | Por la remota: ruta `local`, o el servicio rechaza una parte (efectivo de la caja, hora de corte, subir de rol, reactivar). En el **login** de un empleado, solo con la contraseña correcta. | Muestra el motivo (sección 6.4). No reintenta. |
| 401 | `UNAUTHENTICATED` | Sesión vencida (4 h), revocada (logout, reset, desactivación, cambio de contraseña) o que pasó a ser de un empleado. | Vuelve al login: "Tu sesión terminó. Volvé a entrar." |
| 401 | `INVALID_CREDENTIALS` | Usuario o contraseña mal (también usuario desactivado). | Igual que adentro (con `remainingAttempts`). |
| 429 | `LOGIN_LOCKED` / `LOGIN_RATE_LIMITED` | Límite de intentos **de la puerta remota** (ADR 003 punto 7). | Igual que adentro; aclara que en el local se puede seguir entrando (sección 6.4). |
| 403 | `NETWORK_NOT_ALLOWED` | **Nuevos usos:** pedido a la puerta **local** con encabezados de proxy (`X-Forwarded-*`, `Forwarded`, `Tailscale-*`; B6, por ejemplo `tailscale serve` apuntado por error a la 3000); pedido que llegó por **Funnel** a la puerta remota (B1). Y, como siempre, un equipo de Tailscale que apunta directo a la puerta local (`http://100.x:3000`). | Mensaje genérico de error. |
| 403 | `HOST_NOT_ALLOWED` | `REMOTE_HOST` no coincide con el nombre `*.ts.net` (se cambió el nombre de la PC). | Mensaje genérico; el manual de instalación dice cómo arreglarlo. |
| 403 | `CSRF_CHECK_FAILED` | `Origin` distinto de `https://` + `REMOTE_HOST`. | Igual que adentro ("Recargá la página"). |

## 4. Tabla completa de rutas por puerta (contrastada con el código, 2026-12-17)

Leída de `apps/api/src/modules/*/**.routes.ts` y de los servicios que llaman a `denyRemote` o miran `req.access`. Roles: **T** = todos; **E+D** = encargado y dueño; **D** = dueño. Columna "Remota": ✅ permitido, ❌ `403 LOCAL_ONLY`, **parcial** = la ruta es `any` y el servicio rechaza una parte. "Código": ✅ = hoy está así y tiene test de integración de la puerta remota; ✅¹ = está así pero falta el test remoto (lo agrega qa, sección 7.1).

**Resultado: ninguna ruta está mal restringida.** Lo único que se encontró es documental (el ADR 003 punto 6 no listaba la devolución con efectivo de la caja ni la anulación de compras; ya se corrigió) y los agregados de la sección 5.

### Salud y sesión

| Ruta | Roles | Local | Remota | Cómo | Código |
|---|---|:---:|:---:|---|:---:|
| `GET /api/health` | sin sesión | ✅ | ✅ | — (+ campo `access`, B2) | ✅ |
| `POST /api/auth/login` | sin sesión | ✅ | **parcial** | Empleado: `403 LOCAL_ONLY` después de verificar la contraseña (servicio). | ✅ |
| `POST /api/auth/logout` | opcional | ✅ | ✅ | — | ✅ |
| `GET /api/auth/me` | T | ✅ | ✅ | Sesión remota de un empleado → `401` (sesión). | ✅ |
| `POST /api/auth/change-password` | T | ✅ | ✅ | — | ✅ |

### Usuarios y configuración

| Ruta | Roles | Local | Remota | Cómo | Código |
|---|---|:---:|:---:|---|:---:|
| `GET /api/users`, `GET /api/users/:id` | D | ✅ | ✅ | — | ✅ |
| `POST /api/users` (crear) | D | ✅ | ❌ | `access: 'local'` (USR-03) | ✅ |
| `PATCH /api/users/:id` | D | ✅ | **parcial** | Subir de rol o reactivar → `LOCAL_ONLY` (servicio, H-20). Bajar de rol, desactivar y nombres, sí. | ✅ |
| `POST /api/users/:id/reset-password` | D | ✅ | ❌ | `access: 'local'` (USR-03) | ✅ |
| `GET /api/settings` | T | ✅ | ✅ | — | ✅ |
| `PATCH /api/settings` | D | ✅ | **parcial** | `businessDayCutoff` → `LOCAL_ONLY` (servicio; decisión del dueño, etapa 2). El resto, sí. | ✅ |
| `GET /api/payment-methods` | T | ✅ | ✅ | — | ✅¹ |
| `PATCH /api/payment-methods/:id` | D | ✅ | ✅ | — (configuración) | ✅ |

### Catálogo, precios y stock

| Ruta | Roles | Local | Remota | Cómo | Código |
|---|---|:---:|:---:|---|:---:|
| `GET /api/categories` | T | ✅ | ✅ | — | ✅¹ |
| `POST /api/categories`, `PATCH /api/categories/:id`, `POST /api/categories/:id/subcategories`, `PATCH /api/subcategories/:id` | E+D | ✅ | ✅ | — | ✅¹ |
| `GET /api/products/search`, `GET /api/products/miscellaneous`, `GET /api/products`, `GET /api/products/:id` | T | ✅ | ✅ | — | ✅ |
| `POST /api/products` (con `initialStock` opcional) | E+D | ✅ | ✅ | — (el stock inicial de un producto **nuevo** sí, `importacion-productos.md` 1) | ✅ |
| `PATCH /api/products/:id`, `GET` y `PATCH /api/products/:id/pricing` | E+D | ✅ | ✅ | — | ✅ |
| `GET /api/products/:id/stock-movements` | E+D | ✅ | ✅ | — | ✅¹ |
| `POST /api/products/:id/stock-adjustments` (ajuste) | E+D | ✅ | ❌ | `access: 'local'` (decisión del dueño, etapa 2) | ✅ |
| `GET /api/stock/restock`, `GET /api/stock/negative` | E+D | ✅ | ✅ | — | ✅¹ |
| `GET /api/bulk-price-updates/preview`, `POST /api/bulk-price-updates`, `GET /api/bulk-price-updates`, `GET /api/bulk-price-updates/:id` | E+D | ✅ | ✅ | — (aumentos masivos, sí desde afuera) | ✅ |
| `GET /api/products/:id/price-changes` | E+D | ✅ | ✅ | — | ✅¹ |
| `GET /api/product-imports/template`, `POST /api/product-imports/preview`, `POST /api/product-imports` | E+D | ✅ | ✅ | — (importar Excel, sí desde afuera) | ✅ |

### Caja y ventas

| Ruta | Roles | Local | Remota | Cómo | Código |
|---|---|:---:|:---:|---|:---:|
| `GET /api/cash-sessions/current` | T | ✅ | ✅ | — (ver la caja abierta) | ✅ |
| `POST /api/cash-sessions` (abrir) | T | ✅ | ❌ | `access: 'local'` (CAJ-09) | ✅ |
| `GET /api/cash-sessions`, `GET /api/cash-sessions/:id` | E+D | ✅ | ✅ | — | ✅¹ |
| `POST /api/cash-sessions/:id/close` (cerrar) | T | ✅ | ❌ | `access: 'local'` (CAJ-09) | ✅ |
| `POST /api/cash-sessions/:id/notes` | E+D | ✅ | ✅ | — (CAJ-08: no mueve plata) | ✅ |
| `POST /api/cash-movements` (ingresos y salidas) | E+D | ✅ | ❌ | `access: 'local'` (CAJ-09) | ✅ |
| `POST /api/sales` (vender) | T | ✅ | ❌ | `access: 'local'` (VEN-15) | ✅ |
| `GET /api/sales`, `GET /api/sales/:id` | E+D | ✅ | ✅ | — | ✅ |
| `POST /api/sales/:id/void` (anular) | E+D | ✅ | ❌ | `access: 'local'` (H-02 a) | ✅ |

### Proveedores y compras

| Ruta | Roles | Local | Remota | Cómo | Código |
|---|---|:---:|:---:|---|:---:|
| `GET /api/suppliers`, `POST /api/suppliers`, `GET /api/suppliers/:id`, `PATCH /api/suppliers/:id`, `POST /api/suppliers/:id/assign-products`, `GET /api/suppliers/:id/account`, `GET /api/suppliers/:id/suggested-order` | E+D | ✅ | ✅ | — | ✅¹ |
| `POST /api/suppliers/:id/payments` | E+D | ✅ | **parcial** | `source = CASH_REGISTER` → `LOCAL_ONLY` (servicio, PRV-06). Otros orígenes, sí. | ✅ |
| `POST /api/suppliers/:id/refunds` | E+D | ✅ | **parcial** | `source = CASH_REGISTER` → `LOCAL_ONLY` (servicio, PRV-07, H-67 b). Otros orígenes, sí. | ✅ |
| `POST /api/suppliers/:id/opening-balance`, `POST /api/suppliers/:id/adjustments` | D | ✅ | ✅ | — (no mueven la caja) | ✅¹ |
| `POST /api/purchases` | E+D | ✅ | **parcial** | `payNow.source = CASH_REGISTER` → `LOCAL_ONLY` (servicio, PA-07). Sin pago o con otro origen, sí. | ✅ |
| `GET /api/purchases`, `GET /api/purchases/:id` | E+D | ✅ | ✅ | — | ✅¹ |
| `POST /api/purchases/:id/void` (anular compra) | E+D | ✅ | ✅ | — (H-55 i: no mueve la caja) | ✅¹ |
| `POST /api/purchases/:id/price-updates` | E+D | ✅ | ✅ | — | ✅ |
| `POST`, `GET` y `DELETE /api/purchases/:id/attachments…` | E+D | ✅ | ✅ | — | ✅¹ |

### Reportes, copias y auditoría

| Ruta | Roles | Local | Remota | Cómo | Código |
|---|---|:---:|:---:|---|:---:|
| `GET /api/reports/:kind` y `GET /api/reports/:kind/export` (9 reportes × 2) | E+D; `profit` y `stock-valuation` solo D | ✅ | ✅ | — | ✅ |
| `GET /api/backups/status` | T (el servicio recorta según rol) | ✅ | ✅ | — | ✅¹ |
| `GET /api/audit-logs`, `GET /api/audit-logs/:id` | D | ✅ | ✅ | — | ✅ |

**Las 8 rutas `local`:** `POST /api/users`, `POST /api/users/:id/reset-password`, `POST /api/products/:id/stock-adjustments`, `POST /api/cash-sessions`, `POST /api/cash-sessions/:id/close`, `POST /api/cash-movements`, `POST /api/sales`, `POST /api/sales/:id/void`.
**Los 5 bloqueos parciales del servicio:** `PATCH /api/users/:id`, `PATCH /api/settings`, `POST /api/suppliers/:id/payments`, `POST /api/suppliers/:id/refunds` y `POST /api/purchases`. Aparte, el login rechaza al empleado (no es una acción: es quién entra).

## 5. Cambios para `backend`

| # | Cambio | Detalle | Test (sección 7) |
|---|---|---|---|
| B1 | **Rechazar Funnel** en la puerta remota | En `classifyAccess` (o un middleware inmediatamente después, antes del control de `Host`): si `ctx.channel === 'remote'` y el pedido trae el encabezado `Tailscale-Funnel-Request` (cualquier valor; comparar el nombre sin mayúsculas y aceptando `_` en lugar de `-`, como hace Tailscale) → `403 NETWORK_NOT_ALLOWED`, mensaje "El acceso desde internet no está permitido.", y `ACCESS_DENIED` con `details: { reason: 'FUNNEL' }`, como máximo 1 por minuto (mismo `writeAuditThrottled`, clave `funnel`). En la puerta local ese encabezado lo rechaza B6 (`reason: 'PROXY_HEADERS'`), como cualquier `Tailscale-*`. | I-10, I-11 |
| B2 | `access` en `GET /api/health` | `{ status: 'ok', access: 'LOCAL' \| 'REMOTE' }` según `ctx.channel`. El `503` no cambia. Actualizar el test que hoy espera `{ status: 'ok' }` exacto. Si el esquema de la respuesta está en `@kiosco/shared`, agregar el campo ahí. | I-12 |
| B3 | `tailscaleUser` en `ACCESS_DENIED` de la remota | `denyRemote` (y los dos servicios que escriben `ACCESS_DENIED` a mano: `users.service.ts` y `settings.service.ts`) agregan `details.tailscaleUser` cuando `auditContext(req).tailscaleUser` existe. Solo informativo. | I-13 |
| B4 | `deploy/windows/tailscale-setup.ps1` (**estricto**) | ADR 009 sección 4 pasos 4, 5 y 7. **Requisitos, en este orden, antes de tocar nada:** **(a)** usa **solo** `C:\Program Files\Tailscale\tailscale.exe`, y se niega si la firma no es válida de "Tailscale Inc."; **(b)** exige que `C:\kiosco\app\.env` exista con `REMOTE_ENABLED=true` y con `REMOTE_HOST` igual al nombre de Tailscale de la PC (el `.env` va **antes** del script); se niega si no; **(c)** se niega si ya hay algo publicado con `tailscale serve` distinto de lo esperado (**no** lo borra: el administrador corre `tailscale serve reset` a mano y vuelve a correr el script). Después aplica `tailscale set --unattended=true --accept-routes=false --ssh=false --advertise-exit-node=false --advertise-routes= --exit-node= --advertise-connector=false --relay-server-port= --report-posture=false --shields-up=false --webclient=false --auto-update=true --remote-config=false` (`--auto-update=true` y `--remote-config=false` son requisitos; `--accept-dns=false` **solo** si la prueba en la máquina virtual lo aprueba, si no, no se aplica) y `tailscale serve --bg --yes --https=443 http://127.0.0.1:<REMOTE_PORT>`. Luego **valida**: **(a')** `tailscale serve status --json`: solo el puerto 443 con HTTPS, solo la ruta `/` con `proxy http://127.0.0.1:<REMOTE_PORT>`, ninguna otra ruta ni sitio, ningún reenvío TCP (`--tcp`, `--tls-terminated-tcp`) y `AllowFunnel` vacío; **(b')** `tailscale debug prefs`: `RunSSH` false, `RouteAll` false, `ForceDaemon` true, sin `AdvertiseRoutes`, sin `ExitNodeID`, `RunWebClient` false, sin servidor de relevo, `ShieldsUp` false, `remote-config` apagado; **(c')** `DNSName` de `tailscale status --json` (sin el punto final, en minúsculas) igual a `REMOTE_HOST`, y `REMOTE_ENABLED=true`. Si la validación final falla, **apaga lo publicado** (`tailscale serve` del 443 fuera) y **sale con error**: no deja nada a medias. Del `.env` **solo lee** las `REMOTE_*` y no muestra nada más. Repetible; "Hay que correr este script como Administrador" como los demás. **No** toca el firewall (la regla opcional de bloqueo de `100.64.0.0/10` y `fd7a:115c:a1e0::/48` se decide después de probarla, ADR 009 12). | Prueba en Windows (ADR 009 12: "Script estricto") |
| B5 | `.env.example` | Comentarios de `REMOTE_ENABLED` y `REMOTE_HOST`: queda en `false` hasta que el dueño active el acceso remoto (ADR 009 sección 14); al activarlo, `true` y el nombre `*.ts.net` que muestra `tailscale status` (sin `https://`, sin punto final). Sin valores reales. | — |
| B6 | **Puerta local: rechazar encabezados de proxy** (hallazgo M1) | En `classifyAccess` (o un middleware inmediatamente después, antes del control de `Host`): si `ctx.channel === 'local'` y el pedido trae **cualquier** encabezado cuyo nombre empiece con `X-Forwarded-` (por ejemplo `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Forwarded-For`, y cualquier otro con ese prefijo), o `Forwarded`, o **cualquier** encabezado cuyo nombre empiece con `Tailscale-` (comparar sin mayúsculas y tratando `_` como `-`) → `403 NETWORK_NOT_ALLOWED`, mensaje "Este pedido no parece venir directo desde la red del local.", y `ACCESS_DENIED` con `details: { reason: 'PROXY_HEADERS', headers: [<nombres, sin valores>] }`, como máximo 1 por minuto (`writeAuditThrottled`, clave `proxy-headers`). Corre **en todos los métodos** (también `GET`) y **antes** que cualquier otro control salvo la clasificación por red. Por qué: `tailscale serve` **siempre** agrega `X-Forwarded-Host` y `X-Forwarded-Proto`; si se lo apuntara por error a la 3000, el control de `Host` no alcanza con un cliente que no sea navegador (ADR 009 sección 6). El navegador, las tablets y el proxy de Vite en desarrollo no mandan esos encabezados (confirmar que `apps/web/vite.config.ts` no prende `xfwd`). | I-9, I-18 |
| B7 | **Arreglo en `users.service.ts`** (hallazgo bajo B1) | El `ACCESS_DENIED` de "subir de rol o reactivar desde afuera" (`PATCH /api/users/:id`) se escribe hoy **dentro** de la transacción que tiene bloqueada la fila del usuario (`FOR UPDATE`) y tarda unos 5 s esperando ese bloqueo. **Implementado así:** la decisión se sigue tomando **dentro** de la transacción, con el `FOR UPDATE` puesto (para que no haya carreras); la transacción termina con un error interno y la **auditoría** se escribe **después**, ya sin bloqueos. El resultado para la persona es el mismo `403 LOCAL_ONLY`. | I-19 |

**No cambia:** cookies, duración de sesión, límites de intentos, `trust proxy`, `X-Forwarded-For` en la puerta remota (ya se toma el último valor, que `tailscale serve` reemplaza), el control de `Host` ni ninguna declaración `access`.

**Orden de los controles en cada pedido** (ADR 003 punto 5, con lo nuevo): 1) puerta y red (`NETWORK_NOT_ALLOWED`: IP fuera de `LOCAL_CIDRS` en la local; **B6** encabezados de proxy en la local; **B1** Funnel en la remota) → 2) `Host` → 3) helmet y registro → 4) CSRF → 5) cuerpo → 6) sesión → 7) rol → 8) puerta de la ruta → 9) validación y reglas.

## 6. Comportamiento de la pantalla (`frontend`, con `/impeccable`)

Usa `useIsRemote()` (`apps/web/src/lib/useRole.ts`) con la sesión, y `access` de `GET /api/health` en el login. Casi todo ya está hecho en las etapas 2 a 8; esta lista separa lo que **falta** (F) de lo que **hay que verificar** (V).

### 6.1 Qué se oculta y qué se apaga

| Acción | Desde afuera | Estado |
|---|---|---|
| **"Vender"** en el menú principal | **Oculto** | F1: hoy se ve (`layout/navigation.ts`). |
| **"Ir a vender"** en Inicio | **Oculto**; en su lugar, accesos a Reportes, Precios y Compras según el rol | F2: hoy se ve (`pages/HomePage.tsx`). |
| `/vender` escrito a mano | Pantalla "Solo desde el local" (ya existe en `SalePage`) | V |
| Abrir caja, cerrar caja, ingresos y salidas | Botones a la vista **apagados** con la nota "Solo desde el local" | V (`CashListPage`, `CashDetailPage`, `CloseCashPage`, `StaleCashNotice`) |
| Ver cajas, arqueo y **agregar notas** al cierre | Igual que adentro | V |
| Anular una venta | Apagado, "Anular: solo desde el local" | V (`SaleDetailPage`) |
| Pago a proveedor o devolución **con efectivo de la caja**; "pagar ahora" de una compra con efectivo de la caja | La opción "Efectivo de la caja" **apagada** con la nota; los otros orígenes, normales | V (`SupplierDetailPage`, `PurchaseNewPage`) |
| Crear usuario, resetear contraseña, subir de rol, reactivar | Apagados con la nota | V (`UsersPage`, `UserFormPage`) |
| Ajustar stock | Apagado con la nota | V (`ProductDetailPage`, `RestockPage`, `StockAdjustPage`) |
| Hora de corte | Campo apagado con la nota; el resto de la configuración, normal | V (`SettingsPage`) |
| Reportes, precios, aumentos, compras, proveedores, importación, copias, auditoría | Igual que adentro | V |

Regla: **ocultar** solo lo que no tiene sentido mirar desde afuera (la pantalla de venta); **apagar con nota** lo que está en una pantalla que sí se usa desde afuera, para que la persona sepa que existe y dónde se hace.

### 6.2 Aviso de acceso remoto

- F3: la banda fija de `AppLayout` ya existe. Texto nuevo: **"Estás entrando desde afuera del local. Desde acá no se puede vender, manejar la caja, ajustar stock, crear usuarios ni resetear contraseñas."** Puede sumar, en texto secundario, "Tu sesión vence a las HH:MM" con el `expiresAt` de la sesión (hora de Buenos Aires).
- F4: en la **pantalla de login**, si `GET /api/health` responde `access: "REMOTE"`, un aviso: **"Acceso desde afuera del local: solo dueño y encargado."**

### 6.3 Después del login remoto

- F5: nunca llevar a `/vender` después de entrar por la remota: ir a Inicio (o a la pantalla de donde venía, si no es `/vender`).

### 6.4 Mensajes

- F6: `LOCAL_ONLY` **desde la remota** (`apiMessages.ts`, fuera del login): "Esto solo se puede hacer desde el local. Si estás en el local, entrá con la dirección del local (no la de Tailscale)." En la local se deja el texto de hoy.
- V: login de empleado por la remota: el título y texto de `loginErrors.ts` ("Tu usuario solo puede entrar desde el local").
- F7: `LOGIN_LOCKED` desde la remota: agregar "En el local podés seguir entrando." (el bloqueo es por puerta).
- V: `401 UNAUTHENTICATED` a las 4 h → login con "Tu sesión terminó. Volvé a entrar.", sin perder la pantalla a la que se quería volver.

### 6.5 Celular

- V: desde afuera se usa casi siempre el celular: revisar con `/impeccable` que reportes, precios, compras, proveedores y configuración se usen bien en una pantalla angosta (la venta no hace falta: no se usa desde afuera).

## 7. Tests (`qa`)

### 7.1 Cómo se simula la puerta remota sin Tailscale

Ya está armado en `apps/api/test/helpers.ts`:
- `buildTestApp('remote')` arma la app de la puerta remota (`createApp({ channel: 'remote' })`) con `REMOTE_ENABLED=true` y `REMOTE_HOST=kiosco.tail1234.ts.net`.
- `clientFor(app, 'remote')` manda `Host: kiosco.tail1234.ts.net` y, en lo que cambia datos, `X-Kiosco: 1` y `Origin: https://kiosco.tail1234.ts.net`, como el navegador detrás de `tailscale serve`.
- La cookie `__Host-kiosco_sid` (con `Secure`) se pasa a mano con `sessionCookie(res)`: supertest habla HTTP, pero la API decide `Secure` por la puerta, no por el protocolo.
- Para imitar lo que agrega `tailscale serve` (ADR 009 sección 1): `.set('X-Forwarded-For', '100.101.102.103')`, `.set('X-Forwarded-Proto', 'https')`, `.set('Tailscale-User-Login', 'dueno@example.com')`. Para Funnel: `.set('Tailscale-Funnel-Request', '?1')`.
- Para "un equipo de Tailscale que apunta directo a la puerta local": `buildTestApp('local', { remoteAddressOverride: () => '100.101.102.103' })` (también `fd7a:115c:a1e0::5`).
- Para "`tailscale serve` apuntado a la puerta local" (B6): `buildTestApp('local')` con la IP por defecto (`127.0.0.1`), `clientFor(app, 'local')` (o sea `Host: localhost:3000`, que **pasa** el control de `Host`) y `.set('X-Forwarded-Proto', 'https')` y demás encabezados de proxy.

### 7.2 Integración (Vitest + supertest, base real)

Los que ya existen se listan para que qa los **recorra y confirme**; los nuevos se marcan **NUEVO**.

| # | Caso | Esperado | Estado |
|---|---|---|---|
| I-1 | **Matriz de rutas:** recorrer la pila de Express (como `routes-access.test.ts`) y comparar la lista de rutas `access: 'local'` con la lista exacta de la sección 4 (8 rutas). | Igual, ni una más ni una menos. Si alguien cambia una ruta, el test obliga a actualizar este documento. | **NUEVO** (hoy solo se comprueban las 2 de usuarios). |
| I-2 | Por la remota, encargado y dueño: vender, anular venta, abrir caja, cerrar caja, ingreso y salida de caja, ajustar stock. | `403 LOCAL_ONLY`, `ACCESS_DENIED` auditado con `channel = REMOTE`, nada guardado. | Existen (venta, anulación, apertura, cierre, movimientos y ajuste); confirmar que cada uno mira la auditoría. |
| I-3 | Por la remota: pago a proveedor, devolución y "pagar ahora" con `CASH_REGISTER`; los mismos con transferencia. | Efectivo de la caja: `403 LOCAL_ONLY` sin guardar; transferencia: `201`. | Existen. |
| I-4 | Por la remota, el dueño: crear usuario, resetear contraseña, subir de rol, reactivar; bajar de rol, desactivar, cambiar nombre. | Los cuatro primeros `403 LOCAL_ONLY`; los otros `200`. | Existen. |
| I-5 | Por la remota, el dueño: `PATCH /api/settings` con `businessDayCutoff` y sin él. | `403 LOCAL_ONLY` / `200`. | Existe. |
| I-6 | Por la remota funcionan: un reporte y su exportación, cambio de precio, aumento masivo, cargar una compra sin pago, **anular una compra**, importación (vista previa y confirmación), nota de cierre, ver la caja abierta y la lista de cajas, ver ventas, **copias** (estado), **auditoría**, **categorías** y **proveedores** (alta y edición), **ajuste de cuenta del dueño**. | `200`/`201`. | Existen reportes, precios, aumentos, compra, importación, notas, caja abierta, ventas, auditoría; **NUEVO** para anular compra, lista de cajas, copias, categorías, proveedores y ajuste/saldo inicial. |
| I-7 | Empleado por la remota: con la clave correcta y con la incorrecta; empleado con sesión remota abierta que pasa a serlo. | `403 LOCAL_ONLY` (sin sumar fallo) / `401` / `401` en el pedido siguiente. | Existen. |
| I-8 | Equipo de Tailscale directo a la puerta local (`100.101.102.103` y `fd7a:115c:a1e0::5`) a `POST /api/auth/login` y `GET /api/health`. | `403 NETWORK_NOT_ALLOWED`, `ACCESS_DENIED` auditado. | Existen unitarios de clasificación; **NUEVO** como integración con la ruta de login. |
| I-9 | **`tailscale serve` apuntado a la puerta local** (M1): app local, socket `127.0.0.1`. (a) `Host: localhost:3000` + `X-Forwarded-Proto: https`, en `GET /api/health`, `POST /api/auth/login` (con contraseña correcta) y `POST /api/sales` con cookie local válida; (b) lo mismo con cada uno por separado: `X-Forwarded-Host`, `X-Forwarded-For`, `Forwarded: for=100.64.1.2`, `Tailscale-User-Login`, `tailscale_user_login`, `Tailscale-Algo-Nuevo`, `X-Forwarded-Algo-Nuevo` (cualquier encabezado con el prefijo `X-Forwarded-`); (c) `Host: kiosco.tail1234.ts.net` sin encabezados de proxy. | (a) y (b): `403 NETWORK_NOT_ALLOWED`, **sin** cookie de sesión en la respuesta, nada guardado, `ACCESS_DENIED` con `reason: 'PROXY_HEADERS'` y los nombres de los encabezados (una sola fila por minuto). (c): `403 HOST_NOT_ALLOWED`. | **NUEVO** (B6). |
| I-10 | **Funnel:** por la remota, `GET /api/health` y `POST /api/auth/login` con `Tailscale-Funnel-Request: ?1` (y la variante `Tailscale_Funnel_Request`). | `403 NETWORK_NOT_ALLOWED`; `ACCESS_DENIED` con `reason: 'FUNNEL'`, una sola fila para dos pedidos seguidos. | **NUEVO** (B1). |
| I-11 | El mismo encabezado por la **local**. | `403 NETWORK_NOT_ALLOWED` por B6 (`reason: 'PROXY_HEADERS'`), igual que cualquier `Tailscale-*` en la local. | **NUEVO** (B1 y B6). |
| I-12 | `GET /api/health` por cada puerta. | `{ status: 'ok', access: 'LOCAL' }` / `{ …, access: 'REMOTE' }`. | **NUEVO** (B2; cambia el test actual). |
| I-13 | Por la remota con `Tailscale-User-Login: dueno@example.com`: una ruta `local` y un pago con efectivo de la caja. | `ACCESS_DENIED` con `details.tailscaleUser = 'dueno@example.com'`. | **NUEVO** (B3). |
| I-14 | Auditoría del login remoto con `X-Forwarded-For: 100.101.102.103` y con `fd7a:115c:a1e0::5`; y con un `X-Forwarded-For` falso de dos valores. | `ipAddress` = el último valor normalizado; sigue siendo remoto. | Existe el de IPv4; **NUEVO** el de IPv6 de Tailscale. |
| I-15 | Cookies de la remota: `__Host-kiosco_sid`, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, sin `Domain`, `Max-Age` 14400; HSTS presente en la remota y ausente en la local; cookie de una puerta usada en la otra. | Como dice. | Existen. |
| I-16 | Límite de intentos: 5 fallos por la remota bloquean al usuario **solo** en la remota (en la local entra). | `429 LOGIN_LOCKED` remota / `200` local. | Existe; confirmar. |
| I-17 | Sesión remota vence a las 4 h (reloj adelantado). | `401` y cookie borrada. | Existe. |
| I-18 | **B6 no rompe lo de siempre:** por la local, los pedidos del mostrador y de una tablet (`192.168.1.50`) **sin** encabezados de proxy: login, venta, `GET /api/health`; y por la **remota**, los mismos encabezados de `tailscale serve` (`X-Forwarded-*`, `Tailscale-User-Login`). | Local: `200`/`201`. Remota: funcionan (B6 solo mira la puerta local). | **NUEVO** (B6). |
| I-19 | **B7:** por la remota, el dueño intenta subir de rol y reactivar a un usuario. | `403 LOCAL_ONLY` sin esperar un bloqueo (los tests ponen un tope amplio para no fallar en una CI cargada); existe la fila `ACCESS_DENIED` con `change: 'ROLE_UP'` / `'REACTIVATE'`; el usuario no cambió. Ojo: por el límite de 1 fila por minuto por usuario, dos rechazos seguidos del mismo dueño dejan solo la primera fila; cada caso se prueba con un dueño distinto. | **NUEVO** (B7; el test actual de I-4 sigue). |

### 7.3 Pantalla (Vitest + Testing Library, `access: 'REMOTE'` simulado)

Siguen el patrón de `apps/web/src/pages/RemoteAccess.test.tsx`:
- F1/F2: con `REMOTE`, ni el menú ni Inicio muestran "Vender"; con `LOCAL`, sí.
- F3: la banda dice el texto nuevo y, si se implementa, la hora de vencimiento.
- F4: el login muestra el aviso cuando `/api/health` devuelve `access: 'REMOTE'`, y no lo muestra con `LOCAL`.
- F5: después de entrar por la remota no se navega a `/vender`.
- F6/F7: los mensajes de `LOCAL_ONLY` y `LOGIN_LOCKED` cambian por puerta.
- V: un test por pantalla de la tabla 6.1 que todavía no tenga el suyo (botón apagado + nota "Solo desde el local").

### 7.4 e2e (Playwright)

**No** se prueba la puerta remota con Playwright: necesitaría HTTPS real con el nombre de `REMOTE_HOST` (la cookie `__Host-` y el `Origin` lo exigen), o sea Tailscale. Lo cubren la integración (7.2), los tests de pantalla (7.3) y la prueba manual (7.5). El guardián "sin internet" de `e2e/fixtures.ts` sigue corriendo como siempre.

### 7.5 Prueba manual (plan, con Tailscale real)

La lista completa está en el **ADR 009 sección 12**. Mínimo, la del plan: desde un celular con datos móviles (sin el WiFi del local), entrar, ver un reporte, cambiar un precio e intentar abrir la caja (rechazado); cortar internet en el local y seguir vendiendo en el mostrador.

**Queda pendiente de la decisión del dueño sobre el plan de Tailscale** (H-90 c): no se asume que se hace en el plan gratuito. Con qué cuenta y plan se hace, y si es antes de la entrega, es una pregunta abierta en `plan.md` ("Pendiente antes de la entrega"). La etapa se cierra con 7.2 y 7.3 en verde y la revisión de `seguridad`.

## 8. Preguntas abiertas

**H-89** y **H-90**, resueltas por el dueño el 2026-12-18 (`requisitos.md` 7.13): el encargado entra con su propia cuenta de Tailscale (Miembro, verificación en dos pasos por app o passkey) y el acceso remoto queda **apagado** en el kiosco hasta que el dueño elija el plan. Ninguna de las dos cambia este contrato. Queda abierta, en `plan.md`, la pregunta de con qué cuenta y plan se hace la prueba con Tailscale real.
