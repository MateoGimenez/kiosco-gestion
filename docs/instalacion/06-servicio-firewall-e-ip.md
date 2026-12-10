# 06. Servicio, firewall e IP fija

Para: quien instala. Acá la API pasa a ser un **servicio de Windows**: arranca sola al prender la PC, sin que nadie inicie sesión, y se reinicia si se cae. Después se abre el firewall para que solo entre el WiFi del local y se fija la IP de la PC.

Necesitás: el código compilado (guía 03), la base lista (guías 04 y 05), el archivo **WinSW 2.12.0** (`WinSW.NET461.exe`, descargado de los releases oficiales del proyecto WinSW en GitHub) y su SHA-256 **calculado y comparado** con el publicado por el proyecto.

## Paso 1: preparar WinSW

1. Descargá `WinSW.NET461.exe` (versión 2.12.0) y guardalo en `C:\descargas`.
2. Calculá su huella (SHA-256):

   ```powershell
   Get-FileHash -Algorithm SHA256 C:\descargas\WinSW.NET461.exe
   ```

3. Comparala con el SHA-256 publicado por el proyecto WinSW para esa versión. Tienen que ser **iguales**. Si no, no lo uses.

El script también verifica esa huella y se niega a instalar si no coincide.

## Paso 2: instalar el servicio

En PowerShell como administrador, parado en `C:\kiosco\app`:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 `
  -WinSwExe C:\descargas\WinSW.NET461.exe `
  -WinSwSha256 <SHA-256 que comparaste> `
  -DailyUser <usuario estándar del mostrador> `
  -DisableFastStartup
```

- `-DailyUser` es el usuario de Windows del día a día (guía 01, paso 3). Así Google Drive puede leer la carpeta de copias.
- `-DisableFastStartup` apaga el inicio rápido (guía 01, paso 4).
- Reemplazá `<...>` por los valores reales, sin los signos.

Lo que hace el script, en orden:

1. Crea la cuenta local **kiosco-svc**, **usuario estándar** (sin permisos de administrador), con una clave al azar que **nadie** necesita conocer. La clave no se muestra ni se guarda: va directo al administrador de servicios de Windows.
2. Crea las carpetas de datos y aplica los permisos (`icacls`): el código lo lee solo el servicio; el `.env` lo lee solo el servicio y los administradores; las copias las escribe el servicio y el usuario del mostrador solo las lee.
3. Instala el servicio **kiosco-api** y lo inicia.

Al final dice `Servicio kiosco-api instalado e iniciado.`

**Cómo verificar:**

```powershell
Get-Service kiosco-api
```

Tiene que estar en **Running**, y con `Get-Service kiosco-api | Select-Object StartType`, **Automatic**.

Después, en el navegador de la PC, abrí `http://localhost:3000/api/health`. Tiene que mostrar `{"status":"ok"}`.

> [!NOTE]
> Si el servicio no arranca, el detalle está en `C:\kiosco\data\logs`. Si hace falta, avisá al desarrollador con el archivo de log (sin pegar ninguna clave en el mensaje).

> [!NOTE]
> El servicio se llama `kiosco-api` (igual que en WinSW). Para reiniciarlo después de cambiar el `.env`: `Restart-Service kiosco-api`. Para pararlo: `Stop-Service kiosco-api`.

## Paso 3: firewall

Abre **un solo puerto** (3000) solo para la red del WiFi del local. Se corre como administrador:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\firewall.ps1 -Subnet 192.168.1.0/24
```

- Cambiá `192.168.1.0/24` por la **red real del WiFi del local**, la misma que pusiste en `LOCAL_CIDRS` del `.env`.
- El script también borra cualquier regla de firewall que haya dejado el instalador de PostgreSQL para el puerto **5432**. La base nunca tiene que ser accesible desde afuera de la PC.

**Cómo verificar:** `Get-NetFirewallRule -DisplayName "Kiosco - API (WiFi del local)"` existe y `Get-NetFirewallRule -Direction Inbound` no tiene ninguna regla para el 5432. (comprobar en la PC)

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
> El paso exacto depende del modelo de router. <!-- PENDIENTE: cada instalación tiene su router; anotar acá el procedimiento del modelo del cliente --> (comprobar en la PC)

Después de fijar la IP, **actualizá el `.env`** (ver guía 04):

- `LOCAL_ALLOWED_HOSTS` tiene que tener la IP fija (`localhost,127.0.0.1,::1,192.168.1.10`).

Y reiniciá el servicio:

```powershell
Restart-Service kiosco-api
```

## Listo cuando

- [ ] `Get-Service kiosco-api` está en **Running** y en **Automatic**.
- [ ] `http://localhost:3000/api/health` responde `{"status":"ok"}`.
- [ ] El firewall tiene la regla del puerto 3000 solo para la red del local, y no hay regla de 5432.
- [ ] La PC tiene IP fija en el router y `LOCAL_ALLOWED_HOSTS` la incluye.

Siguiente: [07. Copias: Google Drive y pendrive](07-copias-drive-y-pendrive.md).
