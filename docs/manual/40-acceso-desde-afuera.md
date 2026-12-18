# 40. Entrar desde afuera del local (con el celular)

Para: **dueño y encargado**. Se hace desde el celular.

> [!WARNING]
> **Todavía no está activado.** El acceso desde afuera del local está apagado hasta que el dueño decida. Hoy, el sistema solo se usa **desde el local** (la PC del mostrador y las tablets).
>
> Esta guía es para el día que se active. Si todavía no te avisaron, no instales nada.

## Qué es esto

Desde afuera del local (en tu casa, en la calle) podés ver el sistema en tu celular. Para eso se usa **Tailscale**: una app que conecta tu celular con la PC del kiosco de forma segura. No hace falta abrir nada en el router.

Solo pueden entrar **el dueño** y **el encargado**, cada uno desde **su propio celular**.

## Lo que necesitás

- Tu **celular** (iPhone o Android).
- Tu **cuenta de Tailscale**: la que te indicó el dueño. Usá **tu** cuenta, no la de otra persona.
- La **verificación en dos pasos** de esa cuenta, con una app autenticadora o una passkey. **No** por SMS.
- Tu **usuario y contraseña** del sistema. Son los mismos de siempre.
- Que el **dueño haya aprobado** tu celular.

> [!TIP]
> Guardá los **códigos de recuperación** de tu cuenta en un lugar seguro, fuera del celular (por ejemplo, en papel). Si perdés el celular, los vas a necesitar.

## Cómo entrar, paso a paso

### Paso 1: instalar la app

1. Abrí la tienda de tu celular: **App Store** (iPhone) o **Google Play** (Android).
2. Buscá **Tailscale** e instalala. Tiene que ser la app de la empresa Tailscale. (comprobar en la PC)

### Paso 2: entrar con tu cuenta

1. Abrí la app **Tailscale**.
2. Entrá con **tu** cuenta (la que te indicó el dueño).
3. Hacé la verificación en dos pasos.

### Paso 3: esperar la aprobación

- Si la app dice que tu equipo **espera aprobación**, es normal: el dueño tiene que aprobarlo desde su computadora.
- Avisale al dueño. Hasta que lo apruebe, no vas a poder entrar.

### Paso 4: prender Tailscale

- En la app, prendé el interruptor **Conectado**. (comprobar en la PC)
- Tiene que quedar prendido cada vez que quieras entrar al sistema.

### Paso 5: abrir el sistema

1. Abrí el navegador del celular (Chrome o Safari).
2. Escribí la dirección del kiosco que te pasó el dueño. Es parecida a esta:

   ```
   https://srv-01.tailXXXX.ts.net
   ```

   Las letras y números del medio los pone Tailscale. La dirección exacta la tiene el dueño.

3. **Guardala en la pantalla de inicio** para no escribirla cada vez: en el navegador, menú de los tres puntos, y **Agregar a la pantalla de inicio**. (comprobar en la PC)

### Paso 6: entrar

- Usá tu **usuario y contraseña** del sistema.
- Cuando entrás desde afuera, vas a ver un aviso arriba de la pantalla (ver "Mensajes que vas a ver").

## Cuánto dura la sesión

- La sesión desde afuera dura **4 horas**. Después de 4 horas, el sistema te pide que vuelvas a entrar.
- No se estira: aunque estés usando el sistema, a las 4 horas se corta igual.

## Qué podés hacer desde afuera

Todo lo que ya podés hacer en el local, **excepto** lo que está en la lista de abajo.

- **Ver las cajas** (la caja abierta, las cajas anteriores) y las **ventas**.
- **Reportes** y **exportar a Excel**.
- **Precios**: cambiar el precio de un producto.
- **Aumentos masivos**.
- **Compras** y **proveedores**: cargar una compra, ver la cuenta de un proveedor, el pedido sugerido. Lo que se paga con la plata de la caja no se puede desde afuera (ver la lista de abajo).
- **Importar productos desde Excel**.
- **Notas de cierre** de la caja.
- **Configuración**: el nombre del negocio, el redondeo y el resto de los datos (menos la hora de corte).
- **Copias de seguridad** (ver el estado).
- Si sos el **dueño**: también **Auditoría** y **Usuarios** (ver la lista, sin crear ni resetear).

## Qué NO podés hacer desde afuera

Estas cosas **no** se pueden hacer desde afuera. Algunas se ven apagadas con la nota **"Solo desde el local"**. Otras no aparecen.

