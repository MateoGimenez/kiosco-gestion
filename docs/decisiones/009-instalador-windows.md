# ADR 009 — Instalador para Windows (`KioscoSetup.exe`), primer uso, datos de ejemplo y acceso por red

- **Estado:** propuesto (decisiones del dueño del 2026-12-18; lo revisa `seguridad`, ver "Para seguridad").
- **Fecha:** 2026-12-18.
- **Reemplaza** partes del ADR 006 (lista exacta al inicio de ese ADR) y ajusta el ADR 003 en tres puntos: dónde escucha la puerta local, de dónde salen `LOCAL_CIDRS`/`LOCAL_ALLOWED_HOSTS` en la PC instalada y el nombre de cookie del modo de ejemplo (sección 12 y 13).
- **Contrato de las rutas nuevas:** `docs/api/primer-uso.md`.
- **Relacionado:** ADR 001 (un proceso sirve API y pantallas), ADR 003 (puertas, `Host`, CSRF), ADR 006 (base, copias cifradas, prueba mensual), `docs/api/copias-y-auditoria.md`.

## Contexto

Hasta hoy la instalación era una guía de consola para el desarrollador (ADR 006 sección 8). El dueño pidió que **un kiosquero sin conocimientos instale solo**: un `.exe`, sin consola, sin internet, **hasta 5 clics y menos de 5 minutos**, sin tocar otras instalaciones de PostgreSQL o Node ni otras bases, con asistente de primer uso, datos de ejemplo separados, ícono propio, botón "Reparar", actualización con vuelta atrás y desinstalación que conserva los datos. **Los textos para la persona no usan las palabras "servicio", "puerto", "PostgreSQL" ni "migración".** No hay instalaciones manuales reales en `C:\kiosco` (decisión f).

## Decisión (resumen)

1. **Inno Setup 7**, un solo `KioscoSetup.exe` con todo adentro (app compilada, Node 24, PostgreSQL 16, WinSW 2.12, `age` 1.3.2). Se arma en CI en un equipo **Windows** (sección 1).
2. Programas en `C:\Program Files\Kiosco\`; datos en `C:\ProgramData\Kiosco\` (sin herencia); copias en `C:\KioscoCopias` (sección 2).
3. **PostgreSQL propio** (`kiosco-db`, cuenta virtual, puerto propio, solo la PC) y **API** (`kiosco-api`, WinSW, cuenta virtual). Nunca `postgresql-x64-16` ni 5432 (secciones 3 y 5).
4. **Contraseñas de la base y `JWT_SECRET` al azar en cada instalación**, guardadas en la PC solo para Administradores y SYSTEM; ya no hay papel con contraseñas de la base (decisión a; sección 4).
5. **Clave de las copias**: la genera el asistente de primer uso dentro de la API; la privada se muestra **una sola vez** y nunca se escribe en disco ni en el registro; la pública va a `settings` y un **trigger** impide cambiarla desde la app (decisión b; sección 11).
6. **Acceso desde otros dispositivos apagado** por defecto; el dueño lo prende desde la PC, sin reiniciar nada y sin permisos de administrador (decisión c; sección 12).
7. Carpetas de copias, clave pública y acceso por red pasan del `.env` a `settings`, con el `.env` como valor por defecto (decisión d).
8. **Datos de ejemplo** en la base `kiosco_demo`, servida por un proceso hijo en `localhost`, con franja fija y sin copias (decisión e; sección 13).
9. Lanzador `Kiosco.exe`, tarea "Reparar" como SYSTEM e informe para soporte sin secretos (secciones 9 y 10).

## 1. Qué trae el instalador

| Pieza | Versión | Origen y control | Va a |
|---|---|---|---|
| App (API + pantallas compiladas, `node_modules` de producción, Prisma CLI y esquema/migraciones) | La etiquetada `vX.Y.Z` | Build de CI (`npm ci`, `npm run build`, `npm prune --omit=dev`) en un **runner Windows**: el motor de migraciones de Prisma es un binario por sistema operativo. Los comandos que hoy corren con `tsx` (`owner:reset`, `db:grants`, `backup:now`, `backup:test-restore`, seeds) se compilan a `.mjs`. | `Program Files\Kiosco\app` |
| Node.js | 24.x LTS (como `.nvmrc`) | Solo `node.exe` del `.zip` oficial `win-x64`; SHA-256 fijado en `deploy/installer/versions.json` (tomado de `SHASUMS256.txt` oficial; el armado falla si no coincide; la firma GPG de ese archivo no se verifica en el código). No se agrega al `PATH`. | `...\node` |
| PostgreSQL | 16.x (la última 16) | `.zip` de binarios de EDB; se copian solo `bin`, `lib`, `share` (sin pgAdmin ni StackBuilder). SHA-256 fijado en el repo. **Comprobar en VM** si hacen falta las DLL del runtime de Visual C++ (si faltan, se incluye el redistribuible oficial y se instala en silencio). | `...\pgsql` |
| WinSW | 2.12.0 (`WinSW.NET461.exe`) | SHA-256 fijado (ADR 006 1). | `...\tools\winsw` |
| `age` | 1.3.2 | SHA-256 fijado (ADR 006 1). | `...\tools\age` |
| Lanzador | Propio | C# para .NET Framework **4.7.2** (viene con Windows 10 1809; 4.8 no está garantizado en 1809). | `...\launcher\Kiosco.exe` |
| Scripts | Propios | `reparar.ps1`, `informe.ps1`, `kiosco-admin.ps1` (procedimientos de administrador de ADR 006: prueba mensual, restaurar, cambiar la clave). | `...\scripts` |

- **Nada se descarga al instalar.** Todo lo verificado en CI viaja dentro del `.exe`. CI falla si un SHA-256 no coincide.
- **Firma de código:** recomendada para el instalador y `Kiosco.exe` (sin firma, Windows muestra "Editor desconocido" y SmartScreen puede pedir clics extra). Pregunta abierta 1. Mientras tanto, se entrega **en pendrive**: un archivo copiado desde un pendrive no lleva la "marca de internet" y SmartScreen no lo frena.

## 2. Carpetas y permisos

```text
C:\Program Files\Kiosco\   app\ node\ pgsql\ tools\winsw\ tools\age\ launcher\ scripts\
C:\ProgramData\Kiosco\     (SIN herencia; dueño: Administradores)
  db\            datos de PostgreSQL (incluye kiosco.conf y log\ de PostgreSQL)
  config\        kiosco.env (configuración del servicio, con contraseñas de app/copias/ejemplo y JWT_SECRET)
  secretos\      secretos.json (todas las contraseñas de base y JWT_SECRET) — solo Administradores y SYSTEM
  uploads\  backup-tmp\  restaurar\  logs\  demo\uploads\
  actualizacion\ copia previa a actualizar (anterior\ con los programas viejos + kiosco.dump)
  estado\        instalacion.json, progreso.json, reparacion.json, informes\  — legible por Usuarios
