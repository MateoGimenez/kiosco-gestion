# 37. Importar productos desde Excel

Para: **encargado y dueño**. Sirve para cargar muchos productos de una vez, o para actualizar precios y datos de los que ya existen, desde una planilla de Excel.

Necesitás: la planilla de productos (la que te da la plantilla del sistema) y estar tranquilo: conviene importar con el kiosco sin mucha gente.

> [!NOTE]
> Esta guía describe la pantalla **Importar productos**. Se entra desde el menú **Productos**, con el botón **Importar desde Excel**. Los textos entre comillas son los que muestra el sistema.

> [!IMPORTANT]
> **Importar no hace nada hasta que confirmes.** Primero se ve una **vista previa** con todo lo que va a pasar. Si algo no te gusta, no confirmes: no se guarda nada.

## Paso 1: bajar la plantilla

1. Entrá al menú **Productos** y tocá **"Importar desde Excel"**.
2. Tocá **"Descargar plantilla"**.
3. Se baja un Excel llamado `plantilla-productos.xlsx` con tres hojas:
   - **Productos**: acá se escriben los productos. La fila 1 tiene los títulos y **no se cambia**.
   - **Instrucciones**: qué va en cada columna.
   - **Categorías**: las categorías y subcategorías de hoy, para copiarlas sin errores de tipeo.

## Paso 2: completar la planilla

Las columnas de la hoja **Productos** van **en este orden** y con **este nombre**:

| Columna | Qué poner | ¿Obligatorio? |
|---|---|---|
| **A** Código de barras | El código del producto. | No, pero es la forma más segura de encontrarlo. |
| **B** Nombre | El nombre del producto. | Sí |
| **C** Categoría | El nombre de la categoría (de la hoja Categorías). | Sí |
| **D** Subcategoría | El nombre de la subcategoría. | Sí |
| **E** Unidad de venta | `Unidad` o `Kg`. | Sí, en productos nuevos |
| **F** IVA % | `0`, `2,5`, `5`, `10,5`, `21` o `27`. | Si está vacío, en un producto nuevo queda 21. |
| **G** Costo neto (sin IVA) | Lo que te cuesta sin IVA. | Si está vacío, en un producto nuevo queda 0. |
| **H** Precio de venta (con IVA) | El precio al público. | Sí, en productos nuevos |
| **I** Margen propio % | Solo lo carga el **dueño**. | No |
| **J** Stock mínimo | Desde cuánto se considera que hay que reponer. | No |
| **K** Unidades por bulto | Cuántas unidades trae el bulto del proveedor. | No |
| **L** Stock inicial | Cuánto hay al cargar el producto por primera vez. | No |

**Cómo escribir los números:**

- Con **coma** para los decimales: `1440,50`.
- **Sin puntos** de miles: `1440`, no `1.440`.
- Para kilos, hasta tres decimales: `0,350`.

**Para el código de barras:** si empieza con cero (por ejemplo, `0779...`), la columna A tiene que tener el formato **Texto**. Si no, Excel saca el cero y el código no se encuentra.

> [!WARNING]
> **Si una celda está vacía, el sistema no cambia ese dato.** Una celda vacía **nunca borra** un valor. Por ejemplo, si querés quitarle el código de barras a un producto o sacarle las unidades por bulto, eso se hace en la **ficha del producto**, no con la planilla.

## Paso 3: subir el archivo

1. Tocá **"Elegir planilla"** y elegí tu planilla (`.xlsx`, hasta 5 MB y hasta 5.000 productos). Si te equivocaste de archivo, tocá **"Elegir otra planilla"** y elegí la correcta.
2. El sistema lee la planilla y arma la **vista previa**. Esto puede tardar unos segundos.

> [!NOTE]
> Si los títulos de la fila 1 no son los de la plantilla (por ejemplo, cambiaste un nombre de columna), el sistema no lee nada y avisa que los títulos no coinciden. Descargá la plantilla de nuevo y pegá tus datos en ella.

## Paso 4: revisar la vista previa

Arriba se ve un resumen: cuántos se van a **crear**, cuántos se van a **cambiar**, cuántos quedan **sin cambios** y cuántas filas tienen **errores**.

Después, la lista de filas. Podés filtrar por **Todos**, **Nuevos**, **Cambian**, **Bajan de precio**, **Sin cambios**, **Con errores** y **Con avisos**.

### Qué pasa con un producto que ya existe

Si el código de barras (o el nombre, para productos sin código) ya está en el sistema, el producto **se actualiza**. Se cambia **todo lo que trae la planilla, menos el stock**:

- El **nombre**, la **categoría**, la **subcategoría**, la **unidad**, el **IVA**, el **costo**, el **precio**, el **mínimo** y las **unidades por bulto**.
- El **margen propio** solo lo puede cargar el dueño. Si lo carga el encargado, esa fila da error.
- **El stock no cambia nunca.** Si la planilla trae stock para un producto que ya existe, el sistema lo ignora y te avisa. Para corregir el stock, se usa un **ajuste** (guía 09).

