# Relevamiento del negocio (Fase 2)

Respuestas del dueño del proyecto, ronda por ronda. Es la fuente para `docs/requisitos.md`.
Lo marcado como **A confirmar** todavía no es una regla firme.

## Ronda 1: Ventas / punto de venta

| Tema | Decisión |
|---|---|
| Código de barras | Sí: lector USB (funciona como teclado) **y** búsqueda por nombre para productos sin código. Hoy no hay un lector físico para probar, así que se prueba tipeando el código. |
| Medios de pago | Efectivo, transferencia, QR (Mercado Pago), tarjeta de débito y tarjeta de crédito (con el posnet de Mercado Pago). |
| Pago mixto | Sí: una venta puede pagarse con más de un medio. |
| Recargos | Solo crédito, aproximadamente 10%. Débito sin recargo. El porcentaje debe ser configurable por medio de pago (sin tocar código). |
| Mercado Pago | Solo se registra el medio de pago; sin integración con la API de Mercado Pago (posible mejora futura). |
| Descuentos | Descuento manual en la venta, solo para usuarios con permiso. Sin promos automáticas por ahora. |
| Ticket | No se imprime; solo queda registrada la venta. |
| Anulaciones | Se anula la venta completa; solo dueño o encargado. Sin devoluciones parciales. |

## Ronda 2: Stock

| Tema | Decisión |
|---|---|
| Unidad de venta | Por unidad y algunos productos por peso (kg). |
| Stock mínimo | Sí: mínimo por producto, alerta y lista de "para reponer". |
| Vencimientos | No se controlan. |
| Venta sin stock | Se permite: el sistema avisa y el stock queda negativo para corregir después. |
| Categorías | Una categoría por producto (lista editable), con filtros más finos dentro de cada una (ej.: Bebidas → gaseosas, jugos, aguas). Cada producto tiene **una categoría y una subcategoría fija** (ej.: Coca-Cola → Bebidas → Gaseosas). |

## Ronda 3: Proveedores y compras

| Tema | Decisión |
|---|---|
| Datos del proveedor | Nombre, teléfono/WhatsApp, email, CUIT (opcional), días de visita y notas. |
| Pedidos | Sí: pedido sugerido por proveedor con lo que está bajo el mínimo; se ajusta y se copia o envía por WhatsApp. |
| Cuenta corriente | Sí: deuda, pagos y saldo con cada proveedor. |
| Carga de compras | Carga **manual** (proveedor, productos, cantidad, costo): al guardar suma stock y actualiza costos. Se puede **adjuntar la foto o el archivo** de la factura/remito y queda guardada con la compra. Sin lectura automática por ahora (posible mejora futura). |
| Cambio de costo | El sistema avisa y sugiere el nuevo precio de venta; el usuario lo confirma. |

## Ronda 4: Precios y caja

| Tema | Decisión |
|---|---|
| Margen | Margen % sobre el costo (costo $1.000 + 40% = $1.400). Cada producto puede tener su margen; si no tiene, usa el de su categoría. |
| Aumentos masivos | Por porcentaje, tanto por proveedor como por categoría. |
| Redondeo | Sí, a $10 (ej.: $1.437 → $1.440). Configurable. |
| Caja | Por turno: cada empleado abre su caja con efectivo inicial y la cierra al irse. |
| Arqueo | Cierre a ciegas: el empleado carga lo contado sin ver lo esperado; la diferencia la ven dueño o encargado. |
| Movimientos de caja | Sí: ingresos y egresos de efectivo (pago a proveedor, retiro del dueño, gastos) con motivo y usuario. |

## Ronda 5: Clientes/fiado y usuarios/roles

| Tema | Decisión |
|---|---|
| Fiado | **No se fía.** No hay cuenta corriente de clientes ni registro de clientes. |
| Acceso | Cada persona con su usuario y contraseña. |

### Permisos por rol (aprobados)