C:\KioscoCopias\           la que sube Google Drive (igual que ADR 006 1.1)
```

| Carpeta | Administradores y SYSTEM | `NT SERVICE\kiosco-api` | `NT SERVICE\kiosco-db` | Usuarios |
|---|---|---|---|---|
| `Program Files\Kiosco` (herencia normal de Program Files) | Control total | Lectura y ejecución (explícito) | Lectura y ejecución en `pgsql` (explícito) | Lectura y ejecución (heredado). **Nadie más escribe**: cubre M2 de ADR 006 sin pasos extra. |
| `ProgramData\Kiosco` (raíz) | Control total | Solo atraviesa | Solo atraviesa | Solo atraviesa |
| `db` | Control total | — | Control total | — |
| `config\kiosco.env` | Control total | **Solo lectura** | — | — |
| `secretos` | Control total | — | — | — |
| `uploads`, `backup-tmp`, `logs`, `demo\uploads` | Control total | Modificar | — | — |
| `restaurar`, `actualizacion` | Control total | — | — | — |
| `estado` | Control total | — | — | **Lectura** |
| `C:\KioscoCopias` | Control total | Modificar | — | Lectura (Drive) |

- `backup-tmp` y `restaurar` siguen siendo hermanas (ADR 006 6.7.8) y están en `C:`, igual que `C:\KioscoCopias` (misma unidad, ADR 006 1.1). `backup-tmp` con `attrib +I`.
- **Carpetas creadas por otro (ver "Para seguridad" 1):** antes de escribir nada, el instalador revisa `C:\ProgramData\Kiosco` y `C:\KioscoCopias`. Si existen y no las creó él (dueño distinto de Administradores/SYSTEM, permisos de escritura para usuarios comunes, o algún enlace o junction adentro), **se frena** (`FOLDER_NOT_SAFE`). Si no existen, las crea, les quita la herencia **antes** de crear lo de adentro y rechaza enlaces (como B4 del ADR 006).

## 3. Base de datos propia (`kiosco-db`)

- **Inicialización:** `initdb -D C:\ProgramData\Kiosco\db -U postgres --pwfile=<archivo temporal en secretos\> -E UTF8 --locale=es-AR --auth=scram-sha-256` (se borra el archivo al terminar). Si `es-AR` no anda, `Spanish_Argentina.1252`. **Verificación obligatoria:** `lower('ÁÉÑ') = 'áéñ'` y `unaccent('Café') = 'Cafe'`; si falla, la instalación se frena (ADR 006 2.3).
- **Configuración:** `postgresql.conf` incluye `kiosco.conf` con los valores de ADR 006 2.2 más `port = <puerto elegido>`, `listen_addresses = 'localhost'` y `logging_collector = on`. `pg_hba.conf` igual que ADR 006 2.2 (solo `scram-sha-256` en loopback, nunca `trust`). **No se crea ninguna regla de firewall para la base.**
- **Servicio:** `pg_ctl register -N kiosco-db -D <db> -S auto -w`, después `sc.exe config kiosco-db obj= "NT SERVICE\kiosco-db"`, `sc.exe sidtype kiosco-db unrestricted` y reinicio ante fallas (`sc.exe failure`). Nombre visible "Kiosco – Base de datos". **Comprobar en VM** que PostgreSQL arranca con la cuenta virtual.
- **Bases y usuarios** (los de ADR 006 2.3, más uno):

| Usuario | Bases | Para qué |
|---|---|---|
| `postgres` | todas | Solo instalar, actualizar, reparar y restaurar. Su contraseña solo en `secretos`. |
| `kiosco_owner` | `kiosco`, `kiosco_prueba` | Dueño de las tablas, migraciones, `db:grants`, prueba mensual. Solo en `secretos`. |
| `kiosco_app` | `kiosco` | La aplicación (`grants.sql` sin cambios). En `kiosco.env`. |
| `kiosco_backup` | `kiosco` | Copias. En `kiosco.env`. |
| **`kiosco_demo`** (nuevo) | **solo** `kiosco_demo`, de la que es dueño | El proceso de ejemplo. No tiene `CONNECT` en `kiosco` (`REVOKE ... FROM PUBLIC` ya lo asegura): **aunque hubiera un error, el ejemplo no puede tocar los datos reales.** En `kiosco.env`. |

- **Contraseñas sin pasar por la línea de comandos (reemplaza el `\password` de B2):** un ayudante en Node (`app\apps\api\dist\install\db-setup.mjs`, corre con nuestro `node.exe` desde el instalador elevado) lee `secretos.json` directamente, se conecta como `postgres` y crea los usuarios con la **verificación SCRAM ya calculada** (`ALTER ROLE ... PASSWORD 'SCRAM-SHA-256$4096:...'`, calculada en Node con `node:crypto`). Así la contraseña nunca está en un argumento, en el historial ni en el registro de PostgreSQL, ni siquiera si la sentencia falla. El mismo ayudante hace lo de `setup-database.sql` (bases, `REVOKE`, `kiosco_prueba`, `kiosco_demo`). Las migraciones reciben `MIGRATION_DATABASE_URL` por **variable de entorno del proceso hijo**.

## 4. Secretos y configuración

- **Generación (decisión a):** 32 bytes al azar (`crypto.randomBytes`) en base64url para cada contraseña (`postgres`, `kiosco_owner`, `kiosco_app`, `kiosco_backup`, `kiosco_demo`) y 48 bytes para `JWT_SECRET`. Se generan **una sola vez**; al actualizar, reparar o reinstalar sobre datos conservados se **reutilizan** (no se pregunta nada).
- **`secretos\secretos.json`:** todo lo anterior. Solo Administradores y SYSTEM. **No se cifra con DPAPI de máquina**: cualquier proceso de la PC podría descifrarlo, así que no agrega nada a los permisos.
- **`config\kiosco.env`** (lo lee la API vía `KIOSCO_ENV_FILE`; solo lectura para `kiosco-api`):

| Variable | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL`, `BACKUP_DATABASE_URL`, `DEMO_DATABASE_URL` (nueva) | `postgresql://<usuario>:<clave>@127.0.0.1:<puerto base>/<base>` |
| `JWT_SECRET` | el generado |
| `LOCAL_PORT`, `LOCAL_BIND` | puerto elegido, `127.0.0.1` |
| `NETWORK_ACCESS_MODE` (nueva) | `settings` (sección 12). Sin definir = `env` (desarrollo y tests como hoy). |
| `DEMO_PORT` (nueva), `REMOTE_PORT` | puertos elegidos |
| `UPLOADS_DIR`, `BACKUP_TMP_DIR` | `C:\ProgramData\Kiosco\uploads`, `...\backup-tmp` |
| `BACKUP_DIR` | `C:\KioscoCopias` (**valor por defecto**: manda `settings.backup_dir` si tiene valor) |
| `PG_BIN_DIR`, `AGE_BIN_DIR` | `C:\Program Files\Kiosco\pgsql\bin`, `...\tools\age` |
| `BCRYPT_COST` | `12` (se ajusta según ADR 006 10) |

