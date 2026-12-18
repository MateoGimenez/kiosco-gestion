# 41. Si se pierde o te roban el celular

Para: **dueño** (y el encargado, para su propio celular). Es el procedimiento a seguir cuanto antes.

> [!WARNING]
> **Los pasos 1 y 2 se hacen juntos y lo antes posible.** Si sacás el celular de Tailscale pero no cerrás la cuenta que tenía abierta, quien lo tenga puede volver a pedir entrar. Si cerrás la cuenta pero no sacás el celular, el celular sigue llegando a la PC. Hay que hacer las dos cosas.

Esta guía asume que el celular se perdió o se lo robaron, o que una persona lo tiene y no es la que debería.

## Antes de empezar

Necesitás:

- Otro dispositivo para entrar a Tailscale: una computadora o **otro celular** tuyo, desde cualquier navegador. No hace falta estar en el WiFi del local.
- La **cuenta de Tailscale** (Google, Microsoft o Apple) que tenía el celular.
- Los **códigos de recuperación** de la verificación en dos pasos de esa cuenta. Si la app de códigos estaba en el celular perdido, **sin los códigos no se puede entrar a la consola** y no se puede hacer el paso 1. Por eso conviene tenerlos guardados fuera del celular (en papel, por ejemplo).
- Tu **contraseña del sistema**, o la de la PC del mostrador.

## Paso 1: sacar el celular de Tailscale

Esto corta el camino del celular a la PC, aunque tenga la app abierta.

1. Desde cualquier navegador, entrá a la consola de Tailscale con la cuenta del **dueño**. No hace falta estar conectado al tailnet. (comprobar en la PC)
2. Abrí **Machines** (los equipos).
3. Buscá el celular (por su nombre o por su dirección `100.x`).
4. Tocá **Remove** (quitar). (comprobar en la PC)

Desde ese momento, ese celular no llega a la PC, aunque tenga una sesión abierta en el navegador.

## Paso 2: cerrar la cuenta que tenía abierta

Hacelo **al mismo tiempo** que el paso 1.

**Si la cuenta de Tailscale del dueño estaba abierta en ese celular** (en la app o en el navegador), **cualquiera** que tenga el celular puede entrar a la consola y aprobar equipos o cambiar la política. Por eso:

1. Desde otro dispositivo, cambiá la **contraseña** de la cuenta (Google, Microsoft o Apple).
2. En la configuración de seguridad de esa misma cuenta, cerrá **todas las sesiones**. (comprobar en la PC)

**Si la cuenta de Tailscale del encargado estaba abierta en ese celular:** el encargado (o el dueño, si el encargado no puede) cambia la contraseña de esa cuenta y cierra todas las sesiones.

> [!NOTE]
> Aunque alguien tenga la cuenta del encargado, no puede aprobar equipos ni cambiar la política: el encargado es **Miembro**. Igual, su celular nuevo va a quedar esperando la aprobación del dueño, y el dueño **nunca** aprueba un equipo que no reconoce.

## Paso 3: revisar la consola de Tailscale

Con la cuenta del dueño, revisá (comprobar en la PC):

- **Machines**: que no haya equipos nuevos, ni equipos esperando aprobación, que no reconozcas. Si hay alguno, **quitalo** (Remove).
- **Users**: que no haya usuarios nuevos que no conozcas.
- **Logs** (registro de cambios): que nadie haya tocado la **política**, las **etiquetas** ni la configuración que no hayas tocado vos.

Si algo de esto no lo reconocés, no lo dejes así: avisá al técnico que instaló el acceso.

## Paso 4: cortar las sesiones del sistema

Hay que cortar las sesiones que el celular pudo dejar abiertas en el sistema.

**Si era el celular del encargado:**

- El **dueño**, **en el local**, le resetea la contraseña al encargado desde **Sistema > Usuarios** (guía 04). Eso corta todas sus sesiones y lo obliga a elegir una nueva contraseña.
- Si el dueño está **afuera** y quiere cortarlo ya: puede **desactivar** al encargado desde afuera. Eso también corta todas sus sesiones. Después, **en el local**, lo reactiva y le resetea la contraseña. (Reactivar solo se puede en el local.)

