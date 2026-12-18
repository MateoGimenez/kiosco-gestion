# Requisitos del sistema – Kiosco (versión 1)

> **Estado:** borrador para aprobación del dueño (Fase 2), con las respuestas de la Ronda 7 incorporadas.
> **Fuente única de reglas de negocio:** `docs/relevamiento.md`.
> Lo que no está definido ahí **no se inventa**: queda en la sección 7 ("A confirmar con el cliente", PA-39 para `seguridad` o "Huecos nuevos").

## Cómo leer este documento

- Cada requisito tiene un código: `VEN` ventas, `STK` stock y productos, `PRV` proveedores, `COM` compras, `PRE` precios, `CAJ` caja, `USR` usuarios, `REP` reportes, `CFG` configuración, `NF` no funcionales.
- La columna **Origen** dice de dónde sale cada requisito:
  - **R1 a R6**: ronda del relevamiento donde lo decidió el dueño.
  - **PA-xx (resuelta)**: era una pregunta abierta y el dueño ya la respondió (Ronda 7 de `relevamiento.md`).
  - **Propuesta**: lo propone el arquitecto porque hace falta para que el sistema funcione bien (por ejemplo, no borrar ventas). No es una regla del negocio: **se valida al aprobar este documento**.
  - **H-xx**: hueco detectado al incorporar las respuestas; todavía sin decidir (sección 7.4).
- Lo marcado **"a confirmar con el cliente"** (H-15 a H-18) depende de una respuesta del cliente final; está en la sección 7.2.

---

## 1. Resumen del sistema

Sistema web para gestionar un kiosco de **una sola sucursal**. Corre en la **PC del mostrador** (servidor local) y funciona **sin internet**. Desde esa PC se vende con lector de código de barras y teclado; tablets y celulares se conectan por el WiFi del local con el navegador. El **dueño y el encargado** también pueden entrar **desde afuera del local** (casa, calle) con **Tailscale**, un acceso remoto seguro hacia la PC del kiosco (etapa aparte, al final). Desde afuera se puede hacer todo **menos vender y manejar la caja**.

Cubre: ventas (punto de venta), stock y productos, proveedores, compras, precios, caja por turno, usuarios con roles, reportes con exportación a Excel y configuración.

**No hay fiado:** no existe cuenta corriente de clientes ni registro de clientes (R5).

## 2. Alcance de la versión 1

### Entra en la versión 1

- Punto de venta con lector USB y búsqueda por nombre; productos por unidad y por peso (kg); producto "Varios" con precio a mano.
- Pago mixto (varios medios en una venta), recargo de crédito configurable, descuento manual con permiso.
- Anulación de venta completa (dueño o encargado).
- Stock con historial de movimientos, stock mínimo, lista "para reponer", ajustes con motivo, venta sin stock con aviso.
- Categorías y subcategorías, con margen en producto, subcategoría y categoría.
- Proveedores, cuenta corriente con proveedores, pedido sugerido para copiar o mandar por WhatsApp.
- Compras cargadas a mano, por unidad o por bulto, con costo neto + IVA y adjunto (foto o archivo de la factura/remito).
- Precios con margen, redondeo hacia arriba configurable, aumentos masivos por proveedor y por categoría, historial de precios.
- Caja única por turno (mañana, tarde, noche) con cierre a ciegas y movimientos de caja.
- Usuarios con tres roles (empleado, encargado, dueño).
- Reportes por "día de trabajo" (con hora de corte), con filtro de fechas y exportación a Excel.
- Importación de productos desde Excel.
- Copias de seguridad automáticas (a una carpeta sincronizada con Google Drive) y registro de auditoría.
- **Acceso remoto seguro con Tailscale** para dueño y encargado. Se hace como **etapa aparte, al final** del desarrollo (R6, PA-01). **Solo funciona mientras el kiosco está abierto:** la PC se apaga al cerrar, y con la PC apagada no hay acceso remoto (PA-36).

### Queda afuera de la versión 1

| Tema | Situación |
|---|---|
| Facturación electrónica ARCA | **Futuro** (factura A y B, el kiosco es responsable inscripto). El modelo de datos queda preparado: ya guarda el IVA de cada producto, de cada línea de venta y de cada línea de compra. (R6, PA-13) |
| Integración con la API de Mercado Pago | Futuro posible. Hoy solo se registra el medio de pago. (R1) |
| Lectura automática de facturas de compra | Futuro posible. Hoy la carga es manual con adjunto. (R3) |
| Impresión de tickets | No se imprime. (R1) |
| Promociones automáticas | No por ahora. (R1) |
| Devoluciones parciales | No: solo se anula la venta completa. (R1) |
| Ventas "en espera" | No. (PA-18) |
| Recargo por cuotas | No: un único % para crédito. (PA-12) |
| Bajas masivas de precios | No: solo aumentos masivos. (PA-23) |
| Varios proveedores por producto / varios códigos de barras | No: uno de cada uno (se puede ampliar más adelante). (PA-04, PA-11) |
| Control de vencimientos | No se controlan. (R2) |
| Fiado / clientes | **No existe** y no está planificado. (R5) |
| Varias sucursales | Hay una sola. El diseño no lo impide a futuro. (R6) |
| Servidor en la nube | No: el servidor y los datos quedan en la PC del kiosco. El acceso remoto es un "túnel" seguro hacia esa PC, no una copia en internet. (R6) |

## 3. Roles y permisos

Tres roles fijos: **Empleado**, **Encargado** y **Dueño** (R5). Puede haber **más de un usuario con rol dueño** (PA-37). Matriz aprobada en el relevamiento:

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

**Aclaraciones aprobadas en la Ronda 7:**

| Tema | Regla | Origen |
|---|---|---|
| Costos para el encargado | El encargado ve costos **solo** en las pantallas de compras y de precios. No ve ganancia ni stock valorizado. | PA-03 (resuelta) |
| Ingresos de caja | Los **ingresos** de efectivo también los registran solo encargado y dueño (igual que las salidas). | PA-29 (resuelta) |
| Categorías y subcategorías | Las crean y editan encargado y dueño. El **margen** de categoría y de subcategoría solo lo cambia el dueño. Quién cambia el margen propio de un producto: H-05. | PA-33 (resuelta), H-05 |
| Autorizaciones | No hay autorización con contraseña en la pantalla del empleado: descuentos y anulaciones los hace el encargado o el dueño **desde su propia sesión**. | PA-16 (resuelta) |
| Acceso desde afuera | Solo **dueño y encargado**, con Tailscale. Desde afuera pueden hacer todo lo que su rol permite **menos**: vender y **anular ventas** (H-02), manejar la caja (abrir, cerrar, ingresos y salidas), pagar a proveedores con efectivo de la caja, **crear usuarios y resetear contraseñas**. **Sí** pueden: cambiar la configuración, hacer aumentos masivos, importar Excel y agregar notas a cierres de caja. El empleado no entra desde afuera. La sesión remota dura **4 h**. Cómo distingue el sistema un acceso de afuera: ADR 003 (H-01). Tabla completa por puerta: ADR 003 punto 6 y `docs/api/acceso-remoto.md` sección 4. **Cuenta de Tailscale a nombre del dueño**; se autorizan **el celular del dueño, el del encargado y la PC del kiosco** (decisión del dueño, 2026-11-18). Configuración de Tailscale: ADR 009. | PA-01 (resuelta), H-02, Etapa 1 (`relevamiento.md`), `plan.md` 5 |

Los permisos se controlan **en el servidor**, no solo ocultando botones en la pantalla (Propuesta).

---

## 4. Requisitos por módulo

### 4.1 Ventas / punto de venta (VEN)

| ID | Requisito | Origen |
|---|---|---|
| VEN-01 | Agregar un producto a la venta leyendo su código de barras con un lector USB (el lector "escribe" el código y un Enter, como un teclado) o tipeando el código a mano. | R1 |
| VEN-02 | Buscar productos por nombre, para los que no tienen código de barras. | R1 |
| VEN-03 | Antes de cobrar se puede cambiar la cantidad de una línea o quitarla. | Propuesta |
| VEN-04 | Productos por peso: el peso se **escribe a mano** al vender, en kg (ej.: 0,350 kg; hasta 3 decimales). El precio es por kg. | R2, PA-09 (resuelta) |
| VEN-05 | Producto **"Varios"**: para vender algo que no está cargado, con el precio escrito a mano. No mueve stock. Queda registrado para revisarlo en reportes. Costo y ganancia de "Varios": H-09. | PA-10 (resuelta), H-09 |
| VEN-06 | Cobrar con uno o más medios de pago en la misma venta (pago mixto): efectivo, transferencia, QR (Mercado Pago), tarjeta de débito y tarjeta de crédito. | R1 |
| VEN-07 | Aplicar automáticamente el recargo de crédito: **un único %** configurable (aprox. 10%), sin cuotas. Débito y los demás medios, sin recargo. El cálculo está en la regla 3. | R1, PA-12 (resuelta), PA-14 (resuelta) |
| VEN-08 | Descuento manual **sobre el total** de la venta, en **$ o en %**, con **motivo opcional**. Solo encargado y dueño, desde su propia sesión. | R1, R5, PA-15 (resuelta), PA-16 (resuelta) |
| VEN-09 | Si se vende un producto sin stock suficiente, el sistema **avisa pero deja vender**, y el stock queda negativo. | R2 |
| VEN-10 | No se imprime ticket. La venta queda registrada con fecha y hora, usuario, caja, productos, cantidades, precios, descuento, recargo y medios de pago. | R1 |
| VEN-11 | Anular una venta **completa**, solo encargado o dueño, con motivo obligatorio (Propuesta). Se puede anular aunque sea de un turno ya cerrado (regla 6). La venta no se borra: queda marcada como anulada, el stock vuelve y queda en auditoría. | R1, R5, PA-17 (resuelta) |
| VEN-12 | Calcular y mostrar el vuelto cuando se paga en efectivo (solo en pantalla, no se guarda). | Propuesta |
| VEN-13 | Para vender tiene que haber **una caja abierta** (hay una sola en todo el kiosco). **Cualquier usuario** puede vender en ella y queda registrado quién hizo cada venta. | R4, PA-02 (resuelta) |
| VEN-14 | **No hay ventas "en espera":** el carrito vive solo en la pantalla y se guarda al cobrar. | PA-18 (resuelta) |
| VEN-15 | Desde afuera del local (acceso remoto) **no se puede vender**. | PA-01 (resuelta) |

**Reglas de negocio de ventas**

1. **Importes en pesos enteros.** Lo que se cobra se redondea al **peso entero** (sin centavos): el importe de cada línea (por ejemplo, un producto por peso), el descuento y el recargo. Hacia dónde se redondea (más cercano, arriba o abajo): H-06. (PA-20 resuelta)
2. **Pago mixto:** la suma de lo pagado con cada medio (sin contar recargos) tiene que ser igual al total de la venta **después del descuento**. (R1)
3. **Recargo de crédito: se calcula ANTES del descuento y SOLO sobre la parte pagada con crédito.** (PA-14 resuelta)
   - El descuento se reparte en proporción entre lo que se paga con cada medio. El recargo se calcula sobre lo que valía la parte pagada con crédito **antes** del descuento:
     `base del recargo = monto pagado con crédito × subtotal ÷ (subtotal − descuento)`
     `recargo = base del recargo × % de crédito` (redondeado al peso, regla 1)
   - **Ejemplo 1, todo con crédito:** subtotal $10.000, descuento 10% = $1.000, queda $9.000. El recargo (10%) se calcula sobre $10.000 → **$1.000**. Se cobran $9.000 + $1.000 = **$10.000** en el posnet. (Si el recargo fuera después del descuento serían $900 y se cobrarían $9.900.)
   - **Ejemplo 2, pago mixto:** subtotal $10.000, descuento $1.000, queda $9.000. El cliente paga $4.500 en efectivo y $4.500 con crédito. Base del recargo = $4.500 × 10.000 ÷ 9.000 = $5.000 → recargo **$500**. Total de la venta: $9.500 ($4.500 en efectivo + $5.000 en el posnet).
   - **Ejemplo 3, sin descuento:** subtotal $8.000, todo con crédito → recargo $800, se cobran $8.800.
   - Esta forma de aplicar la regla al pago mixto (reparto proporcional) hay que validarla con el dueño usando el ejemplo 2: H-11.