- **`KIOSCO_ENV_FILE` (cambio en `config.ts`):** si está definida, `loadRootEnvFile()` carga **ese** archivo (ruta absoluta; si no existe, la API no arranca y lo dice) en lugar del `.env` del repo. Lo usan también los comandos de administrador. Sin la variable, todo sigue igual.
- `LOCAL_CIDRS` y `LOCAL_ALLOWED_HOSTS` **no** van en `kiosco.env`: con `NETWORK_ACCESS_MODE=settings` los calcula la API (sección 12).

## 5. La API (`kiosco-api`)

- Igual que ADR 006 3.2 y 3.3 (WinSW, cuenta virtual, `sidtype unrestricted`, reinicio ante fallas, parada ordenada), con estos cambios: `executable` = `C:\Program Files\Kiosco\node\node.exe`; `arguments` = `...\app\apps\api\dist\server.mjs`; `env KIOSCO_ENV_FILE=C:\ProgramData\Kiosco\config\kiosco.env`; `depend kiosco-db`; registro en `ProgramData\Kiosco\logs`. El XML del repo pasa a ser una **plantilla** y el instalador completa las rutas.
- **Puertos:** API 3700, remota (etapa 9) 3701, ejemplo 3702, base 5491. Si uno está ocupado o cae en un rango reservado por Windows (`netsh int ipv4 show excludedportrange protocol=tcp`), se toma el siguiente libre (hasta +50). Quedan en `kiosco.env` y el de la API también en `estado\instalacion.json` (lo lee el lanzador, que no puede leer `config`).
- **No se toca nada ajeno:** no se agrega nada al `PATH`, no se usan `PGDATA` ni variables globales, no se borran reglas de firewall de otros programas (se deja sin efecto la limpieza de reglas de `node.exe` y del 5432 de ADR 006 5).

## 6. El instalador paso a paso

**Elevación (dos procesos):** `KioscoSetup.exe` arranca **sin permisos** (`PrivilegesRequired=lowest`, `PrivilegesRequiredOverridesAllowed=commandline`) y muestra la bienvenida. Al tocar **Instalar** se relanza a sí mismo **una vez** con permisos (`/ALLUSERS /VERYSILENT /SUPPRESSMSGBOXES /LOG=C:\ProgramData\Kiosco\logs\instalador-<fecha>.log`); Windows muestra su pregunta. La ventana original muestra el avance leyendo `estado\progreso.json` (que solo escribe el proceso elevado) cada medio segundo y el código de salida. **Por qué:** se avisa antes de que aparezca la pregunta de Windows, y "Abrir Kiosco" se lanza desde el proceso **sin** permisos (si no, el navegador se abriría como administrador). **Contra:** dos procesos que coordinar. **Descartado:** `PrivilegesRequired=admin` (la pregunta de Windows aparece antes de cualquier explicación).

**Clics:** doble clic en `KioscoSetup.exe` → **Instalar** → **Sí** (Windows) → **Abrir Kiosco**. Cuatro. Si el usuario de Windows es estándar, Windows pide la contraseña de un administrador (ADR 006 3.3: el usuario diario **tiene** que ser estándar).

**Revisión previa** (sin permisos, antes de Instalar; nada se cambia):

