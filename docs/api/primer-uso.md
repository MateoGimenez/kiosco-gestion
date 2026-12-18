# API — Primer uso, clave de las copias, acceso por red y datos de ejemplo

> Pedido del dueño del 2026-12-18 (instalador para Windows). Diseño: **ADR 009** (secciones 11, 12 y 13). Base: contrato común (`docs/api/README.md`), ADR 003 (puertas, `Host`, CSRF) y ADR 006 6.7 (copias cifradas).
> Todas las rutas declaran `access` (ADR 003 punto 6) y los `POST`/`PUT` llevan `X-Kiosco: 1` y `Origin` como siempre (README 1.1).
> **Textos para la persona:** sin las palabras "servicio", "puerto", "PostgreSQL" ni "migración" (pedido del dueño).

## 1. Resumen de rutas

| Método y ruta | Qué hace | Sesión | Acceso | Desde esta PC | Roles |
|---|---|:---:|:---:|:---:|---|
| `GET /api/setup/status` | ¿Hace falta el asistente? ¿Es el modo de ejemplo? | No | `any` | No | — |
| `POST /api/setup/backup-key` | Genera el par de claves de las copias (una vez visible) | No | `local` | **Sí** (si no: `404`) | — |
| `POST /api/setup/complete` | Crea al dueño, guarda nombre, carpetas y clave; inicia sesión | No | `local` | **Sí** (si no: `404`) | — |
| `GET /api/settings/network-access` | Estado del acceso desde otros dispositivos | Sí | `any` | No | OWNER |
| `PUT /api/settings/network-access` | Prender o apagar ese acceso | Sí | `local` | **Sí** (si no: `403 THIS_PC_ONLY`) | OWNER |
| `GET /api/settings/backup-folders` | Carpeta de copias y del pendrive | Sí | `any` | No | OWNER |
| `PUT /api/settings/backup-folders` | Cambiarlas | Sí | `local` | **Sí** (si no: `403 THIS_PC_ONLY`) | OWNER |
| `POST /api/demo/start` | Arranca los datos de ejemplo y devuelve su dirección | Sí | `local` | **Sí** (si no: `403 THIS_PC_ONLY`) | OWNER |

- En el **modo de ejemplo** (`KIOSCO_DEMO=true`), todas menos `GET /api/setup/status` responden `404 NOT_FOUND` (sección 7).
- `GET /api/settings` (productos-stock.md 4.1) **no cambia**: las columnas nuevas de `settings` no salen por ahí (la ve cualquier rol).

## 2. "Desde esta PC"

Un pedido es **desde esta PC** si llega por la **puerta local** **y** la IP del socket, normalizada (`normalizeIp`, ADR 003 punto 2), es `127.0.0.0/8` o `::1`, **y** el pedido no trae `X-Forwarded-*`, `Forwarded`, `X-Real-IP` ni ningún `Tailscale-*` (los pone un proxy: no es quien está frente a la PC). Nunca se usa un encabezado para *dar* permiso, y la puerta remota nunca cuenta (`tailscale serve` también llega desde `127.0.0.1`, pero por la otra puerta).

- `backend`: un campo nuevo en `RouteSpec`, `thisPc?: 'hide' | 'deny'`. `hide` → `404 NOT_FOUND` (rutas de primer uso: no se revela que existen); `deny` → `403 THIS_PC_ONLY` "Esto solo se puede hacer desde la PC del kiosco." Va **después** del rol y de la puerta de la ruta (README 1.1, orden de los controles). El `403 THIS_PC_ONLY` se audita como `ACCESS_DENIED` con `details.reason = 'THIS_PC_ONLY'` (con el mismo límite de 1 por minuto).
- El test de rutas de ADR 003 sigue valiendo; suma un caso: toda ruta con `thisPc` es también `access: 'local'`.

## 3. Esquemas (Zod en `@kiosco/shared`, archivo `shared/setup.ts`)