4. **"Foto" de precios:** cada línea de venta guarda el precio de venta y el costo **de ese momento**. Si después cambian el precio o el costo, las ventas viejas y su ganancia no cambian. Lo mismo con el % de recargo usado. (Propuesta)
5. **Sin promociones automáticas** y **sin devoluciones parciales**. (R1)
6. **Anulación:** la venta pasa a estado "anulada", se registra quién, cuándo y por qué, y el stock de cada producto vuelve. Si se pagó en efectivo, la devolución sale de la **caja abierta en ese momento** como salida de caja; la caja del turno original **no cambia**. Qué pasa si no hay caja abierta: H-03. (PA-17 resuelta)
7. **Venta sin stock:** el aviso no bloquea la venta. (R2)
8. **Carrito y cierre de caja:** no se puede cerrar la caja con un carrito sin cobrar en la pantalla desde la que se cierra. Si otro dispositivo tiene un carrito y la caja se cerró, al cobrar le pide que haya una caja abierta. (PA-18 resuelta + Propuesta)

### 4.2 Stock y productos (STK)

| ID | Requisito | Origen |
|---|---|---|
| STK-01 | Alta y edición de productos: nombre, código de barras (opcional, **uno por producto**, único), unidad de venta (unidad o kg), categoría y subcategoría, **proveedor habitual (uno)**, costo, margen propio (opcional), precio de venta, stock mínimo, **unidades por bulto sugeridas** (opcional) e **IVA** (obligatorio, 21% por defecto, editable: por ejemplo 10,5% o 0%). | R2, R3, R4, PA-04, PA-06, PA-11, PA-13 (resueltas) |
| STK-02 | Los productos no se borran: se **desactivan** (dejan de aparecer para vender), así se conserva el historial. | Propuesta |
| STK-03 | Categorías editables. Cada categoría tiene subcategorías (ej.: Bebidas → Gaseosas, Jugos, Aguas). Cada producto tiene **una categoría y una subcategoría fija** (ej.: Coca-Cola → Bebidas → Gaseosas). Las crean y editan encargado y dueño. | R2, PA-33 (resuelta) |
| STK-04 | Historial de movimientos de stock por producto: cada entrada o salida queda registrada con tipo (venta, anulación, compra, ajuste), cantidad, stock resultante, usuario y fecha. El stock no es solo un número que se pisa. | Propuesta |
| STK-05 | Ajustes de stock con motivo obligatorio, solo encargado o dueño. Motivos: **rotura, faltante (robo o pérdida), corrección por conteo, carga inicial, consumo propio, otro** (con nota). | R5, PA-27 (resuelta) |
| STK-06 | Stock mínimo por producto. Cuando el stock queda **igual o por debajo** del mínimo (stock ≤ mínimo) se muestra una alerta y el producto aparece en la lista **"Para reponer"**. | R2, PA-26 (resuelta) |
| STK-07 | Lista de productos con stock negativo, para corregirlos después con un ajuste. | R2 + Propuesta |
| STK-08 | No se controlan vencimientos. | R2 |
| STK-09 | **Importar productos desde Excel** (además de la carga manual), con una plantilla de columnas fijas. El stock inicial entra como ajuste con motivo "carga inicial". Detalles de la importación: H-14. | PA-38 (resuelta), H-14 |
| STK-10 | El kiosco es **responsable inscripto**. El IVA del producto **no cambia el precio que se cobra** (los precios de venta ya incluyen IVA), pero se usa para calcular la **ganancia sobre el neto** (REP-03) y queda listo para facturar con ARCA en el futuro. | PA-13 (resuelta) |

**Reglas de negocio de stock**

1. **Se permite stock negativo.** El sistema avisa y se corrige después. (R2)
2. Productos por **unidad**: cantidades enteras. Productos por **peso**: cantidades en kg con hasta 3 decimales. (R2 + Propuesta)
3. Cada producto pertenece a **una** subcategoría, y esa subcategoría a **una** categoría. (R2)
4. Todo cambio de stock se hace con un movimiento registrado; no hay forma de "cambiar el número a mano" sin dejar rastro. (Propuesta)
5. El producto "Varios" no lleva stock. (PA-10 resuelta)

### 4.3 Proveedores (PRV)

| ID | Requisito | Origen |
|---|---|---|
| PRV-01 | Alta y edición de proveedores: nombre, teléfono/WhatsApp, email, CUIT (opcional), días de visita y notas. | R3 |
| PRV-02 | Los proveedores no se borran: se desactivan. | Propuesta |
| PRV-03 | Cuenta corriente con cada proveedor: compras (deuda), pagos y saldo, con historial de movimientos. | R3 |
| PRV-04 | Registrar pagos a proveedores. Origen del dinero: **efectivo de la caja**, **efectivo de afuera de la caja**, **transferencia** u **otro**. **Solo el efectivo de la caja afecta el arqueo** (genera una salida de caja automática). | R3, R4, PA-08 (resuelta) |
| PRV-05 | Pedido sugerido por proveedor: lista los productos de ese proveedor con stock ≤ mínimo y sugiere **lo que falta para llegar al mínimo**; la cantidad se puede cambiar. Genera un texto para **copiar** o **abrir en WhatsApp**. Los pedidos no se guardan (R3 no lo pide). Qué sugerir cuando el stock es igual al mínimo: H-08. | R3, PA-26 (resuelta), H-08 |
| PRV-06 | Solo encargado o dueño gestionan proveedores, pedidos y pagos. Desde afuera del local no se pueden registrar pagos con efectivo de la caja. | R5, PA-01 (resuelta) |
| PRV-07 | **Devolución del proveedor:** cuando el proveedor le devuelve plata al kiosco (por ejemplo, después de anular una compra pagada), se registra un movimiento "Devolución del proveedor" que, en un solo paso, **suma a la caja y baja el saldo a favor del kiosco** en la cuenta corriente. Desde afuera del local no se puede registrar una devolución que entra a la caja. Entra por los mismos 4 orígenes que un pago y solo el efectivo de la caja toca la caja (H-67 b); puede superar el saldo a favor con confirmación (H-68 b); es suelta, sin vínculo con la compra (H-69 a); la registran encargado y dueño, también con el proveedor desactivado (H-70 a); no se anula ni se edita: se corrige con un ajuste del dueño y, si entró efectivo a la caja, una salida "Otro" (H-71 a). | H-65 a H-71 (resueltas, 2026-11-27) |

### 4.4 Compras (COM)

| ID | Requisito | Origen |
|---|---|---|
| COM-01 | Carga **manual** de una compra: proveedor, fecha, tipo y número de comprobante (opcionales), y por cada producto la cantidad y el costo. | R3 |
| COM-02 | **Por unidad o por bulto, a elección en cada línea.** Por bulto se carga la cantidad de bultos, las unidades por bulto y el costo neto del bulto; el sistema calcula las unidades y el costo por unidad. Las unidades por bulto vienen sugeridas desde el producto (si tiene) y **se pueden cambiar en cada compra**. Si ese cambio actualiza el valor sugerido del producto: H-07. | PA-06 (resuelta), H-07 |
| COM-03 | En cada línea se carga el **costo neto** y el **% de IVA** (sugerido desde el producto; puede ser 0% si la factura no discrimina IVA). El sistema calcula el **costo final** (neto + IVA). El total de la compra (lo que se le debe al proveedor) es la suma de los costos finales de sus líneas, más "otros cargos" si H-16 se resuelve así. Esto **reemplaza** la decisión anterior de PA-24 (costo final con todo incluido). Qué pasa con las percepciones y otros cargos de la factura: **H-16, a confirmar con el cliente** (7.2). | PA-13 (resuelta, reemplaza PA-24), H-16 |
| COM-04 | Al guardar la compra, en un solo paso: suma el stock (un movimiento por producto), el costo de cada producto (neto y final) pasa a ser el **último costo pagado** y **toda compra suma deuda** con el proveedor (por el total con IVA). | R3, PA-05 (resuelta), PA-07 (resuelta) |
| COM-05 | **"Pagar ahora":** al guardar la compra se puede registrar el pago en el mismo paso (con cualquiera de los orígenes de PRV-04). | PA-07 (resuelta) |
| COM-06 | Si el costo de un producto cambió, el sistema **avisa**, muestra costo anterior y nuevo, y **sugiere el nuevo precio de venta** (con margen y redondeo). El usuario lo confirma, lo modifica o deja el precio como estaba. | R3, R4 |
| COM-07 | Adjuntar una o más fotos o archivos de la factura/remito; quedan guardados con la compra y se pueden ver después. Formatos y tamaño máximo propuestos: JPG, PNG o PDF de hasta 10 MB cada uno. | R3 + Propuesta |
| COM-08 | Sin lectura automática de facturas. | R3 |
| COM-09 | Una compra mal cargada **no se edita**: se **anula** (encargado o dueño) y se carga de nuevo. La anulación revierte el stock y la deuda y queda en auditoría. Los costos y precios que ya cambiaron no se revierten solos. | PA-25 (resuelta) |
| COM-10 | Solo encargado o dueño cargan compras. El encargado ve los costos en esta pantalla. | R5, PA-03 (resuelta) |

### 4.5 Precios (PRE)

| ID | Requisito | Origen |
|---|---|---|
| PRE-01 | Precio sugerido = costo + margen % sobre el costo (ej.: costo $1.000 + 40% = $1.400), y después se redondea. Si el margen se aplica sobre el costo **neto** (y después se suma el IVA) o sobre el costo **final**: **H-15, a confirmar con el cliente** (7.2). | R4, PA-13 (resuelta), H-15 |
| PRE-02 | El margen se busca en este orden: **producto → subcategoría → categoría**. La categoría siempre tiene margen; producto y subcategoría pueden no tenerlo. | R4, PA-22 (resuelta) |
| PRE-03 | Redondeo **siempre hacia arriba**, a $10 (ej.: $1.432 → $1.440). El paso ($10) es configurable. | R4, PA-19 (resuelta) |
| PRE-04 | Cambio manual del precio de un producto (encargado o dueño). El **margen guardado queda igual** y el sistema muestra el **"margen real"** que da ese precio. | R5, PA-21 (resuelta) |
| PRE-05 | Aumento masivo por porcentaje, por proveedor o por categoría (encargado o dueño). En cada aumento se elige si se aplica **sobre el costo** (y el precio se recalcula con margen y redondeo) o **sobre el precio** (y se redondea), con **vista previa** antes de confirmar. **Solo aumentos**, no bajas. Por categoría se puede elegir una subcategoría; en la vista previa se pueden destildar productos; solo productos activos; hasta 100 % por aumento; sobre el costo, el precio solo cambia si el calculado es más alto que el actual. | R4, R5, PA-23 (resuelta), H-72 a H-75 (7.10) |
| PRE-06 | Historial de cambios de precio y costo por producto: valor anterior, valor nuevo, origen (manual, compra o aumento masivo), usuario y fecha. | Propuesta |
| PRE-07 | Cambiar un precio no modifica ventas ya registradas (ver regla 4 de ventas). | Propuesta |
| PRE-08 | El encargado ve los costos en la pantalla de precios (para el precio sugerido), no en reportes. | PA-03 (resuelta) |

### 4.6 Caja (CAJ)

