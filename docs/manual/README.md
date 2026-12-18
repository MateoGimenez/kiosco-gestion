# Manual de uso del sistema del kiosco

Este manual explica, paso a paso, cómo usar el sistema. Está escrito para el personal del kiosco, sin conocimientos técnicos.

> [!NOTE]
> El manual crece con el sistema. Hoy cubre la **etapa 1** (entrar, contraseñas y usuarios), la **etapa 2** (productos, precios, categorías, stock y configuración), la **etapa 3** (abrir la caja, vender, cobrar, descuentos, anulaciones y medios de pago), la **etapa 4** (cerrar la caja, gastos, retiros y aportes, arqueo y diferencias), la **etapa 5** (proveedores, compras, fotos de la factura, anulación de compras, cuenta corriente y pedido sugerido), la **etapa 6** (aumentos masivos, precios después de una compra e historial de precios), la **etapa 7** (reportes y exportación a Excel), la **etapa 8** (importar productos desde Excel, copias de seguridad y auditoría) y la **etapa 9** (entrar desde afuera del local con el celular). La etapa 9 está en curso.
>
> **El acceso desde afuera está apagado en el kiosco.** Hasta que el dueño decida el plan de Tailscale, el sistema se usa solo desde el local. La guía 40 explica cómo sería el día que se active.
>
> **¿Vas a instalar el sistema en la PC del kiosco?** La instalación en Windows, las actualizaciones, la restauración de copias y el UPS están en [`docs/instalacion/`](../instalacion/README.md). Ese material es para quien instala, no para el personal.

## Guías

### Etapa 1: acceso y usuarios

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [01. Entrar al sistema](01-entrar-al-sistema.md) | Todos | Cómo entrar, qué significan los mensajes y el bloqueo por intentos fallidos. |
| [02. Elegir y cambiar tu contraseña](02-cambiar-contrasena.md) | Todos | La contraseña que te dieron es temporal: cómo elegir la tuya, y cómo cambiarla cuando quieras. |
| [03. Cambiar de usuario en el mostrador](03-cambiar-usuario.md) | Todos | Cómo pasar la PC del mostrador a otra persona. |
| [04. Usuarios](04-usuarios-dueno.md) | Dueño | Crear, editar, desactivar, reactivar y resetear contraseñas (menú **Sistema > Usuarios**). |
| [05. Si el dueño olvidó su contraseña](05-si-el-dueno-olvido-la-contrasena.md) | Dueño, con quien administre la PC | Cómo recuperar el acceso de dueño desde la PC del kiosco. |

### Etapa 2: productos y stock

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [06. Productos](06-productos.md) | Todos (el empleado sin costos) | Buscar con el lector o por nombre, ver la ficha, dar de alta, editar, desactivar y reactivar. |
| [07. Precios y costos](07-precios.md) | Encargado y dueño | Costo con o sin IVA, margen, precio sugerido, precio a mano, margen real, el aviso de venta a pérdida y el historial de precios. |
| [08. Categorías y subcategorías](08-categorias-y-subcategorias.md) | Encargado y dueño | Quién crea y quién cambia márgenes, y por qué no se desactiva una categoría con productos activos. |
| [09. Ajustar stock](09-ajustar-stock.md) | Encargado y dueño, desde el local | Los motivos del ajuste, cuándo suma o resta, la corrección por conteo y el historial. |
| [10. Para reponer y stock negativo](10-para-reponer-y-stock-negativo.md) | Encargado y dueño | Qué productos aparecen para reponer y cómo corregir el stock negativo. |
| [11. Configuración](11-configuracion.md) | Dueño | Nombre del negocio, redondeo de precios y hora de corte (la hora de corte, solo desde el local). Está en el menú **Sistema**. |
| [12. Cómo escribir números](12-escribir-numeros.md) | Todos | Coma para los decimales, punto para los miles, y qué números no se aceptan. |

### Etapa 3: ventas y caja

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [13. Abrir la caja](13-abrir-la-caja.md) | Todos (desde el local) | Turno, efectivo inicial, una sola caja para todo el kiosco y qué hacer si ya está abierta. |
| [14. Vender](14-vender.md) | Todos | Lector, buscar por nombre, productos por peso, "Varios" (F4), cambiar cantidad, quitar, vaciar y stock insuficiente. |
| [15. Atajos de teclado](15-atajos-de-teclado.md) | Todos | Tabla de F2, F3, F4, F8, F9, Supr, flechas, Enter, Esc y Ctrl+Enter. |
| [16. Cobrar](16-cobrar.md) | Todos | Efectivo, pago mixto, "Resto con", crédito y "Cobrá $ X en el posnet", vuelto, QR y transferencia, y "el total cambió". |
| [17. Descuentos](17-descuentos.md) | Encargado y dueño | Porcentaje o pesos, cómo sacarlo y que vale solo para la venta actual. |
| [18. Anular una venta](18-anular-una-venta.md) | Encargado y dueño (desde el local) | Motivo obligatorio, caja abierta, qué vuelve al stock y qué devolver por fuera. |
| [19. Medios de pago](19-medios-de-pago.md) | Dueño | Recargo del crédito, activar o desactivar y el orden de los medios. |