| Revisa | Si falla |
|---|---|
| Windows 10 1809 (compilación 17763) o más nuevo, u 11, de 64 bits | `WINDOWS_UNSUPPORTED` |
| Espacio libre en `C:` ≥ 2 GB (al actualizar: ≥ 2 GB + 2 × tamaño de la base) | `DISK_SPACE` |
| Instalación manual vieja: existe `C:\kiosco` o un servicio `kiosco-api` que apunta ahí | `MANUAL_INSTALL_FOUND` (decisión f: no migra) |
| Versión instalada (clave de desinstalación de Inno con `AppId` fijo, en HKLM) | Igual → ofrece **Reparar**; más nueva → `DOWNGRADE`; más vieja → modo **Actualizar** (sección 7) |
| Instalación a medias (`estado\instalacion.json` con `fase` distinta de `LISTA`) | Ofrece **Continuar**: cada paso es repetible y se retoma |
| Datos conservados de una desinstalación (`ProgramData\Kiosco\db` y `secretos`) | Los reutiliza. Si hay `db` sin `secretos`: `DATA_WITHOUT_SECRETS` (soporte) |

**Los 4 pasos visibles:**

1. **Copiando archivos:** `Program Files\Kiosco`; carpetas y permisos de la sección 2.
2. **Preparando la base de datos:** secretos (si no existen), `initdb`, `kiosco-db`, usuarios y bases, migraciones + `db:grants` + seed de producción en `kiosco`; `kiosco_demo` creada, migrada y cargada con el seed de ejemplo.
3. **Configurando el sistema:** `kiosco.env`, `kiosco-api` (cuenta virtual antes de iniciarlo), regla de firewall (sección 12), tareas `\Kiosco\Reparar` e `\Kiosco\Informe`, accesos directos "Kiosco" (escritorio público y menú Inicio) y "Reparar Kiosco" (menú Inicio).
4. **Revisando que todo funcione:** inicia `kiosco-api`; `GET /api/health` = `ok` antes de 90 s; `age --version` = `v1.3.2`; `pg_dump --version` = 16; verificación regional (sección 3). Escribe `instalacion.json` con `fase: LISTA`, versión y puerto.

**Lo que el instalador no toca:** región, zona horaria, energía, inicio rápido, perfil de la red, usuarios de Windows, Google Drive. Siguen como recomendaciones del manual (ADR 006 8 paso 1); el asistente de primer uso explica cómo agregar `C:\KioscoCopias` en Drive.

## 7. Actualizar

Mismo `.exe`, mismos clics. La bienvenida dice "Vamos a actualizar Kiosco de la versión X a la Y. Antes guardamos una copia de tus datos. Mientras tanto no se puede vender (unos minutos)." Si hay una caja abierta, lo avisa (no lo impide). **Nunca pregunta lo ya respondido.**

1. Detiene `kiosco-api` (espera la parada ordenada).
2. `pg_dump -Fc` de `kiosco` con `kiosco_owner` a `actualizacion\kiosco.dump` + `pg_restore --list` (si falla, se frena **sin cambiar nada**). Se guarda **solo la última** (la anterior se borra al empezar). **Apenas la actualización termina bien** (`health` ok), o la vuelta atrás termina bien, se **borran** `kiosco.dump` y `actualizacion\anterior\`; solo quedan si la vuelta atrás falló (`UPDATE_ROLLBACK_FAILED`), para soporte.
3. Detiene `kiosco-db`; **mueve** `app`, `node`, `pgsql`, `tools`, `launcher`, `scripts` a `actualizacion\anterior\` (misma unidad: instantáneo); copia los nuevos. Solo se aceptan cambios **menores** de PostgreSQL (16.x); pasar a la 17 necesita otro ADR (`pg_upgrade`).
4. Inicia `kiosco-db`; migraciones con `kiosco_owner` + `db:grants`. `kiosco_demo` se **borra y se vuelve a crear** con los datos de ejemplo de la versión nueva.
5. Aplica permisos de la sección 2, inicia `kiosco-api`, `health` = `ok` antes de 90 s.
6. **Si algo falla desde el paso 3 (vuelta atrás):** detiene los dos; vuelve a poner los programas de `anterior\`; si el paso 4 llegó a empezar, renombra `kiosco` a `kiosco_fallida`, crea `kiosco` vacía (dueña `kiosco_owner`), `pg_restore --no-owner --role=kiosco_owner` del dump, `db:grants`, y recién con eso bien borra `kiosco_fallida`; inicia la versión anterior y revisa `health`. Resultado: `UPDATE_ROLLED_BACK` o, si la vuelta atrás también falla, `UPDATE_ROLLBACK_FAILED` (no se borra nada).

## 8. Desinstalar y reinstalar

- Desde "Aplicaciones" de Windows. Detiene y borra `kiosco-api` y `kiosco-db`, las tareas, la regla de firewall, los accesos directos y `Program Files\Kiosco`.
- **Conserva** `ProgramData\Kiosco` y `C:\KioscoCopias` y al final dice dónde quedaron. Dos casillas **destildadas**: "Borrar también los datos del kiosco" y "Borrar también las copias de seguridad". Con alguna tildada, una segunda ventana lista qué se borra y pide confirmar.
- Reinstalar sobre datos conservados reutiliza secretos, base y configuración; el asistente de primer uso no aparece porque ya hay dueño.

## 9. Lanzador `Kiosco.exe`

1. Lee `estado\instalacion.json` (puerto). Muestra "Abriendo Kiosco…".
2. Pide `http://127.0.0.1:<puerto>/api/health` cada segundo, hasta 60 s. **Recomendado (Para seguridad 7):** antes de abrir, comprueba que quien atiende ese puerto es `C:\Program Files\Kiosco\node\node.exe`.
3. Abre `msedge.exe --app=http://127.0.0.1:<puerto>/ --user-data-dir=%LOCALAPPDATA%\Kiosco\Edge --no-first-run --no-default-browser-check` (ventana sin barra, **perfil propio**: sin extensiones ni datos del navegador personal). Si no hay Edge, abre el navegador predeterminado y lo avisa.
4. Si no responde en 60 s: pantalla con **Reparar**, **Reintentar** y **Guardar informe para soporte** (sección 14).

