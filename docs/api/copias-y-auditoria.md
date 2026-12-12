# API — Copias de seguridad, aviso al arrancar y visor de auditoría

> Etapa 8, tarea 1. Requisitos: **NF-04** (copias al cerrar cada caja y al arrancar si la última tiene más de 12 h, con adjuntos, en una carpeta que sube Google Drive, nombre temporal y renombre, aviso si falla), **NF-18** (cortes de luz; aviso de caja abierta al arrancar), **NF-08** (auditoría) y **H-18 b** (retención). Deuda del plan: **visor de auditoría solo para el dueño** (decisión del dueño del 2026-12-02, pasado desde la etapa 7).
> Base: contrato común (`docs/api/README.md`), ADR 003 (puertas), **ADR 006** (instalación y copias: cómo se hacen, dónde, nombre, retención, restauración), `docs/api/caja.md` (cierre, sección 10, y aviso de caja vieja, sección 14), `modelo-datos.md` 2.21 (`audit_logs`) y 6.
> **Sin tablas nuevas:** la fecha de las copias sale de los nombres de los archivos (`modelo-datos.md` 6); el último intento vive en memoria del proceso (al reiniciar se vuelve a mirar la carpeta).
> **Decidido por el dueño (2026-12-06): H-86 b** — filtros del visor: fechas, persona, tipo de acción, puerta (local o remota) y buscar un registro puntual (por ejemplo "venta 1532"). Detalle en la sección 8.
> **Decidido por el dueño (2026-12-10): copias cifradas** (ADR 006 6.7). Los empleados usan la misma sesión de Windows que lee la carpeta de copias (hallazgo A1 de `seguridad`, Alto), así que todo lo que va a Drive y al pendrive se cifra con `age` y una clave pública; la privada la guarda el dueño fuera de la PC en dos lugares; prueba de restauración cada mes. Cambia: nombres `.dump.age` (2.1, 6.1), códigos `BACKUP_KEY_MISSING`, `BACKUP_KEY_INVALID` y `BACKUP_ENCRYPT_FAILED` (2.2), campos `encryption` y `lastRestoreTest` (2.3), textos de pantalla (5), casos 19 a 32 (6.2). **Resueltos por el dueño (2026-12-10): H-87 a)** banda amarilla solo para el dueño si pasaron más de 31 días sin una prueba de restauración que salió bien o si la última falló (campo `restoreTestDue`, 2.3 y 5); **H-88 b)** la segunda copia de la clave privada se prueba cada 6 meses (sección 8.1). Pantallas de copias y auditoría en el menú **"Sistema"** (5).

## 1. Resumen de rutas

| Método y ruta | Qué hace | Acceso | Roles | Respuesta según rol |
|---|---|:---:|---|---|
| `GET /api/backups/status` | Estado de las copias de seguridad | `any` | Todos | OWNER y MANAGER: `BackupStatus`; EMPLOYEE: `BackupStatusPublic` (2.3) |
| `POST /api/cash-sessions/:id/close` (**ya existe**) | Cierra la caja; ahora además **dispara la copia** | `local` | Todos (H-04 b) | Suma el campo `backup` (2.4) |
| `GET /api/cash-sessions/current` (**ya existe**) | Aviso de caja abierta de un día anterior | `any` | Todos | Sin cambios (sección 3) |
| `GET /api/audit-logs` | Lista del registro de auditoría, con filtros y paginada | `any` | **Solo OWNER** | — |
| `GET /api/audit-logs/:id` | Un registro con su detalle completo | `any` | **Solo OWNER** | — |

- **No hay rutas para hacer, descargar, borrar ni restaurar copias** (ADR 006 secciones 6.2 y 7): se hacen solas, y restaurar es un procedimiento de consola en la PC.
- El visor y el estado de copias se ven también desde afuera (ADR 003: "todo lo demás que el rol permita"). Son de solo lectura.

## 2. Copias de seguridad

### 2.1 Cómo funcionan (resumen del ADR 006)

- Se hacen **solas**: después de cada cierre de caja, al arrancar si la última copia válida tiene más de `BACKUP_MAX_AGE_HOURS` (12) y en un control cada 30 minutos con esa misma regla. A mano solo por consola (`npm run backup:now`).
- Cada copia: un archivo **cifrado** `kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.age` en `BACKUP_DIR\bases\` (volcado y verificado en claro en `BACKUP_TMP_DIR`, cifrado ahí mismo, y movido al terminar; ADR 006 6.7.4) + el **espejo cifrado** de adjuntos en `BACKUP_DIR\adjuntos\` (un `<nombre>.age` por adjunto).
- **Cifradas (2026-12-10):** a `BACKUP_DIR` y al pendrive nunca llega un archivo sin cifrar. Si falta la clave pública (`BACKUP_AGE_RECIPIENT`) o no sirve, **no se hacen copias** y se avisa (2.2). La API no puede abrir las copias (no tiene la clave privada).
- **Prueba de restauración mensual** por consola (`npm run backup:test-restore`, ADR 006 6.7.9); deja un registro `BACKUP_RESTORE_TEST` en la auditoría, del que sale `lastRestoreTest` (2.3).
- Retención H-18 b después de cada copia exitosa.
- **De a una por vez**; un cierre durante una copia deja **una** copia pendiente.

### 2.2 Estados y códigos

```ts
BackupStateSchema = 'OK' | 'RUNNING' | 'FAILED' | 'STALE' | 'NOT_CONFIGURED';
BackupReasonSchema = 'CASH_CLOSE' | 'STARTUP' | 'AGE_CHECK' | 'MANUAL';   // en el nombre: cierre | arranque | control | manual
BackupResultSchema = 'OK' | 'FAILED';
BackupErrorCodeSchema =
  | 'BACKUP_DISABLED'            // BACKUP_DIR vacío (desarrollo y tests)
  | 'BACKUP_CONFIG_INVALID'      // carpetas en distinta unidad, tmp dentro de BACKUP_DIR, falta BACKUP_DATABASE_URL
  | 'BACKUP_DIR_NOT_WRITABLE'    // no se puede escribir en BACKUP_DIR o BACKUP_TMP_DIR
  | 'BACKUP_TOOL_NOT_FOUND'      // no está pg_dump / pg_restore (PG_BIN_DIR) o age / age-inspect (AGE_BIN_DIR)
  | 'BACKUP_TOOL_VERSION'        // pg_dump más viejo que el servidor, o age más viejo que 1.3
  | 'BACKUP_KEY_MISSING'         // (2026-12-10) BACKUP_DIR puesta y BACKUP_AGE_RECIPIENT vacía: no se hacen copias
  | 'BACKUP_KEY_INVALID'         // (2026-12-10) la clave pública no empieza con age1pq1, age no la acepta, o es una clave PRIVADA
  | 'BACKUP_DISK_FULL'           // poco espacio libre (ADR 006 6.2)
  | 'BACKUP_DUMP_FAILED'         // pg_dump terminó con error (por ejemplo, la base no responde)
  | 'BACKUP_VERIFY_FAILED'       // pg_restore --list no pudo leer el archivo en claro (antes de cifrar)
  | 'BACKUP_ENCRYPT_FAILED'      // (2026-12-10) age falló o age-inspect no reconoce el cifrado; no se escribió nada en BACKUP_DIR
  | 'BACKUP_TIMEOUT'             // pg_dump pasó los 10 minutos
  | 'BACKUP_ATTACHMENTS_FAILED'  // la base quedó copiada, pero no todos los adjuntos
  | 'BACKUP_INTERRUPTED';        // se cortó (parada del servicio); solo en el registro
