# 02. Instalar PostgreSQL 16

Para: quien instala. PostgreSQL es la base de datos donde viven las ventas, el stock y todo lo demás. Va instalado **directo en Windows** (sin Docker), escuchando **solo dentro de la PC**.

Necesitás: la cuenta de administrador de Windows, el instalador oficial y la guía 01 terminada.

> [!NOTE]
> En esta guía **no se crean todavía** los usuarios ni la base. Eso se hace en la [guía 04](04-base-usuarios-y-env.md), cuando ya está el código en `C:\kiosco\app`.

## Con el instalador (camino principal)

El instalador hace esta guía solo. Antes, leé la [guía 00](00-antes-del-instalador.md).

**Lo que hace el `.exe` (pasos de la lista):**

- `postgres.detect`: busca un PostgreSQL ya instalado y lee su configuración **sin conectarse**. Si es de otra versión mayor que 16, se detiene.
- `postgres.install`: si no hay PostgreSQL, lo instala en silencio (PostgreSQL 16, con el instalador oficial verificado por su huella). Lo instala con una clave **de un solo uso** que nadie ve; la clave deja de servir apenas termina la instalación, y la reemplaza por la tuya.
- `postgres.superpassword`: pide la clave de `postgres`.
- `postgres.inspect`: revisa bases, usuarios y configuración viva. Se detiene si hay otras bases, roles con login ajenos o superusuarios extra.
- `postgres.conf`: ajusta `postgresql.conf` con los valores de la tabla del paso 3 (incluido `listen_addresses = 'localhost'`), con respaldo.
- `postgres.hba`: deja `pg_hba.conf` con las tres líneas del paso 4, con respaldo.
- `postgres.restart`: reinicia el servicio y comprueba que responde solo en la PC.

**Lo que te pregunta:**

- La clave de `postgres`. Si PostgreSQL es nuevo, la elegís y la escribís dos veces. Si ya existía, la escribís una vez. Reglas: solo letras y números, 20 caracteres o más, y distinta de las otras claves de la base. El instalador no propone claves.
- Si la clave **no entra** y PostgreSQL ya estaba instalado, te ofrece la recuperación (abajo). Para seguir, hay que escribir `RECUPERAR`.

**Lo que queda a mano:**

- Si nadie recuerda la clave de `postgres`, la recuperación se hace con el dueño presente y sin nadie con sesión abierta en la cuenta del mostrador.
- Si se corta la luz durante la recuperación, volver a correr el instalador **antes** de usar la PC.

## A mano (respaldo)

Usá esta parte solo si el instalador no sirve.

### Paso 1: descargar e instalar

1. Descargá el instalador de **PostgreSQL 16** para Windows (la última versión 16.x) desde la página oficial de PostgreSQL (postgresql.org, sección Windows, instalador de EDB).
2. Ejecutalo como administrador.
3. Componentes: dejá marcados **PostgreSQL Server** y **Command Line Tools**. **pgAdmin** y **Stack Builder** no hacen falta.
4. Carpeta de datos: la que propone por defecto (`C:\Program Files\PostgreSQL\16\data`).
5. **Contraseña del superusuario `postgres`**: elegí una clave de **20 caracteres o más**, **solo letras y números**, y distinta de las que vas a poner después en `kiosco_owner`, `kiosco_app` y `kiosco_backup`. La guarda el dueño fuera de la PC. No la anotes en ningún archivo.
6. Puerto: **5432** (el que propone).
7. Configuración regional: si el instalador ofrece una, dejá la que aparezca. La base se crea igual con su propia configuración (guía 04).
8. Terminá la instalación sin marcar las opciones de lanzar herramientas al final.

### Paso 2: verificar el servicio

En PowerShell:

```powershell
Get-Service postgresql-x64-16
```

Tiene que mostrar **Status: Running** y, con `Get-Service postgresql-x64-16 | Select-Object StartType`, **Automatic**.

> [!WARNING]
> El instalador puede abrir el **puerto 5432** en el firewall. **Hay que cerrarlo**: nadie de afuera de la PC le habla a la base. La guía 06 corre un script que borra esa regla. También se puede hacer a mano desde Firewall de Windows > Reglas de entrada, buscando las reglas que digan 5432. (comprobar en la PC)

