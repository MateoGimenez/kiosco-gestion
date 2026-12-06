# 33. Ventas, más vendidos y sin movimiento

Para: **encargado y dueño**.
Necesitás: haber cargado ventas en los días que querés revisar ([guía 14](14-vender.md)). Antes, leé [la guía 32](32-reportes.md) para entender el día de trabajo.

Ejemplos con datos de prueba: rango del **02/11/2026 al 03/11/2026**, hora de corte 06:00.

## Ventas

Entrá a **Reportes** y tocá **Ventas**.

### Las tarjetas de arriba

| Tarjeta | Qué es |
|---|---|
| **Vendido** | Lo que sumaron los productos, después de los descuentos. **Sin recargo.** |
| **Recargo de crédito** | El recargo de las ventas con crédito. Va aparte. |
| **Cobrado** | Vendido más recargo. Es lo que entró. |
| **Ventas** y **Descuentos** | Cuántas ventas hubo y cuánto se descontó. |

Debajo, en gris, aparece **Anuladas**: cuántas ventas se anularon y por qué importe. **No suman** en ninguna tarjeta.

**Ejemplo (02/11 al 03/11):**

- 4 ventas.
- Vendido: **$ 10.912**.
- Recargo de crédito: **$ 242**.
- Cobrado: **$ 11.154** (10.912 + 242).
- Descuentos: $ 363.
- Anuladas: 1 por $ 2.420 (no suman).

### Las secciones

Debajo de las tarjetas, el reporte se divide en cuatro partes. Cada una suma lo mismo que las tarjetas.

**Por día.** Una fila por cada día de trabajo con ventas.

- 02/11: 3 ventas. Cobrado **$ 7.887** (vendido $ 7.645 más recargo $ 242). Incluye la venta de las 02:30 del martes 03/11, porque cuenta para el lunes.
- 03/11: 1 venta. Cobrado **$ 3.267**.

**Por turno.** Siempre aparecen los tres turnos: Mañana, Tarde y Noche. Si un turno no tuvo ventas, aparece en cero.

- Mañana: 3 ventas, cobrado **$ 7.139**.
- Tarde: sin ventas.
- Noche: 1 venta, cobrado **$ 4.015**.

**Por caja.** Una fila por cada caja, con el día y el turno de la caja, quién la abrió y quién la cerró. Muestra lo vendido en esa caja. Para ver el detalle de la caja, tocá su link en la columna **Caja**: cada caja aparece con su fecha y turno (por ejemplo "02/11/2026 · Mañana") y debajo "Caja #N". Tocándolo se abre el detalle de esa caja.

- Caja #1 (mañana del 02/11): **$ 3.872**.
- Caja #2 (noche del 02/11): **$ 4.015**. La venta anulada no entra.
- Caja #3 (mañana del 03/11): **$ 3.267**.

> [!NOTE]
> Una caja que quedó abierta de un día para el otro puede aparecer en dos días. En "Por día" se ve cada venta en su día, y en "Por caja" aparece entera, con las ventas del rango.

**Por medio de pago.** Una fila por cada medio de pago, con cuántos pagos hubo y cuánto entró.

- Efectivo: 2 pagos, **$ 4.477**.
- Débito: 1 pago, **$ 4.015**.
- Crédito: 1 pago. Monto $ 2.420, recargo $ 242, lo que se cobró en el posnet **$ 2.662**.
- QR y Transferencia: sin pagos (en cero).

Sumando todos los medios, da **$ 11.154**, igual que el cobrado de arriba.

### Filtro de turno

Con el filtro de **Turno** podés ver solo Mañana, Tarde o Noche. Con Noche, por ejemplo, solo aparecen las ventas de las cajas de ese turno. Para volver a ver todo, elegí **Todos los turnos**.

> [!TIP]
> Para comprobar el total de un día a mano, sumá las ventas de esa fecha en la lista de ventas ([guía 14](14-vender.md)). Tiene que dar lo mismo que la fila de "Por día".

## Más vendidos

Entrá a **Reportes** y tocá **Más vendidos**.

Cada fila muestra:

- **Puesto**: el lugar que ocupa el producto en la lista.
- **Producto**, **Categoría** y **Subcategoría**.
- **Cantidad**: en unidades (por ejemplo, "2") o en kilos (por ejemplo, "0,500 kg").
- **Importe**: lo que se cobró por ese producto, con IVA, después del descuento y sin el recargo.
- **Ventas**: en cuántas ventas apareció.

### Cómo se ordena

- Por defecto, la lista está **ordenada por importe**.
- Tocá **Ordenar por** y elegí **Cantidad** para ver primero los que más unidades salieron. Si dos productos empatan en cantidad, primero va el que tiene más importe.
- Los filtros de **Categoría** y **Subcategoría** achican la lista.

**Ejemplo (02/11 al 03/11), ordenado por importe:**

1. Gaseosa 500 ml: cantidad **2**, importe **$ 4.598**, en 2 ventas.
2. Queso de máquina por kg: cantidad **0,500 kg**, importe **$ 3.315**, en 1 venta.
3. Alfajor triple: cantidad **2**, importe **$ 2.299**, en 2 ventas. (La venta anulada no cuenta).

Ordenado por **Cantidad**, la gaseosa y el alfajor empatan en 2 unidades. Como la gaseosa tiene más importe, sale primero. El queso (0,500 kg) queda al final.

Debajo de la lista hay dos líneas:

- **Total**: 3 productos por **$ 10.212**.
- **Varios (aparte)**: 1 vez por **$ 700**.

10.212 + 700 = **$ 10.912**, lo mismo que "Vendido" en Ventas.

> [!NOTE]
> Las cantidades no se suman en el total, porque no se puede sumar unidades con kilos. Por eso el total es solo de importes.

## Sin movimiento

Entrá a **Reportes** y tocá **Sin movimiento**.

Es la lista de los productos que **no se vendieron** en las fechas que elegiste. Debajo dice: "Productos que no se vendieron entre el … y el …".

Cada fila muestra el producto, su categoría, su proveedor, el stock que hay hoy, la **Última venta** (el último día que se vendió, de cualquier fecha; **Nunca** si nunca se vendió) y la fecha en que se dio de alta.

- La lista muestra primero los que **nunca se vendieron**, y después los que se vendieron hace más tiempo.
- Por defecto, solo aparecen los productos **activos**. Marcá **Incluir desactivados** para ver también los desactivados.
- Un producto que se vendió **solo en ventas anuladas** aparece como sin movimiento.
- "Varios" nunca aparece en esta lista.

**Ejemplo (02/11 al 03/11):**

- **Chicle menta**: Última venta **Nunca**. Stock: **−4** (stock negativo, ver [guía 10](10-para-reponer-y-stock-negativo.md)).
- **Galletitas**: Última venta **30/10/2026**. Stock: 6.
- Con **Incluir desactivados** también aparece el **Jugo viejo** (desactivado, nunca se vendió).

No aparecen la gaseosa, el alfajor ni el queso, porque se vendieron en el rango.

> [!TIP]
> Sirve para ver qué productos no se mueven. Para revisar un producto puntual, abrí su ficha ([guía 06](06-productos.md)).
