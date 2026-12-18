# 39. Auditoría

Para: **solo el dueño**. La pantalla **Auditoría** no aparece en el menú de los demás, y si alguien entra con el enlace directo, ve el aviso de que no tiene permiso.

La **auditoría** es el registro de lo que pasó en el sistema: quién hizo cada cosa, cuándo, desde dónde y qué cambió. Sirve para saber, por ejemplo, quién anuló la venta 1532 o quién cambió un precio.

> [!NOTE]
> Esta guía describe la pantalla **Auditoría**, que está en el menú **Sistema**. Los nombres de los filtros son los que se ven en la pantalla.

> [!IMPORTANT]
> **Nadie puede editar ni borrar un registro**, ni siquiera el dueño. La auditoría es de solo lectura. Mirarla **no** queda registrado.

## Qué se ve en la lista

Cada fila tiene:

- **Fecha y hora**.
- **Persona**: quién hizo la acción. Puede aparecer un usuario que ya fue desactivado (queda marcado como "desactivado"). Si la acción se hizo desde la consola de la PC (por ejemplo, con el comando del técnico), aparece "Consola de la PC".
- **Acción**: qué se hizo, en palabras (por ejemplo, "Anulación de venta").
- **Registro**: sobre qué cosa (una venta, una compra, un producto...). Si hay una pantalla para ese registro, aparece un enlace.
- **Puerta**: desde dónde se hizo (ver abajo).
- **IP**: la dirección de la PC o del dispositivo. Es informativa.

La lista se ve de a **50 registros** por página. Lo más nuevo aparece primero.

Los **accesos rechazados** (intentos de entrar que no se permitieron, o contraseñas mal escritas) aparecen **resaltados**.

### Puerta

- **Local**: desde la PC del mostrador o desde una tablet en el WiFi del local.
- **Remota**: desde afuera del local (cuando esté activada esa opción).
- **Consola**: algo que se hizo desde la PC misma, con el comando del técnico, por ejemplo para cambiar la clave del dueño. Estos registros aparecen en **Persona** como "Consola de la PC".

## Filtros

Todos los filtros van **juntos arriba** y se pueden combinar.

| Filtro | Qué hace |
|---|---|
| **Desde / Hasta** | Las fechas. Por defecto, los **últimos 7 días**. Como máximo se puede pedir **366 días**. Dos atajos: **Últimos 7 días** y **Todas las fechas**. |
| **Persona** | Solo los registros de una persona. "Todas" para ver a todos. |
| **Tipo de acción** | Una acción, del desplegable, agrupada por tema: Ventas, Caja, Stock, Precios, Compras, Proveedores, Usuarios y accesos, Configuración, Reportes e importaciones. "Todas" para ver todas. |
| **Puerta** | Todas, Local, Remota o Consola. |
| **Buscar un registro** | Un tipo (Venta, Compra, Producto, Caja, Proveedor, Usuario, Categoría, Subcategoría o Aumento de precios) y un número. |

Botón **Limpiar filtros**: vuelve a los últimos 7 días y quita los demás filtros. Para buscar un registro, el botón es **Buscar** (debajo de **Número**).

Si no hay registros con esos filtros, dice "No hay registros con estos filtros".

Los filtros quedan en la dirección de la pantalla: si volvés atrás o recargás, siguen puestos.

## Cómo buscar "venta 1532"

Es la forma de ver **todo el historial** de una venta (quién la hizo, quién la anuló y cuándo).

1. Entrá al menú **Sistema** y elegí **Auditoría**.
2. En **Buscar un registro**, elegí **Venta**.
3. En **Número**, escribí **1532** (solo dígitos).
4. Tocá **Buscar**.

Al buscar un registro, las fechas pasan a **"Todas las fechas"**, así que aparece el historial completo, aunque sea de hace meses. Arriba de la tabla dice **"Historial de la venta 1532"**. Podés volver a poner fechas si querés.

> [!TIP]
> Buscá **1532** y no "15320": la búsqueda es exacta. Si la venta 1532 no tiene registros, la lista aparece vacía.

