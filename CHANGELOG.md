# Changelog

Lo que se agrega en cada etapa del proyecto. El plan completo está en [`docs/plan.md`](docs/plan.md).

## Instalador para Windows

2026-12-19. Decisiones en el [ADR 009](docs/decisiones/009-instalador-windows.md). Pendiente de la prueba en una PC con Windows (ADR 009, sección 15).

### Agregado

- **Un solo archivo para instalar: `KioscoSetup.exe`.** Se abre, se toca **Instalar**, Windows pide permiso (**Sí**) y al final se puede abrir Kiosco. Se ven 4 pasos de avance. No hace falta consola ni conocimientos de computación, y no se toca otro programa que ya tengas instalado.
- **Asistente de primer uso.** Al abrir Kiosco por primera vez: el nombre del kiosco y el dueño; la carpeta donde se guardan las copias (con una explicación para Google Drive); y la **clave de recuperación** de las copias, que se imprime o se guarda en un pendrive. Para confirmar, la persona escribe los últimos 6 caracteres de la clave.
- **Tres caminos para empezar:** importar productos desde Excel, cargar el primer producto, o probar con datos de ejemplo. Los datos de ejemplo están separados de los datos reales.
- **Ícono "Kiosco" en el escritorio** y botón **Reparar** si Kiosco no abre. Reparar no borra datos.
- **Actualizar** con el instalador nuevo: se guarda una copia antes y, si algo falla, se vuelve a la versión anterior.
- **Desinstalar** desde Aplicaciones de Windows. Por defecto se conservan los datos y las copias.
- **Acceso desde tablets y celulares**, apagado de fábrica. El dueño lo prende desde **Sistema → Configuración**, sin reiniciar la PC.
- **Informe para soporte**: un archivo con datos técnicos, sin contraseñas ni claves.

### Cambios

- Las contraseñas internas de la base de datos y la clave que firma las sesiones se generan al azar en cada instalación. Ya no hace falta anotarlas en papel.
- La carpeta de copias, la clave de las copias y el acceso desde otros dispositivos se guardan en la configuración del sistema, y no solo en el archivo de configuración.

### Documentación

- Hoja para el cliente: [`docs/cliente/instalar-kiosco.md`](docs/cliente/instalar-kiosco.md).
- Manual de instalación (`docs/instalacion/`): el recuadro del inicio explica que la instalación normal es con `KioscoSetup.exe`. Las guías 01 a 13 quedan como referencia técnica para soporte. Se agrega cómo regenerar el instalador con `npm run instalador`.
- `docs/modelo-datos.md`: columnas nuevas de la configuración y acciones nuevas de la auditoría.

### Pendiente

- Prueba del instalador en una PC con Windows 10 y 11 (ADR 009, sección 15).
- Firma de código del instalador y del lanzador (ADR 009, pregunta abierta 1). Sin firma, Windows muestra "Editor desconocido".
- Revisión de seguridad del ADR 009 (`seguridad`).
- Datos de contacto de soporte en la hoja para el cliente.

## Etapa 8: Instalación, copias de seguridad, importación y auditoría

Aprobada por el dueño el 2026-12-13 (importación y auditoría probadas; la verificación en una PC con Windows, ADR 006 sección 10, queda para antes de la entrega). Revisión final de `seguridad` sin críticos ni altos.

### Agregado

