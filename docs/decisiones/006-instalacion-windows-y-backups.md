# ADR 006 — Instalación en la PC Windows, servicio, base de datos y copias de seguridad

- **Estado:** propuesto (etapa 8; lo revisa `seguridad` al cerrar la etapa). Las preguntas del dueño de esta etapa (H-82 a H-86, `requisitos.md` 7.12) quedaron resueltas el 2026-12-06 y no cambian este ADR; los datos que hay que pedirle al cliente están en la sección 13.
- **Cambio del 2026-12-10 (decisiones del dueño tras la revisión de `seguridad`):** los empleados usan **la misma sesión de Windows** donde corre Google Drive (el hallazgo A1 de `seguridad` queda en **Alto**) y el dueño decidió **cifrar las copias**. Se diseña en la **sección 6.7** (cifrado de clave pública con `age`) y cambia las secciones 1, 3.3, 4, 6.1, 6.3, 6.5, 6.6, 7, 8, 10, 11 y 13. Las dos preguntas que salieron del diseño las resolvió el dueño el mismo día: **H-87 a)** (aviso al dueño si pasaron más de 31 días sin una prueba que salió bien, o si la última falló) y **H-88 b)** (la segunda copia de la clave se prueba cada 6 meses). También decidió el menú **"Sistema"** (Copias, Auditoría, Usuarios y Configuración).
- **Fecha:** 2026-12-06 (cifrado: 2026-12-10)
- **Etapa:** 8 (Instalación). Número reservado desde la etapa 1 (el plan decía "ADR 005", pero el 005 se usó para los adjuntos).
- **Origen:** NF-01, NF-02, NF-03, NF-04, NF-12, NF-13, NF-18; PA-35, PA-36 (respuestas del cliente en `relevamiento.md`); H-18 b (retención); plan etapa 8 (tareas, tests, "Seguridad revisa en especial" y toda la deuda anotada: usuario de base separado, servicio en cuenta aparte, `npm audit`, `UPLOADS_DIR` en las copias, triggers, worker de bcrypt B1/B2, extensiones en Windows, medir reportes en la PC real).
- **Relacionado:** ADR 001 (un solo proceso sirve API y pantallas, un solo `.env`), ADR 003 (puertas, `LOCAL_CIDRS`, firewall, "vende sin internet"), ADR 004 (worker de bcrypt), ADR 005 (adjuntos en disco), ADR 007 (vista previa con huella, que reusa la importación), ADR 008 (Excel). Contratos: `docs/api/copias-y-auditoria.md` y `docs/api/importacion-productos.md`.

## Contexto

- El sistema corre en **una PC con Windows de 8 GB**, sin UPS, que **se apaga al cerrar el kiosco** y se prende al abrir (PA-36). Se vende **sin internet** (NF-02, NF-17).
- PostgreSQL va **instalado directo en Windows** (sin Docker) y la API como **servicio que arranca solo** (NF-01). Tablets y celulares entran por el WiFi del personal (NF-03).
- Las copias van a una **carpeta local que sube Google Drive para escritorio**, sin API de Google ni claves (PA-35): al cerrar cada caja y al arrancar si la última tiene más de 12 h (NF-04). Retención **H-18 b**: todas las de los últimos 7 días y una por día hasta 30 días.
- Quedó deuda de seguridad para esta etapa: un usuario de base sin permiso para borrar la auditoría, el servicio en una cuenta sin permisos de administrador, los adjuntos en las copias y una segunda barrera en la base para la caja.
- Lo instala el desarrollador (o quien siga el manual), no el personal del kiosco. El manual lo escribe `documentacion` a partir de este ADR.

## Decisión (resumen)

1. **PostgreSQL 16** (misma versión mayor que desarrollo y CI) con el instalador oficial para Windows, escuchando **solo en la PC**, con **tres usuarios de base**: dueño de las tablas (migraciones), aplicación (sin poder borrar ni editar la auditoría) y copias (solo lectura).
2. **Node 24 LTS** con el instalador oficial (`.msi`).
3. La API corre como **servicio de Windows con WinSW**, en una **cuenta local aparte sin permisos de administrador** (`kiosco-svc`), con inicio automático, reinicio si se cae y dependencia del servicio de PostgreSQL.
4. **Un solo puerto local** (ADR 001): la API sirve las pantallas compiladas. Firewall de Windows abierto solo para la subred del WiFi del local.
5. **Copias:** `pg_dump` (formato comprimido) en un archivo por copia, escrito en una carpeta temporal **fuera** de la carpeta que sube Drive y movido al final; los adjuntos van en un **espejo incremental** (cada archivo se copia una sola vez). Retención H-18 b con protecciones contra relojes mal puestos.
6. **Restaurar** es un procedimiento de consola en la PC (nunca desde la web).
7. **Importación de Excel:** plantilla `.xlsx` fija generada por la API; lectura con `read-excel-file` en un hilo aparte con límites (contrato: `importacion-productos.md`).
8. La deuda técnica queda repartida en la sección 11 (quién hace qué).
9. **Copias cifradas** (decisión del dueño, 2026-12-10): todo lo que llega a la carpeta de Drive y al pendrive va cifrado con **`age` 1.3.2** y una clave **pública** post-cuántica; la PC **no puede abrir** sus propias copias. La clave **privada** la guarda el dueño **fuera de la PC, en dos lugares**. Si falta la clave pública, **no se hacen copias** (nunca se guardan sin cifrar) y la pantalla avisa. **Prueba de restauración cada mes** con un comando. Sección 6.7.

---

## 1. Qué se instala y dónde

| Pieza | Versión | De dónde | Notas |
|---|---|---|---|
| Windows | 10 u 11 de 64 bits, actualizado | — | Región "Español (Argentina)" (para que el Excel se vea `1.234,56`, ADR 008 punto 4) y zona horaria **(UTC-03:00) Buenos Aires**. |
| PostgreSQL | **16.x** (la última 16) | Instalador oficial de EDB para Windows (enlazado desde postgresql.org) | Trae `pg_dump`, `pg_restore`, `psql` y las extensiones `unaccent` y `pg_trgm` (contrib). Soporte de la 16 hasta noviembre de 2028. |
| Node.js | **24.x LTS** (como `.nvmrc`) | Instalador `.msi` oficial de nodejs.org | Sin "Tools for native modules": no hace falta compilar nada (`bcryptjs` es JavaScript puro, ADR 001). |
| WinSW | **2.12.0** (`WinSW.NET461.exe`, renombrado `kiosco-api.exe`) | Releases oficiales del proyecto WinSW en GitHub | Windows 10/11 ya traen .NET Framework 4.8. Se verifica el SHA-256 del archivo descargado. |
| Google Drive para escritorio | La vigente | Google | Con la cuenta que indique el cliente (sección 13), con verificación en dos pasos. |
| `age` (cifrado de las copias, 6.7) | **1.3.2** (`age-v1.3.2-windows-amd64.zip`: `age.exe`, `age-keygen.exe`, `age-inspect.exe`) | Releases oficiales del proyecto `age` (FiloSottile/age) en GitHub | Tres `.exe` sueltos, sin instalador ni dependencias. Se descomprime en `C:\kiosco\tools\age`, se le quita la marca de "descargado de internet" (`Unblock-File`) y se verifica el **SHA-256 del `.zip`** contra el valor anotado en el script de instalación (lo fija `backend` al elegir la versión, igual que con WinSW, comprobándolo con la prueba Sigsum que el proyecto publica para sus binarios). No se actualiza sola: cambiar de versión es un cambio revisado (las copias de 1.3.2 se abren con cualquier `age` 1.3 o más nuevo). |
| Código del sistema | Una versión etiquetada (`vX.Y.Z`) | `.zip` del repositorio | Se instala con `npm ci` y `npm run build` (hace falta internet solo al instalar o actualizar). |

### 1.1 Carpetas

```text
C:\kiosco\
  app\                  código de la versión instalada (zip descomprimido, npm ci, npm run build)
    .env                configuración real (permisos restringidos, sección 4)
  app-anterior\         la versión anterior, para volver atrás en una actualización (sección 9)
  data\
    uploads\            UPLOADS_DIR: adjuntos de compras (ADR 005)
    backup-tmp\         BACKUP_TMP_DIR: copias a medio escribir; el .dump en claro vive acá unos segundos (NO la sube Drive)
    restaurar\          descifrado para restaurar o para la prueba mensual (solo administradores; se vacía al terminar)
    logs\               registro del servicio (WinSW, rotación por tamaño)
  tools\winsw\          kiosco-api.exe (WinSW) y kiosco-api.xml (su configuración)
  tools\age\            age.exe, age-keygen.exe, age-inspect.exe (AGE_BIN_DIR, 6.7)
C:\KioscoCopias\        BACKUP_DIR: la carpeta que sube Google Drive para escritorio (todo cifrado)
  CLAVE-PUBLICA.txt     la clave pública con la que está cifrado el espejo (la escribe el servicio, 6.7.6)
  bases\                un archivo .dump.age por copia
  adjuntos\             espejo cifrado de UPLOADS_DIR (cada archivo una sola vez, como <nombre>.age)
  adjuntos-borrados\    adjuntos borrados en el sistema, por fecha (se van a los 30 días)
```