| Acción | Empleado | Encargado | Dueño |
|---|:---:|:---:|:---:|
| Vender, abrir y cerrar su caja | ✅ | ✅ | ✅ |
| Aplicar descuento manual | ❌ | ✅ | ✅ |
| Anular una venta | ❌ | ✅ | ✅ |
| Ver la diferencia del arqueo | ❌ | ✅ | ✅ |
| Registrar salidas de caja (gastos, pagos a proveedor) | ❌ | ✅ | ✅ |
| Cargar compras y ajustar stock (roturas, faltantes) | ❌ | ✅ | ✅ |
| Cambiar precios y hacer aumentos masivos | ❌ | ✅ | ✅ |
| Proveedores, pedidos y pagos a proveedores | ❌ | ✅ | ✅ |
| Ver reportes de ventas | ❌ | ✅ | ✅ |
| Ver costos, ganancia y stock valorizado | ❌ | ❌ | ✅ |
| Usuarios y configuración (recargos, márgenes, redondeo) | ❌ | ❌ | ✅ |

## Ronda 6: Reportes y otros

| Tema | Decisión |
|---|---|
| Reportes | Todos: ventas por día/turno/medio de pago; más vendidos y sin movimiento; ganancia por período y categoría (solo dueño); stock valorizado (solo dueño); diferencias de caja por turno y empleado; deuda con proveedores. Con filtro de fechas. |
| Exportar | Sí, a Excel. |
| Facturación ARCA | No en la primera versión, pero **sí en el futuro**: el diseño debe dejarlo preparado. |
| Sin internet | El sistema corre en la PC del kiosco (servidor local). Tablets o celulares se conectan por el WiFi del local. Se puede vender sin internet. Copias de seguridad automáticas. |
| Sucursales | Una. |
| Dispositivos | PC en el mostrador (para vender). El dueño también entra desde el celular, **dentro del local y desde afuera** (casa, calle), con un acceso remoto seguro (tipo Tailscale o Cloudflare Tunnel) hacia la PC del local. Se implementa como etapa aparte, al final. Si se corta internet en el local, se sigue vendiendo; solo se pierde el acceso remoto mientras dure el corte. |

## Ronda 7: Preguntas abiertas del arquitecto (ver sección 7 de `requisitos.md`)

