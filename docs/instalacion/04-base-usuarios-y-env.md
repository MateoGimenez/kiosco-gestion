# 04. Base, usuarios y `.env`

Para: quien instala. Acá se crea la base del kiosco con sus **tres usuarios**, la base de prueba de las copias y se arma el archivo de configuración `.env`.

Necesitás: PostgreSQL instalado (guía 02), el código compilado en `C:\kiosco\app` (guía 03), la clave de `postgres` (la guarda el dueño) y las tres claves nuevas que vas a elegir ahora.

## Con el instalador (camino principal)

El instalador hace esta guía solo. Antes, leé la [guía 00](00-antes-del-instalador.md).

**Lo que hace el `.exe` (pasos de la lista):**

- `db.setup`: crea la base `kiosco`, la base `kiosco_prueba` y los tres usuarios (ninguno es superusuario), con `deploy\windows\sql\setup-database.sql`.
- `db.credentials`: pide las tres claves, comprueba que cada usuario entra con la suya y escribe el `.env`. El `JWT_SECRET` lo genera el instalador **sin mostrarlo**. El `.env` queda con permisos solo para administradores y SYSTEM, y `BACKUP_AGE_RECIPIENT` vacía (la completa la guía 07).

**Lo que te pregunta:** las tres claves de la base (`kiosco_owner`, `kiosco_app` y `kiosco_backup`), dos veces cada una. Si hace falta, también la de `postgres`.

**Lo que queda a mano:** guardar las tres claves en la caja fuerte del dueño. Nada más.

## Las tres claves de la base (vale para los dos caminos)

| Usuario | Para qué | Quién la usa |
|---|---|---|
| `kiosco_owner` | Dueño de las tablas. Corre las migraciones (guía 05). | Solo `update-db.ps1`, cuando se escribe en el momento. |
| `kiosco_app` | La aplicación. No puede borrar ni editar la auditoría. | El `.env` del servicio. |
| `kiosco_backup` | Las copias. Solo puede leer las tablas de la base del kiosco. | El `.env` del servicio. |

**Cómo elegirlas:**

- Largas (20 caracteres o más) y al azar.
- **Solo letras y números.** Así no hay que escaparlas dentro de la dirección de la base (`DATABASE_URL`). Si tienen `@`, `:`, `/`, `#` o `%`, la dirección se rompe.
- Se anotan **solo** en la caja fuerte o en el gestor de contraseñas del dueño. **Nunca** en un archivo, en una nota ni en el repositorio.

> [!NOTE]
> Los usuarios de base **se crean sin contraseña**. Las contraseñas se ponen después, dentro de `psql`, para que no queden escritas en la línea de comandos ni en el historial de PowerShell.

## A mano (respaldo)

Usá esta parte solo si el instalador no sirve.

### Paso 1: crear la base y los usuarios

El script es `C:\kiosco\app\deploy\windows\sql\setup-database.sql`. Se corre **una vez** como `postgres`. En PowerShell, parado en `C:\kiosco\app`:

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -v ON_ERROR_STOP=1 -f deploy\windows\sql\setup-database.sql
```

- Te pide la clave de `postgres`. Escribila (no se ve al tipear: es normal).
- El script crea los tres usuarios (ninguno es superusuario), la base `kiosco` con codificación UTF-8, la base vacía `kiosco_prueba` (la usa la prueba mensual de las copias, guía 10) y saca los permisos que no corresponden.
- Podés volver a correrlo: no rompe lo que ya existe y no toca las contraseñas que ya estén puestas.

### Paso 1.b: poner las contraseñas dentro de `psql`

Ahora abrí una sesión de `psql` como `postgres`, conectada a la base `kiosco`:

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -d kiosco
```

Ya adentro (el texto `kiosco=#` aparece en la pantalla), escribí cada comando y **elegí la clave cuando te la pida** (`psql` la pide dos veces y no la muestra):

```text
\password kiosco_owner
\password kiosco_app
\password kiosco_backup
\q
```

> [!WARNING]
> Nunca pongas las claves en la línea de comandos de PowerShell ni en un archivo. Por eso se escriben así, dentro de `psql`.

