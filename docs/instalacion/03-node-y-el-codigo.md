# 03. Node 24 y el código

Para: quien instala. Node es el programa que ejecuta la API y las pantallas. Se instala con el instalador oficial, **sin** las herramientas para compilar módulos nativos (no hacen falta: todo el sistema es JavaScript puro).

Necesitás: la cuenta de administrador, internet y el **.zip** de la versión aprobada del sistema (la entrega quien instala; <!-- PENDIENTE: definir dónde se publica el .zip de cada versión --> (comprobar en la PC)).

## Paso 1: instalar Node 24 LTS

1. Descargá el instalador `.msi` de **Node.js 24.x LTS** desde nodejs.org (la versión que indica `.nvmrc` del proyecto).
2. Ejecutalo como administrador. Aceptá las opciones por defecto (carpeta `C:\Program Files\nodejs`).
3. En la pantalla de **Tools for Native Modules**, **dejá sin marcar** la casilla.
4. Cerrá PowerShell y abrilo de nuevo (para que tome el PATH).

**Cómo verificar:**

```powershell
node -v
npm -v
```

`node -v` tiene que mostrar `v24.x.x` y `npm -v`, `11.x` o superior.

## Paso 2: poner la versión en `C:\kiosco\app`

1. Creá la carpeta de trabajo (como administrador):

   ```powershell
   New-Item -ItemType Directory -Force C:\kiosco | Out-Null
   ```

2. Descomprimí el .zip de la versión dentro de `C:\kiosco`, de forma que quede la carpeta `C:\kiosco\app` con adentro, entre otras cosas, las carpetas `apps`, `packages` y `deploy`.

   > [!NOTE]
   > Si el .zip trae una carpeta de nombre de versión adentro (por ejemplo `kiosco-gestion-vX.Y.Z`), renombrala a `app`. Lo importante es que existan `C:\kiosco\app\deploy\windows\install-service.ps1` y `C:\kiosco\app\package.json`.

3. Verificá que estén los archivos de la carpeta `deploy`:

   ```powershell
   Get-ChildItem C:\kiosco\app\deploy\windows
   ```

   Tienen que aparecer `install-service.ps1`, `update-db.ps1`, `firewall.ps1`, `apply-permissions.ps1`, `set-backup-key.ps1`, `restore-attachments.ps1`, `kiosco-api.xml` y la carpeta `sql`.

## Paso 3: instalar dependencias y compilar

Desde `C:\kiosco\app`, como administrador:

```powershell
cd C:\kiosco\app
npm ci
npm run build
```

- `npm ci` descarga las librerías. **Necesita internet** y puede tardar varios minutos. Esta es una de las dos veces que hace falta internet (la otra es al actualizar).
- `npm run build` compila la API y las pantallas.

**Cómo verificar:** los dos archivos siguientes tienen que existir:

```powershell
Test-Path C:\kiosco\app\apps\api\dist\server.mjs
Test-Path C:\kiosco\app\apps\web\dist\index.html
```

Los dos tienen que dar **True**. Si alguno da **False**, el servicio no va a arrancar: volvé a correr `npm run build` y mirá si hay errores en rojo.

> [!WARNING]
> Todavía **no** arranques la API a mano ni el servicio: falta crear la base y el archivo `.env` (guías 04 y 05).

## Paso 4: la herramienta de cifrado de las copias (`age`)

Las copias se guardan **cifradas** con `age` 1.3.2. **No hace falta instalarla a mano**: la instala `install-service.ps1` (guía 06).

- El script baja el `.zip` oficial del proyecto `age` (o usa uno que ya tengas, con `-AgeZip`, si la PC no tiene internet), **verifica su SHA-256** y deja solo tres programas en `C:\kiosco\tools\age`: `age.exe`, `age-keygen.exe` y `age-inspect.exe`.
- **Pendiente de confirmar antes de entregar:** el SHA-256 que trae el script (`F48D8F8F9EBE903AB5027ED067652F2CC1DB94BC206976430133B905DCD8E8C7`) se calculó bajando el archivo. El proyecto no publica un archivo de sumas, así que hay que **compararlo con el *digest* SHA-256 que muestra la página del release `v1.3.2` en GitHub**. Si no coincide, no se entrega. (comprobar en la PC)

Las carpetas que se crean en `C:\kiosco`:

```text
C:\kiosco\
  app\              código del sistema (paso 2 de esta guía)
  data\
    uploads\        fotos de las facturas
    backup-tmp\     copia de la base en claro, unos segundos (el personal no tiene acceso)
    restaurar\      para restaurar y la prueba mensual (solo administradores)
    logs\           registro del servicio
  tools\
    winsw\          WinSW, el programa que hace de servicio
    age\            age, age-keygen y age-inspect
C:\KioscoCopias\    carpeta que sube Google Drive (solo archivos cifrados)
```

Quién puede hacer qué con cada carpeta (el detalle completo está en la guía 06):

| Carpeta | Administrador | El servicio | El usuario del mostrador |
|---|---|---|---|
| `C:\kiosco\tools\winsw` y `tools\age` | Control total | Leer y ejecutar (nunca cambiar) | Sin acceso |
| `C:\kiosco\data\backup-tmp` | Control total | Modificar | **Sin acceso** |
| `C:\kiosco\data\restaurar` | Control total | **Sin acceso** | **Sin acceso** |
| `C:\KioscoCopias` | Control total | Modificar | Solo leer (lo necesita Google Drive) |

> [!NOTE]
> `tools\age` no se puede cambiar desde la cuenta del servicio: si alguien pudiera reemplazar `age.exe` por otro programa, ese programa recibiría la copia de la base en claro.

## Listo cuando

- [ ] `node -v` da `v24.x` y `npm -v` da `11` o más.
- [ ] `C:\kiosco\app` tiene la carpeta `deploy\windows` completa.
- [ ] `npm ci` y `npm run build` terminaron sin error.
- [ ] `apps\api\dist\server.mjs` y `apps\web\dist\index.html` existen.
- [ ] Se sabe que `age` la instala la guía 06 y que el SHA-256 queda pendiente de comparar con el release.

Siguiente: [04. Base, usuarios y `.env`](04-base-usuarios-y-env.md).