### Paso 3: editar `postgresql.conf`

Abrí `C:\Program Files\PostgreSQL\16\data\postgresql.conf` con el Bloc de notas **como administrador** y cambiá **solo** estas líneas (las que no están en la tabla se dejan como vienen):

| Parámetro | Valor | Por qué |
|---|---|---|
| `listen_addresses` | `'localhost'` | La base solo escucha en la propia PC. |
| `password_encryption` | `scram-sha-256` | Método seguro de contraseñas. |
| `shared_buffers` | `512MB` | La PC tiene 8 GB compartidos con Windows y Node. |
| `effective_cache_size` | `2GB` | Ayuda al planificador; no reserva memoria. |
| `work_mem` | `16MB` | Reportes de un año sin pasar a disco. |
| `maintenance_work_mem` | `128MB` | Índices y mantenimiento. |
| `max_connections` | `30` | Alcanza para la API, las copias y la consola. |
| `timezone` | `'America/Argentina/Buenos_Aires'` | Para leer la base a mano. |
| `log_min_duration_statement` | `2000` | Deja en el log las consultas de más de 2 segundos. |

> [!WARNING]
> **No toques** `fsync`, `full_page_writes` ni `synchronous_commit`: tienen que quedar en `on` (su valor de fábrica). Son los que permiten que, después de un corte de luz, la base se recupere sola sin perder lo ya confirmado.

Guardá el archivo.

**Cómo verificar** (sobre todo si PostgreSQL ya estaba instalado: revisá lo que tiene, no lo que dice esta guía). Con `psql`, como `postgres`:

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -X -U postgres -h 127.0.0.1 -d postgres -c "SHOW listen_addresses;"
```

Tiene que dar `localhost`. Si da `*` u otra dirección, corregilo en `postgresql.conf`, reiniciá el servicio y revisá también las reglas de firewall (guía 06, paso 3). Un `listen_addresses = '*'` junto con reglas de firewall abiertas deja la base al alcance de la red.

### Paso 4: editar `pg_hba.conf`

Abrí `C:\Program Files\PostgreSQL\16\data\pg_hba.conf` como administrador. **Borrá todas las líneas** que no empiecen con `#` y dejá **solo** estas tres:

```text
# TYPE  DATABASE  USER  ADDRESS        METHOD
local   all       all                  scram-sha-256
host    all       all   127.0.0.1/32   scram-sha-256
host    all       all   ::1/128        scram-sha-256
```

**Nunca** poner `trust` en ninguna línea.

### Paso 5: reiniciar el servicio

En PowerShell como administrador:

```powershell
Restart-Service postgresql-x64-16
Get-Service postgresql-x64-16
```

Tiene que quedar en **Running**.

## Si PostgreSQL ya estaba instalado y no sabés la clave de `postgres`

Pasa en PCs donde PostgreSQL se instaló antes y nadie guarda la clave. Con el instalador es el paso `postgres.superpassword`, y se confirma escribiendo `RECUPERAR`. A mano, el procedimiento es el siguiente. Es **delicado**: por unos segundos la base queda abierta solo para tu cuenta de Windows, desde esta PC.

> [!WARNING]
> **Hacelo con el dueño presente y sin nadie con sesión abierta en la cuenta del mostrador.** Mientras la ventana está abierta, otro programa de la PC que pueda conectarse podría entrar. Por eso el paso 8 (**restaurar**) se hace **siempre**, aunque algo falle antes.

**A mano** (PowerShell como administrador):