| Pregunta | Decisión |
|---|---|
| PA-02 Cajas abiertas | Una sola en todo el kiosco; cualquier usuario vende en ella y queda registrado quién. |
| PA-03 Costos para el encargado | Los ve solo en las pantallas de compras y precios. |
| PA-04 Proveedores por producto | Uno habitual (se puede ampliar más adelante). |
| PA-07 Deuda con proveedor | Toda compra suma deuda; en el mismo paso se puede marcar "pagar ahora". |
| PA-13 Condición fiscal | Probablemente responsable inscripto. **A confirmar con el cliente** (el sistema es para un cliente). Se guarda el IVA de cada producto como campo opcional (21% por defecto); en la v1 no cambia ningún cálculo. |
| PA-01 Acceso remoto | Con **Tailscale**. Entran desde afuera **dueño y encargado**. Desde afuera pueden hacer todo **menos vender y manejar la caja**. |
| PA-05 Costo al comprar | Queda el último costo pagado. |
| PA-06 Cantidades en compras | Se puede cargar **por unidad o por bulto**, eligiendo en cada línea. Las "unidades por bulto" se pueden cambiar en cada compra (el producto puede tener un valor sugerido). |
| PA-08 Origen del pago a proveedor | Efectivo de la caja, efectivo de afuera de la caja, transferencia u otro. Solo el efectivo de la caja afecta el arqueo. |
| PA-09 Productos por peso | El peso se escribe a mano al vender (ej.: 0,350 kg). |
| PA-10 Producto no cargado | Se vende como "Varios" con precio escrito a mano; queda registrado para revisar en reportes. |
| PA-11 Códigos de barras | Uno por producto. |
| PA-12 Recargo de crédito | Un único % configurable (sin cuotas). |
| PA-14 Recargo y descuento | El recargo se calcula **antes** del descuento y **solo sobre la parte pagada con crédito**. |
| PA-15 Descuento manual | Sobre el total de la venta, en $ o %, con motivo opcional. |
| PA-16 Autorizar permisos | El encargado o el dueño lo hacen desde su propia sesión (sin autorización con contraseña en la pantalla del empleado). |
| PA-17 Anular venta de turno cerrado | Se permite; la devolución sale de la caja abierta en ese momento. La caja vieja no cambia. |
| PA-18 Ventas en espera | No: el carrito queda solo en pantalla y no se puede cerrar la caja con un carrito sin cobrar. |
| PA-19 Redondeo de precios | Siempre hacia arriba, a $10. |
| PA-20 Centavos en el cobro | Se redondea al peso entero. |
| PA-21 Precio cambiado a mano | El margen guardado queda igual; el sistema muestra el "margen real" que da ese precio. |
| PA-23 Aumentos masivos | En cada aumento se elige si se aplica sobre el costo o sobre el precio, con vista previa antes de confirmar. **Solo aumentos** (no bajas masivas). |
| PA-24 Impuestos en compras | Se carga el costo final por unidad, con todo incluido (IVA y percepciones). |
| PA-22 Margen por subcategoría | Sí. El margen se busca en este orden: producto → subcategoría → categoría. |
| PA-25 Compra mal cargada | Se anula (revierte stock y deuda) y se carga de nuevo. No se edita. |
| PA-26 Pedido sugerido | Sugiere lo que falta para llegar al mínimo (stock ≤ mínimo); la cantidad se puede cambiar. |
| PA-28 Cierre a ciegas | El empleado cuenta solo el efectivo. |
| PA-27 Motivos de ajuste de stock | Rotura, faltante (robo o pérdida), corrección por conteo, carga inicial, consumo propio, otro. |
| PA-29 Ingresos y salidas de caja | Los registran encargado y dueño. Motivos: pago a proveedor, retiro del dueño, gasto, aporte de cambio, devolución por anulación, otro. |
| PA-30 Detalles de la caja | El efectivo inicial lo escribe el empleado al abrir. Las diferencias del arqueo solo se informan. Un cierre hecho no se corrige; solo se le agrega una nota. |
| PA-31 Recargo en reportes | El recargo de crédito se muestra aparte, no se suma a la ganancia. |
| PA-33 Categorías | Las crean y editan encargado y dueño; el margen de categoría y subcategoría solo lo cambia el dueño. |

### Resto de preguntas: se aceptan las recomendaciones del arquitecto

| Pregunta | Decisión |
|---|---|
| PA-32 "Día" en reportes | Día calendario (zona horaria de Buenos Aires). **A confirmar con el cliente** si el kiosco cierra después de medianoche. |
| PA-34 "Sin movimiento" | Productos sin ventas en el rango del filtro de fechas, sin configuración extra. |
| PA-35 Backups | Automáticos, diarios y al cerrar cada caja, guardando 30 copias e incluyendo los adjuntos. Copia en la nube (y en pendrive si se puede). **A confirmar:** qué servicio de nube. |
| PA-36 PC del kiosco | **A confirmar con el cliente:** sistema operativo, RAM, si tiene UPS y si queda prendida. En Windows conviene PostgreSQL instalado directo (sin Docker). |
| PA-37 Usuarios | Contraseña olvidada: la resetea el dueño. Si el dueño olvida la suya: procedimiento documentado en la PC del kiosco. Puede haber más de un dueño. La sesión dura hasta 12 h, con botón visible de "cambiar usuario". |
| PA-38 Carga inicial de productos | Importación desde Excel (además de la carga manual). |
| PA-39 HTTPS dentro del local | Lo decide `seguridad` antes de la etapa de login. Regla fija: la venta en la PC del mostrador nunca puede depender de internet. |

### Respuestas del cliente (a confirmar → confirmado)

