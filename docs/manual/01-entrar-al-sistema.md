# 01. Entrar al sistema

Para: todo el personal.
Necesitás: tu **usuario** y tu **contraseña**.

## Cómo entrar

1. Abrí el navegador de la PC del mostrador y entrá a la dirección del sistema.
2. Vas a ver la pantalla **Entrar**, con dos campos: **Usuario** y **Contraseña**.
3. Escribí tu usuario. Por ejemplo: `juan.p`.
4. Escribí tu contraseña.
5. Tocá el botón **Entrar**, o apretá **Enter**.
6. Si es la primera vez, o si el dueño te cambió la contraseña, el sistema te pide que elijas una nueva. Seguí la [guía 02](02-cambiar-contrasena.md).
7. Si todo está bien, llegás a la pantalla de **Inicio**, que dice "Hola, [tu nombre]" y "Entraste como [tu rol]".

> [!NOTE]
> Si la pantalla dice "No se pudo abrir el sistema", tocá **Reintentar**. Si vuelve a pasar, avisale al dueño.

## Qué ves arriba, en la barra

- **Kiosco**: el nombre del sistema. Te lleva a Inicio.
- El menú: **Inicio** y **Sistema**. Dentro de **Sistema** están **Copias**, **Auditoría**, **Usuarios** y **Configuración**. Cada uno aparece solo para los roles que lo pueden usar: el dueño los ve todos, y el encargado ve **Copias**.
- Tu nombre y tu rol.
- **Cambiar mi contraseña**: para cambiar tu contraseña cuando quieras ([guía 02](02-cambiar-contrasena.md)).
- **Cambiar usuario**: para que otra persona entre en la misma PC ([guía 03](03-cambiar-usuario.md)).

## Si la contraseña no es correcta

Aparece el aviso **Usuario o contraseña incorrectos** y, debajo, uno de estos textos:

- "Te quedan 4 intentos antes de que se bloquee el acceso." (el número va bajando).
- "Te queda 1 intento antes de que se bloquee el acceso." (es el último antes del bloqueo).
- "Revisá los datos y probá de nuevo." (cuando el sistema no informa cuántos intentos quedan).

Qué pasa después de un error:

1. El campo de contraseña se vacía solo.
2. El cursor queda en la contraseña, para que escribas de nuevo.

Por seguridad, el mensaje es el mismo si el usuario no existe o si la contraseña está mal. Por eso el sistema no dice cuál de los dos casos es.

## Bloqueo por intentos fallidos

- Si te equivocás **5 veces seguidas** con el mismo usuario, en un lapso de 15 minutos, ese usuario queda **bloqueado por 15 minutos**.
- Aparece el aviso **Demasiados intentos: el acceso está bloqueado.** y, debajo, "Probá de nuevo en 15 minutos." (el número baja con el tiempo).
- Esperá el tiempo que indica. Cuando pasa, se libera solo: no hace falta llamar a nadie.
- El bloqueo afecta solo a ese usuario. Los demás pueden seguir entrando.

Otro aviso parecido es **Demasiados intentos seguidos**. Aparece cuando se hacen muchos intentos en muy poco tiempo, aunque sean de usuarios distintos. Esperá un momento y probá de nuevo.

## Otros mensajes

| Mensaje | Qué significa | Qué hacer |
|---|---|---|
| **Tu usuario solo puede entrar desde el local.** | Un empleado intentó entrar desde afuera del kiosco. | Entrar desde el WiFi del local o desde la PC del mostrador. |
| **No hay conexión con el sistema.** | La PC no llega al sistema. | Revisar que la PC esté prendida y que el sistema esté andando. Si sigue igual, avisar al dueño. |
| **No pudimos entrar. Ocurrió un error inesperado.** | Algo falló del lado del sistema. | Probar de nuevo en un momento. |
| **Tu sesión terminó. Entrá de nuevo.** | La sesión se cerró sola (ver abajo). | Volver a entrar con tu usuario y contraseña. |

## Cuánto dura la sesión

- En el local, la sesión dura **12 horas** desde que entraste. No se estira con el uso.
- Cuando se cumplen las 12 horas, o si el dueño cambia tu contraseña o te desactiva, aparece **Tu sesión terminó. Entrá de nuevo.**
- Cuando cambiás tu contraseña, se cierran las sesiones que tenías abiertas en otros dispositivos. La de la PC donde la cambiaste sigue abierta.
