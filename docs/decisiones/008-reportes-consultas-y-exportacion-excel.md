# ADR 008 — Reportes: consultas en vivo y exportación a Excel

- **Estado:** propuesto (etapa 7; lo revisa `seguridad` al cerrar la etapa)
- **Fecha:** 2026-11-30
- **Etapa:** 7 (Reportes y exportación a Excel)
- **Origen:** REP-01 a REP-09, NF-07, NF-12; plan etapa 7 (tareas, tests y "Seguridad revisa en especial": rol de cada reporte, inyección de fórmulas, rangos enormes).
- **Relacionado:** ADR 002 (dinero en `Decimal`, redondeos, día de trabajo, formato es-AR), ADR 003 (los reportes se ven también desde afuera), ADR 004 (trabajo pesado fuera del hilo principal), `docs/api/reportes.md`. **Número:** el 006 sigue reservado para el ADR de instalación (etapa 8); el 007 es el de precios.

## Contexto

La etapa 7 agrega nueve reportes con filtro de días de trabajo y la exportación de cada uno a un archivo `.xlsx`. Hay que decidir:

1. **De dónde salen los números:** consultas en vivo o tablas de resumen que se van llenando.
2. **Con qué librería** se arma el Excel.
3. **Cómo viaja el dinero** a una celda de Excel, que solo guarda números de coma flotante, cuando la regla del proyecto es "dinero nunca en `float`".
4. **Cómo se evita la inyección de fórmulas** (un texto escrito por un usuario que empieza con `=` y Excel lo ejecuta).
5. **Cómo se protege el mostrador** (NF-12: leer un código en menos de 1 segundo) de un reporte pesado pedido desde un celular.

Volumen esperado (estimación alta, para dimensionar): 500 ventas por día → unas 180.000 ventas y 450.000 líneas por año; unos 2.000 productos; 3 cajas por día; decenas de proveedores. La PC del kiosco es Windows con 8 GB de RAM.

## Decisión

### 1. Consultas en vivo, sin tablas de resumen

- Cada reporte es **una o pocas consultas SQL agregadas** (`SUM ... GROUP BY`) sobre las tablas que ya existen. No se agregan tablas de resumen, vistas materializadas ni procesos que "recalculen" de noche (la PC se apaga al cerrar).
- Las consultas usan `$queryRaw` de Prisma con **plantillas con parámetros** (nunca `$queryRawUnsafe` ni texto armado a mano). El orden elegido por el usuario (`sortBy`) se traduce con un mapa fijo de fragmentos `Prisma.sql`: nunca se pega lo que manda la pantalla.
- Cada reporte corre en **una transacción de solo lectura** (`REPEATABLE READ`, `SET TRANSACTION READ ONLY`): los totales y las listas de una misma respuesta salen de la misma "foto" de la base, aunque entre medio se cobre una venta.
- `SET LOCAL statement_timeout = '15s'` dentro de esa transacción: un reporte que tarda más se corta y responde `503 REPORT_TIMEOUT` (es una constante del código, no una variable del `.env`: no es algo que el dueño tenga que ajustar).
- Los importes se suman en SQL con `numeric` (exacto) y se pasan a la clase `Decimal` de `shared` **por string** (ADR 002 punto 1.3). La ganancia de cada línea se calcula en SQL como `round(line_net_total - quantity * unit_net_cost, 2)` y después se suma: `round(numeric, 2)` de PostgreSQL redondea "mitad lejos del cero", que es el R-1 simétrico del ADR 002. Así la ganancia de un reporte coincide al centavo con la suma de los `grossProfit` del detalle de cada venta (`ventas.md` 4.3).

**Por qué:** con este volumen, PostgreSQL suma un año de ventas en uno o dos segundos con los índices que ya hay (`sales.business_date`, `sale_items.sale_id`, etc.). Una tabla de resumen tendría que mantenerse igual que las ventas (anulaciones, cambios de hora de corte que no mueven el pasado) y sería una segunda fuente de verdad que puede desincronizarse.
**Contra:** cada pedido recalcula todo. Si algún día el volumen crece mucho, se puede agregar una tabla de resumen por día sin cambiar el contrato.

### 2. Librería de Excel: `write-excel-file` (solo escritura)

El plan sugería `exceljs` "por ejemplo". Se elige **`write-excel-file`** (MIT), usando su entrada para Node (`write-excel-file/node`, `.toBuffer()`), **solo en `apps/api`**.

