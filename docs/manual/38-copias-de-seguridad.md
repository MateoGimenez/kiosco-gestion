# 38. Copias de seguridad

Para: **encargado y dueño** (la pantalla de copias). El **empleado** solo ve, al cerrar la caja, si la copia quedó guardada.

Una **copia de seguridad** es una foto de todos los datos del kiosco (ventas, cajas, stock, productos, usuarios y las fotos de las facturas). Si la PC se rompe, con una copia se recuperan los datos.

> [!NOTE]
> Esta guía describe la pantalla **Copias de seguridad**, que está en el menú **Configuración** o **Sistema**. <!-- PENDIENTE: confirmar en qué menú queda -->. Los textos entre comillas son los que va a mostrar el sistema; <!-- PENDIENTE: confirmar textos de avisos y botones cuando termine la pantalla -->.

## Cuándo se hacen las copias

Las hace el sistema **solo**, sin que nadie tenga que tocar nada:

1. **Cada vez que se cierra una caja.** Es la copia más importante, porque tiene todo lo del día.
2. **Al prender la PC**, si la última copia tiene más de **12 horas**.
3. **Cada 30 minutos** revisa si la última copia tiene más de 12 horas, y si es así, hace una.

No hay una copia "de noche": si la PC está apagada, no se hace nada.

> [!NOTE]
> Hacer una copia **no frena la venta**. Mientras se guarda una copia, el mostrador sigue andando.

## Dónde quedan

Las copias se guardan en la PC, en una carpeta que **Google Drive** sube a la nube cuando hay internet.

- **Google Drive** sube las copias cuando hay internet. **El sistema no puede saber si ya llegaron a Google**: no tiene forma de consultarlo. Por eso, la pantalla dice "Google Drive la sube cuando hay internet".
- Si el kiosco tiene un **pendrive** conectado, cada copia se guarda también en el pendrive. Si no está conectado, la copia principal se hace igual.

> [!WARNING]
> **Si vas a apagar la PC, esperá unos minutos después de cerrar la caja**, para que Google Drive tenga tiempo de subir la copia. Si la apagás antes, esa copia puede quedar solo en la PC.

## Cuánto se guardan

- Se guardan **todas** las copias de los **últimos 7 días**.
- Después, **una por día** (la última del día), hasta **30 días**.
- Lo que tiene más de 30 días se borra solo.

Las fotos de las facturas se guardan **una sola vez**: no se copian otra vez en cada copia, así la carpeta no crece de golpe.

## Los avisos

En la **parte de arriba** de todas las pantallas, encargado y dueño ven una banda cuando algo no está bien.

| Qué se ve | Qué significa | Qué hacer |
|---|---|---|
| **Sin aviso** | Todo bien: la última copia es reciente y salió bien. | Nada. |
| **"Haciendo una copia…"** (en la pantalla de copias) | Se está guardando una copia en este momento. | Esperar. No hace falta hacer nada. |
| Banda **amarilla**: "La última copia tiene más de 12 horas." | Hace más de 12 horas que no se guarda una copia. Puede pasar si la PC estuvo apagada mucho tiempo. | Prender la PC si está apagada, o esperar la próxima copia (cada cierre o cada 30 minutos). Si sigue el aviso, avisar a quien instaló el sistema. |
| Banda **roja**: "La última copia de seguridad falló (hora). Avisale a quien instaló el sistema." | El último intento de copia no salió bien. | **Avisar a quien instaló el sistema.** No hace falta que el dueño haga nada más. |
| Banda **roja**: "Las copias de seguridad no están funcionando. Avisale a quien instaló el sistema." | El sistema no está bien configurado para hacer copias. | Avisar a quien instaló el sistema. **Mientras tanto se puede seguir vendiendo.** |
| **"La fecha de la PC parece estar mal: revisala. Mientras tanto no se borran copias viejas."** | El reloj de la PC está adelantado o atrasado. | Revisar la fecha y la hora de la PC. Hasta corregirla, el sistema no borra copias viejas. Avisar a quien instaló el sistema. |

> [!NOTE]
> Estos avisos **no tapan** la venta. En la pantalla de venta aparecen como una línea fina.

## Al cerrar la caja

Cuando cerrás la caja, el sistema muestra:

- **"Guardando la copia de seguridad…"** mientras se guarda.
- Si sale bien: **"Copia de seguridad guardada en la PC. Google Drive la sube cuando hay internet: si vas a apagar la PC, esperá unos minutos."**
- Si falla: **"No se pudo hacer la copia de seguridad. Avisale al encargado."**

Si se tarda más de 5 minutos, dice "La copia sigue en curso". **No se bloquea nada**: se puede seguir usando el sistema.

## La pantalla de copias

Para encargado y dueño. Muestra:

- El **estado** en grande: "Todo bien · última copia hoy 21:35", o el problema y qué hacer.
- La **última copia**: fecha, hora y el motivo (**Cierre de caja**, **Al prender la PC**, **Control automático** o **Manual**) y el tamaño.
- La **lista** de copias guardadas.
- Los **adjuntos** (fotos de facturas): cantidad y espacio.
- El **pendrive**: "No configurado", "Última copia: …" o "No está conectado".

## Restaurar una copia

**No se puede restaurar desde la pantalla.** Es a propósito: restaurar cambia todos los datos y lo tiene que hacer quien instaló el sistema, en la PC, con el procedimiento que corresponde.

Si hace falta volver a una copia, avisá a quien instaló el sistema. Las ventas posteriores a esa copia se perderían.

## Quién puede hacer qué

| Quién | Qué ve |
|---|---|
| **Empleado** | Solo si la copia de un cierre quedó guardada. |
| **Encargado y dueño** | Estado, avisos, la lista de copias y el pendrive. |

## Lo que nunca hay que hacer

- No borres ni renombres archivos de la carpeta de copias. El sistema borra solo lo que corresponde, según la regla.
- No compartas la carpeta de copias con nadie: tiene todos los datos del kiosco.
