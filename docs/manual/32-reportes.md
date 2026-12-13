# 32. Reportes: cómo funcionan

Para: **encargado y dueño**. La ganancia y el stock valorizado son solo para el **dueño** ([guía 35](35-ganancia-y-stock-valorizado.md)).
Necesitás: entrar al sistema con tu usuario. Los reportes se ven igual desde el local o desde afuera.

Los reportes son las cuentas del kiosco para revisar cómo viene el negocio: cuánto se vendió, qué se vende más, en qué caja faltó plata, cuánto le debemos a cada proveedor. **Solo sirven para mirar: no cambian ningún dato.** Si hace falta llevarlos a una planilla, se bajan a Excel ([guía 36](36-exportar-a-excel.md)).

## Qué reportes hay

Entrá al menú **Reportes**. Hay una tarjeta por cada reporte.

| Reporte | Qué muestra | Quién lo ve | Guía |
|---|---|---|---|
| **Ventas** | Lo vendido, el recargo y lo cobrado, por día, turno, caja y medio de pago | Encargado y dueño | [33](33-ventas-mas-vendidos-y-sin-movimiento.md) |
| **Más vendidos** | Qué productos salieron más, por importe o por cantidad | Encargado y dueño | [33](33-ventas-mas-vendidos-y-sin-movimiento.md) |
| **Sin movimiento** | Productos que no se vendieron en las fechas elegidas | Encargado y dueño | [33](33-ventas-mas-vendidos-y-sin-movimiento.md) |
| **Diferencias de caja** | Faltantes y sobrantes de cada caja, por turno y por empleado | Encargado y dueño | [34](34-caja-proveedores-y-varios.md) |
| **Deuda con proveedores** | Cuánto le debemos a cada proveedor, hoy o a una fecha pasada | Encargado y dueño | [34](34-caja-proveedores-y-varios.md) |
| **Ventas de "Varios"** | Cada venta de "Varios" y un resumen por vendedor | Encargado y dueño | [34](34-caja-proveedores-y-varios.md) |
| **Ganancia** | Cuánto ganó el kiosco, por categoría y por día o mes | **Solo dueño** | [35](35-ganancia-y-stock-valorizado.md) |
| **Stock valorizado** | Cuánto vale el stock que hay hoy, a costo | **Solo dueño** | [35](35-ganancia-y-stock-valorizado.md) |

- **Para reponer** no está en el menú Reportes: tiene su propia pantalla ([guía 10](10-para-reponer-y-stock-negativo.md)). Se puede bajar a Excel desde ahí.
- **El empleado no ve el menú Reportes.**

## Antes de empezar: el día de trabajo

Los reportes no usan el día del calendario, sino el **día de trabajo**. Cada día de trabajo empieza a la **hora de corte** (la que configura el dueño en **Sistema > Configuración**, [guía 11](11-configuracion.md)). Las ventas hechas de madrugada, antes de esa hora, cuentan para el día anterior.

**Ejemplo:** el martes 03/11 a las 02:30 se vende un queso y un "Varios". Esa venta cuenta en el **lunes 02/11**, porque todavía es la madrugada del día de trabajo del lunes. (En los ejemplos de estas guías, la hora de corte es las 06:00.)

> [!NOTE]
> Si el dueño cambia la hora de corte, los días pasados **no se mueven**. Cada venta quedó con el día que tenía cuando se hizo.

## Filtros

Arriba de cada reporte están los filtros de fechas:

- **Desde** y **Hasta**: los días de trabajo que querés ver. Los dos días se incluyen.
- Atajos: **Hoy**, **Ayer**, **Esta semana** (desde el lunes hasta hoy), **Este mes** y **Mes anterior**.
- Al entrar, el reporte aparece con **hoy**.
- **Desde** no puede ser posterior a **Hasta**.
- Un rango puede ser de **hasta 366 días** (un año). Si ponés más, la pantalla avisa: "El rango puede ser de hasta 366 días." Para comparar más de un año, pedilo año por año.
- En el celular, los filtros están plegados en el botón **Filtros**.
- Cada vez que cambiás un filtro, la lista vuelve a la primera página.

> [!TIP]
> Los totales son del rango completo, no de la página que estás mirando. Si la lista tiene varias páginas, los totales de arriba no cambian al pasar de página.

## Reglas que valen en todos los reportes

- **Las ventas anuladas no suman.** No entran en ventas, más vendidos, ganancia ni "Varios". Se muestran aparte, con cuántas fueron y por qué importe (por ejemplo, "Anuladas: 1 por $ 2.420 (no suman)"). Ver [guía 18](18-anular-una-venta.md).
- **El recargo del crédito va aparte.** Ejemplo: una gaseosa de $ 2.420 cobrada con crédito. Se vendieron $ 2.420, el recargo es de $ 242 y se cobraron $ 2.662. El recargo no entra en la ganancia.
- **"Varios" va aparte.** No entra en el ranking de más vendidos ni en la ganancia. Tiene su propio resumen ([guía 34](34-caja-proveedores-y-varios.md)).
- **Lo que pasó queda como pasó.** Cada venta guarda sus precios, sus costos y su día de trabajo. Si cambiás un precio o un costo hoy, los reportes de ventas viejas no cambian.
- **La categoría es la actual.** Si cambiaste un producto de categoría, los reportes viejos lo muestran en la nueva.
- **Los números cuadran.** La suma de cada parte de un reporte da el total que aparece arriba.

> [!TIP]
> Si un número no te cierra, revisá primero tres cosas: el día de trabajo (la hora de la venta, con la hora de corte), si la venta quedó anulada y si el filtro de turno o de categoría está puesto.

Los números se leen en formato argentino: `$ 11.154` (el punto separa los miles) y `$ 2.300,00` (la coma separa los centavos).