```

**Estado** (`state`), en este orden de prioridad:

| `state` | Cuándo | Qué ve encargado y dueño |
|---|---|---|
| `NOT_CONFIGURED` | `BACKUP_DIR` vacío o la revisión de arranque falló (ADR 006 6.6); `errorCode` dice por qué. | Aviso rojo en todas las pantallas: "Las copias de seguridad no están funcionando. Avisale a quien instaló el sistema." Con `BACKUP_KEY_MISSING` o `BACKUP_KEY_INVALID`, el texto es: "Las copias de seguridad están frenadas: falta la clave para cifrarlas (o no es válida). No se está guardando ninguna copia. Avisale a quien instaló el sistema." |
| `RUNNING` | Hay una copia en curso. | En la pantalla de copias: "Haciendo una copia…". Sin aviso general. |
| `FAILED` | El **último** intento falló. | Aviso rojo: "La última copia de seguridad falló (hora). Avisale a quien instaló el sistema." |
| `STALE` | No hay ninguna copia válida, o la más nueva tiene más de `BACKUP_MAX_AGE_HOURS`, y no hay una en curso. | Aviso amarillo: "La última copia tiene más de 12 horas." |
| `OK` | El último intento salió bien y la última copia es reciente. | Nada (solo la pantalla de copias). |

### 2.3 Esquemas de respuesta

```ts
BackupCopySchema = {
  fileName: string;                  // solo el nombre, nunca la ruta: "kiosco_20261206-213512_cierre.dump.age"
  createdAt: string;                 // ISO UTC, sacado del nombre (hora de Buenos Aires)
  reason: BackupReason;
  sizeBytes: number;                 // entero
}

BackupStatusSchema = {               // OWNER y MANAGER
  state: BackupState;
  errorCode: BackupErrorCode | null; // el del último intento fallido o el de NOT_CONFIGURED
  maxAgeHours: number;               // BACKUP_MAX_AGE_HOURS
  running: { reason: BackupReason; startedAt: string } | null;
  hasPendingRun: boolean;            // hay una copia esperando a que termine la actual
  lastAttempt: {
    reason: BackupReason; startedAt: string; finishedAt: string;
    result: BackupResult; errorCode: BackupErrorCode | null;
    cashSessionId: number | null;    // si la disparó un cierre
  } | null;                          // null: todavía no hubo intentos desde que arrancó la API
  lastSuccess: BackupCopy | null;    // la copia válida más nueva de la carpeta
  copies: BackupCopy[];              // todas las que quedan (retención H-18 b), la más nueva primero
  attachments: { fileCount: number; totalBytes: number; deletedKeptCount: number };   // espejo
  extraDir: {
    isConfigured: boolean;
    lastResult: 'OK' | 'FAILED' | 'NOT_FOUND' | null;   // NOT_FOUND = pendrive desconectado
    lastCopyAt: string | null;
  };
  clockWarning: boolean;             // la copia más nueva es "del futuro": no se borró nada (ADR 006 6.4)
  encryption: {                      // (2026-12-10) ADR 006 6.7
    recipientHint: string | null;    // "…" + últimos 8 caracteres de BACKUP_AGE_RECIPIENT (ej. "…k2q9xw7d"); null si falta.
                                     // Es pública; sirve para compararla con lo anotado en la hoja de la clave privada
  };
  lastRestoreTest: {                 // (2026-12-10) el BACKUP_RESTORE_TEST más nuevo de audit_logs; null si nunca hubo
    at: string;                      // ISO UTC
    result: 'OK' | 'FAILED';
    fileName: string | null;         // la copia probada (solo el nombre)
  } | null;
  restoreTestDue?: boolean;          // H-87 a (2026-12-10). SOLO en la respuesta al OWNER (al MANAGER no se manda).
                                     // true si lastRestoreTest es null, si su result es FAILED, o si pasaron más de
                                     // 31 días (31 × 24 h) desde lastRestoreTest.at; false en otro caso
  checkedAt: string;
}