## 10. Reparar e informe para soporte

- **Tareas programadas** `\Kiosco\Reparar` y `\Kiosco\Informe`: corren como **SYSTEM**, sin disparadores (solo a pedido), una a la vez (`IgnoreNew`), tiempo máximo 10 min. Permisos de la tarea: Administradores y SYSTEM control total; **Usuarios: leer y ejecutar** (descriptor `D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;BU)` al registrarla). Acción: `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Program Files\Kiosco\scripts\reparar.ps1"` **sin parámetros**. El lanzador la dispara y espera `estado\reparacion.json` más nuevo que el pedido (hasta 3 min).
- **Reparar hace**, en orden, y anota cada paso: (1) si se reparó más de 6 veces en la última hora, no hace nada; (2) revisa espacio libre; (3) si `kiosco-db` o `kiosco-api` no están registrados, los vuelve a registrar desde los archivos de `Program Files`; (4) si `kiosco-db` no arranca y el puerto lo tiene otro programa, elige otro libre y actualiza `kiosco.conf`, `kiosco.env` e `instalacion.json`; igual con el de la API (y la regla de firewall); (5) vuelve a aplicar los permisos de la sección 2 **solo sobre rutas fijas** (nunca sobre rutas leídas de la base: Para seguridad 2); (6) asegura la regla de firewall; (7) reinicia `kiosco-db` y `kiosco-api` y espera `health`. **No toca**: datos de la base, migraciones, contraseñas, `uploads`, copias, `settings`.
- **Informe:** `.zip` en `estado\informes\` (se guardan los 3 últimos) que el lanzador copia al escritorio como `Informe Kiosco <fecha>.zip`. Incluye: `estado\*.json`, versión de Windows, espacio libre, estado de los dos servicios, puertos, regla de firewall, y las últimas 2.000 líneas de los registros de API, WinSW, instalador y PostgreSQL. **Redacción:** sin `kiosco.env`, `secretos`, `db`, `uploads` ni copias; en los registros se borran las líneas `STATEMENT:` y `DETAIL:  parameters` de PostgreSQL, y se reemplaza por `***` todo `://usuario:clave@`, todo `AGE-SECRET-KEY-…`, todo `JWT_SECRET=…` y toda cadena base64/hex de 32 caracteres o más. qa lo prueba con secretos sembrados.

## 11. Asistente de primer uso y clave de las copias

- Aparece si **no hay ningún usuario con rol `OWNER`** y el pedido viene **desde esta PC** (puerta local + socket loopback; contrato 2). Tres pasos: **1** nombre del kiosco y dueño (usuario, nombre, contraseña, con las reglas de `owner:reset`: `UsernameSchema`, `FullNameSchema`, `PasswordSchema`); **2** carpeta de copias (por defecto `C:\KioscoCopias`, explica Google Drive) y pendrive opcional; **3** clave de las copias. Al confirmar, todo se guarda en **una transacción** y queda la sesión iniciada. Contrato: `docs/api/primer-uso.md`.
- **Generación (decisión b):** la API corre `age-keygen -pq` (sin `-o`: sale por la salida estándar, a memoria), toma la línea `AGE-SECRET-KEY-PQ-1…`, saca la pública con `age-keygen -y -` (entrada estándar) y devuelve las dos **una sola vez**. Nunca se escriben en disco ni en el registro (ni la salida de `age-keygen` en caso de error). La API guarda en memoria **solo la pública** pendiente (60 min); `complete` exige esa misma.
- **La pantalla de la clave** ofrece **Imprimir** y **Guardar en pendrive** (selector de archivo, sugerido `clave-copias-kiosco.txt`, con el aviso "elegí el pendrive, no la PC"); **no** ofrece "Copiar" (el historial del portapapeles de Windows lo guarda y puede sincronizarlo). Para seguir, la persona escribe los **últimos 6 caracteres** de la clave privada (control solo en la pantalla). La hoja impresa sigue el texto de ADR 006 6.7.5 punto 5. La segunda copia y la prueba número 0 siguen siendo pasos del manual (ADR 006 6.7.5 y 6.7.9).
- **Columna y trigger** (para `base-datos`): `settings.backup_age_recipient text NULL` con `CHECK (backup_age_recipient ~ '^age1pq1[a-z0-9]+$')`. Trigger `BEFORE UPDATE` (función `SECURITY INVOKER`, nunca `DEFINER`):

```sql
IF OLD.backup_age_recipient IS NOT NULL
   AND NEW.backup_age_recipient IS DISTINCT FROM OLD.backup_age_recipient
   AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
  RAISE EXCEPTION 'BACKUP_KEY_LOCKED' USING ERRCODE = 'P0001';
END IF;
```

  De vacía a un valor: cualquiera (el asistente). Cambiarla o borrarla: solo `kiosco_owner` (en desarrollo, el usuario único es dueño y los tests pueden). `kiosco_app` no es dueño ni tiene `TRIGGER`, así que no puede quitar el trigger.
- **Cambiar la clave después** (pérdida o exposición, ADR 006 6.7.6): `kiosco-admin.ps1 set-backup-key -KeyFile E:\...` como administrador, que escribe la columna con `kiosco_owner`. La API lee la clave **al empezar cada copia** (no hace falta reiniciar) y el resto de 6.7.6 (recifrado, `BACKUP_KEY_CHANGED` antes de `CLAVE-PUBLICA.txt`) no cambia.
- **Carpetas en `settings`** (decisión d): `backup_dir` y `backup_extra_dir` (`varchar(260) NULL`; `NULL` = el valor del `.env`). Validación en el contrato 5.