- `BACKUP_TMP_DIR` tiene que estar **en la misma unidad** que `BACKUP_DIR` (por ejemplo, las dos en `C:`): así el paso final es un renombre instantáneo y Drive nunca ve un archivo a medias. La API lo verifica al arrancar (sección 6.6).
- En Google Drive para escritorio se agrega `C:\KioscoCopias` como **carpeta de la computadora a respaldar** ("Mi computadora", no "Mi unidad"): Drive la sube cuando hay internet y no hace falta que la carpeta esté dentro de "Mi unidad".
- **Por qué fuera de `C:\kiosco\app`:** al actualizar se reemplaza `app\` entera sin tocar datos, adjuntos ni copias.

## 2. PostgreSQL en Windows

### 2.1 Instalación

- Instalador EDB 16.x, componentes: servidor y herramientas de línea de comandos (pgAdmin y Stack Builder no hacen falta). Servicio `postgresql-x64-16` con inicio **Automático**.
- Contraseña del superusuario `postgres`: larga y al azar, **la guarda el dueño del kiosco fuera de la PC** (gestor de contraseñas o sobre cerrado). Solo se usa para instalar, restaurar y emergencias.
- Puerto 5432 (por defecto). El instalador puede abrir el firewall para 5432: **se borra esa regla** (nadie de afuera de la PC le habla a la base).

### 2.2 Configuración (`postgresql.conf` y `pg_hba.conf`)

| Parámetro | Valor | Por qué |
|---|---|---|
| `listen_addresses` | `'localhost'` | La base solo escucha en la propia PC (ADR 003 punto 12). |
| `password_encryption` | `scram-sha-256` | El método seguro por defecto. |
| `fsync`, `full_page_writes`, `synchronous_commit` | `on` (los de fábrica; **no se tocan**) | NF-18: después de un corte de luz PostgreSQL se recupera solo con su registro de cambios. |
| `shared_buffers` | `512MB` | 8 GB de RAM compartidos con Windows, Node y el navegador. |
| `effective_cache_size` | `2GB` | Orienta al planificador; no reserva memoria. |
| `work_mem` | `16MB` | Reportes de un año sin pasar a disco (ADR 008). |
| `maintenance_work_mem` | `128MB` | Índices y `VACUUM`. |
| `max_connections` | `30` | Pool de la API (10) + copias + consola; menos conexiones, menos memoria. |
| `timezone` | `'America/Argentina/Buenos_Aires'` | Solo para leer la base a mano; la API no depende de esto (ADR 002). |
| `log_min_duration_statement` | `2000` | Deja en el log de PostgreSQL las consultas de más de 2 s (para medir en la PC real). |

`pg_hba.conf`: **solo** estas líneas activas (se borran las demás):

```text
# TYPE  DATABASE  USER  ADDRESS        METHOD
local   all       all                  scram-sha-256
host    all       all   127.0.0.1/32   scram-sha-256
host    all       all   ::1/128        scram-sha-256
```

Nunca `trust`. Los valores de memoria se ajustan si la medición en la PC real (sección 10) lo pide.

### 2.3 Base y usuarios de base (deuda de seguridad de la etapa 1)

Tres usuarios de base, cada uno con lo mínimo:

| Usuario | Para qué | Puede | No puede | Dónde está su contraseña |
|---|---|---|---|---|
| `kiosco_owner` | **Dueño** de la base y de todas las tablas. Corre las migraciones (`prisma migrate deploy`) y el script de permisos. | Todo sobre la base del kiosco. **No** es superusuario. | Nada fuera de su base. | **No** está en el `.env` del servicio. La pide el script de actualización por consola (sección 9). La guarda el dueño junto con la de `postgres`. |
| `kiosco_app` | La **aplicación** (`DATABASE_URL`). | `SELECT`, `INSERT`, `UPDATE` en todas las tablas; `DELETE` **solo** en las tablas donde el código borra filas (hoy `sessions`; `base-datos` confirma la lista buscando `delete`/`deleteMany` en `apps/api/src`); `USAGE`/`SELECT` en las secuencias. En **`audit_logs`: solo `SELECT` e `INSERT`**. | `UPDATE`/`DELETE`/`TRUNCATE` en `audit_logs`; `TRUNCATE` en cualquier tabla; crear, cambiar o borrar tablas (`CREATE` en el esquema); `REFERENCES`, `TRIGGER`. | En el `.env` (lectura solo para el servicio y Administradores, sección 4). |
| `kiosco_backup` | Las **copias** (`BACKUP_DATABASE_URL`). | Leer todo: miembro de `pg_read_all_data` (PostgreSQL 14+). | Escribir cualquier cosa. | En el `.env`. |

- La base se crea con `ENCODING 'UTF8'`, `TEMPLATE template0`, dueña `kiosco_owner`, y con una configuración regional en español (`'es-AR'` o `'Spanish_Argentina.1252'`; en Windows PostgreSQL acepta UTF-8 con cualquier configuración regional). **Verificación obligatoria al instalar:** `SELECT lower('ÁÉÑ')` tiene que dar `áéñ` (los índices únicos de nombres usan `lower`, `modelo-datos.md` 2.4).
- `REVOKE CREATE ON SCHEMA public FROM PUBLIC` y `REVOKE ALL ON DATABASE kiosco FROM PUBLIC`; `GRANT CONNECT` solo a los tres usuarios.
- Los permisos se aplican con un script **repetible** (`apps/api/prisma/sql/grants.sql`, `npm run db:grants`) que se corre **después de cada migración** con `kiosco_owner`: `GRANT ... ON ALL TABLES/SEQUENCES`, el `REVOKE` de `audit_logs` y el `DELETE` de la lista. Además, `ALTER DEFAULT PRIVILEGES FOR ROLE kiosco_owner` para que una tabla nueva ya nazca con `SELECT, INSERT, UPDATE` para `kiosco_app`.
- **Por qué no se hace dentro de las migraciones:** en desarrollo y en CI hay un solo usuario (`kiosco`) y los usuarios de base no existen; una migración con `GRANT ... TO kiosco_app` fallaría. El script aparte se corre solo en la PC del kiosco (y qa lo prueba en una base de test donde crea los usuarios, sección 12).
- **Migraciones con otro usuario:** `prisma.config.ts` suma `PRISMA_TARGET=migrate`, que toma la URL de `MIGRATION_DATABASE_URL` (como ya hace `PRISMA_TARGET=test` con `DATABASE_URL_TEST`). Esa variable **no** va en el `.env`: la arma el script de actualización en la consola con la contraseña que se escribe en ese momento. En desarrollo no cambia nada.
- **Extensiones:** `unaccent` y `pg_trgm` ya se crean en la migración de la etapa 2. Desde PostgreSQL 13 las dos son "confiables": las puede crear el dueño de la base sin ser superusuario. Verificación al instalar: `SELECT name FROM pg_available_extensions WHERE name IN ('unaccent','pg_trgm')` devuelve las dos, y después de migrar, `SELECT unaccent('Café')` da `Cafe`.

**Pros:** si alguien tomara control del proceso de Node, no podría borrar ni editar la auditoría, ni borrar tablas; las copias no pueden escribir nada. **Contras:** un script más en cada actualización y una contraseña más que guardar. **Descartado:** un solo usuario dueño para todo (lo que hay en desarrollo): no cumple la deuda de la etapa 1.

## 3. La API como servicio de Windows

### 3.1 Opciones

| Opción | A favor | En contra |
|---|---|---|
| **WinSW 2.12** (elegida) | Un `.exe` y un **archivo XML de configuración que se guarda en el repo** (`deploy/windows/kiosco-api.xml`): se revisa, se compara y se reinstala igual. Cuenta de servicio con `allowservicelogon` (le da el permiso "Iniciar sesión como servicio" solo), reinicio ante fallas (`onfailure`), dependencia de PostgreSQL (`depend`), variables de entorno, registro con rotación por tamaño, tiempo de parada. Licencia MIT. | La 3.x sigue en "alpha" (se usa la 2.12, estable). Necesita .NET Framework 4.6.1+ (viene en Windows 10/11). |
| NSSM 2.24 | Muy usado, simple; también da el permiso de servicio a la cuenta. | Sin versiones estables nuevas desde 2014 (una prerelease de 2017); la configuración queda en el registro de Windows (no se versiona); algunos antivirus lo marcan. |
| `node-windows` | Se instala con npm. | Sigue en beta (1.0.0-beta.8, 2024); por dentro usa WinSW igual; agrega una dependencia de npm que corre con permisos de administrador al instalar. |
| Programador de tareas ("al iniciar") | Viene con Windows. | No reinicia bien si el proceso se cae, no maneja la parada ni el registro. |
| PM2 | Conocido en Node. | En Windows no es un servicio real (depende de que alguien inicie sesión). |

**Recomendación: WinSW**, porque la configuración del servicio queda escrita en el repo y la puede revisar `seguridad`, sin dependencias de npm nuevas.

### 3.2 Configuración (`deploy/windows/kiosco-api.xml`, la escribe `backend`)

- `id` `kiosco-api`, nombre visible "Kiosco – Sistema de gestión".
- `executable`: ruta absoluta a `C:\Program Files\nodejs\node.exe`; `arguments`: `C:\kiosco\app\apps\api\dist\server.mjs`; `workingdirectory`: `C:\kiosco\app`.
- `env NODE_ENV=production` (el resto sale del `.env`, ADR 001 punto 5).
- `startmode Automatic` (inicio automático; **no** "retrasado": el kiosco quiere vender apenas prende) y `depend postgresql-x64-16`.
- `onfailure action="restart" delay="10 sec"` (dos veces) y `resetfailure 1 hour`.
- `stoptimeout 15 sec`: WinSW manda Ctrl+C; la API deja de aceptar pedidos, espera los que están en curso, corta una copia en curso (su temporal se borra al arrancar) y cierra la base (sección 11, tarea de `backend`).
- `log mode="roll-by-size"` en `C:\kiosco\data\logs` (10 MB × 8 archivos). El registro de `pino` **nunca** incluye contraseñas, cookies ni el contenido del `.env`.
- `serviceaccount`: la cuenta `.\kiosco-svc` con `allowservicelogon true`. La contraseña se escribe al instalar el servicio (no queda en el XML del repo: el XML del repo la deja vacía y el script de instalación la pide).

### 3.3 Cuenta del servicio (deuda de seguridad de la etapa 1)

- Usuario local `kiosco-svc`, **usuario estándar** (no Administrador), contraseña larga al azar que no hace falta recordar (si se pierde, se cambia y se reinstala el servicio). Sin carpeta de usuario en uso, no se usa para entrar a Windows.
- Si la edición de Windows lo permite (Pro), además "Denegar inicio de sesión local" para esa cuenta. En Home no está la herramienta: alcanza con no dar la contraseña a nadie.
- **Permisos de carpetas** (se aplican con `icacls` en el script de instalación, quitando la herencia):

| Carpeta o archivo | Administradores y SYSTEM | `kiosco-svc` | Usuario de Windows del kiosco |
|---|---|---|---|
| `C:\kiosco\app` | Control total | Lectura y ejecución | Sin acceso |
| `C:\kiosco\app\.env` | Control total | **Solo lectura** | **Sin acceso** |
| `C:\kiosco\data\uploads`, `backup-tmp`, `logs` | Control total | Modificar | Sin acceso |
| `C:\kiosco\data\restaurar` | Control total | **Sin acceso** | Sin acceso |
| `C:\kiosco\tools` (WinSW y `age`) | Control total | **Lectura y ejecución** (nunca escritura) | Sin acceso |
| `C:\KioscoCopias` | Control total | Modificar | **Lectura** (Google Drive para escritorio corre con el usuario de Windows y tiene que poder leerla; desde el 2026-12-10 solo hay archivos cifrados, 6.7) |

- **`backup-tmp`** es la única carpeta donde la copia de la base está **en claro**, unos segundos (6.7.8). Por eso el usuario de Windows del kiosco no tiene ningún acceso.
- **`tools`** no la puede modificar nadie más que un administrador: si alguien pudiera reemplazar `age.exe` por otro programa, ese programa recibiría la copia en claro. Lo mismo vale para `C:\Program Files\PostgreSQL\16\bin` (de fábrica, solo administradores).
- **El usuario de Windows de todos los días tiene que ser un usuario estándar (no Administrador).** Antes era una recomendación; desde el 2026-12-10 es **condición para que el cifrado sirva**: los empleados usan esa misma sesión (decisión del dueño, hallazgo A1), y un administrador puede leer el `.env` (con las contraseñas de la base), la carpeta `backup-tmp` y la base entera, con o sin cifrado. La cuenta de administrador queda para instalar, actualizar, restaurar y la prueba mensual, con su contraseña fuera del alcance de los empleados (sección 13, dato 16). Si el cliente no lo acepta, el riesgo A1 sigue en **Alto** aunque las copias estén cifradas, y hay que decírselo por escrito.

## 4. Configuración (`.env`) en la PC del kiosco

Un solo `.env` en `C:\kiosco\app\.env` (ADR 001 punto 5), con los permisos de la tabla anterior. Variables nuevas de esta etapa (`backend` las agrega a `config.ts` y a `.env.example`, con la misma validación al arrancar):

| Variable | Valor en el kiosco | Validación | Para qué |
|---|---|---|---|
| `DATABASE_URL` | `postgresql://kiosco_app:<clave>@127.0.0.1:5432/kiosco?schema=public` | (ya existe) | La aplicación, con el usuario sin permisos de borrar auditoría. |
| `BACKUP_DATABASE_URL` | `postgresql://kiosco_backup:<clave>@127.0.0.1:5432/kiosco` | Obligatoria si hay `BACKUP_DIR`; host `127.0.0.1`, `localhost` o `::1` | `pg_dump` con el usuario de solo lectura. La contraseña se le pasa a `pg_dump` por variable de entorno del proceso hijo (`PGPASSWORD`), **nunca** en la línea de comandos. |
| `PG_BIN_DIR` | `C:\Program Files\PostgreSQL\16\bin` | Si está, tiene que contener `pg_dump(.exe)` y `pg_restore(.exe)`. Vacía = se buscan en el `PATH` (desarrollo). | Dónde están las herramientas de PostgreSQL. |
| `BACKUP_DIR` | `C:\KioscoCopias` | Absoluta; se crea si no existe; se prueba escribir. | Carpeta que sube Drive. **Vacía = copias apagadas** (desarrollo y tests). |
| `BACKUP_TMP_DIR` | `C:\kiosco\data\backup-tmp` | Obligatoria con `BACKUP_DIR`; **misma unidad**; no puede estar dentro de `BACKUP_DIR`. | Donde se escribe la copia antes de moverla. |
| `BACKUP_EXTRA_DIR` | (vacía, o la letra del pendrive, ej. `E:\KioscoCopias`) | Opcional. | Segunda copia (NF-04). Si no está conectado, la copia principal igual se hace. |
| `BACKUP_MAX_AGE_HOURS` | `12` | Entero de 1 a 72. | NF-04: si la última copia tiene más de esto, se hace una al arrancar (y en el control periódico, 6.2). |
| `BACKUP_AGE_RECIPIENT` | `age1pq1…` (una línea de unos 2.000 caracteres; la escribe `set-backup-key.ps1`, 6.7.5) | **Obligatoria si hay `BACKUP_DIR`.** Tiene que empezar con `age1pq1` (clave pública post-cuántica). Si empieza con `AGE-SECRET-KEY-` es la **privada** pegada por error: se rechaza (6.7.7). Al arrancar, `age` cifra un texto de prueba con ella. | Clave **pública** con la que se cifra todo lo que va a `BACKUP_DIR` y `BACKUP_EXTRA_DIR` (6.7). Sirve para cifrar, **no** para abrir. |
| `AGE_BIN_DIR` | `C:\kiosco\tools\age` | Si está, tiene que contener `age(.exe)` y `age-inspect(.exe)`. Vacía = se buscan en el `PATH` (desarrollo y CI). | Dónde está `age` (como `PG_BIN_DIR`). |