1. **Revisá `listen_addresses`** leyendo `C:\Program Files\PostgreSQL\16\data\postgresql.conf`. Si dice `'*'`, cambialo por `'localhost'`, guardá y reiniciá el servicio (`Restart-Service postgresql-x64-16`) **antes** de seguir.
2. Si existe el servicio `kiosco-api` y está corriendo, detenelo: `Stop-Service kiosco-api`.
3. Hacé copias de `pg_hba.conf` y `pg_ident.conf` (están en `C:\Program Files\PostgreSQL\16\data\`) en una carpeta que solo lean los administradores, por ejemplo `C:\kiosco\installer\backup\`. Anotá la fecha. **Hacelo antes de tocar cualquier archivo.**
4. Pasá el servicio de PostgreSQL a inicio **Manual**, para que, si se corta la luz, no arranque solo:

   ```powershell
   Set-Service postgresql-x64-16 -StartupType Manual
   ```

5. En `pg_hba.conf` dejá **solo** esta línea, y en `pg_ident.conf` **una sola** línea que deje entrar a tu cuenta de Windows:

   ```text
   # pg_hba.conf
   host  postgres  postgres  127.0.0.1/32  sspi  map=recuperar  include_realm=1

   # pg_ident.conf
   recuperar  <tu usuario de Windows>@<nombre de la PC>  postgres
   ```

   **(a confirmar en la prueba en VM)**: si SSPI no funciona, la variante de respaldo es `host  postgres  postgres  127.0.0.1/32  trust`. Esa variante deja entrar a **cualquier** programa de la PC durante la ventana, así que hay que hacerla en pocos segundos. Cuál de las dos queda en esta guía lo decide la prueba en VM.

6. Recargá la configuración. Si la recarga no alcanza, reiniciá el servicio en el paso 8:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\pg_ctl.exe" reload -D "C:\Program Files\PostgreSQL\16\data"
   ```

7. Entrá a `psql` como `postgres` (no pide clave: entra por SSPI) y poné la clave nueva:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -X -U postgres -h 127.0.0.1 -d postgres
   ```

   Ya adentro (`postgres=#`), escribí estas líneas. Así PostgreSQL no guarda la orden en su registro:

   ```text
   SET log_statement = 'none';
   SET log_min_duration_statement = -1;
   SET log_min_error_statement = 'panic';
   \password postgres
   \q
   ```

   `\password` pide la clave nueva **dos veces** y no la muestra. Escribila vos; no la pegues en la línea de comandos.

8. **Restaurá siempre**, aunque algo de lo anterior haya fallado:
   - Copiá de vuelta `pg_hba.conf` y `pg_ident.conf` desde las copias del paso 3.
   - Comprobá con `Get-FileHash` que cada archivo tenga la misma huella que su copia.
   - Volvé el inicio a automático: `Set-Service postgresql-x64-16 -StartupType Automatic`.
   - **Reiniciá** el servicio (no alcanza con recargar). El reinicio corta cualquier conexión que haya quedado abierta durante la ventana:

     ```powershell
     Restart-Service postgresql-x64-16
     ```

   - Si detuviste `kiosco-api` en el paso 2, arrancalo: `Start-Service kiosco-api`.
9. **Comprobá que se cerró:**
   - Con la clave nueva, entra: `psql -X -U postgres -h 127.0.0.1 -d postgres -c "SELECT 1;"` (te pide la clave).
   - **Sin clave, no tiene que entrar.** Con `-w`, `psql` no pide la clave y tiene que fallar:

     ```powershell
     & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -X -w -U postgres -h 127.0.0.1 -d postgres -c "SELECT 1;"
     ```

   - Revisá que no hayan aparecido roles ni superusuarios nuevos: dentro de `psql`, `\du` tiene que mostrar solo `postgres` como superusuario.

   Si algo de esto falla, **no uses la PC para el kiosco** y avisale al desarrollador.

> [!WARNING]
> **Si se cortó la luz con la ventana abierta:** PostgreSQL quedó en inicio Manual y no arranca solo. **Antes de usar la PC, volvé a correr el instalador**, que cierra la ventana. Si no podés, hacé los pasos 8 y 9 a mano.

## Listo cuando

- [ ] El servicio `postgresql-x64-16` está en **Running** e inicio **Automatic**.
- [ ] `postgresql.conf` tiene los valores de la tabla, y `SHOW listen_addresses` da `localhost`.
- [ ] `pg_hba.conf` tiene solo las tres líneas de arriba (o, si hubo recuperación, las tres líneas de arriba y ninguna regla `trust` ni `sspi`).
- [ ] Si hubo recuperación: sin clave, entrar como `postgres` falla.
- [ ] La regla de firewall del 5432 se va a borrar (guía 06).

Siguiente: [03. Node 24 y el código](03-node-y-el-codigo.md).