```ts
SetupStatusSchema = {
  needsSetup: boolean;        // true si NO hay ningún usuario con rol OWNER (activo o no). En el modo de ejemplo: false.
  fromThisPc: boolean;        // sección 2
  hasBackupKey: boolean | null; // ¿settings ya tiene clave pública? null si fromThisPc es false
  isDemo: boolean;            // true en el proceso de datos de ejemplo
}

BackupKeyPairSchema = {
  publicKey: string;          // age1pq1… (1.959 caracteres con age 1.3.2)
  privateKey: string;         // AGE-SECRET-KEY-PQ-1… (77 caracteres). SE MUESTRA UNA SOLA VEZ.
  publicKeyTail: string;      // últimos 8 caracteres de publicKey (van en la hoja impresa)
  createdAt: string;          // ISO UTC
}

BackupFolderPathSchema = string  // trim; 3 a 200 caracteres; ruta absoluta de Windows `^[A-Za-z]:\\`;
                                 // sin `..`, sin `\\servidor\recurso`, sin caracteres de control. Reglas de disco: sección 5.

SetupCompleteRequestSchema = {   // estricto: campos desconocidos -> 400
  storeName: string;             // misma regla que PATCH /api/settings: trim, 1 a 80
  owner: {
    username: UsernameSchema;    // mismas reglas que owner:reset y POST /api/users
    fullName: FullNameSchema;
    password: PasswordSchema;    // 8 caracteres a 72 bytes (H-22). La pantalla la pide dos veces; la API recibe una.
  };
  backupDir: BackupFolderPathSchema | null;      // null = la de la instalación (BACKUP_DIR, por defecto C:\KioscoCopias)
  backupExtraDir: BackupFolderPathSchema | null; // pendrive; null = sin segunda copia
  recipient: string | null;      // la publicKey que devolvió backup-key; null solo si hasBackupKey ya es true
}

NetworkAccessSchema = {
  managed: boolean;              // false con NETWORK_ACCESS_MODE=env (desarrollo): no se puede cambiar desde acá
  enabled: boolean | null;       // null si managed es false
  addresses: string[];           // direcciones para las tablets, ej. ["http://192.168.1.34:3700"]; [] si está apagado
  networks: string[];            // redes CONFIRMADAS por el dueño, que hoy cuentan como "el local", ej. ["192.168.1.0/24"] (sin loopback); [] si está apagado
  pendingNetworks: string[];     // redes detectadas ahora que el dueño todavía no confirmó: NO cuentan hasta que las confirme (PUT con `cidrs`)
  ignoredNetworks: string[];     // redes de la PC que no se aceptan (muy grandes o no privadas), para el aviso
  canChange: boolean;            // managed && fromThisPc
}
NetworkAccessUpdateSchema = { enabled: boolean; cidrs?: string[] }
// cidrs (solo con enabled: true): las redes que el dueño vio en pantalla y confirma; tienen que ser de las detectadas ahora
// (networks + pendingNetworks). Sin cidrs se confirman todas las detectadas. Con enabled: false no se manda.

BackupFoldersSchema = {
  backupDir: string;             // la vigente (settings o, si está vacía, la de la instalación)
  backupDirIsDefault: boolean;   // true si settings.backup_dir es NULL
  backupExtraDir: string | null;
  extraDirAvailable: boolean | null; // ¿el pendrive está conectado ahora? null si no hay
  canChange: boolean;
}
BackupFoldersUpdateSchema = { backupDir: BackupFolderPathSchema | null; backupExtraDir: BackupFolderPathSchema | null }

DemoStartResponseSchema = { url: string; startedNow: boolean } // url: "http://localhost:3702/"
```

## 4. Rutas

### 4.1 `GET /api/setup/status`