- **Se elimina `BACKUP_KEEP`** (`modelo-datos.md` 6 lo tenía en 30 mientras H-18 estaba pendiente): H-18 b quedó como una regla fija (7 y 30 días), que va como constantes en el código, con su test. Si el dueño algún día quiere otros números, se cambian ahí.
- **Las copias no frenan el arranque:** si la configuración de copias está mal (falta `pg_dump` o `age`, falta la clave pública, la carpeta no se puede escribir, distinta unidad), la API **arranca igual** y la pantalla muestra "Copias de seguridad sin configurar o con error" a encargado y dueño (`copias-y-auditoria.md` 2). Es a propósito distinto del criterio "falla cerrada" del ADR 003: un error de copias no puede dejar al kiosco sin vender (NF-17); un error de red o de claves sí, porque abriría de más.
- Valores de la red que se cargan al instalar (ADR 003 punto 11): `LOCAL_CIDRS` con la subred del WiFi (ej. `127.0.0.1/32,::1/128,192.168.1.0/24`) y `LOCAL_ALLOWED_HOSTS` con la IP fija de la PC. `JWT_SECRET` nuevo, generado en la PC. `UPLOADS_DIR=C:\kiosco\data\uploads`. `BCRYPT_COST` según la medición (sección 10).

## 5. Red: un solo puerto y firewall

- La API sirve `/api` y las pantallas compiladas (`apps/web/dist`) en el mismo puerto (ADR 001 punto 4). `backend` verifica que en producción la API encuentra `apps/web/dist` y devuelve `index.html` para las rutas de las pantallas (si no está compilada, no arranca con un mensaje claro).
- **Reserva de IP** para la PC en el router (DHCP), así las tablets siempre entran a la misma dirección (ADR 003 punto 9).
- **Firewall de Windows:** una sola regla de entrada nueva: TCP `LOCAL_PORT` (3000), perfil **Privado**, **dirección remota = la subred del WiFi** (la misma de `LOCAL_CIDRS`). La red WiFi del local tiene que estar marcada como "Privada" en Windows. Ninguna regla para 5432 (PostgreSQL) ni para 3001 (puerta remota, solo escucha en la propia PC).
- Sin puertos abiertos en el router (ADR 003 punto 12); la etapa 9 suma Tailscale.

## 6. Copias de seguridad

### 6.1 Qué tiene cada copia

