# Instalación del sistema en la PC del kiosco (Windows)

Para: **quien instala** el sistema (el desarrollador o la persona de confianza que sigue esta guía). **No** es para el personal del kiosco: para ellos está el [manual de uso](../manual/README.md).

Esta carpeta explica cómo dejar el sistema funcionando en la PC de Windows del kiosco, cómo actualizarlo, cómo restaurar una copia y qué hacer si se corta la luz. Las decisiones técnicas están en el [ADR 006](../decisiones/006-instalacion-windows-y-backups.md) y en el [ADR 009](../decisiones/009-instalador-windows.md).

**El camino principal es el instalador `.exe`.** Empezá por la [guía 00](00-antes-del-instalador.md): ahí está qué bajar, cómo comprobarlo y qué hacer con los avisos de Windows. Cada guía de la 01 a la 08 tiene dos partes: **"Con el instalador"** (lo que hace el `.exe` solo y lo que te pregunta) y **"A mano (respaldo)"** (el procedimiento completo, por si el instalador no sirve).

> [!NOTE]
> Los comandos de Windows que aparecen acá son los que usan los scripts de `deploy/windows/`. Donde hay algo que solo se puede confirmar en la PC real, está marcado como **(comprobar en la PC)**. Los nombres de menús y botones de Windows cambian según la versión: si no coinciden, buscá la opción con el mismo sentido.

## Antes de empezar

- Una **PC con Windows 10 u 11 de 64 bits**, con 8 GB de memoria, conectada a internet para instalar (después el sistema funciona sin internet).
- Una **cuenta de administrador** de Windows para instalar. El día a día del kiosco se hace con un usuario **sin** permisos de administrador (ver [guía 01](01-preparar-la-pc.md)).
- Las **contraseñas de emergencia** que el dueño guarda fuera de la PC (la de `postgres`, la de `kiosco_owner` y la de administrador de Windows). **Nunca se guardan en archivos ni en el repositorio.** Se escriben en el momento que se piden.
- Las **dos copias de la clave privada** de las copias (las guarda el dueño, fuera de la PC; se generan en la guía 07). Sin ellas no se puede abrir ninguna copia.
- Dos **pendrives**: uno para la clave del dueño y otro para la copia extra (opcional).
- El **instalador** (`kiosco-instalador-vX.Y.Z.exe`) y el **.zip** de la versión aprobada, desde la página **Releases** de GitHub, con su `SHA256SUMS.txt`. Ver la [guía 00](00-antes-del-instalador.md).
- Tener a mano la [lista de datos del cliente](13-datos-del-cliente.md) completa.

> [!WARNING]
> **Para el camino a mano (respaldo)**, todos los comandos se corren en PowerShell como administrador, parados en la carpeta `C:\kiosco\app`. Motivo: el archivo `.env` (con las claves) solo lo pueden leer los administradores y la cuenta del servicio.
>
> Para abrirla: tocá Inicio, escribí `PowerShell`, clic derecho sobre **Windows PowerShell** (o **PowerShell**) y elegí **Ejecutar como administrador**.

## Orden de las guías

