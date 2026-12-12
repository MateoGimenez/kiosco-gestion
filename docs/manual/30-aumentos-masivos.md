# 30. Aumentos masivos

Para: **encargado y dueño**. Se puede hacer desde el local o desde afuera. El empleado no ve el menú **Precios**.
Necesitás: los productos cargados ([guía 06](06-productos.md)). Para elegir por proveedor, los productos tienen que tener a ese proveedor como **habitual** ([guía 24](24-proveedores.md)).

Un aumento masivo sube el precio (o el costo) de muchos productos a la vez: todos los de un proveedor o de una categoría. Si solo cambia uno o dos productos, es más rápido hacerlo en [guía 07](07-precios.md).

> [!NOTE]
> Un aumento masivo **solo sube** precios y costos. Si necesitás bajar un precio, cambialo producto por producto en **Precios**.

## Cuándo se usa

- El proveedor avisa que todo sube un 8 % y lo querés reflejar en todos sus productos: aumento **por proveedor, sobre costo**.
- Querés cobrar un 10 % más todo lo de Golosinas, sin tocar los costos: aumento **por categoría, sobre precio**.

## Sobre costo o sobre precio

| Si elegís... | Qué sube | Cómo queda el precio de venta | Cuándo conviene |
|---|---|---|---|
| **El costo** | El costo sin IVA y el costo con IVA | Se recalcula con el margen, el IVA y el redondeo. Solo cambia si el sugerido nuevo es **más alto** que el precio de hoy. | Cuando el proveedor sube lo que te factura. |
| **El precio** | Solo el precio de venta | Sube el porcentaje y se redondea **hacia arriba** a $ 10 (o al paso de **Sistema > Configuración**, [guía 11](11-configuracion.md)). | Cuando querés cobrar más sin tocar los costos. |

Ejemplo con el **Alfajor triple** (margen propio de 30 %, IVA 21 %). Hoy cuesta $ 500 sin IVA ($ 605 con IVA) y se vende a $ 790. Aumento del 10 %:

- **Sobre costo:** el costo sin IVA pasa a $ 550 y el costo con IVA a $ 665,50. El precio sugerido es $ 550 × 1,30 × 1,21 = $ 865,15, que se redondea hacia arriba a **$ 870**. El precio pasa de $ 790 a **$ 870**.
- **Sobre precio:** el precio pasa a $ 790 × 1,10 = $ 869, que se redondea a **$ 870**. El costo no cambia.

> [!NOTE]
> El redondeo siempre sube, y un aumento nunca baja un precio. El precio de venta no cambia solo: lo confirmás vos al tocar **Aplicar aumento**.

## Paso a paso

1. Entrá a **Precios** y tocá **Aumento masivo**.
2. En **¿Qué productos?**, elegí una opción:
   - **Proveedor**: se eligen los productos que tienen a ese proveedor como habitual. También aparecen los proveedores desactivados, que se ven como **"Nombre (desactivado)"**. Siguen apareciendo porque sus productos activos pueden entrar en un aumento.
   - **Categoría**: se eligen los productos de esa categoría. Después podés elegir una **Subcategoría**. Si dejás **Todas**, entran todas las subcategorías de la categoría.
3. En **¿Qué sube?**, elegí **El costo** o **El precio** (ver la tabla de arriba).
4. En **Porcentaje**, escribí el aumento con números. Por ejemplo, `8` para 8 %, o `7,5` para 7,5 %. Tiene que ser mayor que 0 y no más de 100 (ver "Tope de 100 %").
5. Tocá **Ver vista previa**.
6. Revisá la vista previa (ver la sección siguiente).
7. Si hay productos que no querés cambiar, **destildalos**.
8. Mirá el resumen de arriba de la tabla.
9. Tocá **Aplicar aumento a N productos**, donde N es la cantidad de productos tildados. Confirmá en el diálogo tocando **Aplicar aumento**. El diálogo muestra cuántos productos sin tildar no cambian, y avisa: "Un aumento no se deshace. Si te equivocás, se corrige con otro aumento o precio por precio." Para no aplicarlo, tocá **Cancelar**.
10. Aparece "Listo: se actualizaron N precios", con un link para ver el aumento.

> [!NOTE]
> Si cambiás cualquier dato del paso 1 (proveedor, categoría, subcategoría, qué sube o el porcentaje), la vista previa se borra. Hay que pedirla de nuevo, y todos los productos vuelven a estar tildados.

## La vista previa

La vista previa muestra, para cada producto, cómo queda después del aumento:

- el nombre;
- el costo sin IVA antes y después (si el aumento es sobre costo);
- el precio de venta antes y después;
- cuánto sube el precio, en porcentaje;
- el margen real que queda con el precio nuevo.

Al abrir la vista previa, **todos los productos están tildados**: los que tienen la casilla marcada son los que cambian.

Hay dos marcas que conviene mirar:

- **Queda igual: el precio actual es más alto que el sugerido**. El precio no baja (ver "¿Por qué algunos quedan igual?").
- **A pérdida**, en rojo. El precio nuevo queda por debajo de lo que le cuesta el producto al kiosco (ver "Venta a pérdida").

Debajo de la tabla, plegado, está **No cambian (N)**. Son los productos que no entran en el aumento, con el motivo. No tienen casilla:

