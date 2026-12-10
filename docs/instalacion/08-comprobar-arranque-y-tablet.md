# 08. Comprobar el arranque y entrar desde una tablet

Para: quien instala. Esta guía es la **prueba final** de la instalación: que el sistema arranca solo al reiniciar la PC y que se puede entrar desde una tablet por el WiFi del local.

Necesitás: todo instalado (guías 01 a 07), una tablet o celular conectado al **WiFi del personal** y la IP fija de la PC.

> [!WARNING]
> Hacé estas pruebas **antes de dejar la PC al cliente**, o en un momento en que no haya caja abierta. No desenchufes la PC ni la reinicies mientras alguien está vendiendo.

## Paso 1: reiniciar la PC sin iniciar sesión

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

## Paso 2: entrar desde una tablet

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

## Paso 3: vender sin internet

El sistema tiene que seguir andando **sin internet** (NF-02, ADR 003):

1. Cortá la internet del router (sin cortar el WiFi local).
2. Reiniciá la PC.
3. Entrá desde la PC y desde la tablet, y hacé una venta de prueba (si el dueño lo autoriza).

Si funciona, está bien. (comprobar en la PC)

## Paso 4: medir el lector de código y el login

Es la medición de rendimiento del ADR 006 (sección 10). Se hace **una vez**, con la PC real:

1. Medí cuánto tarda **entrar** (desde que apretás "Entrar" hasta ver la pantalla de inicio). Si tarda **más de 1 segundo**, bajá `BCRYPT_COST` del `.env` de 12 a **11**, y reiniciá el servicio.
2. Medí cuánto tarda una **búsqueda por código de barras** en Vender. Tiene que ser **menos de 1 segundo**.

<!-- PENDIENTE: el procedimiento de medición con `npm run bench:login` necesita un usuario y una clave de prueba; definir con backend cómo se corre sin escribir la clave en un archivo ni en el historial -->.

## Paso 5: prueba de corte de luz (solo en la PC de prueba)

Esta prueba **no** se hace en la PC del cliente con datos reales. Si hace falta, hacela en una máquina virtual o en una copia de prueba (ver [guía 12](12-ups-y-corte-de-luz.md)).

## Listo cuando

- [ ] Al reiniciar la PC sin iniciar sesión, `http://<IP>:3000/api/health` responde `ok` antes de 2 minutos.
- [ ] La tablet entra a la pantalla **Entrar** y el dueño puede iniciar sesión.
- [ ] Sin internet, el sistema responde en la PC y en la tablet.
- [ ] Entrar tarda menos de 1 segundo (o se bajó `BCRYPT_COST` a 11).
- [ ] La búsqueda por código tarda menos de 1 segundo.

Con esto, la instalación está lista para entregar. Quedan las guías de mantenimiento: [09. Actualizar el sistema](09-actualizar-el-sistema.md), [10. Restaurar una copia](10-restaurar-una-copia.md), [11. `owner:reset` en la PC](11-owner-reset-en-la-pc.md) y [12. UPS y corte de luz](12-ups-y-corte-de-luz.md).
