# 04. Base, usuarios y `.env`

Para: quien instala. Acá se crea la base del kiosco con sus **tres usuarios** y se arma el archivo de configuración `.env`.

Necesitás: PostgreSQL instalado (guía 02), el código compilado en `C:\kiosco\app` (guía 03), la clave de `postgres` (la guarda el dueño) y las tres claves nuevas que vas a elegir ahora.

## Las tres claves de la base

| Usuario | Para qué | Quién la usa |
|---|---|---|
| `kiosco_owner` | Dueño de las tablas. Corre las migraciones (guía 05). | Solo `update-db.ps1`, cuando se escribe en el momento. |
| `kiosco_app` | La aplicación. No puede borrar ni editar la auditoría. | El `.env` del servicio. |
| `kiosco_backup` | Las copias. Solo lectura. | El `.env` del servicio. |

**Cómo elegirlas:**

- Largas (20 caracteres o más) y al azar.
- **Solo letras y números.** Así no hay que escaparlas dentro de la dirección de la base (`DATABASE_URL`). Si tienen `@`, `:`, `/`, `#` o `%`, la dirección se rompe.
- Se anotan **solo** en la caja fuerte o en el gestor de contraseñas del dueño. **Nunca** en un archivo, en una nota ni en el repositorio.

## Paso 1: crear la base y los usuarios

El script es `C:\kiosco\app\deploy\windows\sql\setup-database.sql`. Se corre **una vez** como `postgres`, pasándole las claves por variable.

> [!WARNING]
> **Las claves quedan en el historial de PowerShell.** Por eso, al terminar esta guía, hay que borrar ese historial (ver el paso 5). Escribí el comando con las claves reales **en el momento**, nunca lo copies a un archivo.

En PowerShell, parado en `C:\kiosco\app`:

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -v ON_ERROR_STOP=1 `
  -v owner_pw="<clave de kiosco_owner>" -v app_pw="<clave de kiosco_app>" -v backup_pw="<clave de kiosco_backup>" `
  -f deploy\windows\sql\setup-database.sql
```

- Te va a pedir la clave de `postgres`. Escribila (no se ve al tipear: es normal).
- Reemplazá los tres `<clave ...>` por las claves reales, sin los signos `<` y `>`.
- Podés volver a correrlo: no rompe lo que ya existe y deja las claves que pases ahora.

El script crea los tres usuarios (ninguno es superusuario), la base `kiosco` con codificación UTF-8, y saca los permisos que no corresponden (`REVOKE`).

**Cómo verificar:** al final, el script muestra tres resultados:

1. `lower('ÁÉÑ')` tiene que dar **áéñ**. Si da otra cosa, los nombres no se comparan bien: avisale al desarrollador antes de seguir.
2. Las extensiones `unaccent` y `pg_trgm` tienen que aparecer en la lista.
3. Los tres usuarios `kiosco_owner`, `kiosco_app` y `kiosco_backup` tienen `superusuario` en **f** (falso).

(comprobar en la PC)

## Paso 2: el archivo `.env`

El `.env` es el **único** archivo de configuración. Va en `C:\kiosco\app\.env`.

1. Copiá la plantilla (en PowerShell, en `C:\kiosco\app`):

   ```powershell
   Copy-Item .env.example .env
   ```

2. Abrilo con el Bloc de notas como administrador y completá **solo** lo que está en la tabla de abajo. Lo que no aparece se deja como viene.

3. Generá la clave de las sesiones (`JWT_SECRET`) con este comando y pegá el resultado en la línea `JWT_SECRET=`:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   No guardes ese valor en ningún otro lado.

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
PG_BIN_DIR=C:\Program Files\PostgreSQL\16\bin
BACKUP_MAX_AGE_HOURS=12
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
| `PG_BIN_DIR` | `C:\Program Files\PostgreSQL\16\bin` | Donde están `pg_dump` y `pg_restore`. |

> [!NOTE]
> Las variables `POSTGRES_USER`, `POSTGRES_PASSWORD` y `DATABASE_URL_TEST` son de desarrollo y **no se usan** en la PC del kiosco. <!-- PENDIENTE: confirmar con backend si pueden quedar vacías o si el arranque de producción pide que estén -->.

> [!NOTE]
> `PG_BIN_DIR` tiene espacios en la ruta. **(comprobar en la PC que la API la lee bien; si no, avisar)**.

4. Cuando el `.env` esté listo, aplicá los permisos (como administrador, en `C:\kiosco\app`). El servicio lo va a leer, y nadie más:

   ```powershell
   icacls .\.env /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F"
   ```

   Esta línea deja el `.env` solo para administradores y SYSTEM. La guía 06 le agrega la cuenta del servicio. (comprobar en la PC)

## Paso 3: qué pasa con los valores que dependen de la red y del hardware

- `LOCAL_ALLOWED_HOSTS` y `LOCAL_CIDRS` se completan de nuevo en la guía 06, cuando ya se conoce la IP fija.
- `BCRYPT_COST` queda en 12. Si entrar tarda **más de 1 segundo** en la PC real, bajalo a 11 (ver la guía 08).

## Paso 4: verificar la conexión

Cuando la guía 05 corra las migraciones, se va a probar la conexión. Si querés probarla antes, en PowerShell (sin escribir la clave en la línea, te la pide):

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U kiosco_app -h 127.0.0.1 -d kiosco -c "SELECT 1;"
```

Tiene que devolver una tabla con un `1`. (comprobar en la PC)

## Paso 5: borrar el historial de PowerShell

Al terminar esta guía, las claves quedaron en el historial. Borralo:

```powershell
Remove-Item (Get-PSReadLineOption).HistorySavePath -ErrorAction SilentlyContinue
```

Esto borra **todo** el historial guardado de PowerShell, que es lo que se quiere. (comprobar en la PC)

## Listo cuando

- [ ] El script `setup-database.sql` terminó sin error y las tres verificaciones dan lo esperado.
- [ ] `C:\kiosco\app\.env` existe, con todos los valores de la tabla y `JWT_SECRET` nuevo.
- [ ] El `.env` tiene los permisos de la línea `icacls`.
- [ ] Se borró el historial de PowerShell.
- [ ] Las claves están guardadas **solo** por el dueño, fuera de la PC.

Siguiente: [05. Migrar y datos iniciales](05-migrar-y-datos-iniciales.md).
