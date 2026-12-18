# 06. Servicio, firewall e IP fija

Para: quien instala. Acá la API pasa a ser un **servicio de Windows**: arranca sola al prender la PC, sin que nadie inicie sesión, y se reinicia si se cae. Después se abre el firewall para que solo entre el WiFi del local, se fija la IP de la PC y se instala la herramienta de cifrado de las copias.

Necesitás: el código compilado (guía 03), la base lista (guías 04 y 05), el archivo **WinSW 2.12.0** (`WinSW.NET461.exe`, descargado de los releases oficiales del proyecto WinSW en GitHub) y su SHA-256 **calculado y comparado** con el publicado por el proyecto. Si la PC no tiene internet, también el `.zip` de `age` 1.3.2 (ver el paso 2).

## Con el instalador (camino principal)

El instalador hace esta guía solo. Antes, leé la [guía 00](00-antes-del-instalador.md).

**Lo que hace el `.exe` (pasos de la lista):**

- `tools.stage`: verifica WinSW y `age` contra sus huellas fijas y los deja en `C:\kiosco\tools`. Las huellas están en el instalador; no hay que compararlas a mano.
- `service.install`: instala el servicio `kiosco-api` con WinSW, en la cuenta `NT SERVICE\kiosco-api` (sin contraseña y sin permisos de administrador).
- `service.permissions`: arma los permisos de cada carpeta desde cero y los compara uno por uno con la tabla de abajo.
- `service.start`: inicia el servicio y espera hasta 60 segundos a que `/api/health` responda `ok`.
- `network.firewall`: deja **una sola** regla: el puerto 3000, solo para la red del local. Borra las reglas que abran el 5432, `node.exe`, `postgres.exe` o `pg_ctl.exe`, y cualquier otra que abra el 3000 o el 3001.
- `network.envhosts`: escribe `LOCAL_CIDRS` y `LOCAL_ALLOWED_HOSTS` en el `.env` y reinicia el servicio.

**Lo que te pregunta:** la red del WiFi del local (la subred, por ejemplo `192.168.1.0/24`) y la conexión de red que corresponde.

**Lo que queda a mano:** reservar la IP fija de la PC en el router (paso 4 de esta guía). El instalador no puede hacerlo.

## A mano (respaldo)

Usá esta parte solo si el instalador no sirve.

### Paso 1: preparar WinSW

1. Con la **sesión de Windows del administrador** iniciada, descargá `WinSW.NET461.exe` (versión 2.12.0) y dejalo en la carpeta **Descargas del administrador** (`C:\Users\<administrador>\Downloads`; el Explorador la muestra como "Descargas"). Si lo trajiste en un pendrive desde otra PC, copialo ahí. Lo mismo con el `.zip` de `age` si la PC no tiene internet.

   > [!WARNING]
   > **No uses una carpeta nueva en `C:\`** (como `C:\descargas`). Las carpetas que se crean en la raíz de `C:` dejan que **cualquier usuario** de la PC modifique lo que hay adentro: alguien con el usuario del mostrador podría cambiar el programa por otro antes de instalarlo. La carpeta Descargas del administrador solo la puede tocar el administrador. (ADR 006, sección 3.2)

2. Calculá su huella (SHA-256), en PowerShell **como administrador** (con la sesión del administrador):

   ```powershell
   Get-FileHash -Algorithm SHA256 "$env:USERPROFILE\Downloads\WinSW.NET461.exe"
   ```

3. Comparala con el valor fijado en el script: `B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F`. **WinSW no publica un SHA-256** en su release, por eso el valor de referencia es el que fijó el proyecto. Tienen que ser **iguales**. Si no, no lo uses.

El script también verifica esa huella y se niega a instalar si no coincide. Para que nadie pueda cambiar el archivo en el medio, el script **primero lo copia** a una carpeta que solo pueden escribir los administradores, verifica la huella **sobre esa copia** y usa solo la copia (lo mismo con el `.zip` de `age`).

Para comprobar que la carpeta de descargas está bien protegida:

```powershell
icacls "$env:USERPROFILE\Downloads"
```

Tienen que aparecer solo tu usuario administrador, `SYSTEM` y `Administradores`. Si aparece `Usuarios`, `Usuarios autenticados` o el usuario del mostrador, no sigas y avisale al desarrollador. (comprobar en la PC)

### Paso 2: instalar el servicio

En PowerShell como administrador, parado en `C:\kiosco\app`:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 `
  -WinSwExe "$env:USERPROFILE\Downloads\WinSW.NET461.exe" `
  -WinSwSha256 <SHA-256 que comparaste> `
  -DailyUser <usuario del mostrador> `
  -DisableFastStartup
```