BackupStatusPublicSchema = {         // EMPLOYEE: solo lo que necesita la pantalla de cierre
  state: BackupState;
  lastAttempt: { result: BackupResult; finishedAt: string } | null;
}
```

- **Nunca** se devuelven rutas del disco, la salida de `pg_dump` o de `age` ni el texto del error: solo el código. El detalle queda en el registro del servidor (README 4). La clave pública completa tampoco se devuelve (no es secreta, pero no hace falta): solo `recipientHint`.
- `lastRestoreTest` se lee con una consulta sobre `audit_logs` (`action = 'BACKUP_RESTORE_TEST'`, la más nueva), que usa el índice `(action, created_at)`: sin índices nuevos.
- **No hay estado "subido a Drive":** no se puede saber sin la API de Google (PA-35). La pantalla dice "Google Drive la sube cuando hay internet".

### 2.4 `GET /api/backups/status`

- **Sesión:** sí. **Acceso:** `any`. **Roles:** todos (el empleado, con `BackupStatusPublic`).
- Lee la carpeta en cada pedido (son pocas decenas de archivos) y el estado en memoria. Sin caché (README 1.1).
- **Errores:** `401`. **Auditoría:** no.
- **Ejemplo** (dueño, la noche del 06/12/2026):

```json
{
  "state": "OK", "errorCode": null, "maxAgeHours": 12, "running": null, "hasPendingRun": false,
  "lastAttempt": { "reason": "CASH_CLOSE", "startedAt": "2026-12-07T00:35:12.000Z",
                   "finishedAt": "2026-12-07T00:35:40.000Z", "result": "OK", "errorCode": null,
                   "cashSessionId": 152 },
  "lastSuccess": { "fileName": "kiosco_20261206-213512_cierre.dump.age", "createdAt": "2026-12-07T00:35:12.000Z",
                   "reason": "CASH_CLOSE", "sizeBytes": 31457536 },
  "copies": [ { "fileName": "kiosco_20261206-213512_cierre.dump.age", "createdAt": "2026-12-07T00:35:12.000Z",
                "reason": "CASH_CLOSE", "sizeBytes": 31457536 } ],
  "attachments": { "fileCount": 412, "totalBytes": 1288494780, "deletedKeptCount": 2 },
  "extraDir": { "isConfigured": false, "lastResult": null, "lastCopyAt": null },
  "clockWarning": false,
  "encryption": { "recipientHint": "…k2q9xw7d" }, "restoreTestDue": false,
  "lastRestoreTest": { "at": "2026-12-05T13:10:00.000Z", "result": "OK",
                       "fileName": "kiosco_20261204-224501_cierre.dump.age" },
  "checkedAt": "2026-12-07T00:36:00.000Z"
}
```

(`copies` recortado en el ejemplo.)

### 2.5 Cierre de caja: campo nuevo `backup`

`POST /api/cash-sessions/:id/close` (`caja.md` 10) **suma** a su respuesta (para todos los roles, en `CashSessionClosedPublic` y en `CashSessionDetail` de esta ruta; el `GET /api/cash-sessions/:id` no cambia):

```ts
CloseCashSessionBackupSchema = {
  status: 'STARTED' | 'QUEUED' | 'NOT_CONFIGURED';   // QUEUED: había otra copia en curso, sigue después
  requestedAt: string;                               // ISO: hora del pedido de copia
}
```

- La copia arranca **después** de confirmar la transacción del cierre (`caja.md` 10.1 paso 8) y la respuesta **no la espera** (una copia puede tardar decenas de segundos).
- La pantalla de cierre consulta `GET /api/backups/status` cada 3 segundos hasta que `lastAttempt.finishedAt >= requestedAt` y `state` no es `RUNNING` (como máximo 5 minutos), y muestra el resultado (sección 5).
- Un reintento del cierre que responde `409 CASH_SESSION_ALREADY_CLOSED` no dispara otra copia.

### 2.6 Registro del servidor

Cada copia deja en el registro (`pino`): inicio (motivo), fin (duración, tamaño, adjuntos cifrados, copias borradas por la retención) o error (código + detalle técnico **sin** contraseñas: la de `kiosco_backup` viaja en `PGPASSWORD` y nunca se registra). Nivel `info` si salió bien, `error` si falló, `warn` para `clockWarning`, pendrive desconectado y **cambio de clave** (con los finales de la clave vieja y la nueva). El valor de `BACKUP_AGE_RECIPIENT` nunca se registra completo, y si es una clave privada pegada por error, **nada** de su valor (ADR 006 6.7.7).

## 3. Aviso de caja abierta al arrancar (NF-18)

**Ya está hecho** desde la etapa 4 (`caja.md` 14): `GET /api/cash-sessions/current` devuelve `isFromPreviousBusinessDay` y `canClose`, la pantalla lo consulta al cargar y después de cada login (`StaleCashNotice`), y la API lo deja en el registro al arrancar. H-49 a: solo aviso, se sigue vendiendo. **En esta etapa no cambia el contrato**; solo se **prueba en Windows** con un apagón real (sección 7). Un corte de luz en medio del mismo turno no genera aviso (la caja sigue siendo de hoy y se sigue usando).

## 4. Visor de auditoría (solo el dueño)

### 4.1 Qué es y qué no es

- Pantalla y rutas **de solo lectura** sobre `audit_logs` (`modelo-datos.md` 2.21). La auditoría guarda costos, importes, nombres de usuario, IP y la puerta: por eso es **solo para el dueño** (decisión del 2026-12-02).
- **No** es un reporte de REP-01 a REP-09: no tiene día de trabajo ni exportación a Excel (si el dueño la quiere, se agrega después sin cambiar estas rutas).
- **Nadie** puede editar ni borrar registros: no hay rutas, y además el usuario de base de la aplicación no tiene permiso (ADR 006 2.3).
- Mirar el visor **no** se audita (es lectura, como los reportes en pantalla).

### 4.2 Esquemas

```ts
AuditLogListQuerySchema = {          // estricto; README 5. Filtros de H-86 b (decidido 2026-12-06); todos opcionales y combinables (AND)
  page?: number;                     // default 1
  pageSize?: number;                 // 1 a 100, default 50
  from?: string; to?: string;        // FECHAS. YYYY-MM-DD, día CALENDARIO de Buenos Aires (como el historial de stock),
                                     // ambos incluidos; si viene uno, viene el otro; to >= from; hasta 366 días.
                                     // Sin from/to: todas las fechas (lo usa "buscar un registro")
  userId?: number;                   // PERSONA. Entero > 0; incluye usuarios desactivados; un id que no existe → lista vacía
  action?: AuditAction;              // TIPO DE ACCIÓN. Una de AUDIT_ACTIONS (shared/audit.ts); una sola por pedido
  channel?: 'LOCAL' | 'REMOTE' | 'SCRIPT';   // PUERTA. SCRIPT = consola de la PC (owner:reset)
  entityType?: AuditEntityType;      // REGISTRO PUNTUAL: tipo. Uno de AUDIT_ENTITY_TYPES (lista nueva en shared, 4.2.1)
  entityId?: string;                 // REGISTRO PUNTUAL: id. ^[1-9][0-9]{0,9}$ (los ids son enteros); solo junto con entityType;
                                     // se compara EXACTO con audit_logs.entity_id (texto): "venta 1532" = Sale + "1532"
}
// Orden fijo: createdAt descendente, después id descendente (lo más nuevo primero).

AuditLogUserRefSchema = { id: number; username: string; fullName: string; isActive: boolean };

AuditLogListItemSchema = {
  id: number;
  createdAt: string;                 // ISO UTC
  action: AuditAction;               // la pantalla lo muestra con AUDIT_ACTION_LABELS (nuevo en shared, en español)
  entityType: string;
  entityId: string | null;
  channel: 'LOCAL' | 'REMOTE' | 'SCRIPT';
  ipAddress: string | null;
  user: AuditLogUserRef | null;      // null: login fallido con usuario inexistente, acceso sin sesión, owner:reset
  hasDetails: boolean;
}

AuditLogListResponseSchema = PaginatedSchema(AuditLogListItemSchema);