| Pregunta | Decisión |
|---|---|
| PA-13 Condición fiscal | **Responsable inscripto.** Se guarda el IVA por producto. En las compras se carga **costo neto + IVA** y el sistema calcula el costo final (reemplaza la decisión de PA-24). La ganancia se calcula sobre el neto. |
| PA-32 "Día" en reportes | El kiosco tiene tres turnos (mañana, tarde y noche) y el de noche **pasa la medianoche**, así que los reportes usan "día de trabajo" y no día calendario. **Hora de corte configurable** (ej.: 06:00; lo vendido antes cuenta para el día anterior). Cada caja lleva su **nombre de turno** (Mañana / Tarde / Noche) para los reportes por turno. |
| PA-35 Backups en la nube | **Google Drive.** El sistema guarda los backups en una carpeta local que sincroniza la app de Google Drive para escritorio (sin integrar la API de Google ni guardar claves). |
| PA-36 PC del kiosco | **Windows, 8 GB de RAM.** PostgreSQL instalado directo en Windows (sin Docker) en producción. **No tiene UPS** (recomendación: sugerir una al cliente). **La PC se apaga cuando el kiosco cierra.** Por eso el backup no puede depender de un horario nocturno: se hace al cerrar cada caja (y al iniciar el sistema si el último backup es viejo). Con el kiosco cerrado no hay acceso remoto. |

## Etapa 1: decisiones de acceso local/remoto (para el ADR 003)

| Tema | Decisión |
|---|---|
| Bloqueos extra desde afuera | Además de vender y manejar la caja, desde afuera **no se pueden crear usuarios ni resetear contraseñas**. Configuración, aumentos masivos e importación de Excel **sí** se permiten desde afuera. |
| Sesión remota | Dura **4 h** (la local, 12 h). |
| Notas en cierres de caja | Se pueden agregar desde afuera (no mueven plata). |
| WiFi para clientes | **No hay.** El WiFi del local es solo para el personal. |
| Node | Se pasa a **Node 24 LTS** ahora (Node 22 deja de tener parches en abril de 2027). |

## Etapa 1: usuarios y contraseñas (H-19 a H-22)

| Tema | Decisión |
|---|---|
| H-19 Último dueño | El último dueño activo no se puede desactivar ni bajar de rol. |
| H-20 Cambios desde afuera | Desde afuera no se puede subir de rol ni reactivar usuarios (además de no crear ni resetear contraseñas). |
| H-21 Contraseña propia | Cada usuario puede cambiar su propia contraseña, y está obligado a cambiarla al entrar después de que el dueño se la crea o la resetea. |
| H-22 Largo mínimo | 8 caracteres. |
| Auto-reseteo del dueño | El dueño **no** puede resetear su propia contraseña desde "Usuarios": tiene que usar "Cambiar mi contraseña", que pide la actual. (Para recuperarla si la olvidó sigue existiendo `owner:reset` en la PC.) |

## Etapa 2: productos y stock (H-23 a H-32)

Se aceptan todas las recomendaciones del arquitecto (ver `requisitos.md` 7.6):
- Categoría creada por el encargado: él pone el margen solo al crearla; después solo el dueño lo cambia.
- Costo a mano: encargado y dueño; se usa el IVA del producto.
- Se reactivan productos, categorías y subcategorías (encargado y dueño).
- No se desactiva una categoría con productos activos.
- Ajuste por conteo: se escribe la cantidad contada. Rotura, faltante y consumo propio restan; carga inicial suma; conteo y otro, los dos.
- "Para reponer" incluye productos con mínimo 0 y stock 0 o negativo.
- Se puede desactivar un producto con stock y ajustar uno desactivado.
- De "Varios" se editan nombre e IVA.
- El empleado ve lista y ficha de productos sin costos; historial de stock y stock negativo, solo encargado y dueño.

## Etapa 2: cierre (decisiones del dueño, 2026-11-25)