- `-DailyUser` es el usuario de Windows del día a día (guía 01, paso 3). Es el que usa Google Drive y el que solo **lee** la carpeta de copias.
- `-DisableFastStartup` apaga el inicio rápido (guía 01, paso 4).
- Si la PC **no tiene internet**, agregá `-AgeZip "$env:USERPROFILE\Downloads\age-v1.3.2-windows-amd64.zip"` (el `.zip` de `age` bajado antes en otra PC y copiado a las Descargas del administrador). El script lo verifica igual.
- `-WinSwSha256` ya no es obligatorio: si no lo pasás, el script usa el valor fijado (el de arriba). Si lo pasás con **otro** valor, el script avisa y se detiene.
- Reemplazá `<...>` por los valores reales, sin los signos.

Lo que hace el script, en orden:

1. Verifica el SHA-256 de WinSW y crea `C:\kiosco` **sin herencia de permisos**: no hereda nada de `C:\`. Rechaza cualquier carpeta de la instalación que sea un enlace (junction o enlace simbólico).
2. Baja `age` 1.3.2 del release oficial (o usa el `-AgeZip`), **verifica su SHA-256 fijo** y deja `age.exe`, `age-keygen.exe` y `age-inspect.exe` en `C:\kiosco\tools\age`.
3. Instala el servicio `kiosco-api` con WinSW y lo pasa a la **cuenta de servicio virtual `NT SERVICE\kiosco-api`**, antes de iniciarlo.
4. Aplica los permisos de las carpetas (tabla de abajo).
5. Inicia el servicio.

Al final dice `Servicio kiosco-api instalado e iniciado con la cuenta NT SERVICE\kiosco-api (sin contraseña).` y `age 1.3.2 instalado en C:\kiosco\tools\age.`

> [!WARNING]
> El SHA-256 de `age` 1.3.2 que trae el script (`F48D8F8F9EBE903AB5027ED067652F2CC1DB94BC206976430133B905DCD8E8C7`) coincide con el *digest* SHA-256 que muestra la página del release `v1.3.2` en GitHub (verificado el 2026-12-18). Los programas de `age` no están firmados: si el `.zip` de la PC no da esa huella, no se instala.

### La cuenta del servicio

- Es una cuenta que Windows crea sola: **`NT SERVICE\kiosco-api`**. **No tiene contraseña**, así que no hay nada que escribir, guardar ni cambiar.
- No es administradora y **no se puede usar para entrar a Windows**.
- Si la PC viene de una instalación anterior con otro usuario de servicio creado a mano, ya no se usa. Consultá con el desarrollador antes de borrarlo.

### Permisos de las carpetas

Lo aplica el script (`icacls`). Cada carpeta recibe solo lo que se indica:

| Carpeta o archivo | Administradores y SYSTEM | El servicio `kiosco-api` | El usuario del mostrador |
|---|---|---|---|
| `C:\kiosco` y `C:\kiosco\data` | Control total | Sin permiso propio (solo pasa por ahí) | Sin acceso |
| `C:\kiosco\app` | Control total | Leer y ejecutar | Sin acceso |
| `C:\kiosco\app\.env` | Control total | Solo leer | **Sin acceso** |
| `C:\kiosco\data\uploads`, `backup-tmp`, `logs` | Control total | Modificar | **Sin acceso** |
| `C:\kiosco\data\restaurar` | Control total | **Sin acceso** | **Sin acceso** |
| `C:\kiosco\tools\winsw` y `C:\kiosco\tools\age` | Control total | Leer y ejecutar (**nunca** cambiar) | **Sin acceso** |
| `C:\KioscoCopias` | Control total | Modificar | Solo leer |

La carpeta `backup-tmp` tiene la copia de la base **en claro** durante unos segundos. Por eso el personal no la puede abrir, y el script le pone "no indexar" para que la búsqueda de Windows no guarde nada de su contenido.

**Cómo verificar:**

```powershell
Get-Service kiosco-api
```

Tiene que estar en **Running**, y con `Get-Service kiosco-api | Select-Object StartType`, **Automatic**.

Después, en el navegador de la PC, abrí `http://localhost:3000/api/health`. Tiene que mostrar `{"status":"ok"}`.

> [!NOTE]
> Si el servicio no arranca, el detalle está en `C:\kiosco\data\logs`. Si hace falta, avisá al desarrollador con el archivo de log. Nunca pegues una clave en el mensaje.

> [!NOTE]
> El servicio se llama `kiosco-api` (igual que en WinSW). Para reiniciarlo después de cambiar el `.env`: `Restart-Service kiosco-api`. Para pararlo: `Stop-Service kiosco-api`.

### Paso 3: firewall