**Cómo verificar:** al correr el script, al final aparecen tres resultados:

1. `lower('ÁÉÑ')` tiene que dar **áéñ**. Si da otra cosa, los nombres no se comparan bien: avisale al desarrollador antes de seguir.
2. Las extensiones `unaccent` y `pg_trgm` tienen que aparecer en la lista.
3. Los tres usuarios `kiosco_owner`, `kiosco_app` y `kiosco_backup` tienen `superusuario` en **f** (falso).

Después de poner las contraseñas, probá que `kiosco_app` puede entrar (lo hace el paso 4 de esta guía). (comprobar en la PC)

### Paso 2: el archivo `.env`

El `.env` es el **único** archivo de configuración. Va en `C:\kiosco\app\.env`.

1. Copiá la plantilla (en PowerShell, en `C:\kiosco\app`):

   ```powershell
   Copy-Item .env.example .env
   ```

2. Abrilo con el Bloc de notas como administrador y completá **solo** lo que está en la tabla de abajo. Lo que no aparece se deja como viene.

3. Generá la clave de las sesiones (`JWT_SECRET`) con este comando. Escribe el valor **directo en el `.env`**, en la línea `JWT_SECRET=`, y no lo muestra en pantalla:

   ```powershell
   node -e "const fs=require('fs');const k=require('crypto').randomBytes(48).toString('base64url');fs.writeFileSync('.env',fs.readFileSync('.env','utf8').replace(/^JWT_SECRET=.*/m,'JWT_SECRET='+k))"
   ```

   **(comprobar en la PC)**: al terminar, abrí el `.env` y mirá que la línea `JWT_SECRET=` tenga un valor largo. No copies ese valor a ningún otro lado.

### Valores para la PC del kiosco

Los valores de **ejemplo** son los de tu red. Cambiá `192.168.1.x` por la red real del WiFi del local (guía 06).

```text
NODE_ENV=production
TZ=America/Argentina/Buenos_Aires

DATABASE_URL=postgresql://kiosco_app:<clave de kiosco_app>@127.0.0.1:5432/kiosco?schema=public
BACKUP_DATABASE_URL=postgresql://kiosco_backup:<clave de kiosco_backup>@127.0.0.1:5432/kiosco
JWT_SECRET=<el resultado del comando de arriba>

SESSION_HOURS=12
REMOTE_SESSION_HOURS=4
BCRYPT_COST=12
LOG_LEVEL=info

LOCAL_BIND=0.0.0.0
LOCAL_PORT=3000
LOCAL_CIDRS=127.0.0.1/32,::1/128,192.168.1.0/24
LOCAL_ALLOWED_HOSTS=localhost,127.0.0.1,::1,192.168.1.10
REMOTE_ENABLED=false

UPLOADS_DIR=C:\kiosco\data\uploads
UPLOAD_MAX_MB=10

BACKUP_DIR=C:\KioscoCopias
BACKUP_TMP_DIR=C:\kiosco\data\backup-tmp
BACKUP_EXTRA_DIR=
BACKUP_MAX_AGE_HOURS=12
BACKUP_AGE_RECIPIENT=
PG_BIN_DIR=C:\Program Files\PostgreSQL\16\bin
AGE_BIN_DIR=C:\kiosco\tools\age
```

Qué significa lo importante:

| Variable | Qué poner | Nota |
|---|---|---|
| `DATABASE_URL` | Usuario `kiosco_app` y su clave | Sin los espacios ni los `<>`. |
| `BACKUP_DATABASE_URL` | Usuario `kiosco_backup` y su clave | Solo lectura. |
| `LOCAL_CIDRS` | `127.0.0.1/32,::1/128` más la red del WiFi | Si la red no está, las tablets no entran. |
| `LOCAL_ALLOWED_HOSTS` | Localhost más la **IP fija** de la PC | La IP se ve con `ipconfig` (guía 06). |
| `UPLOADS_DIR` | `C:\kiosco\data\uploads` | Fotos de facturas. Fuera del código. |
| `BACKUP_DIR` | `C:\KioscoCopias` | La carpeta que sube Google Drive. |
| `BACKUP_TMP_DIR` | `C:\kiosco\data\backup-tmp` | Tiene que estar en **la misma unidad** que `BACKUP_DIR` (la `C:`). |
| `BACKUP_EXTRA_DIR` | Vacía, o `E:\KioscoCopias` si hay pendrive | Ver guía 07. |
| `BACKUP_AGE_RECIPIENT` | **La clave pública** de las copias (empieza con `age1pq1`, tiene 1.959 caracteres) | **No se tipea.** La escribe `set-backup-key.ps1` en la guía 07. Al principio queda vacía. |
| `PG_BIN_DIR` | `C:\Program Files\PostgreSQL\16\bin` | Donde están `pg_dump` y `pg_restore`. |
| `AGE_BIN_DIR` | `C:\kiosco\tools\age` | Donde está `age` (la herramienta de cifrado, guía 03, paso 4). |

