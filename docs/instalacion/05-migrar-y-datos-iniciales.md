# 05. Migrar y datos iniciales

Para: quien instala. Acá se crean las **tablas** de la base, se cargan los datos mínimos que el sistema necesita para vender y se crea el **primer dueño**.

Necesitás: la base y los usuarios de la guía 04, el `.env` listo y la clave de `kiosco_owner` (la guarda el dueño; se escribe en el momento, nunca se guarda).

> [!WARNING]
> Estos comandos leen el `.env`: corrélos **como administrador**, parados en `C:\kiosco\app`.

## Con el instalador (camino principal)

El instalador hace esta guía solo. Antes, leé la [guía 00](00-antes-del-instalador.md).

**Lo que hace el `.exe` (pasos de la lista):**

- `db.migrate`: aplica las migraciones (crea las tablas) y los permisos de `kiosco_app` y `kiosco_backup`. Usa la clave de `kiosco_owner` solo mientras corre, sin guardarla.
- `db.seedproduction`: carga "Varios" y los 5 medios de pago. **No** carga datos de ejemplo.
- `db.owner`: crea al dueño del sistema con el usuario, el nombre y la clave que le indiques.

**Lo que te pregunta:**

- La clave de `kiosco_owner`, cuando hace falta.
- El usuario del dueño, su nombre completo y su clave (dos veces). La clave tiene las reglas de la aplicación. Si la rechaza, muestra el motivo y vuelve a pedirla.

**Lo que queda a mano:** nada en esta guía. El dueño crea después a encargados y empleados desde **Sistema > Usuarios**.

## A mano (respaldo)

Usá esta parte solo si el instalador no sirve.

### Paso 1: migrar y dar permisos

El script `update-db.ps1` hace dos cosas con el usuario **dueño** de las tablas: aplica las migraciones (crea las tablas) y después aplica los permisos finos de `kiosco_app` y `kiosco_backup`.

```powershell
cd C:\kiosco\app
powershell -ExecutionPolicy Bypass -File deploy\windows\update-db.ps1
```

1. Te pide la clave de `kiosco_owner`. Escribila (no se ve al tipear).
2. Muestra `1/2 Migraciones...` y después `2/2 Permisos...`.
3. Al final dice **Base al día.**

Si falla, el mensaje dice si fallaron las migraciones o los permisos. Revisá la clave y que la base exista. No sigas hasta que diga **Base al día.**

> [!NOTE]
> La clave de `kiosco_owner` **no** queda en el `.env` ni en ningún archivo: el script la arma en memoria solo mientras corre.

**Cómo verificar** la extensión de búsqueda sin acentos (después de migrar). Con `psql` como `postgres`, conectado a `kiosco`:

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h 127.0.0.1 -d kiosco -c "SELECT unaccent('Café');"
```

Tiene que dar **Cafe**. (comprobar en la PC)

Si la migración falla por permisos sobre las extensiones, crealas una vez como `postgres` (la guía del README raíz, sección "Extensiones de la base para buscar", explica cómo).

### Paso 2: datos de producción

```powershell
npm run db:seed:production
```

Este comando **no** carga datos de ejemplo. Deja solo lo que el sistema necesita:

- La categoría y subcategoría **"Varios"** y el producto especial **"Varios"** (para vender algo sin código).
- Verifica que estén la fila de configuración y los **5 medios de pago** (los crea la migración).

Al final muestra algo como `Seed de producción: configuración y 5 medios de pago en orden; "Varios" creado.` Se puede correr varias veces sin duplicar nada.

> [!WARNING]
> **No** corras `npm run db:seed` en la PC del kiosco. Ese carga 51 productos, 9 categorías y 4 proveedores **de ejemplo** y no hace falta. Es solo para desarrollo.

### Paso 3: crear al primer dueño

```powershell
npm run owner:reset
```

Pide, en orden:

1. **Nombre de usuario del dueño** (por ejemplo, `dora.d`).
2. **Nombre completo** (solo si el usuario no existe).
3. **Contraseña nueva**, dos veces. No se ve al tipear.

Al final dice `Listo: se creó el dueño [usuario].`

La contraseña que elige el dueño acá **no** le pide cambio al entrar. Es la que queda.

El procedimiento completo está en la [guía 11](11-owner-reset-en-la-pc.md) (para cuando el dueño olvida su clave).

> [!NOTE]
> Los demás usuarios (encargados y empleados) los carga el dueño después de entrar: menú **Sistema**, opción **Usuarios** (solo el dueño lo ve).

## Listo cuando

- [ ] `update-db.ps1` terminó con **Base al día.**
- [ ] `unaccent('Café')` da `Cafe`.
- [ ] `npm run db:seed:production` dice que el seed quedó hecho.
- [ ] `npm run owner:reset` creó al dueño.

Siguiente: [06. Servicio, firewall e IP fija](06-servicio-firewall-e-ip.md).