Abre **un solo puerto** (3000) solo para la red del WiFi del local. Se corre como administrador:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\firewall.ps1 -Subnet 192.168.1.0/24
```

- Cambiá `192.168.1.0/24` por la **red real del WiFi del local**, la misma que pusiste en `LOCAL_CIDRS` del `.env`. No se acepta `0.0.0.0/0`.
- El script además **borra**:
  - las reglas que haya dejado el instalador de PostgreSQL para el puerto **5432**: la base nunca tiene que ser accesible desde afuera de la PC;
  - las reglas de entrada **por programa** para `node.exe`. Windows las crea si alguien acepta el aviso "Permitir acceso" la primera vez que corre Node, y dejarían entrar a Node por cualquier puerto y desde cualquier red.
  - las reglas de entrada **por programa** para `postgres.exe` y `pg_ctl.exe` (PostgreSQL), por la misma razón;
  - cualquier **otra** regla de entrada habilitada que abra el 3000 o el 3001 (solo vale la del kiosco).

> [!NOTE]
> Si en esa PC se usara Node para otra cosa que necesite recibir conexiones, su regla también se borra. En la PC del kiosco no debería haber nada así.

**Cómo verificar:** `Get-NetFirewallRule -DisplayName "Kiosco - API (WiFi del local)"` existe, y `Get-NetFirewallRule -Direction Inbound` no tiene ninguna regla para el 5432 ni para `node.exe`. (comprobar en la PC)

### Paso 4: IP fija para la PC

Si la PC cambia de IP, las tablets no la encuentran. Hay que **reservarle una IP** en el router (reserva DHCP por dirección MAC).

1. Averiguá la IP actual y la dirección MAC de la PC:

   ```powershell
   ipconfig /all
   ```

   Anotá la **IPv4** y la **Dirección física** (MAC) del adaptador WiFi (o cable) que usa el kiosco.

2. Entrá a la configuración del router (con la dirección y el usuario de administrador que el cliente te dé; ver la [lista de datos del cliente](13-datos-del-cliente.md), punto 11).
3. Buscá la sección de **DHCP** o **Reserva de direcciones** y agregá la MAC de la PC con una IP fija dentro de la red, por ejemplo `192.168.1.10`.
4. Guardá. Reiniciá la PC y confirmá con `ipconfig` que quedó esa IP.

> [!WARNING]
> **PENDIENTE:** el paso exacto depende del modelo de router del cliente. Anotarlo acá cuando se conozca el modelo (comprobar en la PC).

Después de fijar la IP, **actualizá el `.env`** (ver guía 04):

- `LOCAL_ALLOWED_HOSTS` tiene que tener la IP fija (`localhost,127.0.0.1,::1,192.168.1.10`).

Y reiniciá el servicio:

```powershell
Restart-Service kiosco-api
```

## Si `C:\kiosco` quedó sin permisos (error 2)

Pasó con una versión anterior de los scripts: al aplicar los permisos, la carpeta `C:\kiosco` quedó sin ninguna entrada, y el siguiente `icacls` dijo "El nombre del directorio no es válido". Si te pasa, este es el arreglo. PowerShell como administrador:

```powershell
cd C:\Windows\System32
icacls C:\kiosco /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F'
```

- `S-1-5-32-544` es el grupo **Administradores** y `S-1-5-18` es **SYSTEM**.
- Las **comillas simples son obligatorias** en PowerShell. Sin ellas, el `*` y los paréntesis se interpretan mal.
- Después, aplicá otra vez los permisos desde `C:\kiosco\app`:

  ```powershell
  cd C:\kiosco\app
  powershell -ExecutionPolicy Bypass -File deploy\windows\apply-permissions.ps1 -DailyUser <usuario del mostrador>
  ```

  El script arma la ACL desde cero. Ya **no depende de la carpeta donde esté parada la consola**: se mueve solo a `C:\Windows\System32` mientras corre. Si preferís, volvé a correr el instalador, que hace lo mismo.
- Verificá con `icacls C:\kiosco` que solo aparezcan Administradores, SYSTEM y las cuentas que correspondan.

> [!WARNING]
> No agregues `2>&1` ni `2>$null` a estos comandos. En PowerShell 5.1, esa redirección convierte cada aviso de un programa en un error y corta el script, aunque el programa haya terminado bien.

## Listo cuando

- [ ] `Get-Service kiosco-api` está en **Running** y en **Automatic**.
- [ ] `http://localhost:3000/api/health` responde `{"status":"ok"}`.
- [ ] El firewall tiene la regla del puerto 3000 solo para la red del local, y no hay reglas de 5432 ni de `node.exe`.
- [ ] La PC tiene IP fija en el router y `LOCAL_ALLOWED_HOSTS` la incluye.
- [ ] WinSW y el `.zip` de `age` se guardaron en las **Descargas del administrador** (no en una carpeta de `C:\`) e `icacls` de esa carpeta no muestra `Usuarios` ni `Usuarios autenticados`.
- [ ] La cuenta del servicio es `NT SERVICE\kiosco-api` y `age` 1.3.2 está en `C:\kiosco\tools\age`, con su SHA-256 comparado con el del release.

Siguiente: [07. Copias: clave, Google Drive y pendrive](07-copias-drive-y-pendrive.md).
