# 07. Copias: clave, Google Drive y pendrive

Para: quien instala, **con el dueño presente**. Acá se genera la clave que abre las copias, se conecta la carpeta de copias con **Google Drive para escritorio** y, si el cliente quiere, se agrega una **segunda copia en un pendrive**.

Necesitás: el servicio instalado (guía 06), la cuenta de Google que indique el cliente con **verificación en dos pasos activada**, el usuario del mostrador con sesión iniciada en Windows, y **dos pendrives**: uno para la clave del dueño y otro para la copia extra (opcional). El pendrive de la clave **no** puede ser el de la copia extra.

> [!NOTE]
> Las copias están **cifradas**. La PC puede guardarlas y Google Drive puede subirlas, pero **nadie puede abrirlas sin la clave privada**, y la clave privada no queda en la PC: la guarda el dueño en dos lugares. Si se pierden las dos copias de esa clave, **ninguna copia se puede abrir**.

> [!NOTE]
> El sistema **no tiene** conexión con Google: no usa claves ni API de Google. Solo escribe en una carpeta de la PC, y Google Drive para escritorio se encarga de subirla. Por eso la pantalla **no puede decir** si la copia ya llegó a Google.

## Con el instalador (camino principal)

El instalador hace la parte de la clave, con el dueño presente. Antes, leé la [guía 00](00-antes-del-instalador.md).

**Lo que hace el `.exe` (pasos de la lista):**

- `backup.keydrive`: lista los pendrives y te pide elegir el de la clave del dueño. Rechaza el disco `C:`, las unidades que no son extraíbles y la carpeta de la copia extra. Si ya hay un archivo de clave en ese pendrive, pregunta antes de usarlo: **nunca lo pisa**.
- `backup.keygen`: genera el par de claves **directo en el pendrive**. La clave privada no toca el disco `C:`. El instalador no lee ese archivo.
- `backup.setkey`: pone la clave pública en el `.env`, reinicia el servicio y muestra los **últimos 8 caracteres**. Anotalos en la hoja de la clave.
- `backup.extradir` (opcional): la segunda copia en otro pendrive, que tiene que ser distinto del de la clave.
- `backup.test0`: hace una copia de la base y la restaura de prueba. Te pide la clave de `kiosco_owner`. Tiene que decir **"Prueba OK"**.
- `backup.test0paper` (si la copia 2 es de papel): te deja tipear la línea de la clave directamente en el comando de prueba. El instalador **nunca** ve la clave privada.

**Lo que te pregunta:** qué pendrive usar para la clave, si querés copia extra (y en qué pendrive), la clave de `kiosco_owner` y, si la copia 2 es de papel, la línea de la clave.

**Lo que queda a mano:**

- **Google Drive para escritorio**: el instalador no lo automatiza (ver paso 3 de esta guía).
- La **copia 2** de la clave (papel o segundo pendrive) y la hoja con los 8 caracteres.
- Si la prueba 0 con la copia 2 no se hizo en ese momento, queda en la lista de control.

## A mano (respaldo)

Usá esta parte solo si el instalador no sirve.

### Paso 1: generar la clave de las copias (con el dueño)

La clave tiene dos partes:

- La **clave pública** queda en la PC (en el `.env`). Sirve para **cerrar** las copias, pero no para abrirlas.
- La **clave privada** es la llave. La guarda el dueño **fuera de la PC**, en dos copias. Nunca se copia al disco `C:`.

Se hace **una sola vez**, en el momento de instalar, con el dueño presente (es quien se lleva las copias de la clave).

1. Conectá el **pendrive de la clave** del dueño. Mirá qué letra le asignó Windows (por ejemplo `E:`).

2. En PowerShell **como administrador**, generá el par de claves **directo en el pendrive**:

   ```powershell
   C:\kiosco\tools\age\age-keygen.exe -pq -o E:\clave-copias-kiosco.txt
   ```

   - `age-keygen` no pisa un archivo que ya existe.
   - La clave privada es una sola línea de **77 caracteres** que empieza con `AGE-SECRET-KEY-PQ-1`. El archivo tiene también la clave pública y comentarios.

