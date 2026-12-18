# ADR 006 — Instalación en la PC Windows, servicio, base de datos y copias de seguridad

- **Estado:** propuesto (etapa 8; lo revisa `seguridad` al cerrar la etapa). Las preguntas del dueño de esta etapa (H-82 a H-86, `requisitos.md` 7.12) quedaron resueltas el 2026-12-06 y no cambian este ADR; los datos que hay que pedirle al cliente están en la sección 13.
- **Cambio del 2026-12-10 (decisiones del dueño tras la revisión de `seguridad`):** los empleados usan **la misma sesión de Windows** donde corre Google Drive (el hallazgo A1 de `seguridad` queda en **Alto**) y el dueño decidió **cifrar las copias**. Se diseña en la **sección 6.7** (cifrado de clave pública con `age`) y cambia las secciones 1, 3.3, 4, 6.1, 6.3, 6.5, 6.6, 7, 8, 10, 11 y 13. Las dos preguntas que salieron del diseño las resolvió el dueño el mismo día: **H-87 a)** (aviso al dueño si pasaron más de 31 días sin una prueba que salió bien, o si la última falló) y **H-88 b)** (la segunda copia de la clave se prueba cada 6 meses). También decidió el menú **"Sistema"** (Copias, Auditoría, Usuarios y Configuración).
- **Cambio del 2026-12-11 (alineado con lo implementado tras la revisión de `seguridad`):** el servicio corre con la **cuenta de servicio virtual `NT SERVICE\kiosco-api`** (sin contraseña; ya no existe `kiosco-svc`), `C:\kiosco` sin herencia y rechazo de enlaces (B3, B4, M2; secciones 3.2, 3.3, 6.7.6, 6.7.8, 8, 9, 10 y 11); `kiosco_backup` sin `pg_read_all_data` y usuarios de base creados **sin contraseña** que se pone con `\password` (B1, B2; secciones 2.3 y 8); el firewall también borra las reglas de programa de `node.exe` (sección 5); datos reales del cifrado: largos de las claves, SHA-256 de `age`, tolerancia de 5 minutos en la prueba, el cambio de clave se audita **antes** de escribir `CLAVE-PUBLICA.txt` (secciones 1, 4, 6.7.2, 6.7.6 y 6.7.9); importación con descompresión guiada por el índice central (M1, sección 12). Lo que falta probar en Windows quedó en la sección 10.
- **Cambio del 2026-12-12 (restaurar con la clave en papel):** `--key-prompt` ya **no** escribe la clave en ningún archivo (va por entrada estándar a `age`): se saca la "excepción" que describía 6.7.9 y su control en la sección 10. Se define cómo **restaurar de verdad** con la copia de papel de la clave sin escribirla en el disco `C:` (sección 7.1, con `restore-attachments.ps1 -KeyPrompt` para `backend`; secciones 7, 10, 11 y preguntas abiertas).
- **Cambio del 2026-12-18 (instalador `.exe`, ADR 009 aceptado, con la revisión de `seguridad`):** la instalación desde cero se hace con el instalador del **ADR 009**; los pasos a mano de la sección 8 quedan como respaldo. Cambia: sección 1 (WinSW con SHA-256 fijo; `age` confirmado contra el *digest*; código como paquete precompilado en CI), 1.1 (carpeta `C:\kiosco\installer`), 2.1 (excepción de la **clave de un solo uso** del instalador de EDB), 2.2 ("nunca `trust`" con una **excepción acotada** para recuperar la clave de `postgres`), 2.3 (verificador SCRAM del lado del cliente por entrada estándar), 3.2 (el instalador también copia y después verifica), 3.3 (`C:\kiosco\installer` en la tabla y **ACL armadas desde cero**), 5 (Tailscale pasa a la Etapa 10), 8, 9, 10 (filas nuevas) y las alternativas descartadas. Lo que manda en cada caso está en el ADR 009; este ADR sigue mandando en todo lo demás.
- **Fecha:** 2026-12-06 (cifrado: 2026-12-10; alineación con lo implementado: 2026-12-11; clave en papel: 2026-12-12; instalador: 2026-12-18)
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
3. La API corre como **servicio de Windows con WinSW**, con la **cuenta de servicio virtual `NT SERVICE\kiosco-api`** (la crea Windows, sin contraseña y sin permisos de administrador; 2026-12-11), con inicio automático, reinicio si se cae y dependencia del servicio de PostgreSQL.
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
| WinSW | **2.12.0** (`WinSW.NET461.exe`, renombrado `kiosco-api.exe`) | Releases oficiales del proyecto WinSW en GitHub | Windows 10/11 ya traen .NET Framework 4.8. **No está firmado y el proyecto no publica sumas SHA-256** (2026-12-18, ADR 009 error 3): se fija `B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F` como valor por defecto de `-WinSwSha256` en `install-service.ps1` y en el manifiesto del instalador; un valor distinto hace frenar el script. Antes de cada entrega se compara con una segunda descarga desde otra red. |
| Google Drive para escritorio | La vigente | Google | Con la cuenta que indique el cliente (sección 13), con verificación en dos pasos. |
| `age` (cifrado de las copias, 6.7) | **1.3.2** (`age-v1.3.2-windows-amd64.zip`: `age.exe`, `age-keygen.exe`, `age-inspect.exe`) | Releases oficiales del proyecto `age` (FiloSottile/age) en GitHub | Tres `.exe` sueltos, sin instalador ni dependencias. `install-service.ps1` baja el `.zip` del release (o usa uno ya bajado con `-AgeZip`, para instalar sin internet), verifica su **SHA-256 fijo**, deja solo los tres `.exe` en `C:\kiosco\tools\age`, les quita la marca de "descargado de internet" (`Unblock-File`) y comprueba que `age --version` diga `v1.3.2`. No se actualiza sola: cambiar de versión es un cambio revisado (las copias de 1.3.2 se abren con cualquier `age` 1.3 o más nuevo). **SHA-256 fijados (2026-12-11):** Windows `.zip` `F48D8F8F9EBE903AB5027ED067652F2CC1DB94BC206976430133B905DCD8E8C7` (en `install-service.ps1`); Linux `age-v1.3.2-linux-amd64.tar.gz` `cbe24006683f8eb669266162894b9a522a1af52f2665fbc63a4bb032ed26ac10` (en CI). **Origen de los SHA-256:** el proyecto no publica un archivo de sumas y los `.exe` **no están firmados**; `backend` los calculó sobre archivos bajados por HTTPS del release oficial y `seguridad` confirmó el 2026-12-12 que coinciden con otra descarga del mismo release. **Confirmado (2026-12-18, ADR 009 error 4):** el SHA-256 del `.zip` de Windows coincide con el *digest* que muestra la página del release `v1.3.2` en GitHub; ya no es "confiar la primera vez". La comprobación con la prueba Sigsum que se había previsto no se hizo. |
| Código del sistema | Una versión etiquetada (`vX.Y.Z`) | **Paquete precompilado** que arma CI en `windows-latest` desde la etiqueta (`kiosco-app-vX.Y.Z-win-x64.zip`, con `node_modules` y lo compilado), publicado en GitHub Releases (ADR 009 5.5, decisión del dueño P-3) | El instalador lo verifica por SHA-256 y por hash de cada archivo; la PC **no** corre `npm ci` ni `npm run build` (instala sin internet). La instalación a mano y la guía 09 todavía usan el `.zip` del repositorio con `npm ci` y `npm run build`. |

### 1.1 Carpetas

