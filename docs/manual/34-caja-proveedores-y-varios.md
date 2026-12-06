# 34. Caja, proveedores y "Varios"

Para: **encargado y dueño**.
Necesitás: haber cerrado cajas ([guía 20](20-cerrar-la-caja.md)), cargado compras y pagos a proveedores ([guía 28](28-cuenta-corriente-y-pagos.md)) o vendido "Varios" ([guía 14](14-vender.md)), según el reporte que quieras ver.

Ejemplos con datos de prueba: rango del **02/11/2026 al 03/11/2026**.

## Diferencias de caja

Entrá a **Reportes** y tocá **Diferencias de caja**. Muestra las cajas **cerradas** del rango. Las cajas que todavía están abiertas no aparecen, porque aún no tienen diferencia.

### Las tarjetas de arriba

- **Faltantes**: la suma de las cajas que cerraron con menos plata de la que debían.
- **Sobrantes**: la suma de las cajas que cerraron con más plata.
- **Neto**: faltantes y sobrantes juntos.
- Un texto tipo "N de M cajas con diferencia".

Los faltantes y los sobrantes se suman por separado, para que un faltante no tape a un sobrante.

### Quién carga con la diferencia

> [!IMPORTANT]
> La diferencia de una caja se le cuenta a **quien la abrió**, aunque la haya cerrado otra persona.

Por ejemplo, si Beto abre la caja de la noche y Lucía la cierra, una diferencia de esa caja aparece en el resumen de **Beto**. En la fila de la caja se ven los dos nombres: quién la abrió y quién la cerró.

En **Por empleado**, el reporte dice "Según quién abrió la caja".

### Las secciones

- **Por turno**: los tres turnos, con sus faltantes, sobrantes y neto.
- **Por empleado**: una fila por cada persona que abrió una caja en el rango, con cuántas cajas abrió, cuántas tienen diferencia, faltantes, sobrantes y neto.
- **Lista de cajas**: una fila por caja, con su día, turno, quién la abrió y quién la cerró, el efectivo inicial, lo esperado, lo contado, la diferencia, la **diferencia de apertura** y la cantidad de notas. Para ver la caja completa, tocá la caja en su fila: en la columna **Caja** cada una es un link con su fecha y turno (por ejemplo "02/11/2026 · Mañana") y debajo "Caja #N". Tocándolo se abre el detalle de esa caja.

La **diferencia de apertura** es informativa: compara el efectivo con el que se abrió la caja con lo contado en el cierre anterior. No se suma a las diferencias de cierre. Cómo se lee, en [guía 22](22-arqueo-y-diferencias.md).

### Filtros

- **Turno**: Mañana, Tarde o Noche. Para ver todos, elegí **Todos los turnos**.
- **Abrió**: solo las cajas que abrió esa persona.
- **Solo con diferencia**: muestra solo las cajas con faltante o sobrante (los dos).

**Ejemplo (02/11 al 03/11):**

| Caja | Turno y día | Abrió → cerró | Esperado | Contado | Diferencia |
|---|---|---|---:|---:|---:|
| #1 | Mañana, 02/11 | Ana → Ana | $ 6.210 | $ 6.110 | **−$ 100** (faltante) |
| #2 | Noche, 02/11 | Beto → Lucía | $ 3.000 | $ 3.050 | **+$ 50** (sobrante) |
| #3 | Mañana, 03/11 | Ana → Ana | $ 8.267 | $ 8.267 | $ 0 |

- Totales: 3 cajas, 2 con diferencia. Faltantes **−$ 100**, sobrantes **$ 50**, neto **−$ 50**.
- **Por empleado:** Ana, 2 cajas, neto **−$ 100**. Beto, 1 caja, neto **+$ 50**.
- Lucía no aparece en "Por empleado", porque no abrió ninguna caja del rango. Cerró la de Beto, pero la diferencia es de Beto.

> [!TIP]
> Para revisar los faltantes de una semana, poné esas fechas en **Desde** y **Hasta**, marcá **Solo con diferencia** y después mirá cada caja. Recordá que ese filtro también muestra los sobrantes.

## Deuda con proveedores

Entrá a **Reportes** y tocá **Deuda con proveedores**. Muestra cuánto le debe el kiosco a cada proveedor, según su cuenta corriente ([guía 28](28-cuenta-corriente-y-pagos.md)).

### Los totales

- **Le debemos**: la suma de los proveedores a los que el kiosco les debe.
- **Nos deben**: la suma de los saldos a favor del kiosco (cuando le pagamos de más, o el proveedor nos devolvió plata).
- **Neto**: lo que le debemos menos lo que nos deben. Es el saldo total con los proveedores.

### La fecha: "Saldos al"