- **Sesión:** no. **Acceso:** `any`. Lo pide la pantalla al abrir, antes del login.
- **Response 200:** `SetupStatusSchema`. Ejemplo en la PC recién instalada: `{ "needsSetup": true, "fromThisPc": true, "hasBackupKey": false, "isDemo": false }`.
- **La pantalla:** `needsSetup && fromThisPc` → asistente. `needsSetup && !fromThisPc` → "Terminá la configuración en la PC del kiosco." `isDemo` → franja fija (sección 7). Si no, el login de siempre.

### 4.2 `POST /api/setup/backup-key` — Generar el par de claves (paso 3 del asistente)

- **Sesión:** no. **Acceso:** `local`, `thisPc: 'hide'`. **Cuerpo:** ninguno.
- **Solo si** `needsSetup` y `hasBackupKey` es `false`; si no → `404 NOT_FOUND`.
- **Qué hace:** corre `age-keygen -pq` (de `AGE_BIN_DIR`, sin `-o`, salida a memoria), toma la línea `AGE-SECRET-KEY-PQ-1…`, obtiene la pública con `age-keygen -y -` por entrada estándar y comprueba que coincide con el comentario `# public key:` de la salida. Guarda **en memoria** solo la pública como "pendiente" (60 min; cada llamada reemplaza la anterior). **Nunca** escribe la clave privada en disco, en el registro (`pino`), en mensajes de error ni en la auditoría; si `age-keygen` falla, se registra el código de salida, no su salida.
- **Response 200:** `BackupKeyPairSchema` (con `Cache-Control: no-store`, como toda `/api`).
- **Errores:** `404 NOT_FOUND` (no corresponde); `429 SETUP_RATE_LIMITED` (más de 5 en 10 minutos, o una en curso; `details.retryAfterSeconds` y `Retry-After`); `503 BACKUP_TOOL_NOT_FOUND` (falta `age-keygen`); `503 BACKUP_KEYGEN_FAILED` (falló o la salida no tiene el formato esperado).
- **Auditoría:** ninguna (no hay usuario y no se guarda nada). Línea `info` en el registro: "Se generó un par de claves para el primer uso (final …<8>)".

### 4.3 `POST /api/setup/complete` — Terminar el asistente

- **Sesión:** no. **Acceso:** `local`, `thisPc: 'hide'`. **Request:** `SetupCompleteRequestSchema`.
- **Qué hace, en orden:**
  1. Formato (`400`). Modo de ejemplo o fuera de esta PC → `404`.
  2. **Clave:** si `settings` ya tiene clave, `recipient` tiene que ser `null` (si no → `409 SETUP_BACKUP_KEY_ALREADY_SET`). Si no tiene, `recipient` tiene que ser **igual** a la pendiente y no vencida (si no → `409 SETUP_KEY_NOT_GENERATED`, "Volvé a generar la clave: la anterior venció").
  3. Carpetas (sección 5) → `422 BACKUP_FOLDER_INVALID`.
  4. Hash de la contraseña en el worker de bcrypt (ADR 004; `503 SERVER_BUSY` posible), **antes** de la transacción.
  5. **Transacción:** `SELECT … FROM settings WHERE id = 1 FOR UPDATE` (bloqueo: dos asistentes a la vez se ordenan); si ya existe algún usuario `OWNER` → `404` (otro terminó primero). Crea el usuario (`role = OWNER`, `mustChangePassword = false`: la eligió él mismo, como en `owner:reset`); si el nombre existe → `409 USERNAME_TAKEN` (`details.field = "username"`). Actualiza `settings`: `storeName`, `backup_dir`, `backup_extra_dir`, `backup_age_recipient` (si vino), `updatedById`. Audita `USER_CREATE` y `SETUP_COMPLETE`. Crea la sesión local (como el login: fila en `sessions`, `lastLoginAt`, `LOGIN`).
  6. Borra la clave pendiente, recarga la configuración de copias y llama al control de copia de siempre (ADR 006 6.2 punto 2: como no hay ninguna, se hace una enseguida, sin demorar la respuesta).
