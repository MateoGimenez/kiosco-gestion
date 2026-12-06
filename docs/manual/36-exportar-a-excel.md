# 36. Exportar a Excel

Para: **encargado y dueño**. Cada uno exporta los reportes que puede ver. Ganancia y stock valorizado, solo el dueño.
Necesitás: un reporte abierto con las fechas y los filtros que querés. Funciona igual desde el local o desde afuera.

## Cómo exportar

1. Abrí el reporte, por ejemplo **Ventas** ([guía 33](33-ventas-mas-vendidos-y-sin-movimiento.md)), y elegí las fechas y los filtros.
2. Tocá **Exportar a Excel**.
3. Mientras se arma el archivo, el botón dice **Armando el Excel…** y queda apagado.
4. Cuando termina, el archivo se baja a la PC, con el nombre de la tabla de abajo.

Cada exportación queda registrada: quién la hizo, cuándo, qué reporte, los filtros y desde dónde se hizo. El registro no guarda importes.

El Excel tiene **los mismos filtros y los mismos totales** que la pantalla. Si en la pantalla ves $ 10.912 de vendido, en el Excel también.

> [!NOTE]
> **Para reponer** también tiene el botón **Exportar a Excel** ([guía 10](10-para-reponer-y-stock-negativo.md)). Ese archivo es una foto de hoy y dice la fecha y la hora en que se hizo.

## Nombre del archivo

El nombre dice el reporte y las fechas:

| Reporte | Ejemplo de nombre |
|---|---|
| Ventas | `ventas-2026-11-02-al-2026-11-03.xlsx` (si es un solo día: `ventas-2026-11-02.xlsx`) |
| Más vendidos | `mas-vendidos-2026-11-02-al-2026-11-03.xlsx` |
| Sin movimiento | `sin-movimiento-2026-11-02-al-2026-11-03.xlsx` |
| Ganancia | `ganancia-2026-11-02-al-2026-11-03.xlsx` |
| Stock valorizado | `stock-valorizado-2026-11-30.xlsx` (la fecha de hoy) |
| Diferencias de caja | `diferencias-de-caja-2026-11-02-al-2026-11-03.xlsx` |
| Deuda con proveedores | `deuda-proveedores-2026-11-02.xlsx` (la fecha de "Saldos al") |
| Para reponer | `para-reponer-2026-11-30.xlsx` |
| Ventas de "Varios" | `ventas-varios-2026-11-02-al-2026-11-03.xlsx` |

## Qué trae el archivo

Cada reporte tiene una o más **hojas** (pestañas abajo del archivo). Por ejemplo:

- **Ventas**: Resumen, Por día, Por turno, Por caja y Por medio de pago.
- **Ganancia**: Resumen, Por categoría y Por día o Por mes.
- **Stock valorizado**: Stock valorizado, Por categoría y Stock negativo (no resta).
- **Diferencias de caja**: Cajas, Por turno y Por empleado.
- **Deuda con proveedores**: Deuda.
- **Ventas de "Varios"**: Ventas de Varios y Por vendedor.
- **Más vendidos**: Más vendidos.
- **Sin movimiento**: Sin movimiento.
- **Para reponer**: Para reponer.

Cada hoja tiene el mismo encabezado arriba:

| Fila | Qué dice |
|---|---|
| 1 | El nombre del negocio, en negrita. |
| 2 | El título del reporte. |
| 3 | Las fechas (o la fecha de la foto) y los filtros usados. Por ejemplo, "Días de trabajo del 02/11/2026 al 03/11/2026" o "Turno: Mañana". |
| 4 | Quién generó el archivo y cuándo. |
| 6 | Los títulos de las columnas. |

Las primeras seis filas quedan fijas al bajar, para que siempre se vean los títulos. Los datos van en el mismo orden que la pantalla, y la última fila es **Total**.

> [!IMPORTANT]
> En la **Deuda con proveedores**, la fila 3 dice "Saldos al" con la fecha usada. Si después cargás movimientos con fecha pasada, el saldo de esa fecha puede cambiar en el sistema. El archivo que ya bajaste no cambia, y la fila 4 dice cuándo se generó ([guía 34](34-caja-proveedores-y-varios.md)).

## Números, fechas y textos

- **Importes con formato argentino**: `$ 11.154` (punto para los miles). Los centavos van con coma, como en `$ 2.300,00`.
- **Porcentajes** con coma: `35,94 %`.
- **Cantidades**: las unidades sin decimales, y los kilos con tres decimales (`0,500`).
- **Fechas** como `02/11/2026`, y **horas** en formato de 24 horas, en hora de Buenos Aires.
- Si Windows está en español (Argentina), los decimales se ven con coma.
- **Los números son números**: se pueden sumar, ordenar o filtrar en la planilla.
- **El archivo no tiene fórmulas.** Los totales son los que calculó el sistema. Si cambiás un número a mano, el total no se vuelve a calcular.
- Los textos que escribió alguien, por ejemplo la descripción de un "Varios", se guardan como texto. Si empiezan con `=`, `+`, `-` o `@`, aparecen en el Excel con un **apóstrofo adelante** (por ejemplo, `'-Promo`). Es la protección contra fórmulas y es a propósito: así el Excel no los ejecuta como fórmula.

## Límites

- **Rango**: hasta **366 días de trabajo** por archivo. Para más, bajá un año por vez. Si el rango es más largo, la pantalla dice: "El rango puede ser de hasta 366 días. Elegí fechas más cercanas o exportá por partes." Si la fecha final es anterior a la inicial, dice: "La fecha final no puede ser anterior a la inicial."
- **Filas**: un archivo puede tener hasta **20.000 filas** de datos, sumando todas las hojas. Si pasa, la pantalla dice: "Son demasiadas filas para un Excel: elegí menos días o más filtros." En el uso normal del kiosco no pasa; puede pasar con "Varios" o "Sin movimiento" de rangos muy largos.
- **Una exportación por vez.** Si otra persona está bajando un Excel, el sistema no arranca el tuyo y dice: "Se está armando otro Excel, probá en unos segundos." Esperá unos segundos y tocá **Exportar a Excel** de nuevo.
- **Tiempo**: si el reporte tarda demasiado, dice: "Tardó demasiado: probá con menos días."

> [!TIP]
> Si tenés que bajar un mes entero y pasa algún límite, partilo en dos: del día 1 al 15 y del 16 al último día. Cada archivo tiene sus propios totales, así que después los sumás a mano.