### Etapa 4: cierre de caja

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [20. Cerrar la caja](20-cerrar-la-caja.md) | Empleado (solo la caja que abrió), encargado y dueño | Contar el efectivo, la ayuda por billetes, la confirmación, qué ve cada uno al terminar y por qué no se ve el esperado. Carrito sin cobrar. |
| [21. Gastos, retiros y aportes](21-gastos-retiros-y-aportes.md) | Encargado y dueño, desde el local | Ingreso o salida, cada motivo y si suma o resta. Cómo corregir un error. |
| [22. Arqueo y diferencias](22-arqueo-y-diferencias.md) | Encargado y dueño | La cuenta del esperado, el resumen por medio de pago, la diferencia de apertura, las notas y la lista de cajas con filtros. |
| [23. Caja de un día anterior abierta](23-caja-de-un-dia-anterior.md) | Todos (la cierra quien la abrió, el encargado o el dueño) | Qué significa el aviso, quién puede cerrarla y por qué hay que cerrarla antes de abrir la del día. |

### Etapa 5: proveedores y compras

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [24. Proveedores](24-proveedores.md) | Encargado y dueño | Dar de alta y editar, cómo escribir el teléfono para WhatsApp, el CUIT, desactivar y reactivar, y asignar el proveedor habitual (desde el proveedor o desde el producto). |
| [25. Cargar una compra](25-cargar-una-compra.md) | Encargado y dueño | Comprobante y fecha, líneas por unidad o por bulto, IVA, otros cargos, "Pagar ahora", qué pasa con el stock y el costo, y los avisos. |
| [26. Fotos de la factura](26-fotos-de-la-factura.md) | Encargado y dueño | Sacar la foto con el celular o elegir un archivo, tipos y tamaño, ver, descargar los PDF y borrar. |
| [27. Anular una compra](27-anular-una-compra.md) | Encargado y dueño | Motivo obligatorio, qué vuelve (stock y deuda) y qué no (costos y pagos). Cómo registrar la devolución de la plata si el proveedor la devuelve. |
| [28. Cuenta corriente y pagos](28-cuenta-corriente-y-pagos.md) | Encargado y dueño (saldo inicial y correcciones, solo dueño) | Leer la cuenta, los cuatro orígenes de un pago, el efectivo de la caja, pagar de más, la devolución del proveedor, el saldo inicial y las correcciones. |
| [29. Pedido sugerido](29-pedido-sugerido.md) | Encargado y dueño | Qué productos aparecen, cuánto se sugiere, cómo editarlo, "Copiar" y "Abrir WhatsApp". |

### Etapa 6: precios

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [30. Aumentos masivos](30-aumentos-masivos.md) | Encargado y dueño (desde el local o desde afuera) | Aumentar por proveedor o por categoría, sobre costo o sobre precio, la vista previa, destildar productos, "Queda igual", venta a pérdida, tope de 100 % y "Aumentos anteriores". |
| [31. Precios después de una compra](31-precios-despues-de-una-compra.md) | Encargado y dueño (desde el local o desde afuera) | El aviso al guardar la compra, usar el sugerido, otro precio o dejar igual, y decidir después desde el detalle de la compra. |

### Etapa 7: reportes y Excel

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [32. Reportes: cómo funcionan](32-reportes.md) | Encargado y dueño (ganancia y stock valorizado, solo dueño) | Qué reporte muestra qué, quién lo ve, filtros de fechas, el día de trabajo con la hora de corte, y las reglas comunes (anuladas, recargo, "Varios"). |
| [33. Ventas, más vendidos y sin movimiento](33-ventas-mas-vendidos-y-sin-movimiento.md) | Encargado y dueño | Las tarjetas de ventas, las secciones por día, turno, caja y medio de pago, el orden de "Más vendidos" y la lista "Sin movimiento". |
| [34. Caja, proveedores y "Varios"](34-caja-proveedores-y-varios.md) | Encargado y dueño | Diferencias de caja (la diferencia es de quien abrió la caja), deuda con proveedores a una fecha ("Saldos al") y el resumen de "Varios" por vendedor. |
| [35. Ganancia y stock valorizado](35-ganancia-y-stock-valorizado.md) | Solo dueño | Cómo se calcula la ganancia sobre el neto con el costo del momento de la venta, y el stock valorizado a costo neto con los negativos aparte. |
| [36. Exportar a Excel](36-exportar-a-excel.md) | Encargado y dueño (cada uno, lo que puede ver) | Qué trae el archivo, nombres, formato de números, que no tiene fórmulas, los límites y qué hacer si otro está exportando. |