| ID | Requisito | Origen |
|---|---|---|
| CAJ-01 | Caja **por turno**: el empleado abre la caja eligiendo el **turno** (Mañana, Tarde o Noche) y escribiendo el **efectivo inicial** que cuenta, y la cierra al irse. | R4, PA-30 (resuelta), PA-32 (resuelta) |
| CAJ-02 | **Una sola caja abierta en todo el kiosco.** Para abrir otra hay que cerrar la anterior. Cualquier usuario vende en la caja abierta. Quién puede cerrar una caja que otro dejó abierta: H-04. | PA-02 (resuelta), H-04 |
| CAJ-03 | **Cierre a ciegas:** al cerrar, el empleado carga **solo el efectivo** que contó, **sin ver** cuánto debería haber. Los otros medios de pago se muestran como información a encargado y dueño. | R4, PA-28 (resuelta) |
| CAJ-04 | El sistema calcula el **efectivo esperado** = efectivo inicial + cobros en efectivo del turno + ingresos de efectivo − salidas de efectivo. **Diferencia** = contado − esperado. | R4 + Propuesta (fórmula) |
| CAJ-05 | La diferencia del arqueo solo la ven encargado y dueño, y **solo se informa** (no genera ningún otro registro). | R4, R5, PA-30 (resuelta) |
| CAJ-06 | Movimientos de caja: ingresos y salidas de efectivo con motivo, descripción, usuario y fecha. **Los registran solo encargado y dueño.** Motivos: **pago a proveedor, retiro del dueño, gasto, aporte de cambio, devolución por anulación, otro** y, desde el cierre de la etapa 5, **devolución del proveedor** (ingreso; lo genera solo la devolución del proveedor, PRV-07). | R4, R5, PA-29 (resuelta), H-65 |
| CAJ-07 | Un pago a proveedor con efectivo de la caja genera automáticamente la salida de caja correspondiente. | R4, PA-08 (resuelta) |
| CAJ-08 | **Un cierre hecho no se corrige:** sus números quedan fijos. Encargado o dueño (los que ven la diferencia, Propuesta) le pueden **agregar notas**, también desde afuera (no mueven plata). | PA-30 (resuelta), Etapa 1 |
| CAJ-09 | Desde afuera del local **no se maneja la caja**: no se abre, no se cierra y no se registran movimientos. | PA-01 (resuelta) |

### 4.7 Usuarios y roles (USR)

| ID | Requisito | Origen |
|---|---|---|
| USR-01 | Cada persona entra con su propio usuario y contraseña. | R5 |
| USR-02 | Tres roles fijos (empleado, encargado, dueño) con los permisos de la sección 3. Puede haber **más de un dueño**. | R5, PA-37 (resuelta) |
| USR-03 | Solo el dueño crea, edita y desactiva usuarios. Si alguien **olvida su contraseña, la resetea el dueño**. **Crear usuarios y resetear contraseñas solo se puede desde el local** (no desde afuera). | R5, PA-37 (resuelta), Etapa 1 |
| USR-04 | Si el dueño olvida su contraseña: **procedimiento documentado** que se ejecuta en la PC del kiosco. | PA-37 (resuelta) |
| USR-05 | Las contraseñas se guardan cifradas (bcrypt), nunca en texto. | CLAUDE.md |
| USR-06 | Los usuarios no se borran: se desactivan (así sus ventas y movimientos siguen mostrando quién los hizo). | Propuesta |
| USR-07 | La sesión dura **hasta 12 horas** en el local y **hasta 4 horas** desde afuera (o hasta cerrar sesión), con un botón visible de **"cambiar usuario"** para la PC compartida del mostrador. | PA-37 (resuelta), Etapa 1 |

### 4.8 Reportes (REP)

Todos los reportes tienen **filtro de fechas** y se pueden **exportar a Excel** (R6). Los reportes por período piden un rango de **hasta 366 días de trabajo** (un año; para más, se pide año por año) (H-81 a). Stock valorizado y "Para reponer" muestran **solo cómo está todo hoy**; la deuda con proveedores, hoy o **a una fecha** (H-78 b).

| ID | Reporte | Quién lo ve | Origen |
|---|---|---|---|
| REP-01 | Ventas por día de trabajo, por turno (Mañana / Tarde / Noche, y cada caja) y por medio de pago. El **recargo de crédito se muestra aparte**. | Encargado, Dueño | R6, R5, PA-31 (resuelta), PA-32 (resuelta) |
| REP-02 | Productos más vendidos y productos **sin movimiento** (sin ventas en el rango de fechas del filtro, sin configuración extra). Más vendidos muestra **cantidad e importe**, ordenado por importe, con opción de ordenar por cantidad (H-79 c). | Encargado, Dueño | R6, R5, PA-34 (resuelta), H-79 (resuelta) |
| REP-03 | Ganancia por período y por categoría, **calculada sobre el neto** (sin IVA). El recargo **no suma** a la ganancia (se muestra aparte). | Solo Dueño | R6, R5, PA-31 (resuelta), PA-13 (resuelta) |
| REP-04 | Stock valorizado (stock × costo actual). Los productos con stock negativo se muestran aparte y no restan. Si se valoriza a costo neto o final: **H-17, a confirmar con el cliente** (7.2). | Solo Dueño | R6, R5 + Propuesta, H-17 |
| REP-05 | Diferencias de caja por turno y por empleado. La diferencia se le cuenta a **quien abrió la caja**; en el detalle se ven quién abrió y quién cerró (H-80 a). | Encargado, Dueño | R6, R5, H-80 (resuelta) |
| REP-06 | Deuda con proveedores (saldo por proveedor), de hoy o **a una fecha** elegida (por ejemplo, a fin de mes): suma los movimientos de la cuenta corriente con fecha hasta ese día (H-78 b). | Encargado, Dueño | R6, R5, H-78 (resuelta) |
| REP-07 | Lista "Para reponer" (también por proveedor) | Encargado, Dueño | R2, R3 |
| REP-08 | Ventas de **"Varios"** (fecha, precio, usuario, descripción si la tiene), para revisarlas, con un **resumen por vendedor** (cantidad e importe de "Varios" de cada persona) dentro del mismo reporte (H-77 b) | Encargado, Dueño | PA-10 (resuelta), H-77 (resuelta) |
| REP-09 | Exportar cualquiera de los reportes a Excel (.xlsx) | Según el reporte | R6 |

**Reglas de reportes**

1. Las ventas anuladas **no** suman en ventas ni en ganancia (se pueden listar aparte). (Propuesta)
2. Ganancia de una línea = **importe neto** cobrado por el producto (importe después del descuento ÷ (1 + IVA de la línea)) − cantidad × **costo neto** guardado en la venta. **Sin el recargo.** Ejemplo: se cobran $1.210 por un producto con IVA 21% y costo neto $700 → neto $1.000 → ganancia $300. (R6, PA-13 y PA-31 resueltas)
3. **"Día de trabajo"**, no día calendario: el kiosco tiene tres turnos y el de noche pasa la medianoche. Lo vendido **antes de la hora de corte** (configurable, ej.: 06:00) cuenta para el día anterior. Ejemplo con corte 06:00: una venta del martes a las 02:30 cuenta para el lunes. Valor inicial 06:00; lo cambia el dueño en la configuración. Tiene que ser una hora en la que el kiosco esté cerrado. (PA-32 resuelta)
4. Reportes por turno: cada caja lleva su turno (Mañana, Tarde o Noche). (PA-32 resuelta)

### 4.9 Configuración (CFG)

Solo el dueño (R5), salvo lo indicado.

| ID | Requisito | Origen |
|---|---|---|
| CFG-01 | % de recargo de crédito (aprox. 10%); los demás medios en 0%. | R1, PA-12 (resuelta) |
| CFG-02 | Margen de cada categoría (obligatorio) y de cada subcategoría (opcional). | R4, PA-22 (resuelta), PA-33 (resuelta) |
| CFG-03 | Paso del redondeo de precios (hoy $10; 0 = sin redondeo). Siempre hacia arriba. | R4, PA-19 (resuelta) |
| CFG-04 | Activar o desactivar medios de pago y ordenar cómo aparecen al cobrar. | Propuesta |
| CFG-05 | Nombre del negocio (para encabezados de reportes y del texto de pedidos). | Propuesta |
| CFG-07 | **Hora de corte del día de trabajo** (valor inicial 06:00). | PA-32 (resuelta) |
| CFG-06 | Usuarios (ver USR-03). | R5 |

---

## 5. Requisitos no funcionales (NF)

| ID | Requisito | Origen |
|---|---|---|
| NF-01 | **Servidor local:** la aplicación (servidor, base de datos y pantallas) corre en la PC del kiosco: **Windows con 8 GB de RAM**. En producción, PostgreSQL se instala directo en Windows (sin Docker; en desarrollo se puede seguir usando Docker). PostgreSQL y el backend corren como **servicios de Windows que arrancan solos** al prender la PC, sin que nadie tenga que abrir nada. La PC **se apaga cuando el kiosco cierra** y se prende al abrir. | R6, PA-36 (resuelta) |
| NF-02 | **Funciona sin internet:** se puede vender y usar todo el sistema sin conexión. Solo necesitan internet: el acceso remoto (NF-14), abrir WhatsApp para mandar un pedido y la copia de seguridad a la nube (NF-04). | R6 |
| NF-03 | **Acceso por WiFi local:** tablets y celulares entran con el navegador por la red del local. Las pantallas se adaptan a celular y tablet. | R6 |
| NF-04 | **Copias de seguridad automáticas** de la base de datos **y** de los archivos adjuntos de compras. Como la PC se apaga al cerrar, **no se programan de noche**: se hace una copia **al cerrar cada caja** y otra **al iniciar el sistema si la última copia tiene más de 12 horas** (valor configurable en `.env`; cubre cierres que fallaron o días sin cerrar caja). El sistema escribe las copias en una **carpeta local que sincroniza la app de Google Drive para escritorio** (sin integrar la API de Google ni guardar claves); la ruta va en `.env`. Opcional: segunda copia en pendrive. Cada copia se escribe primero con un nombre temporal y se renombra al terminar, para que Drive nunca suba una copia a medias. Se guardan **30 copias** (con tres turnos son unos 10 días: ver **H-18**). Si se apaga la PC antes de que Drive termine de subir, la copia sube al día siguiente al prenderla; la pantalla de cierre de caja muestra que la copia local quedó guardada. Las copias se guardan **cifradas** con clave pública: la clave privada la guarda el dueño fuera de la PC en dos lugares, y se hace una prueba de restauración cada mes (decisión del dueño, 2026-12-10; ADR 006 6.7). Si pasan más de 31 días sin una prueba que salió bien, o la última falló, el dueño ve un aviso (H-87 a); la segunda copia de la clave se prueba cada 6 meses (H-88 b). | R6, PA-35 (resuelta), PA-36 (resuelta), H-18, decisión 2026-12-10 |
| NF-05 | **Una sucursal.** El diseño de datos permite agregar sucursales en el futuro sin rehacer todo. | R6 |
| NF-06 | **Lector y teclado:** compatible con lector de código de barras USB en modo teclado (código + Enter). El punto de venta se puede usar entero con teclado (el cursor vuelve solo al buscador, atajos para cobrar). Se puede probar tipeando el código. | R1 + Propuesta |
| NF-07 | **Formato argentino (es-AR):** dinero como `$ 1.440` (sin centavos al cobrar), fechas `dd/mm/aaaa`, hora de 24 h, zona horaria de Buenos Aires. | Propuesta, PA-20 (resuelta) |
| NF-08 | **Auditoría** de acciones sensibles: anular venta, ajustar stock, cambiar precios (manual y masivo), cerrar caja, salidas e ingresos de caja. También: ingresos al sistema (correctos y fallidos), cambios de usuarios y de configuración, anulación de compras, notas agregadas a cierres de caja e importaciones de productos. Se guarda quién, cuándo, qué, desde dónde (puerta local o remota, e IP) y los valores antes/después. No se puede borrar ni editar desde el sistema. | Orquestador + Propuesta |
| NF-09 | **Seguridad:** login propio con JWT en cookie `httpOnly` y contraseñas con bcrypt; permisos verificados en el servidor. Ver también NF-14 a NF-16. | CLAUDE.md |
| NF-10 | **Dinero exacto:** nunca números con coma flotante para dinero (ver `docs/modelo-datos.md`). | CLAUDE.md |
| NF-11 | **Operaciones "todo o nada":** una venta, su stock, sus pagos y su caja se guardan juntos; si algo falla (o se corta la luz) no queda una venta a medias. Lo mismo para compras, pagos y anulaciones. | Propuesta |
| NF-12 | **Rapidez en el mostrador:** leer un código y ver el producto en la venta en menos de 1 segundo en la PC del kiosco. | Propuesta |
| NF-13 | **Configuración fuera del código:** claves, rutas de backups y de adjuntos, zona horaria, etc., en `.env` (documentado en `.env.example`). | CLAUDE.md |
| NF-14 | **Acceso remoto con Tailscale:** dueño y encargado entran desde fuera del local a través de Tailscale hacia la PC del kiosco, **siempre con HTTPS**. El servidor sigue en la PC del local. **No se abren puertos del router** ni se expone la base de datos. Si se corta internet en el local, se sigue vendiendo y solo se pierde el acceso remoto mientras dure el corte. **Con el kiosco cerrado la PC está apagada, así que no hay acceso remoto** (los reportes del día se pueden revisar mientras el kiosco está abierto). Desde afuera **no se vende ni se maneja la caja** (lista completa en la sección 3); el servidor distingue un acceso remoto de uno local **por la puerta por la que entra** (ADR 003). Se implementa como **etapa aparte, al final**. | R6, PA-01 (resuelta), H-01 (resuelta) |
| NF-15 | **Login igual adentro y afuera:** el inicio de sesión y la cookie de sesión tienen que funcionar bien tanto por el WiFi del local como a través de Tailscale con HTTPS (cookie `httpOnly`, `Secure` cuando corresponda, `SameSite`, dominio correcto). Resuelto en el ADR 003 (PA-39, opción c): HTTP en el local con cookie sin `Secure`, HTTPS por Tailscale con cookie `Secure`, una cookie por puerta. | R6 + Propuesta, PA-39 (resuelta) |
| NF-16 | **Protección del login:** como el sistema queda alcanzable desde afuera, se limitan los intentos de login fallidos y se registran en auditoría. | Propuesta |
| NF-17 | **La venta nunca depende de internet:** la PC del mostrador tiene que poder entrar y vender aunque no haya conexión. | PA-39 (regla fija) |
| NF-18 | **Cortes de luz y apagados bruscos:** la PC **no tiene UPS** y se puede apagar en cualquier momento. Protección: (1) toda operación se guarda en una **transacción de PostgreSQL** (NF-11): si la luz se corta en el medio, al volver queda como si no hubiera empezado, nunca a medias; (2) PostgreSQL se recupera solo al arrancar gracias a su registro de cambios (no se desactivan sus opciones de seguridad de escritura, como `fsync`); (3) los servicios arrancan solos al volver la luz (NF-01); (4) las copias se escriben con nombre temporal (NF-04); (5) al arrancar, el sistema avisa si había una caja abierta, para cerrarla normalmente. Lo que estaba en un carrito sin cobrar se pierde (no se guarda hasta cobrar, PA-18). **Se recomienda al cliente comprar una UPS**: protege la PC y el disco, y da tiempo para cerrar la caja. | PA-36 (resuelta) |