3. Pasá la clave pública al `.env` (parado en `C:\kiosco\app`):

   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\windows\set-backup-key.ps1 -KeyFile E:\clave-copias-kiosco.txt
   ```

   El script lee la clave **desde el pendrive**, escribe `BACKUP_AGE_RECIPIENT` en el `.env` (sin tocar el resto) y vuelve a aplicar los permisos del `.env`. Al final muestra los **últimos 8 caracteres** de la clave pública: **anotalos** en la hoja de la clave.

   El script **se niega** si el archivo está en el disco `C:`, o si la clave no es post-cuántica.

4. Reiniciá el servicio para que tome la clave:

   ```powershell
   Restart-Service kiosco-api
   ```

5. **Copia 2 de la clave.** Según lo que elija el dueño, copiá la clave privada a un **segundo pendrive** o a **papel**. Recomendación: copia 1 en pendrive (es la que se usa en la prueba mensual) y copia 2 en papel (dura más).

   > [!WARNING]
   > **No abras el archivo de la clave con el Bloc de notas de Windows 11**: guarda en el disco una copia de las pestañas abiertas, y la clave quedaría en `C:`. Para pasarla a papel, se escribe **solo la línea que empieza con `AGE-SECRET-KEY-PQ-1`** (77 caracteres, con dígito verificador). Se puede imprimir o escribir a mano en mayúsculas. **(comprobar en la PC: cómo imprimirla sin abrir el archivo en el Bloc de notas.)**

6. La **hoja** (o la etiqueta del pendrive) tiene que decir, con palabras propias, algo como esto:

   > Clave para abrir las copias de seguridad del kiosco. Creada el (fecha). En la pantalla Sistema > Copias, "Clave en uso" muestra los últimos 8 caracteres (…xxxxxxxx). No la guardes en la PC del kiosco, ni en Google Drive, ni en el mail. Si perdés esta y la otra copia, no se puede abrir ninguna copia.

7. **Prueba número 0**, con **cada una** de las dos copias. Antes, una copia de la base:

   ```powershell
   cd C:\kiosco\app
   npm run backup:now
   npm run backup:test-restore -- --key E:\clave-copias-kiosco.txt
   npm run backup:test-restore -- --key-prompt
   ```

   - La primera prueba usa el pendrive (copia 1).
   - La segunda usa la **copia de papel**: con `--key-prompt` el comando te pide que tipees la línea del papel que empieza con `AGE-SECRET-KEY-PQ-1` (77 caracteres). **No se ve mientras la escribís** (es normal); terminá con Enter. Se puede escribir en mayúsculas o minúsculas. (comprobar en la PC) La clave tipeada **no se guarda en ningún archivo ni en el disco**: va directo a `age`.
   - En las dos pruebas el comando pide después la **contraseña de `kiosco_owner`** (no se ve al tipear). La guarda el dueño fuera de la PC.
   - Las dos tienen que terminar con **"Prueba OK"**, con un texto del estilo de "la copia del … se abrió con tu clave; tiene … productos y … ventas". Si alguna falla, no te vayas: la clave que quedó no sirve y hay que resolverlo ahora. Si dice "Esta clave no es la que usa el sistema", la clave que se tipeó o eligió no es la del `.env`. La guía 10 explica la prueba mensual.

8. Retirá el pendrive de la clave. El dueño guarda la **copia 1** en su casa y la **copia 2** en **otro lugar** (decisión del dueño). **No** se guardan en la PC del kiosco, ni en Google Drive, ni en el mail.

### Paso 2: la carpeta de copias

El servicio ya creó `C:\KioscoCopias`. Adentro, el sistema va a crear solo:

- `bases\`: un archivo **`.dump.age`** por copia de la base.
- `adjuntos\`: una copia **cifrada** de las fotos de las facturas (cada foto se copia una sola vez, como `<nombre>.age`).
- `adjuntos-borrados\`: fotos que se borraron en el sistema, guardadas 30 días (también cifradas).
- `CLAVE-PUBLICA.txt`: la clave pública con la que están cifradas las copias. No es secreta; sirve para comparar.

**No hay que crear nada a mano.** Tampoco hay que mover ni renombrar archivos dentro de esta carpeta.

### Paso 3: instalar Google Drive para escritorio

1. Descargá **Google Drive para escritorio** desde la página oficial de Google.
2. Instalalo con el **usuario del mostrador**, que es el que va a correrlo.
3. Iniciá sesión con la **cuenta de Google del cliente** (idealmente la del dueño, no la de un empleado). Activá la **verificación en dos pasos** de esa cuenta antes.
4. Agregá **solo** la carpeta de copias:
   - En Drive para escritorio, buscá la sección de **Computadora** o **Mi computadora** (no "Mi unidad").
   - Agregá la carpeta `C:\KioscoCopias`.
   - **Nunca** agregues `C:\kiosco\data` ni `C:\kiosco\app`.
   - Dejá que sincronice.

**PENDIENTE:** confirmar los nombres exactos de las opciones de Google Drive para escritorio, que cambian según la versión (comprobar en la PC).

**Cómo verificar:** en Drive para escritorio, la carpeta `KioscoCopias` aparece como carpeta respaldada. Después de la primera copia, el archivo `.dump.age` aparece en la web de Google Drive, dentro de la sección de computadoras, cuando termina la subida. **Eso lo confirma Google, no el sistema.**

> [!WARNING]
> Aunque las copias estén cifradas, **no compartas** la carpeta de copias con nadie, y no dejes que nadie borre archivos desde la web de Drive. Si alguien borra una copia desde la web, la copia de la PC tampoco aparece en Drive. Y quien tenga la cuenta de Google podría **subir** una copia falsa que se abre bien con la clave del dueño: por eso, para restaurar, se prefiere la copia del pendrive (guía 10, "Si la copia no sale de esta PC").

### Paso 4: permisos de la carpeta (ya quedaron)

Con la guía 06, la carpeta `C:\KioscoCopias`:

- El **servicio** puede escribir.
- El **usuario del mostrador** puede **leer** (es lo que necesita Drive).
- El resto no tiene acceso especial.

Si Drive no puede leer la carpeta, revisá que se haya pasado `-DailyUser` en la guía 06 con el usuario correcto. Si hay que corregirlo, correr de nuevo `apply-permissions.ps1 -DailyUser <usuario>` como administrador (guía 09).

### Paso 5: segunda copia en pendrive (opcional)

Si el cliente quiere una segunda copia **en un pendrive**, es **opcional** (ver la [lista de datos del cliente](13-datos-del-cliente.md), punto 12). **Tiene que ser un pendrive distinto del de la clave.**

1. Conectá el pendrive de copias y mirá qué letra le asignó Windows (por ejemplo `F:`).
2. Creá la carpeta en el pendrive: `F:\KioscoCopias`.
3. En `C:\kiosco\app\.env`, poné:

   ```text
   BACKUP_EXTRA_DIR=F:\KioscoCopias
   ```

4. Reiniciá el servicio:

   ```powershell
   Restart-Service kiosco-api
   ```

**Cómo funciona:**

- Si el pendrive **está conectado**, cada copia se guarda también ahí, **ya cifrada** (son los mismos archivos).
- Si **no está**, la copia principal se hace igual, y la pantalla dice que el pendrive no está conectado.
- Si Windows le cambia la letra al pendrive, hay que **cambiarla en el `.env`** y reiniciar el servicio.

> [!NOTE]
> Aunque el pendrive tiene solo archivos cifrados, guardalo en un lugar seguro y no lo dejes conectado si no hace falta. **PENDIENTE:** confirmar si la API crea sola la carpeta `KioscoCopias` en el pendrive o hay que crearla a mano (comprobar en la PC).

### Paso 6: probar que se copia

Cuando haya una caja cerrada (o en la prueba número 0 del paso 1), mirá la carpeta:

```powershell
Get-ChildItem C:\KioscoCopias\bases
```

Tiene que aparecer un archivo con este formato:

```text
kiosco_20261210-213512_cierre.dump.age
```

Donde `AAAAMMDD-HHMMSS` es fecha y hora de Buenos Aires, lo que sigue es el motivo (`cierre`, `arranque`, `control` o `manual`), y la terminación `.dump.age` dice que es un `.dump` de PostgreSQL **cifrado**.

Para hacer una copia **a mano** (por ejemplo, antes de actualizar):

```powershell
cd C:\kiosco\app
npm run backup:now
```

Si sale bien, dice `Copia guardada: kiosco_....dump.age`. Si no, dice el código del error (`BACKUP_...`) y el detalle queda en el registro del servidor. (comprobar en la PC)

> [!NOTE]
> Los mensajes que ve el personal y el dueño sobre el estado de las copias están en el [manual, guía 38](../manual/38-copias-de-seguridad.md).

## Listo cuando

- [ ] El dueño tiene las dos copias de la clave privada, **fuera de la PC**, y anotó los últimos 8 caracteres de la clave pública.
- [ ] `BACKUP_AGE_RECIPIENT` en el `.env` tiene la clave pública (empieza con `age1pq1`) y el servicio se reinició.
- [ ] La prueba número 0 dio **"Prueba OK"** con las dos copias.
- [ ] `C:\KioscoCopias` existe y tiene las carpetas que crea el sistema.
- [ ] Google Drive para escritorio tiene **solo** `C:\KioscoCopias` como carpeta respaldada, con la cuenta del cliente y la verificación en dos pasos.
- [ ] Una copia (`npm run backup:now`) queda en `bases\` con el nombre `.dump.age`.
- [ ] Si hay pendrive de copias: `BACKUP_EXTRA_DIR` está en el `.env` y es distinto del pendrive de la clave.

Siguiente: [08. Comprobar el arranque y entrar desde una tablet](08-comprobar-arranque-y-tablet.md).