### Etapa 8: importación, copias y auditoría

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [37. Importar productos desde Excel](37-importar-productos-desde-excel.md) | Encargado y dueño | La plantilla, las columnas, qué cambia en un producto que ya existe (todo menos el stock), las bajas de precio, productos sin código, el margen de las categorías nuevas y las filas con error. |
| [38. Copias de seguridad](38-copias-de-seguridad.md) | Encargado y dueño (el empleado ve solo el resultado del cierre) | Cuándo se hacen, dónde quedan (cifradas), cuánto se guardan, la clave en uso, la prueba mensual y qué significa cada aviso. Está en el menú **Sistema > Copias**. |
| [39. Auditoría](39-auditoria.md) | Solo dueño | Filtros por fechas, persona, tipo de acción y puerta, y cómo buscar un registro como "venta 1532". Está en el menú **Sistema > Auditoría**. |

### Etapa 9: acceso desde afuera (apagado hasta que el dueño decida)

| Guía | Para quién | Qué resuelve |
|---|---|---|
| [40. Entrar desde afuera del local (con el celular)](40-acceso-desde-afuera.md) | Dueño y encargado | Instalar Tailscale en el celular, entrar con tu cuenta, abrir la dirección del kiosco, qué se puede y qué no desde afuera, qué pasa si se corta internet y los mensajes que vas a ver. |
| [41. Si se pierde o te roban el celular](41-si-se-pierde-un-celular.md) | Dueño (y el encargado, para su celular) | Qué hacer enseguida: sacar el celular de Tailscale y cerrar la cuenta, revisar la consola y la auditoría, cortar las sesiones del sistema y cambiar la clave del WiFi. |

### Para quien instala

No es para el personal. Está en [`docs/instalacion/`](../instalacion/README.md): instalación en Windows, actualizar el sistema, restaurar una copia, `owner:reset` en la PC, UPS y corte de luz, y la lista de datos a pedir al cliente.

## Roles

| Rol | Qué puede hacer |
|---|---|
| **Dueño** | Todo lo que hace el sistema, incluida la gestión de usuarios, los márgenes, los reportes de **Ganancia** y **Stock valorizado**, y el menú **Sistema**: **Copias**, **Auditoría** (guía 39), **Usuarios** (guía 04) y **Configuración** (guía 11). |
| **Encargado** | Entrar, cambiar su contraseña y cambiar de usuario. Cargar y editar productos, cambiar costos y precios, hacer aumentos masivos y elegir los precios después de una compra, crear categorías (con margen inicial), ajustar stock y ver **Para reponer**. Ver los reportes de ventas, más vendidos, sin movimiento, diferencias de caja, deuda con proveedores y ventas de "Varios", y bajarlos a Excel. Vender, aplicar descuentos, ver la lista de **Ventas** y anular (desde el local). Ver el menú **Caja** (arqueo, lista de cajas), registrar gastos, retiros y aportes (desde el local), cerrar cajas y agregar notas. Dar de alta y editar **Proveedores**, cargar y anular **Compras**, adjuntar fotos de facturas, registrar pagos y devoluciones de proveedores y armar el pedido sugerido. No cambia márgenes ni ve **Usuarios** ni **Configuración** (menú **Sistema**). No carga el saldo inicial de un proveedor ni corrige cuentas. Importar productos desde Excel (guía 37) y ver el estado de las copias de seguridad (guía 38, menú **Sistema > Copias**). |
| **Empleado** | Entrar, cambiar su contraseña y cambiar de usuario. Buscar y ver productos, sin costos. Abrir la caja y vender (con cobro y sin descuentos). Cerrar la caja que abrió él. No ve el menú **Sistema**, ni **Ventas**, ni **Caja**, ni **Proveedores** y **Compras**, ni **Reportes**. Solo entra desde el local. |

Los permisos de reportes están explicados en las guías 32 a 36. Los de importación, copias y auditoría, en las guías 37 a 39. El servidor es el que controla los permisos de verdad: esconder un botón no alcanza.

## Antes de empezar

- Necesitás tu **usuario** y tu **contraseña**. Los da el dueño.
- El usuario se escribe con letras sin acento, números, punto, guion o guion bajo (por ejemplo, `juan.p`). Da igual si escribís en mayúsculas: el sistema lo guarda en minúsculas.
- Si no tenés usuario, pedíselo al dueño.

> [!NOTE]
> Para quien prueba el sistema en desarrollo: la pantalla de entrada se abre en <http://localhost:5173>. La dirección definitiva de la PC del kiosco se define en la instalación (etapa 8).