## 12. Acceso desde otros dispositivos (decisión c)

- **`NETWORK_ACCESS_MODE=settings`** (solo en la PC instalada): manda `settings.network_access_enabled boolean NOT NULL DEFAULT false`. Con `env` (desarrollo, tests, valor por defecto) todo sigue como en ADR 003.
- **Apagado:** la puerta local escucha en `127.0.0.1:<puerto>`; `LOCAL_CIDRS = 127.0.0.1/32,::1/128`; `LOCAL_ALLOWED_HOSTS = 127.0.0.1,::1`. **`localhost` queda afuera a propósito**: es el nombre del modo de ejemplo (sección 13), así las cookies de uno nunca llegan al otro.
- **Encendido:** escucha en `0.0.0.0:<puerto>`; `LOCAL_CIDRS` = loopback + las redes de las placas de red de la PC (`os.networkInterfaces()`) que sean **RFC 1918** (prefijo /16 o más chico) o **ULA** `fc00::/7` (prefijo /48 o más chico), **sin** Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) ni link-local; `LOCAL_ALLOWED_HOSTS` = loopback + las IP de esas placas. Una red más grande que esos prefijos se ignora y se avisa en la pantalla. Se recalcula **cada 60 s** (cambio de IP por DHCP o de WiFi). **Cambio del 2026-12-19 (revisión de `seguridad`, M1):** solo cuentan las redes que el dueño **confirma** al prender el acceso (`settings.network_access_cidrs`); una red que aparece después (una VPN, una placa virtual) queda en `pendingNetworks` y no entra hasta que el dueño la confirme. Al apagar, la lista se borra. `classifyAccess` y `validateHost` dejan de calcular los rangos una sola vez al crear la app y leen el valor vigente.
- **Cambio sin reiniciar:** `PUT /api/settings/network-access` (dueño, **solo desde esta PC**): (1) cierra la escucha actual (las conexiones abiertas terminan; las de otros equipos se cortan al apagar), (2) abre la nueva, (3) si falla, vuelve a la anterior y responde error, (4) guarda en `settings` y audita `NETWORK_ACCESS_CHANGED` en la misma transacción; si eso falla, vuelve a la escucha anterior. Al arrancar, la API lee `settings` y escucha según el valor. El corte entre (1) y (2) dura milisegundos; el lanzador reintenta.
- **Firewall (lo crea el instalador, ya activa):** "Kiosco – tablets y celulares del local": entrada, TCP `<puerto API>`, perfil **Privado**, `RemoteAddress=LocalSubnet`, programa `C:\Program Files\Kiosco\node\node.exe`. Con el acceso apagado no abre nada (la API solo escucha en loopback). Así el botón no necesita permisos de administrador. **Si Windows marcó la red como "Pública", las tablets no entran:** la pantalla lo explica (el instalador no cambia el perfil de la red; pregunta abierta 3).
- La pantalla muestra la dirección para las tablets (`http://<IP>:<puerto>`). La reserva de IP en el router sigue siendo recomendación del manual.

## 13. Datos de ejemplo (decisión e)

- **Base `kiosco_demo`** (dueño `kiosco_demo`), cargada con el seed de ejemplo (productos, ventas, cajas y usuarios de ejemplo). **No** se copia, **no** entra en las copias ni en la prueba mensual.
- **Proceso hijo:** `POST /api/demo/start` (dueño, desde esta PC) arranca `node.exe server.mjs` con un **entorno armado a mano, sin heredar `process.env`** (que tiene las contraseñas reales): `KIOSCO_DEMO=true`, `DATABASE_URL=<DEMO_DATABASE_URL>`, `JWT_SECRET` nuevo al azar en cada arranque, `LOCAL_BIND=127.0.0.1`, `LOCAL_PORT=<DEMO_PORT>` (si está ocupado, otro libre), `LOCAL_CIDRS=127.0.0.1/32,::1/128`, `LOCAL_ALLOWED_HOSTS=localhost`, `NETWORK_ACCESS_MODE=env`, `UPLOADS_DIR=...\demo\uploads`, sin `BACKUP_*` ni `KIOSCO_ENV_FILE`. Devuelve `http://localhost:<puerto>/`; la pantalla lo abre en otra ventana.
- **`KIOSCO_DEMO=true`** (fijo en el código, no configurable): cookie **`kiosco_demo_sid`**; copias apagadas siempre; rutas de primer uso, de ejemplo y de acceso por red responden `404`; `GET /api/setup/status` devuelve `isDemo: true` y las pantallas muestran la franja fija "Estás probando con datos de ejemplo. Nada de lo que hagas acá cambia tus datos reales." El login de ejemplo muestra los usuarios y la contraseña de ejemplo (pregunta abierta 2).
- Se apaga solo a los 60 min sin pedidos, si se cae el proceso padre (canal IPC cerrado) y en la parada ordenada de la API. Uno solo a la vez: un segundo `start` devuelve la misma URL.

## 14. Mensajes para la persona

Cada error dice **qué pasó, si los datos están a salvo y qué hacer**, con **Reintentar** (cuando tiene sentido) y **Guardar informe para soporte**. El código queda en el registro y en el informe, no en pantalla.

