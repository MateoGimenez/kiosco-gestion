# 08. Comprobar el arranque y entrar desde una tablet

Para: quien instala. Esta guía es la **prueba final** de la instalación: que el sistema arranca solo al reiniciar la PC, que se puede entrar desde una tablet por el WiFi del local y que las copias quedan bien cifradas.

Necesitás: todo instalado (guías 01 a 07), una tablet o celular conectado al **WiFi del personal**, la IP fija de la PC y las dos copias de la clave del dueño (para la prueba de las copias).

> [!WARNING]
> Hacé estas pruebas **antes de dejar la PC al cliente**, o en un momento en que no haya caja abierta. No desenchufes la PC ni la reinicies mientras alguien está vendiendo.

## Con el instalador (camino principal)

El instalador hace las comprobaciones automáticas de esta guía. Antes, leé la [guía 00](00-antes-del-instalador.md).

**Lo que hace el `.exe` (pasos de la lista):**

- `verify.service`: confirma que `kiosco-api` corre, arranca solo y usa la cuenta `NT SERVICE\kiosco-api`.
- `verify.health`: pide `/api/health` por `localhost` y por la IP de la PC.
- `verify.dailyuser`: confirma que el usuario del mostrador **no** es administrador y que no figura en las carpetas sensibles.
- `verify.encrypted`: confirma que todo lo que hay en la carpeta de copias está cifrado (empieza con `age-encryption.org/v1`), salvo la clave pública.
- `verify.postgres`: confirma que PostgreSQL escucha solo en `localhost`, que no hay reglas `trust` ni `sspi`, que una conexión sin clave falla, que no hay reglas de firewall para el 5432 y que solo `postgres` es superusuario.
- `verify.nosecrets`: busca cada clave usada en la instalación en los registros, el historial de PowerShell, las carpetas temporales, los registros de npm y de PostgreSQL, y los eventos 4103 y 4104 de PowerShell. **Si encuentra una, se detiene con un aviso grave.**

**Lo que te pregunta:** nada.

**Lo que queda a mano** (es la lista de control del instalador; el instalador la muestra al final):

1. Reservar la IP fija de la PC en el router (guía 06, paso 4).
2. Google Drive para escritorio, con el usuario del mostrador y solo `C:\KioscoCopias` (guía 07, paso 3).
3. La copia 2 de la clave y su prueba 0 con esa copia (guía 07, paso 1).
4. Reiniciar la PC **sin iniciar sesión** y entrar desde una tablet (pasos 1 y 2 de esta guía).
5. Vender sin internet y medir el login y la búsqueda por código (pasos 3 y 4).
6. Si el usuario del mostrador ya existía: revisar a mano que su región sea "Español (Argentina)".

Los pasos 1 a 4 de esta guía se hacen en la PC. El instalador no los puede hacer solo.

## A mano (respaldo)

Usá esta parte solo si el instalador no sirve.

### Paso 1: reiniciar la PC sin iniciar sesión

1. Reiniciá la PC (Inicio > Energía > Reiniciar).
2. **No inicies sesión** en Windows.
3. Esperá **2 minutos**.
4. Desde la tablet o celular, abrí el navegador y entrá a `http://<IP de la PC>:3000/api/health`.

Tiene que mostrar `{"status":"ok"}`.

Si da `ok`, la API arrancó sola con Windows, sin que nadie iniciara sesión. Es el criterio de aceptación del ADR 006.

**Si no responde:**

- Revisá en la PC (sin iniciar sesión no se puede; por eso, iniciá sesión con el usuario del mostrador y después mirá): `Get-Service kiosco-api`.
- Mirá los registros en `C:\kiosco\data\logs`.
- Verificá que el inicio rápido esté apagado (guía 01, paso 4). Con el inicio rápido prendido, el servicio no vuelve a arrancar.

### Paso 2: entrar desde una tablet

1. Conectá la tablet al **WiFi del personal** (la misma red que la PC).
2. Abrí el navegador y escribí `http://<IP fija de la PC>:3000`. Ejemplo: `http://192.168.1.10:3000`.
3. Tiene que aparecer la pantalla **Entrar**.
4. Entrá con el usuario del dueño que creaste en la guía 05.

**Si la pantalla no aparece:**

- ¿La tablet está en la **misma red** que la PC? (no en la red de invitados)
- ¿La IP es la fija de la PC? (`ipconfig` en la PC)
- ¿`LOCAL_ALLOWED_HOSTS` tiene esa IP y `LOCAL_CIDRS` tiene la red? Si cambiaste el `.env`, reiniciá el servicio (`Restart-Service kiosco-api`).
- ¿La regla de firewall del puerto 3000 está creada para la red correcta?
- ¿La red del local figura como **Privada** en Windows?

