# 10. Restaurar una copia

Para: quien tenga la cuenta de administrador de Windows y la clave de `postgres` (el desarrollador o el dueño siguiendo esta guía).

> [!WARNING]
> **Restaurar cambia los datos del kiosco.** Todas las ventas, cajas y movimientos hechos **después** de la copia **se pierden**. Hacelo solo con el kiosco cerrado, avisando al dueño, y nunca en hora de venta.
>
> **No hay forma de restaurar desde la web.** Es a propósito: una sesión robada no tiene que poder borrar todo el sistema.

Necesitás: la cuenta de administrador, la clave de `postgres` y la de `kiosco_owner` (las guarda el dueño, se escriben en el momento), y el archivo `.dump` que se quiere usar (en `C:\KioscoCopias\bases`, o en la copia del pendrive).

## Qué copia elegir

En `C:\KioscoCopias\bases` hay un archivo por copia. El nombre dice la fecha, la hora y el motivo:

```text
kiosco_20261210-213512_cierre.dump
```

- Se elige la **más reciente antes del problema**. Si el problema es una mala actualización, la copia de "Antes" de la [guía 09](09-actualizar-el-sistema.md).
- Si la copia más nueva está **dañada**, el sistema no la usa; se elige la anterior.

Copiá el `.dump` a una carpeta temporal fuera de `KioscoCopias` si querés conservarlo tal cual.

## Paso 1: probar primero en otra base (siempre)

Antes de tocar la base real, la restauración se prueba en una base nueva llamada `kiosco_restaurada`. Así, si algo falla, no se pierde nada.

1. **Crear la base de prueba.** En PowerShell como administrador:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -c "CREATE DATABASE kiosco_restaurada OWNER kiosco_owner ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'Spanish_Argentina.1252' LC_CTYPE 'Spanish_Argentina.1252';"
   ```

   Pide la clave de `postgres`.

2. **Restaurar el archivo** en esa base. Reemplazá la ruta por la del archivo que elegiste:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" --exit-on-error --no-owner --no-privileges --role=kiosco_owner -h 127.0.0.1 -U postgres -d kiosco_restaurada "C:\KioscoCopias\bases\kiosco_20261210-213512_cierre.dump"
   ```

   Pide la clave de `postgres`. Si no termina sin errores, **no sigas**: la copia está dañada o es de una versión más nueva de PostgreSQL.

3. **Aplicar las migraciones y los permisos a esa base.** `update-db.ps1` acepta el nombre de la base:

   ```powershell
   cd C:\kiosco\app
   powershell -ExecutionPolicy Bypass -File deploy\windows\update-db.ps1 -DatabaseName kiosco_restaurada
   ```

   Pide la clave de `kiosco_owner`. Si la copia es de una versión anterior del sistema, aplica las migraciones que faltan. Tiene que decir **Base al día.**

4. **Revisar que tiene los datos.** Mirá la última venta:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -d kiosco_restaurada -c "SELECT max(created_at) FROM sales;"
   ```

   La fecha tiene que ser la de la última venta antes de la copia. (comprobar en la PC)

## Paso 2: reemplazar la base real

> [!WARNING]
> Este paso reemplaza la base que usa el kiosco. Hacelo **solo** si el paso 1 salió bien y el dueño lo autorizó.

1. **Parar el servicio:**

   ```powershell
   Stop-Service kiosco-api
   ```

2. **Hacer una copia de lo que hay**, aunque esté mal, por las dudas:

   ```powershell
   cd C:\kiosco\app
   npm run backup:now
   ```

3. **Cerrar cualquier consola** que tenga abierta la base (psql, pgAdmin). Si el siguiente paso dice que la base está en uso, es por eso.

4. **Renombrar la base actual y poner la restaurada en su lugar:**

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -c "ALTER DATABASE kiosco RENAME TO kiosco_antes_AAAAMMDD;"
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -c "ALTER DATABASE kiosco_restaurada RENAME TO kiosco;"
   ```

   Reemplazá `AAAAMMDD` por la fecha de hoy. (comprobar en la PC)

   > [!NOTE]
   > La base `kiosco_antes_...` **se conserva** hasta comprobar que todo funciona. Borrarla es un paso aparte, que solo se hace con autorización del dueño.

## Paso 3: los adjuntos (fotos y PDF de facturas)

Las fotos de las compras viven en `C:\kiosco\data\uploads`, no en la base. Si la copia es vieja, pueden faltar algunas fotos de las más nuevas.

Copiá las fotos desde el espejo **sin borrar nada** de lo que ya hay:

```powershell
robocopy C:\KioscoCopias\adjuntos C:\kiosco\data\uploads /E /XO
```

- `robocopy` **no borra** archivos de la carpeta de destino (no tiene la opción `/MIR`).
- `/XO` no copia archivos viejos que ya están en el destino.
- Si se necesita una foto borrada hace menos de 30 días, está en `C:\KioscoCopias\adjuntos-borrados`.

Si una foto de la base no aparece en el archivo, el sistema lo avisa en el registro, sin molestar a nadie. (comprobar en la PC)

## Paso 4: arrancar y verificar

1. Iniciar el servicio:

   ```powershell
   Start-Service kiosco-api
   ```

2. Abrir `http://localhost:3000/api/health` y verificar que responde `{"status":"ok"}`.
3. Entrar con el dueño y revisar la **última caja** y las **últimas ventas**.
4. Revisar la pantalla de copias (**Copias de seguridad** <!-- PENDIENTE: nombre del menú -->): la copia nueva tiene que aparecer como la más reciente cuando se haga la próxima.

## En una PC nueva

Si la PC del kiosco se cambia, primero se instala todo como en las guías 01 a 04 (con los tres usuarios de base), **sin correr las migraciones** (guía 05, paso 1). Después:

1. Restaurar directamente con el nombre `kiosco` (sin la base de prueba):

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -c "CREATE DATABASE kiosco OWNER kiosco_owner ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'Spanish_Argentina.1252' LC_CTYPE 'Spanish_Argentina.1252';"
   & "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" --exit-on-error --no-owner --no-privileges --role=kiosco_owner -h 127.0.0.1 -U postgres -d kiosco "C:\KioscoCopias\bases\<archivo>.dump"
   ```

2. Correr `update-db.ps1` (aplica migraciones que falten y los permisos), y seguir desde el paso 3 de la guía 06 en adelante.

> [!NOTE]
> `pg_restore` de PostgreSQL 16 lee copias hechas con la versión 16. La PC nueva tiene que tener PostgreSQL 16 o más nuevo.

## Listo cuando

- [ ] La base restaurada tiene la última venta de antes de la copia.
- [ ] `health` responde `ok` y el dueño puede entrar.
- [ ] La última caja y las últimas ventas se ven bien.
- [ ] Las fotos de facturas se ven en las compras.
- [ ] La base `kiosco_antes_...` quedó guardada hasta nuevo aviso.