| Tema | Decisión |
|---|---|
| Nombres de producto | Se pueden repetir; lo único que es único es el código de barras. |
| Precio por debajo del costo | Se permite, pero el sistema avisa "estás vendiendo a pérdida" y pide confirmación explícita (encargado y dueño). |
| Margen del encargado vía categoría nueva | Se acepta: el aviso de venta a pérdida funciona como resguardo. |
| Desde afuera (Tailscale) | Se bloquean el **ajuste de stock** y el cambio de la **hora de corte**. El resto de la configuración sí se puede cambiar desde afuera. |

## Etapa 3: ventas (H-33 a H-44)

Se aceptan todas las recomendaciones del arquitecto (ver `requisitos.md` 7.7): si cambió un precio con el carrito armado se frena y se confirma; un producto desactivado no se vende; no hay líneas de $0; vuelto del efectivo también en pago mixto; QR y transferencia no exceden el total; el efectivo no se puede desactivar; se puede repetir un medio de pago; el empleado ve solo la venta que acaba de cobrar; anular requiere caja abierta y no tiene límite de antigüedad; solo límites técnicos de líneas y pagos; turno libre al abrir.

## Etapa 4: caja (H-45 a H-53)

Se aceptan todas las recomendaciones del arquitecto (ver `requisitos.md` 7.8): diferencia sin límite (la pantalla confirma el monto); el empleado ve solo "cerrada" y lo que contó; no hay movimientos sin caja abierta; la nota no es obligatoria; una caja vieja abierta solo genera aviso; se puede cerrar contando $0; el aporte de cambio va dentro del efectivo inicial y al abrir se muestra lo contado en el cierre anterior; encargado y dueño ven el esperado de la caja abierta; una salida puede dejar el esperado negativo.

## Etapa 4: cierre (decisiones del dueño, 2026-11-26)

| Tema | Decisión |
|---|---|
| Deducción del esperado | Se acepta que un empleado que atendió solo pueda calcular el esperado con lo que ve; no se puede evitar técnicamente. |
| Faltante al abrir | El sistema **marca la apertura** cuando el efectivo inicial no coincide con lo contado en el cierre anterior; encargado y dueño lo ven resaltado en el arqueo y en la lista de cajas. |
| Referencia del cierre anterior | El empleado **no** ve lo contado en el cierre anterior al abrir; solo encargado y dueño (aclara H-51 c). |

## Etapa 5: proveedores y compras (H-54 a H-64)

Se aceptan todas las recomendaciones del arquitecto (ver `requisitos.md` 7.9): se pueden borrar adjuntos (encargado y dueño, con auditoría); se puede anular una compra pagada; un pago puede superar la deuda con confirmación; no se compra un producto desactivado; CUIT repetido con confirmación; un proveedor con saldo se puede desactivar; se pueden comprar productos de otro proveedor habitual; fecha de comprobante pasada, nunca futura; saldo inicial solo el dueño; línea de costo $0 sin pisar el costo; el mismo producto en dos líneas deja el costo de la última.

## Etapa 5: cierre (decisiones del dueño, 2026-11-27)

| Tema | Decisión |
|---|---|
| H-65 Devolución de plata del proveedor | Cuando el proveedor le devuelve plata al kiosco después de anular una compra que ya estaba pagada, se registra **un movimiento "Devolución del proveedor"** que, en un solo paso, **suma a la caja y baja el saldo a favor del kiosco** en la cuenta corriente. Se descartaron: registrarlo en dos pasos a mano (ajuste + ingreso "Otro" en la caja) y no registrarlo. |
| H-66 Fotos en una compra anulada | Se pueden **agregar y borrar**: son documentación (por ejemplo, la nota de crédito del proveedor). Ya funcionaba así. |
| H-67 Por dónde entra la devolución | Por los **mismos 4 caminos que un pago**: efectivo que entra a la caja, efectivo que no va a la caja, transferencia u otro. **Solo el efectivo que entra a la caja toca la caja** (solo desde el local, con la caja abierta y con fecha de hoy); los otros solo bajan el saldo a favor, se pueden cargar desde afuera y con una fecha pasada. |
| H-68 Devolución mayor que el saldo a favor | **Se puede, con confirmación**: el sistema avisa y muestra el saldo que quedaría (como un pago mayor que la deuda). |
| H-69 Vínculo con la compra | La devolución es **suelta**, sin vínculo con la compra anulada; la compra se menciona en la descripción. |
| H-70 Quién la registra | **Encargado y dueño**, también con el proveedor desactivado. |
| H-71 Cómo se corrige un error | **No se anula ni se edita** (como los pagos): el dueño carga un ajuste en la cuenta corriente y, si entró efectivo a la caja, se registra una salida "Otro" en la caja abierta. |