- **Sin costo cargado**: el producto tiene costo $ 0 y no hay de dónde calcular el precio (en un aumento sobre costo).
- **Tiene el precio en $ 0** (en un aumento sobre precio).
- **El redondeo lo deja igual**.

Hay además una línea fija: **"Los productos desactivados no se tocan."**

Arriba, el resumen se actualiza mientras tildás y destildás:

- **Se van a cambiar N de M productos**.
- **K quedan a pérdida** (solo cuenta los tildados).
- **J mantienen su precio** (solo cuenta los tildados).

### Destildar productos

Si no querés que cambie un producto, sacale la tilde de su fila. Para destildar o tildar todos, usá la casilla del encabezado de la tabla.

Un producto destildado queda apagado, con la leyenda **No cambia**. **Destildar no obliga a pedir otra vista previa**, y el producto sigue con su costo y su precio de antes.

Ejemplo: el **Chicle importado** tiene un precio de $ 2.500 puesto a mano. Si lo destildás, no se toca, aunque el resto del aumento sí se aplique.

### ¿Por qué algunos quedan igual?

Un aumento **nunca baja un precio**. Cuando sube el costo, el sistema calcula el precio sugerido nuevo. Si el precio que ya tenés es **más alto** que ese sugerido (por ejemplo, lo pusiste a mano), el precio **queda igual**. El costo sí sube igual, y el producto aparece con la marca **Queda igual**.

Si el precio ya es igual al sugerido, tampoco cambia (y no lleva la marca).

Ejemplo con el **Chicle importado**, sobre costo, margen de categoría de 40 %:

- Costo sin IVA: $ 1.000 → $ 1.100. Costo con IVA: $ 1.210 → $ 1.331.
- Precio sugerido: $ 1.100 × 1,40 × 1,21 = $ 1.863,40, que se redondea a $ 1.870.
- Precio actual: $ 2.500 (a mano). **El precio queda en $ 2.500.**

Un aumento sobre precio nunca deja un precio igual: el precio siempre sube.

## Venta a pérdida

Un producto queda **a pérdida** cuando el precio nuevo es menor que su costo con IVA, o cuando el margen real da negativo. Se marca en rojo en la vista previa.

Ejemplo: las **Gomitas** cuestan $ 1.000 sin IVA ($ 1.210 con IVA) y se venden a $ 1.000. Con un aumento del 10 % sobre precio, el precio nuevo es $ 1.100. Sigue por debajo de $ 1.210, así que queda **a pérdida**.

Si entre los productos **tildados** hay alguno a pérdida, al tocar **Aplicar aumento** aparece un diálogo que los lista y avisa que quedarían a pérdida. Para aplicar el aumento igual, hay que tocar **Aplicar igual, a pérdida**. Si preferís revisarlo, tocá **Volver a la vista previa**. Si no confirmás, no se cambia nada.

Si destildás el producto que queda a pérdida, el resto del aumento se puede aplicar sin confirmar.

## Solo productos activos

El aumento solo toca productos **activos**:

- Un producto desactivado no aparece en la vista previa.
- Una categoría o subcategoría desactivada no aparece en la lista para elegir.
- El producto **"Varios"** nunca entra.
- Un producto sin proveedor habitual no entra en un aumento por proveedor.

Si reactivás un producto que estaba desactivado, revisá su precio en **Precios** ([guía 07](07-precios.md)).

## Tope de 100 %

Un aumento puede ser de hasta **100 %**. Si escribís más, el sistema lo avisa: "Máximo 100 % por aumento. Si necesitás más, hacé dos aumentos". Esto evita que un `80` escrito por error (en vez de `8`) cambie todos los precios.

Si necesitás subir más de 100 %, hacé dos aumentos, cada uno con su vista previa.

Si el filtro trae más de 2000 productos, el sistema no deja aplicar el aumento. Elegí una subcategoría o un proveedor más chico y repetí el aumento.

## Si sale "Los precios cambiaron desde la vista previa"

Este mensaje aparece cuando algo cambió entre que viste la vista previa y que tocaste **Aplicar aumento**. Por ejemplo:

- alguien cambió a mano el precio, el costo o el margen de un producto del aumento;
- se agregó un producto, o se desactivó uno;
- se cambió el proveedor, la categoría o la subcategoría de un producto;
- se cambió el redondeo en **Sistema > Configuración**.

Qué pasa: **no se cambió nada**. La pantalla vuelve a cargar la vista previa sola. Los productos que habías destildado siguen destildados, y los que se sumaron aparecen tildados. Revisá la tabla y volvé a tocar **Aplicar aumento**.

## Aumentos anteriores

En **Precios**, tocá **Aumentos anteriores**. Ahí queda la lista de todos los aumentos, con:

- la fecha y quién lo hizo;
- el filtro que se usó (proveedor o categoría, con la subcategoría si la hubo);
- si subió el costo o el precio, y el porcentaje;
- cuántos productos cambiaron y, si hubo, cuántos quedaron sin tildar.

Tocá un aumento para ver el antes y el después de cada producto que cambió.

> [!WARNING]
> Un aumento **no se anula ni se deshace**. Si te equivocaste, hacé otro aumento (solo sube) o corregí el precio producto por producto en **Precios**.

Cada producto que cambió queda en su historial de precios, con el número del aumento ([guía 07](07-precios.md#historial-de-precios)). Las ventas que ya se hicieron no cambian.