- **Copias de seguridad** (ADR 006, `docs/api/copias-y-auditoria.md`). `pg_dump` con el usuario de solo lectura (la contraseña viaja en `PGPASSWORD`, nunca en la línea de comandos ni en el registro), escrito en una carpeta temporal, verificado con `pg_restore --list`, cifrado con `age` y renombrado a `bases\kiosco_AAAAMMDD-HHMMSS_<motivo>.dump.age`; **espejo incremental cifrado** de los adjuntos (`adjuntos\`, y `adjuntos-borrados\` por 30 días); retención H-18 b con protecciones contra relojes mal puestos; una copia por vez (más una pendiente) con archivo de bloqueo; copia al cerrar cada caja, al arrancar si la última tiene más de `BACKUP_MAX_AGE_HOURS` y un control cada 30 minutos; `npm run backup:now`; segunda copia opcional (`BACKUP_EXTRA_DIR`). `GET /api/backups/status` (encargado y dueño; el empleado ve solo el resultado) y el campo `backup` en la respuesta del cierre de caja. Si la configuración falta o falla, la API arranca igual y el estado dice `NOT_CONFIGURED`: un error de copias nunca frena la venta.
- **Importación de productos desde Excel** (`docs/api/importacion-productos.md`): plantilla `.xlsx`, vista previa y confirmación con huella, lectura de la planilla en un `worker_thread` con límites de tamaño, memoria, tiempo y "bomba zip"; categorías nuevas con margen; `PriceChange` con origen `IMPORT`; avisos de baja de precio; productos sin código por nombre; las filas con error no frenan las demás; reintentos con `clientRequestId`.
- **Visor de auditoría** solo para el dueño (`GET /api/audit-logs` y `/api/audit-logs/:id`), con filtros de fechas, persona, acción, puerta y registro puntual; sin contraseñas, hashes ni tokens.
- **Servicio de Windows** (`deploy/windows/`): XML de WinSW sin cuenta ni contraseña; `install-service.ps1` (instala WinSW y `age`, pasa el servicio a la cuenta virtual `NT SERVICE\kiosco-api`, aplica permisos y lo inicia); `apply-permissions.ps1` (los permisos de carpetas; se vuelve a correr al actualizar); `update-db.ps1` (migraciones y permisos con el usuario dueño de las tablas, la contraseña se escribe en el momento); `firewall.ps1` (una sola regla por subred; borra las reglas del 5432 y de `node.exe`); `sql/setup-database.sql` (base `kiosco`, base de prueba `kiosco_prueba` y los tres usuarios de base sin contraseña). Sin contraseñas en el repo.
- **Cifrado de las copias** (decisión del dueño, 2026-12-10; ADR 006 sección 6.7): todo lo que va a `BACKUP_DIR` y al pendrive se cifra con `age` 1.3.2 y una **clave pública post-cuántica** (`BACKUP_AGE_RECIPIENT`). La clave privada la guarda el dueño fuera de la PC, en dos copias; la PC no puede abrir sus copias. Si falta la clave, **no se hace ninguna copia** y se avisa en rojo. Scripts: `set-backup-key.ps1` (escribe la clave pública en el `.env` desde el pendrive del dueño) y `restore-attachments.ps1` (descifra los adjuntos a `uploads` sin pisar nada). Códigos nuevos `BACKUP_KEY_MISSING`, `BACKUP_KEY_INVALID` y `BACKUP_ENCRYPT_FAILED`.
- **Prueba mensual de restauración** (`npm run backup:test-restore -- --key <archivo>` o `--key-prompt`): abre la copia más nueva con la clave del dueño, la restaura en la base `kiosco_prueba`, revisa productos, ventas y la última venta, descifra hasta 3 adjuntos y compara su SHA-256. Con `--key-prompt` la clave tipeada no se escribe en disco. Queda en la auditoría como `BACKUP_RESTORE_TEST`. Si pasan más de 31 días sin una prueba que salió bien, aviso amarillo **solo para el dueño** (H-87 a).
- **Cambio de la clave de las copias**: al notar una clave pública distinta, el servicio vuelve a cifrar el espejo de adjuntos y registra `BACKUP_KEY_CHANGED` en la auditoría (el visor muestra "Cambio de la clave de las copias").
- **Menú "Sistema"** (decisión del dueño, 2026-12-10): agrupa **Copias**, **Auditoría**, **Usuarios** y **Configuración**. Cada opción aparece solo para los roles que la pueden usar: el encargado ve **Copias**; el dueño ve las cuatro.
- **Scripts nuevos de la etapa 8:**
  - En `deploy/windows/` (PowerShell 5.1, como administrador): `install-service.ps1` (instala WinSW y `age` 1.3.2 con SHA-256 fijo, pasa el servicio a la cuenta virtual, aplica permisos e inicia el servicio), `apply-permissions.ps1` (permisos de carpetas; se vuelve a correr al actualizar), `update-db.ps1` (migraciones y permisos con el usuario dueño), `firewall.ps1` (una regla por subred y borra las reglas de 5432 y de `node.exe`), `set-backup-key.ps1` (pone la clave pública en el `.env` desde el pendrive del dueño), `restore-attachments.ps1` (descifra los adjuntos sin pisar los existentes), `kiosco-api.xml` (configuración de WinSW) y `sql/setup-database.sql` (base `kiosco`, base `kiosco_prueba` y los tres usuarios sin contraseña).
  - Comandos de npm: `npm run backup:now` (copia a mano), `npm run backup:test-restore` (prueba de restauración, con `--key`, `--key-prompt` o `--file`), `npm run db:grants` (permisos de la base) y `npm run db:seed:production` (datos iniciales de la PC, sin ejemplos).
- **En producción la API sirve las pantallas compiladas** (`apps/web/dist`) en el mismo puerto; si no están compiladas, no arranca y lo dice.

### Cambios

- **Parada ordenada**: con `SIGINT`/`SIGTERM` la API deja de aceptar pedidos, termina los que están en curso, corta limpia una copia en curso (borra su temporal) y cierra la base. Al arrancar espera a que PostgreSQL responda (hasta ~1 minuto).
- **Worker de bcrypt** (deudas B1 y B2): tiempo máximo de 10 segundos por operación (si se pasa, esa operación y las pendientes dan `503 SERVER_BUSY` y el worker se **reinicia**, porque bcrypt no se puede cancelar) y una sola función de "se cayó" (`error`, `exit` y corte por tiempo) que rechaza lo pendiente una sola vez.
- **Errores `P0001` de los triggers** de la base: `500` genérico y registro con el detalle (es un error del backend, no del usuario).
- `AUDIT_ACTIONS` suma `PRODUCT_IMPORT`, `CASH_MOVEMENT_IN/OUT`, `SUPPLIER_OPENING_BALANCE` y `SUPPLIER_ACCOUNT_ADJUST` (ya se escribían, faltaban en la lista); `shared` suma `AUDIT_ACTION_LABELS` y `AUDIT_RECORD_SEARCH_TYPES`.
- `read-excel-file` y `fflate` pasan a `dependencies` de la API (versión exacta).
- **Cuenta del servicio** (2026-12-11, hallazgo B3 de `seguridad`): ya no hay usuario local con contraseña. El servicio corre con la cuenta virtual `NT SERVICE\kiosco-api`, sin contraseña. `C:\kiosco` no hereda permisos de `C:\` y el script rechaza carpetas que sean enlaces (B4, M2). `tools\winsw` y `tools\age` son de solo lectura para el servicio.
- **Usuarios de base** (B1 y B2, 2026-12-11): `kiosco_backup` ya no tiene `pg_read_all_data` (solo `SELECT` sobre `public`), y los tres usuarios se crean **sin contraseña**, que se pone con `\password` dentro de `psql`. Ya no hay claves en la línea de comandos.
- **Actualizar una versión**: después de `update-db.ps1` y antes de iniciar el servicio, `apply-permissions.ps1 -DailyUser <usuario>` vuelve a dejar los permisos de `app` y del `.env` (sin eso el servicio no arranca).
- **Usuario del mostrador estándar**: el usuario de Windows del día a día tiene que ser estándar, no administrador (los empleados comparten esa sesión).
- **Auditoría**: dos acciones nuevas, `BACKUP_RESTORE_TEST` y `BACKUP_KEY_CHANGED` (tipo `Backup`), y la lista de tipos de registro para las copias.
- **CI**: instala `age` 1.3.2 desde el release oficial de Linux, con su SHA-256.

### Documentación

- **Manual de instalación en Windows** (`docs/instalacion/`, guías 01 a 13): preparar la PC (usuario del mostrador estándar, porque los empleados comparten la sesión), PostgreSQL 16, Node 24 y el código (y `age`), base y usuarios con `setup-database.sql` (contraseñas con `\password`), `.env` con las variables de cifrado, migraciones con `update-db.ps1`, datos de producción, servicio con WinSW, firewall e IP fija, **clave de las copias con el dueño** (guía 07), Google Drive y pendrive, comprobación de arranque, tablet y copias cifradas.
- **Actualizar el sistema** (guía 09): `apply-permissions.ps1 -DailyUser` después de `update-db.ps1` y antes de iniciar el servicio. **Restaurar una copia** (guía 10): descifrar con `age --output`, prueba en otra base, adjuntos con `restore-attachments.ps1`, la **prueba mensual** con `backup:test-restore`, el **cambio de clave** y la prueba de la copia 2 cada 6 meses.
- **`owner:reset` en la PC** (guía 11), **UPS y corte de luz** (guía 12) y **lista de datos del cliente**, imprimible (guía 13).
- **Manual de uso**, guías 37 a 39: importar productos desde Excel (con los textos reales de la pantalla), copias de seguridad (menú **Sistema > Copias**, copias cifradas, clave en uso, prueba mensual y todos los avisos) y auditoría (menú **Sistema > Auditoría**, filtros y búsqueda de un registro). Las guías 01, 04, 11 y 19 y el índice pasan "Usuarios" y "Configuración" al menú **Sistema**; las guías 07, 30 y 32 apuntan a **Sistema > Configuración**. La guía 05 apunta al procedimiento de Windows. Índice y roles actualizados.
- **README raíz**: camino C (la PC del kiosco), los scripts `backup:test-restore`, `db:seed:production`, `db:grants` y `backup:now`, la cuenta del servicio como cuenta virtual, y los ADR 005 a 008 y los contratos de API nuevos en los enlaces.
- **Pendiente antes de la entrega** (no se probó todavía en Windows):
  - Comparar el SHA-256 de `age` 1.3.2 (`F48D8F8F…E8C7`, en `install-service.ps1`) con el *digest* de la página del release `v1.3.2` en GitHub. Si no coincide, no se entrega.
  - Comando para **restaurar** con la clave que está en papel (la prueba mensual ya usa `--key-prompt`). Lo define el desarrollador (ADR 006, sección 7, paso 0).
  - **ADR 006, sección 6.7.9**: dice que `--key-prompt` escribe la clave en un archivo de `restaurar\`; el código la pasa a `age` por entrada estándar y no la escribe. La guía 07 y el manual siguen el código. El ADR hay que actualizarlo (no lo toca documentación).
  - Pasos exactos de Google Drive para escritorio, procedimiento de la IP fija según el router del cliente, dónde se publica el `.zip` de cada versión, si la API crea sola `KioscoCopias` en el pendrive, UPS y medición con `bench:login` (hoy necesita `BENCH_USERNAME` y `BENCH_PASSWORD`; falta definir cómo se pasan sin dejar la clave en el historial).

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