En H-67 a H-71 se aceptaron todas las recomendaciones del arquitecto (`requisitos.md` 7.9, `docs/api/proveedores.md` 16).

## Etapa 6: precios (decisiones del dueño, 2026-11-27)

| Tema | Decisión |
|---|---|
| H-72 Aumento sobre costo con precio puesto a mano | En un aumento **sobre el costo**, el precio cambia **solo si el calculado (con el margen y el redondeo) es más alto** que el actual; si no, el precio **queda igual**. El costo sube igual. Se descartaron: que el precio pase siempre al calculado aunque baje, y que suba el mismo % que el costo sin mirar el margen. |
| H-73 Productos desactivados | El aumento masivo toca **solo productos activos**. Si se reactiva uno, su precio se revisa en Precios. |
| H-74 Qué productos entran | Se elige **proveedor o categoría**, con **subcategoría opcional**, y en la vista previa se pueden **destildar productos sueltos** antes de confirmar: los destildados no cambian. |
| H-75 Tope del porcentaje | Hasta **100 %** por aumento. Si hace falta más, se hacen dos aumentos. |
| H-76 Precio después de una compra | La **compra siempre se guarda**. Al guardarla aparece el aviso con el **precio sugerido** de cada producto con costo nuevo. Si se cierra sin decidir, el precio queda como estaba y se puede **decidir después desde el detalle de la compra**, mientras el costo siga siendo el de esa compra. Si el precio de hoy queda **a pérdida**, se marca **en rojo**. |

| Volver a decidir el precio desde la compra | Un precio ya decidido desde el detalle de una compra se puede **volver a cambiar** mientras el costo siga siendo el de esa compra (mismo permiso que cambiarlo en Precios). Aceptado por el dueño al aprobar la etapa (2026-11-30). |

En H-72 a H-76 se aceptaron todas las recomendaciones del arquitecto (`requisitos.md` 7.10, `docs/api/precios.md` 12).

## Etapa 7: reportes (decisiones del dueño, 2026-12-02)

| Tema | Decisión |
|---|---|
| H-77 "Varios" por vendedor (deuda B4 de la etapa 3) | **Sí, dentro del mismo reporte de "Varios"**: un resumen por vendedor con la **cantidad** de "Varios" y el **importe** de cada persona en el rango, sin pantalla nueva. También va en el Excel (hoja "Por vendedor"). Se descartaron: no mostrarlo (alcanzaba con la lista filtrada por persona) y agregar qué parte de lo vendido por cada persona fue "Varios" (%). |
| H-78 Reportes "de ahora" | La **deuda con proveedores** se puede ver **hoy o a una fecha** elegida (por ejemplo, a fin de mes): suma los movimientos de la cuenta corriente con fecha hasta ese día, en pantalla y en Excel. **Stock valorizado y "Para reponer" muestran solo cómo está todo hoy** (para guardar una foto, se exporta a Excel, que dice fecha y hora). Se descartaron: los tres solo hoy, y los tres a una fecha pasada (reconstruir stock y costos). |
| H-79 "Más vendidos" según qué | **Las dos columnas** (cantidad e importe), **ordenado por importe** y con opción de **ordenar por cantidad**. Se descartaron: solo por cantidad y solo por importe. |
| H-80 Diferencia de caja por empleado | Se le cuenta a **quien abrió la caja**; en el detalle se ven **los dos nombres** (quién abrió y quién cerró). Se descartaron: a quien la cerró, y dos resúmenes (uno por cada uno). |
| H-81 Largo máximo del rango | **Hasta 366 días** (un año) por reporte; para más, se pide año por año. Se descartaron: hasta 92 días y sin tope. |
| Visor de auditoría solo para el dueño | **Queda para más adelante**: no entra en la etapa 7. Anotado como deuda en `plan.md`, etapa 8. |
| Registrar quién exporta cada Excel (2026-12-02) | **Sí, todas las exportaciones** (`REPORT_EXPORT`): usuario, reporte, filtros, cantidad de filas, puerta e IP; **sin importes** ni contenido del archivo. Recomendación de `seguridad`. Hasta el visor de la etapa 8 se consulta en la base. |
| Apóstrofo de protección en el Excel (2026-12-02) | **Se deja**: los textos que empiezan con `=`, `+`, `-` o `@` se guardan con `'` adelante y así se ven en el Excel (casi nunca pasa). Es la protección contra fórmulas. |