---

## 6. Glosario

- **Turno / caja:** período entre que alguien abre la caja (con efectivo inicial) y la cierra. Hay una sola caja abierta a la vez. Cada caja tiene un nombre de turno: Mañana, Tarde o Noche.
- **Día de trabajo:** el día al que se asignan las ventas en los reportes. Empieza a la hora de corte (ej.: 06:00), no a medianoche.
- **Costo neto / costo final:** costo sin IVA / costo con IVA.
- **Arqueo / cierre a ciegas:** al cerrar se cuenta el efectivo; el empleado no ve el monto esperado.
- **Movimiento de caja:** entrada o salida de efectivo que no es una venta (gasto, retiro, pago a proveedor, aporte de cambio, devolución por anulación).
- **Movimiento de stock:** cada suma o resta de stock con su motivo (venta, compra, ajuste, anulación).
- **Cuenta corriente con proveedor:** lo que se le debe a cada proveedor (compras menos pagos).
- **Margen:** % que se suma al costo para calcular el precio de venta (del producto, de la subcategoría o de la categoría).
- **Margen real:** el % que resulta del precio actual comparado con el costo, cuando el precio se cambió a mano.
- **Recargo:** % que se suma al cobrar con crédito.
- **Bulto:** caja o paquete que trae varias unidades (ej.: caja de 12 latas).
- **"Varios":** producto especial para vender algo no cargado, con precio escrito a mano.

---

## 7. Decisiones y pendientes

> **Fase 2 aprobada por el dueño del proyecto el 2026-11-18**, aceptando **todas las recomendaciones** de 7.2 (H-15 a H-18) y 7.4 (H-02 a H-14). En lo que se contradiga, esas recomendaciones mandan sobre las filas de 7.1 (por ejemplo, H-18 reemplaza las "30 copias" de PA-35). **H-01** y **PA-39** quedaron resueltas en el **ADR 003** (etapa 1, paso 1.1), junto con las decisiones del dueño de `relevamiento.md` ("Etapa 1: decisiones de acceso local/remoto").

### 7.1 Decisiones tomadas (Ronda 7 de `relevamiento.md`)

| PA | Decisión |
|---|---|
| PA-01 | Acceso remoto con Tailscale; entran dueño y encargado; desde afuera todo menos vender y manejar la caja. |
| PA-02 | Una sola caja abierta en todo el kiosco; cualquier usuario vende en ella y queda registrado quién. |
| PA-03 | El encargado ve costos solo en las pantallas de compras y precios. |
| PA-04 | Un proveedor habitual por producto. |
| PA-05 | El costo pasa a ser el último costo pagado. |
| PA-06 | Compras por unidad o por bulto, a elección en cada línea; unidades por bulto editables en cada compra (sugeridas desde el producto). |
| PA-07 | Toda compra suma deuda; en el mismo paso se puede "pagar ahora". |
| PA-08 | Pago a proveedor: efectivo de la caja, efectivo de afuera, transferencia u otro; solo el de la caja afecta el arqueo. |
| PA-09 | El peso se escribe a mano al vender. |
| PA-10 | Producto "Varios" con precio a mano; queda registrado para revisar en reportes. |
| PA-11 | Un código de barras por producto. |
| PA-12 | Un único % de recargo para crédito, sin cuotas. |
| PA-13 | Responsable inscripto. IVA por producto (21% por defecto, editable). Compras con costo neto + IVA; el sistema calcula el costo final. Ganancia sobre el neto. |
| PA-14 | Recargo calculado antes del descuento y solo sobre la parte pagada con crédito (ver regla 3 de ventas). |
| PA-15 | Descuento sobre el total, en $ o %, con motivo opcional. |
| PA-16 | Sin autorización en la pantalla del empleado: encargado o dueño desde su propia sesión. |
| PA-17 | Se puede anular una venta de un turno cerrado; la devolución sale de la caja abierta; la caja vieja no cambia. |
| PA-18 | Sin ventas en espera; no se cierra la caja con un carrito sin cobrar. |
| PA-19 | Redondeo de precios siempre hacia arriba, a $10. |
| PA-20 | Lo que se cobra se redondea al peso entero. |
| PA-21 | Precio cambiado a mano: el margen guardado queda igual; se muestra el margen real. |
| PA-22 | Margen en producto → subcategoría → categoría. |
| PA-23 | Aumento masivo sobre costo o precio, a elección, con vista previa; solo aumentos. |
| PA-24 | **Reemplazada por PA-13:** se carga costo neto + IVA (antes: costo final con todo incluido). |
| PA-25 | Compra mal cargada: se anula (revierte stock y deuda) y se carga de nuevo. |
| PA-26 | Para reponer = stock ≤ mínimo; se sugiere lo que falta para el mínimo, editable. |
| PA-27 | Motivos de ajuste: rotura, faltante, corrección por conteo, carga inicial, consumo propio, otro. |
| PA-28 | En el cierre a ciegas se cuenta solo el efectivo. |
| PA-29 | Ingresos y salidas de caja: encargado y dueño; motivos: pago a proveedor, retiro del dueño, gasto, aporte de cambio, devolución por anulación, otro. |
| PA-30 | Efectivo inicial lo escribe el empleado; diferencias solo se informan; un cierre no se corrige, solo se le agregan notas. |
| PA-31 | El recargo se muestra aparte y no suma a la ganancia. |
| PA-32 | "Día de trabajo" con hora de corte configurable (valor inicial 06:00); cada caja lleva su turno (Mañana / Tarde / Noche). |
| PA-33 | Categorías: las editan encargado y dueño; el margen de categoría y subcategoría, solo el dueño. |
| PA-34 | "Sin movimiento" = sin ventas en el rango del filtro de fechas. |
| PA-35 | Backups diarios y al cerrar cada caja, 30 copias, con adjuntos, en una carpeta sincronizada con Google Drive (y pendrive si se puede). |
| PA-36 | Windows, 8 GB de RAM; PostgreSQL directo en Windows (sin Docker) y backend como servicio de Windows. Sin UPS (se le recomienda una). La PC se apaga al cerrar: backups al cerrar caja y al iniciar; sin acceso remoto con el kiosco cerrado. |
| PA-37 | El dueño resetea contraseñas; procedimiento para el dueño; puede haber más de un dueño; sesión de hasta 12 h con "cambiar usuario". |
| PA-38 | Importación de productos desde Excel, además de la carga manual. |
| PA-39 | **Resuelta en el ADR 003:** opción c) (7.3). Regla fija: la venta nunca depende de internet. |

### 7.2 A confirmar con el cliente

Ya están respondidas PA-13, PA-32, PA-35 y PA-36 (ver 7.1). Quedan estos puntos **nuevos**, que aparecieron al pasar a responsable inscripto y por los tres turnos:

| H | Pregunta | Opciones | Recomendación |
|---|---|---|---|
| H-15 | **¿El margen se aplica sobre el costo neto o sobre el costo final?** Da lo mismo si el IVA de la compra es igual al del producto, pero no si el proveedor factura sin IVA (ej.: factura C de un monotributista). Ejemplo: costo $1.000 sin IVA, margen 40%, IVA de venta 21%. | a) Sobre el **neto** y después se suma el IVA de venta: $1.000 × 1,40 × 1,21 = $1.694 → redondeo $1.700. b) Sobre el **costo final**: $1.000 × 1,40 = $1.400 (ya con IVA). | a): es coherente con "la ganancia se calcula sobre el neto"; con b), en ese ejemplo la ganancia neta real sería del 15,7% y no del 40%. |
| H-16 | **Percepciones y otros cargos de la factura de compra** (percepción de IVA o de Ingresos Brutos, flete). | a) Se cargan aparte en la compra como "otros cargos": suman a la deuda con el proveedor pero **no** al costo de los productos (para un responsable inscripto suelen ser saldo a favor impositivo). b) Se reparten en el costo de los productos. c) No se cargan. | a). |
| H-17 | **Stock valorizado: ¿a costo neto o a costo final?** | a) Neto (igual que la ganancia). b) Final (con IVA). c) Las dos columnas. | a). |
| H-18 | **Cuántas copias de seguridad guardar.** Con 30 copias y tres cierres de caja por día, solo quedan unos 10 días hacia atrás. | a) Las últimas 30 copias (≈10 días). b) Todas las de los últimos 7 días + una por día hasta 30 días. c) Las de los últimos 30 días (≈90 copias). | b): cubre 30 días sin llenar el espacio de Google Drive. |

### 7.3 PA-39 — HTTPS dentro del local y cookie de sesión (para `seguridad`)

La cookie de sesión debería ser `Secure` (solo viaja por HTTPS). Por Tailscale hay HTTPS, pero por el WiFi del local, si se entra con `http://192.168.x.x`, una cookie `Secure` no funciona. Opciones:

- a) Usar **también dentro del local** la dirección de Tailscale (nombre interno con certificado HTTPS). Requiere Tailscale en cada dispositivo y probar que funcione con internet cortado. **Choca con H-01:** si todos entran por Tailscale, el servidor no puede distinguir quién está adentro y quién afuera.
- b) Servir HTTPS en la red local con un certificado propio instalado en cada tablet/celular, y Tailscale para afuera.
- c) Dentro del local por HTTP (cookie sin `Secure`) y por Tailscale con HTTPS (cookie `Secure`), según cómo se entra.

**Resuelta (ADR 003): opción c).** La a) choca con H-01 y con NF-17; la b) queda como mejora futura (solo cambia configuración). **Regla fija:** la venta en la PC del mostrador nunca puede depender de internet (NF-17).

