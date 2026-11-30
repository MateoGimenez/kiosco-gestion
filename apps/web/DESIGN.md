# Diseño de la interfaz (apps/web)

Superficie de **trabajo** (herramienta de mostrador), no de marketing: manda la velocidad y la claridad.
Tema claro. Todo empaquetado localmente: sin CDN, sin fuentes ni íconos externos (CSP `default-src 'self'`).

## Escena de uso
PC del mostrador con teclado y lector de código de barras, fila esperando, luz de local. Dueño y encargado
también desde el celular. Usuarios no técnicos.

## Tokens (`src/styles/tokens.css`)
- **Color (OKLCH):** neutros cálidos con leve tinte verde, nunca gris puro. Marca: verde profundo `--color-primary`
  (texto blanco encima, contraste mayor a 7:1). Estados: `--color-danger`, `--color-success`, `--color-warning`,
  cada uno con su versión `-soft` para fondos. Un estado nunca se comunica solo con color: siempre lleva texto.
- **Tipografía:** fuentes del sistema (`system-ui`), sin descargas. Escala 15 / 17 / 20 / 26 / 34 px. Números
  con `tabular-nums` en todo el sistema para que los importes alineen.
- **Espaciado:** base de 4px (`--space-1` a `--space-7`). Radios 6 / 10 / 14 px. Sombra única `--shadow-sm`.
- **Tamaños táctiles:** mínimo 44px (`--target-min`); acciones principales y campos 56px (`--target-large`).
- **Foco:** anillo doble azul visible (`--focus-ring`) con `:focus-visible`; nunca se quita sin reemplazo.

## Criterios
- Todo se puede hacer con teclado; el foco siempre se ve. Botones y campos grandes.
- Textos en español rioplatense, con voseo ("Reintentar", "Revisá"). Los errores dicen qué pasó y qué hacer.
- Toda pantalla tiene estado de carga, error y vacío. Usar `LoadingState` y `ErrorMessage`.
- Sin tarjetas anidadas, sin degradados, sin decoración. Movimiento mínimo y respeta `prefers-reduced-motion`.
- Dinero y fechas en es-AR con las funciones de `@kiosco/shared`, nunca a mano.
- Mostrar u ocultar según el rol es solo comodidad (`layout/navigation.ts`); la seguridad es del backend.

## Componentes base (`src/components`, estilos en `src/styles/components.css`)
`Button` (primary, secondary, danger; `large`; `loading`), `TextField` (label, hint, error asociado con
`aria-describedby`), `ErrorMessage` (con "Reintentar" opcional), `LoadingState`. Layout: `layout/AppLayout`
(barra superior con usuario y "Cambiar usuario", navegación filtrada por rol).

## Pantallas de sesión y usuarios (Etapa 1)
Componentes nuevos: `SelectField`, `PasswordField` (con "Mostrar contraseña"), `Notice` (aviso `aria-live`:
info, success, warning), `ConfirmDialog` (`<dialog>` nativo, foco inicial en "Cancelar"). Estilos en
`styles/screens.css`. Contexto de producto en `PRODUCT.md`.
- Login: tarjeta centrada, foco en Usuario, Enter envía, error arriba del formulario con el texto por `code`.
- Lista de usuarios: filas en pantallas anchas y fichas apiladas bajo 52rem; desactivado = texto atenuado + insignia con texto.
- Crear usuario y resetear contraseña se deshabilitan o explican con "solo desde el local" si la sesión es REMOTE.

## Precios (Etapa 6)
Estilos en `styles/pricing.css`; lógica sin React en `lib/pricing/` (tipos y esquemas salen de `@kiosco/shared`).
- **Aumento masivo** (`/pricing/aumento-masivo`): filtro en 3 pasos, vista previa con casillas (todas tildadas al abrir),
  resumen "N de M" en una barra fija abajo con el botón de aplicar. Una fila destildada se apaga y dice "No cambia";
  una fila a pérdida lleva borde y fondo rojos más la insignia "A pérdida" (nunca solo color). Solo se mandan filtro,
  huella, destildados y `clientRequestId`.
- **Precios después de una compra** (`components/purchases/PriceDecisions`): se usa en el aviso al guardar y en el detalle.
  Tres opciones por producto (usar sugerido, otro precio, dejar igual; "dejar igual" viene marcada).
- **Historial** (`components/pricing/PriceHistory`): antes arriba atenuado, después abajo en negrita solo en lo que cambió.