```text
C:\kiosco\
  app\                  código de la versión instalada (zip descomprimido, npm ci, npm run build)
    .env                configuración real (permisos restringidos, sección 4)
  app-anterior\         la versión anterior, para volver atrás en una actualización (sección 9)
  data\
    uploads\            UPLOADS_DIR: adjuntos de compras (ADR 005)
    backup-tmp\         BACKUP_TMP_DIR: copias a medio escribir; el .dump en claro vive acá unos segundos (NO la sube Drive)
    restaurar\          descifrado para restaurar o para la prueba mensual (solo administradores; se vacía al terminar).
                        backup:test-restore la toma como hermana de BACKUP_TMP_DIR (misma carpeta padre)
    logs\               registro del servicio (WinSW, rotación por tamaño)
  tools\winsw\          kiosco-api.exe (WinSW) y kiosco-api.xml (su configuración)
  tools\age\            age.exe, age-keygen.exe, age-inspect.exe (AGE_BIN_DIR, 6.7)
  installer\            del instalador .exe (ADR 009): state.json y las carpetas run\, staging\, backup\ y logs\
                        (solo Administradores y SYSTEM; el servicio no tiene acceso)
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
- Contraseña del superusuario `postgres`: larga y al azar, **la guarda el dueño del kiosco fuera de la PC** (gestor de contraseñas o sobre cerrado). Solo se usa para instalar, restaurar y emergencias. Con el instalador (ADR 009, P-4): solo letras y números, 20 o más, distinta de las otras tres claves de la base.
- **Excepción acotada (2026-12-18, ADR 009 8.1):** el instalador de EDB solo recibe la clave de `postgres` por argumento. El instalador `.exe` le pasa una **clave de un solo uso** (32 caracteres al azar, generada en memoria, ocultada en su registro), y como **primera acción** al terminar EDB, después de comprobar que el `pg_hba.conf` que dejó EDB solo acepta `127.0.0.1` y `::1`, la reemplaza por el verificador de la clave real; después borra los registros de EDB en `%TEMP%`. Si se corta antes del reemplazo, se pasa al flujo de recuperación (ADR 009 8.2). Es la **única** clave que aparece en una línea de comandos (visible para administradores mientras corre EDB) y deja de servir en cuanto termina la instalación.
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

Nunca `trust`, **con una sola excepción acotada** (2026-12-18, ADR 009 8.2): para **recuperar la clave olvidada de `postgres`** en una PC con PostgreSQL ya instalado, el instalador abre durante segundos **una** línea temporal, solo para la base `postgres`, el usuario `postgres` y `127.0.0.1/32`: con **SSPI** y `pg_ident.conf` limitado a la cuenta de Windows de quien instala (la preferida, si se confirma en la VM) o, si SSPI no funciona, con `trust`. Con `kiosco-api` detenido, PostgreSQL en inicio manual mientras dura, **reinicio** del servicio al cerrar (corta toda conexión abierta en la ventana), comprobación de que entrar sin clave falla, y control de que no aparecieron superusuarios, roles, extensiones o funciones nuevas ni cambió `postgresql.auto.conf`. Fuera de ese flujo, nunca `trust` (ni `sspi`). Los valores de memoria se ajustan si la medición en la PC real (sección 10) lo pide.

### 2.3 Base y usuarios de base (deuda de seguridad de la etapa 1)

Tres usuarios de base, cada uno con lo mínimo:

| Usuario | Para qué | Puede | No puede | Dónde está su contraseña |
|---|---|---|---|---|
| `kiosco_owner` | **Dueño** de la base y de todas las tablas. Corre las migraciones (`prisma migrate deploy`) y el script de permisos. | Todo sobre la base del kiosco. **No** es superusuario. | Nada fuera de su base. | **No** está en el `.env` del servicio. La pide el script de actualización por consola (sección 9). La guarda el dueño junto con la de `postgres`. |
| `kiosco_app` | La **aplicación** (`DATABASE_URL`). | `SELECT`, `INSERT`, `UPDATE` en todas las tablas; `DELETE` **solo** en las tablas donde el código borra filas (hoy `sessions`; `base-datos` confirma la lista buscando `delete`/`deleteMany` en `apps/api/src`); `USAGE`/`SELECT` en las secuencias. En **`audit_logs`: solo `SELECT` e `INSERT`**. | `UPDATE`/`DELETE`/`TRUNCATE` en `audit_logs`; `TRUNCATE` en cualquier tabla; crear, cambiar o borrar tablas (`CREATE` en el esquema); `REFERENCES`, `TRIGGER`. | En el `.env` (lectura solo para el servicio y Administradores, sección 4). |
| `kiosco_backup` | Las **copias** (`BACKUP_DATABASE_URL`). | `SELECT` sobre las tablas y las secuencias del esquema `public` (lo que necesita `pg_dump`), y `ALTER DEFAULT PRIVILEGES FOR ROLE kiosco_owner` para que lo que creen las migraciones nazca legible. **No** es miembro de `pg_read_all_data` (B1, 2026-12-11). | Escribir cualquier cosa; leer catálogos del sistema con datos de otros usuarios (por ejemplo `pg_authid`, con los hashes de las contraseñas de todos los usuarios de base). | En el `.env`. |
- La base se crea con `ENCODING 'UTF8'`, `TEMPLATE template0`, dueña `kiosco_owner`, y con una configuración regional en español (`'es-AR'` o `'Spanish_Argentina.1252'`; en Windows PostgreSQL acepta UTF-8 con cualquier configuración regional). **Verificación obligatoria al instalar:** `SELECT lower('ÁÉÑ')` tiene que dar `áéñ` (los índices únicos de nombres usan `lower`, `modelo-datos.md` 2.4).
- **Por qué no `pg_read_all_data` (B1, 2026-12-11):** ese rol predefinido da lectura de **todas** las tablas de todas las bases, incluidos catálogos del sistema; con la contraseña de `kiosco_backup` (que está en el `.env`) se podrían leer los hashes de las contraseñas de `postgres` y `kiosco_owner`. Con `SELECT` solo sobre `public` alcanza para `pg_dump --no-owner --no-privileges`. **Contra:** si una migración crea un objeto que no hereda los permisos por defecto (otro esquema, o creado por otro usuario), la copia falla con "permiso denegado" hasta correr `db:grants`; por eso `update-db.ps1` lo corre siempre después de migrar, y la copia falla con aviso (nunca copia a medias en silencio).
- **Usuarios sin contraseña al crearlos (B2, 2026-12-11):** `setup-database.sql` crea los tres usuarios **sin contraseña** y las contraseñas se ponen después, dentro de una sesión de `psql` como `postgres`, con `\password kiosco_owner`, `\password kiosco_app` y `\password kiosco_backup` (no muestra lo que se escribe y manda la clave ya cifrada). **Por qué:** pasarlas con `-v owner_pw=...` en la línea de comandos las dejaba en el historial de PowerShell y podían quedar en el registro de PostgreSQL. Mientras no tienen contraseña, no pueden entrar (con `scram-sha-256` se rechaza la clave vacía). El script se puede volver a correr sin tocar contraseñas ya puestas, y si una instalación anterior le dio `pg_read_all_data` a `kiosco_backup`, se lo quita.
- **Con el instalador (2026-12-18, ADR 009 7.3):** en lugar de `\password` (que pide la clave por la consola y no se puede automatizar), el instalador calcula el **verificador SCRAM-SHA-256 del lado del cliente** (lo mismo que hace `\password`: la clave no viaja a PostgreSQL) y lo aplica con `ALTER ROLE ... PASSWORD '<verificador>'` enviado a `psql -X -v ON_ERROR_STOP=1` por la **entrada estándar** (nunca `-c` ni argumentos), precedido de `SET log_statement = 'none'` y similares para que no quede en el registro de PostgreSQL. A mano, `\password` sigue valiendo.
- `REVOKE CREATE ON SCHEMA public FROM PUBLIC` y `REVOKE ALL ON DATABASE kiosco FROM PUBLIC`; `GRANT CONNECT` solo a los tres usuarios.
- **Base `kiosco_prueba`** (para la prueba mensual de restauración, 6.7.9): la crea el mismo `setup-database.sql`, vacía, dueña `kiosco_owner` y con `CONNECT` **solo** para `kiosco_owner` (`kiosco_app` y `kiosco_backup` no se conectan).
- Los permisos se aplican con un script **repetible** (`apps/api/prisma/sql/grants.sql`, `npm run db:grants`) que se corre **después de cada migración** con `kiosco_owner`: parte de cero (`REVOKE ALL`, así también quita permisos que sobren), `GRANT ... ON ALL TABLES/SEQUENCES`, el `REVOKE` de `audit_logs`, el `DELETE` de la lista y `_prisma_migrations` fuera del alcance de `kiosco_app`. Además, `ALTER DEFAULT PRIVILEGES FOR ROLE kiosco_owner` para que una tabla nueva ya nazca con `SELECT, INSERT, UPDATE` para `kiosco_app` y con `SELECT` para `kiosco_backup`.
- **Por qué no se hace dentro de las migraciones:** en desarrollo y en CI hay un solo usuario (`kiosco`) y los usuarios de base no existen; una migración con `GRANT ... TO kiosco_app` fallaría. El script aparte se corre solo en la PC del kiosco (y qa lo prueba en una base de test donde crea los usuarios, sección 12).
- **Migraciones con otro usuario:** `prisma.config.ts` suma `PRISMA_TARGET=migrate`, que toma la URL de `MIGRATION_DATABASE_URL` (como ya hace `PRISMA_TARGET=test` con `DATABASE_URL_TEST`). Esa variable **no** va en el `.env`: la arma el script de actualización en la consola con la contraseña que se escribe en ese momento. En desarrollo no cambia nada.
- **Extensiones:** `unaccent` y `pg_trgm` ya se crean en la migración de la etapa 2. Desde PostgreSQL 13 las dos son "confiables": las puede crear el dueño de la base sin ser superusuario. Verificación al instalar: `SELECT name FROM pg_available_extensions WHERE name IN ('unaccent','pg_trgm')` devuelve las dos, y después de migrar, `SELECT unaccent('Café')` da `Cafe`.

**Pros:** si alguien tomara control del proceso de Node, no podría borrar ni editar la auditoría, ni borrar tablas; las copias no pueden escribir nada. **Contras:** un script más en cada actualización y una contraseña más que guardar. **Descartado:** un solo usuario dueño para todo (lo que hay en desarrollo): no cumple la deuda de la etapa 1.

## 3. La API como servicio de Windows

### 3.1 Opciones

| Opción | A favor | En contra |
|---|---|---|
| **WinSW 2.12** (elegida) | Un `.exe` y un **archivo XML de configuración que se guarda en el repo** (`deploy/windows/kiosco-api.xml`): se revisa, se compara y se reinstala igual. Funciona con cualquier cuenta de servicio (se usa una virtual, 3.3), reinicio ante fallas (`onfailure`), dependencia de PostgreSQL (`depend`), variables de entorno, registro con rotación por tamaño, tiempo de parada. Licencia MIT. | La 3.x sigue en "alpha" (se usa la 2.12, estable). Necesita .NET Framework 4.6.1+ (viene en Windows 10/11). |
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
- **Sin `<serviceaccount>`** (2026-12-11): el XML del repo no lleva cuenta ni contraseña. WinSW instala el servicio (queda registrado como `LocalSystem`) y `install-service.ps1`, **antes de iniciarlo**, lo pasa a la cuenta virtual con `sc.exe config kiosco-api obj= "NT SERVICE\kiosco-api"` y activa su identificador propio con `sc.exe sidtype kiosco-api unrestricted` (así se le pueden dar permisos de carpetas por nombre). Recién después aplica los permisos (3.3) e inicia el servicio. Si alguno de esos pasos falla, el script se corta sin iniciarlo.
- **Dónde se guardan las descargas de WinSW y de `age` (revisión de `seguridad`, 2026-12-12, hallazgo medio):** en una carpeta **solo para administradores**: la carpeta Descargas del perfil del administrador (`C:\Users\<administrador>\Downloads`, con la sesión de Windows del administrador iniciada al bajarlas; si se traen en un pendrive desde otra PC, se copian ahí antes de instalar). **Nunca** en una carpeta nueva en la raíz de `C:` (como `C:\descargas`): las subcarpetas nuevas de `C:\` heredan "Usuarios autenticados: Modificar", así que el usuario diario podría **reemplazar el archivo entre que se verifica el SHA-256 y se copia** a `C:\kiosco\tools` (y el servicio ejecutaría ese programa con acceso a la copia en claro, M2). **Además** (cambio de `backend` en `install-service.ps1`, 2026-12-12): el script **primero copia** el `.exe` de WinSW y el `.zip` de `age` (o baja el `.zip` directamente ahí) a una carpeta de trabajo dentro de `C:\kiosco\tools\winsw`, comprueba que esa carpeta solo dé permisos a Administradores y SYSTEM, **verifica el SHA-256 sobre esa copia** y usa solo la copia. Así, aunque el original esté en una carpeta mal protegida, lo que se verifica es exactamente lo que se instala. Las dos medidas juntas: la carpeta de Descargas evita que alguien cambie el archivo antes (por ejemplo, entre que se mira el SHA-256 a mano y se corre el script); la copia bloqueada cierra el hueco dentro del script. La sección 10 verifica los permisos de la carpeta de descargas con `icacls`. **El instalador `.exe` (2026-12-18, ADR 009 5.5) sigue la misma regla** para todo lo que baja o toma de un pendrive (PostgreSQL, Node, WinSW, `age`, el paquete del código): primero lo copia a `C:\kiosco\installer\staging\` (solo Administradores y SYSTEM), verifica el SHA-256 **sobre esa copia** y usa solo la copia. Lo mismo con sus propios scripts: los copia a `C:\kiosco\installer\run\` y los verifica contra la lista de hashes que trae adentro antes de correrlos.

### 3.3 Cuenta del servicio (deuda de seguridad de la etapa 1; B3, cambiado el 2026-12-11)

- **Cuenta de servicio virtual `NT SERVICE\kiosco-api`.** Windows la crea sola cuando existe el servicio `kiosco-api` y la borra si se borra el servicio. **No tiene contraseña** (nadie la tiene que guardar ni cambiar), no es administrador y **no se puede usar para entrar a Windows**. Su identificador sale del nombre del servicio, así que al reinstalar el servicio los permisos de carpetas siguen valiendo.
- **Por qué cambió (hallazgo B3 de la revisión de `seguridad`):** antes era un usuario local `kiosco-svc` con contraseña al azar. Con la cuenta virtual: no hay contraseña que escribir al instalar ni que guardar (no puede quedar en el historial de la consola ni en la configuración de WinSW); la cuenta no sirve para iniciar sesión, también en Windows Home (donde no se puede "denegar inicio de sesión local"); y no hay un usuario más que administrar. Es lo que Windows prevé para un servicio que solo trabaja en la propia PC. **Contras:** no se puede "entrar como" esa cuenta para probar permisos (`runas` no sirve): se verifican mirando los permisos con `icacls` o la pestaña "Acceso efectivo" (sección 10). Para la base no cambia nada: la API se conecta por `127.0.0.1` con usuario y contraseña de base (2.3). **Descartado:** `LocalService` (cuenta compartida con otros servicios de Windows: los permisos que se le den a ella los reciben todos) y `LocalSystem` (tiene control total de la PC).
- Si quedó el usuario `kiosco-svc` de una instalación anterior, ya no se usa: se borra (`Remove-LocalUser kiosco-svc`).
- **`C:\kiosco` sin herencia (B4):** el script crea `C:\kiosco` y le quita la herencia **antes** de crear lo demás, dejando solo Administradores y SYSTEM; así no hereda nada de `C:\` (por ejemplo, "Usuarios: lectura"). Cada carpeta de abajo recibe solo los permisos de la tabla. El servicio puede atravesar `C:\kiosco` y `C:\kiosco\data` sin permiso de lectura sobre ellas (Windows da "omitir comprobación de recorrido" a todas las cuentas); la sección 10 lo verifica igual.
- **Enlaces rechazados (B4):** antes de aplicar permisos, el script rechaza cualquier carpeta de la instalación que sea un enlace (junction o enlace simbólico): `icacls` cambiaría los permisos del lugar al que apunta (por ejemplo, otra carpeta del disco) y no los de la carpeta esperada.
- **ACL armadas desde cero (2026-12-18, ADR 009 5.1.2 y error 2, revisión de `seguridad` A2):** `icacls /inheritance:r` seguido de `/grant:r` **no** deja "solo lo indicado": corta la herencia y reemplaza los permisos de las cuentas nombradas, pero **conserva** cualquier entrada explícita de otra cuenta (por ejemplo, una "Usuarios: Modificar" puesta a mano en una `C:\kiosco` que ya existía), y en dos llamadas separadas puede dejar la carpeta un instante sin permisos (error 2 de la instalación real). Por eso cada carpeta y el `.env` reciben una ACL **nueva** (protegida, sin herencia, con dueño Administradores y solo las reglas de la tabla) aplicada en **una sola** llamada con `SetAccessControl` de .NET, y después se lee y se compara regla por regla. Si `C:\kiosco` ya existía sin el estado del instalador, todo lo de abajo se restablece antes (`icacls /reset /T`) y se trata como no confiable (ADR 009 5.1.2).
- **Permisos de carpetas** (se aplican en el script de instalación con ACL desde cero, sin herencia; cada operación se controla y el script se corta si una falla):

| Carpeta o archivo | Administradores y SYSTEM | `NT SERVICE\kiosco-api` | Usuario de Windows del kiosco |
|---|---|---|---|
| `C:\kiosco` (raíz) y `C:\kiosco\data` | Control total | Sin permiso propio (solo atraviesa) | Sin acceso |
| `C:\kiosco\app` | Control total | Lectura y ejecución | Sin acceso |
| `C:\kiosco\app\.env` | Control total | **Solo lectura** | **Sin acceso** |
| `C:\kiosco\data\uploads`, `backup-tmp`, `logs` | Control total | Modificar | Sin acceso |
| `C:\kiosco\data\restaurar` | Control total | **Sin acceso** (solo administradores) | Sin acceso |
| `C:\kiosco\tools\winsw` y `C:\kiosco\tools\age` | Control total | **Lectura y ejecución** (nunca escritura; M2) | Sin acceso |
| `C:\kiosco\installer` y sus subcarpetas `run`, `staging`, `backup`, `logs` (2026-12-18, ADR 009) | Control total (**solo** Administradores y SYSTEM) | **Sin acceso** | Sin acceso |
| `C:\KioscoCopias` | Control total | Modificar | **Lectura** (Google Drive para escritorio corre con el usuario de Windows y tiene que poder leerla; desde el 2026-12-10 solo hay archivos cifrados, 6.7). El script lo da con `-DailyUser`. |

- **`backup-tmp`** es la única carpeta donde la copia de la base está **en claro**, unos segundos (6.7.8). Por eso el usuario de Windows del kiosco no tiene ningún acceso, y se marca "no indexar" (`attrib +I`).
- **`tools` (M2):** el servicio necesita **leer y ejecutar** WinSW, su XML y `age`, y nada más. No la puede modificar nadie más que un administrador: si alguien pudiera reemplazar `age.exe` por otro programa, ese programa recibiría la copia en claro. Mientras se instalan las herramientas, las dos carpetas quedan solo para administradores; el permiso del servicio se agrega al final. Lo mismo vale para `C:\Program Files\PostgreSQL\16\bin` (de fábrica, solo administradores).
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
| `BACKUP_AGE_RECIPIENT` | `age1pq1…` (una línea de **1.959 caracteres** con `age` 1.3.2; la escribe `set-backup-key.ps1`, 6.7.5) | **Obligatoria si hay `BACKUP_DIR`.** Tiene que empezar con `age1pq1` (clave pública post-cuántica). Si empieza con `AGE-SECRET-KEY-` es la **privada** pegada por error: se rechaza (6.7.7). Al arrancar, `age` cifra un texto de prueba con ella. | Clave **pública** con la que se cifra todo lo que va a `BACKUP_DIR` y `BACKUP_EXTRA_DIR` (6.7). Sirve para cifrar, **no** para abrir. |
| `AGE_BIN_DIR` | `C:\kiosco\tools\age` | Si está, tiene que contener `age(.exe)` y `age-inspect(.exe)`. Vacía = se buscan en el `PATH` (desarrollo y CI). | Dónde está `age` (como `PG_BIN_DIR`). |

- **Se elimina `BACKUP_KEEP`** (`modelo-datos.md` 6 lo tenía en 30 mientras H-18 estaba pendiente): H-18 b quedó como una regla fija (7 y 30 días), que va como constantes en el código, con su test. Si el dueño algún día quiere otros números, se cambian ahí.
- **Las copias no frenan el arranque:** si la configuración de copias está mal (falta `pg_dump` o `age`, falta la clave pública, la carpeta no se puede escribir, distinta unidad), la API **arranca igual** y la pantalla muestra "Copias de seguridad sin configurar o con error" a encargado y dueño (`copias-y-auditoria.md` 2). Es a propósito distinto del criterio "falla cerrada" del ADR 003: un error de copias no puede dejar al kiosco sin vender (NF-17); un error de red o de claves sí, porque abriría de más.
- Valores de la red que se cargan al instalar (ADR 003 punto 11): `LOCAL_CIDRS` con la subred del WiFi (ej. `127.0.0.1/32,::1/128,192.168.1.0/24`) y `LOCAL_ALLOWED_HOSTS` con la IP fija de la PC. `JWT_SECRET` nuevo, generado en la PC. `UPLOADS_DIR=C:\kiosco\data\uploads`. `BCRYPT_COST` según la medición (sección 10).

## 5. Red: un solo puerto y firewall

- La API sirve `/api` y las pantallas compiladas (`apps/web/dist`) en el mismo puerto (ADR 001 punto 4). `backend` verifica que en producción la API encuentra `apps/web/dist` y devuelve `index.html` para las rutas de las pantallas (si no está compilada, no arranca con un mensaje claro).
- **Reserva de IP** para la PC en el router (DHCP), así las tablets siempre entran a la misma dirección (ADR 003 punto 9).
- **Firewall de Windows** (`deploy/windows/firewall.ps1`, se puede volver a correr): una sola regla de entrada nueva: TCP `LOCAL_PORT` (3000), perfil **Privado**, **dirección remota = la subred del WiFi** (la misma de `LOCAL_CIDRS`; el script rechaza `0.0.0.0/…`). La red WiFi del local tiene que estar marcada como "Privada" en Windows. Ninguna regla para 5432 (PostgreSQL) ni para 3001 (puerta remota, solo escucha en la propia PC).
- El script además **borra** (2026-12-11): las reglas de entrada que abren el **5432** (las puede dejar el instalador de PostgreSQL) y las reglas de entrada **de programa** para `node.exe`. Estas últimas las crea Windows solo cuando alguien acepta el aviso "Permitir acceso" la primera vez que corre Node: dejan entrar a Node por cualquier puerto y desde cualquier red, y harían inútil la regla de la subred. **Contra:** si en esa PC se usara Node para otra cosa que necesite recibir conexiones, su regla también se borra (en la PC del kiosco no debería haber nada así).
- **Con el instalador (2026-12-18, ADR 009 8.3):** `firewall.ps1` también borra las reglas de entrada **de programa** de `postgres.exe` y `pg_ctl.exe`, y cualquier otra regla de entrada que permita el 3000 o el 3001 que no sea la del kiosco.
- Sin puertos abiertos en el router (ADR 003 punto 12); la **Etapa 10** suma Tailscale (era la 9 hasta que se agregó la del instalador, 2026-12-18).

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
- **No protege** (riesgos que quedan, para `seguridad`): (1) a alguien con la cuenta de **administrador** de Windows (puede leer la base y el `.env` directamente): por eso el usuario diario tiene que ser estándar (3.3); (2) que alguien **borre** copias desde la web de Drive con la sesión de Google de la PC (las copias de la PC no se borran por eso, y la del pendrive tampoco); (3) los datos **en la base** misma, que siguen en claro en el disco de la PC (protegidos por los permisos de Windows de la carpeta de datos de PostgreSQL, que el manual verifica en la sección 10); (4) **`age` no prueba quién hizo la copia** (revisión de `seguridad`, 2026-12-12, B-2): cifra con la clave **pública**, que no es secreta y está en `CLAVE-PUBLICA.txt` en Drive. Quien tenga la cuenta de Google puede armar un `.dump.age` **falso pero válido** (se abre con la clave del dueño y pasa `pg_restore --list`), con datos cambiados (por ejemplo, otro hash de contraseña para el dueño) y una fecha en el nombre que lo haga parecer "el más reciente", y subirlo a Drive. En una restauración en una PC nueva desde Drive se elegiría ese. Por eso, al restaurar (sección 7, paso 1): **se prefiere la copia del pendrive**; si se usa la de Drive, se revisa en la actividad de Drive que la subió la PC del kiosco, se compara su SHA-256 con la del pendrive si está en los dos lugares, y se desconfía de fechas futuras. Además, el paso 3 de la sección 7 corre `pg_restore` conectado como `postgres`: una copia falsa podría traer instrucciones dañinas para la base, no solo datos falsos. Queda anotado para `seguridad` (posible mejora: restaurar conectado como `kiosco_owner`, sin superusuario).

#### 6.7.2 Herramienta: `age` 1.3.2 con clave post-cuántica

| Opción | A favor | En contra |
|---|---|---|
| **`age` 1.3.2, binario oficial** (elegida) | Formato **abierto y documentado** (`age-encryption.org/v1`) con varias implementaciones independientes (Go, Rust, JavaScript): una copia de hoy se va a poder abrir dentro de diez años aunque este sistema ya no exista. Tres `.exe` sueltos para Windows, sin instalador. Restaurar a mano es **un solo comando**. Cifra por partes (no carga el archivo entero en memoria) y detecta cualquier archivo alterado o cortado. Desde la 1.3 tiene claves **post-cuánticas** (`age-keygen -pq`, híbridas ML-KEM-768 + X25519): una copia guardada hoy no queda expuesta si en unos años aparecen computadoras cuánticas. La clave privada es **una sola línea corta** con dígito verificador: con la 1.3.2, **77 caracteres** (`AGE-SECRET-KEY-PQ-1` + 58); el archivo que genera `age-keygen -pq` pesa **2.084 bytes** porque incluye comentarios y la clave pública. Se puede **imprimir o copiar en papel** (solo la línea `AGE-SECRET-KEY-PQ-1…`). Licencia BSD. | Es un programa más para instalar y verificar (como WinSW). La clave pública post-cuántica es larga (**1.959 caracteres**, `age1pq1…`): por eso la escribe un script en el `.env` (6.7.5), nunca se tipea. |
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

- **Dónde:** en `BACKUP_AGE_RECIPIENT` del `.env` (solo lectura para `NT SERVICE\kiosco-api`, sin acceso para el usuario diario, control total solo para administradores; 3.3). Una copia informativa en `BACKUP_DIR\CLAVE-PUBLICA.txt` (y en el pendrive), que escribe el servicio.
- **Quién la puede cambiar:** solo alguien con la cuenta de **administrador** de Windows, con `set-backup-key.ps1` y reiniciando el servicio. No hay pantalla ni ruta de la API para cambiarla (una sesión robada podría poner su propia clave y leer las copias siguientes).
- **Cuándo se cambia:** si se pierde **una** de las dos copias de la clave privada, o si alguien pudo verla. Se genera un par nuevo (6.7.5, pasos 1 a 7) y las dos copias nuevas reemplazan a las viejas. Las copias hechas con la clave vieja siguen abriéndose con la copia vieja que quedó, hasta que la retención las borre (30 días); el manual dice que la copia vieja se destruye recién después de esos 30 días (o enseguida, si la clave quedó expuesta).
- **Qué hace el servicio cuando la clave cambió** (la del `.env` es distinta de la de `CLAVE-PUBLICA.txt`): en la siguiente copia, (1) cifra la base con la clave nueva; (2) **vuelve a cifrar todo el espejo** desde `UPLOADS_DIR` con la clave nueva (reemplaza cada `<nombre>.age` por uno nuevo, de a uno, con `.tmp` y renombre); (3) con todo el espejo ya cifrado con la clave nueva, registra en la auditoría `BACKUP_KEY_CHANGED` (`channel = SCRIPT`, sin usuario, `entityType = Backup`, `details` con el final de la clave vieja y de la nueva); (4) **recién después** escribe la clave nueva en `CLAVE-PUBLICA.txt`. Si se corta en el medio del recifrado, o si la base no acepta el registro de auditoría, `CLAVE-PUBLICA.txt` queda con la clave vieja y **la próxima copia repite** el recifrado y el registro. Así el dueño ve en el visor si alguien cambió la clave sin avisarle.
- **Por qué la auditoría va antes que el archivo (corregido el 2026-12-11; antes decía al revés):** `CLAVE-PUBLICA.txt` es lo que el servicio usa para notar el cambio. Si se escribiera primero y después fallara la auditoría, la próxima copia ya no vería ningún cambio y el registro `BACKUP_KEY_CHANGED` **se perdería para siempre**, justo el aviso que tiene que ver el dueño. En este orden, lo peor que puede pasar es un registro **repetido** (la auditoría se guardó pero el archivo no se pudo escribir) y volver a cifrar el espejo una vez más. Los `.age` de `adjuntos-borrados\` quedan con la clave vieja (no hay original para volver a cifrar) y se van a los 30 días.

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

- `C:\kiosco\data\backup-tmp`: sin herencia de permisos; control total para Administradores y SYSTEM, **Modificar** para `NT SERVICE\kiosco-api`, **ningún acceso** para el usuario de Windows del kiosco (3.3). El script de instalación lo aplica con `icacls` y la sección 10 lo verifica entrando como el usuario diario.
- Está **fuera** de `BACKUP_DIR` (la API ya lo exige) y **fuera** de cualquier carpeta que respalde Google Drive (el manual lo verifica en la configuración de Drive).
- Se marca "no indexar" (`attrib +I`), para que la búsqueda de Windows no guarde nada de su contenido.
- El `.dump` en claro vive ahí lo que tarda `pg_dump` + `pg_restore --list` + `age` (segundos a un minuto) y se borra en el `finally`. Si se corta la luz justo en ese momento, queda hasta el próximo arranque, que borra todos los `.partial` (6.3).
- **No se "pisa" el archivo antes de borrarlo:** en discos SSD no sirve, y el riesgo es el mismo que el de la base misma, que está en claro en el mismo disco con permisos parecidos (6.7.1).
- `C:\kiosco\data\restaurar` (para restaurar y para la prueba mensual) tiene permisos todavía más cerrados: solo Administradores y SYSTEM (el servicio tampoco entra). Está **al lado** de `backup-tmp` (misma carpeta padre): `backup:test-restore` no tiene variable propia, la calcula a partir de `BACKUP_TMP_DIR`.

#### 6.7.9 Prueba de restauración mensual (decisión del dueño, 2026-12-10)

La PC no puede comprobar que una copia cifrada se abre (no tiene la clave privada): **la única prueba real es abrirla con la clave del dueño**. Por eso, cada mes:

- **Quién:** el dueño (o quien instaló, con el dueño y su clave). **Dónde:** en la PC del kiosco, en "PowerShell como administrador" (pide la contraseña de administrador de Windows). **Cuánto:** unos 10 minutos, con el kiosco abierto (no frena la venta: trabaja sobre otra base).
- **Comando:** `npm run backup:test-restore -- --key E:\clave-copias-kiosco.txt` (o `--key-prompt` para tipear la clave del papel). Opcional `--file <ruta a un .dump.age>` para probar una copia descargada de Google Drive (recomendado de vez en cuando: prueba también que Drive las sube).
- **`--key-prompt`: la clave del papel nunca toca el disco (corregido el 2026-12-12; antes este punto describía un archivo temporal dentro de `restaurar\`, que el código ya no usa):** lo tipeado no se muestra en pantalla, se valida (`AGE-SECRET-KEY-PQ-1` + letras del alfabeto de la clave; se aceptan minúsculas y espacios) y se pasa a **mayúsculas**, porque `age` 1.3.2 **rechaza** la clave en minúsculas (comprobado en Linux con la 1.3.2). Después se le entrega a `age-keygen -y -` y a `age --decrypt --identity -` por la **entrada estándar**: no se escribe en ningún archivo, ni siquiera unos segundos. Así que **no hay ninguna excepción** a la regla de 6.7.5 y 7 ("la clave privada nunca se escribe en el disco `C:`"). Lo comprueba el test de integración de `backup:test-restore` (busca la clave en la carpeta de trabajo y en la temporal antes de cada llamada a `age`, y en los argumentos). **Lo que queda** (riesgo aceptado, igual que con el pendrive): la clave vive en la memoria del proceso mientras corre, y Windows podría pasar esa memoria al archivo de paginación; solo lo aprovecharía alguien con la cuenta de administrador, que de todos modos ya tiene acceso a todo (6.7.1).
- **Qué hace:**
  1. Saca la clave pública de la privada y la compara con `BACKUP_AGE_RECIPIENT`. Si no coinciden: "Esta clave no es la que usa el sistema" (falla). Así también se descubre si alguien cambió la clave del `.env`.
  2. Toma la copia más nueva de `BACKUP_DIR\bases\` (o la de `--file`), la descifra en `C:\kiosco\data\restaurar\` (la carpeta hermana de `BACKUP_TMP_DIR`, 6.7.8) y corre `pg_restore --list`.
  3. Pide la contraseña de `kiosco_owner` (sin mostrarla) y restaura en la base **`kiosco_prueba`** (base fija, vacía, dueña `kiosco_owner`, creada al instalar por `setup-database.sql`): vacía su esquema, `pg_restore --exit-on-error --no-owner --no-privileges`, y cuenta productos y ventas y busca la última venta (`max(created_at)` de `sales`), que tiene que ser anterior a la hora de la copia **más 5 minutos de tolerancia**. **Por qué la tolerancia (2026-12-11):** la hora del nombre es la del **inicio** de la copia (se elige después de tomar el bloqueo) y `pg_dump` toma su foto de la base unos segundos después; una venta de esos segundos figura "después" de la hora del nombre sin que haya nada mal. Cinco minutos cubren ese margen con holgura; una venta horas o días posterior (copia con el nombre cambiado o reloj muy mal) sigue haciendo fallar la prueba.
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

0. **Qué hace falta:** la **clave privada** (pendrive, o el papel), la cuenta de administrador, las contraseñas de `postgres` y `kiosco_owner`, y `age` en `C:\kiosco\tools\age` (en una PC nueva se instala como en la sección 1 antes de restaurar). La clave privada **nunca se escribe en el disco `C:`** (6.7.5): si está en el pendrive, se usa desde el pendrive (`--identity E:\...`); si está en **papel**, se tipea en la consola y le llega a `age` por la **entrada estándar** (7.1). Nunca con el Bloc de notas de Windows 11 (6.7.5).
1. **Elegir la copia:** la más reciente antes del problema, en `C:\KioscoCopias\bases\` (o en el pendrive, o descargada de Google Drive en una PC nueva: el archivo `.dump.age` y la carpeta `adjuntos`). Para saber con qué clave está cifrado el espejo: `CLAVE-PUBLICA.txt` (sus últimos 8 caracteres están anotados en la hoja de la clave).
   - **Origen de la copia (B-2, 6.7.1 punto 4):** en una PC nueva, **preferir la copia del pendrive** de copias (`BACKUP_EXTRA_DIR`): solo la puede tocar quien lo tiene en la mano. Si se usa una bajada de Google Drive: (a) mirar en el panel de **actividad** de Drive que ese archivo lo subió la PC del kiosco (Drive para escritorio) y no se subió desde la web u otro equipo **(comprobar en la PC: qué muestra la actividad en cada caso)**; (b) si la misma copia está también en el pendrive, comparar `Get-FileHash -Algorithm SHA256` de las dos: tienen que ser iguales; (c) **desconfiar de una fecha futura** en el nombre o de una copia "más nueva" que la última que muestra la pantalla Copias o la auditoría: no usarla y avisar al dueño.
2. **Descifrar** a la carpeta de trabajo, que solo pueden leer los administradores:
   `C:\kiosco\tools\age\age.exe --decrypt --identity E:\clave-copias-kiosco.txt --output C:\kiosco\data\restaurar\<nombre>.dump C:\KioscoCopias\bases\<nombre>.dump.age`
   - **Siempre con `--output`; nunca con `>` en PowerShell**: en Windows PowerShell 5.1, `>` convierte el archivo a texto y lo **arruina** sin avisar.
   - Si dice que ninguna clave coincide (`no identity matched any of the recipients`), esa copia se cifró con otra clave (por ejemplo, antes de un cambio de clave, 6.7.6): usar la clave anterior o elegir otra copia.
   - Si dice que el archivo está dañado o cortado, elegir la copia anterior.
   - **Con la clave en papel:** en vez de `--identity E:\...`, la vía A de 7.1 (`--identity -` y la clave por la entrada estándar).
   - Comprobar: `pg_restore --list C:\kiosco\data\restaurar\<nombre>.dump` lista las tablas.
3. **Probar primero en otra base** (siempre): como `postgres`, `CREATE DATABASE kiosco_restaurada OWNER kiosco_owner ENCODING 'UTF8' TEMPLATE template0 LOCALE '<la misma de 2.3>'`; `pg_restore --exit-on-error --no-owner --no-privileges --role=kiosco_owner -d kiosco_restaurada C:\kiosco\data\restaurar\<nombre>.dump`; `npm run db:grants` apuntando a esa base. Revisar con `psql` que estén las últimas ventas (`SELECT max(created_at) FROM sales`).
4. **Si hay que reemplazar la base real:** detener el servicio `kiosco-api`; hacer una copia manual de lo que hay (`backup:now`, aunque esté rota, por las dudas); `ALTER DATABASE kiosco RENAME TO kiosco_antes_AAAAMMDD;` y `ALTER DATABASE kiosco_restaurada RENAME TO kiosco;`.
5. **Adjuntos:** `deploy\windows\restore-attachments.ps1 -KeyFile E:\clave-copias-kiosco.txt -From C:\KioscoCopias\adjuntos -To C:\kiosco\data\uploads`: descifra cada `<nombre>.age` a `<nombre>` en `UPLOADS_DIR` **sin pisar** lo que ya hay (cada uno a un `.tmp` y renombrado, siempre con `--output`), y al final aplica los permisos de `uploads` (3.3). Si se restauró una base vieja, los adjuntos más nuevos quedan "sin fila": la API solo lo avisa en el registro y no molesta (ADR 005 punto 5). Si hace falta uno borrado hace menos de 30 días, se usa el mismo script con `-From C:\KioscoCopias\adjuntos-borrados\AAAA-MM-DD`. **Con la clave en papel:** `-KeyPrompt` en lugar de `-KeyFile` (7.1; implementado el 2026-12-12, falta probarlo en Windows).
6. **Limpiar:** borrar el `.dump` descifrado de `C:\kiosco\data\restaurar\` (`Remove-Item`; no pasa por la papelera) y **retirar el pendrive de la clave** (o guardar el papel). Con la clave en papel, además, **cerrar la ventana de PowerShell** donde se tipeó (aunque 7.1 borra las variables, PowerShell no garantiza borrar enseguida el texto de la memoria de esa ventana).
7. Arrancar el servicio, abrir `GET /api/health`, entrar y revisar la última caja y las últimas ventas.
8. **En una PC nueva:** instalar todo como en las secciones 1 a 5 (con los tres usuarios de base y `age`), sin migrar, y restaurar como en los pasos 2 y 3 directamente con el nombre `kiosco`. Después, `set-backup-key.ps1` con la **misma** clave privada (así las copias nuevas se abren con la misma clave del dueño). `pg_restore` de la 16 lee copias de la 16; la PC nueva tiene que tener PostgreSQL 16 o más nuevo.

Las ventas posteriores a la copia **se pierden** (por eso se copia en cada cierre). El manual lo explica.

### 7.1 Restaurar con la clave en papel (2026-12-12)

**Cuándo:** el pendrive de la clave no está a mano, se rompió o se perdió, y lo que queda es la copia de papel (la recomendada como copia 2, 6.7.5). **Regla que no cambia:** la clave privada **no se escribe en el disco `C:`** (6.7.5), ni siquiera unos segundos.

**Antes de empezar: la transcripción de PowerShell tiene que estar apagada** (revisión de `seguridad`, 2026-12-12, B-3). Si una política de Windows la activa (o alguien corrió `Start-Transcript` en esa ventana), PowerShell copia a un archivo en `C:` todo lo que aparece en la consola: con el `Read-Host` visible que se usaba antes, la clave quedaba en ese archivo. Con la lectura oculta de abajo la clave no aparece en la consola, pero la transcripción igual registraría una clave pegada por error en la línea de comandos (el historial apagado de la línea 1 no cubre eso). Se comprueba con la sección 10 (fila "Transcripción apagada") y se trabaja en una ventana **nueva**. Si está activada por política, no se sigue hasta que un administrador la apague.

**Vía A (la elegida): la clave por la entrada estándar.** Es lo mismo que ya hacen `backup:test-restore --key-prompt` (6.7.9) y `restore-attachments.ps1 -KeyPrompt`, pero a mano. En "PowerShell como administrador", en una ventana nueva:

```powershell
Set-PSReadLineOption -HistorySaveStyle SaveNothing
$OutputEncoding = [Text.Encoding]::ASCII
$s = Read-Host 'Clave del papel (AGE-SECRET-KEY-PQ-1...; no se ve al tipear)' -AsSecureString
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
$k = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) -replace '\s', '').ToUpperInvariant()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); $s.Dispose()
$pub = $k | & C:\kiosco\tools\age\age-keygen.exe -y -
$pub.Substring($pub.Length - 8)
$k | & C:\kiosco\tools\age\age.exe --decrypt --identity - --output C:\kiosco\data\restaurar\<nombre>.dump C:\KioscoCopias\bases\<nombre>.dump.age
Remove-Variable -Name k, pub, s, b
```

- **Línea 1:** que esa ventana no guarde nada en el historial de PowerShell (`ConsoleHost_history.txt`, en `C:`). Lo tipeado en `Read-Host` no va al historial; esta línea cubre el error de pegar la clave en la línea de comandos por equivocación. **(comprobar en la PC: que después de todo el procedimiento la clave no aparece en `(Get-PSReadLineOption).HistorySavePath`.)**
- **Línea 2:** Windows PowerShell 5.1 le pasa el texto a los programas con la codificación de `$OutputEncoding`; si fuera UTF-8 con marca inicial (BOM), `age` no reconoce la clave ("unknown identity type"). En ASCII llega limpia. El fin de línea de Windows (CRLF) que agrega PowerShell **no molesta** (comprobado en Linux con la 1.3.2: con CRLF descifra, con BOM falla).
- **Líneas 3 a 6 (cambiado el 2026-12-12; antes era un `Read-Host` visible):** `-AsSecureString` hace que lo tipeado **no se vea** (aparecen asteriscos) y que no quede en una transcripción. Las líneas 4 y 5 pasan la clave a texto **solo en memoria** (igual que `restore-attachments.ps1`), le sacan los espacios y la pasan a mayúsculas (`age` 1.3.2 rechaza minúsculas). La línea 6 borra la copia intermedia (`ZeroFreeBSTR`) y descarta la lectura segura. **No** se escribe en ningún archivo: queda en la variable `$k`, en memoria, hasta la última línea. **En contra:** ya no se puede comparar con el papel letra por letra mientras se tipea; lo reemplaza el control de las líneas 7 y 8 (dígito verificador y últimos 8 caracteres).
- **Líneas 7 y 8:** `age-keygen -y` saca la clave pública de la privada. Si se tipeó mal, el dígito verificador lo detecta y `age-keygen` da error (volver a la línea 3 y repetir hasta la 6). Si anda, muestra los **últimos 8 caracteres**, que tienen que ser los de la hoja de la clave y los de `CLAVE-PUBLICA.txt` (paso 1 de la sección 7).
- **Línea 9:** descifra con `--identity -` ("la clave viene por la entrada estándar"). **Siempre con `--output`, nunca con `>`** (sección 7, paso 2). Para otra copia, se repite solo esta línea con otro nombre (antes de la última).
- **Línea 10:** borra las variables de la ventana. Igual se cierra la ventana al terminar: el texto de `$k` puede seguir en la memoria del proceso hasta que se cierra (mismo riesgo aceptado que en 6.7.9).
- **(comprobar en la PC)** que en Windows PowerShell 5.1 las líneas 3 a 6 y la tubería de las líneas 7 y 9 (`$k | & programa.exe` le entrega el texto a `age` por la entrada estándar) funcionan así. Si no anduviera, se usa la vía B.
- **Adjuntos (paso 5):** `restore-attachments.ps1 -KeyPrompt -From ... -To ...`. El script pide la clave una vez (sin mostrarla), hace las mismas comprobaciones y se la pasa a cada `age` por la entrada estándar. Implementado en `deploy/windows/restore-attachments.ps1` (2026-12-12); **falta comprobarlo en Windows** con PowerShell 5.1 (sección 10). Si la tubería no descifra en la PC real, los adjuntos se restauran con la vía B. Vale lo mismo sobre la transcripción apagada (el script lo advierte en un comentario, no lo comprueba).
- **Al terminar:** cerrar esa ventana de PowerShell (paso 6 de la sección 7).

**Por qué no tipear la clave directamente dentro de `age`** (`age --decrypt --identity -` sin la tubería, escribiendo la clave cuando arranca): `age` lee la clave hasta el **final de la entrada**, que en la consola de Windows se marca con Ctrl+Z y Enter (sin probar en PowerShell 5.1); hay que tipear los 77 caracteres **una vez por cada archivo** (uno por adjunto: imposible con cientos de fotos), y no se puede comprobar el final de la clave pública antes de descifrar. Descartado.

**Vía B (respaldo): rearmar la clave en un pendrive desde el papel.** Si la vía A o `restore-attachments.ps1 -KeyPrompt` no andan en la PC. La clave se escribe **directo en un pendrive vacío** (igual que cuando se generó, 6.7.5), nunca en `C:`. Vale lo mismo que en la vía A sobre la transcripción apagada; la lectura también es oculta (2026-12-12):

```powershell
Set-PSReadLineOption -HistorySaveStyle SaveNothing
$s = Read-Host 'Clave del papel (AGE-SECRET-KEY-PQ-1...; no se ve al tipear)' -AsSecureString
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
$k = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) -replace '\s', '').ToUpperInvariant()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); $s.Dispose()
Set-Content -LiteralPath E:\clave-copias-kiosco.txt -Value $k -Encoding Ascii
Remove-Variable -Name k, s, b
& C:\kiosco\tools\age\age-keygen.exe -y E:\clave-copias-kiosco.txt
```

- `E:` es el pendrive (comprobar la letra antes; **nunca** `C:`). La última línea muestra la clave pública: sus últimos 8 caracteres tienen que coincidir con la hoja. Después se restaura igual que con el pendrive del dueño (pasos 2 y 5 con `E:\clave-copias-kiosco.txt`). `Set-Content -Encoding Ascii` en Windows PowerShell 5.1 escribe sin BOM **(comprobar en la PC)**.
- **En contra:** queda **una copia más** de la clave (el pendrive nuevo). Si el pendrive original **se rompió**, este pasa a ser la copia 1 (y se prueba con `backup:test-restore`, 6.7.9). Si el original **se perdió** (alguien lo puede encontrar), vale 6.7.6: generar un par nuevo después de restaurar. Si el original solo no estaba a mano, qué hacer con esta tercera copia es una **pregunta abierta** para el dueño (ver al final).

## 8. Instalación desde cero (resumen para el manual)

**Desde el 2026-12-18 la instalación desde cero se hace con el instalador `.exe` del ADR 009**, que automatiza estos pasos (salvo la lista de control manual de ADR 009 6.5) llamando a los mismos scripts de `deploy/windows/`. Los pasos de abajo quedan como **respaldo a mano** y como referencia de qué hace cada paso del instalador.

1. Windows: región es-AR, zona Buenos Aires, **inicio rápido desactivado**, energía "nunca suspender", usuario diario no administrador, reserva de IP en el router, red WiFi como "Privada".
2. PostgreSQL 16 (sección 2): instalar, `postgresql.conf`, `pg_hba.conf`, reiniciar el servicio, script `deploy/windows/sql/setup-database.sql` como `postgres` (crea los tres usuarios **sin contraseña**, la base `kiosco`, la base `kiosco_prueba` y los `REVOKE`); después, en una sesión de `psql` como `postgres`, `\password kiosco_owner`, `\password kiosco_app` y `\password kiosco_backup` (nunca contraseñas en la línea de comandos, 2.3); verificación de `lower('ÁÉÑ')` y de las extensiones (el script las muestra al final).
3. Node 24 (`.msi`).
4. Código: descomprimir la versión en `C:\kiosco\app`, `npm ci`, `npm run build`, crear el `.env` desde `.env.example` (sección 4).
5. Migrar y permisos: `deploy/windows/update-db.ps1` (pide la contraseña de `kiosco_owner`; corre `db:migrate:deploy` con `PRISMA_TARGET=migrate` y `db:grants`).
6. Datos iniciales: `owner:reset` para el primer dueño; seed de producción **sin** datos de ejemplo (solo "Varios", medios de pago y la fila de configuración; `base-datos` separa el seed de ejemplo del de producción).
7. `deploy/windows/install-service.ps1` como administrador (con `-WinSwExe`, `-WinSwSha256`, `-DailyUser` y, sin internet, `-AgeZip`; los archivos, en la carpeta Descargas del administrador, nunca en `C:\descargas`, 3.2): `C:\kiosco` sin herencia y rechazo de enlaces, `age` 1.3.2 en `C:\kiosco\tools\age` (SHA-256 fijo), servicio con WinSW pasado a la cuenta virtual `NT SERVICE\kiosco-api` antes de iniciarlo, permisos de carpetas (`icacls`, incluidas `tools`, `backup-tmp` y `restaurar`), `attrib +I` en `backup-tmp` e inicio del servicio (3.2 y 3.3). Si quedó `kiosco-svc` de una instalación anterior, se borra.
8. Firewall: `deploy/windows/firewall.ps1 -Subnet <subred del WiFi>` (sección 5).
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
- [ ] Renombrar `C:\kiosco\app` a `app-anterior` (borrando la `app-anterior` vieja) y descomprimir la versión nueva en `app`; copiar el `.env` y **volver a aplicar los permisos de `app` y del `.env`** de la tabla de 3.3 (con `NT SERVICE\kiosco-api`). La carpeta nueva hereda de `C:\kiosco` solo Administradores y SYSTEM: sin este paso **el servicio no puede leer el código y no arranca**.
- [ ] `npm ci` y `npm run build`.
- [ ] `update-db.ps1` (migraciones + permisos).
- [ ] Iniciar el servicio; `GET /api/health` da `ok`.

**Después**
- [ ] Entrar, buscar un producto por código, ver la caja y un reporte.
- [ ] Mirar el registro del servicio (sin errores al arrancar) y el estado de las copias.

**Nota (2026-12-18):** cada versión trae también el paquete precompilado (sección 1). Usarlo para actualizar (en lugar de `npm ci` y `npm run build`) queda para el plan `update` del instalador (ADR 009 5.6), fuera de la Etapa 9; hasta entonces esta lista sigue igual.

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
| `age` no se puede reemplazar | Como el usuario diario: intentar escribir en `C:\kiosco\tools\age`. Para el servicio (la cuenta virtual no permite `runas`): `icacls C:\kiosco\tools\age` y `icacls C:\kiosco\tools\winsw`, o la pestaña "Acceso efectivo" con `NT SERVICE\kiosco-api` | Acceso denegado al usuario diario; el servicio figura solo con `(RX)`, nunca `(M)`, `(W)` ni `(F)`. |
| Sin clave pública | Vaciar `BACKUP_AGE_RECIPIENT`, reiniciar el servicio, cerrar una caja; después volver a ponerla | La API arranca, se vende, aviso rojo "falta la clave para cifrar"; no aparece **ningún** archivo nuevo en `C:\KioscoCopias`. |
| Prueba mensual | `npm run backup:test-restore` con la copia 1 y con la copia 2 de la clave | "Prueba OK" con las dos; la pantalla Copias muestra la fecha; `restaurar\` queda vacía y `kiosco_prueba` sin tablas. |
| Clave equivocada | `backup:test-restore` con una clave generada aparte | Falla en el paso 1 ("Esta clave no es la que usa el sistema"), sin descifrar nada. |
| Configuración regional | `SELECT lower('ÁÉÑ')`, `unaccent('Café')`, buscar "cafe" en el mostrador | `áéñ`, `Cafe`, encuentra "Café". |
| Sin internet | Cortar el router y reiniciar la PC | Se entra y se vende en la PC y en una tablet (ADR 003 punto 10). |

**Lo que `backend` no pudo probar (escrito y revisado en Linux, 2026-12-11).** Se prueba en la máquina virtual Windows **antes de la entrega**, con una instalación desde cero siguiendo la sección 8:

| Qué | Cómo | Criterio |
|---|---|---|
| Los 4 scripts `.ps1` | Correr `install-service.ps1`, `firewall.ps1`, `set-backup-key.ps1` y `restore-attachments.ps1` en PowerShell 5.1 como administrador; después correr cada uno **otra vez** | Terminan sin errores la primera vez y la segunda (son repetibles). Sin consola de administrador, cada uno se niega con "Hay que correr este script como Administrador". |
| Cuenta virtual del servicio | `sc.exe qc kiosco-api` y `sc.exe qsidtype kiosco-api`; `icacls` sobre `C:\kiosco`, `data`, `app`, `app\.env`, `uploads`, `backup-tmp`, `logs`, `restaurar`, `tools\winsw`, `tools\age` y `C:\KioscoCopias` | `SERVICE_START_NAME: NT SERVICE\kiosco-api` y SID `UNRESTRICTED`. Los permisos son **exactamente** los de la tabla de 3.3: sin herencia (`icacls` no muestra `(I)`), sin "Usuarios" ni "Usuarios autenticados", y `NT SERVICE\kiosco-api` donde corresponde. |
| WinSW sin `<serviceaccount>` | Instalar con el XML del repo; reiniciar la PC sin iniciar sesión | El servicio arranca solo con la cuenta virtual (no con `LocalSystem`) y `GET /api/health` da `ok`: Node puede atravesar `C:\kiosco` y `data` sin permiso de lectura sobre ellas, leer `app` y el `.env`, y escribir en `logs`. WinSW escribe su registro en `C:\kiosco\data\logs`. Detener el servicio corta limpio (parada ordenada en menos de 15 s). |
| Descarga y hash de `age` | `install-service.ps1` con internet y con `-AgeZip`; repetir con un `.zip` alterado (un byte cambiado) | Con el archivo bueno instala y `age --version` da `v1.3.2`; con el alterado se niega ("El SHA-256 de age no coincide"). Mismo resultado con un WinSW alterado. El script verifica el SHA-256 **sobre la copia** en la carpeta bloqueada (3.2), no sobre el original. |
| SHA-256 fijos de `age` 1.3.2 (**hecho para Windows el 2026-12-18**: coincide con el *digest* del release, ADR 009 error 4; queda como control de cada entrega) | En la VM: (1) bajar `age-v1.3.2-windows-amd64.zip` de la página del release `v1.3.2` en GitHub y correr `Get-FileHash -Algorithm SHA256` sobre él; (2) comparar con el **digest** (`sha256:...`) que muestra esa página junto al archivo; (3) bajarlo otra vez **desde otra red** (por ejemplo, los datos del celular) y comparar; (4) opcional: `gh attestation verify <zip> --repo FiloSottile/age`, solo si el release tiene atestaciones **(comprobar)**. Lo mismo con el `.tar.gz` de Linux que usa CI | Los SHA-256 de (1) y (3) son iguales al digest de (2) y a los fijados en la sección 1; si se usó (4), la verificación da correcta (`seguridad` ya confirmó el 2026-12-12 que coinciden con una descarga del release oficial). Los `.exe` **no están firmados**: este control es lo único que ata el archivo al proyecto. Si alguno no coincide, **no se entrega** y se avisa a `seguridad`. |
| Carpeta de las descargas | Con la sesión del administrador: `icacls "$env:USERPROFILE\Downloads"` (donde se guardaron WinSW y el `.zip` de `age`, 3.2) | Solo el administrador, `SYSTEM` y `Administradores`; **sin** "Usuarios", "Usuarios autenticados" ni el usuario diario. Y no existe `C:\descargas` (si existe de una prueba anterior, se borra). |
| Transcripción apagada (antes de 7.1 y de cualquier `-KeyPrompt` o `--key-prompt`) | `Get-ItemProperty HKLM:\SOFTWARE\Policies\Microsoft\Windows\PowerShell\Transcription -ErrorAction SilentlyContinue` (y lo mismo con `HKCU:`); en la ventana donde se va a tipear la clave, `Stop-Transcript` | La clave `Transcription` no existe o `EnableTranscripting` vale `0`; `Stop-Transcript` responde que no hay transcripción en curso. Si está activada por política, no se tipea la clave hasta que un administrador la apague. También conviene que el registro de módulos (`...\PowerShell\ModuleLogging`, `EnableModuleLogging`) esté apagado **(comprobar en la PC si registra valores de la tubería)**. |
| Copia subida desde la web de Drive (B-2) | En la VM, subir a mano un archivo a la carpeta de la computadora desde la web de Drive (si la web lo permite) y comparar su **actividad** con la de un `.dump.age` que subió Drive para escritorio | Anotar en la guía 10 cómo se distingue uno del otro. Si no se distinguen, la guía 10 dice que la copia del pendrive es la **única** de confianza para elegir la más reciente. |
| `attrib +I` | `attrib C:\kiosco\data\backup-tmp` | Muestra la marca `I` (no indexar). |
| Permisos de `restaurar` | Como el usuario diario abrir `C:\kiosco\data\restaurar`; mirar `icacls` | Acceso denegado; solo Administradores y SYSTEM (el servicio tampoco). |
| Rechazo de junction | Antes de instalar, crear `C:\kiosco\data\uploads` como junction (`mklink /J`) hacia otra carpeta de prueba y correr `install-service.ps1` | El script se corta con "es un enlace (junction o enlace simbólico)" **sin** cambiar los permisos de la carpeta de destino. Lo mismo con `restore-attachments.ps1 -To <junction>`. |
| Firewall | Crear a mano una regla de entrada de programa para `node.exe` y una para el 5432; correr `firewall.ps1 -Subnet <subred>`; probar desde una tablet y desde un equipo de otra red | Las dos reglas desaparecen; queda una sola regla "Kiosco - API (WiFi del local)", TCP 3000, perfil Privado, remota = la subred. La tablet entra; desde fuera de la subred, no. `-Subnet 0.0.0.0/0` se rechaza. |
| `set-backup-key.ps1` | Con la clave en un pendrive; repetir con la clave en `C:`, con una clave no post-cuántica y con un `.env` que ya tiene `BACKUP_AGE_RECIPIENT` | Escribe una sola línea `BACKUP_AGE_RECIPIENT` de 1.959 caracteres sin tocar las demás (mismos fines de línea), vuelve a dejar los permisos del `.env` como en 3.3 y muestra los últimos 8 caracteres. Con la clave en `C:` o no post-cuántica se niega. La clave privada no aparece copiada en ningún lado del disco `C:`. |
| `restore-attachments.ps1` | Restaurar `adjuntos` sobre una `uploads` con algunos archivos ya presentes; y desde `adjuntos-borrados\AAAA-MM-DD` | Descifra los que faltan (iguales byte a byte al original), **no pisa** los que ya están, no deja `.tmp`, y `uploads` queda con los permisos de 3.3. |
| `backup:test-restore --key-prompt` | Tipear la clave del papel en "PowerShell como administrador" (Windows PowerShell 5.1); probar también en minúsculas, con espacios y con un carácter mal | No se ve al tipear. "Prueba OK" con la buena (también en minúsculas y con espacios); con el carácter mal falla en el paso de la clave sin descifrar nada. La lectura oculta y la entrada estándar hacia `age.exe` y `age-keygen.exe` funcionan en Windows (en Linux ya lo prueba el test de integración). Al terminar, `C:\kiosco\data\restaurar` queda vacía y la clave no aparece en el historial de PowerShell (`(Get-PSReadLineOption).HistorySavePath`). |
| Restaurar con la clave en papel (7.1, vía A) | Seguir 7.1 en Windows PowerShell 5.1 con una copia de prueba (lectura con `-AsSecureString`); repetir con `$OutputEncoding` sin cambiar; repetir con `Start-Transcript` activo en una ventana de prueba y una clave de prueba | Al tipear se ven asteriscos y, en la transcripción de prueba, la clave **no** aparece. `$k \| & age-keygen.exe -y -` muestra la clave pública y `$k \| & age.exe --decrypt --identity - --output ...` descifra (el `.dump` lista tablas con `pg_restore --list`). Anotar si sin la línea de `$OutputEncoding` falla (si falla, la línea es obligatoria; si no, se deja igual). La clave no aparece en el historial ni en ningún archivo de `C:` (buscarla con `Select-String` en `C:\kiosco` y en el perfil del administrador). Si la vía A no anda, el manual usa la vía B. |
| `restore-attachments.ps1 -KeyPrompt` | Restaurar `adjuntos` con la clave tipeada; repetir con un carácter mal y con `-KeyPrompt` y `-KeyFile` juntos | Pide la clave una sola vez, sin mostrarla; muestra los últimos 8 de la clave pública; descifra igual que con `-KeyFile`. Con el carácter mal se corta **antes** de descifrar nada. Con los dos parámetros juntos, PowerShell se niega. |
| Restaurar con la clave en papel (7.1, vía B) | Rearmar la clave en un pendrive vacío con `Set-Content -Encoding Ascii` | El archivo del pendrive no tiene BOM (los primeros bytes son `AGE-`: `Format-Hex E:\clave-copias-kiosco.txt`) y `age-keygen -y` da los mismos últimos 8 caracteres. |
| `backup:test-restore --file` | Bajar un `.dump.age` desde la web de Google Drive y probarlo | "Prueba OK" con esa copia: prueba también que Drive sube los archivos completos. |
| Smart App Control y modo de lenguaje (2026-12-18, ADR 009 6.3, A3) | `Get-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy` (valor `VerifiedAndReputablePolicyState`) y, en "PowerShell como administrador", `$ExecutionContext.SessionState.LanguageMode` | `VerifiedAndReputablePolicyState` vale `0` (apagado); con `1` o `2` el instalador frena (WinSW y `age` no están firmados y se podrían bloquear). El modo de lenguaje es `FullLanguage`. |
| Conexión sin clave falla (2026-12-18, ADR 009 8.2) | Después de instalar, y después de una recuperación de la clave de `postgres`: `psql -X -w -h 127.0.0.1 -U postgres -d postgres -c "SELECT 1"` **sin** `PGPASSWORD` | Falla por autenticación. No alcanza con `pg_hba_file_rules` (mira el archivo, no lo que el servidor tiene cargado). |
| Conexiones cortadas al cerrar la ventana de recuperación (2026-12-18, ADR 009 8.2) | En la VM, durante la recuperación, abrir otra conexión como `postgres` (desde la misma cuenta, si la vía es SSPI) y dejarla abierta | Al cerrar la ventana (reinicio del servicio), esa conexión queda cortada. Con SSPI, un intento desde la cuenta del mostrador **no** entra durante la ventana. Si se apaga la VM con la ventana abierta, PostgreSQL no arranca solo y el instalador la cierra al volver a correrlo. |
| Búsqueda de claves en el registro de eventos (2026-12-18, ADR 009 12.2 y 12.3) | Con el registro de bloques de script de PowerShell y la auditoría de creación de procesos (con línea de comandos) prendidos, instalar con claves de prueba y buscar cada una en los eventos **4103 y 4104** ("Microsoft-Windows-PowerShell/Operational") y **4688** (Seguridad), en `%TEMP%`, `npm-cache\_logs` y el registro de PostgreSQL | No aparece ninguna, salvo la clave de un solo uso de EDB en el 4688 del instalador de EDB (excepción de 2.1, ya inválida). |
| Pruebas del instalador (2026-12-18) | ADR 009 12.3 (VM Windows 11 y 10, sin internet, cortes, PostgreSQL preinstalado con clave olvidada, `C:\kiosco` preexistente, `{tmp}` y DLL plantada, SmartScreen) | Los criterios de esa tabla. |
| Drive no sube `.partial` | Con Drive activo, hacer `backup:now` y cortar la copia a la mitad (detener el servicio durante `pg_dump`); revisar la web de Drive y el historial de actividad | En Drive no aparece nunca un `.partial` ni un `.dump` sin cifrar: solo `.dump.age`, `.age` y `CLAVE-PUBLICA.txt` (un `<nombre>.age.tmp` del espejo puede aparecer un rato: está permitido porque ya está cifrado, 6.1 y 6.7.3). Los `.partial` de `backup-tmp` se borran al arrancar. |

## 11. Deuda técnica de esta etapa: qué se hace y quién

No se reabre ninguna decisión: se cierra lo que quedó anotado.

| Tema | Qué se hace | Quién | Cómo se prueba |
|---|---|---|---|
| **Usuario de base separado** (etapa 1) | Sección 2.3: `grants.sql` repetible + `db:grants` (`kiosco_backup` con `SELECT` sobre `public`, sin `pg_read_all_data`, B1); `setup-database.sql` (usuarios sin contraseña, que se pone con `\password`, B2; base `kiosco_prueba`); `PRISMA_TARGET=migrate` en `prisma.config.ts`; seed de producción sin datos de ejemplo. | `base-datos` | qa: en la base de test, crear `kiosco_app` y aplicar `grants.sql`; con ese usuario, `UPDATE`, `DELETE` y `TRUNCATE` sobre `audit_logs` fallan, `INSERT` y `SELECT` andan; `DROP TABLE` falla; con `kiosco_backup`, `pg_dump` anda y leer `pg_authid` falla; la suite de integración sigue en verde con el usuario dueño (desarrollo no cambia). |
| **Servicio en cuenta aparte** (etapa 1) | Secciones 3 y 4: XML de WinSW sin `<serviceaccount>`, `install-service.ps1` (cuenta virtual `NT SERVICE\kiosco-api` con `sc.exe` antes de iniciar, `C:\kiosco` sin herencia, rechazo de enlaces, `icacls` controlado), parada ordenada con Ctrl+C. Hecho el 2026-12-11 (B3, B4, M2). | `backend` (scripts y parada ordenada); `seguridad` revisa | Solo en Windows (sección 10, incluida la tabla de lo que `backend` no pudo probar, y `copias-y-auditoria.md` 7). La parada ordenada tiene test de integración (con una señal `SIGINT` en Linux). |
| **Trigger de caja cerrada** (etapa 4) | Función y trigger `BEFORE INSERT` en `sales` y en `cash_movements`: si la caja de `NEW.cash_session_id` no está `OPEN`, `RAISE EXCEPTION` con `ERRCODE = 'P0001'` y mensaje `CASH_SESSION_NOT_OPEN`. Lee la caja con `FOR SHARE` (el mismo bloqueo que ya toma el backend, `caja.md` 6), así un cierre simultáneo espera. Es una **segunda barrera**: el backend ya lo controla; si el trigger salta es un error del backend → `500` y registro. | `base-datos` (migración); `backend` solo verifica que la suite siga en verde | qa: `INSERT` directo por SQL en una caja `CLOSED` falla con `P0001`; las ventas, anulaciones, movimientos y pagos con efectivo normales siguen andando; cierre y venta simultáneos (test existente) siguen igual. |
| **Coherencia caja ↔ cuenta corriente** (etapa 5, bajo) | Trigger `BEFORE INSERT` en `cash_movements`: con `reason` `SUPPLIER_PAYMENT` o `SUPPLIER_REFUND`, `supplier_account_entry_id` es obligatorio y la fila de `supplier_account_entries` tiene que ser del tipo correcto (`PAYMENT` / `REFUND`), con `payment_source = 'CASH_REGISTER'`, el mismo importe (`entry.amount = -NEW.amount` en el pago, `= NEW.amount` en la devolución, según los signos de `proveedores.md` 15.7) y el sentido correcto (`OUT` / `IN`). Con otro `reason`, `supplier_account_entry_id` tiene que ser nulo. Y un **trigger de restricción diferido** (`CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED AFTER INSERT ON supplier_account_entries`) que, al confirmar la transacción, exige que un `PAYMENT` o `REFUND` con `CASH_REGISTER` tenga su `cash_movements`. (Si alguno de estos controles ya existe como `CHECK`, no se repite.) | `base-datos` | qa: por SQL, un movimiento `SUPPLIER_PAYMENT` con importe distinto, sin vínculo o vinculado a un `REFUND` falla; un `PAYMENT` `CASH_REGISTER` sin movimiento de caja falla al confirmar; los flujos normales de pago, devolución y "pagar ahora" siguen andando. |
| **Worker de bcrypt B1** (etapa 3) | Tiempo máximo por operación: constante `BCRYPT_OP_TIMEOUT_MS = 10000` (sin variable de `.env`, como el ADR 004). Si se pasa: esa operación y las pendientes responden `503 SERVER_BUSY`, el worker se termina (`worker.terminate()`) y se crea uno nuevo para lo que venga. Se registra en el log una vez. | `backend` | qa: con un worker falso que nunca responde, el login da `503` en ~10 s y el siguiente login funciona; medición con `bench:login` en la PC real. |
| **Worker de bcrypt B2** (etapa 3) | Una sola función `onWorkerGone(worker, motivo)` para `error`, `exit` y el corte por tiempo, que no hace nada si ese worker ya no es el actual: una caída rechaza lo pendiente **una vez** y deja un solo worker nuevo. | `backend` | qa: `error` seguido de `exit` rechaza cada pendiente una sola vez y crea un solo worker (espía sobre la creación). |
| **`npm audit`** (etapa 1) | Actualizar Prisma a la versión que ya no arrastre el `effect` vulnerable, o fijar `overrides` de `effect` a una versión corregida; **nunca** `npm audit fix --force`. Revisar también `cross-spawn` (viene de herramientas de desarrollo). Correr `npm audit` y `npm audit --omit=dev`, dejar el resultado en el CHANGELOG y repetirlo antes de la entrega. | `backend`; `seguridad` verifica | CI en verde después del cambio; `npm audit --omit=dev` sin altas ni críticas, o cada una justificada como no explotable. |
| **`UPLOADS_DIR` en las copias** (etapa 1) | Sección 6.1 (espejo incremental). Revisar en la PC que la limpieza de adjuntos al arrancar (ADR 005 punto 5) funciona con rutas de Windows. | `backend` | qa: test de integración del espejo (6.1 de `copias-y-auditoria.md`); manual en Windows. |
| **Extensiones en Windows** (etapa 2) | Sección 2.3 (verificación al instalar). | `base-datos` y qa | Solo en Windows. |
| **Cifrado de las copias** (hallazgo A1, decisión del dueño del 2026-12-10) | Sección 6.7: `BACKUP_AGE_RECIPIENT` y `AGE_BIN_DIR`; orden de 6.7.4; espejo cifrado y cambio de clave (6.7.3, 6.7.6); códigos nuevos; `backup:test-restore`; scripts `set-backup-key.ps1` y `restore-attachments.ps1`; `age` en `install-service.ps1` (descarga verificada, `icacls`); base `kiosco_prueba`; auditoría `BACKUP_RESTORE_TEST` y `BACKUP_KEY_CHANGED`. | `backend` (servicio, scripts, comando); `base-datos` (`kiosco_prueba` en `setup-database.sql`); `seguridad` revisa | `copias-y-auditoria.md` 6.2, casos 19 a 30; sección 10 en Windows. CI instala `age` 1.3.2 (tarball oficial de Linux con su SHA-256). |
| **Restaurar con la clave en papel** (2026-12-12) | Sección 7.1: `restore-attachments.ps1` con el parámetro `-KeyPrompt` (alternativo a `-KeyFile`): pide la clave una vez con `Read-Host -AsSecureString`, la valida y la normaliza como `backup:test-restore`, muestra los últimos 8 de la clave pública y se la pasa a cada `age` por la entrada estándar (`--identity -`); nunca la escribe a disco. `--key-prompt` de `backup:test-restore` ya va por entrada estándar (hecho). | `backend` | Manual en Windows (sección 10). En Linux no se puede correr el `.ps1`. |
| **Descargas verificadas sobre una copia bloqueada** (revisión final de `seguridad`, 2026-12-12, medio) | Sección 3.2: `install-service.ps1` copia WinSW y el `.zip` de `age` a una carpeta solo de administradores y verifica el SHA-256 sobre esa copia; el manual guarda las descargas en la carpeta Descargas del administrador. | `backend` (script) y `arquitecto` (guía 06) | Sección 10: "Descarga y hash de `age`" y "Carpeta de las descargas". |
| **Copia falsa subida a Drive** (misma revisión, B-2) | 6.7.1 punto 4 y sección 7, paso 1: preferir el pendrive; revisar actividad y SHA-256 si se usa Drive. **Para decidir por `seguridad`:** restaurar con `pg_restore` conectado como `kiosco_owner` en vez de `postgres` (hoy, paso 3 de la sección 7). | `arquitecto` (documentos) y `seguridad` | Sección 10: "Copia subida desde la web de Drive". |
| **Clave del papel con lectura oculta** (misma revisión, B-3) | 7.1: `Read-Host -AsSecureString` y borrado de la copia intermedia; transcripción apagada antes de tipear. | `arquitecto` (documentos) | Sección 10: "Transcripción apagada" y "Restaurar con la clave en papel (7.1, vía A)". |
| **Visor de auditoría solo dueño** (etapa 7) | Contrato `copias-y-auditoria.md` 4. | `backend` y `frontend` | `copias-y-auditoria.md` 6.3. |
| **Medir reportes en la PC real** (etapa 7) | Sección 10. | qa | Solo en la PC o VM. |

## 12. Importación de productos: decisiones técnicas

El contrato completo está en `docs/api/importacion-productos.md`. Lo técnico:

- **Librería de lectura:** `read-excel-file` (mismo autor que `write-excel-file`, ADR 008), que ya está como `devDependency` (la usa qa): pasa a `dependencies` de `apps/api` con **versión exacta** y `npm audit` al instalarla. Descartadas: `exceljs` (avisos de seguridad justamente al leer, sin versiones nuevas) y SheetJS (fuera del registro de npm).
- **Archivo no confiable:** solo `.xlsx` (empieza con `PK\x03\x04` y adentro tiene `xl/workbook.xml`), hasta **5 MB**, hasta **5.000 filas**. Antes de leerlo se **sanea** el zip (revisión de seguridad M1, 2026-12-11): manda el **índice central** (la cabecera local de cada parte tiene que coincidir en nombre, método y tamaños; nombres repetidos, partes cifradas, métodos raros o tamaños de 4 GB se rechazan), se descomprimen **solo** las partes `.xml` y `.rels` en streaming con `Inflate` de `fflate` (que ya está), contando los bytes **reales** y cortando al pasar 50 MB en total (protege contra "bombas zip"), y a `read-excel-file` se le pasa un zip nuevo y limpio armado con esas partes. **Por qué:** la librería de lectura confía en las cabeceras locales del zip, que pueden mentir, y la memoria que reserva por eso queda fuera del límite del hilo (`resourceLimits` no la frena). Un archivo dañado o que miente → `422`. La lectura corre en un **`worker_thread`** con límite de memoria (`resourceLimits`, 256 MB) y tiempo máximo (20 s), como bcrypt (ADR 004) y el Excel (ADR 008). Una sola lectura a la vez (`503 SERVER_BUSY` si llega otra). **Planillas con contraseña de apertura:** Excel las guarda cifradas dentro de un archivo OLE (empieza con `D0 CF 11 E0`), el mismo envase que un `.xls` viejo, así que no son un zip y se rechazan con el mismo `400 IMPORT_FILE_TYPE_NOT_ALLOWED`, con un mensaje que sirve para los dos casos ("guardala como .xlsx sin contraseña"). No se intenta distinguirlas: habría que leer la estructura interna del OLE (otro formato binario no confiable) solo para elegir entre dos mensajes, y lo que tiene que hacer la persona es lo mismo. La protección de hoja o de libro **sin** contraseña de apertura no cifra el archivo: se lee normalmente.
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
| Instalar con un instalador `.msi` propio | Mucho trabajo para una sola PC; los scripts de PowerShell y el manual alcanzan y se pueden revisar. **Revisado el 2026-12-18 (ADR 009):** el dueño pidió un instalador; se hace un `.exe` de Inno Setup como envoltorio fino sobre los mismos scripts de PowerShell. Un `.msi` con la lógica adentro (WiX) sigue descartado. |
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
- **H-87 y H-88:** **resueltas por el dueño el 2026-12-10**: H-87 a) aviso solo al dueño a los 31 días sin prueba exitosa o si la última falló (6.5, 6.7.9, `copias-y-auditoria.md` 2.3 y 5); H-88 b) copia 2 de la clave cada 6 meses (6.7.9).
- **Pregunta abierta (2026-12-12, para el dueño; 7.1 vía B):** si alguna vez se restaura rearmando la clave en un pendrive nuevo desde el papel **y el pendrive original sigue existiendo** (solo no estaba a mano), ¿qué se hace con esa tercera copia de la clave? a) Se destruye el pendrive nuevo (romperlo: borrar el archivo no alcanza en una memoria flash). b) Se guarda junto con una de las dos copias (pasa a ser un repuesto). c) Se genera un par nuevo (6.7.6). Recomendación técnica: **a)**, porque cada copia de más es un lugar más donde la pueden encontrar; pero lo decide el dueño. Si el original se rompió, el nuevo lo reemplaza; si se perdió, vale 6.7.6 (par nuevo).