- **Vender.** La pantalla de venta no aparece desde afuera.
- **Anular una venta.**
- **Abrir la caja**, **cerrar la caja**.
- **Ingresos y salidas de caja** (gastos, retiros, aportes).
- **Pagar a un proveedor** o **recibir una devolución de un proveedor** con la plata de la caja. Con transferencia u otro medio sí se puede.
- **Crear usuarios.**
- **Resetear una contraseña.**
- **Subir de rol o reactivar** a un usuario. Desactivar, sí.
- **Ajustar el stock** de un producto.
- **Cambiar la hora de corte** del día de trabajo.

> [!NOTE]
> Si ves un botón apagado con la nota "Solo desde el local", no insistas: esa acción se hace en el mostrador. Si no estás en el local, esperá a estar ahí.

## Si estás en el local

Dentro del local **no uses** la dirección de Tailscale. Usá la **dirección del local**, la de la PC en el WiFi del local, por ejemplo:

```
http://192.168.1.10:3000
```

Motivo: si entrás con la dirección de Tailscale, el sistema te trata como si estuvieras afuera, aunque estés en el mostrador.

Con Tailscale prendido en el celular, el WiFi del local se sigue usando normal.

## Si se corta internet del local

- **En el mostrador se sigue vendiendo.** La PC del mostrador y las tablets usan el WiFi del local, no internet. Nada cambia para la venta.
- **Desde afuera no carga.** La PC no tiene internet, así que tu celular no la encuentra. El navegador muestra un error de conexión.
- Cuando vuelve internet, **desde afuera vuelve a cargar sola**. No hay que hacer nada.

## Cuando el kiosco está cerrado

La PC del kiosco se apaga al cerrar. Con la PC apagada **no hay acceso desde afuera**. Si necesitás entrar, la PC tiene que estar prendida.

## Mensajes que vas a ver

Estos son los textos que muestra la pantalla:

| Dónde | Qué dice | Qué hacer |
|---|---|---|
| Arriba de la pantalla, siempre que entrás desde afuera | "Estás entrando desde afuera del local. Desde acá no se puede vender, manejar la caja, ajustar stock, crear usuarios ni resetear contraseñas. Tu sesión vence a las HH:MM." (la hora es la de tu sesión) | Nada. Es para avisarte. |
| En la pantalla de entrada | "Acceso desde afuera del local: solo dueño y encargado." | Nada. |
| Al tocar algo que se hace solo en el local | "Esto solo se puede hacer desde el local. Si estás en el local, entrá con la dirección del local (no la de Tailscale)." | Hacelo en el mostrador. |
| Al entrar con un usuario de empleado | Título: "Tu usuario solo puede entrar desde el local". Texto: "Entrá desde el local, con la dirección del local (no la de Tailscale)." | No se puede desde afuera. Pedile al dueño si lo necesitás. |
| Después de muchos intentos fallidos | "Demasiados intentos: el acceso está bloqueado", y debajo "Probá de nuevo en X minutos. En el local podés seguir entrando." | Esperá el tiempo que dice, o entrá desde el local. |
| Cuando pasan 4 horas | "Tu sesión terminó. Entrá de nuevo." | Volvé a entrar con tu usuario y contraseña. |
| En el botón de Inicio | Desde afuera, en lugar de "Ir a vender" aparecen tres accesos: **Reportes**, **Precios** y **Compras**. | Usá esos accesos. |
| En una pantalla que se hace solo en el local | Una nota "Solo desde el local" (por ejemplo: "Solo desde el local. Desde afuera no se puede abrir la caja.") y el botón apagado. | Hacelo en el mostrador. |
| El navegador no encuentra la PC | Error de conexión, la página no carga. (comprobar en la PC) | Revisá que Tailscale esté prendido. Si está prendido y sigue igual, avisá al dueño. |

## Cosas importantes

- **Solo tu celular.** No apruebes ni uses otros equipos tuyos (una notebook, una tablet). El acceso es por persona: cualquier equipo que tenga tu cuenta puede llegar a la PC.
- **Nunca aprobar un equipo que no reconocés.** Si ves un equipo nuevo que no es tuyo, no lo apruebes y avisá al dueño.
- **No compartas tu cuenta de Tailscale ni tu contraseña** del sistema.
- **Cada 180 días**, la app de Tailscale te pide volver a entrar. Es normal.
- **Si cambiás de celular**, avisale al dueño para que apruebe el nuevo y saque el viejo.
- **Si perdés o te roban el celular**, hacé lo de la [guía 41](41-si-se-pierde-un-celular.md) **enseguida**.

## Preguntas frecuentes

**¿Puedo entrar desde afuera a la caja para cerrarla?**
No. Cerrar la caja y abrirla se hacen desde el local.

**¿El dueño puede ver lo que hago desde afuera?**
Sí. Cada acción queda en la **auditoría** con la marca "Puerta: Remota", y el dueño la puede ver (guía 39).