| Opción | A favor | En contra |
|---|---|---|
| **`write-excel-file`** (elegida) | Solo escribe (no lee archivos ajenos: menos superficie de ataque); **una sola dependencia** (`fflate`); mantenida (versión 4.x publicada en 2026); formatos de número y fecha por celda, ancho de columnas, filas fijas, negrita y varias hojas, que es todo lo que hace falta. | No lee `.xlsx`: para la importación de la etapa 8 hará falta otra librería (se decide en esa etapa). |
| `exceljs` | Muy conocida; lee y escribe. | Sin versiones nuevas desde la 4.4.0; nueve dependencias (entre ellas `archiver`, `unzipper`, `tmp`); avisos de seguridad publicados contra la 4.4.0 (sobre todo al **leer** archivos y al escribir CSV). Más de lo que hace falta para escribir. |
| `xlsx` (SheetJS) del registro de npm | Muy completa. | La versión del registro de npm (0.18.5) quedó vieja: las nuevas se publican fuera de npm, lo que complica `npm audit` y las actualizaciones. |
| CSV | Sin librería. | No es lo pedido (R6 dice Excel); el CSV es justamente el formato donde la inyección de fórmulas es más peligrosa, y Excel en es-AR abre mal los CSV con coma. |

- Versión **fijada exacta** en `package.json` (sin `^`), como `busboy` (etapa 5), y revisada con `npm audit` al instalar.
- Para los tests, `qa` puede leer los archivos con `read-excel-file` (mismo autor) **solo como `devDependency`** de `apps/api`, o descomprimir el `.xlsx` y mirar el XML.

### 3. Dinero en las celdas: número de Excel, convertido una sola vez y al final

- Las columnas de dinero, cantidades y porcentajes se escriben como **celdas numéricas** (para que el dueño pueda sumar, filtrar y ordenar en Excel). Excel guarda internamente un `double`: no hay forma de evitarlo.
- **Excepción acotada a la regla 1 del ADR 002:** la conversión de `Decimal` a `number` se hace **en una sola función** (`toSpreadsheetNumber`, en el módulo de Excel de `apps/api`), **después** de todos los cálculos, solo para escribir la celda. Nunca se hace una cuenta con el resultado. ESLint se desactiva solo en esa línea, con un comentario que cita este ADR.
- Antes de convertir, la función verifica que el valor tenga **como mucho 12 dígitos enteros y 2 decimales** (hasta $ 999.999.999.999,99: un `double` guarda exacto 15 dígitos significativos, así que el valor vuelve idéntico al leerlo con 2 decimales). Si alguna vez no entra, la celda se escribe como **texto** con el formato es-AR (`$ 1.234,56`) en lugar de redondearse en silencio.
- **Los totales nunca son fórmulas de Excel** (`=SUMA(...)`): se escriben como valores calculados por el servidor con la misma función que arma la pantalla. Así "los mismos totales que la pantalla" (plan) es cierto por construcción, y el archivo no tiene ninguna fórmula.

### 4. Formato es-AR (NF-07)

- En un `.xlsx` los formatos de número se guardan **siempre** con la notación de Excel en inglés (`#,##0.00`), y **Excel los muestra con los separadores de Windows**. En la PC del kiosco, con Windows en "Español (Argentina)", se ve `1.234,56`. No hay que escribir el formato "al revés".
- Formatos usados (mismos criterios que `formatMoney` y `formatMoneyWithCents` de `shared`):

| Dato | Formato de la celda | Se ve (Windows es-AR) |
|---|---|---|
| Lo cobrado a nivel venta (subtotal, descuento, recargo, total, pagos) | `"$ "#,##0;"-$ "#,##0` | `$ 11.154` |
| Importes que pueden tener centavos (líneas con descuento repartido, netos, costos, ganancia, valor de stock, saldos, caja) | `"$ "#,##0.00;"-$ "#,##0.00` | `$ 2.300,00`, `-$ 100,00` |
| Cantidad por unidad / por kg | `#,##0` / `#,##0.000` | `2` / `0,500` |
| Porcentaje (se escribe `35.94`, no `0.3594`) | `0.00" %"` | `35,94 %` |
| Día de trabajo, fecha de comprobante | `dd/mm/yyyy` | `02/11/2026` |
| Fecha y hora | `dd/mm/yyyy hh:mm` | `03/11/2026 02:30` |

- **Fechas:** Excel no tiene zona horaria. El servidor pasa cada instante a la **hora de Buenos Aires** (con `Intl`, como `getBusinessDate`) y escribe esa hora "de reloj de pared" como fecha UTC (`Date.UTC(año, mes − 1, día, hora, minuto)`). Un día de trabajo `YYYY-MM-DD` se escribe como `Date.UTC(año, mes − 1, día)`. Así la venta de las 02:30 del martes se ve "03/11/2026 02:30" y su día de trabajo "02/11/2026", sin depender de la zona de Windows.