- **Response 201:** `SessionResponseSchema` (auth-usuarios.md 2.2) + `Set-Cookie: kiosco_sid=…` (ADR 003 punto 4).
- **Errores:** `400 VALIDATION_ERROR`; `404 NOT_FOUND`; `409 SETUP_KEY_NOT_GENERATED`; `409 SETUP_BACKUP_KEY_ALREADY_SET`; `409 USERNAME_TAKEN`; `422 BACKUP_FOLDER_INVALID`; `503 SERVER_BUSY`. Si el trigger de la clave salta (no debería: paso 2) → `500` y registro.
- **Auditoría:** `USER_CREATE` (`userId` = el nuevo, `channel = LOCAL`, `details.after` como `owner:reset`); `SETUP_COMPLETE` (`entityType = Setting`, `entityId = 1`, `details`: `storeName`, `backupDirIsDefault`, `hasExtraDir`, `recipientTail` — sin rutas completas ni la clave); `LOGIN`.
- **Ejemplo:**

```json
{
  "storeName": "Kiosco Don Pepe",
  "owner": { "username": "pepe", "fullName": "José Pérez", "password": "unaClaveLarga" },
  "backupDir": null,
  "backupExtraDir": "E:\\KioscoCopias",
  "recipient": "age1pq1…"
}
```

### 4.4 `GET /api/settings/network-access`

- **Sesión:** sí. **Acceso:** `any`. **Roles:** OWNER. **Response 200:** `NetworkAccessSchema`.

### 4.5 `PUT /api/settings/network-access` — Prender o apagar

- **Sesión:** sí. **Acceso:** `local`, `thisPc: 'deny'`. **Roles:** OWNER. **Request:** `NetworkAccessUpdateSchema`.
- **Qué hace:** si `NETWORK_ACCESS_MODE` no es `settings` → `409 NETWORK_ACCESS_NOT_MANAGED`. Si alguna red de `cidrs` no está entre las detectadas ahora (o se manda `cidrs` con `enabled: false`) → `422 NETWORK_CIDRS_NOT_DETECTED`. **Solo cuentan las redes confirmadas** (se guardan en `settings.network_access_cidrs`): una placa nueva (VPN, WSL, Hyper-V) que aparece después queda en `pendingNetworks` y no entra hasta que el dueño la confirme con otro `PUT { enabled: true, cidrs: [...] }` (si el acceso ya estaba prendido, solo cambia la lista; la escucha no se toca). Al apagar se borra la lista. Los hosts permitidos son el loopback y las IP propias que caen en redes confirmadas. Si ni el valor ni la lista cambian → `200` sin auditar. Si cambia: cambia la escucha (ADR 009 sección 12: cierra, abre la nueva, si falla vuelve a la anterior) y, en una transacción, guarda `network_access_enabled` y audita; si la transacción falla, vuelve a la escucha anterior.
- **Response 200:** `NetworkAccessSchema` con el estado nuevo.
- **Errores:** `403 THIS_PC_ONLY`; `409 NETWORK_ACCESS_NOT_MANAGED`; `422 NETWORK_CIDRS_NOT_DETECTED`; `503 NETWORK_LISTEN_FAILED` ("No se pudo abrir el acceso para otros equipos. Todo sigue como estaba.").
- **Auditoría:** `NETWORK_ACCESS_CHANGED` (`entityType = Setting`, `entityId = 1`, `details: { before: { enabled, cidrs }, after: { enabled, cidrs }, networks }`).

### 4.6 `GET` y `PUT /api/settings/backup-folders`