| Parte | Cómo | Por qué |
|---|---|---|
| **Base** | `pg_dump -Fc --no-owner --no-privileges` con `kiosco_backup`, a `BACKUP_TMP_DIR`. Después, `pg_restore --list` sobre el archivo **en claro** (si no lo puede leer, la copia falla). Recién ahí se **cifra** con `age`, también dentro de `BACKUP_TMP_DIR`, se borra el archivo en claro y se **mueve** el cifrado (renombre en la misma unidad) a `BACKUP_DIR\bases\`. Orden exacto en 6.7.4. | Formato comprimido y restaurable con `pg_restore`. Sin dueños ni permisos adentro: se restaura con `kiosco_owner` y después se corre `db:grants` (sección 8), también en una PC de desarrollo. |
| **Adjuntos** (deuda de la etapa 1, ADR 005) | **Espejo incremental cifrado:** cada archivo `X` de `UPLOADS_DIR` que todavía no tiene su `X.age` en `BACKUP_DIR\adjuntos\` se cifra ahí con `age` (a `X.age.tmp` en esa misma carpeta, que solo recibe datos ya cifrados, y renombrado). Los archivos ya cifrados no se vuelven a cifrar (los adjuntos nunca cambian: tienen nombre al azar y no se editan, ADR 005); "ya está" = existe `X.age` (no se comparan tamaños: el cifrado pesa un poco más). Detalle en 6.7.3. Los archivos que ya no están en `UPLOADS_DIR` (borrados con H-54 b) se **mueven** a `adjuntos-borrados\AAAA-MM-DD\` y esas carpetas se borran a los 30 días. | Con un archivo por copia que incluya todos los adjuntos, cada copia pesaría todo lo acumulado (fotos de facturas de 2 a 5 MB, varias por día): en un año, decenas de GB **por copia** y cientos de GB con la retención H-18 b, imposible en Google Drive. Con el espejo, los adjuntos ocupan una vez lo que ocupan en la PC. Los borrados quedan 30 días, como las copias de la base que todavía los nombran (ADR 005 punto 8: "sigue en las copias anteriores"). |
| **Orden** | Primero la base, después el espejo. | Todo adjunto que figura en la base se escribió en disco **antes** que su fila (ADR 005 punto 5), así que cuando se copia el espejo ya está. |

- **Archivos `.tmp` en la carpeta de adjuntos del espejo:** pesan poco (una foto) y el siguiente intento los borra; si Drive llega a subir uno, se reemplaza solo.
- **Cifradas (decisión del dueño, 2026-12-10).** Las copias tienen todo (costos, ganancia, ventas, usuarios con sus hashes de bcrypt). Antes se protegían solo con la cuenta de Google con verificación en dos pasos y la carpeta no compartida; `seguridad` encontró que, como **los empleados usan la misma sesión de Windows** que lee `C:\KioscoCopias`, cualquiera de ellos podía llevarse un `.dump` en un pendrive (hallazgo A1, Alto). El dueño decidió cifrarlas y asume el riesgo de perder la clave (si se pierden las **dos** copias de la clave privada, **no se puede abrir ninguna copia**). Diseño completo en **6.7**.

### 6.2 Cuándo

1. **Después de cerrar cada caja** (`caja.md` 10.1 paso 8): fuera de la transacción del cierre. Si falla, el cierre igual quedó hecho.
2. **Al arrancar**, si la copia válida más reciente tiene más de `BACKUP_MAX_AGE_HOURS` (o no hay ninguna). Arranca **después** de que la API ya atiende (no demora el mostrador) y después de reintentar la conexión a la base (PostgreSQL puede tardar unos segundos en recuperarse de un corte, NF-18).
3. **Control cada 30 minutos** con la misma regla del punto 2. **Por qué:** con el "Inicio rápido" de Windows activado, "Apagar" en realidad hiberna los servicios y al prender la PC **la API no vuelve a arrancar** (sigue desde donde estaba): el control "al arrancar" no correría nunca. El manual desactiva el inicio rápido (`powercfg /h off`), pero una actualización de Windows lo puede volver a prender; el control periódico cubre ese caso sin cambiar la regla de NF-04 (solo se hace una copia si la última tiene más de 12 h). No es una copia "programada de noche": con la PC apagada no corre.
4. **A mano por consola** (`npm run backup:now`), para antes de una actualización (sección 9). **No hay botón en la web**: no lo pide ningún requisito.

- **De a una por vez:** si llega un cierre mientras corre otra copia, queda **una** copia pendiente que arranca al terminar la actual (varios cierres seguidos generan una sola copia extra). Entre el servicio y `backup:now` se usa además un archivo de bloqueo en `BACKUP_TMP_DIR` (con el número de proceso y la hora; uno de más de 30 minutos se considera abandonado).
- **Tiempo máximo:** `pg_dump` 10 minutos; si se pasa, se corta y la copia falla (`BACKUP_TIMEOUT`).
- **Prioridad:** `pg_dump` corre como proceso aparte; la venta no comparte el hilo de Node con la copia. qa mide que una copia no atrase más de 300 ms un paso de venta (mismo criterio que el ADR 008).
- **Espacio:** antes de empezar se mira el espacio libre de la unidad (`fs.statfs`): con menos de 2 veces el tamaño de la última copia + 500 MB, falla con `BACKUP_DISK_FULL` sin escribir nada.

### 6.3 Nombre del archivo

```text
kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.age    ej.: kiosco_20261206-213512_cierre.dump.age
```

- Fecha y hora **de Buenos Aires** (como se ve en el reloj del kiosco), 24 h, con ceros. Motivo: `cierre`, `arranque`, `control` o `manual`. La terminación `.dump.age` dice qué es: un `.dump` de PostgreSQL cifrado con `age` (2026-12-10).
- Expresión exacta: `^kiosco_(\d{8})-(\d{6})_(cierre|arranque|control|manual)\.dump\.age$`. **Solo los archivos que cumplen esto son copias válidas**: la fecha de la última copia sale del nombre (`modelo-datos.md` 6, sin tabla), y la limpieza **nunca** toca otro archivo (ni `.tmp`, ni "Copia de …", ni un `.dump` sin cifrar, ni nada que alguien haya dejado en la carpeta).
- En `BACKUP_TMP_DIR` hay dos temporales: `kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.partial` (el volcado **en claro**) y `kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.age.partial` (el cifrado a medio escribir). Al arrancar, la API borra todos los `.partial` (son de una copia cortada) si no hay otra copia en curso (archivo de bloqueo).
- Adjuntos del espejo: `<nombre del adjunto>.age` (ej.: `3f9a…c1.jpg.age`), con el mismo nombre al azar del ADR 005 más `.age`.
- Si dos copias caen en el mismo segundo (raro), la segunda espera un segundo.

### 6.4 Retención (H-18 b)

Se aplica **solo después de una copia exitosa**, en `bases\` y por separado en `BACKUP_EXTRA_DIR` si está. Con `hoy` = fecha de Buenos Aires del momento:

1. Se listan las copias válidas (6.3) y se agrupan por **fecha del nombre** (día de calendario, no día de trabajo: es más simple y la última copia de cada día es la más completa).
2. Fechas de `hoy − 6` a `hoy` (7 días): **se guardan todas**.
3. Fechas de `hoy − 29` a `hoy − 7`: **se guarda la más nueva de cada día** (la de hora más tardía); las otras se borran.
4. Fechas de `hoy − 30` o anteriores: se borran.
5. **Protecciones:**
   - **Nunca** se borra la copia más nueva, aunque el reloj diga cualquier cosa.
   - Si la copia más nueva tiene **fecha posterior a `hoy` + 1 día** (el reloj de la PC se atrasó, por ejemplo por la pila del BIOS), **no se borra nada** y el estado avisa `clockWarning` (con el reloj atrasado, la regla borraría copias buenas como si fueran futuras o muy viejas).
   - Si el reloj se adelantó mucho (por ejemplo, año 2030), la regla borraría todo lo anterior a 30 días "falsos": por eso, además, **nunca quedan menos de 7 copias en total** (contando la nueva): si la regla dejaría menos, se conservan las más nuevas de las que iba a borrar hasta llegar a 7. Esto también cuida el caso de una PC que estuvo apagada más de un mes (vacaciones).
   - **El piso de 7 se aplica siempre**, sin mirar la fecha de la copia más nueva (aclarado el 2026-12-10). En el uso real da lo mismo, porque la retención solo corre justo después de escribir una copia (la más nueva es siempre de hoy); pero una condición extra ("solo si la más nueva es de hoy") no protege nada en producción y dejaría sin piso cualquier llamada futura que no venga de una copia recién hecha. Los ejemplos de los tests que borran con pocos archivos incluyen las copias de la última semana, como pasa en la carpeta real (`copias-y-auditoria.md` 6.1, casos 2, 3 y 9).
6. Las carpetas `adjuntos-borrados\AAAA-MM-DD\` de `hoy − 30` o antes se borran en el mismo paso.

Con tres cierres por día queda un máximo de 7 × 3 + 23 = **44 copias** de la base (más las de arranque). Ejemplos con datos concretos para los tests: `copias-y-auditoria.md` 6.1.

### 6.5 Qué ve cada uno

- **Quien cierra la caja** (cualquier rol): en la pantalla de cierre, "Copia de seguridad guardada en la PC" o "No se pudo hacer la copia: avisale al encargado" (NF-04: "la pantalla de cierre de caja muestra que la copia local quedó guardada"). Además, "Google Drive la sube cuando hay internet: si vas a apagar la PC, esperá unos minutos" (R11 del plan).
- **Encargado y dueño:** pantalla "Copias de seguridad" (estado, última copia, lista de copias guardadas, espacio de los adjuntos, pendrive) y un **aviso en todas las pantallas** si la última copia falló, si la última buena es más vieja que `BACKUP_MAX_AGE_HOURS` o si las copias no están configuradas (plan etapa 8 y `modelo-datos.md` 6).
- **Nadie ve rutas del disco ni el detalle técnico del error** en la API: solo un código y un mensaje; el detalle queda en el registro del servidor.
- **No se puede saber si Drive ya subió la copia** (no hay API de Google, PA-35): la pantalla lo dice así, sin inventar un estado.
- **Cifrado (6.7):** la pantalla de copias dice que las copias se guardan cifradas, muestra el **final de la clave pública** en uso (para compararlo con lo anotado en la hoja de la clave privada) y la fecha y el resultado de la **última prueba de restauración**. Si falta la clave pública o no sirve, aviso rojo con su propio texto (`copias-y-auditoria.md` 2.2). **H-87 a (2026-12-10):** al **dueño solo**, banda amarilla si pasaron más de 31 días desde la última prueba que salió bien, si la última falló o si nunca hubo una (`restoreTestDue`). La pantalla está en el menú **"Sistema"**.
- Contrato: `docs/api/copias-y-auditoria.md`.

### 6.6 Lo que la API revisa al arrancar (sin frenar el arranque)

`BACKUP_DIR` y `BACKUP_TMP_DIR` existen o se crean y se pueden escribir; están en la misma unidad (`path.parse(dir).root` igual; en Windows, misma letra); `BACKUP_TMP_DIR` no está dentro de `BACKUP_DIR`; `pg_dump --version` responde y su versión mayor es **mayor o igual** que la del servidor (`SHOW server_version_num`). **Cifrado (6.7.7):** `BACKUP_AGE_RECIPIENT` no está vacía (`BACKUP_KEY_MISSING`), empieza con `age1pq1` y no es una clave privada (`BACKUP_KEY_INVALID`); `age --version` responde `v1.3` o más nuevo y existe `age-inspect` (`BACKUP_TOOL_NOT_FOUND` / `BACKUP_TOOL_VERSION`); `age` cifra un texto de prueba con esa clave a un archivo de `BACKUP_TMP_DIR`, que se borra (`BACKUP_KEY_INVALID`). Cualquier problema → estado `NOT_CONFIGURED` con el código del problema, línea `error` en el registro, y la API sigue.

### 6.7 Cifrado de las copias (decisión del dueño, 2026-12-10)

#### 6.7.1 Qué protege y qué no

- **Protege:** que alguien que **lee** `C:\KioscoCopias` (un empleado en la sesión compartida, hallazgo A1), el pendrive de `BACKUP_EXTRA_DIR` o la cuenta de Google pueda **ver** los datos. Con el cifrado, un `.dump.age` copiado a un pendrive no sirve sin la clave privada, que **no está en la PC**.
- **Idea en una frase:** la PC tiene un "candado abierto" (la clave **pública**: cualquiera puede cerrar con ella, nadie puede abrir); la "llave" (la clave **privada**) la tiene solo el dueño, fuera de la PC. Por eso ni el servicio, ni un empleado, ni alguien que tome control de la PC puede abrir las copias ya hechas.
- **No protege** (riesgos que quedan, para `seguridad`): (1) a alguien con la cuenta de **administrador** de Windows (puede leer la base y el `.env` directamente): por eso el usuario diario tiene que ser estándar (3.3); (2) que alguien **borre** copias desde la web de Drive con la sesión de Google de la PC (las copias de la PC no se borran por eso, y la del pendrive tampoco); (3) los datos **en la base** misma, que siguen en claro en el disco de la PC (protegidos por los permisos de Windows de la carpeta de datos de PostgreSQL, que el manual verifica en la sección 10).

#### 6.7.2 Herramienta: `age` 1.3.2 con clave post-cuántica

| Opción | A favor | En contra |
|---|---|---|
| **`age` 1.3.2, binario oficial** (elegida) | Formato **abierto y documentado** (`age-encryption.org/v1`) con varias implementaciones independientes (Go, Rust, JavaScript): una copia de hoy se va a poder abrir dentro de diez años aunque este sistema ya no exista. Tres `.exe` sueltos para Windows, sin instalador. Restaurar a mano es **un solo comando**. Cifra por partes (no carga el archivo entero en memoria) y detecta cualquier archivo alterado o cortado. Desde la 1.3 tiene claves **post-cuánticas** (`age-keygen -pq`, híbridas ML-KEM-768 + X25519): una copia guardada hoy no queda expuesta si en unos años aparecen computadoras cuánticas. La clave privada es **una sola línea corta** (`AGE-SECRET-KEY-PQ-1…`, mucho más corta que la pública, con dígito verificador): se puede **imprimir o copiar en papel** (`backend` anota su largo exacto con la 1.3.2 para el manual). Licencia BSD. | Es un programa más para instalar y verificar (como WinSW). La clave pública post-cuántica es larga (unos 2.000 caracteres): por eso la escribe un script en el `.env` (6.7.5), nunca se tipea. |
| `node:crypto` sin dependencias (formato propio) | Nada que descargar: Node ya está. | Habría que **inventar un formato** (encabezado, cifrado por partes, autenticación de cada parte): es justo el tipo de código de seguridad que es fácil hacer mal y difícil de revisar. Para restaurar a mano en una PC nueva haría falta **este** sistema, en una versión que lea ese formato; ninguna herramienta conocida lo abre. |
| Paquete npm `age-encryption` (mismo formato, en JavaScript) | Sin `.exe` para el servicio. | Una dependencia de npm más con código de cifrado, y **igual** hace falta `age.exe` para restaurar a mano: dos implementaciones que mantener alineadas. |
| 7-Zip con contraseña (AES) | Conocido. | Es **simétrico**: la misma contraseña cifra y abre, así que tendría que estar en la PC (en el `.env`): quien tome el control de la PC abriría **todas** las copias de Drive. |
| GPG (Gpg4win) | Clave pública, muy usado. | Instalación pesada, muchas opciones, fácil de configurar mal; restaurar a mano es más difícil para quien no lo conoce. |

**Por qué la 1.3.2 y no la 1.4.0:** la 1.4.0 salió el 2026-12-01 (hace días); la 1.3.2 (agosto de 2026) es la última de la serie anterior, ya tiene claves post-cuánticas y el mismo formato de archivo. Se fija la 1.3.2 y se pasa a la 1.4 cuando tenga unos meses de uso (cambio revisado; las copias hechas con una se abren con la otra). **Solo se aceptan claves post-cuánticas** (`age1pq1…`): una sola forma de clave, más simple de validar, y la 1.4 ya avisa que las claves viejas (X25519 solas) son "heredadas".

#### 6.7.3 Qué se cifra y cómo queda el espejo

| Qué | Cómo queda en `BACKUP_DIR` (y en `BACKUP_EXTRA_DIR`) |
|---|---|
| La base | Un archivo `kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.age` por copia (6.3). |
| Cada adjunto | **Un archivo cifrado por adjunto**: `adjuntos\<nombre>.age`. Se cifra **una sola vez**, como antes (el espejo sigue siendo incremental: "ya está" = existe `<nombre>.age`). Los borrados se **mueven** cifrados a `adjuntos-borrados\AAAA-MM-DD\` (no se descifran nunca). |
| `CLAVE-PUBLICA.txt` (en la raíz) | La clave pública con la que está cifrado **todo el espejo**. No es secreta. La escribe el servicio (6.7.6). Sirve para que quien restaure sepa con qué clave se cifró, y para que el servicio note un cambio de clave. |
| Pendrive (`BACKUP_EXTRA_DIR`) | Recibe **los mismos archivos ya cifrados**: copia byte a byte del `.dump.age` y de los `.age` del espejo (no se vuelve a cifrar, no se copia nada desde `UPLOADS_DIR`), más su `CLAVE-PUBLICA.txt`. |

- **Por qué un archivo cifrado por adjunto y no un paquete:** mantiene el espejo incremental de 6.1 (cada foto se cifra y se sube a Drive **una sola vez**). Un paquete por copia volvería al problema de los GB por copia.
- **Lo que se ve sin la clave:** los nombres al azar de los adjuntos (no dicen nada) y su tamaño aproximado; la fecha y el motivo de cada copia de la base. Nada más.
- **`.tmp` del espejo:** `<nombre>.age.tmp` se escribe dentro de `adjuntos\` (como antes), pero `age` escribe ahí **solo datos ya cifrados**: un `.tmp` a medias que suba Drive no muestra nada.

#### 6.7.4 Orden de una copia (reemplaza el orden de 6.1)

1. Bloqueo, espacio libre (sigue la regla de 6.2: 2 veces la última copia + 500 MB, que alcanza para el claro y el cifrado juntos en `BACKUP_TMP_DIR`) y nombre.
2. `pg_dump` → `BACKUP_TMP_DIR\<nombre>.dump.partial` (**en claro**, en la carpeta temporal que el usuario de Windows no puede leer, 6.7.8).
3. `pg_restore --list` sobre ese archivo en claro. Si falla → `BACKUP_VERIFY_FAILED` (se borra el `.partial`). **Se verifica antes de cifrar** porque después la PC ya no puede abrir la copia.
4. `age --encrypt --recipient <BACKUP_AGE_RECIPIENT> --output BACKUP_TMP_DIR\<nombre>.dump.age.partial BACKUP_TMP_DIR\<nombre>.dump.partial`. Sin shell; la clave pública va como argumento (no es secreta). Si `age` falla → `BACKUP_ENCRYPT_FAILED`.
5. **Control del cifrado sin la clave:** `age-inspect --json` sobre el `.dump.age.partial` tiene que reconocerlo como archivo `age` con destinatario post-cuántico y con un tamaño de contenido igual al del `.dump.partial` (`backend` confirma los nombres de los campos con la 1.3.2 y qa lo prueba). Si no → `BACKUP_ENCRYPT_FAILED`.
6. **Se borra el `.dump.partial` en claro** (siempre, también si algo falló: en el `finally`). Desde el paso 2 hasta acá pasan los segundos que tarda `pg_dump` (con la base de un kiosco, del orden de 10 a 60 s).
7. Se fuerza a disco el cifrado (`fsync`) y se **renombra** a `BACKUP_DIR\bases\<nombre>.dump.age`. **A la carpeta de Drive solo llega un archivo cifrado y completo**, con su nombre final en un solo paso.
8. Espejo de adjuntos cifrado (6.7.3). Si cambió la clave, primero se vuelve a cifrar el espejo (6.7.6).
9. Pendrive (copia de los archivos cifrados) y retención H-18 b, como antes.

**Regla que no se rompe nunca:** ningún paso escribe un archivo sin cifrar dentro de `BACKUP_DIR` ni de `BACKUP_EXTRA_DIR`. Si el cifrado no se puede hacer, la copia **falla** (y avisa); no hay "plan B" sin cifrar. qa lo prueba buscando en esas carpetas cualquier archivo que no empiece con el encabezado de `age` (`age-encryption.org/v1`), salvo `CLAVE-PUBLICA.txt`.

#### 6.7.5 Par de claves en la instalación

**Quién:** quien instala, **con el dueño presente** (el dueño se lleva las dos copias de la clave privada). **Dónde:** en la PC del kiosco, con la cuenta de administrador, escribiendo la clave privada **directo en el pendrive del dueño**: nunca pasa por el disco `C:`.

1. Conectar el **pendrive 1 del dueño** (no el de `BACKUP_EXTRA_DIR`: ese queda conectado a la PC y no puede tener la clave privada).
2. `C:\kiosco\tools\age\age-keygen.exe -pq -o E:\clave-copias-kiosco.txt` (`E:` = el pendrive). `age-keygen` no pisa un archivo que ya existe.
3. `deploy\windows\set-backup-key.ps1 -KeyFile E:\clave-copias-kiosco.txt`: saca la clave **pública** de la privada (`age-keygen -y`), la escribe en `BACKUP_AGE_RECIPIENT` del `.env` (sin tocar el resto y volviendo a aplicar los permisos del `.env`) y muestra el **final de la clave pública** (últimos 8 caracteres) para anotarlo. Nunca copia la clave privada a ningún lado.
4. **Copia 2:** según lo que elija el dueño (sección 13, dato 17): copiar el archivo a un **segundo pendrive**, o pasarla a **papel** (impresa, o escrita a mano en mayúsculas: tiene dígito verificador, así que un error de copia se detecta en la prueba). Recomendación: copia 1 en pendrive (es la que se usa en la prueba mensual) y copia 2 en papel (dura más que un pendrive guardado años). **No abrir la clave con el Bloc de notas de Windows 11** (guarda una copia de las pestañas abiertas en el disco): para imprimirla o verla se usan los comandos de la guía de instalación.
5. La hoja (o la etiqueta del pendrive) dice: "Clave para abrir las copias de seguridad del kiosco <nombre>. Creada el <fecha>. La pantalla Copias muestra 'clave …<últimos 8>'. No la guardes en la PC del kiosco, ni en Google Drive, ni en el mail. Si perdés esta y la otra copia, no se puede abrir ninguna copia."
6. Reiniciar el servicio, `npm run backup:now` y **prueba de restauración número 0** (6.7.9) **con cada una de las dos copias** (la de papel se tipea cuando la pide el comando). Las dos tienen que dar "Prueba OK" antes de irse.
7. Retirar el pendrive. El dueño guarda la copia 1 en su casa y la 2 en **otro lugar** (decisión del dueño, 2026-12-10).

**Descartado:** generar el par en otra PC (la del dueño): sirve igual, pero hay que instalar `age` en esa PC y llevar la clave pública larga a la del kiosco; no agrega seguridad real frente a generarla en una PC recién instalada y escribirla directo al pendrive. **Descartado:** proteger la clave privada con una contraseña (`age` lo permite): sería un tercer secreto que el dueño puede olvidar, y perderlo equivale a perder la clave.

#### 6.7.6 Dónde vive la clave pública y quién la cambia

- **Dónde:** en `BACKUP_AGE_RECIPIENT` del `.env` (solo lectura para `kiosco-svc`, sin acceso para el usuario diario, control total solo para administradores; 3.3). Una copia informativa en `BACKUP_DIR\CLAVE-PUBLICA.txt` (y en el pendrive), que escribe el servicio.
- **Quién la puede cambiar:** solo alguien con la cuenta de **administrador** de Windows, con `set-backup-key.ps1` y reiniciando el servicio. No hay pantalla ni ruta de la API para cambiarla (una sesión robada podría poner su propia clave y leer las copias siguientes).
- **Cuándo se cambia:** si se pierde **una** de las dos copias de la clave privada, o si alguien pudo verla. Se genera un par nuevo (6.7.5, pasos 1 a 7) y las dos copias nuevas reemplazan a las viejas. Las copias hechas con la clave vieja siguen abriéndose con la copia vieja que quedó, hasta que la retención las borre (30 días); el manual dice que la copia vieja se destruye recién después de esos 30 días (o enseguida, si la clave quedó expuesta).
- **Qué hace el servicio cuando la clave cambió** (la del `.env` es distinta de la de `CLAVE-PUBLICA.txt`): en la siguiente copia, (1) cifra la base con la clave nueva; (2) **vuelve a cifrar todo el espejo** desde `UPLOADS_DIR` con la clave nueva (reemplaza cada `<nombre>.age` por uno nuevo, de a uno, con `.tmp` y renombre); (3) recién al terminar escribe la clave nueva en `CLAVE-PUBLICA.txt` (si se corta en el medio, la próxima copia lo repite); (4) registra en la auditoría `BACKUP_KEY_CHANGED` (`channel = SCRIPT`, sin usuario, `entityType = Backup`, `details` con el final de la clave vieja y de la nueva). Así el dueño ve en el visor si alguien cambió la clave sin avisarle. Los `.age` de `adjuntos-borrados\` quedan con la clave vieja (no hay original para volver a cifrar) y se van a los 30 días.

#### 6.7.7 Si falta la clave pública o no sirve

| Situación | Qué pasa | Código |
|---|---|---|
| `BACKUP_DIR` configurada y `BACKUP_AGE_RECIPIENT` vacía | **No se hace ninguna copia.** La API arranca igual (NF-17), estado `NOT_CONFIGURED`, aviso **rojo** a encargado y dueño. | `BACKUP_KEY_MISSING` |
| No empieza con `age1pq1`, o `age` no la acepta en la prueba de arranque | Igual que arriba. | `BACKUP_KEY_INVALID` |
| Empieza con `AGE-SECRET-KEY-` (**se pegó la clave privada**) | Igual que arriba, y el registro dice en palabras simples: "En BACKUP_AGE_RECIPIENT hay una clave PRIVADA: borrala del .env y generá un par nuevo (la que estaba ahí ya no es secreta)". El valor nunca se escribe en el registro. | `BACKUP_KEY_INVALID` |
| Falta `age.exe` o `age-inspect.exe` | Igual que arriba. | `BACKUP_TOOL_NOT_FOUND` |
| `age` más viejo que 1.3 | Igual que arriba. | `BACKUP_TOOL_VERSION` |
| `age` falla durante una copia (disco, archivo dañado) | Esa copia falla, no se escribe nada en `BACKUP_DIR`; la retención no corre. | `BACKUP_ENCRYPT_FAILED` |

- **Nunca** se cae a "copiar sin cifrar". **Descartado:** dejar copias en claro solo en la carpeta temporal mientras falte la clave: es otro lugar con datos en claro que nadie limpia, y el aviso rojo ya obliga a arreglarlo.
- En desarrollo y en los tests, `BACKUP_DIR` vacía sigue apagando las copias (`BACKUP_DISABLED`); con `BACKUP_DIR` puesta, los tests generan un par de claves de prueba con `age-keygen` en una carpeta temporal.

#### 6.7.8 La carpeta temporal (el único lugar con la copia en claro)

- `C:\kiosco\data\backup-tmp`: sin herencia de permisos; control total para Administradores y SYSTEM, **Modificar** para `kiosco-svc`, **ningún acceso** para el usuario de Windows del kiosco (3.3). El script de instalación lo aplica con `icacls` y la sección 10 lo verifica entrando como el usuario diario.
- Está **fuera** de `BACKUP_DIR` (la API ya lo exige) y **fuera** de cualquier carpeta que respalde Google Drive (el manual lo verifica en la configuración de Drive).
- Se marca "no indexar" (`attrib +I`), para que la búsqueda de Windows no guarde nada de su contenido.
- El `.dump` en claro vive ahí lo que tarda `pg_dump` + `pg_restore --list` + `age` (segundos a un minuto) y se borra en el `finally`. Si se corta la luz justo en ese momento, queda hasta el próximo arranque, que borra todos los `.partial` (6.3).
- **No se "pisa" el archivo antes de borrarlo:** en discos SSD no sirve, y el riesgo es el mismo que el de la base misma, que está en claro en el mismo disco con permisos parecidos (6.7.1).
- `C:\kiosco\data\restaurar` (para restaurar y para la prueba mensual) tiene permisos todavía más cerrados: solo Administradores y SYSTEM.

#### 6.7.9 Prueba de restauración mensual (decisión del dueño, 2026-12-10)

La PC no puede comprobar que una copia cifrada se abre (no tiene la clave privada): **la única prueba real es abrirla con la clave del dueño**. Por eso, cada mes:

- **Quién:** el dueño (o quien instaló, con el dueño y su clave). **Dónde:** en la PC del kiosco, en "PowerShell como administrador" (pide la contraseña de administrador de Windows). **Cuánto:** unos 10 minutos, con el kiosco abierto (no frena la venta: trabaja sobre otra base).
- **Comando:** `npm run backup:test-restore -- --key E:\clave-copias-kiosco.txt` (o `--key-prompt` para tipear la clave del papel; se guarda unos segundos en `restaurar\` y se borra). Opcional `--file <ruta a un .dump.age>` para probar una copia descargada de Google Drive (recomendado de vez en cuando: prueba también que Drive las sube).
- **Qué hace:**
  1. Saca la clave pública de la privada y la compara con `BACKUP_AGE_RECIPIENT`. Si no coinciden: "Esta clave no es la que usa el sistema" (falla). Así también se descubre si alguien cambió la clave del `.env`.
  2. Toma la copia más nueva de `BACKUP_DIR\bases\` (o la de `--file`), la descifra en `C:\kiosco\data\restaurar\` y corre `pg_restore --list`.
  3. Pide la contraseña de `kiosco_owner` (sin mostrarla) y restaura en la base **`kiosco_prueba`** (base fija, vacía, dueña `kiosco_owner`, creada al instalar por `setup-database.sql`): vacía su esquema, `pg_restore --exit-on-error --no-owner --no-privileges`, y cuenta productos y ventas y busca la última venta (`max(created_at)` de `sales`), que tiene que ser anterior a la hora de la copia.
  4. Descifra hasta 3 adjuntos al azar del espejo cuyo original siga en `UPLOADS_DIR` y compara su SHA-256 con el original.
  5. **Siempre**, salga bien o mal: borra todo lo que escribió en `restaurar\` y deja `kiosco_prueba` vacía.
  6. Registra `BACKUP_RESTORE_TEST` en la auditoría (`channel = SCRIPT`, sin usuario, `entityType = Backup`, `details`: nombre de la copia, resultado, paso que falló, cantidad de productos y ventas, hora de la última venta, adjuntos comprobados, final de la clave). Sin importes.
  7. Muestra en castellano: "Prueba OK: la copia del 09/12/2026 21:35 se abrió con tu clave; tiene 1.234 productos y 56.789 ventas; la última venta es de las 21:30. 3 adjuntos comprobados." o el paso que falló y qué hacer.
- **La pantalla "Copias"** muestra la fecha y el resultado de la última prueba (el `BACKUP_RESTORE_TEST` más nuevo). **Aviso (H-87 a, decidido 2026-12-10):** al dueño solo, banda amarilla en todas las pantallas cuando pasaron **más de 31 días** desde la última prueba que salió bien, o la última falló (o nunca hubo una); no frena nada y se va con una prueba que sale bien.
- **Copia 2 de la clave (H-88 b, decidido 2026-12-10):** **cada 6 meses** la prueba mensual se hace con la **copia 2** (la del "otro lugar") en vez de la 1. Es un paso del manual: el sistema no lo controla (las dos copias son la misma clave y no se pueden distinguir).
- **Por qué una base `kiosco_prueba` fija** y no crear una cada vez: crear bases exige la contraseña de `postgres`; así la prueba mensual pide solo la de `kiosco_owner`, y la base queda vacía entre pruebas.

#### 6.7.10 Lo que cambia en el trabajo de cada uno

- **Cierre de caja:** nada visible (la copia tarda un par de segundos más).
- **Restaurar:** un paso más (descifrar) y hace falta la clave privada (sección 7).
- **Dueño:** guarda dos copias de la clave y hace la prueba mensual. Si pierde las dos copias de la clave, las copias guardadas **no sirven**; el sistema sigue funcionando y hay que generar un par nuevo enseguida (las copias nuevas sí sirven).

## 7. Restaurar una copia (solo en la PC, nunca desde la web)

**Quién:** quien tenga la cuenta de administrador de Windows y la contraseña de `postgres` (el desarrollador o el dueño siguiendo el manual), **con una de las dos copias de la clave privada** (6.7). **No hay ruta HTTP para restaurar ni para descargar copias:** una ruta así, alcanzable por Tailscale, permitiría borrar o llevarse todos los datos con una sola sesión robada.

Procedimiento (guía de instalación 10; el manual lo escribe `documentacion`, con capturas):

0. **Qué hace falta:** la **clave privada** (pendrive, o el papel), la cuenta de administrador, las contraseñas de `postgres` y `kiosco_owner`, y `age` en `C:\kiosco\tools\age` (en una PC nueva se instala como en la sección 1 antes de restaurar). La clave privada **nunca se copia al disco `C:`**: se usa desde el pendrive. Si está en papel, se tipea en un archivo **del pendrive** con el comando de la guía (no con el Bloc de notas de Windows 11, 6.7.5).
1. **Elegir la copia:** la más reciente antes del problema, en `C:\KioscoCopias\bases\` (o en el pendrive, o descargada de Google Drive en una PC nueva: el archivo `.dump.age` y la carpeta `adjuntos`). Para saber con qué clave está cifrado el espejo: `CLAVE-PUBLICA.txt` (sus últimos 8 caracteres están anotados en la hoja de la clave).
2. **Descifrar** a la carpeta de trabajo, que solo pueden leer los administradores:
   `C:\kiosco\tools\age\age.exe --decrypt --identity E:\clave-copias-kiosco.txt --output C:\kiosco\data\restaurar\<nombre>.dump C:\KioscoCopias\bases\<nombre>.dump.age`
   - **Siempre con `--output`; nunca con `>` en PowerShell**: en Windows PowerShell 5.1, `>` convierte el archivo a texto y lo **arruina** sin avisar.
   - Si dice que ninguna clave coincide (`no identity matched any of the recipients`), esa copia se cifró con otra clave (por ejemplo, antes de un cambio de clave, 6.7.6): usar la clave anterior o elegir otra copia.
   - Si dice que el archivo está dañado o cortado, elegir la copia anterior.
   - Comprobar: `pg_restore --list C:\kiosco\data\restaurar\<nombre>.dump` lista las tablas.
3. **Probar primero en otra base** (siempre): como `postgres`, `CREATE DATABASE kiosco_restaurada OWNER kiosco_owner ENCODING 'UTF8' TEMPLATE template0 LOCALE '<la misma de 2.3>'`; `pg_restore --exit-on-error --no-owner --no-privileges --role=kiosco_owner -d kiosco_restaurada C:\kiosco\data\restaurar\<nombre>.dump`; `npm run db:grants` apuntando a esa base. Revisar con `psql` que estén las últimas ventas (`SELECT max(created_at) FROM sales`).
4. **Si hay que reemplazar la base real:** detener el servicio `kiosco-api`; hacer una copia manual de lo que hay (`backup:now`, aunque esté rota, por las dudas); `ALTER DATABASE kiosco RENAME TO kiosco_antes_AAAAMMDD;` y `ALTER DATABASE kiosco_restaurada RENAME TO kiosco;`.
5. **Adjuntos:** `deploy\windows\restore-attachments.ps1 -KeyFile E:\clave-copias-kiosco.txt -From C:\KioscoCopias\adjuntos -To C:\kiosco\data\uploads`: descifra cada `<nombre>.age` a `<nombre>` en `UPLOADS_DIR` **sin pisar** lo que ya hay (cada uno a un `.tmp` y renombrado, siempre con `--output`), y al final aplica los permisos de `uploads` (3.3). Si se restauró una base vieja, los adjuntos más nuevos quedan "sin fila": la API solo lo avisa en el registro y no molesta (ADR 005 punto 5). Si hace falta uno borrado hace menos de 30 días, se usa el mismo script con `-From C:\KioscoCopias\adjuntos-borrados\AAAA-MM-DD`.
6. **Limpiar:** borrar el `.dump` descifrado de `C:\kiosco\data\restaurar\` (`Remove-Item`; no pasa por la papelera) y **retirar el pendrive de la clave**.
7. Arrancar el servicio, abrir `GET /api/health`, entrar y revisar la última caja y las últimas ventas.
8. **En una PC nueva:** instalar todo como en las secciones 1 a 5 (con los tres usuarios de base y `age`), sin migrar, y restaurar como en los pasos 2 y 3 directamente con el nombre `kiosco`. Después, `set-backup-key.ps1` con la **misma** clave privada (así las copias nuevas se abren con la misma clave del dueño). `pg_restore` de la 16 lee copias de la 16; la PC nueva tiene que tener PostgreSQL 16 o más nuevo.

Las ventas posteriores a la copia **se pierden** (por eso se copia en cada cierre). El manual lo explica.

## 8. Instalación desde cero (resumen para el manual)

1. Windows: región es-AR, zona Buenos Aires, **inicio rápido desactivado**, energía "nunca suspender", usuario diario no administrador, reserva de IP en el router, red WiFi como "Privada".
2. PostgreSQL 16 (sección 2): instalar, `postgresql.conf`, `pg_hba.conf`, reiniciar el servicio, script `deploy/windows/sql/setup-database.sql` como `postgres` (crea los tres usuarios con sus contraseñas, la base y los `REVOKE`), verificación de `lower('ÁÉÑ')` y de las extensiones.
3. Node 24 (`.msi`).
4. Código: descomprimir la versión en `C:\kiosco\app`, `npm ci`, `npm run build`, crear el `.env` desde `.env.example` (sección 4).
5. Migrar y permisos: `deploy/windows/update-db.ps1` (pide la contraseña de `kiosco_owner`; corre `db:migrate:deploy` con `PRISMA_TARGET=migrate` y `db:grants`).
6. Datos iniciales: `owner:reset` para el primer dueño; seed de producción **sin** datos de ejemplo (solo "Varios", medios de pago y la fila de configuración; `base-datos` separa el seed de ejemplo del de producción).
7. `age` 1.3.2 en `C:\kiosco\tools\age` (con su SHA-256) y cuenta `kiosco-svc`, permisos de carpetas (`icacls`, incluidas `tools`, `backup-tmp` y `restaurar`), servicio con WinSW (`deploy/windows/install-service.ps1`).
8. Firewall (sección 5).
9. **Clave de las copias** con el dueño presente (6.7.5): par de claves directo al pendrive del dueño, `set-backup-key.ps1`, segunda copia (pendrive o papel), reiniciar el servicio.
10. Google Drive para escritorio: iniciar sesión con la cuenta del cliente, agregar `C:\KioscoCopias` como carpeta a respaldar (y **solo** esa: nunca `C:\kiosco\data`).
11. `npm run backup:now` y **prueba de restauración número 0** con las dos copias de la clave (6.7.9).
12. Verificación (sección 10).

Los scripts `deploy/windows/*.ps1` y `*.sql` los escribe `backend` (servicio, permisos, firewall) con `base-datos` (SQL de base y permisos); `documentacion` escribe el manual paso a paso.

## 9. Actualizar a una versión nueva (lista de control)

**Antes**
- [ ] La versión nueva tiene CI en verde y la aprobó el dueño del proyecto.
- [ ] Hacerlo con el kiosco cerrado o sin caja abierta.
- [ ] `npm run backup:now` y comprobar que apareció el archivo `.dump.age` en `C:\KioscoCopias\bases`. Si para volver atrás puede hacer falta restaurar, tener a mano la clave privada del dueño (sección 7).

**Durante**
- [ ] Detener el servicio `kiosco-api`.
- [ ] Renombrar `C:\kiosco\app` a `app-anterior` (borrando la `app-anterior` vieja) y descomprimir la versión nueva en `app`; copiar el `.env` y volver a aplicar sus permisos.
- [ ] `npm ci` y `npm run build`.
- [ ] `update-db.ps1` (migraciones + permisos).
- [ ] Iniciar el servicio; `GET /api/health` da `ok`.

**Después**
- [ ] Entrar, buscar un producto por código, ver la caja y un reporte.
- [ ] Mirar el registro del servicio (sin errores al arrancar) y el estado de las copias.

**Volver atrás si:** el servicio no arranca, `health` no da `ok` o falla la venta de prueba. Cómo: detener el servicio, volver `app-anterior` a `app` y, **si la migración ya se aplicó**, restaurar la copia del paso "Antes" (sección 7), porque el código viejo puede no funcionar con la base nueva.

## 10. Verificación en la PC real (o máquina virtual Windows)

| Qué | Cómo | Criterio |
|---|---|---|
| Arranque solo | Reiniciar la PC sin iniciar sesión | `GET /api/health` responde `ok` desde una tablet antes de 2 minutos. |
| Apagón | Desenchufar durante una venta y durante una copia | Al volver: la venta está completa o no existe; no hay `.dump` a medias en `bases\`; el `.partial` se borró; el aviso de caja vieja aparece si corresponde (`caja.md` 14). |
| Lector de código (NF-12) | Script `bench:login` (ADR 004) y búsqueda por código | Búsqueda por código < 1 s siempre; < 200 ms p95 durante una avalancha de logins. |
| `BCRYPT_COST` | Medir un login | Si tarda más de 1 s, bajar a 11 (ADR 003 punto 7). |
| Reportes | `db:volume:load` en una base aparte y los reportes de 366 días (ADR 008) | Cada reporte < 15 s; anotar los tiempos en el CHANGELOG. |
| Copia mientras se vende | Cerrar una caja y vender enseguida desde otra pantalla | La venta no se atrasa más de 300 ms. |
| Restaurar | Sección 7, pasos 0 a 6 | La base restaurada tiene la última venta de antes de la copia; los adjuntos descifrados abren. |
| Copias cifradas | Después de `backup:now`, revisar `C:\KioscoCopias` y el pendrive | Solo hay `.dump.age`, `.age` y `CLAVE-PUBLICA.txt`; ningún `.dump` ni foto sin cifrar. Abrir un `.dump.age` con el Bloc de notas muestra `age-encryption.org/v1` y basura. |
| Carpeta temporal cerrada | Como el **usuario diario**: abrir `C:\kiosco\data\backup-tmp`, `C:\kiosco\data\restaurar`, `C:\kiosco\app\.env` y la carpeta `data` de PostgreSQL | "Acceso denegado" en todas. Y el usuario diario **no** es administrador. |
| `age` no se puede reemplazar | Como el usuario diario y como `kiosco-svc` (`runas`): intentar escribir en `C:\kiosco\tools\age` | Acceso denegado. |
| Sin clave pública | Vaciar `BACKUP_AGE_RECIPIENT`, reiniciar el servicio, cerrar una caja; después volver a ponerla | La API arranca, se vende, aviso rojo "falta la clave para cifrar"; no aparece **ningún** archivo nuevo en `C:\KioscoCopias`. |
| Prueba mensual | `npm run backup:test-restore` con la copia 1 y con la copia 2 de la clave | "Prueba OK" con las dos; la pantalla Copias muestra la fecha; `restaurar\` queda vacía y `kiosco_prueba` sin tablas. |
| Clave equivocada | `backup:test-restore` con una clave generada aparte | Falla en el paso 1 ("Esta clave no es la que usa el sistema"), sin descifrar nada. |
| Configuración regional | `SELECT lower('ÁÉÑ')`, `unaccent('Café')`, buscar "cafe" en el mostrador | `áéñ`, `Cafe`, encuentra "Café". |
| Sin internet | Cortar el router y reiniciar la PC | Se entra y se vende en la PC y en una tablet (ADR 003 punto 10). |

## 11. Deuda técnica de esta etapa: qué se hace y quién

No se reabre ninguna decisión: se cierra lo que quedó anotado.

| Tema | Qué se hace | Quién | Cómo se prueba |
|---|---|---|---|
| **Usuario de base separado** (etapa 1) | Sección 2.3: `grants.sql` repetible + `db:grants`; `setup-database.sql`; `PRISMA_TARGET=migrate` en `prisma.config.ts`; seed de producción sin datos de ejemplo. | `base-datos` | qa: en la base de test, crear `kiosco_app` y aplicar `grants.sql`; con ese usuario, `UPDATE`, `DELETE` y `TRUNCATE` sobre `audit_logs` fallan, `INSERT` y `SELECT` andan; `DROP TABLE` falla; la suite de integración sigue en verde con el usuario dueño (desarrollo no cambia). |
| **Servicio en cuenta aparte** (etapa 1) | Secciones 3 y 4: XML de WinSW, `install-service.ps1` (crea `kiosco-svc`, `icacls`, instala el servicio), parada ordenada con Ctrl+C. | `backend` (scripts y parada ordenada); `seguridad` revisa | Solo en Windows (sección 10 y `copias-y-auditoria.md` 7). La parada ordenada tiene test de integración (con una señal `SIGINT` en Linux). |
| **Trigger de caja cerrada** (etapa 4) | Función y trigger `BEFORE INSERT` en `sales` y en `cash_movements`: si la caja de `NEW.cash_session_id` no está `OPEN`, `RAISE EXCEPTION` con `ERRCODE = 'P0001'` y mensaje `CASH_SESSION_NOT_OPEN`. Lee la caja con `FOR SHARE` (el mismo bloqueo que ya toma el backend, `caja.md` 6), así un cierre simultáneo espera. Es una **segunda barrera**: el backend ya lo controla; si el trigger salta es un error del backend → `500` y registro. | `base-datos` (migración); `backend` solo verifica que la suite siga en verde | qa: `INSERT` directo por SQL en una caja `CLOSED` falla con `P0001`; las ventas, anulaciones, movimientos y pagos con efectivo normales siguen andando; cierre y venta simultáneos (test existente) siguen igual. |
| **Coherencia caja ↔ cuenta corriente** (etapa 5, bajo) | Trigger `BEFORE INSERT` en `cash_movements`: con `reason` `SUPPLIER_PAYMENT` o `SUPPLIER_REFUND`, `supplier_account_entry_id` es obligatorio y la fila de `supplier_account_entries` tiene que ser del tipo correcto (`PAYMENT` / `REFUND`), con `payment_source = 'CASH_REGISTER'`, el mismo importe (`entry.amount = -NEW.amount` en el pago, `= NEW.amount` en la devolución, según los signos de `proveedores.md` 15.7) y el sentido correcto (`OUT` / `IN`). Con otro `reason`, `supplier_account_entry_id` tiene que ser nulo. Y un **trigger de restricción diferido** (`CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED AFTER INSERT ON supplier_account_entries`) que, al confirmar la transacción, exige que un `PAYMENT` o `REFUND` con `CASH_REGISTER` tenga su `cash_movements`. (Si alguno de estos controles ya existe como `CHECK`, no se repite.) | `base-datos` | qa: por SQL, un movimiento `SUPPLIER_PAYMENT` con importe distinto, sin vínculo o vinculado a un `REFUND` falla; un `PAYMENT` `CASH_REGISTER` sin movimiento de caja falla al confirmar; los flujos normales de pago, devolución y "pagar ahora" siguen andando. |
| **Worker de bcrypt B1** (etapa 3) | Tiempo máximo por operación: constante `BCRYPT_OP_TIMEOUT_MS = 10000` (sin variable de `.env`, como el ADR 004). Si se pasa: esa operación y las pendientes responden `503 SERVER_BUSY`, el worker se termina (`worker.terminate()`) y se crea uno nuevo para lo que venga. Se registra en el log una vez. | `backend` | qa: con un worker falso que nunca responde, el login da `503` en ~10 s y el siguiente login funciona; medición con `bench:login` en la PC real. |
| **Worker de bcrypt B2** (etapa 3) | Una sola función `onWorkerGone(worker, motivo)` para `error`, `exit` y el corte por tiempo, que no hace nada si ese worker ya no es el actual: una caída rechaza lo pendiente **una vez** y deja un solo worker nuevo. | `backend` | qa: `error` seguido de `exit` rechaza cada pendiente una sola vez y crea un solo worker (espía sobre la creación). |
| **`npm audit`** (etapa 1) | Actualizar Prisma a la versión que ya no arrastre el `effect` vulnerable, o fijar `overrides` de `effect` a una versión corregida; **nunca** `npm audit fix --force`. Revisar también `cross-spawn` (viene de herramientas de desarrollo). Correr `npm audit` y `npm audit --omit=dev`, dejar el resultado en el CHANGELOG y repetirlo antes de la entrega. | `backend`; `seguridad` verifica | CI en verde después del cambio; `npm audit --omit=dev` sin altas ni críticas, o cada una justificada como no explotable. |
| **`UPLOADS_DIR` en las copias** (etapa 1) | Sección 6.1 (espejo incremental). Revisar en la PC que la limpieza de adjuntos al arrancar (ADR 005 punto 5) funciona con rutas de Windows. | `backend` | qa: test de integración del espejo (6.1 de `copias-y-auditoria.md`); manual en Windows. |
| **Extensiones en Windows** (etapa 2) | Sección 2.3 (verificación al instalar). | `base-datos` y qa | Solo en Windows. |
| **Cifrado de las copias** (hallazgo A1, decisión del dueño del 2026-12-10) | Sección 6.7: `BACKUP_AGE_RECIPIENT` y `AGE_BIN_DIR`; orden de 6.7.4; espejo cifrado y cambio de clave (6.7.3, 6.7.6); códigos nuevos; `backup:test-restore`; scripts `set-backup-key.ps1` y `restore-attachments.ps1`; `age` en `install-service.ps1` (descarga verificada, `icacls`); base `kiosco_prueba`; auditoría `BACKUP_RESTORE_TEST` y `BACKUP_KEY_CHANGED`. | `backend` (servicio, scripts, comando); `base-datos` (`kiosco_prueba` en `setup-database.sql`); `seguridad` revisa | `copias-y-auditoria.md` 6.2, casos 19 a 30; sección 10 en Windows. CI instala `age` 1.3.2 (tarball oficial de Linux con su SHA-256). |
| **Visor de auditoría solo dueño** (etapa 7) | Contrato `copias-y-auditoria.md` 4. | `backend` y `frontend` | `copias-y-auditoria.md` 6.3. |
| **Medir reportes en la PC real** (etapa 7) | Sección 10. | qa | Solo en la PC o VM. |

## 12. Importación de productos: decisiones técnicas

El contrato completo está en `docs/api/importacion-productos.md`. Lo técnico:

- **Librería de lectura:** `read-excel-file` (mismo autor que `write-excel-file`, ADR 008), que ya está como `devDependency` (la usa qa): pasa a `dependencies` de `apps/api` con **versión exacta** y `npm audit` al instalarla. Descartadas: `exceljs` (avisos de seguridad justamente al leer, sin versiones nuevas) y SheetJS (fuera del registro de npm).
- **Archivo no confiable:** solo `.xlsx` (empieza con `PK\x03\x04` y adentro tiene `xl/workbook.xml`), hasta **5 MB**, hasta **5.000 filas**. Antes de leerlo se suma el tamaño **descomprimido** de sus partes (con `fflate`, que ya está): más de 50 MB → se rechaza (protege contra "bombas zip"). La lectura corre en un **`worker_thread`** con límite de memoria (`resourceLimits`, 256 MB) y tiempo máximo (20 s), como bcrypt (ADR 004) y el Excel (ADR 008). Una sola lectura a la vez (`503 SERVER_BUSY` si llega otra). **Planillas con contraseña de apertura:** Excel las guarda cifradas dentro de un archivo OLE (empieza con `D0 CF 11 E0`), el mismo envase que un `.xls` viejo, así que no son un zip y se rechazan con el mismo `400 IMPORT_FILE_TYPE_NOT_ALLOWED`, con un mensaje que sirve para los dos casos ("guardala como .xlsx sin contraseña"). No se intenta distinguirlas: habría que leer la estructura interna del OLE (otro formato binario no confiable) solo para elegir entre dos mensajes, y lo que tiene que hacer la persona es lo mismo. La protección de hoja o de libro **sin** contraseña de apertura no cifra el archivo: se lee normalmente.
- **Números de Excel a `Decimal`:** las celdas numéricas llegan como `number` de JavaScript. Excepción acotada al ADR 002, en **una sola función** (`spreadsheetNumberToDecimalString`): el número se pasa a texto con la representación más corta que vuelve al mismo valor (`String(n)`; un valor tipeado como `1234.56` da `"1234.56"`), y ese texto se valida con los mismos patrones de la API (`MoneyInputSchema`, `QuantityInputSchema`). Si trae más decimales de los permitidos (por ejemplo, el resultado de una fórmula `=A1/3`), es un **error de la fila**, nunca un redondeo silencioso. Nunca se hace una cuenta con el `number`.
- **Vista previa y confirmación sin guardar estado** (ADR 007): la vista previa calcula y devuelve una huella; la confirmación **vuelve a subir el mismo archivo** con la huella; el servidor recalcula con las filas bloqueadas y, si algo cambió, `409`. Sin tablas nuevas (plan: "Tablas: ninguna nueva").
- **Reintentos:** el `clientRequestId` se guarda en la auditoría `PRODUCT_IMPORT` (no hay tabla de importaciones); un reintento con el mismo id devuelve el resumen guardado. Una importación a la vez (`pg_advisory_xact_lock`).

## 13. Datos que hay que pedirle al cliente (para el Orquestador)

| # | Dato | Para qué | Cuándo hace falta |
|---|---|---|---|
| 1 | **Cuenta de Google** que se va a usar en la PC para las copias (idealmente del dueño del kiosco, no de un empleado), con **verificación en dos pasos** activada, y cuánto espacio libre tiene (o si va a contratar más). | Google Drive para escritorio (PA-35). La retención H-18 b ocupa del orden de 1 a 2 GB de la base, más los adjuntos (unos GB por año con fotos de facturas). | Antes de instalar. |
| 2 | **Lista de categorías y subcategorías con sus márgenes** (%). | Configuración inicial (CFG-02) y la importación. | Antes de importar la planilla. |
| 3 | **% exacto de recargo de crédito.** | CFG-01 (hoy ≈ 10 %). | Antes de vender. |
| 4 | **Hora de corte** del día de trabajo (una hora con el kiosco cerrado). | CFG-07 (hoy 06:00). | Antes de vender. |
| 5 | **Nombre del negocio** (como debe salir en reportes y pedidos). | CFG-05. | Antes de instalar. |
| 6 | **Usuarios:** nombre y apellido de cada persona, rol (empleado, encargado, dueño) y quién más es dueño. | Crear los usuarios (las contraseñas se eligen en el momento, en la PC). | Antes de vender. |
| 7 | **Planilla de productos** en la plantilla del sistema (código, nombre, categoría, subcategoría, unidad, IVA, costo neto, precio, mínimo, bulto, stock inicial). | STK-09 / H-14. | Antes de vender. |
| 8 | **Medios de pago** que usa y en qué orden los quiere al cobrar. | CFG-04. | Antes de vender. |
| 9 | **Proveedores** y **saldo inicial** con cada uno (plan, entrega final). | PRV-01, saldo inicial (H-62). | Antes de cargar compras. |
| 10 | **Datos de la PC:** edición de Windows (Home o Pro) y versión, procesador, si el disco es SSD, espacio libre, antivirus instalado, si el usuario diario es administrador. | Secciones 1 a 3 (permisos, servicio, rendimiento). | Antes de instalar. |
| 11 | **Router y WiFi:** acceso de administrador al router (para reservar la IP de la PC), nombre de la red WiFi del personal y que tenga WPA2/WPA3 con clave fuerte. | ADR 003 (`LOCAL_CIDRS`, reserva de IP), sección 5. | Al instalar. |
| 12 | **Pendrive** para la segunda copia: si quiere usarlo y si va a quedar siempre conectado. | `BACKUP_EXTRA_DIR` (opcional, NF-04). | Al instalar. |
| 13 | **Lector de código de barras:** si ya tiene uno (marca y modelo) o hay que comprarlo. | NF-06 y la medición de NF-12. | Antes de vender. |
| 14 | **UPS:** si la va a comprar (se recomienda, NF-18). | Protección de la PC y del disco. | Recomendación. |
| 15 | **A qué hora se apaga la PC** normalmente y quién la apaga. | Para explicar en el manual que hay que esperar a que Drive suba la copia del último cierre (R11). | Capacitación. |
| 16 | **Quién guarda las contraseñas de emergencia** (`postgres`, `kiosco_owner`, administrador de Windows). La de administrador **no** la puede saber ningún empleado (usan la misma sesión de Windows, 3.3). | Restaurar, actualizar y la prueba mensual (secciones 7, 9 y 6.7.9). | Al instalar. |
| 17 | **Quién guarda las dos copias de la clave privada de las copias, y dónde:** copia 1 en la casa del dueño (¿pendrive o papel?) y copia 2 en **otro lugar** (¿cuál? ¿pendrive o papel?). Recomendación: copia 1 en pendrive y copia 2 en papel (6.7.5). Hacen falta **un pendrive propio para la clave** (distinto del de `BACKUP_EXTRA_DIR`) y, si se elige papel, una impresora o escribirla a mano. **El dueño tiene que estar presente** cuando se genera. | Cifrado de las copias (6.7.5). Si se pierden las dos, no se puede abrir ninguna copia. | Al instalar. |
| 18 | **Quién hace la prueba mensual de restauración** (el dueño solo, o con quien instaló) y si puede traer la copia 1 de la clave y la contraseña de `kiosco_owner` una vez por mes. | 6.7.9 (prueba mensual; cada 6 meses con la copia 2, H-88 b). | Al instalar (se hace la prueba número 0 juntos). |

## Alternativas descartadas (además de las de cada sección)

| Alternativa | Por qué no |
|---|---|
| PostgreSQL en Docker también en el kiosco | PA-36: en Windows con 8 GB, Docker Desktop consume memoria y agrega un punto de falla al arrancar. |
| Copias con la API de Google Drive | PA-35: habría que guardar claves de Google en la PC; la app de escritorio ya sube la carpeta. |
| Un `.zip` por copia con base y adjuntos | Cada copia crecería con todos los adjuntos acumulados (sección 6.1). |
| Copia programada de noche | La PC está apagada de noche (PA-36). |
| Restaurar desde la web | Sección 7: una sesión robada podría borrar todo. |
| Instalar con un instalador `.msi` propio | Mucho trabajo para una sola PC; los scripts de PowerShell y el manual alcanzan y se pueden revisar. |
| Copias sin cifrar (lo que había hasta el 2026-12-10) | Los empleados usan la misma sesión de Windows que lee la carpeta de copias (A1, Alto): el dueño decidió cifrar. |
| Cifrado con contraseña guardada en la PC (7-Zip, AES) | Quien tome el control de la PC abre todas las copias de Drive (6.7.2). |
| Formato de cifrado propio con `node:crypto` | Código de seguridad propio, difícil de revisar, y para restaurar a mano haría falta este sistema (6.7.2). |
| Copia en claro "de emergencia" si falta la clave | Otro lugar con datos en claro; el aviso rojo ya obliga a arreglar la clave (6.7.7). |

## Consecuencias

**A favor**
- La PC arranca sola y vende sin internet; un error de copias nunca frena la venta.
- La auditoría no se puede borrar ni editar desde la aplicación, y las copias no pueden escribir en la base.
- Las copias nunca suben a medias, guardan 30 días sin llenar Drive y los adjuntos ocupan una sola vez.
- Las copias que salen de la PC (Drive y pendrive) están cifradas: un empleado que se lleve un archivo no puede leerlo, y la PC misma tampoco.
- Todo lo que se configura en Windows queda escrito en el repo (XML de WinSW, scripts, SQL) y en el manual.

**En contra / cuidados**
- Más pasos al instalar y al actualizar (tres usuarios de base, permisos, servicio): por eso los scripts y la lista de control de la sección 9.
- Varias cosas solo se pueden probar en Windows (sección 10): el plan ya pide una máquina virtual antes de la entrega.
- **Copias cifradas (6.7): si se pierden las dos copias de la clave privada, no se puede abrir ninguna copia.** Es el costo que el dueño aceptó (2026-12-10); lo mitigan las dos copias en lugares distintos y la prueba mensual. El cifrado solo sirve si el usuario diario de Windows **no** es administrador (3.3).
- Restaurar tiene un paso más (descifrar) y la prueba mensual es una tarea nueva para el dueño.
- Si se pierde la contraseña de `postgres` y la de `kiosco_owner`, no se puede actualizar ni restaurar sin reinstalar PostgreSQL: el manual insiste en guardarlas.

## Preguntas abiertas

- Las de la importación y el visor de auditoría (**H-82 a H-86**, `requisitos.md` 7.12): **resueltas por el dueño el 2026-12-06** (82a, 83a, 84b, 85a, 86b). No cambian este ADR; quedaron en `docs/api/importacion-productos.md` 14 y `docs/api/copias-y-auditoria.md` 8.
- **Cifrar las copias:** **decidido por el dueño el 2026-12-10** (sí, con clave pública; privada fuera de la PC en dos lugares; prueba mensual). Sección 6.7.
- **H-87 y H-88:** **resueltas por el dueño el 2026-12-10**: H-87 a) aviso solo al dueño a los 31 días sin prueba exitosa o si la última falló (6.5, 6.7.9, `copias-y-auditoria.md` 2.3 y 5); H-88 b) copia 2 de la clave cada 6 meses (6.7.9). No queda nada pendiente en este ADR.
