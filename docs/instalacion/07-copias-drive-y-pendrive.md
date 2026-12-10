# 07. Copias: Google Drive y pendrive

Para: quien instala. Acá se conecta la carpeta de copias con **Google Drive para escritorio**, que sube las copias a la nube cuando hay internet. Opcionalmente, se agrega una **segunda copia en un pendrive**.

Necesitás: el servicio instalado (guía 06), la cuenta de Google que indique el cliente con **verificación en dos pasos activada**, y el usuario estándar del mostrador con sesión iniciada en Windows.

> [!NOTE]
> El sistema **no tiene** conexión con Google: no usa claves ni API de Google (PA-35). Solo escribe en una carpeta de la PC, y Google Drive para escritorio se encarga de subirla. Por eso la pantalla **no puede decir** si la copia ya llegó a Google.

## Paso 1: la carpeta de copias

El script de la guía 06 ya creó `C:\KioscoCopias`. Adentro, el sistema va a crear solo:

- `bases\`: un archivo `.dump` por copia de la base.
- `adjuntos\`: una copia de las fotos de las facturas (cada foto se copia una sola vez).
- `adjuntos-borrados\`: fotos que se borraron en el sistema, guardadas 30 días.

**No hay que crear nada a mano.** Tampoco hay que mover ni renombrar archivos dentro de esta carpeta.

## Paso 2: instalar Google Drive para escritorio

1. Descargá **Google Drive para escritorio** desde la página oficial de Google.
2. Instalalo con el **usuario estándar del mostrador**, que es el que va a correrlo.
3. Iniciá sesión con la **cuenta de Google del cliente** (idealmente la del dueño, no la de un empleado). Activá la **verificación en dos pasos** de esa cuenta antes.
4. Agregá la carpeta de la PC para respaldar:
   - En Drive para escritorio, buscá la sección de **Computadora** o **Mi computadora** (no "Mi unidad").
   - Agregá la carpeta `C:\KioscoCopias`.
   - Dejá que sincronice.

<!-- PENDIENTE: nombres exactos de las opciones de Google Drive para escritorio; cambian según la versión --> (comprobar en la PC)

**Cómo verificar:** en Drive para escritorio, la carpeta `KioscoCopias` aparece como carpeta respaldada. Después de la primera copia (guía 08), el archivo `.dump` aparece en la web de Google Drive, dentro de la sección de computadoras, cuando termina la subida. **Eso lo confirma Google, no el sistema.**

> [!WARNING]
> **No compartas** la carpeta de copias con nadie. Las copias tienen **todos** los datos del kiosco (costos, ventas, usuarios). La protección es la verificación en dos pasos de la cuenta y que la carpeta no esté compartida.

## Paso 3: permisos de la carpeta (ya quedaron)

Con la guía 06, la carpeta `C:\KioscoCopias`:

- El **servicio** puede escribir.
- El **usuario del mostrador** puede **leer** (es lo que necesita Drive).
- El resto no tiene acceso especial.

Si Drive no puede leer la carpeta, revisá que se haya pasado `-DailyUser` en la guía 06 con el usuario correcto.

## Paso 4: segunda copia en pendrive (opcional)

Si el cliente quiere una segunda copia **en un pendrive**, es **opcional** (ver la [lista de datos del cliente](13-datos-del-cliente.md), punto 12).

1. Conectá el pendrive y mirá qué letra le asignó Windows (por ejemplo `E:`).
2. Creá la carpeta en el pendrive: `E:\KioscoCopias`.
3. En `C:\kiosco\app\.env`, poné:

   ```text
   BACKUP_EXTRA_DIR=E:\KioscoCopias
   ```

4. Reiniciá el servicio:

   ```powershell
   Restart-Service kiosco-api
   ```

**Cómo funciona:**

- Si el pendrive **está conectado**, cada copia se guarda también ahí.
- Si **no está**, la copia principal se hace igual, y la pantalla dice que el pendrive no está conectado.
- Si Windows le cambia la letra al pendrive, hay que **cambiarla en el `.env`** y reiniciar el servicio.

> [!NOTE]
> El pendrive también tiene las copias **sin cifrar**. Guardalo en un lugar seguro, no lo dejes conectado si no hace falta y no lo prestes. <!-- PENDIENTE: confirmar si la API crea sola la carpeta `KioscoCopias` en el pendrive o hay que crearla a mano --> (comprobar en la PC).

## Paso 5: probar que se copia

Cuando haya una caja cerrada (o en la prueba de la guía 08), mirá la carpeta:

```powershell
Get-ChildItem C:\KioscoCopias\bases
```

Tiene que aparecer un archivo con este formato:

```text
kiosco_20261210-213512_cierre.dump
```

Donde `AAAAMMDD-HHMMSS` es fecha y hora de Buenos Aires, y el último texto es el motivo: `cierre`, `arranque`, `control` o `manual`.

Para hacer una copia **a mano** (por ejemplo, antes de actualizar):

```powershell
cd C:\kiosco\app
npm run backup:now
```

Si sale bien, dice `Copia guardada: kiosco_....dump`. Si no, dice el código del error (`BACKUP_...`) y el detalle queda en el registro del servidor. (comprobar en la PC)

> [!NOTE]
> Los mensajes que ve el personal y el dueño sobre el estado de las copias están en el [manual, guía 38](../manual/38-copias-de-seguridad.md).

## Listo cuando

- [ ] `C:\KioscoCopias` existe y tiene las carpetas que crea el sistema.
- [ ] Google Drive para escritorio tiene `C:\KioscoCopias` como carpeta respaldada, con la cuenta del cliente y la verificación en dos pasos.
- [ ] Una copia de prueba (`npm run backup:now`) queda en `bases\`.
- [ ] Si hay pendrive: `BACKUP_EXTRA_DIR` está en el `.env` y se reinició el servicio.

Siguiente: [08. Comprobar el arranque y entrar desde una tablet](08-comprobar-arranque-y-tablet.md).