| # | Guía | Qué resuelve |
|---|---|---|
| 00 | [Antes de correr el instalador](00-antes-del-instalador.md) | Bajar los archivos, comparar la huella (SHA-256), pendrive, modo sin internet, SmartScreen, Smart App Control y qué hacer con cada aviso. |
| 01 | [Preparar la PC](01-preparar-la-pc.md) | Región, zona horaria, inicio rápido, energía, usuario diario y red privada. |
| 02 | [PostgreSQL 16](02-postgresql.md) | Instalar la base y ajustar su configuración. |
| 03 | [Node 24 y el código](03-node-y-el-codigo.md) | Instalar Node, poner la versión en `C:\kiosco\app` y compilarla. |
| 04 | [Base, usuarios y `.env`](04-base-usuarios-y-env.md) | Crear la base y sus tres usuarios, y configurar el `.env`. |
| 05 | [Migrar y datos iniciales](05-migrar-y-datos-iniciales.md) | Crear las tablas, cargar datos de producción y el primer dueño. |
| 06 | [Servicio, firewall e IP fija](06-servicio-firewall-e-ip.md) | Que la API arranque sola con Windows y se pueda entrar desde el WiFi. |
| 07 | [Copias: clave, Google Drive y pendrive](07-copias-drive-y-pendrive.md) | Generar la clave de las copias con el dueño, Google Drive para escritorio y segunda copia. |
| 08 | [Comprobar el arranque y entrar desde una tablet](08-comprobar-arranque-y-tablet.md) | Reiniciar la PC y verificar que todo funciona solo. |
| 09 | [Actualizar el sistema](09-actualizar-el-sistema.md) | Lista de control para pasar a una versión nueva. |
| 10 | [Restaurar una copia](10-restaurar-una-copia.md) | Volver a los datos de una copia, la prueba mensual y el cambio de clave. |
| 11 | [`owner:reset` en la PC](11-owner-reset-en-la-pc.md) | Recuperar el acceso del dueño si olvidó su contraseña. |
| 12 | [UPS y corte de luz](12-ups-y-corte-de-luz.md) | Recomendación de UPS y qué hacer si se corta la luz. |
| 13 | [Datos del cliente](13-datos-del-cliente.md) | Checklist imprimible de lo que hay que pedir antes de ir. |

## Instalación con el instalador (camino principal)

1. Hacer la [guía 00](00-antes-del-instalador.md): bajar los tres archivos, comparar la huella con la publicada y con la del canal aparte, y llevarlos a la PC del kiosco.
2. Correr `kiosco-instalador-vX.Y.Z.exe` como administrador. Sigue la lista de pasos de las guías 01 a 08. Cada guía dice qué hace el instalador solo, qué te pregunta y qué queda a mano.
3. Escribir las claves **cuando las pide** (dos veces las nuevas). El instalador no propone claves ni las guarda.
4. Al final, hacer la **lista de control a mano** que muestra el instalador: reservar la IP en el router, Google Drive, copia 2 de la clave, reiniciar la PC sin iniciar sesión y probar desde una tablet, vender sin internet.
5. Si se cortó o se cerró la ventana, volver a correr el `.exe`: sigue desde donde quedó. Si se cortó la luz durante la recuperación de la clave de `postgres`, volver a correrlo **antes de usar la PC**.
6. Si algo falla, el registro de la instalación está en `C:\kiosco\installer\logs\`. No tiene claves.

## Instalación a mano (respaldo)

Usá esto solo si el instalador no sirve. Es el mismo resultado, paso por paso.

1. Preparar la PC (guía 01).
2. Instalar PostgreSQL 16 y ajustarlo (guía 02).
3. Instalar Node 24 y dejar el código compilado en `C:\kiosco\app` (guía 03).
4. Crear la base y los tres usuarios, y el `.env` (guía 04).
5. Migrar, cargar datos de producción y crear el dueño (guía 05).
6. Instalar el servicio, el firewall y la IP fija (guía 06).
7. Generar la clave de las copias con el dueño, configurar Google Drive y, si se quiere, el pendrive (guía 07).
8. Reiniciar la PC, entrar desde una tablet y comprobar las copias cifradas (guía 08).

Si después hay que **actualizar**, ir a la guía 09. Si hay que **volver a una copia** o hacer la **prueba mensual**, la guía 10.

## Qué no se puede hacer desde la web

Por seguridad, **no hay botones en la pantalla** para restaurar copias, descargarlas, descifrarlas ni hacer una copia a mano. Todo eso se hace en la PC, desde la consola, con las guías de esta carpeta. Las copias se abren solo con la clave privada que guarda el dueño, que nunca está en la PC.