### Paso 3: vender sin internet

El sistema tiene que seguir andando **sin internet** (NF-02, ADR 003):

1. Cortá la internet del router (sin cortar el WiFi local).
2. Reiniciá la PC.
3. Entrá desde la PC y desde la tablet, y hacé una venta de prueba (si el dueño lo autoriza).

Si funciona, está bien. (comprobar en la PC)

### Paso 4: medir el lector de código y el login

Es la medición de rendimiento del ADR 006 (sección 10). Se hace **una vez**, con la PC real:

1. Medí cuánto tarda **entrar** (desde que apretás "Entrar" hasta ver la pantalla de inicio). Si tarda **más de 1 segundo**, bajá `BCRYPT_COST` del `.env` de 12 a **11**, y reiniciá el servicio.
2. Medí cuánto tarda una **búsqueda por código de barras** en Vender. Tiene que ser **menos de 1 segundo**.

**PENDIENTE:** la medición con `npm run bench:login -w @kiosco/api` necesita un usuario y una clave de prueba (variables `BENCH_USERNAME` y `BENCH_PASSWORD`). Falta definir con el desarrollador cómo se pasan sin dejar la clave en un archivo ni en el historial de PowerShell. (comprobar en la PC).

### Paso 5: comprobar las copias cifradas

Estas comprobaciones son de las copias. Si alguna falla, no sigas con la entrega.

1. **Solo archivos cifrados.** En `C:\KioscoCopias` y en el pendrive de copias (si hay) tiene que haber solo `.dump.age`, `.age` y `CLAVE-PUBLICA.txt`. Ningún `.dump` ni foto sin cifrar.
   - Abrí un `.dump.age` con el Bloc de notas: tiene que empezar con `age-encryption.org/v1` y después, basura. Si se ve texto de la base o una foto, hay un problema grave: avisá al desarrollador.
2. **El usuario del mostrador no puede entrar a lo sensible.** Iniciá sesión con ese usuario (no con el de administrador) y tratá de abrir `C:\kiosco\data\backup-tmp`, `C:\kiosco\data\restaurar`, `C:\kiosco\app\.env` y la carpeta de datos de PostgreSQL (`C:\Program Files\PostgreSQL\16\data`). Tiene que decir **"Acceso denegado"** en todas.
3. **El usuario del mostrador no es administrador.** Configuración > Cuentas: el usuario figura como **Estándar** (guía 01).
4. **No se puede cambiar `age`.** Con el usuario del mostrador, intentá crear un archivo en `C:\kiosco\tools\age`: tiene que dar **Acceso denegado**.
5. **Sin clave, no hay copias.** Como administrador, dejá `BACKUP_AGE_RECIPIENT` vacía en el `.env`, reiniciá el servicio y cerrá una caja. Tiene que aparecer el aviso rojo "Las copias de seguridad están frenadas" y **no** puede aparecer ningún archivo nuevo en `C:\KioscoCopias`. Después, volvé a poner la clave pública (guía 07, paso 1) y reiniciá el servicio.
6. **Clave equivocada.** Con una clave generada aparte (no la del dueño), corré `npm run backup:test-restore -- --key <esa clave>`. Tiene que fallar en el primer paso con "Esta clave no es la que usa el sistema", sin abrir nada.
7. **Prueba de restauración con las dos copias de la clave.** Es la prueba número 0 de la guía 07, paso 1. Tiene que dar "Prueba OK" con las dos.
8. **Google Drive no sube archivos a medias.** Con Drive activo, hacé `npm run backup:now` y cortá la copia a la mitad (parando el servicio mientras corre). En la web de Google Drive no tiene que aparecer nunca un `.partial` ni un `.dump` sin cifrar. (comprobar en la PC)

### Paso 6: prueba de corte de luz (solo en la PC de prueba)

Esta prueba **no** se hace en la PC del cliente con datos reales. Si hace falta, hacela en una máquina virtual o en una copia de prueba (ver [guía 12](12-ups-y-corte-de-luz.md)).

## Listo cuando

- [ ] Al reiniciar la PC sin iniciar sesión, `http://<IP>:3000/api/health` responde `ok` antes de 2 minutos.
- [ ] La tablet entra a la pantalla **Entrar** y el dueño puede iniciar sesión.
- [ ] Sin internet, el sistema responde en la PC y en una tablet.
- [ ] Entrar tarda menos de 1 segundo (o se bajó `BCRYPT_COST` a 11).
- [ ] La búsqueda por código tarda menos de 1 segundo.
- [ ] Las copias son solo archivos cifrados, el usuario del mostrador no puede abrir las carpetas sensibles y la prueba con las dos copias da "Prueba OK".