### 5. Inyección de fórmulas

- **Ninguna celda es de tipo fórmula.** Todo texto se escribe como celda de **texto**: Excel no ejecuta el contenido de una celda de texto al abrir un `.xlsx`.
- Además (defensa en profundidad, por si alguien copia la hoja, la guarda como CSV o la abre con otro programa), **todo texto** pasa por `sanitizeSpreadsheetText` de `shared` antes de escribirse:
  1. Se sacan los caracteres de control que el XML no admite (U+0000 a U+001F, salvo tabulación, salto de línea y retorno de carro, y U+FFFE / U+FFFF).
  2. Si el texto empieza con `=`, `+`, `-`, `@`, tabulación (U+0009) o retorno de carro (U+000D), o con sus versiones de ancho completo (`＝`, `＋`, `－`, `＠`), se le antepone un apóstrofo (`'`). Es la recomendación de OWASP para "CSV injection".
- Se aplica a **todos** los textos (nombres de productos, categorías, proveedores y usuarios, descripciones de "Varios", nombre del negocio), sin lista de "campos peligrosos" que mantener. Los números nunca se escriben como texto (salvo el caso extremo del punto 3), así que un importe negativo no se ve afectado.
- **Contra:** un texto legítimo que empieza con `-` o `+` (por ejemplo, "-50 % promo") se ve con un apóstrofo adelante en el Excel. Es un costo cosmético chico frente al riesgo.

### 6. Protección del mostrador y límites

- **Rango máximo de fechas:** `MAX_REPORT_RANGE_DAYS = 366` días de trabajo en `shared` (H-81 a, decisión del dueño del 2026-12-02: hasta un año por pedido; para más, año por año). Se valida con el esquema (`400`), así la pantalla lo frena antes de pedir.
- **Filas por archivo:** hasta `REPORT_EXPORT_MAX_ROWS = 20000` filas de datos sumando todas las hojas; si se pasa, `422 REPORT_TOO_LARGE` sin generar nada (se detecta pidiendo `LIMIT máximo + 1`).
- **De a una exportación por vez:** un semáforo en el proceso; si llega otra mientras se arma una, `503 SERVER_BUSY` con `retryAfterSeconds: 5` (el mismo código que la cola de bcrypt, ADR 004). Los reportes en JSON no se limitan (los usan dos o tres personas).
- **Medición (como en el ADR 004):** con el script de medición de la etapa 3, exportar 20.000 filas **no puede atrasar más de 300 ms** un paso de una venta. Si en la PC de desarrollo o en la del kiosco se pasa, la generación del `.xlsx` se muda a un `worker_thread` con el mismo patrón que bcrypt, sin cambiar el contrato.

## Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Tablas de resumen o vistas materializadas por día | Segunda fuente de verdad, hay que mantenerlas al anular ventas; con este volumen no hacen falta. |
| Generar el Excel en el navegador con los datos de la pantalla | Los totales y los filtros dependerían del código de la pantalla; el servidor tiene que ser la autoridad (ADR 002). Además mandaría todas las filas al celular. |
| Escribir el dinero como texto (`"1234.56"`) en las celdas | Exacto, pero el dueño no podría sumar ni ordenar en Excel, que es para lo que se exporta. |
| Totales como fórmulas `=SUMA()` | Excel sumaría en `double` y podría diferir en centavos de la pantalla; y el archivo tendría fórmulas. |
| Escapar solo los campos "peligrosos" | Hay que mantener la lista y alcanza con olvidarse uno; aplicarlo a todo texto es más simple y seguro. |

## Consecuencias

**A favor**
- Los números de pantalla y Excel salen de la misma función del servidor: coinciden siempre que se pidan sobre los mismos datos.
- Sin tablas nuevas ni procesos de fondo; la etapa 7 no necesita migración (salvo los índices que `base-datos` encuentre necesarios al medir, `reportes.md` 12).
- Archivo sin fórmulas y con los textos neutralizados.

**En contra / cuidados**
- Si entre ver la pantalla y exportar se cobra una venta, el Excel la incluye: por eso cada archivo dice "Generado el ... a las ...".
- La conversión a `number` es una excepción a la regla del ADR 002: tiene que quedar en una sola función, con test (valor límite de 12 dígitos y paso a texto).
- El formato es-AR depende de la configuración regional de Windows: si la PC estuviera en inglés, el mismo archivo se vería `1,234.56` (los valores no cambian). Se anota para la instalación (etapa 8).
