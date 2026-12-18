# ADR 009 — Instalador `.exe` para la PC del kiosco (Windows)

- **Estado:** **Aceptado** (2026-12-18). El dueño del proyecto aprobó el ADR y eligió la opción recomendada en todas las preguntas (P-1 a P-13, sección 14). `seguridad` lo revisó **antes** del código: "aprobado con cambios"; todos sus hallazgos quedaron incorporados en las secciones que corresponden (resumen y ubicación en la sección 16).
- **Fecha:** 2026-12-18 (propuesto, revisado por `seguridad` y aceptado el mismo día).
- **Etapa:** **Etapa 9 — Instalador para Windows** de `plan.md`. Tailscale pasa a ser la **Etapa 10**.
- **Número:** el pedido decía "ADR 007", pero el 007 (vista previa con huella) y el 008 (reportes) ya existen: este es el **009**.
- **Origen:** pedido del dueño (2026-12-18): un `.exe` que haga la instalación guiada de punta a punta con la menor cantidad de pasos a mano; errores encontrados en la instalación real (sección 11).
- **Relacionado:** ADR 006 (todo lo de seguridad de la instalación sigue valiendo y **manda** sobre este ADR; se modificó el 2026-12-18 para alinearlo con este, ver su encabezado), ADR 001 (un solo `.env`, un solo proceso), ADR 003 (red local, `LOCAL_CIDRS`, firewall). Guías `docs/instalacion/01` a `08`. Scripts `deploy/windows/*`. `apps/api/prisma.config.ts`.
- **Revisa en parte** la fila "Instalar con un instalador `.msi` propio" de las alternativas descartadas del ADR 006: el dueño pidió un instalador. Lo que se descartaba ahí (un `.msi` con toda la lógica adentro) sigue descartado (sección 3); lo que se hace es un envoltorio fino sobre los mismos scripts de PowerShell.

---

## 1. Contexto

Hoy la instalación se hace siguiendo a mano las guías 01 a 08: decenas de comandos en "PowerShell como administrador", archivos de configuración editados con el Bloc de notas y claves que se escriben en varios lugares. En la instalación real aparecieron siete errores (sección 11): uno dejó `C:\kiosco` sin permisos, otro cortó `npm ci`, y una PC traía PostgreSQL ya instalado sin que nadie recordara la clave de `postgres`. El dueño pidió un **instalador `.exe`** que haga todo eso guiado y que se pueda volver a correr sin romper nada.

La PC del kiosco es **una sola**, con Windows 10 u 11 de 64 bits y 8 GB; la instala el desarrollador o una persona de confianza, con el dueño presente para la clave de las copias (ADR 006 6.7.5). No hay un parque de PC ni un dominio de Windows.

## 2. Requisitos y restricciones

### 2.1 Lo que pidió el dueño (resumen fiel, con sus decisiones del 2026-12-18)

| # | Requisito |
|---|---|
| R1 | Un `.exe` para la PC del kiosco con un **asistente paso a paso en español rioplatense**, que muestre **lo hecho y lo pendiente**. |
| R2 | Cubre **automáticamente** las guías 01 a 06 y lo automatizable de la 07 y la 08 (detalle por guía en la sección 6.6). |
| R3 | **Idempotente y reanudable:** se puede cortar y volver a correr; guarda el progreso **sin secretos**. |
| R4 | Cada paso comprueba el **"Listo cuando"** de su guía y **frena** con un mensaje claro si no se cumple. |
| R5 | Registro **sin ninguna clave**. Ubicación decidida por el dueño (P-12): `C:\kiosco\installer\logs\instalacion-*.log` (solo administradores), en lugar de `C:\kiosco\data\logs`, donde puede escribir el servicio. |
| R6 | **Modo sin internet:** usa los instaladores y `.zip` que estén en la carpeta del instalador. El código llega como **paquete precompilado en CI** (P-3): la PC no corre `npm ci` ni `npm run build`. |
| R7 | **Fuera de alcance:** Tailscale (Etapa 10), restaurar (guía 10), actualizar (guía 09) y **desinstalar** (P-13). El diseño queda preparado para sumar "actualizar". |

### 2.2 Seguridad no negociable (ADR 006 y pedido del dueño)

| # | Regla |
|---|---|
| S1 | Las claves (`postgres`, `kiosco_owner`, `kiosco_app`, `kiosco_backup` y la del dueño del sistema) **se escriben en el momento**. Nunca en la línea de comandos, el historial, el registro ni un archivo, **salvo** la de `kiosco_app` y `kiosco_backup` dentro del `.env` protegido. Única excepción acotada: la clave **de un solo uso** del instalador de EDB (8.1), que no es ninguna de estas. |
| S2 | Claves de la base: **solo letras y números, 20 caracteres o más, las tres distintas entre sí**. La de `postgres` sigue la misma regla y además es distinta de las otras tres (P-4). La del dueño del sistema sigue las reglas de la aplicación (`PasswordSchema`, P-4). |
| S3 | A PostgreSQL nunca se le manda una clave de usuario en claro: se calcula el **verificador SCRAM-SHA-256 del lado del cliente** (lo mismo que hace `\password` de `psql`) y se entrega por entrada estándar. |
| S4 | Se verifica el **SHA-256** de todo lo descargado: WinSW, `age`, el instalador de PostgreSQL, el de Node y el paquete del código. |
| S5 | El `.exe` corre como administrador. Integridad (P-1, P-2): **sin firma**, build solo en CI, SHA-256 publicado en GitHub Releases **y enviado por un canal aparte**, entrega por pendrive (sección 9). |
| S6 | La clave **privada** de `age` **nunca toca el disco `C:`**. |

### 2.3 Restricciones técnicas

- Windows 10/11 de 64 bits trae **Windows PowerShell 5.1** y **.NET Framework 4.8**; no trae PowerShell 7, Node ni .NET 8+.
- Los scripts de `deploy/windows/` ya están revisados por `seguridad` y los usan también las guías 09 (actualizar) y 10 (restaurar): tienen que seguir siendo **la única definición** de permisos, servicio, firewall y clave de las copias.
- El equipo trabaja en TypeScript y PowerShell. No hay C# en el proyecto.
- CI hoy corre en `ubuntu-latest`; para el instalador y el paquete del código hace falta un runner `windows-latest`.

---

## 3. Opciones

### 3.1 Las cuatro opciones

**(a) Inno Setup (o WiX) que envuelve un motor en PowerShell.** El `.exe` lo arma Inno Setup: pide permisos de administrador, extrae los scripts a una carpeta temporal del administrador y lanza el asistente, que es un **módulo de PowerShell 5.1** (consola). Inno no maneja ninguna clave. WiX hace lo mismo pero produce un `.msi`.

**(b) Node SEA (*single executable application*).** Un `.exe` que lleva Node adentro y un programa en TypeScript (el mismo lenguaje de la aplicación) que hace la instalación, llamando a PowerShell para lo que es de Windows.

**(c) .NET (WinForms o WPF).** Un programa en C# con ventanas. Dos sabores: *framework-dependent* sobre **.NET Framework 4.8** (ya viene en Windows) o *self-contained* con .NET 8/10 adentro.

**(d) PowerShell compilado con `ps2exe`.** Convierte el script en un `.exe` que trae su propio "anfitrión" de PowerShell.

### 3.2 Comparación

| | (a) Inno Setup + PowerShell | (a') WiX + PowerShell | (b) Node SEA | (c) .NET Framework 4.8 | (c') .NET 8/10 self-contained | (d) ps2exe |
|---|---|---|---|---|---|---|
| **Tamaño aprox.** | 2 a 5 MB (Inno + scripts; el paquete del código va aparte, 5.5) | Parecido, en `.msi` | 70 a 100 MB (lleva `node.exe`) | Menos de 1 MB + lo mismo que (a) | 60 a 150 MB (WinForms no admite recorte) | Menos de 1 MB |
| **Lenguaje del asistente** | PowerShell 5.1 (el de los scripts actuales) | PowerShell + XML de WiX + acciones a medida | TypeScript, pero llama a PowerShell para todo lo de Windows | C# (nuevo en el proyecto) | C# | PowerShell |
| **Reusa los `.ps1` actuales** | Sí, directo | Sí, como acciones a medida | Sí, como procesos hijos | Sí, como procesos hijos | Igual que (c) | Sí |
| **Firma de código** | `signtool` sobre el `.exe` (Inno lo integra). Los `.ps1` también se pueden firmar | `signtool` sobre el `.msi` | Hay que **sacar la firma de `node.exe`**, inyectar el programa y volver a firmar | `signtool`, normal | `signtool`, normal | `signtool`, pero no evita las detecciones (abajo) |
| **Antivirus** | Instaladores Inno: muy usados, falsos positivos raros; lanzar `powershell -ExecutionPolicy Bypass` puede llamar la atención de la heurística | Raro | Sin datos confiables (**comprobar en la VM**) | Raro | Raro | **Alto:** el propio autor de PS2EXE avisa que cada vez más antivirus marcan como malicioso lo que genera, y el arreglo es reportar cada versión a cada fabricante (fuente 7) |
| **Cómo captura las claves** | `Read-Host -AsSecureString` en la consola del asistente (oculto, no va al historial ni a la transcripción). Inno **no** toca claves | Igual, pero las acciones del `.msi` diferidas corren como SYSTEM sin consola: las claves no se pueden pedir ahí | `readline` silenciado (como `owner-reset.ts`) | Caja de texto con caracteres ocultos, en memoria | Igual que (c) | `Read-Host` dentro del anfitrión de ps2exe (con `-noConsole`, en ventanitas) |
| **Riesgo de que una clave quede en disco** | Bajo si se respetan las reglas de 7.1: transcripción y registro de módulos **apagados** (se comprueba al arrancar), **nunca** una clave en claro como parámetro de un cmdlet, y nada de código armado a partir de texto (`Invoke-Expression`, `[scriptblock]::Create`, `Add-Type`) | Igual que (a) | Bajo (los procesos de PowerShell que lanza no reciben claves) | El más bajo: el registro de PowerShell no ve nada | Igual que (c) | Igual que (a) más el anfitrión de ps2exe (poco conocido) |
| **Reanudable / estado** | Lo hace el motor (sección 6) | El modelo de `.msi` (transacción y vuelta atrás) **choca** con pasos largos, interactivos y reanudables | Lo hace el programa | Lo hace el programa | Igual | Igual que (a) |
| **Pruebas** | **Pester 5** (unitarias con `Mock`, e integración en un runner de Windows) | Pester para los scripts; WiX casi no se prueba | **Vitest** (el equipo ya lo usa) | xUnit/NUnit (nuevo) | Igual que (c) | Pester sobre el script **antes** de compilar; el anfitrión compilado se comporta distinto |
| **CI (GitHub Actions `windows-latest`)** | Instalar Inno (6.4 o más nuevo) con versión y hash fijos, `ISCC.exe`, publicar. No dar por hecho que Inno viene instalado en el runner (fuente 10) | `dotnet tool` + `wix build` | `actions/setup-node` + `postject` (en Node 24 todavía no está `--build-sea`, que aparece en las 25.x; fuente 6). El programa tiene que armarse con **la misma versión exacta** de Node que lo ejecuta | `dotnet build` con los ensamblados de referencia de 4.8 | `dotnet publish -r win-x64 --self-contained` | `Install-Module ps2exe` + `Invoke-ps2exe` |
| **Madurez** | Inno: décadas, estable | Estable, pero complejo | SEA sigue en "Stability 1.1 – Active development" (fuente 6) | Estable | Estable | Proyecto chico; su autor amenazó con discontinuarlo por los antivirus |
| **Mantenimiento** | Un solo lenguaje para todo lo de Windows (ya se usa). Hay que cuidar las rarezas de PowerShell 5.1 (error 7) | XML de WiX y acciones a medida: curva alta | Dos lenguajes: TS orquesta y PowerShell hace casi todo el trabajo de Windows | Dos lenguajes: C# nuevo + los `.ps1` que quedan | Igual que (c) y un `.exe` enorme por versión | Igual que (a) pero con el problema de antivirus en cada versión |

### 3.3 Qué pesa más

