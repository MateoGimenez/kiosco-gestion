# 03. Node 24 y el código

Para: quien instala. Node es el programa que ejecuta la API y las pantallas. Se instala con el instalador oficial, **sin** las herramientas para compilar módulos nativos (no hacen falta: todo el sistema es JavaScript puro).

Necesitás: la cuenta de administrador, internet y el **.zip** de la versión aprobada del sistema (la entrega quien instala; <!-- PENDIENTE: definir dónde se publica el .zip de cada versión -->).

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

   Tienen que aparecer `install-service.ps1`, `update-db.ps1`, `firewall.ps1`, `kiosco-api.xml` y la carpeta `sql`.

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

## Listo cuando

- [ ] `node -v` da `v24.x` y `npm -v` da `11` o más.
- [ ] `C:\kiosco\app` tiene la carpeta `deploy\windows` completa.
- [ ] `npm ci` y `npm run build` terminaron sin error.
- [ ] `apps\api\dist\server.mjs` y `apps\web\dist\index.html` existen.

Siguiente: [04. Base, usuarios y `.env`](04-base-usuarios-y-env.md).