### 7.4 Huecos nuevos para el dueño (aparecieron al incorporar las respuestas)

No están definidos en `relevamiento.md`. Los que tiene que contestar el cliente (H-15 a H-18) están en 7.2. Cada uno tiene opciones y una recomendación del arquitecto; **decide el dueño** (H-01 lo decidió `seguridad`: ADR 003).

| H | Pregunta | Opciones | Recomendación |
|---|---|---|---|
| H-01 | ¿Cómo sabe el servidor que un acceso es "desde afuera" para bloquear venta y caja? | a) Por la red de origen: Tailscale (direcciones `100.x`) = afuera; WiFi del local o la misma PC = adentro. b) Solo los dispositivos registrados como "mostrador" pueden vender y manejar la caja. c) Sin bloqueo técnico, solo se ocultan las opciones. | **Resuelta (ADR 003):** variante de a). No alcanza con mirar la IP (`tailscale serve` hace que todo parezca venir de la propia PC): la API escucha en **dos puertas**, una local y otra solo para Tailscale, y la puerta decide; en la local, además, la IP tiene que ser de la red del local. |
| H-02 | ¿Se puede **anular una venta desde afuera**? Si tuvo efectivo, la devolución es un movimiento de la caja (que desde afuera no se maneja). | a) No se anulan ventas desde afuera. b) Solo ventas sin pagos en efectivo. c) Sí, y la devolución se registra igual en la caja abierta. | a): es lo más simple y coherente con "no manejar la caja desde afuera". |
| H-03 | Anular una venta con efectivo **cuando no hay ninguna caja abierta**. | a) No se puede hasta que haya una caja abierta. b) Se anula y la devolución queda sin caja. | a): así la devolución siempre impacta en un arqueo. |
| H-04 | Si quien abrió la caja se fue sin cerrarla, ¿quién la cierra? (Con una sola caja, nadie más puede abrir otra.) | a) Solo quien la abrió. b) Quien la abrió, o un encargado o el dueño (contando a ciegas igual; queda registrado). | b). Si no, el kiosco queda trabado. |
| H-05 | ¿Quién cambia el **margen propio de un producto**? (PA-33 solo habla de categoría y subcategoría.) | a) Solo el dueño, como los otros márgenes. b) Encargado y dueño, como los precios. | a): la matriz pone "márgenes" en configuración, que es solo del dueño. |
| H-06 | Redondeo al peso entero (PA-20): ¿hacia dónde? Aplica a importes por peso, descuento en % y recargo. | a) Al más cercano ($0,50 sube). b) Siempre hacia arriba. c) Siempre hacia abajo. | a): la diferencia es de centavos y no favorece a nadie. |
| H-07 | Si en una compra se cambian las unidades por bulto, ¿se actualiza el valor sugerido del producto? | a) Sí, queda el último usado. b) No, solo se cambia desde la ficha del producto. | a): igual que el costo, queda el último. |
| H-08 | Pedido sugerido cuando el stock es **igual** al mínimo: "lo que falta para el mínimo" da 0. | a) Se muestra con 0 y el usuario completa. b) Se sugiere al menos 1. c) Se sugiere al menos 1 bulto (si el producto tiene unidades por bulto). | b). |
| H-09 | Producto "Varios": no tiene costo. ¿Cómo entra en la ganancia y en qué categoría está? | a) Costo 0, categoría y subcategoría "Varios"; sus ventas se muestran aparte y **no** entran en la ganancia. b) Se le asigna un margen estimado para calcular ganancia. | a), con una descripción opcional al venderlo ("qué era"). |
| H-10 | ¿Se permite un descuento del 100% (venta con total $0)? | a) Sí (venta sin pagos). b) No: el descuento tiene que ser menor que el subtotal; los regalos o el consumo propio se registran como ajuste de stock. | b). |
| H-11 | Validar con el dueño la regla 3 de ventas en **pago mixto** (ejemplo 2: el descuento se reparte en proporción y el recargo va sobre la parte de crédito antes del descuento). | a) Así (reparto proporcional). b) Otra interpretación que dé el dueño. | a): es la lectura directa de "antes del descuento y solo sobre la parte de crédito". |
| H-12 | ¿Hace falta guardar los pedidos enviados a proveedores? (R3 y PA-26 no lo piden.) | a) No, solo se genera el texto. b) Sí, con fecha y estado. | a). |
| H-13 | ¿Qué cobra el posnet en ventas mixtas? | Se informa al vendedor el monto a cobrar con crédito **con** el recargo (ej. 2: $5.000). | Solo confirmar que así se opera hoy. |
| H-14 | Detalles de la importación de Excel: si un producto ya existe (mismo código), ¿se actualiza o se saltea? Si la categoría o subcategoría no existe, ¿se crea? | a) Se actualiza el existente y se crean las categorías que falten, con vista previa y resumen de errores antes de confirmar. b) Se saltean los existentes y se rechazan filas con categorías desconocidas. | a), con vista previa obligatoria. Solo encargado y dueño (como cargar productos). |

### 7.5 Huecos de la etapa 1 (login y usuarios) — pendientes del dueño

> **Resueltos por el dueño (2026-11-24), aceptando las recomendaciones:** H-19 a) el último dueño activo no se puede desactivar ni bajar de rol (`LAST_ACTIVE_OWNER`); H-20 b) desde afuera no se puede subir de rol ni reactivar usuarios; H-21 c) cada usuario puede cambiar su propia contraseña y está obligado a cambiarla después de que se la crean o resetean; H-22 a) mínimo 8 caracteres.


Aparecieron al escribir el contrato `docs/api/auth-usuarios.md` (sección 6). No estaban en el relevamiento; **ya los resolvió el dueño** (ver la nota de arriba). La columna "Mientras tanto" quedó como registro histórico.

| H | Pregunta | Opciones | Recomendación | Mientras tanto |
|---|---|---|---|---|
| H-19 | ¿Puede quedar el sistema **sin ningún dueño activo**? (Puede haber varios dueños, PA-37.) | a) No: el último dueño activo no se puede desactivar ni bajar de rol. b) Sí: si pasa, se recupera con `owner:reset`. | a). | No se controla; el código de error `LAST_ACTIVE_OWNER` queda reservado. |
| H-20 | Desde afuera, ¿se puede **subir de rol** a alguien o **reactivar** un usuario desactivado? (Crear usuarios y resetear contraseñas ya están bloqueados desde afuera.) | a) Sí, como cualquier edición. b) No: desde afuera solo se desactiva y se cambian nombres. | b): subir de rol o reactivar también "da acceso" a alguien. | Se permite (a), que es lo que decidió el dueño hasta ahora. |
| H-21 | ¿Cada usuario puede **cambiar su propia contraseña**? ¿Se le **obliga a cambiarla** después de que el dueño se la crea o resetea? Hoy el dueño elige y conoce la contraseña de todos. | a) No a las dos. b) Puede cambiarla, sin obligación. c) Puede cambiarla y se le obliga después de crear o resetear. | c). | No se implementa (a). |
| H-22 | **Largo mínimo de la contraseña.** En la PC compartida se cambia de usuario muchas veces por turno. | a) 8 caracteres. b) 6 caracteres. c) Otro. | a): el sistema queda alcanzable desde afuera. | Se usa 8. |

### 7.6 Huecos de la etapa 2 (productos y stock) — resueltos por el dueño

> **Resueltos por el dueño (2026-11-25), aceptando las recomendaciones:** H-23 a) el encargado pone el margen de la categoría solo al crearla, después solo lo cambia el dueño; H-24 a) el costo a mano lo cambian encargado y dueño (en precios); H-25 a) el IVA del producto; H-26 a) se reactivan productos, categorías y subcategorías (encargado y dueño); H-27 a) no se desactiva una categoría con productos activos; H-28 b) en "corrección por conteo" se escribe la cantidad contada; H-29 b) rotura, faltante y consumo propio restan, carga inicial suma, conteo y otro admiten los dos signos; H-30 a) con mínimo 0, los de stock 0 o negativo aparecen en "Para reponer"; H-31 a) se puede desactivar con stock y ajustar un desactivado; H-32 a) de "Varios" se editan nombre e IVA. También se aprueban las propuestas: el empleado ve la lista y la ficha de productos sin costos; el historial de stock y la lista de negativos son solo para encargado y dueño.


Aparecieron al escribir el contrato `docs/api/productos-stock.md` (sección 11, con el detalle de cada opción). No estaban en el relevamiento; **ya los resolvió el dueño** (ver la nota de arriba). La columna "Mientras tanto" quedó como registro histórico.

| H | Pregunta | Opciones | Recomendación | Mientras tanto |
|---|---|---|---|---|
| H-23 | El encargado crea categorías (PA-33), pero toda categoría tiene margen (PRE-02) y el margen solo lo cambia el dueño. ¿Qué margen lleva una categoría que crea el encargado? | a) Lo pone el encargado solo al crearla; después, solo el dueño. b) Un "margen por defecto" que configura el dueño. c) Solo el dueño crea categorías. | a): el encargado ya puede poner cualquier precio a mano (PRE-04). | Solo el dueño crea categorías. |
| H-24 | ¿Quién cambia el **costo a mano** (fuera de una compra), también en el alta? | a) Encargado y dueño, en precios. b) Solo el dueño. c) Nadie después del alta (solo compras y aumentos). | a). | Solo el dueño. |
| H-25 | Costo cargado a mano: ¿con qué IVA se calcula el **costo final**? | a) El del producto. b) Uno que se elige en el formulario. | a): la primera compra lo corrige y la ganancia usa el neto. | a). |
| H-26 | ¿Se pueden **reactivar** productos, categorías y subcategorías? | a) Sí, encargado y dueño. b) Solo el dueño. c) No. | a). | No. |
| H-27 | ¿Se puede **desactivar una categoría o subcategoría con productos activos**? | a) No, primero se mueven o desactivan. b) Sí, los productos siguen a la venta. c) Sí, y se desactivan sus productos. | a). | a). |
| H-28 | ¿El ajuste de stock puede ser **"a una cantidad final"** (lo contado)? | a) Solo sumar/restar. b) En "corrección por conteo" se escribe lo contado. c) Siempre se elige. | b). | a). |
| H-29 | ¿Cada **motivo de ajuste** admite solo sumar o solo restar? | a) Cualquier signo. b) Rotura, faltante y consumo propio restan; carga inicial suma; conteo y otro, los dos. | b). | a). |
| H-30 | "Para reponer" con **mínimo 0**: ¿aparecen los productos con stock 0 o negativo? | a) Sí (literal de PA-26). b) Solo con mínimo > 0. | a). | a). |
| H-31 | ¿Se puede desactivar un producto **con stock** y ajustar uno **desactivado**? | a) Sí a las dos. b) Se desactiva igual, pero para ajustarlo hay que reactivarlo. | a). | Se desactiva; no se ajusta. |
| H-32 | ¿Qué se puede editar del producto **"Varios"**? | a) Nombre e IVA. b) Nada. | a). | b). |

Ya resueltos por lo aprobado (solo para que el dueño lo vea): cambiar costo, margen, IVA o redondeo **no cambia el precio guardado**, solo el sugerido (D7, R3, PA-21, STK-10); el stock lo ajustan encargado y dueño (STK-05).

### 7.7 Huecos de la etapa 3 (ventas) — resueltos por el dueño

> **Resueltos por el dueño (2026-11-25), aceptando todas las recomendaciones (opción a en todas):** H-33 se frena y el cajero confirma el total nuevo; H-34 un producto desactivado no se vende; H-35 no hay líneas de $0; H-36 sí se da vuelto del efectivo en un pago mixto; H-37 QR y transferencia no exceden (vuelto solo en efectivo); H-38 se desactivan todos los medios menos el efectivo; H-39 se puede usar el mismo medio dos veces; H-40 el empleado ve solo la venta que acaba de cobrar; H-41 anular siempre requiere caja abierta; H-42 sin límite de antigüedad para anular; H-43 solo límites técnicos (200 líneas, 10 pagos); H-44 el turno se elige libre al abrir la caja.