| Código | Texto |
|---|---|
| `UAC_DENIED` | Windows no dio permiso para instalar. No se cambió nada en tu PC. Tocá Reintentar y, cuando Windows pregunte, tocá Sí. |
| `WINDOWS_UNSUPPORTED` | Kiosco necesita Windows 10 (versión 1809 o más nueva) u 11, de 64 bits. No se cambió nada en tu PC. |
| `DISK_SPACE` | Falta espacio en el disco C: (hacen falta N GB libres). No se cambió nada. Liberá espacio y tocá Reintentar. |
| `MANUAL_INSTALL_FOUND` | Esta PC tiene una instalación de Kiosco hecha a mano. Para cuidar esos datos, el instalador no sigue y no cambió nada. Llamá a soporte. |
| `FOLDER_NOT_SAFE` | Encontramos una carpeta de Kiosco que no creó este instalador. Por seguridad no seguimos. No se cambió nada. Llamá a soporte. |
| `NO_FREE_PORT` | Otro programa está usando lo que Kiosco necesita para atender. Tus datos no se tocaron. Cerrá los demás programas y tocá Reintentar. |
| `DB_INIT_FAILED` | No pudimos preparar la base de datos. Todavía no había datos tuyos. Tocá Reintentar; si vuelve a pasar, guardá el informe y llamá a soporte. |
| `START_FAILED` | Kiosco quedó instalado pero no arrancó. Tus datos están a salvo. Tocá Reintentar. |
| `INTERRUPTED` | La instalación anterior quedó a medias (por ejemplo, se apagó la PC). Tus datos están a salvo. Tocá Continuar para terminarla. |
| `DATA_WITHOUT_SECRETS` | Encontramos datos de una instalación anterior, pero falta su configuración. No tocamos nada. Llamá a soporte. |
| `DOWNGRADE` | Ya tenés una versión más nueva de Kiosco (X). No hace falta instalar esta. |
| `UPDATE_ROLLED_BACK` | No se pudo actualizar. Volvimos a la versión anterior y tus datos quedaron como estaban antes de empezar. Podés seguir trabajando. |
| `UPDATE_ROLLBACK_FAILED` | No se pudo actualizar ni volver a la versión anterior. Tus datos están guardados en una copia hecha antes de empezar. No borres nada y llamá a soporte. |
| `LAUNCH_TIMEOUT` | Kiosco no está respondiendo. Tus datos están guardados. Tocá Reparar: tarda uno o dos minutos. |
| `REPAIR_FAILED` | No pudimos arreglarlo solos. Tus datos no se tocaron. Guardá el informe y mandáselo a soporte. |

## 15. Verificación en Windows (se suma a ADR 006 10)

| Qué | Criterio |
|---|---|
| Instalación limpia (VM Windows 10 22H2 y 11, sin internet, usuario estándar + contraseña de admin) | ≤ 5 clics, < 5 min, `health` ok, accesos directos, asistente aparece. |
| Convivencia | Con un PostgreSQL de EDB en 5432 y un Node en el `PATH` ya instalados: siguen andando igual, sus reglas de firewall siguen. |
| Puertos ocupados | Con 3700 y 5491 ocupados: elige otros y el lanzador abre. |
| Cuentas y permisos | `sc.exe qc` de los dos servicios con su `NT SERVICE\...`; `icacls` exactamente como la sección 2; el usuario diario no abre `config`, `secretos`, `db`, `backup-tmp`. |
| Secretos fuera de la consola | Buscar cada contraseña de `secretos.json` en `logs`, `db\log`, el registro del instalador y el historial de PowerShell: no aparece. |
| Carpeta okupada | Crear `C:\ProgramData\Kiosco` como usuario estándar (con un junction adentro) antes de instalar → `FOLDER_NOT_SAFE`, sin escribir nada. |
| Actualizar | Con datos: sube de versión sin preguntas. Con una migración que falla a propósito: `UPDATE_ROLLED_BACK`, la versión anterior abre con los mismos datos. |
| Desinstalar y reinstalar | Datos conservados; reinstalar los usa sin asistente. |
| Reparar | Detener `kiosco-api` a mano y abrir Kiosco → Reparar → abre. Como usuario estándar se puede ejecutar la tarea pero no modificarla (`schtasks /change` falla). |
| Clave en primer uso | Después del paso 3, buscar la clave privada en `C:` (perfil, `%TEMP%`, `ProgramData`, cola de impresión después de imprimir): no aparece (la cola de impresión: anotar qué pasa). |
| Trigger | Con `kiosco_app`, `UPDATE settings SET backup_age_recipient = ...` sobre una ya puesta → `BACKUP_KEY_LOCKED`; con `kiosco_owner`, anda. |
| Acceso por red | Apagado: una tablet no entra (no hay escucha). Encendido desde la PC: entra sin reiniciar; apagado otra vez: se corta. `PUT` desde la tablet → `403 THIS_PC_ONLY`. |
| Ejemplo | Abre en `localhost`, franja visible, una venta de ejemplo no aparece en la base real; la cookie de `127.0.0.1` no se manda al ejemplo. |
| Informe | Sin contraseñas, sin `AGE-SECRET-KEY`, sin `JWT_SECRET` (buscar con `Select-String`). |

## 16. Quién hace qué

| Tarea | Quién |
|---|---|
| `KIOSCO_ENV_FILE`, `NETWORK_ACCESS_MODE`, escucha que cambia sin reiniciar, rangos dinámicos, rutas de `primer-uso.md`, modo de ejemplo, lectura de carpetas/clave desde `settings`, comandos compilados a `.mjs`, `db-setup.mjs` | `backend` |
| Columnas de `settings`, trigger, rol y base `kiosco_demo`, seed de ejemplo separado y compilable | `base-datos` |
| Script de Inno, `reparar.ps1`, `informe.ps1`, `kiosco-admin.ps1`, lanzador C#, CI Windows con SHA-256 | `backend` (con `seguridad`) |
| Asistente de 3 pasos, pantalla de la clave, franja de ejemplo, Configuración → acceso por red, pantallas de error (con `/impeccable`) | `frontend` |
| Tests de rutas, trigger, redacción del informe; tabla de la sección 15 en VM | `qa` |
| Manual de instalación nuevo (reemplaza la guía de consola), `modelo-datos.md` 2.x (`settings`) | `documentacion`, `arquitecto` |

## Para seguridad