Cada cambio de costo o de precio queda en el **historial de precios** del producto, con el origen **Importación**, quién lo hizo y cuándo (guía 07).

### Bajas de precio

Si la planilla **baja** el precio de un producto, la vista previa lo muestra **arriba de todo**: "N productos bajan de precio". Con el botón **"Ver cuáles"** (o el filtro **Bajan de precio**) los ves todos, con el precio de antes y el de ahora.

No pide una confirmación aparte. Pero si el precio nuevo queda **por debajo del costo**, el sistema pide confirmar la **venta a pérdida**, igual que en el resto del sistema (guía 07).

### Productos sin código de barras

Para los productos sin código (fiambres, pan, sueltos), el sistema busca por **nombre igual**, sin importar mayúsculas ni acentos. Así, `Pan de campo` y `pan de campo` son el mismo.

- Si encuentra **uno**, lo actualiza.
- Si encuentra **más de uno**, la fila da error: el sistema no sabe cuál es. Cambiale el nombre a uno de ellos desde su ficha, o cargá el cambio a mano.
- Si no encuentra **ninguno**, lo crea como producto nuevo.
- Si hay un producto **con código** que se llama igual, aparece un aviso: "se va a crear otro". Si en realidad es el mismo, escribí su código de barras en la fila.

### Categorías nuevas: el margen

Si la planilla trae una **categoría que no existe**, el sistema la crea. Para cada categoría nueva, la vista previa pide que escribas **el margen** (en %). Es obligatorio.

- Lo puede escribir el **encargado** o el **dueño**. Es el margen **inicial**.
- Después, **solo el dueño** puede cambiar el margen de una categoría (guía 08).
- Las subcategorías nuevas no piden margen: usan el de su categoría.

### Productos que no se importan

- **Desactivados:** si la planilla trae un producto que está desactivado, da error ("Está desactivado: reactivalo desde su ficha o sacá la fila"). **La importación no reactiva** nada: ni productos, ni categorías, ni subcategorías.
- **Repetidos en la planilla:** si un mismo producto aparece dos veces, **las dos filas** dan error. Dejá una sola.
- **"Varios":** el producto especial no se importa.

## Paso 5: importar

1. Si hay filas con error, leé el motivo en la columna de errores.
2. Si hay productos **a pérdida**, marcá la casilla **"Confirmo los precios por debajo del costo"**.
3. Escribí los márgenes de las categorías nuevas.
4. Tocá **"Importar N productos"**, donde N es la cantidad de productos que se van a importar. Si cambiaste de idea, tocá **"Cancelar"**: vuelve atrás sin importar nada.

Al terminar aparece el aviso **"Importación lista"**, con cuántos se crearon, cuántos se cambiaron y **qué filas no se importaron**. Desde ahí podés tocar **"Ver los productos"** o **"Importar otra planilla"**.

> [!NOTE]
> Si se corta el WiFi justo al confirmar, **no te preocupes**: no se va a importar dos veces. Volvé a tocar el botón (o a subir la planilla) y el sistema te muestra lo que ya se hizo.

## Filas con error: corregir y volver a importar

Las filas con error **no se importan**, pero **las demás sí**. Así no hace falta corregir todo antes de empezar.

1. Mirá la lista **Con errores** y leé cada motivo.
2. Corregí esas filas en el Excel.
3. Volvé a subir **la misma planilla completa**.

Lo que ya se importó aparece como **Sin cambios**, y no se duplica.

## Errores comunes

| Lo que pasó | Qué hacer |
|---|---|
| `1.440` o `1.440,50` (con puntos de miles) | Escribilo sin puntos: `1440` o `1440,50`. |
| El código de barras perdió el cero de adelante | Dale formato **Texto** a la columna A y escribilo de nuevo. |
| Una celda dice que no es un número válido (por ejemplo, un resultado de fórmula con muchos decimales) | Pegá el valor **como número**, sin fórmula. |
| Un producto "no se encuentra" y aparece como nuevo | Revisá el código, o que el nombre esté escrito igual que en el sistema. |
| Los títulos no coinciden | Descargá la plantilla de nuevo y no cambies la fila 1. |
| "Este producto se vende por unidad: usá números enteros" | Las unidades y el stock de esos productos son números enteros, sin coma. |
| "Solo el dueño puede cargar el margen propio" | Dejá la columna I vacía (lo carga el dueño). |

## Qué no cambia

- Las **ventas** que ya se hicieron no cambian.
- El **stock** de los productos que ya existen no cambia.
- Un producto **desactivado** sigue desactivado.

> [!TIP]
> Importá con el kiosco tranquilo, de preferencia fuera de hora pico. Mientras se importa, una venta de un producto que se está cambiando puede tener que esperar unos segundos.

## Quién puede hacerlo

**Encargado y dueño**, desde el local o desde afuera. El empleado no ve esta pantalla.
