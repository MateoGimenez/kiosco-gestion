# 02. Instalar PostgreSQL 16

Para: quien instala. PostgreSQL es la base de datos donde viven las ventas, el stock y todo lo demás. Va instalado **directo en Windows** (sin Docker), escuchando **solo dentro de la PC**.

Necesitás: la cuenta de administrador de Windows, el instalador oficial y la guía 01 terminada.

> [!NOTE]
> En esta guía **no se crean todavía** los usuarios ni la base. Eso se hace en la [guía 04](04-base-usuarios-y-env.md), cuando ya está el código en `C:\kiosco\app`.

## Paso 1: descargar e instalar

1. Descargá el instalador de **PostgreSQL 16** para Windows (la última versión 16.x) desde la página oficial de PostgreSQL (postgresql.org, sección Windows, instalador de EDB).
2. Ejecutalo como administrador.
3. Componentes: dejá marcados **PostgreSQL Server** y **Command Line Tools**. **pgAdmin** y **Stack Builder** no hacen falta.
4. Carpeta de datos: la que propone por defecto (`C:\Program Files\PostgreSQL\16\data`).
5. **Contraseña del superusuario `postgres`**: elegí una clave **larga y al azar**. La guarda el dueño fuera de la PC. No la anotes en ningún archivo.
6. Puerto: **5432** (el que propone).
7. Configuración regional: si el instalador ofrece una, dejá la que aparezca. La base se crea igual con su propia configuración (guía 04).
8. Terminá la instalación sin marcar las opciones de lanzar herramientas al final.

## Paso 2: verificar el servicio

En PowerShell:

```powershell
Get-Service postgresql-x64-16
```

Tiene que mostrar **Status: Running** y, con `Get-Service postgresql-x64-16 | Select-Object StartType`, **Automatic**.

> [!WARNING]
> El instalador puede abrir el **puerto 5432** en el firewall. **Hay que cerrarlo**: nadie de afuera de la PC le habla a la base. La guía 06 corre un script que borra esa regla. También se puede hacer a mano desde Firewall de Windows > Reglas de entrada, buscando las reglas que digan 5432. (comprobar en la PC)

## Paso 3: editar `postgresql.conf`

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

## Paso 4: editar `pg_hba.conf`

Abrí `C:\Program Files\PostgreSQL\16\data\pg_hba.conf` como administrador. **Borrá todas las líneas** que no empiecen con `#` y dejá **solo** estas tres:

```text
# TYPE  DATABASE  USER  ADDRESS        METHOD
local   all       all                  scram-sha-256
host    all       all   127.0.0.1/32   scram-sha-256
host    all       all   ::1/128        scram-sha-256
```

**Nunca** poner `trust` en ninguna línea.

## Paso 5: reiniciar el servicio

En PowerShell como administrador:

```powershell
Restart-Service postgresql-x64-16
Get-Service postgresql-x64-16
```

Tiene que quedar en **Running**.

## Listo cuando

- [ ] El servicio `postgresql-x64-16` está en **Running** e inicio **Automatic**.
- [ ] `postgresql.conf` tiene los valores de la tabla.
- [ ] `pg_hba.conf` tiene solo las tres líneas de arriba.
- [ ] La regla de firewall del 5432 se va a borrar (guía 06).

Siguiente: [03. Node 24 y el código](03-node-y-el-codigo.md).