- **GET:** sesión, `any`, OWNER → `BackupFoldersSchema`.
- **PUT:** sesión, `local`, `thisPc: 'deny'`, OWNER, `BackupFoldersUpdateSchema` → valida (sección 5), guarda, audita y **recarga** la configuración de copias (sin reiniciar). `null` en `backupDir` = volver a la de la instalación.
- **Errores:** `403 THIS_PC_ONLY`; `422 BACKUP_FOLDER_INVALID`.
- **Auditoría:** `BACKUP_FOLDERS_CHANGED` (`entityType = Setting`, `details: { before, after }` con las rutas: las ve solo el dueño en el visor).

### 4.7 `POST /api/demo/start` — Datos de ejemplo

- **Sesión:** sí. **Acceso:** `local`, `thisPc: 'deny'`. **Roles:** OWNER. **Cuerpo:** ninguno.
- **Qué hace:** si el proceso de ejemplo ya corre, devuelve su URL (`startedNow: false`). Si no, lo arranca (ADR 009 sección 13), espera su `/api/health` (hasta 30 s) y devuelve la URL.
- **Response 200:** `DemoStartResponseSchema`.
- **Errores:** `403 THIS_PC_ONLY`; `409 DEMO_NOT_AVAILABLE` (no hay `DEMO_DATABASE_URL`, por ejemplo en desarrollo; "Los datos de ejemplo no están instalados en esta PC."); `503 DEMO_START_FAILED` ("No se pudieron abrir los datos de ejemplo. Tus datos reales no se tocaron.").
- **Auditoría:** ninguna (no cambia datos reales). Línea `info` en el registro.

## 5. Validación de carpetas (`BACKUP_FOLDER_INVALID`)

`details: { "field": "backupDir" | "backupExtraDir", "reason": <motivo> }`. Se revisa en este orden:

| Motivo | Regla | Aplica a |
|---|---|---|
| `NOT_ABSOLUTE` | Tiene que empezar con una letra de unidad (`E:\…`). Nada de `\\servidor\…`. | las dos |
| `INVALID_NAME` | Ningún tramo puede llevar `~` (nombres cortos 8.3) ni terminar en punto o espacio. | las dos |
| `FORBIDDEN_LOCATION` | No puede ser la raíz de una unidad, ni estar dentro de `C:\Windows`, `C:\Program Files*`, `C:\ProgramData`, `C:\Users\*\AppData`, `UPLOADS_DIR` ni `BACKUP_TMP_DIR`. | las dos |
| `SAME_AS_MAIN` | `backupExtraDir` no puede ser igual a `backupDir`, ni una dentro de la otra. | extra |
| `DIFFERENT_DRIVE` | Misma unidad que `BACKUP_TMP_DIR` (ADR 006 1.1: el paso final es un renombre). | principal |
| `IS_LINK` | Ningún tramo de la ruta puede ser un enlace o junction (`lstat`). | las dos |
| `NOT_WRITABLE` | Prueba escribir y borrar un archivo en la carpeta (o, si todavía no existe, en la carpeta existente más cercana). **Validar no crea carpetas**: se crean cuando las copias se preparan (al guardar). | principal; extra solo si la unidad está conectada |

- Las comparaciones (`FORBIDDEN_LOCATION`, `SAME_AS_MAIN`, `DIFFERENT_DRIVE`) usan la ruta real (`fs.realpath.native` del último tramo existente), no lo que se escribió.
- Si la unidad del pendrive **no está conectada**, se acepta (ADR 006: "si no está conectado, la copia principal igual se hace") y la respuesta lo dice con `extraDirAvailable: false`.
- **Permisos:** solo `C:\KioscoCopias` recibe los permisos de ADR 009 sección 2 (los pone el instalador y Reparar). Una carpeta elegida a mano queda con los permisos que herede; la pantalla lo avisa ("Recomendado: C:\KioscoCopias"). Reparar **nunca** aplica permisos a una ruta guardada en la base (ADR 009, Para seguridad 2).

## 6. Cambios en `settings` (para `base-datos`)