1. **Los scripts de `deploy/windows/` tienen que seguir siendo la fuente única** (los usan también actualizar y restaurar). Cualquier opción termina llamando a PowerShell para lo de Windows (permisos, servicio, firewall, usuarios locales, energía). Con (a) el asistente **es** PowerShell: no hay un segundo lenguaje que traduzca a PowerShell.
2. **Las claves:** (c) es la opción más limpia (el registro de PowerShell no ve nada), pero (a) cumple S1 con controles concretos y comprobables (sección 7.1 y la búsqueda en el registro de eventos de la sección 12.2). La diferencia no justifica sumar C# al proyecto.
3. **Antivirus:** descarta (d).
4. **Tamaño y madurez:** desfavorecen (b) y (c').
5. **El modelo de `.msi`** (WiX) no encaja con un asistente largo, interactivo y reanudable que pide claves: las acciones que cambian el sistema corren como SYSTEM sin consola. Inno es más simple y alcanza.

## 4. Decisión

**Opción (a): Inno Setup (6.4 o más nuevo) como envoltorio fino, sin firma de código (P-1 a), + un motor de instalación en PowerShell 5.1 con asistente de consola.**

- **Por qué:** es la opción más simple que cumple todo. Reusa sin cambios de lenguaje los scripts ya revisados, se prueba con Pester, pesa pocos MB, Inno ya trae traducción al español y maneja la elevación a administrador. El asistente de consola cumple R1 (pantalla con la lista de pasos hechos y pendientes, preguntas una por una).
- **Pros:** un solo lenguaje para Windows; el motor queda separado de la interfaz (si algún día se quiere una ventana en vez de consola, se cambia solo esa capa); `.exe` chico; CI simple.
- **Contras:** PowerShell 5.1 tiene rarezas que ya nos mordieron (errores 2 y 7): el motor las encapsula en funciones únicas (`Invoke-NativeCommand`, `Set-FolderAcl`, sección 11) y Pester las cubre. Hay que comprobar al arrancar que la transcripción y el registro de módulos de PowerShell estén apagados, que la consola esté en modo de lenguaje completo y que Smart App Control no esté activo (6.3). La interfaz es de consola, no de ventanas.
- **Descartadas:** (a') WiX, (b) Node SEA, (c) y (c') .NET y (d) ps2exe, por lo de la sección 3.3.

---

## 5. Arquitectura

### 5.1 Estructura de `deploy/windows/installer/`

```text
deploy/windows/
  install-service.ps1, apply-permissions.ps1, firewall.ps1,     (siguen siendo la fuente única; se corrigen
  set-backup-key.ps1, update-db.ps1, restore-attachments.ps1     según la sección 11; el instalador los llama
  kiosco-api.xml                                                 desde su copia verificada en installer\run\)
  sql/setup-database.sql
  installer/
    kiosco-setup.iss              Inno Setup: elevación, extracción a {tmp}, lanza el asistente. Sin lógica.
    artifacts.json                Manifiesto de artefactos (5.5): versión, URL, nombre, SHA-256, firmante esperado.
    Start-KioscoSetup.ps1         Punto de entrada: entorno seguro (5.1.1), controles previos (6.3), copia a run\ y arranque.
    KioscoSetup/                  Módulo de PowerShell (el motor)
      KioscoSetup.psd1 / .psm1
      Engine/
        Invoke-SetupPlan.ps1      Corre un "plan" (lista de pasos) con Test/Apply/Verify (5.2)
        State.ps1                 Lectura/escritura del estado (5.3)
        Log.ps1                   Registro con redacción (5.4)
        Native.ps1                Invoke-NativeCommand: procesos hijos sin 2>&1, con env, stdin y comillas propias (7.2, error 7)
        Acl.ps1                   Set-FolderAcl: ACL armada desde cero con .NET (error 2, 5.1.2)
        Secrets.ps1               Read-Secret, Test-DbPassword, New-OneTimePassword, registro de secretos para redactar (7.1)
        Scram.ps1                 New-ScramSha256Verifier (7.3)
        Artifacts.ps1             Get-Artifact (descarga o carpeta local), copia bloqueada, SHA-256, Authenticode (5.5)
        PgConfig.ps1              Leer/escribir postgresql.conf, pg_hba.conf y pg_ident.conf con respaldo; includes (8)
        Ui.ps1                    Pantalla de lista de pasos, preguntas y mensajes (única capa de interfaz)
      Steps/                      Un archivo por paso (6.6): 00-Preflight.*.ps1, 01-Windows.*.ps1, 02-Postgres.*.ps1, ...
      Plans/
        install.psd1              Lista ordenada de pasos de la instalación
        (update.psd1)             Reservado para "actualizar" (5.6); no se escribe en esta etapa
    tests/                        Pester 5: *.Tests.ps1 (sección 12)
    build/
      Build-Installer.ps1         Arma el payload, calcula la lista de SHA-256 (payload-hashes.json) y compila con ISCC
      Build-AppPackage.ps1        Arma el paquete precompilado del código para Windows (5.5, P-3) y su lista de hashes del árbol
      Get-KioscoArtifacts.ps1     Para preparar el modo sin internet en otra PC (5.5)
```

- **Inno Setup** (`kiosco-setup.iss`, versión **6.4 o más nueva**, fijada en CI con su hash): `PrivilegesRequired=admin`, `ArchitecturesInstallIn64BitMode=x64compatible` (para lanzar la PowerShell de 64 bits: la de 32 no tiene el módulo de usuarios locales), **`Uninstallable=no`** (P-13: sin desinstalador), `CreateAppDir=no`, idioma español. Extrae el payload a `{tmp}` (la carpeta temporal **del administrador**) y corre `{sys}\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "{tmp}\Start-KioscoSetup.ps1" -SourceDir "{src}"`, esperando a que termine. `-ExecutionPolicy Bypass` vale solo para ese proceso; `-NoProfile` evita que se cargue el perfil del administrador. **Comprobar en la VM:** los permisos de `{tmp}` (solo el administrador, SYSTEM y Administradores) y que el `.exe` no cargue DLL de la carpeta desde donde se lo corre (por ejemplo, Descargas o el pendrive): es el ataque de "DLL plantada" que Inno corrigió en sus versiones recientes, y la razón del mínimo 6.4.
- **El payload incluye `payload-hashes.json`**: la lista de SHA-256 de **cada** archivo del payload (scripts del motor, `deploy\windows\*`, `artifacts.json`), calculada en CI. Viaja dentro del `.exe`, así que queda cubierta por el SHA-256 del `.exe` publicado (9.3).

#### 5.1.1 De dónde corre el código (M4)

1. `Start-KioscoSetup.ps1` arranca desde `{tmp}` y, **antes de cargar nada**, fija `$env:PSModulePath` a solo dos carpetas: `%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules` y la del módulo propio. Así no se carga ningún módulo de otra carpeta (por ejemplo, uno plantado en `Documentos\WindowsPowerShell\Modules` o en `Program Files`) aunque tenga el mismo nombre.
2. Dentro del motor, los cmdlets se llaman **con el nombre del módulo adelante** (`Microsoft.PowerShell.Management\Get-Item`, `Microsoft.PowerShell.LocalAccounts\New-LocalUser`, `Microsoft.PowerShell.Security\Get-Acl`...), para que una función o un alias con el mismo nombre no los reemplace.
3. Lee `payload-hashes.json` y lo deja en memoria.
4. Corre los controles previos que no dependen de `C:\kiosco` (6.3: administrador, Smart App Control y modo de lenguaje, registro de PowerShell).
5. Prepara `C:\kiosco` y `C:\kiosco\installer` (6.3, `preflight.root`, con ACL armadas desde cero).
6. **Copia todo el payload a `C:\kiosco\installer\run\`** (antes la vacía; la carpeta es solo de Administradores y SYSTEM, sin enlaces) y **verifica cada archivo de la copia** contra la lista en memoria (SHA-256, y que no haya archivos de más ni de menos). Si algo no coincide, frena.
7. A partir de ahí, el motor se carga **desde `run\`** y los scripts de `deploy\windows\` se llaman **desde esa copia**, nunca desde `{tmp}` ni desde `C:\kiosco\app`.

- **Por qué no se extrae directo a `C:\kiosco\installer`:** una carpeta nueva en `C:\` hereda "Usuarios autenticados: Modificar" (ADR 006 3.2), y una `C:\kiosco` que ya existía puede traer cualquier cosa (A2, 5.1.2). Primero se cierra la carpeta, después se copia y se verifica lo copiado (mismo criterio de "copiar y después verificar" del ADR 006 3.2). Para reanudar se vuelve a correr el `.exe` (que se verifica de nuevo); el estado está en `C:\kiosco\installer` (5.3).

#### 5.1.2 `C:\kiosco` que ya existía y ACL desde cero (A2)

- **Qué es "nuestro":** `C:\kiosco\installer\state.json` con el formato propio (versión de formato e identificador de instalación al azar), dentro de una `C:\kiosco\installer` cuya ACL es **exactamente** la esperada y cuyo dueño es Administradores. Cualquier otra cosa no lo es.
- **Si `C:\kiosco` existía sin un `state.json` nuestro, todo su contenido es no confiable:**
  1. **Enlaces:** se recorre el árbol y, si hay **cualquier** punto de reanálisis (junction, enlace simbólico, punto de montaje) en `C:\kiosco` o debajo, frena (el instalador no sigue enlaces ni los borra: lo resuelve una persona).
  2. **Dueño y ACL:** se toma la propiedad para Administradores y se arma la ACL de `C:\kiosco` **desde cero**; después se restablecen las de todo lo que hay abajo (`icacls C:\kiosco /reset /T /C`, para que hereden de la raíz y desaparezcan las entradas explícitas que alguien haya dejado) y se arman desde cero las de cada carpeta propia (ADR 006 3.3).
  3. **Nada de lo que había se ejecuta ni se carga:** `app\` se verifica por **hash del árbol** contra la lista que trae el instalador (5.5) y, si no coincide, se aparta a `C:\kiosco\app.no-confiable-AAAAMMDD-HHMMSS` (solo administradores) y se vuelve a extraer del paquete verificado; `tools\` se vuelve a instalar siempre desde los artefactos verificados; un `.env` que ya estaba **no se usa** (el paso `db.credentials` escribe uno nuevo).
  4. **Si parece una instalación en uso** (existe el servicio `kiosco-api`, o la base `kiosco` tiene tablas), **frena** y remite a la guía 09 o al desarrollador: el instalador no mezcla una instalación hecha a mano con una suya (mismo criterio que 5.6 y que P-7/P-8/P-9).
- **`Set-FolderAcl` arma la ACL desde cero** (corrección del error 2 y de A2): crea un `DirectorySecurity` **nuevo**, lo marca protegido (sin herencia: `SetAccessRuleProtection($true, $false)`), le agrega solo las reglas pedidas, fija el dueño (Administradores) y lo aplica en **una sola llamada** con `[System.IO.Directory]::SetAccessControl`. Esa llamada reemplaza la ACL entera de una vez: no hay un momento con la ACL vacía ni quedan entradas viejas. Después se lee con `Get-Acl` y se compara regla por regla (sin entradas de más, sin herencia, dueño correcto); si no coincide, frena. Rechaza la carpeta si es un punto de reanálisis.
  - **Por qué no `icacls /inheritance:r /grant:r`:** `/inheritance:r` corta la herencia y `/grant:r` reemplaza los permisos **de las cuentas que se nombran**, pero **no borra** las entradas explícitas de otras cuentas. Una entrada "Usuarios: Modificar" puesta a mano en una `C:\kiosco` que ya existía sobreviviría. El comentario actual de `apply-permissions.ps1` ("se deja SOLO lo indicado") es falso y se corrige junto con la función (sección 11, error 2).
  - Se aplica a `C:\kiosco`, `C:\kiosco\installer` y sus subcarpetas (`run`, `staging`, `backup`, `logs`), y a todas las de ADR 006 3.3.

### 5.2 Motor de pasos

Cada paso es un objeto con:

| Campo | Qué es |
|---|---|
| `Id` | Identificador estable en inglés (`postgres.hba`, `app.package`, ...). Es la clave del estado. |
| `Title` | Texto en español para la lista ("Configurar quién puede entrar a la base"). |
| `Guide` | Guía y paso de origen ("02, paso 4"). |
| `Plans` | En qué planes participa (`install`; más adelante `update`). |
| `Requires` | Pasos que tienen que estar listos antes. |
| `Secrets` | Qué claves necesita (`postgres`, `kiosco_owner`, ...). El motor las pide **justo antes** del paso, no al principio. |
| `Test` | ¿Ya está hecho? Solo mira, no cambia nada. Devuelve `Done`, `NotDone` o `Blocked` (con motivo). |
| `Apply` | Lo hace. Tiene que poder repetirse sin daño. |
| `Verify` | Comprueba el **"Listo cuando"** de la guía. Si no se cumple, el paso queda `Failed` con un mensaje claro y el motor **frena**. |
| `Manual` | Opcional: texto del ítem de la lista de control manual (Google Drive, tablet, reinicio). |

Ciclo por paso: `Test` → si `Done`, se marca hecho **y se corre `Verify` igual** (el estado guardado es una pista, no una garantía: alguien pudo cambiar algo entre corridas) → si `NotDone`, `Apply` y después `Verify` → si `Verify` falla, frena. `Blocked` frena sin aplicar (por ejemplo, PostgreSQL 17 instalado). La pantalla muestra siempre la lista completa con su estado: `[ok]` hecho, `[..]` pendiente, `[!!]` falló, `[--]` salteado a pedido, `[a mano]` queda para la lista de control.

**Idempotencia:** cada `Apply` deja el sistema en un estado final definido (no "agrega" sin mirar): arma ACL desde cero, borra y recrea la regla de firewall, `CREATE ... WHERE NOT EXISTS`, etc. La prueba de idempotencia es correr el instalador dos veces y que la segunda no cambie nada (sección 12).

### 5.3 Archivo de estado

- **Dónde:** `C:\kiosco\installer\state.json` (solo Administradores y SYSTEM; el servicio **no** tiene acceso a `C:\kiosco\installer`; ACL desde cero, 5.1.2). Se escribe a un `.tmp` en la misma carpeta y se renombra (nunca queda a medias).
- **Qué guarda:** versión del formato e identificador de instalación; versión del instalador y del sistema; plan (`install`); modo (con o sin internet); por paso: estado, fecha de la última corrida, cantidad de intentos y un resumen **sin datos sensibles** del último `Verify`; elecciones que no son secretas: nombre del usuario del mostrador (o "no se crea"), interfaz de red elegida, subred y `LOCAL_CIDRS`, IP de la PC, carpeta de datos y rutas reales de `postgresql.conf`, `pg_hba.conf` y `pg_ident.conf`, rutas y SHA-256 de sus respaldos, SHA-256 de `postgresql.auto.conf` antes de la recuperación, letra y número de serie del pendrive de la clave (para no confundirlo con el de copias), y las marcas de recuperación: `pgHbaRecoveryOpen`, `edbTempPasswordActive`, `apiStoppedForRecovery` y el modo de inicio original del servicio de PostgreSQL (8.1, 8.2).
- **Qué no guarda nunca:** ninguna clave, ni de la base, ni de Windows, ni del dueño, ni la de un solo uso de EDB, ni `JWT_SECRET`, ni la clave pública o privada de `age`, ni el contenido del `.env`, ni verificadores SCRAM. Un test lo comprueba (sección 12).
- **Al reanudar** en otra sesión, las claves que hagan falta **se vuelven a pedir** y se comprueban conectándose (nunca se guardan para "ahorrar" el paso).

### 5.4 Registro (log) con redacción

- **Dónde (P-12):** `C:\kiosco\installer\logs\instalacion-AAAAMMDD-HHMMSS.log`, uno por corrida, UTF-8 sin BOM, con hora de Buenos Aires. La carpeta es solo de Administradores y SYSTEM (ACL desde cero) y se rechaza si es un enlace. El archivo se abre con `FileMode.CreateNew`: si ya existe un archivo con ese nombre (alguien lo preparó antes, o es un enlace), la apertura falla y el instalador frena en vez de escribir ahí. El registro de `msiexec` de Node va a la misma carpeta.
- **Qué registra:** inicio y fin de cada paso, resultado de `Test`/`Verify`, comandos lanzados (programa y argumentos, que **nunca** llevan claves, salvo la excepción redactada de 8.1), código de salida y la salida de los procesos hijos **ya redactada**.
- **Redacción en dos capas:**
  1. **Por construcción:** las claves no se pasan nunca al registro ni a argumentos. Viajan solo por las vías de 7.2.
  2. **Filtro de salida (`Protect-LogText`):** todo texto que va al registro pasa por un filtro que reemplaza por `[oculto]`: (a) cada secreto registrado en la sesión, **incluida la clave de un solo uso de EDB** (el valor exacto y su forma codificada para URL); (b) patrones: `postgres(ql)?://usuario:clave@` → `postgresql://usuario:[oculto]@`, `AGE-SECRET-KEY-\S+`, `SCRAM-SHA-256\$\S+`, `--superpassword \S+`, líneas `PGPASSWORD=`, `JWT_SECRET=`, `DATABASE_URL=`, `BACKUP_DATABASE_URL=`, `MIGRATION_DATABASE_URL=`.
- `psql` se lanza **siempre** con `-X` (no lee `psqlrc`, que podría tener `\set ECHO all` o registrar consultas), `-v ON_ERROR_STOP=1` y `-q`, y **sin** `-a`/`-e` (que repiten las consultas en la salida).

### 5.5 Artefactos, paquete del código, modo sin internet y manifiesto

`artifacts.json` va **dentro del `.exe`** (queda cubierto por el SHA-256 publicado del `.exe`): es el ancla de confianza de todo lo que se descarga.

```json
{
  "formatVersion": 1,
  "artifacts": [
    {
      "id": "postgresql",
      "version": "16.16",
      "fileName": "postgresql-16.16-N-windows-x64.exe",
      "url": "https://get.enterprisedb.com/postgresql/postgresql-16.16-N-windows-x64.exe",
      "sha256": "<fijado al implementar>",
      "hashSource": "Archivo .sha256 publicado por EDB + descarga desde dos redes (fecha)",
      "authenticodeSubject": "<firmante esperado, comprobado en la VM>"
    },
    {
      "id": "app",
      "version": "1.2.0",
      "fileName": "kiosco-app-v1.2.0-win-x64.zip",
      "url": "<GitHub Releases del repositorio, etiqueta v1.2.0>",
      "sha256": "<calculado por CI>",
      "treeHashes": "app-tree-hashes.json"
    }
  ]
}
```

| Artefacto | Versión a fijar | Origen del SHA-256 | Firma Authenticode |
|---|---|---|---|
| PostgreSQL (instalador EDB) | La última 16.x al implementar (hoy **16.16**, del 2026-11-12, fuente 1) | EDB publica un archivo `.sha256` junto a cada instalador (fuente 3) | Se verifica el firmante esperado (**comprobar en la VM** el nombre exacto) |
| Node.js (`.msi`) | La última 24.x LTS al implementar (hoy **24.24.0**, del 2026-12-09, fuente 2), siempre `>= 24.11.0` (lo exige `engines`) | `SHASUMS256.txt` del release (firmado con GPG por los responsables de Node) | Se verifica el firmante esperado (**comprobar en la VM**) |
| WinSW | 2.12.0 (`WinSW.NET461.exe`) | No publica SHA-256 ni está firmado: se fija `B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F` (error 3) | No tiene |
| `age` | 1.3.2 (`age-v1.3.2-windows-amd64.zip`) | *Digest* del release en GitHub; coincide con el fijado (error 4) | No tiene |
| **Paquete del código** (P-3) | La misma versión del instalador | Lo calcula CI al armar el paquete; el `.exe` lo lleva en `artifacts.json` | — (lo ata el manifiesto dentro del `.exe`) |

**Paquete precompilado del código (P-3).** CI, en `windows-latest` y desde la misma etiqueta, corre `npm ci` y `npm run build` (incluye `prisma generate`, así el cliente de Prisma queda armado para Windows) y empaqueta `kiosco-app-vX.Y.Z-win-x64.zip` con el código, lo compilado y `node_modules` (con `tsx`, que usan `owner:reset`, `db:grants` y el seed de producción). Además genera `app-tree-hashes.json`: el SHA-256 de **cada archivo** del árbol, que viaja dentro del `.exe`.

- **En la PC no se corre `npm ci`, `npm install` ni `npm run build`.** Los comandos que sí se corren son `npm run <script>` (migrar, permisos, seed de producción, `owner:reset`, copias), siempre con `--ignore-scripts` (para que no corran scripts `pre`/`post` que no se esperan). Así: sin internet funciona igual, no se baja nada del registro de npm como administrador (B6) y lo que corre en la PC es exactamente lo que se probó en CI.
- **Por qué el paquete va aparte y no dentro del `.exe`:** el `.exe` queda chico; el paquete se verifica igual que cualquier artefacto (su SHA-256 está en el manifiesto, dentro del `.exe`), se baja de GitHub Releases o se lleva en `artefactos\`. **Contra:** son dos archivos en vez de uno; los dos van juntos en el pendrive.
- **Hash del árbol:** después de extraer, se recalcula el SHA-256 de cada archivo de `C:\kiosco\app` (sin el `.env`) y se compara con `app-tree-hashes.json`: ni de más, ni de menos, ni distinto. Se usa en `app.package` y para decidir si una `app\` que ya estaba se puede usar (5.1.2). **Confirmar con `backend`** que nada escribe dentro de `C:\kiosco\app` al correr (si algo escribe, se excluye esa ruta de la comparación o se mueve a `data\`).
- **Confirmado por `base-datos` (2026-12-18, Prisma 7.10.1, probado en Windows con `npm ci` + `npm run build`):**
  - **Cliente generado:** `prisma generate` lo escribe como TypeScript en `apps/api/src/generated/` (carpeta ignorada por git, por eso la crea el `postinstall` de `npm ci`). `npm run build -w @kiosco/api` (tsdown) lo **incluye dentro de `dist/server.mjs`**: el paquete no necesita llevar `src/generated` para correr la API, pero sí para `tsx` (seed de producción, `db:grants`, `owner:reset`), así que **se empaqueta `apps/api/src/` completo, con `generated/`**.
  - **Sin motores nativos para el cliente:** Prisma 7 usa el *query compiler* en WebAssembly, que viaja como `.wasm` en base64 dentro de `node_modules/@prisma/client/runtime/` (`query_compiler_fast_bg.postgresql.*`), y se conecta con `@prisma/adapter-pg` + `pg`. No hay `.node` ni `query-engine` que copiar. Lo que **sí** tiene que ir en `node_modules`: `@prisma/client`, `@prisma/adapter-pg`, `pg` (y sus dependencias) y `@prisma/client-runtime-utils`.
  - **Para migrar (`prisma migrate deploy`)** hace falta la CLI: `node_modules/prisma` más `node_modules/@prisma/engines/schema-engine-windows.exe`. Ese `.exe` lo **descarga el `postinstall` de `@prisma/engines` durante `npm ci` en CI**, no en la PC: por eso `npm ci` del paquete **no** puede correr con `--ignore-scripts`, y hay que comprobar en CI que el archivo existe antes de empaquetar. También van `apps/api/prisma/` (schema y migraciones) y `apps/api/prisma.config.ts`. Con ese `.exe` presente, la migración no usa red; la CLI no consulta ni descarga nada si todo está en `node_modules`.
  - **Verificado:** con `DATABASE_URL` sin definir y sin `.env`, `npm ci` (con su `postinstall`) y `prisma generate` terminan bien; `prisma migrate deploy` falla con "Connection url is empty" (error 1 corregido). **Pendiente en `windows-latest`:** correr `db:migrate:deploy` contra una PostgreSQL real sin red una vez armado el zip.

**Cómo se obtiene cada artefacto (`Get-Artifact`):**

1. Se busca en `<carpeta del .exe>\artefactos\<fileName>`. Si está, se usa (**modo sin internet**). Si no, se descarga de `url` con TLS 1.2.
2. **Primero se copia** (o se descarga directamente) a `C:\kiosco\installer\staging\` (solo Administradores y SYSTEM), **después** se calcula el SHA-256 **sobre esa copia** y se usa solo la copia (mismo criterio que ADR 006 3.2: lo que se verifica es lo que se instala).
3. Si el SHA-256 no coincide: **frena** ("El instalador de PostgreSQL no es el esperado. No se instala."). No hay "seguir igual".
4. Si el artefacto tiene `authenticodeSubject`, además se comprueba la firma (`Get-AuthenticodeSignature`: estado `Valid` y firmante esperado). Es una segunda barrera, no reemplaza al SHA-256.
5. `Unblock-File` sobre la copia verificada.

**Preparar el modo sin internet:** `build/Get-KioscoArtifacts.ps1` se corre en otra PC con internet, baja todo lo del manifiesto (incluido el paquete del código), lo verifica igual y lo deja en una carpeta `artefactos\` para copiar al pendrive junto al `.exe`. No se redistribuyen instaladores de terceros en el release (evita dudas de licencia y un archivo de cientos de MB).

**Cambio de versión de un artefacto de terceros:** es un cambio revisado (como `age` en el ADR 006): se actualiza el manifiesto con el SHA-256 obtenido del origen publicado y comparado con una descarga desde otra red, y lo aprueba `seguridad`.

### 5.6 Punto de extensión para "actualizar"

- El motor corre **planes**. Esta etapa escribe solo `install`. Los pasos declaran en `Plans` dónde participan, así que "actualizar" (guía 09) va a ser un plan `update` que reusa pasos existentes (`app.package`, `db.migrate`, `service.permissions`, `service.start`, `verify.health`) y suma los suyos (`backup.now` antes de empezar, `service.stop`, `app.swapPrevious`, `rollback`).
- Al arrancar, si el estado dice que la instalación terminó y `C:\kiosco\app` ya tiene una versión, el asistente dice: "El sistema ya está instalado (versión X). Actualizar todavía no está disponible en el instalador: seguí la guía 09." y no toca nada. Si `C:\kiosco\app` tiene **otra** versión que la del instalador y la instalación no terminó, frena con un mensaje (no mezcla versiones).

---

## 6. Flujo de la instalación

### 6.1 Pantalla

```text
 Instalador del kiosco  v1.2.0                Registro: C:\kiosco\installer\logs\instalacion-20261218-101500.log

 [ok]  0. Controles previos (administrador, Smart App Control, registro de PowerShell, carpeta C:\kiosco)
 [ok]  1. Preparar la PC (zona horaria, región, energía, red privada)
 [..]  2. PostgreSQL 16  ->  ahora: ajustar postgresql.conf y pg_hba.conf
 [..]  3. Node 24 y el código
 [..]  4. Base, usuarios y .env
 [..]  5. Migrar y datos iniciales
 [..]  6. Servicio, permisos y firewall
 [..]  7. Clave de las copias (con el dueño y el pendrive)
 [..]  8. Comprobaciones finales
       Lista de control a mano: 0 de 6 hechos
```

Textos en español rioplatense, sin jerga ("¿Querés crear el usuario del mostrador ahora?"). Cada error dice **qué pasó, qué hacer y en qué guía está el detalle**.

### 6.2 Orden

El orden de las guías tiene un problema real (error 1): `npm ci` (guía 03) corría antes de que existiera el `.env` (guía 04). Con el paquete precompilado (P-3) la PC ya no corre `npm ci`, y la corrección de `prisma.config.ts` (sección 11) sigue haciendo falta para CI y para quien instala a mano. El orden de las guías **se mantiene**. Las claves se piden en el paso que las usa: `postgres` en el 2, las tres de la base en el 4, `kiosco_owner` en el 5 (y se vuelve a usar en el 7, sin pedirla de nuevo si sigue la misma sesión), la del dueño del sistema en el 5.

### 6.3 Pasos previos (paso 0)

| Id | Qué comprueba / hace |
|---|---|
| `preflight.admin` | Administrador, PowerShell de 64 bits, Windows 10/11 x64. |
| `preflight.sac` | **Smart App Control** (A3): lee `HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy`, valor `VerifiedAndReputablePolicyState` (0 = apagado, 1 = activado, 2 = evaluación). Si vale 1 o 2, **frena**: con Smart App Control activo (o en evaluación, que Windows puede pasar a activado solo), WinSW y `age` —que no están firmados— pueden quedar bloqueados y el servicio o las copias dejarían de andar después de instalar. El mensaje explica que apagarlo afecta a toda la PC y lo decide el dueño del kiosco (9.4). **Modo de lenguaje:** `$ExecutionContext.SessionState.LanguageMode` tiene que ser `FullLanguage`; si es `ConstrainedLanguage` (lo impone una política de control de aplicaciones como WDAC o AppLocker), **frena** con un mensaje claro: el motor no puede funcionar así y no se intenta esquivar la política. |
| `preflight.logging` | **Transcripción de PowerShell** (`...\Policies\Microsoft\Windows\PowerShell\Transcription`, `EnableTranscripting`) y **registro de módulos** (`ModuleLogging`, `EnableModuleLogging`) apagados en `HKLM` y `HKCU`. Si alguno está prendido, **frena** con el comando para apagarlo (ADR 006 sección 10 y 7.1). El **registro de bloques de script** (`ScriptBlockLogging`) y su variante **de invocación** (`EnableScriptBlockInvocationLogging`) se leen y se anotan: registran el código, y el código del instalador no contiene claves por construcción (7.1, reglas 6 y 7); el job de integración de la sección 12.2 corre **con ese registro prendido** y busca las claves de prueba en los eventos. Si esa búsqueda alguna vez encuentra una clave, este control pasa a frenar. |
| `preflight.wer` | **Volcados de memoria de Windows** (B1): si está configurado `HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps` (en general o para `node.exe`, `psql.exe` o `powershell.exe`), avisa: un proceso que se cae mientras tiene una clave en memoria dejaría un archivo de volcado con esa clave en el disco. Se anota la carpeta de volcados y `verify.nosecrets` revisa que no haya volcados nuevos. |
| `preflight.root` | Crea `C:\kiosco` o toma el que existe con las reglas de 5.1.2 (enlaces rechazados, dueño Administradores, ACL desde cero; si no hay `state.json` nuestro, todo lo que hay se trata como no confiable). Crea `C:\kiosco\installer` y sus subcarpetas `run`, `staging`, `backup` y `logs`, cada una con ACL desde cero (solo Administradores y SYSTEM). Crea `C:\kiosco\data\logs` (para el servicio). Recién ahí abre el registro (5.4). |
| `preflight.copyrun` | Copia el payload a `C:\kiosco\installer\run\` y verifica cada archivo contra `payload-hashes.json` (5.1.1). Desde acá, todo corre desde `run\`. |
| `preflight.pending` | **Antes de cualquier pregunta:** si el estado tiene `pgHbaRecoveryOpen` o `edbTempPasswordActive` en `true`, cierra lo que quedó abierto (8.2, paso 11; 8.1). |
| `preflight.reboot` | Reinicio pendiente de Windows Update: avisa y ofrece reiniciar; al volver se corre el `.exe` otra vez y sigue. |
| `preflight.artifacts` | Modo con o sin internet; qué artefactos están en `artefactos\`. |

### 6.4 Claves: cómo se piden

- `Read-Secret` usa `Read-Host -AsSecureString` (no se ve al tipear y no va al historial ni a la transcripción). Las claves nuevas se piden **dos veces**. El instalador **no propone claves al azar** (P-6): todas se tipean.
- `Test-DbPassword` (S2): solo `[A-Za-z0-9]`, largo `>= 20`; las tres de la base distintas entre sí y la de `postgres` distinta de las tres (P-4). La del dueño del sistema se valida con las reglas de la aplicación (la valida `owner:reset`, 6.6 guía 05).
- La clave en claro existe solo en memoria, el tiempo justo para entregarla por una de las vías de 7.2; después se limpian las variables (`ZeroFreeBSTR`, `Array.Clear` sobre los `byte[]`, `Remove-Variable`). Riesgo aceptado, igual que en ADR 006 6.7.9: la memoria del proceso podría ir al archivo de paginación; solo lo aprovecharía un administrador. Los volcados de memoria se tratan en `preflight.wer`.

### 6.5 Lista de control manual (al final)

Lo que no se puede automatizar queda como lista con casillas en pantalla (y en el registro, sin datos sensibles); el instalador **no** se da por terminado hasta que quien instala marca cada ítem o lo deja explícitamente "pendiente":

1. Reserva de IP de la PC en el router (guía 06 paso 4).
2. Google Drive para escritorio con el usuario del mostrador y **solo** `C:\KioscoCopias` (guía 07 paso 3).
3. Copia 2 de la clave (papel o segundo pendrive) y **prueba 0 con la copia 2** (el instalador la lanza, ver 6.6 guía 07).
4. Reiniciar la PC **sin iniciar sesión** y probar `http://<IP>:3000/api/health` desde la tablet (guía 08 pasos 1 y 2).
5. Vender sin internet (guía 08 paso 3) y medir el login y la búsqueda por código (guía 08 paso 4).
6. Si el usuario del mostrador ya existía: comprobar en su sesión que la región es "Español (Argentina)" (P-10: queda manual; ver 6.6 guía 01).

### 6.6 Pasos por guía y su "Listo cuando"

**Guía 01 — Preparar la PC**

| Id | Apply | Verify ("Listo cuando") |
|---|---|---|
| `windows.timezone` | `Set-TimeZone -Id 'Argentina Standard Time'` | `(Get-TimeZone).Id` es `Argentina Standard Time`. |
| `windows.region` | `Set-WinHomeLocation -GeoId 11` (Argentina), `Set-Culture es-AR` (para el administrador) y copia de la configuración regional a "pantalla de bienvenida y cuentas nuevas" (`Copy-UserInternationalSettingsToSystem` en Windows 11; en Windows 10, `control intl.cpl` con un XML de opciones, que no tiene nada secreto). **Comprobar en la VM** las dos variantes. | `Get-Culture` da `es-AR` para el administrador y la configuración por defecto de cuentas nuevas también. Si el usuario del mostrador **ya existía**, su región se revisa a mano en su sesión (P-10, 6.5 punto 6). |
| `windows.faststartup` | `powercfg /h off` y `HiberbootEnabled = 0` en el registro (lo mismo que hace hoy `-DisableFastStartup`). | `powercfg /a` dice que la hibernación no está disponible y `HiberbootEnabled` vale 0. |
| `windows.sleep` | `powercfg /change standby-timeout-ac 0`. | El valor de suspensión con corriente del plan activo es 0 (nunca). |
| `windows.network` | Lista las conexiones (`Get-NetConnectionProfile`); quien instala elige la del local (si hay una sola, la confirma); `Set-NetConnectionProfile -NetworkCategory Private`. Guarda la interfaz y calcula la subred (`Get-NetIPAddress`), que quien instala confirma. | `NetworkCategory` es `Private` para esa interfaz. Una red de dominio no se cambia: frena. |
| `windows.dailyuser` | Pregunta: crear el usuario del mostrador (nombre propuesto `mostrador`, P-5), usar uno que ya existe, o **no crearlo** (pedido del dueño). Si se crea: la clave la elige el dueño en el momento (P-5) y se pasa a `New-LocalUser` como `SecureString` (nunca en claro); miembro solo de "Usuarios". La clave **no vence** (`-PasswordNeverExpires`, decisión del dueño, 14 P-5). | El usuario existe, está habilitado y **no** está en Administradores (por SID `S-1-5-32-544`). Si se eligió uno existente y **es administrador**, frena y explica el riesgo A1 del ADR 006 3.3 (lo tiene que decidir el dueño; no se lo saca de Administradores sin preguntar). Si se eligió "no crearlo", queda `[--]` con el aviso de que el cifrado de las copias no protege si el personal usa una cuenta de administrador. |

**Guía 02 — PostgreSQL 16**

| Id | Apply | Verify |
|---|---|---|
| `postgres.detect` | Busca el servicio `postgresql-x64-*` y `HKLM:\SOFTWARE\PostgreSQL\Installations\*` (versión, carpeta base y de datos; la carpeta de datos también se confirma en la línea de comandos del servicio, `-D`). Si hay uno instalado, **lee sus archivos sin conectarse** (8.3): `postgresql.conf` con sus `include`, `include_if_exists` e `include_dir`, `postgresql.auto.conf` entero, y `hba_file`/`ident_file` si apuntan a otro lado. | Si hay un PostgreSQL **de otra versión mayor** (15, 17, 18...), **frena** (P-8). Si `shared_preload_libraries` tiene `pg_stat_statements`, `auto_explain` o `pgaudit`, si `archive_mode`/`archive_command`/`archive_library` están puestos, o si `postgresql.auto.conf` tiene parámetros fuera de la tabla de ADR 006 2.2, **frena** con la lista (8.3, M2 y M3). |
| `postgres.install` | Solo si no está: instalación silenciosa con clave de un solo uso (8.1). | Servicio `postgresql-x64-16` en `Running` y `Automatic`; `psql --version` da 16.x; la clave de un solo uso ya no entra y la real sí (8.1). |
| `postgres.superpassword` | Pide la clave de `postgres` y prueba conectarse. Si no entra y nadie la recuerda: **flujo de recuperación** (8.2), con confirmación explícita. | Conecta como `postgres` con la clave escrita. |
| `postgres.inspect` | Ya conectado (8.3, M3): `SHOW config_file`, `SHOW hba_file`, `SHOW ident_file`, `SHOW data_directory` (las rutas reales, no las supuestas; tienen que coincidir con las de `postgres.detect`); `pg_settings` completo con `sourcefile`; bases; roles. | Si hay bases que no son `kiosco`, `kiosco_prueba`, `postgres` ni las plantillas, **frena** (P-7). Si hay un **superusuario** que no es `postgres`, o un rol con login que no es `postgres`, `kiosco_owner`, `kiosco_app` ni `kiosco_backup`, **frena** con la lista (8.3). Los valores vivos de `shared_preload_libraries` y de archivado confirman lo de `postgres.detect`. |
| `postgres.conf` | Respaldo y ajuste de `postgresql.conf` con los valores de ADR 006 2.2; corrige `listen_addresses` y lo que pise `postgresql.auto.conf` (error 6; 8.3). | Después de reiniciar, `pg_settings` muestra cada valor esperado, **y** `sourcefile` no es `postgresql.auto.conf` para ninguno. `fsync`, `full_page_writes` y `synchronous_commit` en `on`. |
| `postgres.hba` | Respaldo y reemplazo de `pg_hba.conf` (el de `SHOW hba_file`) por las tres líneas de ADR 006 2.2; `pg_ident.conf` sin líneas activas. | `pg_hba_file_rules` tiene exactamente esas tres reglas, sin errores, y **ninguna** con `trust` ni `sspi`; y, ya recargado, una conexión **sin clave** como `postgres` por `127.0.0.1` **falla** (`pg_hba_file_rules` mira el archivo, no lo que el servidor tiene cargado). |
| `postgres.restart` | `Restart-Service postgresql-x64-16`. | `Running`, `Automatic`; conecta por `127.0.0.1`. |

Los respaldos van a `C:\kiosco\installer\backup\` con fecha (`postgresql.conf.20261218-101500`), solo Administradores y SYSTEM. **No** llevan claves (esos archivos no tienen ninguna).

**Guía 03 — Node 24 y el código**

| Id | Apply | Verify |
|---|---|---|
| `node.install` | Si no está Node 24 (`>= 24.11.0`) en `C:\Program Files\nodejs`, instala el `.msi` verificado: `msiexec /i <msi> /qn /norestart /l*v C:\kiosco\installer\logs\node-msi.log` (sin "Tools for Native Modules": en modo silencioso no se corre; **comprobar en la VM**). Si hay **otra** versión mayor, frena (P-9). | `node -v` da `v24.x` (>= 24.11.0) y `npm -v` da 11 o más, llamando por ruta absoluta (el `PATH` de la sesión no se actualiza solo). |
| `app.package` | `Get-Artifact` del paquete precompilado (5.5, P-3); lo descomprime en `C:\kiosco\app.nuevo` (ACL desde cero, solo Administradores y SYSTEM), verifica el **hash del árbol** y lo renombra a `C:\kiosco\app`. Si `app` ya existe con **la misma** versión y su árbol coincide, no hace nada; si no coincide, la aparta (5.1.2) y extrae de nuevo; con otra versión, frena (5.6). | El árbol de `C:\kiosco\app` (sin el `.env`) coincide con `app-tree-hashes.json`; existen `apps\api\dist\server.mjs`, `apps\web\dist\index.html` y el cliente de Prisma generado (ruta a **confirmar** con `base-datos`); la versión de `package.json` es la del instalador. |

**Guía 04 — Base, usuarios y `.env`**

| Id | Apply | Verify |
|---|---|---|
| `db.setup` | `psql -X -v ON_ERROR_STOP=1 -q -U postgres -h 127.0.0.1 -f <run>\deploy\windows\sql\setup-database.sql`, con la clave de `postgres` por la vía de 7.2. | `lower('ÁÉÑ')` = `áéñ`; `unaccent` y `pg_trgm` disponibles; los tres usuarios existen sin superusuario; existen `kiosco` y `kiosco_prueba` (ADR 006 2.3). |
| `db.credentials` | **Un solo paso** para las tres claves y el `.env` (si se cortara entre los dos, el `.env` no tendría las claves que se pusieron). Pide las tres claves (dos veces cada una, validadas con S2), calcula los tres verificadores SCRAM (7.3), los aplica con `ALTER ROLE` por entrada estándar (7.3), y escribe el `.env` (6.7). La de `kiosco_owner` queda en memoria para el paso 5. | Cada uno de los tres usuarios **entra** con su clave nueva; el `.env` existe con permisos de solo Administradores y SYSTEM (todavía no existe la cuenta del servicio) y `DATABASE_URL` y `BACKUP_DATABASE_URL` conectan. |

Al reanudar: si el `.env` existe (y es nuestro: se escribió en esta instalación, 5.1.2) y las dos direcciones conectan, y `kiosco_owner` tiene clave (`rolpassword` no nula, consultado como `postgres`), el paso está hecho. Si no, se vuelve a hacer entero (vuelve a poner las tres claves): es repetible.

**Guía 05 — Migrar y datos iniciales**

| Id | Apply | Verify |
|---|---|---|
| `db.migrate` | Lo mismo que `update-db.ps1` (corregido, B1): `npm run db:migrate:deploy` y `npm run db:grants` con `PRISMA_TARGET=migrate` y `MIGRATION_DATABASE_URL` **solo en el entorno de ese proceso hijo** (7.2), nunca en `$env:` de la sesión. | Códigos de salida 0; `SELECT unaccent('Café')` da `Cafe`; con `kiosco_app`, un `UPDATE` sobre `audit_logs` falla (dentro de una transacción que se deshace). |
| `db.seedproduction` | `npm run db:seed:production`. | Existe "Varios" y los 5 medios de pago. **Nunca** `npm run db:seed` (datos de ejemplo). |
| `db.owner` | Pide usuario, nombre completo y clave del dueño del sistema (dos veces), y corre `npm run owner:reset` entregándole las respuestas por **entrada estándar** en UTF-8 (B4: el nombre puede tener acentos o eñe). Las reglas de la clave son las de la aplicación (`PasswordSchema`, P-4); si `owner:reset` la rechaza, se muestra su mensaje y se vuelve a pedir. | Código de salida 0 y existe un usuario con rol `OWNER` y ese nombre, **con los acentos intactos** (consulta como `kiosco_owner`). |

**Guía 06 — Servicio, permisos y firewall**

| Id | Apply | Verify |
|---|---|---|
| `tools.stage` | WinSW y `age` con `Get-Artifact` (5.5). | SHA-256 de los dos iguales a los del manifiesto. |
| `service.install` | `install-service.ps1` (corregido, sección 11), llamado desde `run\`, con la copia verificada de WinSW, `-WinSwSha256` del manifiesto, `-AgeZip` de la copia verificada y `-DailyUser` (si hay). | `sc.exe qc kiosco-api` da `SERVICE_START_NAME: NT SERVICE\kiosco-api`; `sc.exe qsidtype` da `UNRESTRICTED`; `age --version` da `v1.3.2`. |
| `service.permissions` | `apply-permissions.ps1` (corregido: ACL desde cero, 5.1.2). | Los permisos de **cada** carpeta y del `.env` son **exactamente** los de ADR 006 3.3 (se comparan las ACL una por una: sin herencia, sin entradas de más, sin "Usuarios" ni "Usuarios autenticados", el servicio con `RX` y nunca `M`/`W`/`F` en `tools`, y sin ningún acceso a `C:\kiosco\installer`). `attrib` de `backup-tmp` muestra `I`. |
| `service.start` | Inicia el servicio. | `Running` y `Automatic`; `GET http://127.0.0.1:3000/api/health` da `ok` en menos de 60 s (reintentos cada 2 s). |
| `network.firewall` | `firewall.ps1 -Subnet <subred confirmada>` (corregido, error 6). | Existe una sola regla "Kiosco - API (WiFi del local)" con TCP 3000, perfil Privado y la subred; **no** hay reglas de entrada que permitan el 5432, `node.exe`, `postgres.exe` ni otro acceso al 3000/3001. |
| `network.envhosts` | Escribe `LOCAL_CIDRS` y `LOCAL_ALLOWED_HOSTS` con la subred y la IP actual en el `.env` (sin tocar el resto) y reinicia el servicio. | El `.env` tiene esos valores y `health` sigue en `ok`. La reserva de IP en el router queda en la lista manual. |

**Guía 07 — Clave de las copias** (con el dueño presente)

| Id | Apply | Verify |
|---|---|---|
| `backup.keydrive` | Lista las unidades **extraíbles** (`Get-Volume` con `DriveType Removable`); quien instala elige el **pendrive de la clave del dueño**. Se rechaza: la unidad del sistema, cualquier unidad no extraíble y la carpeta de `BACKUP_EXTRA_DIR` si está configurada. Si ya existe `clave-copias-kiosco.txt` en ese pendrive, pregunta si es la clave a usar (no la pisa nunca). | La unidad elegida existe, es extraíble y no es `C:`. |
| `backup.keygen` | `age-keygen.exe -pq -o <pendrive>:\clave-copias-kiosco.txt` (la privada se escribe **directo en el pendrive**; S6). El instalador **no lee** ese archivo. | El archivo existe en el pendrive y `age-keygen -y` sobre él devuelve una clave `age1pq1...`. |
| `backup.setkey` | `set-backup-key.ps1 -KeyFile <pendrive>:\clave-copias-kiosco.txt`; reinicia el servicio. Muestra los **últimos 8 caracteres** para la hoja. | `BACKUP_AGE_RECIPIENT` empieza con `age1pq1` y tiene 1.959 caracteres (no se muestra ni se registra entera); `health` en `ok`. |
| `backup.extradir` | Opcional (guía 07 paso 5): si el cliente quiere segunda copia, elige otro pendrive (distinto del de la clave) y escribe `BACKUP_EXTRA_DIR`. | La carpeta existe y el `.env` tiene el valor; o el paso queda `[--]`. |
| `backup.test0` | `npm run backup:now` y después `npm run backup:test-restore -- --key <pendrive>:\clave-copias-kiosco.txt`, con la clave de `kiosco_owner` por **entrada estándar**. | Las dos terminan con código 0 y la salida dice "Prueba OK". |
| `backup.test0paper` | Ofrece hacer **ya** la prueba 0 con la copia 2 si es en papel: lanza `npm run backup:test-restore -- --key-prompt` **con la consola heredada**, para que quien tiene el papel tipee la clave directamente en ese comando (ya probado y sin escribir a disco, ADR 006 6.7.9). El instalador **nunca** ve la clave privada. Si la copia 2 es un pendrive, se repite `backup.test0` con ese pendrive. | "Prueba OK". Si no se hace ahora, queda en la lista manual (6.5 punto 3). |

Google Drive para escritorio queda manual (pedido del dueño).

**Guía 08 — Comprobaciones finales** (automáticas)

| Id | Verify |
|---|---|
| `verify.service` | `kiosco-api` en `Running`/`Automatic` con `NT SERVICE\kiosco-api`; depende de `postgresql-x64-16`. |
| `verify.health` | `GET /api/health` da `ok` por `127.0.0.1` y por la IP de la PC. |
| `verify.dailyuser` | El usuario del mostrador **no** es administrador y **no** figura en las ACL de `backup-tmp`, `restaurar`, `app`, `.env`, `tools\*`, `C:\kiosco\installer` ni en la carpeta de datos de PostgreSQL (tampoco "Usuarios" ni "Usuarios autenticados", que lo incluirían). Es una comprobación de ACL, no un "entrar como"; la prueba de "Acceso denegado" en su sesión sigue en la guía 08. |
| `verify.encrypted` | En `C:\KioscoCopias` (y en `BACKUP_EXTRA_DIR` si está) **todo** archivo empieza con `age-encryption.org/v1`, salvo `CLAVE-PUBLICA.txt` (ADR 006 6.7.4). |
| `verify.postgres` | `listen_addresses = 'localhost'`; ninguna regla `trust` ni `sspi` en `pg_hba_file_rules`; una conexión sin clave falla; ninguna regla de firewall para 5432; solo `postgres` es superusuario. |
| `verify.nosecrets` | Busca cada secreto registrado en la sesión (todavía en memoria, incluida la clave de un solo uso de EDB) en: el registro de esta corrida, `state.json`, todo `C:\kiosco\installer`, el historial de PowerShell del administrador, **`%TEMP%` del administrador**, los registros de npm (`%LOCALAPPDATA%\npm-cache\_logs`), la carpeta `log` de PostgreSQL, la carpeta de volcados de `preflight.wer` y los eventos **4103 y 4104** del registro "Microsoft-Windows-PowerShell/Operational" (B7). No tiene que aparecer **ninguno**. Si aparece, frena con un aviso grave. |

Reiniciar y probar desde la tablet quedan en la lista manual (6.5).

### 6.7 El `.env`

1. Se crea **vacío**, se le ponen los permisos (Administradores y SYSTEM, sin herencia, ACL desde cero en una sola operación) y **recién después** se escribe el contenido (nunca existe con claves y permisos abiertos).
2. Se arma desde `.env.example` de la versión, cambiando solo las variables de la guía 04 (los demás valores quedan como vienen).
3. `JWT_SECRET`: 48 bytes al azar con el generador criptográfico de .NET, en base64url, **dentro del proceso** (hoy la guía 04 lo imprime en la consola con `node -e`, que lo deja en pantalla y en una posible transcripción; se corrige en la guía).
4. `DATABASE_URL` y `BACKUP_DATABASE_URL` con las claves de `kiosco_app` y `kiosco_backup` (solo letras y números: no hace falta codificarlas).
5. `BACKUP_AGE_RECIPIENT` vacía (la pone `set-backup-key.ps1` en el paso 7).
6. Escritura en UTF-8 sin BOM con `[IO.File]::WriteAllText` sobre el archivo ya protegido (no `Set-Content`/`Out-File`, que en 5.1 pueden agregar BOM o cambiar la codificación).

---

## 7. Claves: cómo viajan

### 7.1 Reglas para el código del instalador

1. Una clave **nunca** es argumento de un programa ni parámetro en claro de un cmdlet (el registro de módulos de PowerShell registra parámetros). Se pasa como `SecureString` (por ejemplo a `New-LocalUser`) o por las vías de 7.2. Única excepción: la clave de un solo uso de EDB (8.1).
2. Una clave nunca se escribe en un archivo, ni temporal, salvo las dos del `.env` (S1).
3. Al arrancar se comprueba que la transcripción y el registro de módulos estén apagados (6.3).
4. Todo texto que va al registro pasa por `Protect-LogText` (5.4).
5. Cada clave escrita (y la de un solo uso) se agrega a la lista de secretos de la sesión (para redactar y para `verify.nosecrets`), y se borra de la memoria al terminar.
6. **Prohibido** en todo `deploy/windows/**` (M5): `Invoke-Expression` (y su alias `iex`), `[scriptblock]::Create`, `Add-Type` y cualquier otra forma de armar código a partir de texto. Con el registro de bloques de script prendido, ese código armado se registraría con lo que tenga adentro (por ejemplo, una clave). Lo controla una regla de **PSScriptAnalyzer** en CI (12.1).
7. Los cmdlets se llaman con el nombre del módulo adelante y con `PSModulePath` restringido (5.1.1).

### 7.2 Vías elegidas para los procesos hijos

Todos los procesos hijos se lanzan con **`Invoke-NativeCommand`** (sección 11, error 7, y B4):

- **Argumentos:** en .NET Framework 4.8 `ProcessStartInfo` solo tiene `Arguments` (un texto, sin `ArgumentList`). Una sola función, `ConvertTo-CommandLineArgument`, arma cada argumento con las reglas de comillas y barras invertidas de Windows (las de `CommandLineToArgvW`), con tests de Pester para espacios, comillas, barras al final y acentos. Ningún argumento se arma "a mano".
- **Entrada estándar:** .NET Framework 4.8 **no** tiene `StandardInputEncoding`; se escribe con un `StreamWriter` propio sobre `StandardInput.BaseStream` con UTF-8 **sin** BOM, para que el nombre del dueño con acentos o eñe llegue bien a Node. Para `psql` se fija `PGCLIENTENCODING=UTF8` en su entorno.
- **Salida:** la salida y el error se leen **en paralelo y sin bloquear** (eventos `OutputDataReceived`/`ErrorDataReceived` o lecturas asíncronas), para que un hijo que escribe mucho en uno de los dos no se cuelgue esperando. Se decide el éxito **solo por el código de salida**.
- **Entorno:** propio de ese proceso (`ProcessStartInfo.EnvironmentVariables`), nunca `$env:` de la sesión.

| Proceso hijo | Clave | Vía elegida | Por qué |
|---|---|---|---|
| `psql` como `postgres` | `postgres` | **Variable `PGPASSWORD` solo en el entorno de ese proceso**, nunca en `$env:` de la sesión. Siempre `-X -v ON_ERROR_STOP=1 -q` | `psql` pide la clave leyendo la **consola**, no la entrada estándar: no se le puede entregar por tubería. En Windows, leer el entorno de un proceso elevado exige ser administrador, que ya tiene acceso a todo (ADR 006 6.7.1). El ADR 006 ya usa esta vía para `pg_dump`. |
| `psql` para `ALTER ROLE` | Ninguna clave: el **verificador SCRAM** | Las órdenes SQL por **entrada estándar** (nunca `-c`) | El verificador no es la clave, pero se trata como secreto (7.3). |
| `npm run db:migrate:deploy` y `db:grants` | `kiosco_owner` | `MIGRATION_DATABASE_URL` en el entorno de **ese proceso hijo** (corrección de `update-db.ps1`, B1) | Prisma la lee del entorno. Se hereda a `node` y a `prisma`, que son sus hijos. |
| `npm run owner:reset` | Del dueño del sistema | **Entrada estándar** en UTF-8 (una línea por pregunta) | Ya soportado por el script. |
| `npm run backup:test-restore -- --key` | `kiosco_owner` | **Entrada estándar** | El script usa el mismo lector de consola (con terminal oculta; sin terminal, una línea por pregunta). **Confirmar** con `backend` que `createConsolePrompter` funciona por tubería en Windows. |
| `npm run backup:test-restore -- --key-prompt` | La privada (papel) y `kiosco_owner` | **Consola heredada**: tipea la persona, directo en ese comando | El instalador no toca la clave privada (S6). |
| Instalador de EDB | **De un solo uso** (no la real) | Argumento `--superpassword` (8.1) | El instalador de EDB solo acepta la clave por argumento o por archivo de opciones. Excepción acotada (8.1, ADR 006 2.1). |
| `New-LocalUser` | Del usuario del mostrador | `SecureString` como parámetro | Nunca pasa a texto. |

**Descartadas:**

- **`PGPASSFILE` temporal:** es un archivo en disco, aunque sea por segundos (viola S1). "En memoria" no existe en Windows para un programa que abre un archivo con `fopen`; usar una tubería con nombre (`\\.\pipe\...`) como ruta es raro, frágil y difícil de probar.
- **La clave dentro de la URL en la línea de comandos** (`psql "postgresql://postgres:clave@..."`): queda en la lista de procesos y en registros de auditoría de Windows (evento 4688).
- **Conectarse desde PowerShell con una librería (Npgsql):** evitaría `PGPASSWORD`, pero suma una DLL de terceros para verificar y mantener, y `setup-database.sql` usa órdenes propias de `psql` (`\gexec`, `\connect`, `\if`) que habría que reescribir.

### 7.3 Verificador SCRAM-SHA-256 del lado del cliente

Es lo que hace `\password` de `psql`: la clave no viaja a PostgreSQL; viaja un verificador del que no se puede sacar la clave (salvo probando claves, lo que con 20 caracteres al azar no es posible).

`New-ScramSha256Verifier -Password <SecureString>`, con .NET Framework 4.8 (disponible en Windows 10/11):

```text
clave          = bytes UTF-8 de la clave, en un byte[] (sacados del SecureString sin pasar por un string de PowerShell)
salt           = 16 bytes al azar (RNGCryptoServiceProvider)
iteraciones    = 4096 (scram_iterations por defecto de PostgreSQL 16)
SaltedPassword = PBKDF2-HMAC-SHA256(clave, salt, 4096, 32 bytes)   (Rfc2898DeriveBytes(byte[], byte[], int, HashAlgorithmName.SHA256), .NET 4.7.2+)
ClientKey      = HMAC-SHA256(SaltedPassword, "Client Key")
StoredKey      = SHA256(ClientKey)
ServerKey      = HMAC-SHA256(SaltedPassword, "Server Key")
verificador    = "SCRAM-SHA-256$4096:" + base64(salt) + "$" + base64(StoredKey) + ":" + base64(ServerKey)
```

- **La clave como `byte[]` (B2):** se usa la sobrecarga de `Rfc2898DeriveBytes` que recibe `byte[]`, no `string`; al terminar se borran con `[Array]::Clear` el `byte[]` de la clave, `SaltedPassword` y `ClientKey`, y se descarta el objeto. Un `string` de .NET no se puede borrar y queda en memoria hasta que el recolector lo reutiliza.
- **SASLprep:** como todas las claves de la base, incluida la de `postgres` (P-4), son solo letras y números ASCII (S2), la normalización SASLprep no cambia nada; no hace falta implementarla.
- **Cómo se aplica:** por entrada estándar a `psql -X -v ON_ERROR_STOP=1 -q` como `postgres`:

  ```sql
  SET log_statement = 'none';
  SET log_min_duration_statement = -1;
  SET log_min_error_statement = 'panic';
  ALTER ROLE kiosco_app PASSWORD 'SCRAM-SHA-256$4096:...';
  ```

  Las tres primeras líneas evitan que la orden quede en el registro de PostgreSQL ni siquiera si falla (somos superusuario, así que se pueden cambiar en la sesión). PostgreSQL reconoce el formato y guarda el verificador tal cual. Que ninguna extensión cargada al arrancar guarde el texto de las consultas (`pg_stat_statements`, `auto_explain`, `pgaudit`) se comprueba antes, en `postgres.detect` y `postgres.inspect` (M2).
- **Comprobación:** después de cada `ALTER ROLE`, el motor se conecta como ese usuario con la clave (por `PGPASSWORD` del proceso hijo) y hace `SELECT 1`. Si no entra, el paso falla.
- **Test:** un caso con sal fija contra un verificador generado por PostgreSQL 16 (sección 12), y la prueba real de conexión en CI.

---

## 8. PostgreSQL: instalación, recuperación de la clave y equipos ya instalados

### 8.1 Instalación silenciosa con clave de un solo uso (P-11, M1)

```text
postgresql-16.x-N-windows-x64.exe --mode unattended --unattendedmodeui none
  --superpassword <clave de un solo uso> --serverport 5432
  --disable-components pgAdmin,stackbuilder
```

(Opciones según la referencia de línea de comandos de EDB, fuentes 4 y 5; **comprobar en la VM**, en especial el nombre del servicio, los nombres de sus registros en `%TEMP%` y que no se abra el 5432 en el firewall.)

**El problema:** el instalador de EDB solo recibe la clave de `postgres` como argumento (o en un archivo de opciones). Las dos cosas violan S1 si se usara la clave real.

**Decisión (P-11, con las condiciones de `seguridad`, M1): clave de un solo uso.**

1. **Antes de lanzar EDB:** se pide la clave **real** de `postgres` (dos veces, S2) y se calcula su verificador, así el reemplazo es inmediato. Se genera la clave de un solo uso: **32 caracteres** `[A-Za-z0-9]` con el generador criptográfico de .NET (con descarte de valores para no sesgar), y se registra en la lista de secretos del redactor (5.4). Se marca `edbTempPasswordActive = true` en el estado.
2. Se corre el instalador de EDB con esa clave.
3. **Primera acción al terminar**, antes de cualquier otra cosa: se lee el `pg_hba.conf` que dejó EDB y se comprueba que **todas** sus líneas activas sean para `127.0.0.1/32` o `::1/128` (o `local`) y ninguna con `trust`. Si no, frena sin conectarse (y sigue por el flujo de 8.2 en una corrida asistida por el desarrollador).
4. Se conecta con la de un solo uso (`PGPASSWORD` del proceso hijo) y aplica el verificador de la clave real (7.3).
5. Comprueba que la de un solo uso **ya no entra** y que la real sí. Pone `edbTempPasswordActive = false`.
6. **Borra los registros del instalador de EDB** en `%TEMP%` del administrador (`install-postgresql.log`, `bitrock_installer*.log`; nombres a **confirmar en la VM**): pueden contener la clave de un solo uso.
7. **Si se corta entre el paso 2 y el 5** (corte de luz, cierre de la ventana): la clave de un solo uso estaba solo en memoria y se perdió. Al volver a correr, `preflight.pending` ve `edbTempPasswordActive = true` y lleva al **flujo de recuperación** (8.2) para poner la clave real.

- **Pros:** la clave real nunca está en una línea de comandos ni en un archivo. La de un solo uso queda inválida apenas termina EDB; si apareciera en su registro, ya no sirve y además se borra.
- **Contras (riesgo aceptado por el dueño en P-11 y por `seguridad` con estas condiciones):** mientras corre el instalador de EDB (minutos), la de un solo uso se ve en la lista de procesos y, si está activa la auditoría de creación de procesos con línea de comandos, queda en el evento 4688 (solo lo leen administradores). Queda anotada como **excepción** en ADR 006 2.1.
- **Descartado:** el archivo de opciones `--optionfile` (sería un archivo con una clave en disco) y la instalación desde el `.zip` de binarios con `initdb` (más pasos propios: servicio, permisos de la carpeta de datos, runtime de Visual C++; y `initdb --pwfile` también pide un archivo).

### 8.2 Recuperar la clave de `postgres` (error 5; P-11, A1)

Para una PC con PostgreSQL 16 ya instalado donde nadie recuerda la clave (o cuando se cortó la instalación entre EDB y el reemplazo, 8.1 paso 7). Se ofrece **solo** si la conexión como `postgres` falla, y con confirmación explícita ("Voy a abrir la base sin clave unos segundos, solo para tu usuario de Windows y solo desde esta PC, para poner una clave nueva a `postgres`. Escribí RECUPERAR para seguir."). Se recomienda hacerlo **sin nadie con sesión iniciada** en la cuenta del mostrador.

**Cómo se abre la ventana: SSPI (preferida) o `trust` (respaldo).**

- **SSPI** (la elegida si la prueba en la VM la confirma): la línea temporal de `pg_hba.conf` es

  ```text
  host  postgres  postgres  127.0.0.1/32  sspi  map=recuperar  include_realm=1
  ```

  y `pg_ident.conf` tiene **una sola** línea que deja entrar como `postgres` **solo** a la cuenta de Windows que corre el instalador (`recuperar  <usuario>@<EQUIPO o dominio>  postgres`). Windows comprueba quién es, sin clave: otro programa de la PC, corriendo con otra cuenta (la del mostrador, la del servicio), **no** entra.
- **`trust`** (solo si en la VM se ve que SSPI no funciona con el instalador de EDB): `host  postgres  postgres  127.0.0.1/32  trust`. Cualquier programa de esta PC podría entrar durante la ventana; por eso los controles de abajo valen igual.
- **Cuál se usa se fija al implementar**, según la prueba en la VM, y queda una sola ruta en el código (más simple de revisar). No se elige en el momento.

**Pasos** (todos con `psql -X -v ON_ERROR_STOP=1 -q`):

1. **Antes de abrir nada, sin conectarse** (leyendo archivos): `listen_addresses` tiene que quedar en `localhost` (8.3): si estaba en `'*'`, se corrige y se reinicia **antes**. Se revisan `shared_preload_libraries` y el archivado (8.3, M2): si hay algo de eso, frena (no se abre la ventana con extensiones que registran consultas). Se anota el **SHA-256 de `postgresql.auto.conf`**.
2. Si existe el servicio `kiosco-api` y está corriendo, **se detiene** (`apiStoppedForRecovery = true`).
3. Se pide la clave **nueva** de `postgres` (dos veces) y se calcula su verificador.
4. Respaldo byte a byte de `pg_hba.conf` y `pg_ident.conf` en `C:\kiosco\installer\backup\`, con su SHA-256 anotado en el estado. Se anota el modo de inicio del servicio de PostgreSQL y se lo pasa a **Manual** (si se corta la luz con la ventana abierta, PostgreSQL **no arranca solo** con esa configuración). Se marca `pgHbaRecoveryOpen = true`. Todo esto **antes** de tocar los archivos.
5. Se escriben los archivos temporales (8.2, arriba) y se recarga la configuración (`pg_ctl reload -D <datos>`; si no anda, reinicio del servicio).
6. **Dentro de `try`/`finally`:** se conecta; **primero** toma una foto de lo que hay (roles con sus atributos; extensiones, funciones fuera de `pg_catalog`/`information_schema` y disparadores de eventos de la base `postgres`); después las tres líneas `SET` de 7.3 y `ALTER ROLE postgres PASSWORD '<verificador>'`.
7. **`finally`, siempre, salga bien o mal:** se vuelven a escribir `pg_hba.conf` y `pg_ident.conf` desde los respaldos, se comprueba que su SHA-256 sea el anotado, y se **reinicia el servicio de PostgreSQL** (no solo "recargar": el reinicio corta **todas** las conexiones, incluida cualquiera que otro programa haya abierto durante la ventana). Se devuelve el modo de inicio original (Automático) y se pone `pgHbaRecoveryOpen = false`.
8. **Comprobación real de que se cerró:** con la clave nueva, se conecta bien; **sin clave** (sin `PGPASSWORD`, con `-w` para que no pregunte) la conexión como `postgres` por `127.0.0.1` **falla**, y también falla por SSPI. No alcanza con mirar `pg_hba_file_rules`: esa vista lee el **archivo**, no lo que el servidor tiene cargado.
9. **Comprobación de que nadie aprovechó la ventana:** (a) el único superusuario es `postgres` y no hay roles nuevos respecto de la foto del paso 6 (ni roles con login fuera de los esperados, 8.3); (b) `postgresql.auto.conf` tiene el **mismo SHA-256** que en el paso 1; (c) en la base `postgres` no hay extensiones, funciones ni disparadores de eventos nuevos respecto de la foto (y, si no hay foto porque el corte fue antes, respecto de lo que trae una instalación limpia: solo `plpgsql`, sin funciones propias). Si algo de esto falla, **frena con un aviso rojo**: "No uses esta PC para el kiosco hasta revisarla con el desarrollador".
10. Si se detuvo `kiosco-api` en el paso 2, se vuelve a iniciar.
11. **Si el instalador se cortó en el medio** (corte de luz, cierre de la ventana): al volver a arrancar, `preflight.pending` (6.3), antes de cualquier pregunta, ve `pgHbaRecoveryOpen = true` y hace los pasos 7 a 10. Además el paso `postgres.hba` (que viene después) reemplaza el archivo por las tres líneas definitivas.

- **Ventana de riesgo:** entre los pasos 5 y 7 (segundos). Con SSPI, solo la cuenta de Windows de quien instala puede entrar como `postgres`; con `trust`, cualquier programa de esta PC. Un superusuario de PostgreSQL puede ejecutar programas con la cuenta del servicio de PostgreSQL (`COPY ... PROGRAM`), y eso **no** lo detectan las comprobaciones del paso 9: es el motivo de preferir SSPI. Riesgo residual aceptado por el dueño (P-11) con estos controles.
- **Corte de luz con la ventana abierta:** PostgreSQL queda en inicio Manual y no arranca solo; la guía dice en rojo: **"Si se cortó la luz durante la recuperación de la clave, antes de usar la PC volvé a correr el instalador"** (al correrlo, cierra la ventana como en el paso 11).
- Este flujo también sirve si el PostgreSQL preinstalado tenía los usuarios con claves en formato `md5`: con `scram-sha-256` en `pg_hba.conf` esas claves dejan de servir, y el paso `db.credentials` vuelve a poner las tres de la base.

### 8.3 PostgreSQL preinstalado: configuración abierta o inesperada (error 6; M2, M3)

- **Rutas reales:** nunca se supone que los archivos están en la carpeta de datos. Sin conexión, se leen la línea de comandos del servicio (`-D`) y `postgresql.conf` (incluido `hba_file`/`ident_file` si están puestos); ya conectado, se confirman con `SHOW config_file`, `SHOW hba_file`, `SHOW ident_file` y `SHOW data_directory`. Se editan los archivos que **dice el servidor**.
- **Archivos incluidos:** se siguen las directivas `include`, `include_if_exists` e `include_dir` de `postgresql.conf` (y las de `pg_hba.conf`, que PostgreSQL 16 admite). Si un parámetro de la tabla de ADR 006 2.2 viene de un archivo incluido, se corrige ahí o se frena con el detalle si el archivo está fuera de la carpeta de datos.
- **`postgresql.auto.conf` entero:** se lista **todo** lo que tiene (cada `ALTER SYSTEM` anterior). Los parámetros de la tabla de ADR 006 2.2 se corrigen con `ALTER SYSTEM RESET` y se ponen en `postgresql.conf`. Cualquier otro (por ejemplo `archive_command`, `shared_preload_libraries`, `ssl_*`, `log_*` que manden el registro a otro lado) se muestra y **frena**: lo revisa el desarrollador a mano.
- **Extensiones que guardan consultas (M2):** si `shared_preload_libraries` tiene `pg_stat_statements`, `auto_explain` o `pgaudit`, **frena** antes de cualquier `ALTER ROLE` (guardarían el texto de la orden con el verificador, o lo mandarían al registro).
- **Archivado:** `archive_mode` activo o un `archive_command`/`archive_library` puesto → **frena** (copiaría la base a otro lugar).
- **Roles (M3):** un **superusuario** que no sea `postgres`, o un rol con permiso de entrar que no sea `postgres`, `kiosco_owner`, `kiosco_app` ni `kiosco_backup` → **frena** con la lista. Mismo criterio que P-7 (otras bases): puede ser de otra aplicación, o una puerta trasera; no se borra nada sin una persona.
- `listen_addresses` se lee de `pg_settings` (valor **y** archivo de origen). Si viene de `postgresql.auto.conf`, se corrige como arriba.
- `pg_hba.conf` se reemplaza por las tres líneas (con respaldo), así desaparecen líneas como `host all all 0.0.0.0/0 md5`; `pg_ident.conf` queda sin líneas activas.
- **Firewall:** `firewall.ps1` ya borra las reglas de entrada del 5432 y las de programa `node.exe`. Se amplía para borrar también las reglas de entrada de **programa** `postgres.exe` y `pg_ctl.exe`, y cualquier regla de entrada que permita el **3000** o el **3001** que no sea la del kiosco. `Verify` lo comprueba consultando todas las reglas de entrada habilitadas.
- El registro dice qué se encontró y qué se cambió (sin claves), para que quien instala lo pueda contar al dueño.

---

## 9. Integridad del `.exe`, SmartScreen y antivirus

### 9.1 Opciones de firma (decidido: P-1 a, sin firma)

| Opción | Qué es | A favor | En contra |
|---|---|---|---|
| **Certificado de firma de código OV** de una autoridad comercial | Certificado a nombre de una persona o empresa validada | El `.exe` muestra un editor verificado en el aviso de permisos de administrador (UAC); los antivirus confían más; se pueden firmar también los `.ps1` | **Costo anual** y validación de identidad. Desde 2023 la clave privada tiene que estar en hardware (token USB o servicio en la nube), lo que complica firmar en CI. **No** evita el aviso de SmartScreen al principio (9.2) y **no resuelve Smart App Control** (9.2). |
| **Certificado EV** | Validación más estricta | Lo mismo que OV | Más caro y, desde agosto de 2024, **ya no da reputación inmediata** en SmartScreen: se trata igual que OV (fuente 8). No justifica el costo. |
| **Azure Artifact Signing** (antes "Trusted Signing") | Servicio de firma de Microsoft, barato y fácil de usar desde CI | Sin token físico; se integra con GitHub Actions | **No disponible para Argentina:** las organizaciones tienen que estar en una lista de países (EE.UU., Canadá, UE, Reino Unido y otros) y las personas solo en EE.UU. o Canadá (fuente 9). Tampoco da confianza inmediata en SmartScreen. |
| **Sin firma + SHA-256 publicado** (**elegida**, P-1 a) | El release publica el `.exe` y su SHA-256; antes de correrlo, se compara | Sin costo; se puede hacer hoy | UAC dice "Editor: desconocido"; SmartScreen avisa si el archivo llegó por el navegador (se evita con el pendrive); con Smart App Control activo el instalador no puede seguir (9.2). |

### 9.2 Lo que hay que saber de SmartScreen y Smart App Control (corregido con A3)

- SmartScreen mide la **reputación** de cada archivo (por su hash) y del firmante. Un `.exe` nuevo **siempre** arranca sin reputación: con o sin certificado, las primeras veces puede avisar "Windows protegió su PC" (fuente 8). Con una sola PC, la reputación no se va a construir.
- SmartScreen revisa los archivos que tienen la marca "descargado de internet" (la pone el navegador). **Un `.exe` copiado desde un pendrive no tiene esa marca** y normalmente SmartScreen no lo revisa (el antivirus sí).
- **Smart App Control** (Windows 11 instalado de cero) bloquea lo que no tiene buena reputación en el servicio de Microsoft, y no se puede saltear por archivo; la única salida es apagarlo (fuente 11). **Un certificado de firma no lo resuelve**: un certificado nuevo tampoco tiene reputación. Y aunque el `.exe` pasara, **WinSW y `age` no están firmados** y también pueden quedar bloqueados, ahora o más adelante (por eso `preflight.sac` frena también en modo evaluación, 6.3). Además, cuando Smart App Control o una política de control de aplicaciones está activa, PowerShell puede correr en **modo de lenguaje restringido**, donde el motor no funciona: `preflight.sac` lo detecta y frena con un mensaje claro.

### 9.3 Decisión

1. **Build en CI, siempre:** el `.exe` y el paquete del código solo se arman en GitHub Actions (`windows-latest`) desde una **etiqueta** `vX.Y.Z`, con herramientas de versión y hash fijos (Inno Setup 6.4 o más nuevo, Pester, PSScriptAnalyzer). Nunca se arma en una PC personal para entregar.
2. **Dónde se publica (P-2): GitHub Releases del repositorio.** El release lleva el `.exe`, el paquete del código y un `SHA256SUMS.txt`. **Además (M6), el SHA-256 del `.exe` se manda por un canal aparte** (por ejemplo, un mensaje del desarrollador al celular de quien instala y del dueño). El paso 1 de la guía nueva es `Get-FileHash -Algorithm SHA256 .\kiosco-instalador-vX.Y.Z.exe` y compararlo con el recibido por el canal aparte **y** con el publicado, leídos desde otro dispositivo (no desde el mismo archivo que se bajó). Quien instala lo baja con su cuenta y lo lleva en **pendrive** (P-1 a).
3. **Protección del repositorio y de la publicación (M6):** verificación en dos pasos obligatoria para toda cuenta con permiso de escritura; **etiquetas `v*` protegidas** (solo quien tiene permiso de publicar las crea; no se borran ni se mueven); el trabajo que publica el release corre en un **environment protegido** (`release`) que pide aprobación de una persona; todas las *actions* de terceros **fijadas por SHA de commit**, no por etiqueta. Esto lo configura el dueño del repositorio (tarea del Orquestador con el dueño, plan Etapa 9).
4. **"Reproducible", siendo honestos:** el `.exe` de Inno lleva fechas adentro, así que dos compilaciones no dan exactamente el mismo archivo. Lo que sí es reproducible y se publica: el SHA-256 del **payload** (scripts, manifiesto y `payload-hashes.json`, armado con fechas fijas) y el commit de la etiqueta. Como refuerzo, una **atestación de origen** de GitHub (`actions/attest-build-provenance`), verificable con `gh attestation verify`, **solo si** el repositorio es público o el plan de GitHub lo permite para privados (si no, se omite: no cambia la decisión).
5. **El `.exe` de entrega rechaza el archivo de respuestas de prueba (B5):** el workflow de release, después de compilar, corre el `.exe` de entrega con el archivo de respuestas de prueba de 12.2 y comprueba que **lo rechaza** sin cambiar nada. Si no lo rechaza, no se publica.
6. **Antivirus:** antes de entregar, escanear el `.exe` con Microsoft Defender en la VM; si lo marca, enviarlo como falso positivo al portal de Microsoft y **no** entregar hasta que se resuelva. Nunca se le pide al cliente que apague el antivirus.

### 9.4 Qué hace quien instala si aparece un aviso

| Aviso | Qué hacer |
|---|---|
| SmartScreen: "Windows protegió su PC" | **Primero** comparar el SHA-256 con el recibido por el canal aparte y con el publicado (leídos desde otro equipo). Si coincide: "Más información" → "Ejecutar de todas formas". Si no coincide: **no** correrlo y avisar al desarrollador. |
| UAC: "Editor: desconocido" | Esperable (sin firma, P-1 a). Seguir solo si el SHA-256 coincide. |
| Smart App Control lo bloquea, o el instalador frena en `preflight.sac` | No hay excepción por archivo, y un certificado no lo resolvería. Apagarlo afecta a toda la PC: lo decide **el dueño del kiosco**. Si lo apaga, **no volver a prenderlo** después: bloquearía WinSW y `age` (sin firma) y el servicio o las copias dejarían de andar. Si no lo quiere apagar, no se instala y se avisa al desarrollador. |
| El instalador frena por "modo de lenguaje restringido" | Hay una política de control de aplicaciones (WDAC o AppLocker) en la PC. No se intenta esquivar: avisar al desarrollador. |
| El antivirus lo borra o lo pone en cuarentena | No restaurarlo ni hacer excepciones. Avisar al desarrollador con el nombre de la detección. |

---

## 10. Riesgos

| # | Riesgo | Cómo se maneja |
|---|---|---|
| RI-1 | Un `.exe` que corre como administrador es un blanco valioso: si alguien lo cambia, controla la PC. | Build solo en CI desde etiqueta protegida, environment protegido, *actions* fijadas por SHA, SHA-256 publicado **y** por canal aparte, comparado desde otro equipo; extracción a la carpeta temporal del administrador, copia verificada a `run\` (5.1.1), manifiesto y lista de hashes adentro del `.exe`. |
| RI-2 | Una clave queda en el registro de PowerShell (transcripción, módulos, bloques de script). | Control al arrancar (6.3), reglas de 7.1 (sin código armado a partir de texto), `verify.nosecrets` en 4103/4104 y el job de integración con el registro prendido (12.2). |
| RI-3 | La ventana de recuperación de `postgres`. | SSPI preferido; línea mínima; `kiosco-api` detenido; PostgreSQL en inicio Manual durante la ventana; reinicio (no recarga) al cerrar; conexión sin clave que falla; comprobaciones de roles, `postgresql.auto.conf` y base `postgres`; cierre al reanudar (8.2). |
| RI-4 | Clave de un solo uso de EDB en la lista de procesos o en su registro. | 32 caracteres al azar, redactada, reemplazada como primera acción tras verificar `pg_hba.conf`, registros de EDB borrados, corte → recuperación (8.1). Excepción en ADR 006 2.1. |
| RI-5 | El PostgreSQL preinstalado lo usa otra aplicación, o trae configuración o roles inesperados. | `postgres.detect` y `postgres.inspect` frenan (P-7, 8.3). |
| RI-6 | Smart App Control, una política de control de aplicaciones o el antivirus bloquean el `.exe`, WinSW o `age`. | `preflight.sac` frena con un mensaje claro; probarlo antes en una VM Windows 11 recién instalada; preguntar al cliente (ADR 006 13, dato 10: antivirus). |
| RI-7 | Cambios de Windows (nombres de cmdlets regionales, opciones de `powercfg`, Smart App Control). | Pruebas en Windows 10 y 11 (sección 12); cada `Verify` mira el resultado, no el comando. |
| RI-8 | El paquete precompilado no trae algo que Prisma necesita en Windows. | Se arma en `windows-latest`; el job de integración migra con él sin red (12.2); `base-datos` lo confirma. |
| RI-9 | Dos fuentes de verdad (guías a mano y el instalador) que se separan. | El instalador **llama** a los mismos scripts; las guías 01 a 08 pasan a decir "esto lo hace el instalador; a mano, así" (tarea de `documentacion`). |
| RI-10 | Rarezas de PowerShell 5.1 (codificación, errores de procesos nativos, comillas, rutas con espacios). | `Invoke-NativeCommand` (comillas, stdin UTF-8, lectura asíncrona) y escritura con .NET; tests de regresión (sección 12). |
| RI-11 | Una `C:\kiosco` que ya existía trae permisos, enlaces o programas plantados. | 5.1.2: todo es no confiable sin `state.json` nuestro; enlaces rechazados; ACL desde cero; `app` por hash del árbol; `tools` y `.env` rehechos; instalación en uso → frena. |
| RI-12 | Un volcado de memoria de un proceso caído guarda una clave en disco. | `preflight.wer` avisa y `verify.nosecrets` revisa la carpeta de volcados. |

---

## 11. Corrección de los errores de la instalación real

| # | Error | Causa | Corrección | Dónde | Quién |
|---|---|---|---|---|---|
| 1 | `npm ci` falla en la guía 03: el `postinstall` corre `prisma generate`, que exige `DATABASE_URL`, y el `.env` se crea en la guía 04. | `apps/api/prisma.config.ts` usa `env(urlVar)` de `prisma/config`, que **lanza un error** si la variable no existe, y todo comando de Prisma carga ese archivo, también `generate`, que no se conecta (fuentes 12 y 13). | En `prisma.config.ts`, cambiar `url: env(urlVar)` por `url: process.env[urlVar] ?? ''` (lo que recomienda la documentación de Prisma 7 para variables que algunos comandos no usan). `generate` deja de fallar; los comandos que se conectan siguen fallando con un error claro ("Connection url is empty") si falta la URL. Con P-3 la PC ya no corre `npm ci`, pero el arreglo sigue haciendo falta para CI (armado del paquete) y para quien instala a mano. **No** se cambia el orden de las guías. Test: en CI, un paso que corre `npx prisma generate` **sin** `DATABASE_URL`. Se borra de la guía 03 cualquier mención a una URL provisoria. | `apps/api/prisma.config.ts`, CI, guía 03 | `base-datos` (config), qa (test), `documentacion` |
| 2 | `apply-permissions.ps1` (`Set-FolderAcl`) deja `C:\kiosco` sin permisos; el siguiente `icacls` dice "El nombre del directorio no es válido". | `icacls <carpeta> /inheritance:r` en una llamada y `/grant:r` en otra. Si la carpeta recién creada solo tenía permisos heredados, al cortar la herencia **queda sin ninguno**. Como la consola estaba parada en `C:\kiosco\app`, Windows ya no puede arrancar el siguiente `icacls` con ese directorio de trabajo. Además (A2), `/inheritance:r` + `/grant:r` **no borra** entradas explícitas de otras cuentas: el comentario "se deja SOLO lo indicado" es falso. | (1) **ACL desde cero con .NET** (5.1.2, B3): `DirectorySecurity` nuevo y protegido, reglas, dueño, y **una sola** llamada a `[System.IO.Directory]::SetAccessControl`. No hay un instante con la ACL vacía ni quedan entradas viejas. Lo mismo para el `.env` (`FileSecurity` + `[System.IO.File]::SetAccessControl`) en `set-backup-key.ps1`, `install-service.ps1`, `restore-attachments.ps1` y la guía 04. Se corrige el comentario falso. (2) **No depender de la carpeta de trabajo:** `Set-FolderAcl` e `Invoke-NativeCommand` usan `$env:SystemRoot\System32` como directorio de trabajo; los scripts hacen `Push-Location $env:SystemRoot` al empezar y `Pop-Location` en `finally`. (3) **Verificar después:** `Get-Acl` y comparación exacta; si no coincide, frenar. (4) **Recuperación** documentada en la guía 06, con las comillas que PowerShell necesita (B3): desde `C:\Windows\System32`, `icacls C:\kiosco /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F'` y volver a correr el instalador (que arma la ACL desde cero). Test de regresión con Pester (sección 12). | `apply-permissions.ps1`, `set-backup-key.ps1`, `install-service.ps1`, `restore-attachments.ps1`, guías 04 y 06 | `backend` (scripts), qa, `documentacion` |
| 3 | WinSW 2.12.0 no publica SHA-256 ni está firmado. | — | Fijar `B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F` como valor **por defecto** de `-WinSwSha256` en `install-service.ps1` (el parámetro deja de ser obligatorio; si se pasa otro valor, el script avisa que no es el fijado y frena), igual que `age`. En el manifiesto del instalador, con `hashSource` "descargado del release oficial 2.12.0; sin firma ni suma publicada; comparar con una segunda descarga desde otra red antes de entregar". Documentado en ADR 006 §1 (hecho el 2026-12-18) y en la guía 06 paso 1. | `install-service.ps1`, `artifacts.json`, ADR 006 §1, guía 06 | `backend`, `documentacion` |
| 4 | El SHA-256 de `age` 1.3.2 del script coincide con el *digest* del release en GitHub (`f48d8f8f…dcd8e8c7`). | — | **Resuelto**: ADR 006 §1 y §10 actualizados (2026-12-18); `plan.md` ("Pendiente de la etapa 8") actualizado. Falta quitar los avisos "Pendiente de confirmar" de las guías 03 y 06. | Guías 03 y 06 | `documentacion` |
| 5 | PostgreSQL ya instalado y nadie recuerda la clave de `postgres`. | — | Flujo de recuperación de 8.2 en el instalador. Para quien instala a mano, el mismo procedimiento como sección nueva de la guía 02 ("Si PostgreSQL ya estaba instalado y no sabés la clave"), con SSPI o `trust` según lo que se haya confirmado en la VM, `kiosco-api` detenido, `\password postgres` dentro de `psql -X`, la vuelta atrás **siempre** con **reinicio** del servicio, la comprobación de que entrar sin clave falla y las comprobaciones de 8.2 paso 9. | Instalador, guía 02 | `backend`, `documentacion`; `seguridad` revisa |
| 6 | PostgreSQL preinstalado con `listen_addresses='*'` y reglas de firewall para Node. | El que lo instaló antes lo abrió para la red. | 8.3: rutas reales, `include`, `postgresql.auto.conf` entero, `ALTER SYSTEM RESET`, `pg_hba.conf` de tres líneas, roles inesperados, y `firewall.ps1` ampliado (programas `postgres.exe`/`pg_ctl.exe`, otras reglas que abran 3000/3001). En la guía 02, "Cómo verificar" suma `SHOW listen_addresses;`, `SHOW hba_file;` y la consulta de `pg_hba_file_rules`; en la guía 06, cómo verificar las reglas. | Instalador, `firewall.ps1`, guías 02 y 06 | `backend`, `documentacion` |
| 7 | `2>&1` en PowerShell 5.1 con `$ErrorActionPreference = 'Stop'` corta el script ante cualquier aviso de `npm` o `psql`. | En Windows PowerShell 5.1, al redirigir la salida de error de un programa, cada línea se convierte en un error de PowerShell y con `Stop` se corta, aunque el programa termine bien. Pasa con `2>&1` y también con `2>$null` (hoy `install-service.ps1` tiene `& $exe stop 2>$null`). | Una sola función **`Invoke-NativeCommand`** (en el módulo del instalador y copiada como función interna en los scripts que llaman programas), con lo de 7.2: `System.Diagnostics.Process`, comillas con `ConvertTo-CommandLineArgument`, salida y error leídos en paralelo sin bloquear, entorno propio, entrada estándar en UTF-8 sin BOM, directorio de trabajo explícito; devuelve código de salida, salida y error (ya redactados). El éxito se decide **solo por el código de salida**. Regla para todos los `.ps1`: **prohibido** `2>&1` y `2>` sobre programas nativos. qa agrega una búsqueda en CI (falla si encuentra `2>&1` o `2>$null` en `deploy/windows/**/*.ps1`). | Todos los `deploy/windows/*.ps1`, instalador, CI | `backend`, qa |
| B1 | `update-db.ps1` (líneas 29 y 30) pone `MIGRATION_DATABASE_URL` y `PRISMA_TARGET` en `$env:` de la sesión, al revés de 7.2. | La URL con la clave queda en el entorno de la consola hasta cerrarla y la heredan todos los programas que se lancen desde ahí. | Pasarlas solo al entorno de los procesos hijos con `Invoke-NativeCommand` (y limpiar la variable en `finally` si quedara algún camino que la use). | `update-db.ps1` | `backend` |

---

## 12. Plan de pruebas

### 12.1 Pester (unitarias, en CI en `windows-latest`)

| Qué | Casos |
|---|---|
| `Test-DbPassword` | 19 caracteres → rechaza; 20 → acepta; con `@`, `:`, espacio, `ñ` o acento → rechaza; dos iguales entre las tres → rechaza; la de `postgres` igual a una de las tres → rechaza. |
| `New-OneTimePassword` | 32 caracteres, solo `[A-Za-z0-9]`; distinta en cada llamada; queda registrada en la lista de secretos. |
| `New-ScramSha256Verifier` | Con sal fija, igual al verificador que genera PostgreSQL 16 para la misma clave y sal (caso fijo en el test); formato exacto; sal distinta en cada llamada; los `byte[]` intermedios quedan en cero al terminar. |
| `Protect-LogText` | Oculta cada secreto registrado (exacto y codificado para URL), las URL con clave, `AGE-SECRET-KEY-...`, `SCRAM-SHA-256$...`, `--superpassword ...`, líneas `PGPASSWORD=`/`JWT_SECRET=`; no toca texto normal. |
| Registro | Si el archivo del registro ya existe (o es un enlace), la apertura falla y el instalador frena (`CreateNew`). |
| Estado | Escritura atómica; un estado con un campo de clave (inventado) se rechaza al guardar; no se guarda nada que figure en la lista de secretos. |
| Motor | Orden por `Requires`; `Test=Done` no corre `Apply` pero sí `Verify`; `Verify` que falla frena y no sigue; reanudar empieza por el primer paso no hecho; `Blocked` frena sin aplicar. |
| Controles previos | Con funciones simuladas: Smart App Control en 1 o 2 → frena; en 0 → sigue; modo de lenguaje `ConstrainedLanguage` → frena; transcripción o registro de módulos prendidos → frena; `LocalDumps` configurado → avisa. |
| `run\` (M4) | Un archivo cambiado, de más o de menos en `run\` respecto de `payload-hashes.json` → frena; `PSModulePath` queda solo con las dos carpetas. |
| `PgConfig` | Editar `postgresql.conf` sin perder comentarios ni otras líneas; seguir `include`, `include_if_exists` e `include_dir`; detectar el valor que pisa `postgresql.auto.conf` y los parámetros que no son de la tabla; detectar `shared_preload_libraries` con `pg_stat_statements`/`auto_explain`/`pgaudit`; generar `pg_hba.conf` de tres líneas; detectar `trust` y `sspi` (también con espacios y tabulaciones raras). |
| Recuperación de `postgres` | Con funciones simuladas: si `ALTER ROLE` falla, igual se restauran `pg_hba.conf` y `pg_ident.conf`, se **reinicia** (no se recarga) el servicio, vuelve el modo de inicio Automático y queda `pgHbaRecoveryOpen = false`; con `pgHbaRecoveryOpen = true` o `edbTempPasswordActive = true` al arrancar, lo primero es cerrar; si "conectar sin clave" no falla, o aparece un superusuario nuevo, o cambió el SHA-256 de `postgresql.auto.conf`, frena con aviso rojo. |
| `Get-Artifact` | SHA-256 bueno → usa la copia; un byte cambiado → frena; el original cambiado **después** de copiar no afecta (se usa la copia); modo sin internet con el archivo en `artefactos\`. |
| Hash del árbol | Un archivo de más, de menos o cambiado en `app\` → no coincide (y se aparta y se vuelve a extraer); el `.env` no cuenta. |
| **Error 2 y A2 (regresión)** | En una carpeta temporal real del runner (corre como administrador): `Set-FolderAcl` parado **dentro** de la carpeta termina bien y la ACL queda exactamente como se pidió; una entrada explícita previa ("Usuarios: Modificar") **desaparece**; nunca hay un momento con ACL vacía (se lee la ACL entre operaciones); una junction se rechaza sin tocar el destino. |
| **Error 7 y B4 (regresión)** | `Invoke-NativeCommand` con un programa que escribe en la salida de error y sale con 0 → éxito con `$ErrorActionPreference = 'Stop'`; sale con 1 → error con el código; un programa que escribe mucho en las dos salidas no se cuelga; `ConvertTo-CommandLineArgument` con espacios, comillas, barras al final y acentos llega igual al hijo; el texto con "ñ" y acentos por entrada estándar llega igual a `node`. Búsqueda de `2>&1` / `2>$null` en los `.ps1`. |
| **Error 1 (regresión)** | Paso de CI (Linux, en el job actual): `npx prisma generate -w @kiosco/api` sin `DATABASE_URL` termina bien. |
| Lint (M5) | `PSScriptAnalyzer` sobre `deploy/windows/**` (sin las reglas que choquen con mensajes en español) **más una regla propia** que falla con `Invoke-Expression`/`iex`, `[scriptblock]::Create` y `Add-Type`. |

### 12.2 Integración en CI (`windows-latest`, en cada etiqueta y a mano)

Un job que corre el instalador **sin interfaz** (las respuestas y claves de prueba entran por un archivo de respuestas **solo de prueba**, que existe únicamente en el job y que el instalador de entrega **no** acepta: se arma con un parámetro de compilación distinto, y el workflow de release comprueba que el `.exe` de entrega lo rechaza, 9.3 punto 5) sobre el runner, que es una Windows limpia: instala PostgreSQL 16 y Node 24 desde el manifiesto, el paquete precompilado (migrando **sin red** hacia el registro de npm), la base, el servicio y el firewall; llega hasta `verify.health`.

- **Antes de empezar (M5):** se prenden el registro de bloques de script (con invocación) y la auditoría de creación de procesos con línea de comandos (evento 4688).
- **Al final:** busca cada clave de prueba (incluida la de un solo uso de EDB) en `C:\kiosco`, `%TEMP%`, el perfil del administrador, `npm-cache\_logs`, el registro de PostgreSQL y los eventos **4103, 4104 y 4688**: no tiene que aparecer (salvo la de un solo uso en el 4688 del instalador de EDB, que es la excepción aceptada de 8.1 y ya no sirve). Corre el instalador **otra vez** y comprueba que no cambia nada. Los pasos que necesitan un pendrive o una persona quedan fuera.

**Comprobar** al implementar: si el runner ya trae un PostgreSQL (servicio deshabilitado) que choque con `postgres.detect`, el job lo desinstala antes.

### 12.3 Pruebas en máquinas virtuales (antes de entregar; las hace qa con quien instala)

| Escenario | Criterio |
|---|---|
| **Windows 11 recién instalada**, con internet, de punta a punta (con un pendrive real para la clave) | Todo `[ok]` salvo la lista manual; la guía 08 completa da bien; reiniciar sin iniciar sesión y entrar desde una tablet. |
| Igual, **Windows 10** | Igual (en especial región y `powercfg`). |
| **Sin internet** (adaptador de red desconectado) con `artefactos\` completo | Instala todo, también el código (P-3), sin conectarse a nada. |
| **Cortado a la mitad** (cerrar la ventana en el paso 4, y en otro intento apagar la VM en el paso 2, **entre el fin de EDB y el reemplazo de la clave**) | Al volver a correrlo sigue desde donde estaba, vuelve a pedir solo las claves que necesita, y en el segundo caso pasa por la recuperación (8.1 paso 7) y termina igual. |
| **Correrlo dos veces** | La segunda corrida no cambia nada y termina todo `[ok]`. |
| **PostgreSQL 16 preinstalado con clave conocida** | Lo detecta, no reinstala, ajusta la configuración con respaldo. |
| **PostgreSQL 16 preinstalado con clave olvidada, `listen_addresses='*'`, `pg_hba` con `0.0.0.0/0 md5` y reglas de firewall para `node.exe` y `postgres.exe`** (reproduce errores 5 y 6) | **Primero, confirmar si la vía SSPI funciona** (decide 8.2). Recuperación con confirmación; durante la ventana, una conexión desde la cuenta del mostrador **no** entra (con SSPI); una conexión abierta durante la ventana queda **cortada** al cerrarla; al final entrar sin clave falla, no hay `trust` ni `sspi`, escucha solo en `localhost`, no quedan esas reglas; los respaldos existen. Y con la VM apagada **en medio** de la recuperación: al prender, PostgreSQL **no** arranca solo; al correr el instalador, lo primero es cerrar la ventana. |
| PostgreSQL preinstalado con un superusuario extra, con `pg_stat_statements` en `shared_preload_libraries`, o con `archive_command` en `postgresql.auto.conf` | Frena con el detalle, sin tocar nada. |
| PostgreSQL 17 preinstalado / otra base en el PostgreSQL 16 | Frena con el mensaje correspondiente sin tocar nada. |
| **`C:\kiosco` preexistente** sin `state.json`, con una entrada "Usuarios: Modificar" puesta a mano, un `.ps1` cambiado en `app\` y, en otra prueba, una junction | La entrada desaparece, `app\` se aparta y se vuelve a extraer; con la junction frena sin tocar el destino. |
| Usuario del mostrador preexistente **administrador** | Frena y explica. |
| Transcripción de PowerShell activada por política | Frena al arrancar. |
| SHA-256 alterado (un byte de un artefacto en `artefactos\`, o de un archivo en `C:\kiosco\installer\run\` entre corridas) | Frena sin instalar. |
| **Carpeta temporal y DLL plantada (M4):** permisos de `{tmp}` mientras corre; una DLL con nombre de sistema en la carpeta del `.exe` | `{tmp}` solo para el administrador, SYSTEM y Administradores; la DLL plantada no se carga (Process Monitor). |
| **SmartScreen, Smart App Control y antivirus:** bajar el `.exe` con el navegador (marca de internet) y copiarlo desde un pendrive; Windows 11 con Smart App Control en modo evaluación y activado | Anotar qué pasa en cada caso para la guía (9.4). Con Smart App Control en 1 o 2, `preflight.sac` frena con el mensaje. Defender no lo marca. |
| **Búsqueda de claves** al terminar: `Select-String` de cada clave usada en `C:\` (sin la base), `%TEMP%`, historial de PowerShell, `npm-cache\_logs`, registro de PostgreSQL, registro de EDB y eventos 4103/4104/4688 | No aparece ninguna (salvo `kiosco_app` y `kiosco_backup` en el `.env`, y la de un solo uso en el 4688 del instalador de EDB si la auditoría está prendida). |

---

## 13. Etapa

La etapa está en `docs/plan.md`, **Etapa 9 — Instalador para Windows** (tareas por agente, cómo probarlo y cuándo está terminada). Tailscale pasó a ser la Etapa 10.

---

## 14. Preguntas (respondidas por el dueño el 2026-12-18)

El dueño eligió la opción recomendada en todas. Para P-2, que no tenía una recomendación cerrada, eligió GitHub Releases con el SHA-256 enviado además por un canal aparte.

| # | Pregunta | Decisión del dueño | Dónde quedó |
|---|---|---|---|
| **P-1** | Firma de código. | **a)** Sin firma + SHA-256 publicado + entrega por pendrive. (Corregido con A3: un certificado **no** resolvería Smart App Control; reconsiderar **b)** solo si se instala en más PC.) | 9.1, 9.3, 9.4 |
| **P-2** | Dónde se publican las versiones. | **GitHub Releases** del repositorio, con el SHA-256 enviado además **por un canal aparte** (M6). | 9.3 |
| **P-3** | Modo sin internet y `npm ci`. | **b)** Paquete de la versión precompilado en CI; la PC no corre `npm ci` ni `build` (`--ignore-scripts` en los `npm run`). | 2.1 R6, 5.5, 6.6 guía 03 |
| **P-4** | Reglas de la clave de `postgres` y del dueño del sistema. | `postgres`: **a)** letras y números, 20 o más, distinta de las otras tres. Dueño del sistema: **a)** reglas de la aplicación. | 2.2 S2, 6.4 |
| **P-5** | Usuario del mostrador. | La recomendación: nombre propuesto `mostrador`; la clave la elige el dueño en el momento. **La clave no vence** (decidido por el dueño el 2026-12-18). **Además (2026-12-18):** el instalador **frena** si `C:\kiosco` parece una instalación manual en uso, si PostgreSQL trae roles con login que no son nuestros, o si `postgresql.auto.conf` tiene parámetros desconocidos. | 6.6 guía 01 |
| **P-6** | ¿Proponer claves al azar? | **a)** No: solo tipeadas. | 6.4 |
| **P-7** | PostgreSQL con otras bases. | **a)** Frenar. | 6.6 `postgres.inspect`, 8.3 |
| **P-8** | PostgreSQL de otra versión mayor. | **a)** Frenar. | 6.6 `postgres.detect` |
| **P-9** | Node de otra versión mayor. | **a)** Frenar. | 6.6 `node.install` |
| **P-10** | Región del usuario del mostrador que ya existía. | **a)** Revisarla a mano (lista manual). | 6.5 punto 6 |
| **P-11** | Clave de un solo uso de EDB y ventana de recuperación. | Sí: clave de un solo uso con las condiciones de M1; recuperación con **SSPI** si se confirma en la VM, si no **`trust`** con los controles de A1 (b a f). | 8.1, 8.2 |
| **P-12** | Dónde va el registro de la instalación. | **b)** `C:\kiosco\installer\logs` (solo administradores, `CreateNew`, enlaces rechazados). | 2.1 R5, 5.4 |
| **P-13** | ¿Desinstalar? | **a)** No hay desinstalador (`Uninstallable=no`). | 5.1 |

---

## 15. Fuentes

1. PostgreSQL 16.16, notas de la versión (fecha 2026-11-12): [postgresql.org/docs/16/release-16-16.html](https://www.postgresql.org/docs/16/release-16-16.html) y anuncio [PostgreSQL 18.7, 17.12, 16.16, 15.20 y 14.25](https://www.postgresql.org/about/news/postgresql-187-1712-1616-1520-and-1425-released-3442/).
2. Node.js 24.24.0 (LTS), 2026-12-09: [nodejs.org/en/blog/release/v24.24.0](https://nodejs.org/en/blog/release/v24.24.0).
3. Descargas de PostgreSQL de EDB, con archivo `.sha256` por instalador: [enterprisedb.com/downloads/postgres-postgresql-downloads](https://www.enterprisedb.com/downloads/postgres-postgresql-downloads); página de Windows de la comunidad: [postgresql.org/download/windows](https://postgresql.org/download/windows/).
4. Parámetros de línea de comandos del instalador de PostgreSQL de EDB: [enterprisedb.com/docs/supported-open-source/postgresql/installing/command_line_parameters](https://www.enterprisedb.com/docs/supported-open-source/postgresql/installing/command_line_parameters/).
5. Instalación desatendida (EDB, referencia de opciones): [Reference: Command line options](https://www.enterprisedb.com/docs/epas/latest/installing/windows/installing_advanced_server_with_the_interactive_installer/invoking_the_graphical_installer_from_the_command_line/reference_command_line_options).
6. Node.js, *Single executable applications* (estabilidad 1.1, `--build-sea`, firma en Windows): [documentación v26.12](https://nodejs.org/download/release/latest/docs/api/single-executable-applications.html) y [v25.8](https://nodejs.org/download/release/v25.8.0/docs/api/single-executable-applications.html).
7. PS2EXE y detecciones de antivirus: [README de PS2EXE](https://github.com/mooneee/PS2EXE) y [RackStack, Antivirus Detections](https://raw.githubusercontent.com/TheAbider/RackStack/master/docs/Antivirus-Detections.md).
8. SmartScreen y certificados EV: [Microsoft Learn, SmartScreen reputation](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation), [Code signing options](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options) y [Trusted Root Program (EV)](https://learn.microsoft.com/en-us/answers/questions/1846647/program-requirements-microsoft-trusted-root-progra).
9. Azure Artifact Signing, requisitos por país: [Quickstart](https://learn.microsoft.com/azure/artifact-signing/quickstart), [FAQ](https://learn.microsoft.com/en-us/azure/artifact-signing/faq) y [DevClass, 2026-01-14](https://www.devclass.com/security/2026/01/14/code-signing-windows-apps-may-be-easier-and-more-secure-with-new-azure-artifact-service/4079554).
10. Inno Setup en GitHub Actions (no dar por hecho que viene en el runner): [actions/runner-images #11644](https://github.fontlos.workers.dev/actions/runner-images/issues/11644) y [Inno Setup 7](https://jrsoftware.org/files/is7-whatsnew.htm).
11. Smart App Control: [Microsoft, preguntas frecuentes](https://support.microsoft.com/windows/smart-app-control-faq-285ea03d-fa88-4d56-882e-6698afdb7003).
12. Prisma 7, `env()` lanza un error si falta la variable y `generate` falla igual: [Prisma Config reference](https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference).
13. Prisma 7.2.0 (`generate` sin URL, salvo con `env()`): [Announcing Prisma ORM 7.2.0](https://www.prisma.io/blog/announcing-prisma-orm-7-2-0).

---

## 16. Revisión de seguridad (2026-12-18): "aprobado con cambios"

Todos los hallazgos quedaron incorporados en el cuerpo del ADR (no como anexo). Esta tabla dice dónde.

| Hallazgo | Nivel | Qué pedía (resumen) | Dónde quedó resuelto |
|---|---|---|---|
| A1 | Alto | Ventana de recuperación: SSPI con `pg_ident.conf` solo para la cuenta que instala, `trust` de respaldo; detener `kiosco-api`; reinicio (no recarga) al cerrar; comprobar que entrar sin clave falla; sin superusuarios/roles nuevos, `postgresql.auto.conf` sin cambios, base `postgres` sin extensiones/funciones nuevas; aviso por corte de luz. | 8.2 (pasos 1 a 11, ventana de riesgo, corte de luz; suma PostgreSQL en inicio Manual durante la ventana), 6.6 `postgres.hba` y `verify.postgres`, 10 RI-3, 12.1 y 12.3, ADR 006 2.2 |
| A2 | Alto | `C:\kiosco` sin `state.json` nuestro = no confiable; `app` por hash del árbol o re-extraída; ACL desde cero (`/inheritance:r` + `/grant:r` no borra entradas explícitas); `installer`, `staging`, `backup`, `logs`; rechazar enlaces. | 5.1.2, 5.3, 5.5 (hash del árbol), 6.3 `preflight.root`, 6.6 `app.package`, 11 error 2, 10 RI-11, 12.1 y 12.3, ADR 006 3.3 |
| A3 | Alto | Paso 0: estado de Smart App Control y modo de lenguaje; corregir 9.2, 9.4 y P-1 (el certificado no resuelve Smart App Control; WinSW y `age` también se pueden bloquear). | 6.3 `preflight.sac`, 9.1, 9.2, 9.4, 14 P-1, 10 RI-6, 12.1 y 12.3, ADR 006 §10 |
| M1 | Medio | Clave de un solo uso de EDB: 32 caracteres criptográficos, en el redactor, reemplazo como primera acción tras verificar `pg_hba` solo local; corte → recuperación; borrar registros de EDB; excepción en ADR 006. | 8.1, 5.4, 6.3 `preflight.pending`, 7.2, 10 RI-4, 12, ADR 006 2.1 |
| M2 | Medio | `psql` siempre con `-X` y `-v ON_ERROR_STOP=1`; frenar con `pg_stat_statements`, `auto_explain` o `pgaudit`. | 5.4, 7.2, 7.3, 6.6 `postgres.detect`/`postgres.inspect`, 8.2 paso 1, 8.3 |
| M3 | Medio | PostgreSQL preinstalado: `SHOW hba_file`/`config_file`, `include`, todo `postgresql.auto.conf`, roles con login inesperados (sobre todo superusuarios). | 8.3, 6.6 `postgres.detect`/`postgres.inspect`, 12.3 |
| M4 | Medio | `PSModulePath` restringido, cmdlets con prefijo de módulo, copia a `C:\kiosco\installer\run\` verificada contra hashes embebidos, scripts llamados desde esa copia, Inno >= 6.4, `{tmp}` y DLL plantada en la VM. | 5.1, 5.1.1, 6.3 `preflight.copyrun`, 7.1 regla 7, 12.1 y 12.3 |
| M5 | Medio | Prohibir `Invoke-Expression`, `[scriptblock]::Create`, `Add-Type` (regla en CI); revisar `EnableScriptBlockInvocationLogging`; job con registro de bloques de script prendido buscando claves en 4103/4104/4688, `npm-cache\_logs` y registro de PostgreSQL. | 7.1 regla 6, 6.3 `preflight.logging`, 12.1 (Lint), 12.2 |
| M6 | Medio | SHA-256 también por canal aparte; verificación en dos pasos en GitHub, etiquetas protegidas, environment protegido, *actions* fijadas por SHA. | 9.3 puntos 2 y 3, 9.4, 14 P-2, plan Etapa 9 (tarea del Orquestador con el dueño) |
| B1 | Bajo | `update-db.ps1` pone `MIGRATION_DATABASE_URL` en `$env:` de la sesión; alinear con 7.2. Mencionar volcados de memoria (WER `LocalDumps`). | 11 (fila B1), 7.2, 6.6 `db.migrate`, 6.3 `preflight.wer`, 10 RI-12 |
| B2 | Bajo | SCRAM con la clave como `byte[]` y `Array.Clear`. | 7.3, 6.4, 12.1 |
| B3 | Bajo | Error 2 con `SetAccessControl` de .NET; comando de recuperación de la guía 06 con comillas. | 5.1.2, 11 error 2 |
| B4 | Bajo | `Invoke-NativeCommand`: comillas correctas en .NET 4.8, sin `StandardInputEncoding` (acentos por stdin), lectura asíncrona. | 7.2, 11 error 7, 6.6 `db.owner`, 12.1 |
| B5 | Bajo | El workflow de release comprueba que el `.exe` de entrega rechaza el archivo de respuestas de prueba. | 9.3 punto 5, 12.2 |
| B6 | Bajo | `npm ci` como administrador. | Resuelto por P-3 (5.5): la PC no corre `npm ci`. |
| B7 | Bajo | Ampliar `verify.nosecrets` a `%TEMP%`, registros de npm y de PostgreSQL y eventos 4103/4104. | 6.6 `verify.nosecrets` |
| ADR 006 | — | 2.2 "nunca `trust`" con la excepción de recuperación; 2.3 verificador SCRAM por stdin; excepción de la clave de un solo uso; tabla 3.3 con `C:\kiosco\installer` y ACL desde cero; sección 10 con filas nuevas; y lo que ya listaba la sección 11 de este ADR (§1 WinSW/`age`, §3.2, §8, alternativas). | ADR 006, cambio del 2026-12-18 (ver su encabezado) |
