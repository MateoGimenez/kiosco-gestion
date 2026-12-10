# 09. Actualizar el sistema

Para: quien instala. Lista de control para pasar la PC del kiosco a una **versión nueva** del sistema, sin perder datos.

Necesitás: el .zip de la versión nueva (con CI en verde y aprobada por el dueño del proyecto), la cuenta de administrador, la clave de `kiosco_owner` (la guarda el dueño) y **unos 30 minutos** sin caja abierta.

> [!WARNING]
> Actualizar **no** se hace con caja abierta ni en hora de venta. Elegí el momento con el kiosco cerrado.

> [!IMPORTANT]
> Los datos (base, fotos, copias, `.env`) **no** están dentro de `C:\kiosco\app`. Por eso reemplazar `app` no toca los datos. Si algo sale mal, se vuelve atrás (última sección).

## Antes

- [ ] La versión nueva tiene **CI en verde** y la aprobó el dueño del proyecto.
- [ ] El kiosco está **cerrado** o sin caja abierta.
- [ ] Se avisó al dueño y al encargado de que el sistema va a estar parado un rato.
- [ ] Se hizo una **copia a mano** y se verificó que quedó guardada:

  ```powershell
  cd C:\kiosco\app
  npm run backup:now
  ```

  Tiene que decir `Copia guardada: kiosco_....dump`. Después, mirá que el archivo esté en `C:\KioscoCopias\bases`. Si no aparece, **no sigas**.

## Durante

Todos los comandos, en PowerShell **como administrador**.

- [ ] **Parar el servicio:**

  ```powershell
  Stop-Service kiosco-api
  ```

- [ ] **Guardar la versión actual como `app-anterior`.** Si ya existe una `app-anterior` vieja, se borra primero (sin ella, el renombre falla):

  ```powershell
  cd C:\kiosco
  if (Test-Path .\app-anterior) { Remove-Item -Recurse -Force .\app-anterior }
  Rename-Item .\app app-anterior
  ```

- [ ] **Descomprimir la versión nueva** en `C:\kiosco\app` (igual que en la [guía 03, paso 2](03-node-y-el-codigo.md)).

- [ ] **Copiar el `.env`** de la versión anterior y **volver a aplicar los permisos**:

  ```powershell
  Copy-Item C:\kiosco\app-anterior\.env C:\kiosco\app\.env
  icacls C:\kiosco\app /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "kiosco-svc:(OI)(CI)RX"
  icacls C:\kiosco\app\.env /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F" "kiosco-svc:R"
  ```

  Estos permisos son los mismos que pone `install-service.ps1`. Sin ellos, el usuario del mostrador podría leer el `.env`. (comprobar en la PC)

  > [!NOTE]
  > Si la versión nueva trae **cambios en `deploy/windows/kiosco-api.xml`**, hay que volver a correr `install-service.ps1` (guía 06), que reinstala el servicio con la configuración nueva.

- [ ] **Compilar:**

  ```powershell
  cd C:\kiosco\app
  npm ci
  npm run build
  ```

- [ ] **Migrar y dar permisos** (pide la clave de `kiosco_owner`):

  ```powershell
  powershell -ExecutionPolicy Bypass -File deploy\windows\update-db.ps1
  ```

  Tiene que decir **Base al día.**

- [ ] **Iniciar el servicio:**

  ```powershell
  Start-Service kiosco-api
  ```

- [ ] **Verificar la salud:** `http://localhost:3000/api/health` responde `{"status":"ok"}`.

## Después

- [ ] Entrar con el dueño, buscar un producto por código de barras y ver la **caja** y un **reporte**.
- [ ] Mirar el registro del servicio en `C:\kiosco\data\logs`: no tiene que haber errores al arrancar.
- [ ] Mirar el estado de las copias (pantalla **Copias de seguridad** <!-- PENDIENTE: nombre del menú -->): tiene que decir que la última copia está bien.
- [ ] Hacer una venta de prueba (y anularla, si el dueño lo autoriza) o, al menos, que el mostrador responda.

## Volver atrás

**Cuándo:** el servicio no arranca, `health` no responde `ok`, o falla la venta de prueba.

**Cómo:**

1. Parar el servicio: `Stop-Service kiosco-api`.
2. Mover la versión nueva fuera y volver la anterior:

   ```powershell
   cd C:\kiosco
   Rename-Item .\app app-nueva-fallida
   Rename-Item .\app-anterior app
   ```

3. **Si la migración ya se aplicó** (`update-db.ps1` terminó con "Base al día" en la versión nueva), la base tiene tablas que la versión vieja puede no entender. En ese caso, **hay que restaurar la copia** de la sección "Antes" con la [guía 10](10-restaurar-una-copia.md). Si la migración no se llegó a correr, alcanza con el paso 2.
4. Iniciar el servicio y verificar `health`.

> [!WARNING]
> Las ventas hechas **después** de la copia de "Antes" se pierden si se restaura. Por eso el momento de actualizar tiene que ser con el kiosco cerrado. Avisale al dueño antes de restaurar.

## Listo cuando

- [ ] `health` responde `ok` con la versión nueva.
- [ ] La venta de prueba funciona.
- [ ] El `.env` y los permisos quedaron como estaban.
- [ ] `C:\kiosco\app-anterior` queda guardada hasta comprobar que todo anda (después se puede borrar).