| Columna | Tipo | Regla | Valor si está vacía |
|---|---|---|---|
| `backup_dir` | `varchar(260) NULL` | — | `BACKUP_DIR` del `.env` |
| `backup_extra_dir` | `varchar(260) NULL` | — | `BACKUP_EXTRA_DIR` del `.env` |
| `backup_age_recipient` | `text NULL` | `CHECK (backup_age_recipient ~ '^age1pq1[a-z0-9]+$')`; trigger que impide cambiarla si ya tiene valor, salvo el dueño de la tabla (ADR 009 sección 11) | `BACKUP_AGE_RECIPIENT` del `.env` |
| `network_access_enabled` | `boolean NOT NULL DEFAULT false` | Solo se usa con `NETWORK_ACCESS_MODE=settings` | — |
| `network_access_cidrs` | `text[] NOT NULL DEFAULT '{}'` | Redes confirmadas por el dueño al prender el acceso (migración `20261218150000_network_access_cidrs`); se vacía al apagar | — |

- La API lee las tres primeras **al empezar cada copia** (y al arrancar, para el estado de `GET /api/backups/status`). Los códigos y avisos de copias (`copias-y-auditoria.md` 2.2) no cambian; `BACKUP_KEY_MISSING` ahora significa "ni `settings` ni `.env` tienen clave".
- `modelo-datos.md` (tabla `settings`) se actualiza con esto.

## 7. Modo de ejemplo (`KIOSCO_DEMO=true`)

- Cookie **`kiosco_demo_sid`** (mismos atributos que `kiosco_sid`); nombre fijo en el código.
- Copias **siempre** apagadas (`BACKUP_DISABLED`), aunque hubiera variables.
- Las rutas que reciben archivos (`multipart`: importación de Excel y adjuntos de compras) o leen archivos del disco (descargar o borrar un adjunto) responden `404 DEMO_NOT_AVAILABLE`: "En el modo de prueba no se pueden subir archivos. Probalo en tu kiosco de verdad." (el proceso de ejemplo corre con la misma cuenta que puede leer `kiosco.env`).
- `404` en: `/api/setup/backup-key`, `/api/setup/complete`, `/api/settings/network-access`, `/api/settings/backup-folders`, `/api/demo/start`.
- `GET /api/setup/status` → `isDemo: true`, `needsSetup: false`. **Franja fija** arriba de todas las pantallas, también en el login: "Estás probando con datos de ejemplo. Nada de lo que hagas acá cambia tus datos reales."
- El login de ejemplo muestra los usuarios de ejemplo y su contraseña (ADR 009, pregunta abierta 2: hasta que el dueño responda, `frontend` lo deja preparado detrás de `isDemo`).

## 8. Códigos de error nuevos (a `ERROR_CODES`)

`THIS_PC_ONLY` (403), `SETUP_RATE_LIMITED` (429), `SETUP_KEY_NOT_GENERATED` (409), `SETUP_BACKUP_KEY_ALREADY_SET` (409), `BACKUP_KEYGEN_FAILED` (503), `BACKUP_FOLDER_INVALID` (422), `NETWORK_ACCESS_NOT_MANAGED` (409), `NETWORK_LISTEN_FAILED` (503), `NETWORK_CIDRS_NOT_DETECTED` (422), `DEMO_NOT_AVAILABLE` (409), `DEMO_START_FAILED` (503). Ya existentes que se reusan: `NOT_FOUND`, `USERNAME_TAKEN`, `SERVER_BUSY`, `BACKUP_TOOL_NOT_FOUND`.

## 9. Auditoría (acciones nuevas en `modelo-datos.md` 2.21 y en las listas del visor, `shared/audit.ts`)

`SETUP_COMPLETE`, `NETWORK_ACCESS_CHANGED`, `BACKUP_FOLDERS_CHANGED`. El cambio de clave por script sigue siendo `BACKUP_KEY_CHANGED` (ADR 006 6.7.6). Nunca se guardan la clave privada, contraseñas ni la clave pública entera (solo los últimos 8 caracteres).