## Cómo ver el detalle

Tocá una fila para ver el **detalle**:

- Si se cambió algo, se muestra como **"Campo: antes → después"**. Los importes se ven con el formato de pesos (por ejemplo, `$ 1.450,00`).
- Para las cosas que no son importes, se ve una lista de "campo y valor".
- Abajo hay **"ver datos técnicos"**, plegado. Para la mayoría de los casos no hace falta.

Para volver a la lista, tocá **← Volver a Auditoría**.

El sistema **nunca muestra contraseñas, claves ni tokens**. Si alguien escribió una contraseña en el usuario por error, aparece como "usuario inexistente", no con el texto que escribió.

## Accesos desde afuera (Puerta Remota)

> [!NOTE]
> Esta parte solo tiene registros si el acceso desde afuera está activado (guía 40). Mientras esté apagado, no vas a ver filas de **Remota**.

Cuando alguien entra desde afuera, la fila tiene **Puerta: Remota**. Las acciones que más se ven son:

- **Ingreso fallido**: una contraseña mal escrita.
- **Ingreso bloqueado por intentos**: hubo 5 intentos fallidos en 15 minutos. Ese bloqueo es **solo** para la puerta remota: en el local se puede seguir entrando.
- **Acceso rechazado**: alguien intentó hacer algo que solo se hace en el local (vender, abrir la caja, ajustar stock, crear un usuario, resetear una contraseña). Aparece resaltado.

Para saber de **dónde** vino:

- **IP que empieza con `100.`**: es la dirección de Tailscale del celular. Es la misma que aparece en la consola de Tailscale, en **Machines**.
- **IP `127.0.0.1`**: vino de **la propia PC del kiosco**, no de un celular.

> [!WARNING]
> **La IP `100.` y el usuario de Tailscale que muestra la auditoría son datos informativos, no prueba.** Un programa que corra en la propia PC del kiosco puede mandar una IP o un usuario inventados. Por eso **no alcanzan por sí solos para culpar a alguien**. Lo que sí es seguro: si la fila tiene IP `127.0.0.1` y **no** tiene usuario de Tailscale, vino de la PC. Si no reconocés un acceso, seguí la [guía 41](41-si-se-pierde-un-celular.md) y avisá al técnico.

> [!IMPORTANT]
> **Un "Ingreso fallido" de la Puerta Remota con IP `127.0.0.1`, y sin usuario de Tailscale en los datos técnicos, vino de la propia PC del kiosco, no de un celular.** Puede ser un programa de la PC que intentó entrar. Esto puede bloquear por 15 minutos el ingreso remoto del dueño o del encargado, pero no les da ningún permiso, y en el local siguen entrando. Si no sabés por qué pasó, avisá al técnico. (comprobar en la PC)

El usuario de Tailscale que hizo el pedido aparece en **"ver datos técnicos"**, en el detalle del registro, para los ingresos y los accesos rechazados desde afuera. (comprobar en la PC)

## Ejemplos

**¿Quién anuló la venta 1532?**
Buscá el registro **Venta** con número **1532** y mirá las filas de **"Anulación de venta"**.

**¿Qué cambió alguien en los precios esta semana?**
Fechas: la semana. Tipo de acción: **Precios** (o "Importación de productos", si fue desde Excel).

**¿Hubo intentos de entrar que no fueron del dueño?**
Fechas: las que querés. Tipo de acción: **Usuarios y accesos**. Los rechazados aparecen resaltados.

**¿Qué hizo Ana el martes?**
Fecha: el martes (Desde y Hasta el mismo día). Persona: Ana.

## Cuidado con las fechas

- Las fechas son **días calendario** de Buenos Aires. Un registro de la 1:30 de la madrugada cae en **ese** día, aunque para el reporte sea el día de trabajo anterior.
- "Desde" y "Hasta" van juntos: si ponés uno, hay que poner el otro. "Hasta" no puede ser anterior a "Desde".