En H-77 a H-81 se aceptaron todas las recomendaciones del arquitecto (`requisitos.md` 7.11, `docs/api/reportes.md` 11).

## Etapa 8: instalación e importación (decisiones del dueño, 2026-12-06)

| Tema | Decisión |
|---|---|
| H-82 Qué cambia la planilla en un producto que ya existe | **Todo menos el stock:** nombre, categoría y subcategoría, unidad, IVA, costo, precio, mínimo y unidades por bulto; el **margen propio solo si importa el dueño**. Cada cambio de costo o precio queda en el **historial de precios como "Importación"** y se ve **antes → después en la vista previa**. La planilla **puede bajar precios**: las bajas quedan **a la vista en la vista previa** (aviso en la fila, "N productos bajan de precio" y un filtro), sin una confirmación aparte; si un precio queda por debajo del costo, se pide la confirmación de venta a pérdida de siempre. Se descartaron: que la planilla no toque costos ni precios de los existentes, y que los precios solo cambien si suben. |
| H-83 Margen de una categoría nueva | En la **vista previa** se **escribe el margen de cada categoría nueva** antes de importar. Lo puede hacer **también el encargado**, porque es el margen **inicial** (como al crear una categoría, H-23); después solo lo cambia el dueño. Se descartaron: un solo margen para todas las categorías nuevas, y una columna de margen de la categoría en la planilla. |
| H-84 Productos sin código de barras | Se buscan por **nombre igual, sin mayúsculas ni acentos**, entre los productos sin código: si hay **uno**, se actualiza; si hay **varios**, es un **error en esa fila** (no se adivina cuál); si **no hay ninguno**, se crea. Se descartaron: crearlos siempre como nuevos, y no importar las filas sin código. |
| H-85 Filas con errores | Se **importan las filas sin errores** y las demás **quedan listadas** para corregirlas en Excel y volver a importar la planilla (lo ya importado aparece como "sin cambios"). Se descartó: no importar nada hasta corregir todas. |
| H-86 Filtros del visor de auditoría (solo el dueño) | **Fechas, persona, tipo de acción, puerta (local o remota) y buscar un registro puntual** (por ejemplo "venta 1532", que muestra todo lo que pasó con esa venta, sin importar la fecha). Se descartaron: solo fechas, persona y acción; y solo fechas. |
| No se reactivan desactivados (decisión prudente) | La importación **no reactiva ni cambia** productos, categorías ni subcategorías **desactivados**: la fila da error y se reactiva a mano desde la ficha (como al comprar un producto desactivado, H-57). |
| Producto repetido en la planilla (decisión prudente) | Si el mismo producto aparece en **dos o más filas** (mismo código, o mismo nombre si no tiene código), es un **error en todas esas filas**: el sistema no elige una; la persona deja una sola. |
| Celda vacía (decisión prudente) | Una **celda vacía nunca borra** un valor de un producto que ya existe: significa "no cambia". Para quitar un dato (por ejemplo, el código o las unidades por bulto) se usa la ficha del producto. |

