# 31. Precios después de una compra

Para: **encargado y dueño**. Se puede hacer desde el local o desde afuera.
Necesitás: la compra cargada ([guía 25](25-cargar-una-compra.md)).

Cuando una compra trae un costo nuevo, el precio de venta de ese producto no se cambia solo. Después de guardar la compra, el sistema te muestra qué precio le conviene poner, y vos decidís.

> [!NOTE]
> **La compra siempre se guarda**, aunque no decidas nada con los precios. El stock, la deuda y los costos quedan cargados igual.

## Cuándo aparece el aviso

Al guardar una compra, si el costo de algún producto cambió, aparece el aviso **"Cambió el costo de N productos"**. Solo figuran los productos cuyo costo cambió.

Por cada producto, el aviso muestra:

- **El costo sin IVA**, de antes y de ahora, con el porcentaje de cambio.
- **El precio actual**: el precio de venta de hoy. Todavía no se tocó.
- **El precio sugerido**: el precio que calcula el sistema con el costo nuevo, el margen, el IVA y el redondeo.
- **El margen real** que te deja el precio actual con el costo nuevo.
- Si el precio actual queda **a pérdida**, la fila se marca **en rojo** con "A pérdida".

Ejemplo con la **Coca-Cola 500 ml** (margen de 50 % de la subcategoría Gaseosas, IVA 21 %). La factura trae un costo sin IVA de $ 833,33 (antes era $ 780), y el precio de hoy es $ 1.450:

- Precio sugerido: $ 833,33 × 1,50 × 1,21 = $ 1.512,49, que se redondea hacia arriba a **$ 1.520**.
- Margen real del precio de hoy ($ 1.450) con el costo nuevo: **43,80 %**.

## Las tres opciones

Por cada producto elegís una opción:

| Opción | Qué hace |
|---|---|
| **Usar el sugerido** | Pone el precio sugerido. Si el sugerido es más bajo que el precio de hoy (por ejemplo, porque el costo bajó), el precio **baja**. |
| **Otro precio** | Te deja escribir el precio que quieras. Mientras escribís, se ve el margen real que te queda. |
| **Dejar igual** | El precio no cambia. Viene marcada al abrir el aviso. |

Dos botones ayudan a ir más rápido:

- **Usar todos los sugeridos**: pone el sugerido en todos los productos del aviso.
- **Guardar precios**: guarda solo los productos que cambiaron de precio. Los que quedaron en **Dejar igual** no se tocan.

Si un producto tiene costo $ 0, no tiene precio sugerido. Para ese producto solo podés elegir **Otro precio** o **Dejar igual**.

## Venta a pérdida

Si el precio que elegís queda **por debajo del costo con IVA** del producto, aparece el diálogo **"Hay precios que quedan a pérdida"** antes de guardar. Para guardar igual, tocá **Guardar igual, a pérdida**. Si preferís cambiarlos, tocá **Revisar precios**. Si no confirmás, no se guarda nada.

**Dejar igual** no pide confirmación, porque no se guarda nada. Pero si el precio de hoy queda a pérdida con el costo nuevo, la fila sigue marcada en rojo, para que lo veas.

## Si cerrás el aviso sin decidir

Si cerrás el aviso sin elegir nada, **ningún precio cambia**: todo queda como estaba. Para cerrarlo, tocá **Cerrar sin cambiar precios**. Al cerrarlo, aparece una línea que dice: **"Podés decidir los precios después desde el detalle de la compra."**

## Decidir después, desde el detalle de la compra

Podés decidir más tarde, sin apuro:

1. Entrá a **Compras** y buscá la compra. Tocá **Ver**.
2. En la sección **Cambios de costo** aparece la misma tabla, con las mismas tres opciones: **Usar el sugerido**, **Otro precio** y **Dejar igual**.
3. Elegí una opción y guardá.

Hay algunas reglas para decidir después:

- **Se puede mientras el costo del producto siga siendo el de esa compra.** Si después otra compra cambió el costo del producto, o hubo un aumento masivo sobre costo o un cambio de costo a mano, esa fila queda de solo lectura. Aparece el motivo "El costo cambió después: cambialo desde Precios", con un link. En ese caso, el precio se cambia desde **Precios** ([guía 07](07-precios.md)).
- **Si la compra está anulada**, la fila queda de solo lectura, porque la compra ya no vale ([guía 27](27-anular-una-compra.md)).
- **Si ya decidiste**, la fila muestra "Precio cambiado a $ X" con quién lo cambió y cuándo. Mientras el costo siga siendo el de esa compra, podés volver a cambiarlo desde ahí. Es lo mismo que cambiar el precio en **Precios**.

> [!NOTE]
> Si mientras tenías el aviso abierto cambió un margen, el IVA o el redondeo, el precio sugerido ya no es el mismo. El sistema lo muestra de nuevo y te pide confirmar otra vez.

## Qué queda guardado

Cada precio que cambiás desde una compra queda en el historial de precios del producto, con el número de la compra. Ver la sección "Historial de precios" en la [guía 07](07-precios.md#historial-de-precios).

Los precios que ya se cobraron no cambian. El nuevo precio vale desde el momento en que lo guardás.
