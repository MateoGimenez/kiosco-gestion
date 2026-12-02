# 35. Ganancia y stock valorizado

Para: **solo el dueño**. El encargado no ve estos dos reportes: no aparecen en su menú.
Necesitás: tener los costos cargados en los productos ([guía 07](07-precios.md)) y haber hecho ventas en los días que querés revisar.

Ejemplos con datos de prueba: rango del **02/11/2026 al 03/11/2026**.

## Ganancia

Entrá a **Reportes** y tocá **Ganancia**. Muestra cuánto ganó el kiosco en el rango, por categoría y por día o por mes.

### Cómo se calcula

La ganancia se calcula **sobre el neto**, es decir, sin IVA. Para cada venta:

1. **Venta neta**: lo que se cobró por el producto, sin IVA y después del descuento.
2. **Costo**: lo que costó el producto, sin IVA, **en el momento de la venta**.
3. **Ganancia** = venta neta menos costo.

**Ejemplo con un alfajor triple:**

1. Se vende a **$ 1.210** con IVA (21 %). Sin IVA: 1.210 ÷ 1,21 = **$ 1.000** de venta neta.
2. El alfajor costó **$ 700** sin IVA cuando se vendió.
3. Ganancia: 1.000 − 700 = **$ 300**.

Ese mismo número aparece en el detalle de la venta, como ganancia de esa línea.

> [!IMPORTANT]
> Cada venta guarda el costo que tenía **al momento de venderse**. Si después subís el costo del alfajor a $ 800, la ganancia de esa venta sigue siendo $ 300. Lo mismo pasa con el precio: cambiarlo hoy no mueve la ganancia de ventas viejas.

### Lo que no entra en la ganancia

- **El recargo del crédito.** Se muestra aparte, en gris. Ejemplo: en la gaseosa cobrada con crédito, el recargo de $ 242 no suma a la ganancia. Si sumara, la ganancia del rango daría $ 2.542 en vez de $ 2.300.
- **Las ventas anuladas.** No suman.
- **"Varios".** Se muestra aparte, con sus ventas e importe, pero no entra en la ganancia.

### Las tarjetas de arriba

- **Venta neta**: suma de las ventas netas del rango. **$ 8.700**.
- **Costo**: suma de los costos de lo vendido. **$ 6.400**.
- **Ganancia**: venta neta menos costo. **$ 2.300**.
- **Margen sobre el costo**: cuánto se ganó en relación con lo que costó. Se calcula como ganancia ÷ costo × 100. Ejemplo: 2.300 ÷ 6.400 = **35,94 %**.

Si la ganancia es negativa (se vendió a pérdida), aparece en rojo.

> [!NOTE]
> Si hay productos vendidos sin costo cargado, la ganancia queda **inflada** en esa parte, porque el costo es cero. En ese caso aparece un aviso: "N líneas de productos sin costo cargado: la ganancia está inflada en $ X". Para corregirlo, cargá el costo del producto ([guía 07](07-precios.md)).

### Por categoría

Tabla con la ganancia de cada categoría. Tocá una categoría para ver sus subcategorías.

**Ejemplo (02/11 al 03/11):**

| Categoría | Ganancia | Margen |
|---|---:|---:|
| Almacén | $ 1.000 | 50,00 % |
| Bebidas | $ 800 | 26,67 % |
| Golosinas | $ 500 | 35,71 % |

Suma: $ 2.300, igual que el total.

### Por día o por mes

Con el selector, elegí ver la ganancia **Por día** o **Por mes**.

- Por día: 02/11 **$ 1.800**; 03/11 **$ 500**.
- Por mes: 11/2026 **$ 2.300**.

**Cómo comprobarlo a mano:** para el 02/11, sumá la ganancia de cada venta de ese día, en el detalle de cada una: $ 300 (alfajor) + $ 500 (gaseosa) + $ 1.000 (queso) = **$ 1.800**. Tiene que dar lo mismo.

> [!TIP]
> El filtro de **Categoría** achica las tarjetas, el resumen por categoría y la tabla por día o por mes a esa categoría. Lo que va aparte (el recargo y "Varios") no cambia con ese filtro: siempre es del rango completo.

## Stock valorizado

Entrá a **Reportes** y tocá **Stock valorizado**. Muestra cuánto vale el stock que hay **hoy**.

> [!IMPORTANT]
> Este reporte es una **foto de hoy**. No tiene fechas: no se puede ver cómo estaba el stock en un día pasado. Si querés guardar la foto, bajala a Excel: el archivo dice la fecha y la hora en que se generó ([guía 36](36-exportar-a-excel.md)).

### Cómo se calcula

Para cada producto: **stock que hay hoy × costo neto actual** (sin IVA).

**Ejemplo:**

| Producto | Stock | Costo | Valor |
|---|---:|---:|---:|
| Queso de máquina por kg | 2,350 kg | $ 4.000 | **$ 9.400** |
| Alfajor triple | 10 | $ 700 | **$ 7.000** |
| Gaseosa 500 ml | 3 | $ 1.500 | **$ 4.500** |
| Jugo viejo (desactivado) | 5 | $ 300 | **$ 1.500** |
| Galletitas | 6 | $ 0 (sin costo) | **$ 0** |

El total es **$ 22.400**: **$ 20.900** de productos activos y **$ 1.500** de productos desactivados. Los productos desactivados también cuentan, porque todavía tienen stock.

Por categoría: Almacén $ 9.400, Golosinas $ 7.000 y Bebidas $ 6.000.

> [!NOTE]
> El costo es **sin IVA**, igual que en la ganancia. Por eso el valor no coincide con lo que se pagó con IVA.

### Los avisos

- **Productos sin costo.** Las galletitas valen $ 0 porque no tienen costo cargado. El total queda corto por eso. Aparece el aviso "N productos sin costo cargado (valen $ 0 acá)". Cargá el costo para corregirlo ([guía 07](07-precios.md)).
- **Stock negativo.** Un producto con stock negativo (en el ejemplo, el **Chicle menta** con −4) **no entra en la lista ni en el total**, y **no resta**. Aparece el aviso "N productos con stock negativo: no restan", con un link a **Stock negativo**. Hay que corregirlo con un ajuste ([guía 10](10-para-reponer-y-stock-negativo.md)).

Si el stock negativo restara, el total daría $ 22.000 en vez de $ 22.400. El sistema no lo resta porque el negativo es un error de carga que hay que corregir, no un valor real.

### Buscar y filtrar

- Podés filtrar por **Categoría**.
- La tabla de productos tiene una búsqueda <!-- PENDIENTE: etiqueta del campo de búsqueda de stock valorizado -->.
- Va primero el producto de mayor valor.

> [!TIP]
> El total de **productos activos** es la mercadería que se vende hoy. El de **desactivados** muestra el stock que quedó de productos que ya no se venden: vale la pena revisarlo.