Aparecieron al escribir el contrato `docs/api/ventas.md` (sección 12, con el detalle de cada opción). No estaban en el relevamiento; **ya los resolvió el dueño** (ver la nota de arriba). La columna "Mientras tanto" quedó como registro histórico.

| H | Pregunta | Opciones | Recomendación | Mientras tanto |
|---|---|---|---|---|
| H-33 | Un precio (o el % de recargo) **cambió** entre que se armó el carrito y se cobró. | a) Se frena y el cajero confirma el total nuevo. b) Se cobra el nuevo sin frenar y se avisa después. c) Se respeta el precio de cuando se agregó. | a). | a). |
| H-34 | Un producto **se desactivó** con el carrito armado. | a) No se vende; se saca la línea. b) Se vende igual. | a). | a). |
| H-35 | **Líneas de $0** (precio 0, peso que redondea a $0, "Varios" a $0). | a) No se permiten. b) Se permiten. | a). | a). |
| H-36 | **Vuelto con pago mixto** (una parte con tarjeta y el resto con billetes que necesitan vuelto). | a) Se permite. b) Vuelto solo si todo es efectivo. | a). | a). |
| H-37 | **QR o transferencia por más** del total. | a) No: los pagos suman exacto; la diferencia se devuelve por el mismo medio, fuera del sistema. b) Se registra lo transferido y se da vuelto en efectivo. | a). | a). |
| H-38 | ¿Se puede **desactivar el efectivo**? | a) Todos los medios menos el efectivo. b) Todos. | a). | a). |
| H-39 | ¿El **mismo medio dos veces** en una venta (dos tarjetas)? | a) Sí. b) No. | a). | a). |
| H-40 | **Qué ve el empleado** de las ventas y de la caja abierta (cierre a ciegas). | a) Solo la venta que acaba de cobrar. b) Sus ventas del turno sin totales. c) Todo lo del encargado. | a). | a). |
| H-41 | Anular **sin caja abierta** una venta **sin efectivo**. | a) Siempre hace falta caja abierta. b) Solo si tuvo efectivo. | a). | a). |
| H-42 | ¿**Límite de antigüedad** para anular? | a) Sin límite. b) Hasta N días. | a). | a). |
| H-43 | ¿**Máximo de líneas o de monto** por venta? | a) Solo límites técnicos. b) Confirmación sobre $X. | a). | a). |
| H-44 | ¿Se **controla el turno** al abrir la caja? | a) Se elige libremente. b) Se sugiere por la hora. c) No se repite en el día. | a). | a). |

Ya definidos por documentos aprobados (no se preguntan): el empleado puede abrir la caja (matriz, CAJ-01); sin caja abierta no se cobra y la pantalla ofrece abrirla (VEN-13); cantidades 0 o negativas no (modelo, R1); los medios de pago se desactivan y ordenan (CFG-04); recargo solo en crédito (VEN-07, CFG-01); el posnet cobra el monto con recargo (H-13).

### 7.8 Huecos de la etapa 4 (caja) — resueltos por el dueño

Aparecieron al escribir el contrato `docs/api/caja.md` (sección 17, con el detalle de cada opción). No estaban en el relevamiento. **Resueltos por el dueño (2026-11-26), aceptando todas las recomendaciones**: H-45 a) sin límite, la pantalla confirma el monto; H-46 a) el empleado ve "cerrada" y lo que contó; H-47 a) sin caja abierta no hay movimientos; H-48 a) la nota no es obligatoria; H-49 a) caja vieja abierta: solo aviso; H-50 a) se puede cerrar contando $0; H-51 c) el aporte de cambio va en el efectivo inicial y al abrir se muestra lo contado en el cierre anterior (solo a encargado y dueño, decisión del 2026-11-26); H-52 a) encargado y dueño ven el esperado de la caja abierta; H-53 a) una salida puede dejar el esperado negativo. La columna "Mientras tanto" quedó como registro.

| H | Pregunta | Opciones | Recomendación | Mientras tanto |
|---|---|---|---|---|
| H-45 | **Diferencia grande al cerrar:** ¿sin límite o se pide confirmación? | a) Sin límite, solo se informa; la pantalla pide confirmar el monto escrito ("¿Contaste $ 7.400?") sin mirar el esperado. b) Sobre $X el servidor no cierra y pide volver a contar. c) b) solo para encargado y dueño. | a): con b), probando montos se adivina el esperado. | a). |
| H-46 | **¿Qué ve el empleado después de cerrar?** | a) "Caja cerrada" y lo que contó. b) Además "con / sin diferencia", sin monto. c) El monto de la diferencia. | a): b) y c) contradicen CAJ-05 y H-40. | a). |
| H-47 | **¿Movimientos de caja sin caja abierta?** | a) No, primero se abre una caja (como H-03). b) Sí, sin caja (no entran en ningún arqueo). c) En la última caja cerrada. | a). | a). |
| H-48 | **¿Nota obligatoria si hay diferencia?** | a) No; la lista muestra la diferencia y cuántas notas tiene. b) Sí desde $X: la caja queda "pendiente de revisar" hasta que se agregue una nota. | a). | a). |
| H-49 | **Caja abierta de un día anterior al arrancar.** | a) Solo aviso; se sigue vendiendo en esa caja. b) Aviso y no se vende hasta cerrarla. c) b) y cualquier usuario puede cerrar una caja vieja (cambia H-04). | a): es lo que dice NF-18; con b) el kiosco puede quedar sin vender si no hay encargado. | a). |
| H-50 | **¿El contado puede ser $0?** | a) Sí. b) No, mínimo $1. | a), con la confirmación de H-45. | a). |
| H-51 | **Aporte de cambio al abrir** distinto del efectivo inicial (y plata que se saca entre un cierre y la apertura siguiente, que hoy no queda en ninguna caja). | a) No: el efectivo inicial incluye el cambio; los aportes del turno son movimientos. b) Se cargan aparte al abrir. c) a), y el detalle muestra a encargado y dueño lo contado en el cierre anterior al lado del efectivo inicial. | c). | a). |
| H-52 | **¿Encargado y dueño ven el esperado de una caja abierta** ("cómo va")? | a) Sí, en el detalle; el formulario de cierre no lo muestra. b) No, recién al cerrar. | a): ya ven todas las partes de la cuenta. | a). |
| H-53 | **¿Una salida puede dejar el esperado negativo?** | a) Sí, como la devolución por anulación: aparece en el arqueo. b) Se rechaza si supera el esperado actual. | a). | a). |

### 7.9 Huecos de la etapa 5 (proveedores y compras) — H-54 a H-71 resueltos por el dueño

> **Resueltos por el dueño (2026-11-27):** H-65 a) la **devolución de plata del proveedor** (por ejemplo, tras anular una compra pagada) se registra con un movimiento "Devolución del proveedor" que, en un solo paso, suma a la caja y baja el saldo a favor del kiosco (descartadas: b) dos pasos a mano, ajuste + ingreso "Otro"; c) no registrarlo); H-66 a) en una **compra anulada** se pueden **agregar y borrar fotos** (son documentación, por ejemplo la nota de crédito del proveedor). Detalles de la devolución, aceptando todas las recomendaciones: H-67 b) entra por los 4 orígenes de un pago y solo el efectivo de la caja toca la caja (local, caja abierta, de hoy); los demás también desde afuera y con fecha pasada; H-68 b) puede superar el saldo a favor con confirmación explícita mostrando el saldo que quedaría; H-69 a) es suelta, sin vínculo con la compra; H-70 a) la registran encargado y dueño, también con el proveedor desactivado; H-71 a) no se anula ni se edita: se corrige con un ajuste del dueño y, si entró efectivo, una salida "Otro" en la caja abierta. Contrato: `docs/api/proveedores.md` 15 y 16.
>
> **Resueltos por el dueño (2026-11-26), aceptando todas las recomendaciones:** H-54 borrar adjuntos: encargado y dueño, con auditoría; H-55 se puede anular una compra pagada (los pagos quedan y el saldo puede quedar a favor del kiosco); H-56 un pago puede superar la deuda, con confirmación; H-57 no se compra un producto desactivado; H-58 CUIT repetido con confirmación; H-59 un proveedor con saldo se puede desactivar (no recibe compras, sí pagos y ajustes); H-60 se permite comprar productos de otro proveedor habitual sin cambiarlo; H-61 fecha de comprobante pasada, nunca futura; H-62 saldo inicial solo el dueño, con cualquier signo; H-63 línea de costo $0 permitida sin pisar el costo; H-64 mismo producto en dos líneas, queda el costo de la última.

Aparecieron al escribir los contratos `docs/api/compras.md` (sección 12, con el detalle de cada opción) y `docs/api/proveedores.md`. No estaban en el relevamiento; **ya los resolvió el dueño** (ver la nota de arriba). La columna "Mientras tanto" quedó como registro histórico (en H-54, la ruta de borrado ya está en `compras.md` 8.4).

| H | Pregunta | Opciones | Recomendación | Mientras tanto |
|---|---|---|---|---|
| H-54 | ¿Se puede **borrar un adjunto** de una compra? | a) No, solo se agregan. b) Sí, encargado y dueño, con auditoría; el archivo se borra del disco. c) Como b), solo el dueño. | b). | a) (no hay ruta). |
| H-55 | **Anular una compra ya pagada** (total o parcialmente). ¿Y desde afuera? | a) Se anula igual; los pagos quedan y el saldo puede quedar a favor del kiosco hasta cargar la compra corregida. b) No se anula si tuvo "pagar ahora". c) a) y se revierten solos los pagos de "pagar ahora". Desde afuera: i) sí; ii) no. | a) + i). | a) + i). |
| H-56 | ¿Un **pago puede superar la deuda** (saldo a favor)? | a) Sí, sin aviso. b) No. c) Sí, con confirmación. | c). | c). |
| H-57 | ¿Se puede **comprar un producto desactivado**? | a) No; se reactiva primero. b) Sí, sigue desactivado. c) Sí, y lo reactiva. | a). | a). |
| H-58 | ¿Dos **proveedores con el mismo CUIT**? | a) No, único. b) Sí, con confirmación. c) Sin control. | b). | b). |
| H-59 | **Proveedor desactivado** con saldo o productos: ¿se puede? ¿recibe compras y pagos? ¿se reactiva? | a) Sí; conserva saldo y productos; no recibe compras ni se asigna, sí pagos y ajustes; se reactiva (encargado y dueño). b) No con saldo ≠ 0. c) a) y se quita de sus productos. | a). | a). |
| H-60 | ¿Una compra puede tener **productos de otro proveedor** (o sin habitual)? | a) Sí, el habitual no cambia (aviso en pantalla). b) a), y si no tenía habitual queda este. c) La compra cambia el habitual. d) No. | a). | a). |
| H-61 | **Fecha del comprobante** distinta de hoy, y fecha de los pagos. | a) Cualquier fecha pasada, no futura (por defecto hoy); el pago con efectivo de la caja siempre es de hoy. b) Solo hoy. c) Cualquiera. | a). | a). |
| H-62 | **Saldo inicial:** ¿quién y con qué signo? | a) Solo el dueño, positivo o negativo. b) Encargado y dueño. c) Solo positivo. | a). | a). |
| H-63 | **Línea con costo $ 0** (bonificación) y compra de $ 0. | a) Se permite y no pisa el costo del producto; compra de $ 0 no. b) No se permite: se suman las unidades a la línea. c) Se permite y pisa el costo. | a). | a). |
| H-64 | ¿El **mismo producto en dos líneas** de una compra? | a) Sí; queda el costo de la última línea con costo > 0. b) No. | a). | a). |
| H-65 | **Devolución de plata del proveedor** tras anular una compra pagada. | a) Un movimiento "Devolución del proveedor" que suma a la caja y baja el saldo a favor, en un paso. b) Dos pasos a mano (ajuste + ingreso "Otro"). c) No registrarlo. | a). | **Resuelta (2026-11-27): a).** |
| H-66 | **Fotos en una compra anulada.** | a) Se pueden agregar y borrar (documentación). b) La compra anulada queda congelada. | a). | **Resuelta (2026-11-27): a)** (ya funcionaba así). |
| H-67 | **Devolución: ¿por dónde puede entrar la plata?** | a) Solo efectivo que entra a la caja. b) Los 4 orígenes de un pago (solo el efectivo de la caja toca la caja; los otros, también desde afuera y con fecha pasada). c) a), y lo demás como ajuste del dueño. | b). | **Resuelta (2026-11-27): b)** (`proveedores.md` 15.2, 15.3). |
| H-68 | **Devolución mayor que el saldo a favor** (o con saldo 0 o con deuda). | a) No, solo hasta el saldo a favor. b) Sí, con confirmación (como H-56). c) Sin control. | b). | **Resuelta (2026-11-27): b)** (`proveedores.md` 15.4 paso 7). |
| H-69 | **¿La devolución se vincula a una compra anulada?** | a) No, es suelta. b) Opcionalmente, a una compra anulada del mismo proveedor. c) Siempre, y hasta lo pagado de esa compra. | a). | **Resuelta (2026-11-27): a)** (`proveedores.md` 15.3). |
| H-70 | **¿Quién registra la devolución?** ¿Con proveedor desactivado? | a) Encargado y dueño, también con proveedor desactivado. b) Solo el dueño. c) a), pero no con proveedor desactivado. | a). | **Resuelta (2026-11-27): a)** (`proveedores.md` 15.2). |
| H-71 | **¿Cómo se corrige una devolución mal cargada?** | a) Como los pagos: ajuste del dueño y, si entró a la caja, salida "Otro". b) Ruta nueva para anular la devolución. | a). | **Resuelta (2026-11-27): a)** (`proveedores.md` 15.2). |