## 10. Casos de test (para `qa`)

1. `status` con base sin dueño, desde `127.0.0.1` → `needsSetup: true, fromThisPc: true`; desde `192.168.1.5` (con esa red en `LOCAL_CIDRS`) → `fromThisPc: false, hasBackupKey: null`; por la puerta remota → `fromThisPc: false`.
2. `backup-key` desde `192.168.1.5` → `404`; con un dueño existente → `404`; desde `127.0.0.1` → `200`, `publicKey` empieza con `age1pq1`, `privateKey` con `AGE-SECRET-KEY-PQ-1`, y `age-keygen -y` de la privada da la pública. La privada **no** aparece en el registro capturado del test ni en ningún archivo de las carpetas temporales del test.
3. Seis llamadas a `backup-key` en 10 minutos → la sexta `429 SETUP_RATE_LIMITED`.
4. `complete` con un `recipient` que no generó la API → `409 SETUP_KEY_NOT_GENERATED`; con el generado → `201`, cookie `kiosco_sid`, usuario `OWNER` con `mustChangePassword: false`, `settings` con nombre, carpetas y clave, auditoría `USER_CREATE` + `SETUP_COMPLETE` + `LOGIN`.
5. Dos `complete` en paralelo con datos válidos → uno `201`, el otro `404`; un solo dueño.
6. `complete` después de terminado → `404`. `complete` con `backupDir` en otra unidad, dentro de `UPLOADS_DIR`, o con un junction → `422` con el `reason` correcto.
7. **Trigger:** con el usuario de la app (base de test con roles, como ADR 006 11), cambiar `backup_age_recipient` ya puesta → `P0001 BACKUP_KEY_LOCKED`; ponerla cuando está `NULL` → anda; con el dueño de la tabla → anda. Ponerla en `NULL` desde la app → falla.
8. `PUT network-access` con `NETWORK_ACCESS_MODE=env` → `409`; con `settings`, de `false` a `true` → escucha en `0.0.0.0` (un pedido a la IP de una placa de la PC responde) y auditoría; de vuelta a `false` → la conexión a esa IP es rechazada; desde la red → `403 THIS_PC_ONLY` + `ACCESS_DENIED`.
9. Rangos calculados (función pura, con placas simuladas): `192.168.1.34/24` → `192.168.1.0/24`; `10.0.0.5/8` → ignorada; `100.101.1.2/10` (Tailscale) → ignorada; `fd7a:115c:a1e0::5/48` → ignorada; `fd12:3456::1/64` → aceptada; `169.254.1.1/16` → ignorada.
10. Con `NETWORK_ACCESS_MODE=settings`, un pedido con `Host: localhost` → `403 HOST_NOT_ALLOWED`.
11. `demo/start` sin `DEMO_DATABASE_URL` → `409`; con una base de ejemplo de test → `200` con `http://localhost:<puerto>/`; en el hijo: `status.isDemo = true`, la cookie se llama `kiosco_demo_sid`, `complete` da `404`, y su entorno **no** contiene `DATABASE_URL` real, `BACKUP_DATABASE_URL` ni el `JWT_SECRET` del padre.
12. Carga de `KIOSCO_ENV_FILE`: con la variable apuntando a un archivo, se usa ese y no el `.env` del repo; apuntando a uno que no existe, la API no arranca y lo dice.

## 11. Configuración de la PC instalada

- Con `KIOSCO_ENV_FILE` definido, `NETWORK_ACCESS_MODE` tiene que ser `settings`; si no, la API no arranca (con `env`, `LOCAL_BIND=0.0.0.0` dejaría la API abierta a la red aunque el acceso figure apagado). Los comandos compilados que cargan el mismo archivo no se ven afectados.
- Si ni la escucha nueva ni la vuelta atrás se pueden abrir, la API sale con código 1 (el servicio la reinicia).
