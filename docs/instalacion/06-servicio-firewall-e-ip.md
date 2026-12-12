# 06. Servicio, firewall e IP fija

Para: quien instala. Acá la API pasa a ser un **servicio de Windows**: arranca sola al prender la PC, sin que nadie inicie sesión, y se reinicia si se cae. Después se abre el firewall para que solo entre el WiFi del local, se fija la IP de la PC y se instala la herramienta de cifrado de las copias.

Necesitás: el código compilado (guía 03), la base lista (guías 04 y 05), el archivo **WinSW 2.12.0** (`WinSW.NET461.exe`, descargado de los releases oficiales del proyecto WinSW en GitHub) y su SHA-256 **calculado y comparado** con el publicado por el proyecto. Si la PC no tiene internet, también el `.zip` de `age` 1.3.2 (ver el paso 2).

## Paso 1: preparar WinSW

1. Con la **sesión de Windows del administrador** iniciada, descargá `WinSW.NET461.exe` (versión 2.12.0) y dejalo en la carpeta **Descargas del administrador** (`C:\Users\<administrador>\Downloads`; el Explorador la muestra como "Descargas"). Si lo trajiste en un pendrive desde otra PC, copialo ahí. Lo mismo con el `.zip` de `age` si la PC no tiene internet.

   > [!WARNING]
   > **No uses una carpeta nueva en `C:\`** (como `C:\descargas`). Las carpetas que se crean en la raíz de `C:` dejan que **cualquier usuario** de la PC modifique lo que hay adentro: alguien con el usuario del mostrador podría cambiar el programa por otro antes de instalarlo. La carpeta Descargas del administrador solo la puede tocar el administrador. (ADR 006, sección 3.2)

2. Calculá su huella (SHA-256), en PowerShell **como administrador** (con la sesión del administrador):

   ```powershell
   Get-FileHash -Algorithm SHA256 "$env:USERPROFILE\Downloads\WinSW.NET461.exe"
   ```

3. Comparala con el SHA-256 publicado por el proyecto WinSW para esa versión. Tienen que ser **iguales**. Si no, no lo uses.

El script también verifica esa huella y se niega a instalar si no coincide. Para que nadie pueda cambiar el archivo en el medio, el script **primero lo copia** a una carpeta que solo pueden escribir los administradores, verifica la huella **sobre esa copia** y usa solo la copia (lo mismo con el `.zip` de `age`).

Para comprobar que la carpeta de descargas está bien protegida:

```powershell
icacls "$env:USERPROFILE\Downloads"
```

Tienen que aparecer solo tu usuario administrador, `SYSTEM` y `Administradores`. Si aparece `Usuarios`, `Usuarios autenticados` o el usuario del mostrador, no sigas y avisale al desarrollador. (comprobar en la PC)

## Paso 2: instalar el servicio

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
- Reemplazá `<...>` por los valores reales, sin los signos.

Lo que hace el script, en orden:

1. Verifica el SHA-256 de WinSW y crea `C:\kiosco` **sin herencia de permisos**: no hereda nada de `C:\`. Rechaza cualquier carpeta de la instalación que sea un enlace (junction o enlace simbólico).
2. Baja `age` 1.3.2 del release oficial (o usa el `-AgeZip`), **verifica su SHA-256 fijo** y deja `age.exe`, `age-keygen.exe` y `age-inspect.exe` en `C:\kiosco\tools\age`.
3. Instala el servicio `kiosco-api` con WinSW y lo pasa a la **cuenta de servicio virtual `NT SERVICE\kiosco-api`**, antes de iniciarlo.
4. Aplica los permisos de las carpetas (tabla de abajo).
5. Inicia el servicio.

Al final dice `Servicio kiosco-api instalado e iniciado con la cuenta NT SERVICE\kiosco-api (sin contraseña).` y `age 1.3.2 instalado en C:\kiosco\tools\age.`

> [!WARNING]
> **Pendiente de confirmar antes de entregar (en la máquina virtual, no en el kiosco):** el SHA-256 de `age` que trae el script coincide con una descarga del release oficial (lo confirmó `seguridad` el 2026-12-12), pero eso es "confiar la primera vez" y los programas de `age` **no están firmados**. Antes de entregar: calcular `Get-FileHash` del `.zip`, compararlo con el *digest* que muestra la página del release `v1.3.2` en GitHub, bajarlo otra vez desde **otra red** y comparar, y (opcional) `gh attestation verify` si el release tiene atestaciones (ADR 006, sección 10). Si algo no coincide, no se entrega. (comprobar en la PC)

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

## Paso 3: firewall

Abre **un solo puerto** (3000) solo para la red del WiFi del local. Se corre como administrador:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\firewall.ps1 -Subnet 192.168.1.0/24
```

- Cambiá `192.168.1.0/24` por la **red real del WiFi del local**, la misma que pusiste en `LOCAL_CIDRS` del `.env`. No se acepta `0.0.0.0/0`.
- El script además **borra**:
  - las reglas que haya dejado el instalador de PostgreSQL para el puerto **5432**: la base nunca tiene que ser accesible desde afuera de la PC;
  - las reglas de entrada **por programa** para `node.exe`. Windows las crea si alguien acepta el aviso "Permitir acceso" la primera vez que corre Node, y dejarían entrar a Node por cualquier puerto y desde cualquier red.

> [!NOTE]
> Si en esa PC se usara Node para otra cosa que necesite recibir conexiones, su regla también se borra. En la PC del kiosco no debería haber nada así.

**Cómo verificar:** `Get-NetFirewallRule -DisplayName "Kiosco - API (WiFi del local)"` existe, y `Get-NetFirewallRule -Direction Inbound` no tiene ninguna regla para el 5432 ni para `node.exe`. (comprobar en la PC)

## Paso 4: IP fija para la PC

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

## Listo cuando

- [ ] `Get-Service kiosco-api` está en **Running** y en **Automatic**.
- [ ] `http://localhost:3000/api/health` responde `{"status":"ok"}`.
- [ ] El firewall tiene la regla del puerto 3000 solo para la red del local, y no hay reglas de 5432 ni de `node.exe`.
- [ ] La PC tiene IP fija en el router y `LOCAL_ALLOWED_HOSTS` la incluye.
- [ ] WinSW y el `.zip` de `age` se guardaron en las **Descargas del administrador** (no en una carpeta de `C:\`) e `icacls` de esa carpeta no muestra `Usuarios` ni `Usuarios autenticados`.
- [ ] La cuenta del servicio es `NT SERVICE\kiosco-api` y `age` 1.3.2 está en `C:\kiosco\tools\age` (con el SHA-256 comparado en la máquina virtual antes de entregar).

Siguiente: [07. Copias: clave, Google Drive y pendrive](07-copias-drive-y-pendrive.md).