Ya definidos por documentos aprobados (no se preguntan): alta, edición y desactivación de proveedores por encargado y dueño (PRV-06, matriz); el empleado no accede a proveedores, compras ni adjuntos (matriz); saldo inicial y correcciones con motivo, solo el dueño (plan, sección 5 punto 5); el pago con efectivo de la caja genera la salida de caja y no se hace desde afuera (CAJ-07, PRV-06, ADR 003); anular revierte stock y deuda, no costos (COM-09, PA-25); unidades por bulto: queda la última usada (H-07 a); otros cargos a la deuda y no al costo (H-16 a); pedido sugerido con "al menos 1" y sin guardar pedidos (H-08 b, H-12 a); el precio de venta no cambia con la compra en la etapa 5 (plan, R3).

### 7.10 Huecos de la etapa 6 (precios) — H-72 a H-76 resueltos por el dueño

> **Resueltos por el dueño (2026-11-27), aceptando todas las recomendaciones:** H-72 a) en un aumento **sobre costo**, el precio cambia **solo si el calculado (sugerido) es más alto** que el actual; si no, queda igual, y el costo sube igual; H-73 a) **solo productos activos**; H-74 c) se eligen por **proveedor o categoría**, con **subcategoría opcional**, y en la vista previa se pueden **destildar productos sueltos** antes de confirmar (los destildados no se tocan); H-75 a) **tope de 100 %** por aumento (si hace falta más, se hacen dos); H-76 a) la **compra siempre se guarda**; al guardarla aparece el aviso con el sugerido; si se cierra sin decidir, el precio queda como estaba y se puede decidir **después desde el detalle de la compra**, mientras el costo siga siendo el de esa compra; si el precio de hoy queda **a pérdida**, se marca **en rojo**. Contrato: `docs/api/precios.md` (sección 12, con dónde quedó cada una) y ADR 007.

Aparecieron al escribir el contrato `docs/api/precios.md`. No estaban en el relevamiento; **ya los resolvió el dueño** (ver la nota de arriba y `relevamiento.md` "Etapa 6"). La tabla conserva las opciones como registro.

| H | Pregunta | Opciones | Recomendación | Decisión |
|---|---|---|---|---|
| H-72 | **Aumento sobre costo y precios puestos a mano:** si el producto tenía un precio más alto que el sugerido nuevo, ¿qué pasa? | a) El precio pasa al sugerido solo si es más alto que el actual; si no, queda igual (el costo sube igual). b) El precio pasa siempre al sugerido, aunque baje. c) El precio sube el mismo % que el costo, sin mirar el margen. | a): respeta "solo aumentos" (PA-23) y el margen. | **a)** (2026-11-27). |
| H-73 | ¿Los **productos desactivados** entran en un aumento masivo? | a) No, solo activos. b) Sí, todos. c) Se elige en cada aumento. | a): no se venden; al reactivar uno se revisa su precio. | **a)** (2026-11-27). |
| H-74 | ¿Cómo se **eligen los productos** del aumento? | a) Todo un proveedor o toda una categoría. b) a) más una subcategoría. c) b) más destildar productos en la vista previa. | c): un proveedor no siempre aumenta todo igual. | **c)** (2026-11-27). |
| H-75 | ¿**Tope** para el porcentaje del aumento? | a) Hasta 100 %. b) Hasta 100 % y confirmación extra desde 30 %. c) Sin tope propio. | a): la vista previa ya muestra cada precio. | **a)** (2026-11-27). |
| H-76 | **Precio después de una compra:** ¿cuándo se decide? | a) En el aviso al guardar; si se cierra, queda igual y se decide después desde el detalle de la compra mientras el costo siga siendo el de esa compra. b) Solo en el aviso; después, en Precios. c) Antes de guardar: la compra no se guarda sin decidir. | a): la compra siempre se guarda y nadie decide con apuro. | **a)** (2026-11-27). |

Ya definidos por documentos aprobados (no se preguntan): encargado y dueño hacen aumentos (matriz), también desde afuera (`relevamiento.md` "Etapa 1"); solo aumentos, con vista previa, sobre costo o precio (PA-23); venta a pérdida con confirmación explícita (cierre de la etapa 2), también para el precio elegido después de una compra; el encargado ve costos en compras y precios y el empleado nunca (PA-03, PRE-08); el historial de precios lo ven encargado y dueño, como el de stock.

### 7.11 Huecos de la etapa 7 (reportes y Excel) — H-77 a H-81 resueltos por el dueño

> **Resueltos por el dueño (2026-12-02), aceptando todas las recomendaciones:** H-77 b) **resumen de "Varios" por vendedor** (cantidad e importe de cada persona) **dentro del reporte de "Varios"**, sin pantalla nueva (resuelve la deuda B4 de la etapa 3); H-78 b) la **deuda con proveedores también "a una fecha"** (suma de la cuenta corriente hasta ese día); **stock valorizado y "Para reponer", solo hoy**; H-79 c) **más vendidos con unidades e importe**, ordenado por importe y con opción de ordenar por cantidad; H-80 a) la diferencia de caja se le cuenta a **quien abrió la caja**, y en el detalle se ven **los dos nombres** (quién abrió y quién cerró); H-81 a) rango de **hasta 366 días** por reporte. Además, el **visor de auditoría solo para el dueño queda para más adelante** (no entra en la etapa 7; deuda en `plan.md`, etapa 8). Contrato: `docs/api/reportes.md` (sección 11, con dónde quedó cada una) y ADR 008.

Aparecieron al escribir el contrato `docs/api/reportes.md` y el ADR 008. No estaban en el relevamiento; **ya los resolvió el dueño** (ver la nota de arriba y `relevamiento.md` "Etapa 7"). **H-77 era la deuda B4** de la revisión de seguridad de la etapa 3. Ninguna cambia tablas. La tabla conserva las opciones como registro.

| H | Pregunta | Opciones | Recomendación | Decisión |
|---|---|---|---|---|
| H-77 | **¿Hace falta ver las ventas de "Varios" por vendedor?** (deuda B4) Hoy la lista de ventas marca "con Varios", pero no hay un total por persona. | a) No: alcanza con la lista de "Varios" (REP-08), que muestra quién vendió cada uno y se filtra por persona. b) Sí, dentro del mismo reporte de "Varios": un resumen con cantidad e importe por vendedor. c) b) y además qué parte de lo vendido por cada persona fue "Varios" (%). | b): sale de la misma consulta y deja ver si alguien usa "Varios" mucho más que el resto. | **b)** (2026-12-02). |
| H-78 | **Stock valorizado, deuda con proveedores y para reponer muestran cómo está todo hoy. ¿Hace falta verlos a una fecha pasada?** | a) No, los tres muestran hoy (para guardar una foto, se exporta a Excel). b) La deuda con proveedores también a una fecha; stock valorizado y para reponer, solo hoy. c) Los tres a una fecha pasada (reconstruidos con los historiales). | b): la deuda a una fecha sale exacta y fácil; reconstruir stock y costos pasados es mucho más trabajo y puede no coincidir con lo que había de verdad. | **b)** (2026-12-02). |
| H-79 | **"Más vendidos": ¿según qué?** | a) Cantidad de unidades. b) Importe vendido (con IVA, después del descuento, sin recargo). c) Las dos columnas, ordenado por importe y con opción de ordenar por cantidad. | c): las unidades no se comparan entre productos por kg y por unidad; el importe sí. | **c)** (2026-12-02). |
| H-80 | **Diferencias de caja por empleado: ¿a quién se le cuenta la diferencia** cuando una persona abre la caja y otra la cierra (H-04)? | a) A quien abrió (en el detalle se ven los dos nombres). b) A quien cerró. c) Dos resúmenes, uno por cada uno. | a): quien abre declara el efectivo inicial y atiende el turno; si no, al encargado se le cargarían las cajas ajenas que cierra. | **a)** (2026-12-02). |
| H-81 | **¿Hasta cuántos días se puede pedir un reporte de una vez?** | a) Hasta 1 año (366 días). b) Hasta 3 meses (92 días). c) Sin tope. | a): un año sale en segundos y alcanza para comparar meses; sin tope, un rango enorme por error puede poner lenta la PC del mostrador. | **a)** (2026-12-02). |

Ya definidos por documentos aprobados (no se preguntan; detalle en `reportes.md` 10): la ganancia usa el costo **congelado al vender** (regla 4 de ventas, D5); el encargado ve la deuda con proveedores (REP-06); ganancia y stock valorizado solo el dueño (matriz, PA-03); el empleado no ve reportes; los reportes se ven desde afuera (ADR 003); anuladas fuera, recargo aparte, "Varios" aparte (regla 1, PA-31, H-09 a); stock a costo neto con negativos aparte (H-17 a, REP-04); "sin movimiento" = sin ventas en el rango (PA-34); la categoría es la actual del producto (D8).

### 7.12 Huecos de la etapa 8 (instalación, copias, importación y auditoría) — H-82 a H-88 resueltos por el dueño

> **Resueltos por el dueño (2026-12-06), aceptando todas las recomendaciones:** H-82 a) en un producto que ya existe, la planilla **cambia todo menos el stock** (nombre, categoría, unidad, IVA, costo, precio, mínimo y bulto; el margen propio solo si importa el dueño); cada cambio de costo o precio queda en el historial de precios como **"Importación"** y se ve **antes → después en la vista previa**; la planilla **puede bajar precios**: las bajas quedan **a la vista** en la vista previa (aviso, contador y filtro), sin confirmación aparte (la de venta a pérdida sigue como siempre); H-83 a) en la vista previa se **escribe el margen de cada categoría nueva**, también el encargado (es el margen inicial, H-23); H-84 b) los productos **sin código** se buscan por **nombre igual sin mayúsculas ni acentos**: uno → se actualiza; varios → error en esa fila; ninguno → se crea; H-85 a) se **importan las filas sin errores** y las demás quedan listadas para corregir y volver a importar; H-86 b) filtros del visor de auditoría: **fechas, persona, tipo de acción, puerta (local o remota) y buscar un registro puntual** (por ejemplo "venta 1532"). Además el dueño **aceptó las tres decisiones prudentes** de la importación: **no se reactivan** productos, categorías ni subcategorías desactivados; un producto **repetido en la planilla** es error en **todas** esas filas; una **celda vacía nunca borra** un valor. Contratos: `docs/api/importacion-productos.md` (sección 14, con dónde quedó cada una) y `docs/api/copias-y-auditoria.md` (sección 8).

Aparecieron al escribir el ADR 006 y esos dos contratos. No estaban en el relevamiento; **ya los resolvió el dueño** (ver la nota de arriba y `relevamiento.md` "Etapa 8"). **Ninguna cambia tablas.** La tabla conserva las opciones como registro.