En H-82 a H-86 se aceptaron todas las recomendaciones del arquitecto, y también sus tres decisiones prudentes (`requisitos.md` 7.12, `docs/api/importacion-productos.md` 14, `docs/api/copias-y-auditoria.md` 8).

## Etapa 8: copias cifradas (decisiones del dueño, 2026-12-10)

Después de la revisión de `seguridad` de la etapa 8 (hallazgo **A1**: un empleado podía copiar un archivo de copia de seguridad y ver costos, ganancia y los hashes de las contraseñas).

| Tema | Decisión |
|---|---|
| ¿Los empleados usan la misma sesión de Windows que corre Google Drive con las copias? | **Sí, la misma sesión.** Por eso el hallazgo A1 queda en **Alto**: sin cifrar, cualquiera que use la PC puede llevarse una copia. |
| ¿Se cifran las copias? | **Sí**, con cifrado de **clave pública**: la PC solo guarda la clave **pública** (sirve para cifrar, no para abrir). La clave **privada** la guarda el dueño **fuera de la PC, en dos lugares**: una en su casa (papel o pendrive) y otra en otro lugar. **Prueba de restauración cada mes.** El dueño sabe y acepta que **si se pierden las dos copias de la clave privada, se pierden todas las copias cifradas** (no se pueden abrir). Recomendación de `seguridad`. Diseño: ADR 006 6.7 (herramienta `age`). |
| H-87 Aviso de la prueba mensual (2026-12-10) | **Sí, solo al dueño:** banda amarilla en todas las pantallas si pasaron **más de 31 días** sin una prueba de restauración que salió bien, o si la última falló; no frena nada. Se descartaron: sin aviso (solo la fecha en la pantalla) y avisar también al encargado. |
| H-88 Prueba de la segunda copia de la clave (2026-12-10) | **Cada 6 meses** (esa prueba mensual se hace con la copia del "otro lugar"). Se descartaron: una vez por año y solo al instalar. |
| Menú "Sistema" (2026-12-10, interfaz) | Un ítem **"Sistema"** agrupa **Copias, Auditoría, Usuarios y Configuración**; cada uno lo sigue viendo solo quien ya lo veía. |

H-87 y H-88 aparecieron al diseñar el cifrado (`requisitos.md` 7.12, `docs/api/copias-y-auditoria.md` 8.1); el dueño eligió a) en H-87 (la recomendada) y b) en H-88 (cada 6 meses, más seguido que la recomendación de una vez por año). Para la instalación hay que pedirle al dueño quién guarda cada copia de la clave y dónde (ADR 006 sección 13, datos 17 y 18).

## Etapa 9: acceso remoto con Tailscale (decisiones del dueño, 2026-11-18 y 2026-12-18)

| Tema | Decisión |
|---|---|
| Titular de la cuenta de Tailscale | **El dueño del kiosco** (no el desarrollador). |
| Dispositivos autorizados | **El celular del dueño y el del encargado**, más la PC del kiosco. |
| H-89 Usuario de Tailscale del encargado (2026-12-18) | **Su propia cuenta**, con verificación en dos pasos por **app autenticadora o passkey (no SMS)**, y rol **Miembro** en el tailnet (no Administrador). Se descartaron: entrar con la cuenta del dueño y el celular como equipo con etiqueta. |
| H-90 Plan de Tailscale (2026-12-18) | **Postergar.** La etapa 9 se termina y se prueba, pero en el kiosco el acceso remoto queda **apagado** (`REMOTE_ENABLED=false`, sin instalar Tailscale) hasta que el dueño elija el plan. Se descartaron por ahora: el plan pago más chico (la recomendada) y el plan gratuito (según Tailscale, solo para uso no comercial). |

La primera decisión aceptó la recomendación del plan (`plan.md` 5). En H-89 el dueño eligió la recomendada (a); en H-90 eligió c) en lugar de la recomendada a). Configuración y cómo se prende el día que elija el plan: ADR 009 (sección 14). `seguridad` pidió confirmar, antes de elegir el plan, que tenga aprobación manual de dispositivos y de usuarios (`requisitos.md` 7.13).
