# Changelog

Lo que se agrega en cada etapa del proyecto. El plan completo está en [`docs/plan.md`](docs/plan.md).

## Etapa 8: Instalación, copias de seguridad, importación y auditoría (en curso)

Parte del backend (API y scripts de instalación). Falta el frontend, la verificación en Windows (ADR 006 sección 10) y el manual.

### Agregado

- **Copias de seguridad** (ADR 006, `docs/api/copias-y-auditoria.md`). `pg_dump` con el usuario de solo lectura (la contraseña viaja en `PGPASSWORD`, nunca en la línea de comandos ni en el registro), escrito en una carpeta temporal, verificado con `pg_restore --list` y renombrado a `bases\kiosco_AAAAMMDD-HHMMSS_<motivo>.dump`; **espejo incremental** de los adjuntos (`adjuntos\`, y `adjuntos-borrados\` por 30 días); retención H-18 b con protecciones contra relojes mal puestos; una copia por vez (más una pendiente) con archivo de bloqueo; copia al cerrar cada caja, al arrancar si la última tiene más de `BACKUP_MAX_AGE_HOURS` y un control cada 30 minutos; `npm run backup:now`; segunda copia opcional (`BACKUP_EXTRA_DIR`). `GET /api/backups/status` (encargado y dueño; el empleado ve solo el resultado) y el campo `backup` en la respuesta del cierre de caja. Si la configuración falta o falla, la API arranca igual y el estado dice `NOT_CONFIGURED`: un error de copias nunca frena la venta.
- **Importación de productos desde Excel** (`docs/api/importacion-productos.md`): plantilla `.xlsx`, vista previa y confirmación con huella, lectura de la planilla en un `worker_thread` con límites de tamaño, memoria, tiempo y "bomba zip"; categorías nuevas con margen; `PriceChange` con origen `IMPORT`; avisos de baja de precio; productos sin código por nombre; las filas con error no frenan las demás; reintentos con `clientRequestId`.
- **Visor de auditoría** solo para el dueño (`GET /api/audit-logs` y `/api/audit-logs/:id`), con filtros de fechas, persona, acción, puerta y registro puntual; sin contraseñas, hashes ni tokens.
- **Servicio de Windows** (`deploy/windows/`): XML de WinSW, `install-service.ps1` (cuenta `kiosco-svc`, permisos, servicio), `update-db.ps1` (migraciones y permisos con el usuario dueño de las tablas) y `firewall.ps1`. Sin contraseñas en el repo.
- **En producción la API sirve las pantallas compiladas** (`apps/web/dist`) en el mismo puerto; si no están compiladas, no arranca y lo dice.

### Cambios

- **Parada ordenada**: con `SIGINT`/`SIGTERM` la API deja de aceptar pedidos, termina los que están en curso, corta limpia una copia en curso (borra su temporal) y cierra la base. Al arrancar espera a que PostgreSQL responda (hasta ~1 minuto).
- **Worker de bcrypt** (deudas B1 y B2): tiempo máximo de 10 segundos por operación (si se pasa, esa operación y las pendientes dan `503 SERVER_BUSY` y el worker se **reinicia**, porque bcrypt no se puede cancelar) y una sola función de "se cayó" (`error`, `exit` y corte por tiempo) que rechaza lo pendiente una sola vez.
- **Errores `P0001` de los triggers** de la base: `500` genérico y registro con el detalle (es un error del backend, no del usuario).
- `AUDIT_ACTIONS` suma `PRODUCT_IMPORT`, `CASH_MOVEMENT_IN/OUT`, `SUPPLIER_OPENING_BALANCE` y `SUPPLIER_ACCOUNT_ADJUST` (ya se escribían, faltaban en la lista); `shared` suma `AUDIT_ACTION_LABELS` y `AUDIT_RECORD_SEARCH_TYPES`.
- `read-excel-file` y `fflate` pasan a `dependencies` de la API (versión exacta).

### Documentación (en curso)

- **Manual de instalación en Windows** (`docs/instalacion/`, guías 01 a 13): preparar la PC, PostgreSQL 16, Node 24 y el código, base y usuarios con `setup-database.sql`, `.env`, migraciones con `update-db.ps1`, datos de producción, servicio con WinSW, firewall e IP fija, copias con Google Drive y pendrive, comprobación de arranque y tablet.
- **Actualizar el sistema** (lista de control de la guía 09) y **restaurar una copia** (guía 10, con advertencias y prueba previa en otra base).
- **`owner:reset` en la PC** (guía 11), **UPS y corte de luz** (guía 12) y **lista de datos del cliente**, imprimible (guía 13).
- **Manual de uso**, guías 37 a 39: importar productos desde Excel (plantilla, qué cambia en un producto que ya existe, bajas de precio, productos sin código, categorías nuevas, filas con error), copias de seguridad (cuándo, dónde, cuánto y qué significa cada aviso) y auditoría (solo dueño, filtros y búsqueda de un registro). La guía 05 apunta al procedimiento de Windows. Índice y roles actualizados.
- **README raíz**: camino C (la PC del kiosco) y los scripts `db:seed:production`, `db:grants` y `backup:now`.
- **Pendiente de confirmar en la PC y con el frontend:** los nombres de menús, botones y avisos de las pantallas nuevas (marcados `PENDIENTE` en las guías), los pasos de Google Drive para escritorio y el procedimiento de la IP fija según el router del cliente. Nada de esto se probó todavía en Windows.

### Seguridad: `npm audit`

- Antes: 5 avisos (1 crítico: `cross-spawn` 7.0.6; 3 altos: `effect` 3.20.0 y, por arrastre, `@prisma/config` y `prisma`; 1 bajo: `minimatch` 11.0.9).
- Cómo se resolvió, sin `--force` ni cambiar de versión mayor de Prisma: `overrides` en el `package.json` de la raíz (`effect` 3.22.6 y `cross-spawn` 7.1.2) y `npm audit fix` (sin `--force`) para `minimatch`. Se verificó que la CLI de Prisma (`validate`, `migrate status`) y los tests siguen andando con `effect` 3.22.6.
- Después: `npm audit` y `npm audit --omit=dev` dan **0 vulnerabilidades**. Repetir antes de la entrega.

## Etapa 7: Reportes y Excel

Aprobada por el dueño el 2026-12-06 con los pasos de "Cómo probarlo" del plan.

### Agregado

- **Reportes** (menú **Reportes**, encargado y dueño, también desde afuera del local): **Ventas** por día de trabajo, turno, caja y medio de pago, con el recargo aparte; **Más vendidos** por importe o cantidad; **Sin movimiento**; **Diferencias de caja** por turno y por empleado (la diferencia se cuenta a quien abrió la caja); **Deuda con proveedores** de hoy o a una fecha pasada ("Saldos al"); **Ventas de "Varios"** con el resumen por vendedor (cierra la deuda B4 de la etapa 3).
- **Ganancia** y **Stock valorizado**, solo dueño. La ganancia se calcula sobre el neto, con el costo del momento de la venta, sin el recargo y sin "Varios". El stock se valoriza a costo neto, y los negativos van aparte y no restan.
- **Para reponer** con el botón **Exportar a Excel**.
- **Exportar a Excel** en cada reporte: archivo con los mismos totales que la pantalla, formato argentino, sin fórmulas, nombre con el reporte y las fechas. Límites: 366 días de trabajo por consulta y 20.000 filas por archivo; una exportación por vez.
- **Día de trabajo.** Los reportes usan el día de trabajo guardado en cada venta y caja: una venta de madrugada, antes de la hora de corte, cuenta para el día anterior, y cambiar la hora de corte no mueve los días pasados.
- **Documentación.** Contrato de la API de reportes (`docs/api/reportes.md`). Manual de uso con las guías 32 a 36 (reportes, ventas, más vendidos y sin movimiento, caja, proveedores y "Varios", ganancia y stock valorizado, exportar a Excel). Guía 10 con el botón de exportar y roles del índice actualizados.

### Cambios en guías anteriores

- La guía 10 (para reponer y stock negativo) suma el botón **Exportar a Excel**.
- El índice del manual suma la etapa 7 y los permisos de reportes por rol.

### Pendiente

- Visor de auditoría solo para el dueño: no entra en esta etapa, pasa a la etapa 8.

## Etapa 6: Precios

Aprobada por el dueño el 2026-11-30 con los pasos de "Cómo probarlo" del plan.

### Agregado

- **Aumentos masivos.** En **Precios > Aumento masivo**, por proveedor o por categoría (con subcategoría opcional), sobre costo o sobre precio, con porcentaje de hasta 100 % por aumento. Antes de aplicar, vista previa con el antes y el después de cada producto, y casillas para destildar productos. Solo productos activos. Un aumento nunca baja un precio: si el precio puesto a mano es más alto que el sugerido, queda igual y el costo sube. El precio sobre costo se redondea hacia arriba al paso de Configuración. Las ventas a pérdida se marcan y piden confirmación.
- **Aumentos anteriores.** Lista de cada aumento aplicado, con su detalle (antes y después por producto). No se anulan: un error se corrige con otro aumento o precio por precio.
- **Precio después de una compra.** Al guardar una compra con costos nuevos aparece el aviso con el costo anterior y el nuevo, el precio sugerido y el margen real. Por producto: usar el sugerido, escribir otro precio o dejar igual (valor por defecto). Venta a pérdida en rojo. La compra se guarda siempre; si se cierra el aviso sin decidir, el precio se puede elegir después desde el detalle de la compra, mientras el costo siga siendo el de esa compra.
- **Historial de precios.** En la pantalla de Precios de cada producto: fecha, quién, origen (manual, compra con su número, aumento masivo con su número), y costo sin IVA, costo con IVA, precio y margen propio, con antes y después. Lo ven encargado y dueño.
- **Permisos.** Aumentos masivos, decisiones de precio después de una compra e historial: encargado y dueño, también desde afuera del local. El empleado recibe `403`.
- **Documentación.** Contrato de la API de precios (`docs/api/precios.md`) y decisiones H-72 a H-76 (aceptadas por el dueño el 2026-11-27, ver `docs/requisitos.md` 7.10). Manual de uso con las guías 30 (aumentos masivos) y 31 (precios después de una compra), historial de precios en la guía 07, y link al aviso de precios en la guía 25. Índice del manual actualizado.

### Cambios en guías anteriores

- La guía 25 (cargar una compra) ya no dice que el precio se revisa solo en Precios: describe el aviso de precios después de guardar, con link a la guía 31. El botón "Revisar precio" de la etapa 5 se reemplaza por el aviso de la etapa 6.
- La guía 07 (precios y costos) suma la sección "Historial de precios".

### Pendiente

- Textos de algunos botones y diálogos de la pantalla de aumentos masivos y del aviso de compras, que se confirman al terminar la pantalla (marcados como pendientes en las guías 30 y 31).

## Etapa 5: Proveedores y compras

Aprobada por el dueño el 2026-11-27 con los pasos de "Cómo probarlo" del plan.

### Agregado

- **Proveedores.** Dar de alta, editar, desactivar y reactivar. El teléfono se escribe con código de área, sin 0 y sin 15, y se guarda en 10 números para el link de WhatsApp. El CUIT se valida (dígito verificador); dos proveedores pueden tener el mismo CUIT, con confirmación. Días de visita y notas. Un proveedor desactivado conserva su saldo y no recibe compras nuevas, pero sí pagos y correcciones.
- **Proveedor habitual.** Un solo proveedor por producto. Se asigna desde el proveedor (varios productos a la vez) o desde la ficha del producto. Cargar una compra con otro proveedor no lo cambia.
- **Compras.** Carga con teclado, por unidad o por bulto (con unidades por bulto), costo sin IVA, IVA por alícuota y otros cargos (van a la deuda, no al costo). Totales en vivo para comparar con la factura. Al guardar: sube el stock, el costo pasa a ser el último pagado, sube la deuda por el total y se muestra qué costos cambiaron. Avisos por comprobante repetido y por producto desactivado o de otro proveedor. Una compra que suma $ 0 no se guarda.
- **Pagar ahora.** Al cargar la compra se puede pagar el total o una parte, con los cuatro orígenes. El efectivo de la caja genera la salida en la caja abierta y solo se puede desde el local.
- **Fotos de la factura.** JPG, PNG o PDF, hasta 10 MB cada uno y 10 por compra. Se sacan con la cámara del celular o se eligen de un archivo. Se verifica el tipo real del archivo, se guardan con nombre al azar en `UPLOADS_DIR` y se sirven solo a encargado y dueño. Los PDF siempre se descargan. Se pueden borrar (con auditoría).
- **Anulación de compras.** Motivo obligatorio. Revierte el stock y la deuda; no revierte los costos ni los precios, ni los pagos ya hechos.
- **Cuenta corriente.** Saldo y movimientos con saldo acumulado. Registrar pagos con cuatro orígenes; solo el efectivo de la caja descuenta del arqueo. Pago mayor que la deuda: pide confirmación. Saldo inicial y correcciones con motivo, solo dueño.
- **Devolución del proveedor.** Cuando el proveedor devuelve plata (por ejemplo, tras anular una compra pagada), se registra desde su cuenta con los cuatro orígenes, en un solo paso. Solo "Efectivo que entra a la caja" suma al arqueo (desde el local, con caja abierta y fecha de hoy). Si la devolución es mayor que el saldo a favor, pide confirmación. Encargado y dueño, también con el proveedor desactivado. No se anula ni se edita: si se cargó mal, el dueño hace una corrección y, si entró a la caja, se registra una salida "Otro".
- **Pedido sugerido.** Productos del proveedor en el mínimo o por debajo; cantidad sugerida = mínimo menos stock, y al menos 1. Se puede editar. Botones "Copiar" y "Abrir WhatsApp". No se guarda nada: el sistema no envía mensajes.
- **Configuración de adjuntos.** Variables `UPLOADS_DIR` y `UPLOAD_MAX_MB` en `.env.example`. La API no arranca si no puede escribir en `UPLOADS_DIR`.
- **Datos de ejemplo.** `npm run db:seed` agrega 4 proveedores de ejemplo (teléfonos y mails inventados) y les asigna el proveedor habitual a los productos según su categoría.
- **Documentación.** Contrato de la API de proveedores (`docs/api/proveedores.md`) y de compras, adjuntos y anulación (`docs/api/compras.md`), decisión sobre adjuntos (ADR 005), manual de uso con las guías 24 a 29 (proveedores, cargar una compra, fotos de la factura, anular una compra, cuenta corriente y pagos, pedido sugerido). README actualizado.

### Retoques

- El límite de tamaño de cada adjunto (`UPLOAD_MAX_MB`) se lee desde la configuración del servidor (`GET /api/settings`, campo `uploadMaxMb`), en vez de estar fijo en la pantalla. Es solo de lectura: se cambia en el `.env`.
- Los saldos de la cuenta corriente y los importes de pagos, devoluciones y correcciones se calculan con `Decimal`, nunca con números de punto flotante, tanto en el servidor como en la pantalla.

### Cambios en guías anteriores

- La guía 21 (gastos, retiros y aportes) ya no dice que los pagos a proveedores llegan en esta etapa: se registran desde la cuenta del proveedor. Ahora también aclara que la devolución del proveedor tampoco se carga a mano.
- La guía 27 (anular una compra) ya no dice que la devolución del proveedor está pendiente de definir: explica cómo registrarla (guía 28). Aclara que en una compra anulada se pueden agregar y borrar fotos.

### Pendiente

- El aviso de cambio de costo con precio sugerido y la elección del precio desde la compra llegan en la etapa 6 (COM-06). Hasta entonces, la compra solo muestra el precio de venta actual y un link a Precios.
- **Para reponer por proveedor** (REP-07): la API acepta el filtro `supplierId`, pero la pantalla todavía no lo tiene.
- Resuelto: el empleado ya no recibe los datos de la anulación al reintentar un cobro (deuda de la etapa 4, verificada por seguridad).
- Deuda de la etapa 1 (`npm audit` por `effect`) y copias de seguridad que incluyan `UPLOADS_DIR`: etapa 8.

## Etapa 4: Caja

Pendiente de la prueba del dueño con los pasos de "Cómo probarlo" del plan.

### Agregado

- **Cierre de caja a ciegas.** Desde **Vender** o **Caja**, se cuenta el efectivo y se escribe el total. Hay ayuda para contar por billetes y una confirmación ("¿Contaste $ X?") antes de cerrar. Después de cerrar no se puede cambiar el número. El empleado ve "Caja cerrada" y lo que contó; no ve el esperado ni la diferencia. No se cierra con un carrito sin cobrar en la pantalla de venta.
- **Esperado y diferencia.** Efectivo inicial, más lo cobrado en efectivo, más los ingresos, menos las salidas. Solo cuenta el efectivo: débito, crédito, QR y transferencia van al resumen por medio de pago. Se guardan al cerrar y no cambian después.
- **Gastos, retiros y aportes** (encargado y dueño, desde el local). Motivos: gasto, retiro del dueño, aporte de cambio y otro. Un movimiento no se edita ni se borra: el error se corrige con otro movimiento.
- **Detalle y arqueo de cada caja** (encargado y dueño). La cuenta del efectivo paso a paso, el resumen por medio de pago, las ventas y anulaciones, los movimientos y las notas.
- **Notas a cajas cerradas** (encargado y dueño, también desde afuera del local). Se agregan y no se editan.
- **Lista de cajas** con datos de cierre y filtros: día de trabajo, turno, estado, diferencia y diferencia de apertura.
- **Diferencia de apertura** (encargado y dueño). Se marca cuando el efectivo inicial no coincide con lo contado en el cierre anterior. Al abrir, el encargado y el dueño ven lo contado en el último cierre. El empleado no ve ninguno de los dos datos.
- **Aviso de caja de un día anterior abierta** en Inicio, Vender y Caja. Lo puede cerrar quien la abrió, el encargado o el dueño. El servidor lo deja registrado al arrancar.
- **Documentación.** Contrato de la API de caja (`docs/api/caja.md`), manual de uso de cierre, gastos, arqueo y caja de un día anterior (guías 20 a 23), y la guía de abrir la caja actualizada.

### Pendiente

- El pago a proveedor con efectivo de la caja llega en la etapa 5.
- La copia de seguridad después de cada cierre llega en la etapa 8.
- Deuda de seguridad a resolver en las etapas 5 y 8 (`docs/plan.md`).

## Etapa 3: Ventas

Pendiente de la prueba del dueño con los pasos de "Cómo probarlo" del plan.

### Agregado

- **Pantalla Vender.** Pensada para teclado y lector: el cursor queda siempre en el buscador. Con el lector, el producto se agrega solo; si el código ya está en el carrito, suma 1. Búsqueda por nombre sin importar los acentos, con lista para elegir con flechas y Enter.
- **Productos por peso.** Se piden los kilos con coma (`0,350`), hasta 3 decimales. Si el producto ya estaba en el carrito, la cantidad se reemplaza.
- **"Varios" (F4).** Producto sin código: se escribe el precio y, si se quiere, una descripción. No descuenta stock.
- **Carrito.** Cambiar cantidad (F3 o tocando el número), quitar (Supr o botón), vaciar (F9, con confirmación) y elegir líneas con las flechas. Aviso de stock insuficiente que **no frena** la venta; después de cobrar, el resumen avisa si quedó stock negativo.
- **Cobro.** Ctrl+Enter o botón **Cobrar**. Efectivo, pago mixto con varios medios (también el mismo medio dos veces), botón **Resto con** para agregar lo que falta, vuelto solo sobre la parte en efectivo, y QR o transferencia que no pueden pasarse del total.
- **Recargo del crédito.** Se calcula sobre el precio sin descuento de la parte que se paga con crédito. La ventana muestra "Cobrá $ X en el posnet" con el monto a tipear.
- **Total que cambió.** Si cambió un precio o el recargo con el carrito armado, el sistema no cobra: muestra el total nuevo y pide confirmar.
- **Cobro sin duplicados.** Cada carrito tiene un identificador: un doble clic o un reintento después de un corte de red no crea dos ventas.
- **Descuentos (encargado y dueño).** En porcentaje o en pesos, con motivo opcional (F8). Vale solo para la venta actual. Queda registrado en la auditoría.
- **Apertura de caja.** Turno (mañana, tarde, noche) y efectivo inicial. Una sola caja abierta para todo el kiosco, desde el local. El empleado no ve el efectivo inicial.
- **Ventas (encargado y dueño).** Lista por día de trabajo, caja y estado, con detalle de cada venta. Los costos y la ganancia solo los ve el dueño.
- **Anulación (encargado y dueño, desde el local).** Motivo obligatorio y caja abierta. Vuelve el stock; el efectivo sale de la caja abierta; lo cobrado con otros medios se devuelve por fuera, y el sistema lo indica.
- **Medios de pago (dueño).** Recargo del crédito (0 a 100 %), activar o desactivar, y orden. El efectivo no se puede desactivar. Las ventas viejas no cambian.
- **Worker de bcrypt (ADR 004).** Las contraseñas se verifican en un hilo aparte: una avalancha de logins fallidos ya no frena el mostrador. Herramienta de medición: `npm run bench:login -w @kiosco/api`.
- **Documentación.** Contrato de la API de ventas y caja, ADR 004, y manual de uso de caja, ventas, cobro, descuentos, anulaciones y medios de pago. README actualizado.

### Pendiente

- Deuda de seguridad a resolver en las etapas 7 y 8 (`docs/plan.md`): reporte de "Varios" por vendedor, tiempo máximo del worker de bcrypt y revisión de `failPending`.
- El cierre de caja llegó en la etapa 4 (ver arriba).

## Etapa 2: Productos y stock

Pendiente de la prueba del dueño con los pasos de "Cómo probarlo" del plan.

### Agregado

- **Categorías y subcategorías.** Crear, editar, desactivar y reactivar. Cada categoría tiene su margen, y cada subcategoría puede tener el suyo o usar el de la categoría. El encargado pone el margen inicial al crear una categoría; después, solo el dueño cambia los márgenes.
- **Productos.** Dar de alta, editar, desactivar y reactivar. Se busca con el lector de código de barras o por nombre, sin importar los acentos. Un producto desactivado no aparece para vender. El empleado ve los productos, el precio de venta y el stock, pero no los costos.
- **Precios.** Costo con IVA o sin IVA, margen (del producto, de la subcategoría o de la categoría) y precio sugerido. El sugerido siempre se redondea hacia arriba a $10. Si ponés un precio a mano, el sistema muestra el margen real que le queda al kiosco.
- **Aviso de venta a pérdida.** Si el precio queda por debajo del costo, el sistema avisa "Estás vendiendo a pérdida" y pide confirmar. Sin confirmación, no guarda nada.
- **Stock.** Ajustes con motivo (rotura, faltante, consumo propio, corrección por conteo, carga inicial y otro, con nota). Se puede contar lo que hay y el sistema calcula la diferencia. Cada cambio queda en el historial, con quién lo hizo y cuándo. Los ajustes se hacen solo desde el local.
- **Para reponer y stock negativo.** Lista de productos que están en el mínimo o por debajo, con cuánto falta. Lista aparte de los productos con stock negativo, para corregirlos.
- **Configuración** (solo dueño). Nombre del negocio, redondeo de precios y hora de corte del día de trabajo. La hora de corte se cambia solo desde el local.
- **Datos de ejemplo.** `npm run db:seed` carga 9 categorías, 51 productos y el producto especial "Varios", para probar el sistema.
- **Búsqueda sin acentos.** Usa las extensiones `unaccent` y `pg_trgm` de PostgreSQL. La migración las crea, o se crean a mano en la guía del README.
- **Documentación.** Contrato de la API de productos, precios, categorías, stock y configuración. Manual de uso con guías de productos, precios, categorías, ajustes de stock, "Para reponer", configuración y cómo escribir números.

## Etapa 1: Base y login

Pendiente de la prueba del dueño con los pasos de "Cómo probarlo" del plan.

### Agregado

- **Proyecto armado.** Una sola carpeta con la API, las pantallas y las funciones compartidas (por ejemplo, las de dinero y redondeo). Un solo comando instala todo.
- **Base de datos.** PostgreSQL 16, con Docker o instalado en la PC. Las tablas se crean con migraciones.
- **Entrar al sistema.** Pantalla de **Entrar** con usuario y contraseña. La sesión dura 12 horas en el local.
- **Cerrar sesión y cambiar de usuario.** El botón **Cambiar usuario** cierra la sesión y deja la pantalla lista para la siguiente persona.
- **Bloqueo por intentos fallidos.** Con 5 contraseñas mal escritas seguidas en 15 minutos, ese usuario queda bloqueado 15 minutos. Hay además un límite de intentos por minuto para frenar las pruebas masivas.
- **Contraseñas seguras.** Se guardan cifradas (bcrypt), nunca en texto. Mínimo 8 caracteres.
- **Tres roles:** Dueño, Encargado y Empleado. El servidor controla los permisos en cada pedido, no solo la pantalla.
- **Gestión de usuarios (solo dueño).** Crear, editar, desactivar y reactivar usuarios. Resetear la contraseña de alguien pide confirmación y cierra sus sesiones abiertas. No se borra a nadie. Tiene que quedar al menos un dueño activo.
- **Contraseña temporal.** Cuando se crea un usuario o se resetea su contraseña, la persona elige la suya al entrar.
- **Cambiar mi contraseña.** Cualquiera puede cambiar su contraseña cuando quiera. Se cierran sus sesiones en otros dispositivos.
- **Recuperar al dueño desde la PC.** Comando `npm run owner:reset`, para crear al dueño o cambiarle la contraseña desde la consola de la PC. No existe como pantalla ni como ruta de la API.
- **Registro de accesos y cambios.** Se guardan los ingresos, los intentos fallidos, los bloqueos y los cambios de usuarios, con quién los hizo y por dónde entró.
- **Puerta de acceso local y remota.** Lo que se hace desde el local y lo que llega desde afuera se distinguen en el servidor. La puerta remota (acceso desde afuera con Tailscale) queda apagada hasta la etapa 9.
- **Pantalla de inicio provisoria.** Muestra tu nombre y si el sistema está funcionando.
- **Protecciones básicas de la web.** Encabezados de seguridad y rechazo de pedidos hechos desde otras páginas. Ningún otro sitio puede hablar con la API.
- **Pruebas automáticas.** Unitarias, de integración y de navegador (Playwright). Se corren en cada cambio con GitHub Actions.
- **Documentación.** README con cómo levantar el proyecto, decisiones técnicas (ADR 001 a 003), contrato de la API de login y usuarios, y el manual de uso (entrar, contraseñas, cambiar de usuario y usuarios).