| H | Pregunta | Opciones | Recomendación | Decisión |
|---|---|---|---|---|
| H-82 | **Importación: ¿qué cambia la planilla en un producto que ya existe?** H-14 dice "se actualiza", pero no qué. Ojo: con la planilla se pueden **bajar** muchos precios de una vez, y las bajas masivas quedaron afuera (PA-23, que habla de aumentos por %). | a) Todo lo que traiga la planilla menos el stock: nombre, categoría, unidad, IVA, costo, precio, mínimo y bulto (el margen propio solo si importa el dueño); cada cambio de costo o precio queda en el historial como "Importación". b) Solo los datos generales (nombre, categoría, unidad, IVA, mínimo, bulto): costos y precios de los existentes no se tocan. c) Como a), pero los precios solo cambian si **suben**. | a): sirve para corregir la carga inicial con la misma planilla, y cada cambio se ve antes/después en la vista previa y queda en el historial. | **a)** (2026-12-06). Bajas de precio a la vista, sin confirmación aparte. |
| H-83 | **Importación: categoría nueva.** Toda categoría necesita un margen (PRE-02). Si la planilla trae una categoría que no existe (se crea, H-14), ¿qué margen lleva? | a) En la vista previa se escribe el margen de cada categoría nueva (lo puede hacer el encargado: es el margen inicial, H-23). b) Un solo margen para todas las categorías nuevas de esa importación. c) Una columna "Margen de la categoría" en la planilla. | a): suelen ser pocas por vez, cada una queda con su margen y no se repite el dato en cada fila. | **a)** (2026-12-06). |
| H-84 | **Importación: productos sin código de barras** (fiambres, pan, sueltos). ¿Cómo se sabe si ya existen? | a) Siempre se crean como nuevos. b) Se buscan por nombre igual (sin mayúsculas ni acentos) entre los que no tienen código: si hay uno se actualiza, si hay varios es un error de esa fila, si no hay se crea. c) Las filas sin código no se importan. | b): así volver a importar la misma planilla no duplica esos productos. | **b)** (2026-12-06). |
| H-85 | **Importación: filas con errores.** ¿Se importan las demás? | a) Sí: se importan las filas sin errores; las otras quedan listadas para corregirlas en Excel y volver a importar. b) No: hasta que se corrijan todas, no se importa nada. | a): con cientos de productos, un error de tipeo no frena todo, y volver a importar la planilla corregida no duplica nada. | **a)** (2026-12-06). |
| H-86 | **Visor de auditoría (solo el dueño): ¿qué filtros necesita?** Columnas propuestas: fecha y hora, persona, acción, registro, puerta (local o remota) e IP, y el detalle al tocar una fila. | a) Fechas, persona y tipo de acción. b) a) + puerta + buscar un registro puntual (por ejemplo "venta 1532"). c) Solo fechas. | b): sale con los índices que ya existen y responde las preguntas típicas ("¿quién anuló la venta 1532?", "¿alguien intentó entrar desde afuera?"). | **b)** (2026-12-06). |

> **Decisiones del dueño del 2026-12-10 (copias cifradas, después de la revisión de `seguridad`):** (1) los **empleados usan la misma sesión de Windows** donde corre Google Drive con las copias, así que el hallazgo **A1** (un empleado podría copiar una copia de seguridad y ver costos, ganancia y hashes de contraseñas) queda en **Alto**; (2) **se cifran las copias** con clave pública: la PC solo tiene la clave **pública** (cifra, no abre); la **privada** la guarda el dueño **fuera de la PC en dos lugares** (una en su casa, en papel o pendrive, y otra en otro lugar); **prueba de restauración cada mes**. Si se pierden las dos copias de la clave privada, **no se puede abrir ninguna copia**: el dueño lo aceptó. Sin clave pública **no se hacen copias** (nunca sin cifrar). Diseño: ADR 006 6.7; contrato: `docs/api/copias-y-auditoria.md` (2.2, 2.3, 5, 8.1); `relevamiento.md` "Etapa 8: copias cifradas". **También el 2026-12-10, el dueño resolvió H-87 a)** (banda amarilla **solo para el dueño** si pasaron **más de 31 días** sin una prueba de restauración que salió bien, o si la última falló) **y H-88 b)** (la segunda copia de la clave privada se prueba **cada 6 meses**), y decidió agrupar en el menú un ítem **"Sistema"** con Copias, Auditoría, Usuarios y Configuración (cada ítem solo para los roles que ya lo veían).

| H | Pregunta | Opciones | Recomendación | Decisión |
|---|---|---|---|---|
| H-87 | **Prueba mensual de restauración: ¿la pantalla avisa cuando pasó un mes sin probar?** La PC no puede comprobar que una copia cifrada se abre (no tiene la clave privada); solo lo prueba el dueño con su clave (`npm run backup:test-restore`, ADR 006 6.7.9). | a) Sí, **solo al dueño**: banda amarilla en todas las pantallas si pasaron **más de 31 días** desde la última prueba que salió bien (o si la última falló), hasta que haga una que salga bien; no frena nada. b) No: solo se ve la fecha de la última prueba en la pantalla "Copias". c) Como a), pero también al encargado. | a): la prueba es fácil de olvidar y, si la clave o las copias fallan, se descubre el día que hacen falta. Solo al dueño, porque es el único que tiene la clave. | **a)** (2026-12-10). |
| H-88 | **¿Cada cuánto se prueba la segunda copia de la clave privada** (la del "otro lugar")? La prueba mensual usa la primera. | a) Una vez por año (en la prueba de ese mes se usa la copia 2). b) Cada 6 meses. c) Solo al instalar. | a), con la copia 2 en papel (dura más que un pendrive guardado años); si la copia 2 es un pendrive, b). No cambia el sistema: es un paso del manual. | **b)** (2026-12-10): cada 6 meses. |

Ya definidos por documentos aprobados (no se preguntan): importan encargado y dueño, se crean las categorías que falten y la vista previa es obligatoria (H-14 a); el stock de los productos que ya existen **se ignora** (decidido 2026-11-18, `plan.md` 5); importar se puede desde afuera (`relevamiento.md` "Etapa 1"); copias al cerrar cada caja y al arrancar si la última tiene más de 12 h, en una carpeta que sube Google Drive para escritorio (NF-04, PA-35); retención H-18 b; estado de las copias para encargado y dueño (plan, etapa 8); el visor de auditoría es solo del dueño (2026-12-02). **Decisiones prudentes de la importación, aceptadas por el dueño (2026-12-06):** no se reactivan desactivados; producto repetido en la planilla = error en todas esas filas; celda vacía nunca borra un valor (`importacion-productos.md` 3.2, 4.1, 4.2, 4.4). Decisiones técnicas (no de negocio) en el ADR 006: restaurar solo desde la PC (nunca desde la web), y los datos que hay que pedirle al cliente (ADR 006 sección 13, que ahora incluye quién guarda las dos copias de la clave privada). Las copias **ya no van sin cifrar**: lo decidió el dueño el 2026-12-10 (nota de arriba; herramienta y procedimiento en ADR 006 6.7).

### 7.13 Huecos de la etapa 9 (acceso remoto con Tailscale) — H-89 y H-90 resueltas por el dueño

> **Ya decidido por el dueño (2026-11-18, `plan.md` 5):** el **titular** de la cuenta de Tailscale es **el dueño del kiosco** (no el desarrollador) y se autorizan **el celular del dueño y el del encargado**, más la PC del kiosco. Registrado en el ADR 009.
>
> **Resueltas por el dueño (2026-12-18):** **H-89 a)** el encargado entra con **su propia cuenta** de Tailscale, con verificación en dos pasos por **app autenticadora o passkey (no SMS)** y rol **Miembro** en el tailnet (no Administrador). **H-90 c) postergar:** la etapa 9 se termina y se prueba con los tests automáticos, pero **en el kiosco el acceso remoto queda apagado** (`REMOTE_ENABLED=false`, el valor por defecto; Tailscale no se instala) hasta que el dueño elija el plan. Qué queda listo y cómo se prende: ADR 009 sección 14. La prueba con Tailscale real queda pendiente de esa decisión (`plan.md`, "Pendiente antes de la entrega").
>
> **Nota de `seguridad` para cuando se elija el plan:** las fuentes se **contradicen** sobre si la **aprobación manual de dispositivos y de usuarios** está en el plan gratuito; hay que **confirmarlo antes de elegir** (sin esa aprobación, la política del tailnet queda como única barrera de red; ADR 009 sección 2).

Aparecieron al escribir el ADR 009 (tarea 1 de la etapa 9). No estaban en el relevamiento. **No cambian tablas, ni la API, ni la pantalla:** solo la política del tailnet (ADR 009 sección 3) y el costo. Las dos ya están resueltas (nota de arriba).

| H | Pregunta | Opciones | Recomendación | Decisión |
|---|---|---|---|---|
| H-89 | **¿Con qué usuario de Tailscale entra el celular del encargado?** Tailscale reconoce a cada persona por una cuenta de Google, Microsoft o Apple. El dueño ya decidió que el celular del encargado entra; falta con qué cuenta. | a) Con **su propia cuenta** (con verificación en dos pasos), invitada al tailnet del dueño: la política nombra a los dos; la auditoría guarda de quién es cada celular; para sacarle el acceso se borra su usuario o su celular. Cuenta como un usuario más del plan (H-90). b) Con **la cuenta del dueño**: el dueño entra una vez en el celular del encargado. Un usuario menos, pero para Tailscale los dos celulares son "del dueño" (la auditoría igual guarda la IP de cada celular y el usuario del sistema que entró) y en el celular del encargado queda abierta la cuenta del dueño en la app de Tailscale. c) El celular del encargado como **equipo con etiqueta**, dado de alta por el dueño con una clave de un solo uso: no necesita cuenta propia ni la del dueño, pero Tailscale no informa de quién es (solo la IP) y su clave no vence sola. | **a)**: cada persona con su llave; sacarle el acceso al encargado no toca nada del dueño, y la auditoría distingue los celulares sin depender de la IP. | **Resuelta (2026-12-18): a)**, con verificación en dos pasos por app autenticadora o passkey (no SMS) y rol Miembro. |
| H-90 | **¿Qué plan de Tailscale se usa?** Según la página de precios de Tailscale (consultada en diciembre de 2026; **a confirmar al contratar**): el plan gratuito "Personal" (hasta 6 usuarios) **es solo para uso no comercial**; el plan pago más chico ("Standard") cuesta alrededor de **USD 8 por usuario por mes**. Un kiosco es un negocio. | a) **El plan pago más chico**, con 2 usuarios (si H-89 es a) o 1 (si es b o c). b) **El plan gratuito**, aceptando que no cumple las condiciones de Tailscale: podrían cortar la cuenta y con eso el acceso remoto (la venta no se ve afectada). c) **Postergar** el acceso remoto: la etapa se termina y se prueba, pero en el kiosco queda apagado (`REMOTE_ENABLED=false`) hasta decidir. | **a)**: es poca plata frente al riesgo de quedarse sin acceso remoto de un día para el otro, y deja todo en regla. | **Resuelta (2026-12-18): c)** postergar; acceso remoto apagado en el kiosco hasta elegir el plan (ADR 009 sección 14). Antes de elegir, confirmar la aprobación manual de dispositivos y usuarios en ese plan. |

Ya definidos por documentos aprobados (no se preguntan): quién entra desde afuera y qué se puede hacer (sección 3, ADR 003 punto 6); sesión remota de 4 h (USR-07); el empleado no entra desde afuera; ajuste de stock y hora de corte solo desde el local (`relevamiento.md` "Etapa 2: cierre"); sin puertos abiertos en el router (NF-14); la venta no depende de internet ni de Tailscale (NF-17). **Decisiones técnicas (no de negocio) en el ADR 009:** política del tailnet cerrada (solo `tcp:443` a la PC), sin Funnel, sin Tailscale SSH, sin exit nodes ni subnet routers, vencimiento de 180 días para los celulares, Tailscale en la PC manejado solo por el administrador de Windows, y el procedimiento ante un celular perdido (no hace falta un botón nuevo para cerrar sesiones).
