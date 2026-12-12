# 10. Restaurar una copia y la prueba mensual

Para: quien tenga la cuenta de **administrador** de Windows, la clave de `postgres` y la de `kiosco_owner`, y **una de las dos copias de la clave privada** de las copias (el desarrollador o el dueño siguiendo esta guía).

> [!WARNING]
> **Restaurar cambia los datos del kiosco.** Todas las ventas, cajas y movimientos hechos **después** de la copia **se pierden**. Hacelo solo con el kiosco cerrado, avisando al dueño, y nunca en hora de venta.
>
> **No hay forma de restaurar desde la web.** Es a propósito: una sesión robada no tiene que poder borrar todo el sistema.

Necesitás:

- La cuenta de administrador de Windows.
- La clave de `postgres` y la de `kiosco_owner` (las guarda el dueño; se escriben en el momento).
- La **clave privada** de las copias, en el **pendrive** del dueño (o en papel: ver [Si la clave está en papel](#si-la-clave-está-en-papel)).
- `age` en `C:\kiosco\tools\age` (lo instaló la guía 06).
- La copia que se quiere usar, en `C:\KioscoCopias\bases` (o en el pendrive de copias, o bajada de Google Drive).

> [!IMPORTANT]
> La clave privada **nunca se escribe en el disco `C:`**. Si está en el pendrive, se usa desde el pendrive. Si está en papel, se tipea en PowerShell y le llega a `age` sin pasar por ningún archivo: ver [Si la clave está en papel](#si-la-clave-está-en-papel).

## Qué copia elegir

En `C:\KioscoCopias\bases` hay un archivo por copia. El nombre dice la fecha, la hora y el motivo:

```text
kiosco_20261210-213512_cierre.dump.age
```

- Se elige la **más reciente antes del problema**. Si el problema es una mala actualización, la copia de "Antes" de la [guía 09](09-actualizar-el-sistema.md).
- Si la copia más nueva está **dañada**, se elige la anterior.
- Para saber con qué clave está cifrado el espejo de adjuntos, mirá `CLAVE-PUBLICA.txt`: sus últimos 8 caracteres tienen que coincidir con la hoja de la clave.

### Si la copia no sale de esta PC (PC nueva o PC rota)

> [!WARNING]
> **Quien tenga la cuenta de Google puede subir a Drive una copia falsa** que se abre bien con la clave del dueño (la clave para cifrar no es secreta). Por ejemplo, con una fecha "más nueva" en el nombre y la clave del dueño cambiada adentro. (ADR 006, sección 6.7.1)

- **Preferí la copia del pendrive de copias.** Solo la puede tocar quien tiene el pendrive en la mano.
- Si usás una copia **bajada de Google Drive**:
  1. En la web de Drive, abrí el panel de **actividad** del archivo y fijate que lo subió **la PC del kiosco** (Drive para escritorio), no la web ni otro equipo. (comprobar en la PC: cómo se ve cada caso)
  2. Si esa misma copia también está en el pendrive, compará las huellas. Tienen que ser **iguales**:

     ```powershell
     Get-FileHash -Algorithm SHA256 "E:\KioscoCopias\bases\kiosco_20261210-213512_cierre.dump.age"
     Get-FileHash -Algorithm SHA256 "$env:USERPROFILE\Downloads\kiosco_20261210-213512_cierre.dump.age"
     ```

     (`E:` es el pendrive de copias; la segunda ruta, donde quedó la bajada de Drive.)
  3. **Desconfiá de una fecha futura** en el nombre, o de una copia más nueva que la última que conocía el dueño. No la uses y avisale al dueño.

## Paso 1: descifrar la copia

Se descifra a la carpeta de trabajo, que **solo pueden leer los administradores**. En PowerShell como administrador:

```powershell
& "C:\kiosco\tools\age\age.exe" --decrypt --identity E:\clave-copias-kiosco.txt --output "C:\kiosco\data\restaurar\kiosco_20261210-213512_cierre.dump" "C:\KioscoCopias\bases\kiosco_20261210-213512_cierre.dump.age"
```

> [!WARNING]
> **Siempre con `--output`, nunca con `>`.** En Windows PowerShell 5.1, `>` convierte el archivo a texto y lo **arruina** sin avisar.

Si algo sale mal:

- **"no identity matched any of the recipients"**: esa copia se cifró con otra clave (por ejemplo, antes de un cambio de clave). Usá la clave anterior o elegí otra copia.
- **Dice que el archivo está dañado o cortado**: elegí la copia anterior.

Si la clave está en **papel**, este paso se hace como dice [Si la clave está en papel](#si-la-clave-está-en-papel) (opción A).

Para comprobar que el archivo descifrado es una base, esto tiene que listar tablas (sin errores):

```powershell
& "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" --list "C:\kiosco\data\restaurar\kiosco_20261210-213512_cierre.dump"
```

## Paso 2: probar primero en otra base (siempre)

Antes de tocar la base real, la restauración se prueba en una base nueva llamada `kiosco_restaurada`. Así, si algo falla, no se pierde nada.

1. **Crear la base de prueba.** En PowerShell como administrador:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -c "CREATE DATABASE kiosco_restaurada OWNER kiosco_owner ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'Spanish_Argentina.1252' LC_CTYPE 'Spanish_Argentina.1252';"
   ```

   Pide la clave de `postgres`.

2. **Restaurar el archivo descifrado** en esa base:

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" --exit-on-error --no-owner --no-privileges --role=kiosco_owner -h 127.0.0.1 -U postgres -d kiosco_restaurada "C:\kiosco\data\restaurar\kiosco_20261210-213512_cierre.dump"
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

## Paso 3: reemplazar la base real

> [!WARNING]
> Este paso reemplaza la base que usa el kiosco. Hacelo **solo** si el paso 2 salió bien y el dueño lo autorizó.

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

## Paso 4: los adjuntos (fotos y PDF de facturas)

Las fotos de las compras viven en `C:\kiosco\data\uploads`, no en la base. Están cifradas en `C:\KioscoCopias\adjuntos` (cada una como `<nombre>.age`). Si la copia es vieja, pueden faltar algunas fotos de las más nuevas.

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\restore-attachments.ps1 -KeyFile E:\clave-copias-kiosco.txt -From C:\KioscoCopias\adjuntos -To C:\kiosco\data\uploads
```

- Descifra cada foto que falta y la deja con su nombre original.
- **No pisa** lo que ya está en `uploads`.
- Al final aplica los permisos de la carpeta.
- Si hace falta una foto borrada hace menos de 30 días, se usa la misma orden con `-From C:\KioscoCopias\adjuntos-borrados\AAAA-MM-DD`.
- Si la clave está en **papel**: ver [Si la clave está en papel](#si-la-clave-está-en-papel).

Si se restauró una base vieja, las fotos más nuevas quedan sin la fila de la base: el sistema lo avisa en el registro y no molesta a nadie.

## Paso 5: limpiar y arrancar

1. **Borrar el archivo descifrado** (no pasa por la papelera):

   ```powershell
   Remove-Item "C:\kiosco\data\restaurar\kiosco_20261210-213512_cierre.dump" -Force
   ```

2. **Retirar el pendrive de la clave** (o guardar el papel). Si tipeaste la clave del papel, **cerrá la ventana de PowerShell** donde la tipeaste.
3. Iniciar el servicio y comprobar la salud:

   ```powershell
   Start-Service kiosco-api
   ```

   Abrí `http://localhost:3000/api/health`: tiene que responder `{"status":"ok"}`.
4. Entrar con el dueño, revisar la **última caja** y las **últimas ventas**, y mirar **Sistema > Copias**.

## Prueba mensual de la copia

Sin restaurar nada, la PC no puede saber si una copia cifrada se abre: no tiene la clave privada. **La única prueba real es abrir una copia con la clave del dueño.** Se hace cada mes.

- **Quién:** el dueño (o quien instaló, con el dueño y su clave).
- **Dónde:** en la PC del kiosco, en PowerShell como administrador (pide la contraseña de administrador de Windows).
- **Cuánto:** unos 10 minutos. Se puede hacer con el kiosco abierto: trabaja sobre otra base y no frena la venta.

```powershell
cd C:\kiosco\app
npm run backup:test-restore -- --key E:\clave-copias-kiosco.txt
```

- Si la clave está en **papel**, en vez de `--key` se usa `--key-prompt`: el comando te pide que tipees la clave (**no se ve al tipear**; da igual mayúsculas o minúsculas). Se valida antes de usarla (tiene que empezar con `AGE-SECRET-KEY-PQ-1`). **La clave tipeada no se guarda en ningún archivo ni en el disco**: va directo a `age`.
- Opcional: `--file "<ruta a un .dump.age>"` prueba una copia puntual, por ejemplo una **bajada de la web de Google Drive**. Sirve también para comprobar que Drive sube bien las copias.

**Qué hace el comando, en orden:**

1. Saca la clave pública de la clave que le diste y la compara con la del sistema. Si no coinciden: **"Esta clave no es la que usa el sistema"**. Así se detecta también si alguien cambió la clave del `.env`.
2. Toma la copia más nueva (o la de `--file`) y la descifra en la carpeta de trabajo, que solo ven los administradores.
3. La restaura en la base **`kiosco_prueba`** (vacía y solo para esto). Te pide la clave de `kiosco_owner`, que no se muestra.
4. Revisa que tenga productos y ventas, y que la última venta sea de antes de la copia (con 5 minutos de tolerancia).
5. Descifra hasta 3 fotos al azar y compara que sean iguales a las originales.
6. **Siempre**, salga bien o mal, borra todo lo que escribió en la carpeta de trabajo y deja `kiosco_prueba` vacía.

Si todo sale bien, dice algo como:

```text
Prueba OK: la copia del 09/12/2026 21:35 se abrió con tu clave; tiene 1.234 productos y 56.789 ventas; la última venta es de las 21:30. 3 adjuntos comprobados.
```

Si falla, dice en qué paso y qué hacer. El resultado queda registrado en la auditoría y se ve en **Sistema > Copias** (fecha y "salió bien" o "falló").

> [!IMPORTANT]
> **Aviso al dueño.** Si pasan **más de 31 días** desde la última prueba que salió bien, o la última falló, aparece una banda amarilla **solo para el dueño**: "Pasó más de un mes sin probar las copias. Hacé la prueba de restauración (manual de instalación, guía 10)." No frena nada: se va con una prueba que sale bien.

### Cada 6 meses: probar la segunda copia de la clave

La prueba mensual usa la **copia 1** de la clave. **Cada 6 meses**, en vez de la copia 1, se hace la prueba con la **copia 2** (la que está en "otro lugar"). Si la copia 2 se arruinó, y nadie lo nota, el día que falle la copia 1 se pierden todas las copias. El sistema no lo controla: es un paso de este manual.

## Cambio de la clave de las copias

Se cambia la clave **solo** si se perdió una de las dos copias de la clave privada, o si alguien pudo verla. Lo hace quien tiene la cuenta de administrador, con el dueño presente:

1. Generar un par nuevo, como en la [guía 07, paso 1](07-copias-drive-y-pendrive.md): la clave nueva va directo al pendrive del dueño, nunca al disco `C:`.
2. Correr `set-backup-key.ps1` con la clave nueva y anotar los últimos 8 caracteres de la clave pública.
3. Reiniciar el servicio (`Restart-Service kiosco-api`) y hacer una copia a mano (`npm run backup:now`).
4. Hacer la prueba número 0 con las **dos** copias nuevas de la clave (guía 07, paso 1, paso 7). Tiene que dar "Prueba OK" con las dos.
5. Guardar las dos copias nuevas en los lugares que decidió el dueño, y destruir las viejas **cuando termine la retención** (30 días). Si la clave vieja quedó expuesta, destruirlas enseguida.

Qué pasa después:

- Las copias nuevas se cifran con la clave nueva.
- En la siguiente copia, el sistema **vuelve a cifrar todos los adjuntos** con la clave nueva. Puede tardar.
- Queda registrado en la auditoría como **"Cambio de la clave de las copias"**, que el dueño ve en **Sistema > Auditoría**. Así se nota si alguien cambió la clave sin avisar.
- Las copias hechas con la clave vieja siguen abriéndose con la copia vieja de la clave, hasta que se borren solas (30 días). Si la clave vieja quedó expuesta, la copia vieja se destruye enseguida.

## En una PC nueva

Si la PC del kiosco se cambia, se instala todo como en las guías 01 a 06, con los tres usuarios de base y `age`, **sin correr todavía** `update-db.ps1`. Después:

1. Usar la **misma** clave privada del dueño (no se genera una nueva). Pasar la clave pública al `.env` con `set-backup-key.ps1` (guía 07, paso 1, pasos 3 y 4).
2. Elegir la copia: preferí la del **pendrive de copias**; si usás una de Google Drive, seguí [Si la copia no sale de esta PC](#si-la-copia-no-sale-de-esta-pc-pc-nueva-o-pc-rota). Descifrarla (paso 1 de esta guía).
3. Restaurar directamente en la base `kiosco`, que ya existe (la creó `setup-database.sql`):

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" --exit-on-error --no-owner --no-privileges --role=kiosco_owner -h 127.0.0.1 -U postgres -d kiosco "C:\kiosco\data\restaurar\<archivo>.dump"
   ```

4. Correr `update-db.ps1` (aplica las migraciones que falten y los permisos).
5. Restaurar los adjuntos (paso 4) y seguir desde el paso 5.

> [!NOTE]
> `pg_restore` de PostgreSQL 16 lee copias hechas con la versión 16. La PC nueva tiene que tener PostgreSQL 16 o más nuevo.

## Si la clave está en papel

Sirve si el pendrive de la clave no está a mano, se rompió o se perdió. La clave del papel se tipea en PowerShell y **no se guarda en ningún archivo** (ADR 006, sección 7.1).

### Opción A: tipear la clave y pasársela a `age` directamente

**Antes de tipear la clave: comprobar que PowerShell no está copiando la consola a un archivo** (la "transcripción"). Si estuviera activa, lo que aparece en pantalla quedaría guardado en el disco `C:`. En PowerShell como administrador:

```powershell
Get-ItemProperty HKLM:\SOFTWARE\Policies\Microsoft\Windows\PowerShell\Transcription -ErrorAction SilentlyContinue
Get-ItemProperty HKCU:\SOFTWARE\Policies\Microsoft\Windows\PowerShell\Transcription -ErrorAction SilentlyContinue
```

- Si no muestran nada, o muestran `EnableTranscripting : 0`, está apagada: seguí.
- Si muestran `EnableTranscripting : 1`, **no tipees la clave**: avisale al desarrollador para que la apague primero. (comprobar en la PC)

Abrí una ventana **nueva** de PowerShell como administrador y escribí estas líneas, de a una. En `<nombre>` va el nombre de la copia elegida (por ejemplo `kiosco_20261210-213512_cierre`):

```powershell
Set-PSReadLineOption -HistorySaveStyle SaveNothing
$OutputEncoding = [Text.Encoding]::ASCII
$s = Read-Host 'Clave del papel (AGE-SECRET-KEY-PQ-1...; no se ve al tipear)' -AsSecureString
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
$k = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) -replace '\s', '').ToUpperInvariant()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); $s.Dispose()
$pub = $k | & C:\kiosco\tools\age\age-keygen.exe -y -
$pub.Substring($pub.Length - 8)
$k | & C:\kiosco\tools\age\age.exe --decrypt --identity - --output "C:\kiosco\data\restaurar\<nombre>.dump" "C:\KioscoCopias\bases\<nombre>.dump.age"
Remove-Variable -Name k, pub, s, b
```

1. La **primera línea** hace que esta ventana no guarde nada en el historial de PowerShell. **(comprobar en la PC)**
2. La **segunda** hace que la clave le llegue a `age` sin caracteres raros. **(comprobar en la PC)**
3. La **tercera** te pide la clave: escribí la línea del papel que empieza con `AGE-SECRET-KEY-PQ-1` (77 caracteres) y Enter. **No se ve mientras la escribís** (aparecen asteriscos): así no queda en pantalla ni en ningún archivo. Escribila con cuidado, mirando el papel. Da igual mayúsculas o minúsculas, y los espacios se sacan solos.
4. La **cuarta, la quinta y la sexta** preparan la clave en la memoria (sin espacios y en mayúsculas) y borran la copia intermedia. No muestran nada. **(comprobar en la PC)**
5. La **séptima y la octava** comprueban la clave: muestran 8 caracteres que tienen que ser **los mismos** que dice la hoja de la clave (y que el final de `CLAVE-PUBLICA.txt`).
   - Si aparece un error en rojo, o los 8 caracteres no coinciden, hay un error de tipeo: volvé a la tercera línea y escribí de nuevo desde ahí hasta la octava.
6. La **novena** descifra la copia (como el paso 1, pero la clave viene de lo que tipeaste). Siempre con `--output`, nunca con `>`. Para otra copia, repetí solo esta línea con otro nombre. Después seguí con la comprobación de `pg_restore --list` del paso 1 y con el paso 2.
7. La **décima** borra la clave de las variables de esta ventana.

**Adjuntos (paso 4):** se usa `-KeyPrompt` en lugar de `-KeyFile`; el script te pide la clave una vez (no se ve al tipear) y muestra los 8 caracteres para comparar con la hoja:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\restore-attachments.ps1 -KeyPrompt -From C:\KioscoCopias\adjuntos -To C:\kiosco\data\uploads
```

**Al terminar, cerrá esta ventana de PowerShell**: aunque la última línea borra las variables, la clave puede seguir en la memoria de esa ventana hasta que se cierra.

(comprobar en la PC: que estas líneas y `-KeyPrompt` funcionan en Windows PowerShell 5.1. Si no funcionan, usá la opción B.)

### Opción B: pasar la clave del papel a un pendrive nuevo

Si la opción A o `-KeyPrompt` no funcionan. La clave se escribe **directo en un pendrive vacío**, nunca en el disco `C:`. Antes, la misma comprobación de la transcripción que en la opción A. Conectá el pendrive y fijate qué letra tiene (acá, `E:`):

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

- La última línea muestra una clave larga que empieza con `age1pq1`: sus **últimos 8 caracteres** tienen que ser los de la hoja. Si da error, hay un error de tipeo: repetí desde la segunda línea (el archivo del pendrive se reemplaza).
- Después se restaura igual que con el pendrive del dueño: pasos 1 y 4 con `E:\clave-copias-kiosco.txt`.
- Cerrá la ventana de PowerShell al terminar. (comprobar en la PC)

> [!WARNING]
> Con la opción B queda **una copia más de la clave** en ese pendrive. Si el pendrive original **se rompió**, el nuevo lo reemplaza: hacé la prueba mensual con él. Si el original **se perdió**, después de restaurar hay que **cambiar la clave** (ver [Cambio de la clave de las copias](#cambio-de-la-clave-de-las-copias)). Si el original solo no estaba a mano, qué hacer con el pendrive nuevo **lo decide el dueño** (pendiente de respuesta). Mientras tanto, guardalo como guardás las otras dos copias, nunca conectado a la PC del kiosco.

## Listo cuando

- [ ] La base restaurada tiene la última venta de antes de la copia.
- [ ] `health` responde `ok` y el dueño puede entrar.
- [ ] La última caja y las últimas ventas se ven bien.
- [ ] Las fotos de facturas se ven en las compras.
- [ ] La base `kiosco_antes_...` quedó guardada hasta nuevo aviso.
- [ ] Si la copia vino de Google Drive: se revisó la actividad del archivo y, si estaba también en el pendrive, las huellas coinciden.
- [ ] Si se tipeó la clave del papel: la transcripción de PowerShell estaba apagada y se cerró la ventana.
- [ ] Ninguna clave ni archivo descifrado quedó en `C:\kiosco\data\restaurar`.
- [ ] La prueba mensual dio "Prueba OK" (y la de la copia 2, cada 6 meses).