AuditLogDetailSchema = AuditLogListItem & {
  details: Record<string, unknown> | null;   // el JSON guardado, filtrado (4.4)
}
```

#### 4.2.1 Listas nuevas en `shared` (`shared/audit.ts`)

- `AUDIT_ACTION_LABELS`: nombre en español de cada `AuditAction` y su **grupo** para el desplegable (Ventas, Caja, Stock, Precios, Compras, Proveedores, Usuarios y accesos, Configuración, Reportes e importaciones). Un test verifica que toda acción de `AUDIT_ACTIONS` tiene nombre y grupo.
- `AUDIT_ENTITY_TYPES`: los `entityType` que escribe la API hoy (`Sale`, `Purchase`, `PurchaseAttachment`, `Product`, `Category`, `Subcategory`, `BulkPriceUpdate`, `CashSession`, `CashSessionNote`, `CashMovement`, `PaymentMethod`, `Supplier`, `User`, `Setting`, `Report`, `Route`) más `ProductImport` (etapa 8) y `Backup` (2026-12-10).
- **Acciones nuevas (2026-12-10, ADR 006 6.7):** `BACKUP_RESTORE_TEST` ("Prueba de restauración de copias"; la escribe `npm run backup:test-restore`) y `BACKUP_KEY_CHANGED` ("Cambio de la clave de las copias"; la escribe el servicio al notar una clave pública distinta). Las dos con `channel = SCRIPT`, sin usuario, `entityType = Backup`, `entityId` vacío; grupo **Configuración** en `AUDIT_ACTION_LABELS`. `details` sin importes ni claves: solo los **últimos 8 caracteres** de las claves públicas. `backend` la saca del código y un test verifica que cada llamada a la auditoría usa uno de la lista (así el filtro nunca deja afuera un tipo).
- `AUDIT_RECORD_SEARCH_TYPES` (subconjunto, con nombre en español, para "buscar un registro" de la pantalla): Venta (`Sale`), Compra (`Purchase`), Producto (`Product`), Caja (`CashSession`), Proveedor (`Supplier`), Usuario (`User`), Categoría (`Category`), Subcategoría (`Subcategory`), Aumento de precios (`BulkPriceUpdate`). Son los que tienen número propio que el dueño ve en otras pantallas.

### 4.3 `GET /api/audit-logs` y `GET /api/audit-logs/:id`

- **Sesión:** sí. **Acceso:** `any`. **Roles:** **solo OWNER**; MANAGER y EMPLOYEE → `403 FORBIDDEN` (README 4: el rol que no puede ver un tipo de recurso recibe `403`, no `404`).
- **Lista:** `AuditLogListQuerySchema` → `200` `AuditLogListResponseSchema`. **Sin `details`** (hay registros grandes, como `PRODUCT_IMPORT`): se piden de a uno.
- **Detalle:** `:id` entero positivo → `200` `AuditLogDetailSchema`; no existe → `404 NOT_FOUND`.
- **Consulta (H-86 b):** una sola, armada con Prisma (`findMany` + `count` en la misma transacción de solo lectura), sin SQL a mano:
  ```text
  WHERE  created_at >= inicio(from) AND created_at < inicio(to + 1 día)   ← si vienen; límites calculados en Buenos Aires
    AND  user_id = :userId                                               ← si viene
    AND  action = :action                                                ← si viene
    AND  channel = :channel                                              ← si viene
    AND  entity_type = :entityType [AND entity_id = :entityId]           ← si vienen
  ORDER BY created_at DESC, id DESC  LIMIT :pageSize OFFSET (page − 1) × pageSize
  ```
  Selecciona solo las columnas de la lista (nunca `details`) y el usuario (`id`, `username`, `fullName`, `isActive`) con un `include`.
- **Índices: alcanzan los que ya existen** (`modelo-datos.md` 2.21); **no** se agrega ninguno. Cada filtro se apoya en uno:

  | Filtro | Índice que usa | Por qué alcanza |
  |---|---|---|
  | Fechas (siempre en la pantalla, salvo al buscar un registro) | `created_at` | Rango por fecha y el mismo orden de la lista. |
  | Persona (+ fechas) | `(user_id, created_at)` | Busca a la persona y adentro ya está ordenado por fecha. |
  | Tipo de acción (+ fechas) | `(action, created_at)` | Igual, por acción. |
  | Registro puntual ("venta 1532") | `(entity_type, entity_id)` | Son pocas filas por registro (alta, anulación, cambios): se ordenan en memoria. Por eso esta búsqueda no necesita fechas. |
  | Puerta | ninguno propio | Se aplica sobre las filas que ya eligieron los otros filtros (como mucho 366 días; toda la tabla solo si se pide sin fechas). Con el volumen de un kiosco (cientos de registros por día; las ventas comunes no se auditan, solo anulaciones y descuentos) un año es del orden de 100.000 filas: se recorre en milisegundos. Si `base-datos` mide otra cosa en la PC real, el índice a sumar sería `(channel, created_at)`; hoy no hace falta. |

  Combinaciones (persona + acción, etc.): PostgreSQL elige uno de esos índices y filtra el resto. `base-datos` corre `EXPLAIN ANALYZE` con el script de volumen de la etapa 7 (un año) para fechas solas, persona, acción, puerta y registro puntual, y lo deja anotado.
- La consulta corre con `statement_timeout` de 15 s (como los reportes, ADR 008); si se pasa → `503 REPORT_TIMEOUT` (código existente).
- **Errores:** `400 VALIDATION_ERROR` (fechas mal formadas, solo una de las dos, rango invertido o de más de 366 días → mismo mensaje que los reportes; acción, puerta o tipo desconocidos; `entityId` sin `entityType` o que no es un número; `pageSize` > 100; parámetros de más), `401`, `403 FORBIDDEN`, `404 NOT_FOUND`, `503 REPORT_TIMEOUT`.
- **Auditoría:** no.

### 4.4 Qué se muestra y qué no

| Dato | Se muestra | Nota |
|---|:---:|---|
| Fecha y hora, acción, persona, puerta (Local / Remota / Consola), IP | ✅ | La IP es informativa (ADR 003 punto 8). |
| Qué registro (tipo e id) | ✅ | La pantalla arma un enlace cuando hay pantalla para ese tipo (venta, compra, producto, caja, proveedor, usuario). |
| `details` (antes/después, motivos, importes, costos, filtros de un Excel exportado) | ✅ en el detalle | Es lo que se guardó; el dueño ve costos en todo el sistema. |
| Contraseñas, hashes, tokens | ❌ | Nunca se guardan (README 8). **Además**, como segunda barrera, el backend quita de `details` (recursivamente) toda clave que contenga `password`, `hash` (salvo `previewHash` y `fileSha256`), `token`, `secret` o `cookie` antes de responder. |
| Nombre de usuario escrito en un login fallido inexistente | ❌ | Ya se guarda como HMAC (`apps/api/src/audit.ts`): no se puede leer (puede ser una contraseña tipeada en el lugar equivocado). La pantalla dice "usuario inexistente". |
| Registros de empleados, encargados y otros dueños | ✅ | Todos (el dueño ve todo). |

## 5. Qué muestra cada pantalla (para `frontend`, siempre con `/impeccable`)

**Cierre de caja (todos los roles)** — después del mensaje de cierre que ya existe (`caja.md` 10.3):
- Con `backup.status = STARTED` o `QUEUED`: "Guardando la copia de seguridad…" (con un indicador). Al terminar bien: "Copia de seguridad guardada en la PC. Google Drive la sube cuando hay internet: si vas a apagar la PC, esperá unos minutos." Si falla: "No se pudo hacer la copia de seguridad. Avisale al encargado." (sin el código).
- Con `NOT_CONFIGURED`: a empleados nada; a encargado y dueño, "Las copias de seguridad no están configuradas".
- Si pasan 5 minutos sin resultado: "La copia sigue en curso" (no se bloquea nada).

**Aviso general (encargado y dueño):** banda arriba en todas las pantallas según 2.2 (`NOT_CONFIGURED`, `FAILED` en rojo; `STALE` en amarillo; con `BACKUP_KEY_MISSING` / `BACKUP_KEY_INVALID`, el texto propio de 2.2), con enlace a "Copias de seguridad". **H-87 a (2026-12-10):** al **dueño solo**, con `restoreTestDue = true`, se suma una banda amarilla (no frena nada; se va cuando hay una prueba que sale bien): "Pasó más de un mes sin probar las copias. Hacé la prueba de restauración (manual de instalación, guía 10)." Se consulta al cargar la app, después del login y cada 5 minutos. No tapa el mostrador: en la pantalla de venta es una línea fina.

**Menú "Sistema"** (decisión del dueño, 2026-12-10): agrupa **Copias de seguridad**, **Auditoría**, **Usuarios** y **Configuración**. Cada ítem aparece solo para los roles que ya lo podían ver (Copias: encargado y dueño; Auditoría y Usuarios: solo el dueño; Configuración: como hasta ahora); un rol que no ve ninguno no ve "Sistema".

**Pantalla "Copias de seguridad" (encargado y dueño; menú Sistema):**
- Estado en grande ("Todo bien · última copia hoy 21:35", o el problema y qué hacer).
- Última copia: fecha y hora es-AR, motivo en español ("Cierre de caja", "Al prender la PC", "Control automático", "Manual"), tamaño en MB.
- Lista de copias guardadas (fecha, motivo, tamaño) y la explicación de la retención: "Se guardan todas las de los últimos 7 días y una por día hasta 30 días".
- Adjuntos: cantidad y espacio ("412 archivos, 1,2 GB").
- Pendrive: "No configurado", "Última copia: …" o "No está conectado".
- Si `clockWarning`: "La fecha de la PC parece estar mal: revisala. Mientras tanto no se borran copias viejas."
- **Cifrado (2026-12-10):** "Las copias se guardan cifradas. Solo se pueden abrir con la clave privada que guarda el dueño fuera de la PC. Si se pierden las dos copias de esa clave, ninguna copia se puede abrir." Y: "Clave en uso: termina en …k2q9xw7d (tiene que coincidir con la anotada en la hoja de la clave)". Si `recipientHint` es `null`: "Falta la clave para cifrar: no se están haciendo copias."
- **Última prueba de restauración:** "05/12/2026 · salió bien" / "05/12/2026 · falló: avisale a quien instaló el sistema" / "Nunca se probó". Al lado, "Cómo hacer la prueba: manual de instalación, guía 10". Con `restoreTestDue`, el dueño ve además la banda amarilla del "Aviso general" (H-87 a). Texto fijo: "Cada 6 meses, hacé la prueba con la segunda copia de la clave (la que está en el otro lugar)" (H-88 b).
- Texto fijo: "Para restaurar una copia, seguí el manual (se hace en la PC, con la clave del dueño y la ayuda de quien instaló el sistema)."

**Pantalla "Auditoría" (solo el dueño; menú "Sistema"; oculta para los demás):**
- Filtros (H-86 b, decidido por el dueño 2026-12-06), todos juntos arriba y combinables:
  - **Fechas:** desde / hasta (por defecto, los últimos 7 días; hasta 366 días, mismo aviso que los reportes).
  - **Persona:** lista de usuarios (los desactivados al final, marcados "desactivado"); "Todas".
  - **Tipo de acción:** desplegable en español agrupado con `AUDIT_ACTION_LABELS` (Ventas, Caja, Stock, Precios, Compras, Proveedores, Usuarios y accesos, Configuración, Reportes e importaciones); "Todas".
  - **Puerta:** Todas / Local / Remota / Consola.
  - **Buscar un registro:** tipo (`AUDIT_RECORD_SEARCH_TYPES`: Venta, Compra, Producto, Caja, Proveedor, Usuario, Categoría, Subcategoría, Aumento de precios) + número (solo dígitos). Al buscar un registro, las fechas pasan a "Todas las fechas" (se pueden volver a poner) y se muestra "Historial de la venta 1532" arriba de la tabla.
  - Botón "Limpiar filtros". Los filtros quedan en la URL (volver atrás o recargar los conserva). Sin resultados: "No hay registros con estos filtros".
- Tabla: fecha y hora, persona, acción, registro (con enlace), puerta e IP; paginada de a 50. En celular, tarjetas.
- Al tocar una fila: el detalle. Los cambios `before`/`after` se muestran como "Campo: antes → después" con dinero en es-AR cuando el campo es un importe conocido; lo demás, como lista de clave y valor. Nunca se muestra el JSON crudo como primera opción (sí un "ver datos técnicos" plegado).
- Accesos rechazados (`ACCESS_DENIED`, `LOGIN_FAILED`, `LOGIN_LOCKED`) resaltados.

## 6. Casos de test (para `qa`) con datos concretos

### 6.1 Retención (H-18 b) — función pura `selectBackupsToDelete(files, now)` en `apps/api`

`now` = 06/12/2026 21:40 (Buenos Aires). "Copias de prueba" = archivos vacíos con nombres válidos.

| # | Archivos en `bases\` | Se borran | Se quedan |
|---|---|---|---|
| 1 | Tres por día (`080000`, `150000`, `233000`, motivo `cierre`) desde el 01/11/2026 hasta el 06/12/2026 | Todo el 01/11 al 06/11 (18 archivos); del 07/11 al 29/11, las de 08:00 y 15:00 (46 archivos) | Del 30/11 al 06/12 las 21 (7 días × 3); del 07/11 al 29/11 la de 23:30 de cada día (23). **Total 44.** |
| 2 | `kiosco_20261129-020000_arranque.dump.age` y `kiosco_20261129-233000_cierre.dump.age`, **más** las 7 copias de base (una `cierre` de 23:30 por día del 30/11 al 06/12) | La de las 02:00 | La de 23:30 del 29/11 (la más nueva del día, por hora) y las 7 de base: 8 |
| 3 | `kiosco_20261107-233000_cierre.dump.age` y `kiosco_20261106-233000_cierre.dump.age`, **más** las 7 copias de base del caso 2 | La del 06/11 (`hoy − 30`) | La del 07/11 (`hoy − 29`) y las 7 de base: 8 |
| 4 | Además: `notas.txt`, `kiosco_20261101-080000_cierre.dump.partial`, `Copia de kiosco_20261101-080000_cierre.dump.age`, `kiosco_2026111-080000_cierre.dump.age`, `kiosco_20261101-080000_cierre.dump` (sin cifrar: formato de antes del 2026-12-10), carpeta `viejas\` | Nada de eso | Todo eso (no cumple el nombre exacto) |
| 5 | Copias del 01/12 al 06/12 **y** `kiosco_20261215-100000_cierre.dump.age` (más de 1 día en el futuro) | **Nada** | Todo; `clockWarning: true` |
| 6 | Solo `kiosco_20250101-080000_cierre.dump.age` (muy vieja) | Nada (es la más nueva) | Esa |
| 7 | 10 copias del 01/01/2026 y `now` = 06/12/2026 (la PC estuvo apagada) — se corre **después** de escribir la copia nueva de hoy | Las 4 viejas más antiguas (nunca quedan menos de 7 copias en total, ADR 006 6.4) | 7: la de hoy + las 6 más nuevas de las viejas |
| 8 | `adjuntos-borrados\2026-11-06\` y `adjuntos-borrados\2026-11-07\` | La del 06/11 | La del 07/11 |
| 9 | Solo `kiosco_20261001-233000_cierre.dump.age`, `kiosco_20261002-233000_cierre.dump.age` y `kiosco_20261003-233000_cierre.dump.age` (ninguna de hoy: la función se llama sola, sin copia nueva) | **Nada** | Las 3 (el piso de 7 vale **siempre**, no depende de la fecha de la más nueva) |

- El caso 7 cuida un reloj adelantado o una PC apagada más de un mes: con la regla sola se borrarían las 10.
- **Las "7 copias de base" de los casos 2 y 3** reflejan el uso real: la retención corre solo después de escribir una copia nueva, así que en la carpeta siempre está, como mínimo, la de hoy, y en un kiosco que abre todos los días, las de la última semana. Sin ellas, el piso de 7 (ADR 006 6.4 punto 5) no deja borrar nada con 2 archivos, y eso es lo correcto.
- El caso 9 verifica que el piso **no** depende de que la copia más nueva sea de hoy (ajuste del 2026-12-10).

### 6.2 Cuándo se hace una copia y qué pasa si se corta (integración, con `BACKUP_DIR` y `BACKUP_TMP_DIR` en carpetas temporales del test, `pg_dump` real contra `kiosco_test` y `age` 1.3.2 real con un par de claves de prueba generado por el test con `age-keygen -pq`)

| # | Caso | Esperado |
|---|---|---|
| 1 | Al arrancar, la copia más nueva es de hace **11 h 59 min** | No se hace copia. |
| 2 | Al arrancar, la más nueva es de hace **12 h 01 min** | Una copia con motivo `arranque`; `lastAttempt.reason = STARTUP`. |
| 3 | Al arrancar, la carpeta está vacía o solo tiene archivos que no cumplen el nombre | Una copia `arranque`. |
| 4 | Control periódico (reloj falso): pasan 12 h 01 min desde la última sin cierres | Una copia `control`; al rato, otro control no hace nada. |
| 5 | Cerrar una caja | La respuesta trae `backup.status = STARTED`; al terminar hay un `kiosco_..._cierre.dump.age` en `bases\`, `lastAttempt.cashSessionId` = esa caja, y, **descifrado con la clave privada de prueba**, `pg_restore --list` lo lee. |
| 6 | Cerrar dos cajas mientras corre una copia (pg_dump falso lento) | La segunda respuesta `QUEUED`; en total se hacen **2** copias (la que corría y una pendiente), no 3. |
| 7 | **Copia interrumpida:** matar `pg_dump` en el medio (o simular la parada del servicio); repetir matando `age` en el medio | En `bases\` no aparece ningún archivo nuevo con nombre válido; los `.partial` (en claro y cifrado) quedan en `BACKUP_TMP_DIR` y **se borran al arrancar**; `lastAttempt.result = FAILED`. |
| 8 | `pg_dump` falso que sale con código 1 | `state: FAILED`, `errorCode: BACKUP_DUMP_FAILED`; ningún archivo nuevo; la retención **no** corre (las copias viejas siguen todas). |
| 9 | `pg_dump` falso que escribe basura (no es un dump) | `BACKUP_VERIFY_FAILED`; no se mueve a `bases\`. |
| 10 | `BACKUP_DIR` vacío | La API arranca; `state: NOT_CONFIGURED`, `errorCode: BACKUP_DISABLED`; cerrar la caja responde `backup.status = NOT_CONFIGURED`. |
| 11 | `BACKUP_TMP_DIR` en otra unidad (en Linux: otro sistema de archivos montado, o se simula la comparación) | La API arranca; `NOT_CONFIGURED`, `BACKUP_CONFIG_INVALID`. |
| 12 | `PG_BIN_DIR` sin `pg_dump` | La API arranca; `BACKUP_TOOL_NOT_FOUND`. Vender sigue funcionando (venta de prueba en el mismo test). |
| 13 | **Espejo de adjuntos:** `UPLOADS_DIR` con `a.jpg` y `b.pdf`; primera copia | `a.jpg.age` y `b.pdf.age` en `adjuntos\` (descifrados con la clave de prueba, iguales byte a byte a los originales); ningún `a.jpg` ni `b.pdf` en claro. Segunda copia sin cambios: no se vuelve a cifrar nada (misma fecha de modificación del `.age`). Se borra `a.jpg` en `UPLOADS_DIR` (H-54 b): en la copia siguiente `a.jpg.age` pasa a `adjuntos-borrados\<hoy>\`. |
| 14 | Un adjunto que no se puede leer (permiso) | La base queda copiada, `errorCode: BACKUP_ATTACHMENTS_FAILED`, `state: FAILED`; la retención no corre. |
| 15 | `BACKUP_EXTRA_DIR` apunta a una carpeta que no existe (pendrive desconectado) | La copia principal `OK`; `extraDir.lastResult = NOT_FOUND`; `state: OK`. |
| 16 | El `PGPASSWORD` y la URL de `kiosco_backup` | No aparecen en el registro ni en ninguna respuesta (buscar la contraseña en la salida capturada del logger). |
| 17 | `GET /api/backups/status` como empleado | Solo `state` y `lastAttempt` (`result`, `finishedAt`); ningún nombre de archivo ni tamaño. |
| 18 | La copia no frena la venta | Con el script de medición, durante una copia, un paso de venta no se atrasa más de 300 ms. |
| 19 | **Cifrado (2026-12-10): nada en claro en las carpetas de copias.** Después de los casos 5, 13 y 15 (con un pendrive simulado que sí existe) | Todo archivo de `BACKUP_DIR` y de `BACKUP_EXTRA_DIR`, salvo `CLAVE-PUBLICA.txt`, empieza con `age-encryption.org/v1`. Ningún archivo empieza con la firma de un `.dump` (`PGDMP`), de un JPG (`FF D8 FF`), de un PNG ni de un PDF (`%PDF`). |
| 20 | Orden: espiar el paso en el que corre `age` | Cuando corre `age`, `pg_restore --list` ya corrió sobre el `.dump.partial` en claro; al terminar la copia, en `BACKUP_TMP_DIR` no queda ningún `.dump.partial`. |
| 21 | `BACKUP_AGE_RECIPIENT` vacía (con `BACKUP_DIR` puesta) | La API arranca; `NOT_CONFIGURED`, `BACKUP_KEY_MISSING`; cerrar la caja responde `backup.status = NOT_CONFIGURED`; **ningún archivo nuevo** en `BACKUP_DIR` ni en `BACKUP_TMP_DIR`; vender anda. |
| 22 | `BACKUP_AGE_RECIPIENT` con basura, con una clave X25519 vieja (`age1…` sin `pq1`) y con una clave **privada** (`AGE-SECRET-KEY-PQ-1…`) | `NOT_CONFIGURED`, `BACKUP_KEY_INVALID` en los tres; con la privada, el registro tiene el aviso de 6.7.7 del ADR y **no** contiene ningún pedazo del valor (buscarlo en la salida del logger). |
| 23 | `AGE_BIN_DIR` sin `age` (o sin `age-inspect`) | `NOT_CONFIGURED`, `BACKUP_TOOL_NOT_FOUND`. |
| 24 | `age` falso que sale con código 1 (o escribe un archivo que no es `age`) | `state: FAILED`, `BACKUP_ENCRYPT_FAILED`; nada nuevo en `bases\`; el `.dump.partial` en claro **se borró**; la retención no corre. |
| 25 | **Cambio de clave:** copia con la clave A; cambiar a la clave B y hacer otra copia | La segunda `.dump.age` abre con B y no con A; **todos** los `.age` de `adjuntos\` abren con B; `CLAVE-PUBLICA.txt` = B; un registro `BACKUP_KEY_CHANGED` con los finales de A y B. Si se corta en medio del recifrado, `CLAVE-PUBLICA.txt` sigue en A y la copia siguiente termina el trabajo. **Orden (ADR 006 6.7.6, 2026-12-11):** el registro de auditoría se escribe **antes** que `CLAVE-PUBLICA.txt`; si la auditoría falla, `CLAVE-PUBLICA.txt` sigue en A y la copia siguiente repite el recifrado y el registro (el evento nunca se pierde). |
| 26 | Pendrive simulado que existe | Tiene los mismos `.dump.age` y `.age` (mismo SHA-256 que los de `BACKUP_DIR`) y su `CLAVE-PUBLICA.txt`. |
| 27 | `GET /api/backups/status` como dueño | `encryption.recipientHint` = "…" + últimos 8 caracteres de la clave; `lastRestoreTest` = el `BACKUP_RESTORE_TEST` más nuevo (o `null`). Como empleado, ninguno de los dos. |
| 28 | `backup:test-restore` con la clave correcta (contra `kiosco_test` y una `kiosco_prueba` de test) | Termina "Prueba OK"; un `BACKUP_RESTORE_TEST` con `result: OK`; `restaurar\` (la carpeta hermana de `BACKUP_TMP_DIR`) vacía; `kiosco_prueba` sin tablas. La última venta puede ser hasta **5 minutos** posterior a la hora del nombre de la copia (tolerancia de ADR 006 6.7.9); más que eso, falla en el control de datos. |
| 29 | `backup:test-restore` con otra clave | Falla en el paso 1 sin descifrar nada; `BACKUP_RESTORE_TEST` con `result: FAILED` y el paso; `restaurar\` vacía. |
| 30 | `backup:test-restore` con una copia dañada (un byte cambiado en el medio del `.dump.age`) | `age` rechaza el archivo; `FAILED`; `kiosco_prueba` queda vacía. |
| 31 | **H-87 a:** `restoreTestDue` con reloj falso. Datos: sin pruebas; prueba `OK` hace 31 días menos 1 minuto; `OK` hace 31 días más 1 minuto; la más nueva `FAILED` de hace 2 días y otra `OK` de hace 10 días | `true`; `false`; `true`; `true`. |
| 32 | **H-87 a:** `GET /api/backups/status` como encargado y como empleado | El encargado **no** recibe `restoreTestDue` (sí `lastRestoreTest`); el empleado, ninguno de los dos. |
| 33 | `backup:test-restore` con la clave tipeada (`--key-prompt`; en el test, el texto de la clave) | "Prueba OK"; la clave **nunca** aparece en un archivo de la carpeta de trabajo ni de la temporal, ni en los argumentos de `age` o `age-keygen` (va por la entrada estándar, ADR 006 6.7.9, corregido el 2026-12-12); `restaurar\` vacía. |

### 6.3 Visor de auditoría

| # | Caso | Esperado |
|---|---|---|
| 1 | Encargado y empleado piden la lista y un detalle | `403 FORBIDDEN` en los dos. |
| 2 | Dueño por la puerta remota | `200`. |
| 3 | Datos: 3 `LOGIN` de Ana (01/12), 1 `SALE_VOID` de Lucía (02/12, venta 1532), 1 `ACCESS_DENIED` remoto (03/12), 1 `PRODUCT_IMPORT` del dueño (04/12) | Sin filtros: 6, el `PRODUCT_IMPORT` primero. `from=to=2026-12-02`: 1. `userId` de Ana: 3. `action=SALE_VOID`: 1. `channel=REMOTE`: 1. `entityType=Sale&entityId=1532`: 1. |
| 4 | Un registro a las 01:30 del 02/12 (hora de Buenos Aires) | Entra con `from=to=2026-12-02` (día calendario, no de trabajo). |
| 5 | La lista no trae `details`; el detalle sí | `hasDetails` correcto. |
| 6 | Un `details` con `{ "passwordHash": "x", "nested": { "token": "y" }, "previewHash": "abc" }` (insertado a mano en el test) | El detalle devuelve solo `nested: {}` y `previewHash`. |
| 7 | `from` sin `to`, `to < from`, 367 días, `pageSize=101`, `action=NO_EXISTE`, `channel=WIFI`, `entityType=Nada`, `entityId` sin `entityType`, `entityId=abc`, `entityId=0`, parámetro desconocido | `400 VALIDATION_ERROR`. |
| 8 | Usuario desactivado como filtro | Aparecen sus registros; `user.isActive = false`. |
| 9 | Con el usuario de base `kiosco_app` (ADR 006 2.3) | `UPDATE`, `DELETE` y `TRUNCATE` sobre `audit_logs` fallan; la API no tiene ninguna ruta que lo intente. |
| 10 | **H-86 b, registro puntual sin fechas:** datos del caso 3 más un `SALE_VOID` de la venta 1532 del 15/11 (fuera de los 7 días) y un `SALE_VOID` de la venta **15320** | `entityType=Sale&entityId=1532` sin `from`/`to`: 2 (el del 02/12 y el del 15/11), el más nuevo primero; la venta 15320 no aparece (comparación exacta). |
| 11 | **H-86 b, combinados:** `userId` de Ana + `action=LOGIN` + `from=to=2026-12-01`; `channel=REMOTE` + `action=ACCESS_DENIED` | 3; 1. `total` coincide con la cantidad. |
| 12 | **H-86 b, puerta consola:** un registro de `owner:reset` (`channel=SCRIPT`, sin usuario) | `channel=SCRIPT`: 1, con `user: null`. |
| 13 | `userId=9999` (no existe) | `200` con lista vacía y `total: 0`. |
| 14 | Paginación: 120 registros en el rango, `pageSize=50`, `page=3` | 20 ítems, `total: 120`; mismo orden estable con registros de la misma hora (por `id` descendente). |
| 15 | Unitario de `shared`: toda acción de `AUDIT_ACTIONS` tiene nombre y grupo en `AUDIT_ACTION_LABELS`; `AUDIT_RECORD_SEARCH_TYPES` ⊂ `AUDIT_ENTITY_TYPES` | Pasa. |
| 16 | Rapidez (con el script de volumen de un año, `base-datos`) | Cada filtro de la tabla de 4.3 responde en menos de 1 s en la PC del kiosco o una parecida. |

e2e: el dueño entra a "Auditoría", filtra por "Anulación de venta" y abre el detalle; filtra por puerta "Remota"; busca "Venta" + "1532" y ve su historial sin fechas; "Limpiar filtros" vuelve a los últimos 7 días. El encargado no ve el menú y la ruta directa muestra "No tenés permiso".

## 7. Lo que solo se prueba en Windows (PC del kiosco o máquina virtual)

Lo lista el ADR 006 sección 10. Para este contrato: que la copia aparezca en `C:\KioscoCopias\bases` después de cerrar una caja y que **Google Drive para escritorio la suba** (y no suba nunca un `.partial`); el aviso de caja vieja después de **desenchufar** la PC con una caja abierta y prenderla al día siguiente (o adelantando la hora); que la copia al arrancar corra con el **inicio rápido de Windows** desactivado y que el control periódico la haga si alguien lo vuelve a activar; el pendrive conectado y desconectado; los permisos de la carpeta (el servicio, con la cuenta virtual `NT SERVICE\kiosco-api`, escribe; el usuario de Windows lee; Drive sube). **Cifrado (2026-12-10):** en `C:\KioscoCopias` y en el pendrive solo hay archivos cifrados; el usuario diario no puede abrir `backup-tmp`, `restaurar` ni `tools\age`, y no es administrador; una copia bajada de la web de Drive se abre con `backup:test-restore --file`; la prueba con las dos copias de la clave y con `--key-prompt`; la restauración con la clave en papel (ADR 006 7.1: `age --identity -` por la entrada estándar y `restore-attachments.ps1 -KeyPrompt`) (ADR 006 sección 10). La lista completa de lo que `backend` no pudo probar en Linux (los cuatro scripts `.ps1`, la cuenta virtual, el hash de `age`, `attrib +I`, el rechazo de junctions, el firewall, etc.) está en la segunda tabla de la sección 10 del ADR 006.

## 8. Frenar y preguntar (etapa 8) — H-86 resuelto (2026-12-06); H-87 y H-88 resueltos (2026-12-10, 8.1)

El dueño aceptó la recomendación (`requisitos.md` 7.12, `relevamiento.md` "Etapa 8"). La tabla conserva las opciones como registro.

| H | Pregunta | Opciones | Decisión | Dónde quedó |
|---|---|---|---|---|
| H-86 | **Visor de auditoría:** ¿qué filtros necesita el dueño? Columnas: fecha y hora, persona, acción, registro, puerta e IP, y el detalle al tocar una fila. | a) Fechas, persona y tipo de acción. b) a) + puerta (local o remota) + buscar un registro puntual (por ejemplo "venta 1532" o "producto 12"). c) Solo fechas. | **b)**. Con los índices que ya existen (ninguno nuevo); la búsqueda de un registro no necesita fechas; la puerta suma "Consola" para lo hecho desde la PC (`owner:reset`). | 4.2, 4.2.1, 4.3, 5, 6.3 casos 3, 7, 10 a 16 |

**Ya definido (no se preguntó):** solo el dueño ve la auditoría (2026-12-02); estado de copias para encargado y dueño (plan etapa 8, `modelo-datos.md` 6); quien cierra ve si la copia quedó guardada (NF-04); copias al cerrar y al arrancar con 12 h (NF-04); retención H-18 b; sin API de Google (PA-35); aviso de caja vieja solo informativo (H-49 a).

**Decisiones técnicas de este contrato** (no son reglas de negocio; se explican en el ADR 006): sin botón de copia ni de restauración en la web; control cada 30 minutos con la misma regla de 12 h (por el inicio rápido de Windows); la respuesta del cierre no espera la copia; el empleado ve solo el resultado de la copia, sin detalles. **Del cifrado (ADR 006 6.7):** herramienta `age` 1.3.2 con clave post-cuántica; un archivo cifrado por adjunto; sin clave pública no hay copias (nunca en claro); la clave pública se cambia solo por consola; prueba mensual por consola con la base `kiosco_prueba`; registros `BACKUP_RESTORE_TEST` y `BACKUP_KEY_CHANGED` en la auditoría.

### 8.1 Copias cifradas (2026-12-10) — H-87 y H-88 resueltos por el dueño (2026-12-10)

El dueño decidió (2026-12-10) cifrar las copias, con la clave privada fuera de la PC en dos lugares y una **prueba de restauración cada mes** (`relevamiento.md` "Etapa 8: copias cifradas"). Aparecieron dos reglas que el dueño resolvió el mismo día (`requisitos.md` 7.12, `relevamiento.md` "Etapa 8: copias cifradas"). La tabla conserva las opciones como registro.

| H | Pregunta | Opciones | Recomendación | Decisión y dónde quedó |
|---|---|---|---|---|
| H-87 | **¿La pantalla avisa cuando pasó un mes sin probar las copias?** La PC no puede saber si una copia cifrada se abre (no tiene la clave privada): la prueba mensual del dueño es la única forma de saberlo. | a) Sí: al **dueño** (solo a él), banda amarilla en todas las pantallas cuando pasaron **más de 31 días** desde la última prueba que salió bien (o la última falló), hasta que haga una que salga bien. No frena nada. b) No: solo se ve la fecha de la última prueba en la pantalla "Copias"; el dueño se acuerda solo (por ejemplo, con una alarma en el celular). c) Como a), pero también al **encargado**. | **a)**: es fácil de olvidar y, si la clave o las copias fallan, se descubre justo el día que hacen falta. Solo al dueño porque es el único que tiene la clave; al encargado le mostraría un aviso que no puede resolver. | **a)** (2026-12-10). Campo `restoreTestDue` (2.3, solo OWNER) y banda amarilla del dueño (5); casos 31 y 32 de 6.2. |
| H-88 | **¿Cada cuánto se prueba la copia 2 de la clave** (la que está en "otro lugar")? La prueba mensual usa la copia 1. Si la copia 2 se arruina (pendrive que falla con los años, papel que se moja) y nadie lo nota, el día que falle la copia 1 se pierden todas las copias. | a) Una vez por año: en la prueba de ese mes se usa la copia 2 en vez de la 1. b) Cada 6 meses. c) Solo al instalar (prueba número 0). | **a)**: con la copia 2 en papel (lo recomendado), un año es razonable y no obliga a traerla seguido. Si la copia 2 es un pendrive, conviene b). | **b)** (2026-12-10): cada 6 meses. Sin cambios en el sistema: paso del manual (guía de instalación 10) y texto fijo en la pantalla de copias (5). |

## 9. Notas para los demás agentes

- **base-datos:** sin tablas nuevas. ADR 006 sección 11: usuarios de base y `grants.sql`, triggers de caja cerrada y de coherencia caja ↔ cuenta corriente, `PRISMA_TARGET=migrate`, seed de producción sin datos de ejemplo. Lista `AUDIT_ENTITY_TYPES` sacada de los `entityType` que se usan hoy (para `shared`). Visor (H-86 b): **sin índices nuevos**; `EXPLAIN ANALYZE` de los filtros de 4.3 con el script de volumen de un año, anotado.
- **backend:** módulo `backups` (servicio con la cola de una copia + una pendiente, el archivo de bloqueo, `pg_dump` con `PGPASSWORD`, verificación con `pg_restore --list`, espejo de adjuntos, retención como función pura, revisión de arranque, control cada 30 min, script `backup:now`); campo `backup` en el cierre; `GET /api/backups/status`; módulo `audit-logs` (rutas, la consulta de 4.3 con los filtros de H-86 b, filtro de claves sensibles de 4.4); `AUDIT_ACTION_LABELS` (con grupo), `AUDIT_ENTITY_TYPES` y `AUDIT_RECORD_SEARCH_TYPES` en `shared` (4.2.1); variables nuevas en `config.ts` y `.env.example` (ADR 006 sección 4); parada ordenada con Ctrl+C / `SIGINT`; bcrypt B1/B2; `npm audit`; scripts de `deploy/windows/`.
- **Cifrado de copias (2026-12-10), ADR 006 6.7 y sección 11:** `backend` (orden de 6.7.4, espejo y pendrive cifrados, cambio de clave, códigos nuevos, `encryption` y `lastRestoreTest`, `backup:test-restore`, `set-backup-key.ps1`, `restore-attachments.ps1`, `age` en el script de instalación, variables `BACKUP_AGE_RECIPIENT` y `AGE_BIN_DIR`, acciones `BACKUP_RESTORE_TEST` y `BACKUP_KEY_CHANGED` y tipo `Backup` en `shared`, `age` 1.3.2 en CI); `base-datos` (base `kiosco_prueba` en `setup-database.sql`); `frontend` (textos nuevos de la sección 5, banda del dueño con `restoreTestDue` por H-87 a, menú "Sistema"); qa (casos 19 a 30 de 6.2).
- **Clave en papel (2026-12-12), ADR 006 7.1 y sección 11:** `backend` agrega `-KeyPrompt` a `restore-attachments.ps1` (la clave por la entrada estándar, nunca a disco); `documentacion`, guía de instalación 10 ("Si la clave está en papel"). Sin cambios en las rutas.
- **frontend:** sección 5 (cierre de caja, aviso general, pantalla de copias, pantalla de auditoría con los cinco filtros de H-86 b en la URL). La auditoría y sus menús solo para el dueño.
- **qa:** sección 6 completa (en el visor, los casos 10 a 16 de H-86 b; en copias, los casos 19 a 32 del cifrado) y la verificación en Windows (ADR 006 sección 10).
- **seguridad:** revisar en especial: cuenta del servicio y permisos de `.env` y carpetas, PostgreSQL solo en la PC, usuarios de base y `grants.sql`, contraseñas fuera del registro, firewall, el visor (solo dueño, sin secretos), la lectura de planillas (archivo no confiable) y el **cifrado de las copias** (ADR 006 6.7: orden, carpeta temporal, permisos de `tools\age`, clave privada nunca en la PC, riesgos que quedan de 6.7.1).
- **documentacion:** manual de instalación (ADR 006 sección 8, con `age` y la clave, 6.7.5), actualización (sección 9), restauración (sección 7, con el descifrado) y prueba mensual (6.7.9), `owner:reset`, Google Drive para escritorio, recomendación de UPS, y guías de uso: "Copias de seguridad" y "Auditoría" (cómo filtrar por fechas, persona, acción y puerta, y cómo buscar el historial de un registro, por ejemplo "venta 1532").
