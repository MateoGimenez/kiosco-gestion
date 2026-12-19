# Instalación del sistema en la PC del kiosco (Windows)

> [!IMPORTANT]
> **Desde ahora, la instalación normal es con `KioscoSetup.exe`.** El kiosquero instala solo, sin consola ni comandos. Para entregar la hoja al cliente, usá [`docs/cliente/instalar-kiosco.md`](../cliente/instalar-kiosco.md). Las decisiones están en el [ADR 009](../decisiones/009-instalador-windows.md).
>
> Las guías **01 a 13** de esta carpeta quedan como **referencia técnica para soporte**: restaurar una copia, la prueba mensual y el cambio de la clave de las copias están en la [guía 10](10-restaurar-una-copia.md) (y en el ADR 009, sección 11). Para el resto, seguí una guía solo si soporte te la pide.

Para: **quien instala** el sistema (el desarrollador o la persona de confianza que sigue esta guía). **No** es para el personal del kiosco: para ellos está el [manual de uso](../manual/README.md).

Esta carpeta explica, paso a paso, cómo dejar el sistema funcionando en la PC de Windows del kiosco, cómo actualizarlo, cómo restaurar una copia y qué hacer si se corta la luz. Las decisiones técnicas están en el [ADR 006](../decisiones/006-instalacion-windows-y-backups.md).

> [!NOTE]
> Los comandos de Windows que aparecen acá son los que usan los scripts de `deploy/windows/`. Donde hay algo que solo se puede confirmar en la PC real, está marcado como **(comprobar en la PC)**. Los nombres de menús y botones de Windows cambian según la versión: si no coinciden, buscá la opción con el mismo sentido.

## Antes de empezar

- Una **PC con Windows 10 u 11 de 64 bits**, con 8 GB de memoria, conectada a internet para instalar (después el sistema funciona sin internet).
- Una **cuenta de administrador** de Windows para instalar. El día a día del kiosco se hace con un usuario **sin** permisos de administrador (ver [guía 01](01-preparar-la-pc.md)).
- Las **contraseñas de emergencia** que el dueño guarda fuera de la PC (la de `postgres`, la de `kiosco_owner` y la de administrador de Windows). **Nunca se guardan en archivos ni en el repositorio.** Se escriben en el momento que se piden.
- Las **dos copias de la clave privada** de las copias (las guarda el dueño, fuera de la PC; se generan en la guía 07). Sin ellas no se puede abrir ninguna copia.
- Dos **pendrives**: uno para la clave del dueño y otro para la copia extra (opcional).
- El **.zip** de la versión aprobada del sistema (la entrega quien instala; ver [guía 03](03-node-y-el-codigo.md)).
- Tener a mano la [lista de datos del cliente](13-datos-del-cliente.md) completa.

> [!WARNING]
> **Todos los comandos de instalación se corren en PowerShell como administrador**, parados en la carpeta `C:\kiosco\app`. Motivo: el archivo `.env` (con las claves) solo lo pueden leer los administradores y la cuenta del servicio.
>
> Para abrirla: tocá Inicio, escribí `PowerShell`, clic derecho sobre **Windows PowerShell** (o **PowerShell**) y elegí **Ejecutar como administrador**.

## Para el desarrollador: regenerar `KioscoSetup.exe`

Un solo comando arma el instalador desde la raíz del repositorio:

```bash
npm run instalador
```

- **En Windows:** hace falta tener **Inno Setup 7** instalado.
- **En Linux o macOS:** hace falta **Docker**. El compilador de Inno corre dentro de un contenedor.
- El resultado queda en `build/instalador/KioscoSetup.exe`.
- El comando baja y verifica las piezas, compila el monorepo y arma la carpeta de la app para Windows x64. Las opciones para saltear pasos (`--skip-install`, `--skip-build`, `--skip-iscc`) están en el encabezado de `deploy/installer/build.mjs`.

> [!NOTE]
> Para la entrega a un cliente, el ADR 009 (sección 1) pide armar el instalador en un equipo Windows de CI. El comando de arriba sirve para probar en el equipo del desarrollador.

## Orden de las guías

| # | Guía | Qué resuelve |
|---|---|---|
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

## Resumen de la instalación desde cero

1. Preparar la PC (guía 01).
2. Instalar PostgreSQL 16 y ajustarlo (guía 02).
3. Instalar Node 24 y compilar el código en `C:\kiosco\app` (guía 03).
4. Crear la base y los tres usuarios, y el `.env` (guía 04).
5. Migrar, cargar datos de producción y crear el dueño (guía 05).
6. Instalar el servicio, el firewall y la IP fija (guía 06).
7. Generar la clave de las copias con el dueño, configurar Google Drive y, si se quiere, el pendrive (guía 07).
8. Reiniciar la PC, entrar desde una tablet y comprobar las copias cifradas (guía 08).

Si después hay que **actualizar**, ir a la guía 09. Si hay que **volver a una copia** o hacer la **prueba mensual**, la guía 10.

## Qué no se puede hacer desde la web

Por seguridad, **no hay botones en la pantalla** para restaurar copias, descargarlas, descifrarlas ni hacer una copia a mano. Todo eso se hace en la PC, desde la consola, con las guías de esta carpeta. Las copias se abren solo con la clave privada que guarda el dueño, que nunca está en la PC.
