# 38. Copias de seguridad

Para: **encargado y dueño** (la pantalla de copias). El **empleado** solo ve, al cerrar la caja, si la copia quedó guardada.

Una **copia de seguridad** es una foto de todos los datos del kiosco (ventas, cajas, stock, productos, usuarios y las fotos de las facturas). Si la PC se rompe, con una copia se recuperan los datos.

> [!NOTE]
> Esta guía describe la pantalla **Copias**, que está en el menú **Sistema**. Los textos entre comillas son los que muestra el sistema.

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

- **Las copias van cifradas.** Quiere decir que están guardadas en un formato que **nadie puede leer** sin la clave privada del kiosco. La clave la guarda el dueño **fuera de la PC**. Por eso, aunque alguien se lleve un archivo de copia, no le sirve.
- **Google Drive** sube las copias cuando hay internet. **El sistema no puede saber si ya llegaron a Google**: no tiene forma de consultarlo. Por eso, la pantalla dice "Google Drive la sube cuando hay internet".
- Si el kiosco tiene un **pendrive** conectado, cada copia se guarda también ahí. Si no está conectado, la copia principal se hace igual.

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
| Banda **amarilla**, **solo para el dueño**: "Pasó más de un mes sin probar las copias. Hacé la prueba de restauración (manual de instalación, guía 10)." | Hace más de 31 días que no se hizo una prueba de restauración que salió bien (o la última falló). | Pedir a quien instaló el sistema que haga la **prueba mensual** (guía 10 del manual de instalación). Se va sola cuando una prueba sale bien. No frena nada. |
| Banda **roja**: "La última copia de seguridad falló (hora). Avisale a quien instaló el sistema." | El último intento de copia no salió bien. | **Avisar a quien instaló el sistema.** No hace falta que el dueño haga nada más. |
| Banda **roja**: "Las copias de seguridad no están funcionando. Avisale a quien instaló el sistema." | El sistema no está bien configurado para hacer copias. | Avisar a quien instaló el sistema. **Mientras tanto se puede seguir vendiendo.** |
| Banda **roja**: "Las copias de seguridad están frenadas: falta la clave para cifrarlas (o no es válida). No se está guardando ninguna copia. Avisale a quien instaló el sistema." | Falta la clave con la que se cifran las copias, o no es válida. **No se está guardando ninguna copia.** | Avisar **ya** a quien instaló el sistema. Mientras tanto se puede seguir vendiendo, pero no hay copias nuevas. |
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

Se abre desde el menú **Sistema**, opción **Copias**. La ven el encargado y el dueño. Muestra:

- El **estado** en grande: "Todo bien · última copia hoy 21:35", o el problema y qué hacer.
- La **última copia**: fecha, hora y el motivo (**Cierre de caja**, **Al prender la PC**, **Control automático** o **Manual**) y el tamaño.
- La **lista** de copias guardadas.
- Los **adjuntos** (fotos de facturas): cantidad y espacio.
- El **pendrive**: "No configurado", "Última copia: …" o "No está conectado".
- En la sección **Cifrado y prueba de restauración**, el dato **"Clave en uso"**: los últimos 8 caracteres de la clave, con puntos delante (por ejemplo, `…k2q9xw7d`). Debajo dice: "Tiene que coincidir con la anotada en la hoja de la clave." Si no coincide, avisá a quien instaló el sistema. Si dice "Falta la clave para cifrar: no se están haciendo copias.", es un aviso grave: avisá **ya**.
- La **última prueba de restauración**: por ejemplo "05/12/2026 · salió bien" o "05/12/2026 · falló: avisale a quien instaló el sistema". Si nunca se hizo, dice "Nunca se probó". Al lado dice "Cómo hacer la prueba: manual de instalación, guía 10".
- Un texto fijo: "Cada 6 meses, hacé la prueba con la segunda copia de la clave (la que está en el otro lugar)."

Para restaurar una copia, seguí el manual de instalación (guía 10). Se hace en la PC, con la clave del dueño y la ayuda de quien instaló el sistema.

## Para el dueño: la clave de las copias

- La clave que abre las copias **la guarda el dueño, fuera de la PC**, en **dos lugares** (la copia 1 y la copia 2). Quien instaló el sistema tiene que haber anotado dónde está cada una.
- **Si se pierden las dos**, ninguna copia se puede abrir. El sistema sigue funcionando y se hacen copias nuevas, pero las viejas quedan inservibles. Avisale a quien instaló el sistema **enseguida**.
- **Prueba mensual:** una vez por mes, quien instaló el sistema hace la prueba de restauración con tu clave. Le pide la contraseña de la base, que la guardás vos fuera de la PC. Cada 6 meses se prueba la copia 2. Si aparece la banda amarilla "Pasó más de un mes sin probar las copias", es el momento de hacerla.
- **Si se cambia la clave** (por ejemplo, porque se perdió una copia), la "Clave en uso" cambia. Queda registrado en la auditoría como "Cambio de la clave de las copias" (guía 39).

## Quién puede hacer qué

| Quién | Qué ve |
|---|---|
| **Empleado** | Solo si la copia de un cierre quedó guardada. |
| **Encargado** | Estado, avisos, la lista de copias, el pendrive, la clave en uso y la última prueba de restauración. |
| **Dueño** | Todo lo del encargado, y además la banda amarilla "Pasó más de un mes sin probar las copias" (cuando corresponde). |

## Lo que nunca hay que hacer

- No borres ni renombres archivos de la carpeta de copias. El sistema borra solo lo que corresponde, según la regla.
- No compartas la carpeta de copias con nadie.
- No guardes la clave de las copias en la PC, en Google Drive ni en un mail.