> [!NOTE]
> Las variables `POSTGRES_USER`, `POSTGRES_PASSWORD` y `DATABASE_URL_TEST` son de desarrollo (Docker y los tests): **no hacen falta** en la PC del kiosco. Pueden quedar como vienen en la plantilla, con sus valores de ejemplo, sin usarlas. **(comprobar en la PC que la API arranca con el `.env` de la tabla de arriba.)**.

> [!NOTE]
> `PG_BIN_DIR` y `AGE_BIN_DIR` tienen espacios en la ruta (`Program Files`). **(comprobar en la PC que la API las lee bien; si no, avisar)**.

> [!WARNING]
> En el `.env` va **solo la clave pública** (`age1pq1…`). **La clave privada nunca va en el `.env`**: empieza con `AGE-SECRET-KEY-` y es la llave que abre las copias. Si la pegaste ahí por error, borrala y avisale al desarrollador: ya no es secreta. La clave privada la guarda el dueño fuera de la PC (guía 07).

> [!NOTE]
> Mientras `BACKUP_AGE_RECIPIENT` esté vacía, **no se hace ninguna copia** y la pantalla muestra un aviso rojo. Es lo esperado hasta completar la guía 07. El sistema igual vende.

4. Cuando el `.env` esté listo, aplicá los permisos (como administrador, en `C:\kiosco\app`). El servicio lo va a leer, y nadie más:

   ```powershell
   icacls .\.env /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F'
   ```

   Esta línea deja el `.env` solo para administradores y SYSTEM. La guía 06 le agrega la cuenta del servicio. (comprobar en la PC)

### Paso 3: qué pasa con los valores que dependen de la red y del hardware

- `LOCAL_ALLOWED_HOSTS` y `LOCAL_CIDRS` se completan de nuevo en la guía 06, cuando ya se conoce la IP fija.
- `BCRYPT_COST` queda en 12. Si entrar tarda **más de 1 segundo** en la PC real, bajalo a 11 (ver la guía 08).

### Paso 4: verificar la conexión

Cuando la guía 05 corra las migraciones, se va a probar la conexión. Si querés probarla antes, en PowerShell (te pide la clave, no la escribas en la línea):

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U kiosco_app -h 127.0.0.1 -d kiosco -c "SELECT 1;"
```

Tiene que devolver una tabla con un `1`. (comprobar en la PC)

> [!NOTE]
> Buena práctica, no obligatoria: si la PC la usan varias personas, podés borrar el historial de PowerShell. No quedó ninguna clave escrita en la línea de comandos.
>
> ```powershell
> Remove-Item (Get-PSReadLineOption).HistorySavePath -ErrorAction SilentlyContinue
> ```

## Listo cuando

- [ ] El script `setup-database.sql` terminó sin error y las tres verificaciones dan lo esperado.
- [ ] Se pusieron las tres contraseñas con `\password` dentro de `psql`.
- [ ] `C:\kiosco\app\.env` existe, con todos los valores de la tabla, `JWT_SECRET` nuevo y `BACKUP_AGE_RECIPIENT` **vacía** (se completa en la guía 07).
- [ ] El `.env` tiene los permisos de la línea `icacls`.
- [ ] Las claves están guardadas **solo** por el dueño, fuera de la PC.

Siguiente: [05. Migrar y datos iniciales](05-migrar-y-datos-iniciales.md).