Por defecto, la deuda es **la de hoy**. Con el campo **Saldos al** podés elegir una fecha pasada, por ejemplo el último día del mes.

- No se puede elegir una fecha futura.
- Cuando no es hoy, el título dice "Deuda con proveedores al dd/mm/aaaa", y debajo aclara: "Movimientos con fecha hasta ese día, incluido".
- Para volver a la deuda de hoy, tocá **Volver a hoy**.

Se toman los movimientos de la cuenta corriente con **fecha** hasta ese día, incluido. La fecha es la del movimiento: la del comprobante en una compra, la de la anulación si se anuló, y la que se eligió en un pago.

**Ejemplo, con los datos de prueba:**

Hoy:

| Proveedor | Saldo |
|---|---:|
| Distribuidora Sur | $ 25.300 |
| Viejo proveedor (desactivado) | $ 2.000 |
| Lácteos Norte | −$ 15.000 (a favor del kiosco) |

Le debemos **$ 27.300**, Nos deben **$ 15.000**, neto **$ 12.300**. Golosinas SA no aparece porque tiene saldo cero.

Al **02/11/2026**:

- Distribuidora Sur: **$ 30.300**. El pago de $ 5.000 del 03/11 todavía no había ocurrido.
- Lácteos Norte: **−$ 15.000**. La anulación de la compra del 02/11 ya cuenta.
- Le debemos **$ 32.300**, neto **$ 17.300**.

Al **01/11/2026**: Lácteos Norte queda en cero, así que no aparece (salvo que marques **Mostrar los de saldo 0**).

> [!NOTE]
> El saldo a una fecha es el mismo que muestra la cuenta corriente del proveedor después del último movimiento hasta esa fecha. Si Distribuidora Sur tenía $ 30.300 el 02/11, es el saldo de su cuenta corriente en ese día.

> [!IMPORTANT]
> El saldo de un día pasado se calcula con lo que está cargado **hasta ahora**. Si hoy cargás un pago de $ 300 a Distribuidora Sur con fecha 01/11, el saldo al 01/11 pasa de $ 40.300 a $ 40.000. Lo mismo pasa con una compra o un pago que se cargan tarde. Por eso el Excel dice cuándo se generó ([guía 36](36-exportar-a-excel.md)): si necesitás guardar una foto de un día, bajala en ese momento.

Otras columnas:

- **Última compra**: la fecha de la última compra que todavía estaba vigente a esa fecha (una compra anulada antes de la fecha no cuenta).
- **Último pago**: la fecha del último pago hasta esa fecha.
- Los saldos a favor se muestran en otro color.
- Para ver la cuenta de un proveedor, tocá su nombre en la fila: es un link que abre su ficha con la cuenta corriente.
- **Mostrar los de saldo 0**: agrega a la lista los proveedores que están en cero.

## Ventas de "Varios"

Entrá a **Reportes** y tocá **Ventas de "Varios"**. "Varios" es el producto para cobrar algo sin código, con precio a mano ([guía 14](14-vender.md)).

### Por vendedor

Arriba aparece el resumen **Por vendedor**: una fila por cada persona que vendió "Varios" en el rango, con cuántas líneas vendió y por qué importe.

- Va primero la persona con más importe.
- Siempre muestra el rango completo, no solo la página que estás mirando.
- El total del resumen es igual al total del reporte.

### La lista

Debajo, cada línea de "Varios" de las ventas del rango, con:

- Fecha y hora (la hora real de la venta).
- El día de trabajo al que cuenta la venta.
- El número de venta.
- Quién vendió.
- La descripción, o "Sin descripción" si no tiene.
- Cantidad, precio, descuento e importe.

Las líneas de ventas anuladas no entran en la lista ni en el resumen: aparecen aparte, como anuladas.

**Ejemplo (02/11 al 03/11)**, con los datos de prueba: una línea de "Pila AA", vendida por Beto el 03/11 a las 02:30, que cuenta para el 02/11, por **$ 700**. Por vendedor: Beto, 1 línea, **$ 700**.

**Ejemplo hipotético**: si en esos días Beto hubiera vendido un "Varios" de $ 700 y Ana dos de $ 300 y $ 250, el resumen mostraría Beto primero (1 línea, $ 700) y después Ana (2 líneas, $ 550). El total sería 3 líneas por $ 1.250.

> [!TIP]
> El resumen sirve para ver de un vistazo quién usa "Varios" más que los demás. Es para revisar y preguntar, no para sacar conclusiones sin mirar las ventas.

Para ver solo las ventas de una persona, usá el filtro **Vendedor** y elegí su nombre. Para volver a ver todos, elegí **Todos**. El filtro cambia la lista, el total y el resumen.