**Si era el celular del dueño:**

- Entrá en la **PC del mostrador** (o en otro equipo autorizado) y usá **"Cambiar mi contraseña"** (guía 02). Eso corta todas tus otras sesiones.
- Si no la recordás y no podés entrar: la guía 05 explica cómo recuperar el acceso desde la PC del kiosco.

## Paso 5: cambiar la clave del WiFi del personal

Si el celular tenía guardada la **clave del WiFi del personal**, cambiala. Con esa clave, alguien cerca del local puede llegar a la pantalla de entrada del sistema.

1. Cambiá la clave del WiFi del personal en el router. (comprobar en la PC, depende del modelo de router)
2. Avisá la clave nueva a quien la necesita, y volvé a conectar las tablets si hace falta.

> [!TIP]
> Es la misma regla que cuando se va un empleado: si alguien que conocía la clave deja de trabajar, se cambia.

## Paso 6: revisar la auditoría

Solo el **dueño** puede ver la auditoría (guía 39).

1. Entrá al menú **Sistema** y elegí **Auditoría**.
2. En **Desde**, poné la fecha en que se perdió o se robó el celular. En **Hasta**, hoy.
3. En **Puerta**, elegí **Remota**.
4. Mirá las filas. Buscá:
   - **Ingreso fallido** o **Acceso rechazado**: intentos que no fueron del dueño o del encargado.
   - **Cambio de contraseña**: que no lo haya hecho alguien que no sea vos.
   - **Acceso rechazado**: alguien intentó hacer algo que solo se hace en el local (vender, abrir la caja, ajustar stock, crear un usuario). Esos intentos aparecen resaltados.
5. La **IP** de la fila (la de Tailscale empieza con `100.`) y el usuario de Tailscale de los datos técnicos son **datos informativos, no prueba**: un programa que corra en la PC del kiosco puede mandar datos inventados. No alcanzan por sí solos para culpar a alguien. Lo que sí es seguro: una fila con IP `127.0.0.1` y **sin** usuario de Tailscale vino de la propia PC.

Si encontrás acciones que no reconocés, anotá la fecha y la hora, y avisá al técnico.

## Paso 7: celular nuevo

1. Instalá la app de **Tailscale** en el celular nuevo (guía 40, paso 1).
2. Entrá con **tu** cuenta (la misma de antes, o una nueva si cambió la cuenta).
3. El dueño lo **aprueba** en la consola, **reconociéndolo**. Si no lo reconoce, no lo aprueba.
4. Si cambió el correo de la cuenta, el dueño **actualiza la política de acceso** (la hace el técnico que instaló el acceso).
5. Volvé a entrar al sistema (guía 40, paso 5).

## Qué NO hacer

- **No aprobar nunca un equipo que no reconocés.**
- **No dejar el celular perdido sin hacer nada.** Hacé los pasos 1 y 2 enseguida.
- **No compartir** las contraseñas ni los códigos de recuperación por mensaje.
- **No esperar a que venza solo.** Los celulares tienen una clave de 180 días, pero eso no alcanza: hay que sacarlo ya.

## Lista para tildar

- [ ] Paso 1: el celular quitado de **Machines** en la consola de Tailscale.
- [ ] Paso 2: la contraseña de la cuenta cambiada y las sesiones cerradas (dueño y, si corresponde, encargado).
- [ ] Paso 3: revisadas **Machines**, **Users** y los cambios de configuración.
- [ ] Paso 4: contraseña del sistema reseteada, o cuenta desactivada y reactivada en el local, o "Cambiar mi contraseña" hecho.
- [ ] Paso 5: clave del WiFi del personal cambiada.
- [ ] Paso 6: auditoría revisada, con Puerta Remota y la IP del celular.
- [ ] Paso 7: celular nuevo aprobado solo si se reconoce.

Para lo que sigue, ver también la [guía 40](40-acceso-desde-afuera.md) y la [guía 39, auditoría](39-auditoria.md).