1. **Carpetas "okupadas":** cualquier usuario estándar puede crear carpetas en `C:\ProgramData` y en `C:\`. Si alguien crea `C:\ProgramData\Kiosco` o `C:\KioscoCopias` antes de instalar (con un junction adentro), el instalador elevado podría escribir los secretos donde ese usuario los lee. El diseño frena (`FOLDER_NOT_SAFE`); revisar que el control (dueño, permisos, enlaces en **todo** el árbol) se haga antes de escribir nada y también en Reparar.
2. **Tarea SYSTEM ejecutable por Usuarios:** es una superficie de elevación. Reglas: sin parámetros; scripts solo en `Program Files` (solo admins escriben); solo lee archivos que escriben admins/SYSTEM (`kiosco.env`, `instalacion.json`); **nunca aplica permisos ni escribe en rutas que vengan de la base o de carpetas que el servicio o el usuario puedan escribir** (si no, una API comprometida podría poner `backup_dir = C:\Windows\System32` y hacer que SYSTEM le dé permisos ahí). Por eso los permisos de copias solo se aplican a `C:\KioscoCopias`. Riesgo aceptado: cualquiera en la PC puede reiniciar el sistema (máximo 6 veces por hora).
3. **Ventana del primer uso:** mientras no hay dueño, cualquier persona **en la PC** puede crearlo. Con el acceso por red apagado, nadie de afuera llega. "Desde esta PC" incluye cualquier programa que corra en la PC con el usuario diario.
4. **Clave privada en el navegador:** pasa por la memoria de la API y de Edge (no se puede borrar de forma garantizada; mismo riesgo aceptado que ADR 006 6.7.9). Imprimir deja un archivo temporal en la cola de impresión; "Microsoft Print to PDF" o el selector de archivos pueden terminar en `C:`. Revisar los avisos de la pantalla y decidir si alcanza.
5. **Contraseñas guardadas en la PC (decisión a):** quien sea administrador de Windows las lee (igual que hoy lee el `.env` y la base: ADR 006 3.3). Ya no hay papel con las de `postgres`/`kiosco_owner`: si se pierde la PC, se restaura en una instalación nueva con la clave de las copias (el dump va sin dueños ni permisos).
6. **Dump en claro al actualizar:** `actualizacion\kiosco.dump` (solo admins/SYSTEM, fuera de Drive) **se borra apenas la actualización sale bien** (decisión del Orquestador); solo queda si la vuelta atrás falló, para soporte.
7. **Puerto "robado":** un programa del usuario diario podría escuchar en `127.0.0.1:<puerto>` antes que la API (por ejemplo, si la API está caída) y mostrar una página falsa de login. Se recomienda que el lanzador verifique que el dueño del puerto es nuestro `node.exe`.
8. **Trigger de la clave:** depende de `current_user` (función `SECURITY INVOKER`) y de que `kiosco_app` nunca sea dueño de `settings` ni tenga `TRIGGER` (`grants.sql` no lo da). Probarlo.
9. **Proceso de ejemplo:** entorno explícito (nunca hereda `process.env`), rol sin `CONNECT` a `kiosco`, otro `JWT_SECRET`, otra cookie, otro host. Revisar que `localhost` no esté en los hosts de la app real con `NETWORK_ACCESS_MODE=settings`.
10. **Binarios sin firma** (instalador, lanzador, `age`, WinSW): solo los ata el SHA-256 de CI. Pregunta abierta 1.

## Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Seguir con scripts de PowerShell y manual (ADR 006 8; ADR 006 descartaba un instalador propio) | El dueño pidió que instale el kiosquero solo. |
| Instalador EDB de PostgreSQL dentro del nuestro | Registra `postgresql-x64-16` en 5432 y choca con otra instalación; pide datos en pantallas propias. |
| MSI (WiX) | Más trabajo y más difícil de leer que un script de Inno para lo mismo. |
| Contraseñas de la base en papel (ADR 006) | Al actualizar habría que volver a pedirlas (decisión a). |
| Clave de copias generada por el instalador | El instalador no tiene dónde mostrarla bien ni a quién; el asistente sí (decisión b). |
| La API siempre en `0.0.0.0` y filtrar solo por `LOCAL_CIDRS` | El dueño quiere que, apagado, no haya nada escuchando hacia la red. |
| Datos de ejemplo en la misma base con una marca | Se podrían mezclar con los reales (decisión e). |

## Consecuencias

**A favor:** instalación y actualización sin consola ni preguntas; convive con otros PostgreSQL y Node; los datos sobreviven a desinstalar; Reparar resuelve lo común sin soporte; la clave de copias nace con el dueño delante; apagado por defecto, nadie de la red llega a la PC.

**En contra / cuidados:** mucho más código propio de instalación (Inno, PowerShell, C#, CI en Windows) que solo se prueba en una VM; un `.exe` más grande (~250–300 MB); una tarea SYSTEM que hay que mantener cerrada; PostgreSQL 17 necesitará otro ADR.

## Preguntas abiertas (para el Orquestador / dueño)

1. **Firma de código:** ¿se compra un certificado (costo anual) para firmar `KioscoSetup.exe` y `Kiosco.exe`? Sin firma, Windows muestra "Editor desconocido" y, si se descarga de internet, SmartScreen agrega clics. Recomendación: entregar en pendrive y firmar cuando se pueda.
2. **Usuarios de ejemplo:** ¿está bien que el login del modo de ejemplo muestre los usuarios y una contraseña fija de ejemplo (solo se puede entrar desde la propia PC y es otra base)?
3. **Red "Pública":** si Windows marcó el WiFi como "Pública", las tablets no entran. ¿Se deja como explicación en pantalla (recomendado) o el instalador cambia el perfil de la red?
4. **Ejemplo antes del primer uso:** hoy solo el dueño lo abre (decisión e). ¿Se ofrece también en el asistente, antes de crear al dueño?
