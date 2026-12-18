# 00. Antes de correr el instalador

Para: quien instala, con el dueño presente para las claves. Esta guía explica qué bajar, cómo comprobar que el archivo es el correcto, cómo llevarlo a la PC del kiosco y qué hacer con los avisos de Windows que pueden aparecer.

> [!NOTE]
> **Camino principal:** el instalador (`.exe`). Las guías 01 a 08 quedan como **respaldo** ("a mano"), por si el instalador no sirve. Esta guía va **antes** de todo lo demás.

## Qué archivos se necesitan

Cada versión se publica en la página **Releases** del repositorio del proyecto en GitHub. La dirección exacta la pasa el desarrollador (**a confirmar**). Cada versión trae tres archivos:

| Archivo | Para qué sirve |
|---|---|
| `kiosco-instalador-vX.Y.Z.exe` | El instalador. Es lo que se corre en la PC del kiosco. |
| `kiosco-app-vX.Y.Z-win-x64.zip` | El código del sistema **ya compilado**. Con esto no hace falta compilar nada en la PC. |
| `SHA256SUMS.txt` | La lista de huellas (SHA-256) de los dos archivos anteriores. |

`X.Y.Z` es el número de versión. En los ejemplos de esta guía usamos `1.2.0`: fijate siempre en la versión que indicó el desarrollador.

## Paso 1: bajar los archivos

1. Entrá a la página **Releases** del repositorio con tu cuenta de GitHub y abrí la versión que indicó el desarrollador.
2. Descargá los tres archivos.
3. Guardalos en una carpeta nueva dentro de tu carpeta **Descargas** (por ejemplo, `Descargas\kiosco-v1.2.0`). No los dejes en una carpeta nueva dentro de `C:\`.

## Paso 2: comparar la huella (SHA-256)

La huella es como el DNI del archivo: si cambia aunque sea un byte, la huella cambia. Hay que comparar **dos** huellas del `.exe`:

- **La publicada:** la de `SHA256SUMS.txt` en el Release de GitHub.
- **La del canal aparte:** la que te manda el desarrollador por otro medio (por ejemplo, un mensaje al celular). Este canal es el que protege si alguien cambió el archivo en GitHub.

Las dos tienen que ser **iguales** a la huella que calcula tu PC.

### Calcular la huella en la PC

En PowerShell (no hace falta ser administrador), parado en la carpeta donde bajaste los archivos:

```powershell
Get-FileHash -Algorithm SHA256 .\kiosco-instalador-v1.2.0.exe
```

La salida muestra una columna `Hash` con 64 caracteres (la huella de tu archivo). Es el valor que hay que comparar.

Para ver la huella publicada:

```powershell
Get-Content .\SHA256SUMS.txt
```

Cada línea tiene la forma `<huella>  <nombre del archivo>`. Buscá la línea que dice `kiosco-instalador-v1.2.0.exe`. `Get-FileHash` muestra las letras en mayúsculas y el archivo de sumas en minúsculas: son lo mismo.

### Comparar con el celular (canal aparte)

1. Del mensaje que te mandó el desarrollador, copiá o leé los 64 caracteres de la huella.
2. Abrí la página de Releases **desde el celular** y leé la huella publicada de `SHA256SUMS.txt`.
3. Comparalas con la que mostró `Get-FileHash` en la PC.

Conviene comparar de a bloques de 8 caracteres. No compares contra el mismo archivo que bajaste en esa PC: la huella que vale es la que viene de otro dispositivo.

### Qué hacer con el resultado

| Resultado | Qué hacer |
|---|---|
| Las tres huellas coinciden | Seguí con el paso 3. |
| No coincide alguna | **No lo ejecutes.** Borralo y avisale al desarrollador. |

Hacé lo mismo con el `.zip`: su huella también está en `SHA256SUMS.txt`.

## Paso 3: llevarlo a la PC del kiosco (pendrive)

1. Copiá a un pendrive el `.exe`, el `.zip` y `SHA256SUMS.txt`. Van juntos.
2. Usá un pendrive **distinto** del de la clave de las copias (ese se usa después, en la guía 07, con el dueño presente).
3. En la PC del kiosco, copiá los archivos a la carpeta **Descargas del administrador** (no a una carpeta nueva en `C:\`).
4. **Volvé a calcular la huella del `.exe` en la PC del kiosco** y compará con la misma de antes. El pendrive también puede fallar o alterar un archivo, y lo que se verifica tiene que ser lo que se instala.

> [!NOTE]
> Si la PC del kiosco tiene internet, el instalador puede bajar el `.zip` solo. Igual conviene llevarlo en el pendrive, así la instalación no depende de la red.

## Modo sin internet: la carpeta `artefactos\`

Si la PC no tiene internet (o se corta a mitad), el instalador usa los archivos de una carpeta llamada **`artefactos\`**, que va **junto al `.exe`**:

```text
Descargas\kiosco-v1.2.0\
  kiosco-instalador-v1.2.0.exe
  SHA256SUMS.txt
  artefactos\
    kiosco-app-v1.2.0-win-x64.zip
    postgresql-16.16-4-windows-x64.exe
    node-v24.24.0-x64.msi
    WinSW.NET461.exe
    age-v1.3.2-windows-amd64.zip
```

- Los instaladores de PostgreSQL, Node, WinSW y `age` **no** se publican en el Release. El desarrollador arma la carpeta con el script `deploy\windows\installer\build\Get-KioscoArtifacts.ps1`, en una PC con internet, y te la entrega lista.
- Cada archivo de la carpeta se verifica igual que los descargados: si uno no coincide con su huella, el instalador se detiene.
- Si falta un archivo y no hay internet, el instalador no puede seguir y lo dice en pantalla. **(a confirmar en la prueba en VM)**.

## Avisos de Windows

### SmartScreen: "Windows protegió su PC"

- **Qué ves:** una ventana que dice "Windows protegió su PC" o que SmartScreen impidió iniciar una aplicación no reconocida.
- **Por qué pasa:** el `.exe` es nuevo y todavía no tiene "reputación", y no está firmado (decisión P-1: sin firma, con huella publicada).
- **Qué hacer:**
  1. Primero, comparar la huella (paso 2). Si no coincide, **no lo ejecutes**.
  2. Si coincide: tocá **Más información** y después **Ejecutar de todas formas**.
- Si el archivo se copió desde el pendrive, SmartScreen normalmente no aparece, porque el pendrive no le pone la marca de "descargado de internet". **(a confirmar en la prueba en VM)**.

### Control de cuentas (UAC): "Editor: desconocido"

Es esperable, porque el archivo no está firmado. Seguí solo si la huella coincide.

### Smart App Control

Smart App Control es una protección de Windows 11 que bloquea programas que Microsoft no reconoce.

- **Qué pasa con el instalador:** el primer paso de control, **"Smart App Control y modo de lenguaje"** (`preflight.sac`), se fija si Smart App Control está **activado** o en **evaluación**. Si está así, el instalador se **detiene** en ese paso y no sigue.
- **No hay excepción para un archivo.** Un certificado de firma tampoco lo resolvería, porque un certificado nuevo tampoco tiene reputación.
- **Además,** WinSW y `age` (los programas que usa el servicio y las copias) tampoco están firmados. Aunque el instalador pasara, Smart App Control podría bloquearlos después, y el servicio o las copias dejarían de funcionar.
- **Quién decide:** apagarlo afecta a **toda la PC**, así que lo decide el **dueño del kiosco**.

Qué hacer:

- **Si el dueño no quiere apagarlo:** no se instala. Avisale al desarrollador.
- **Si lo apaga:** **no lo vuelvas a prender.** Si se vuelve a prender, Windows puede bloquear WinSW y `age`, y el servicio y las copias dejarían de andar. Además, una vez apagado, Windows no lo vuelve a encender solo; para volver a prenderlo hace falta reinstalar Windows. **(a confirmar en la prueba en VM)**.
- Se apaga en: Configuración > Privacidad y seguridad > Seguridad de Windows > Control de aplicaciones y navegador > Configuración de Smart App Control. **(comprobar en la PC: los nombres cambian según la versión de Windows)**.

### Modo de lenguaje restringido

- **Qué ves:** el instalador se detiene y dice que PowerShell está en modo de lenguaje restringido.
- **Por qué pasa:** hay una política de control de aplicaciones de la PC (WDAC o AppLocker).
- **Qué hacer:** no intentes esquivarla. Avisale al desarrollador.

## Qué hacer con cada aviso o parada

| Paso o aviso | Qué significa | Qué hacer |
|---|---|---|
| "Windows protegió su PC" | SmartScreen | Ver arriba: primero la huella. |
| "Editor: desconocido" | El `.exe` no tiene firma | Seguir solo si la huella coincide. |
| Se detiene en `preflight.sac` | Smart App Control activo o en evaluación | Decide el dueño (ver arriba). |
| "Modo de lenguaje restringido" | Política de control de aplicaciones | Avisar al desarrollador. |
| Se detiene en `preflight.admin` | El `.exe` no corre como administrador o Windows no es de 64 bits | Abrirlo con la cuenta de administrador. |
| Aviso en `preflight.logging` | La transcripción o el registro de PowerShell están activados por una política | Seguir lo que indica el mensaje. Si no está claro, avisar al desarrollador. |
| Aviso en `preflight.wer` | Volcados de memoria de Windows configurados | Solo avisa: seguir. El instalador lo registra. |
| Aviso en `preflight.reboot` | Hay un reinicio pendiente de Windows Update | Reiniciar, y volver a correr el `.exe`: sigue desde donde quedó. |
| Se detiene en `postgres.detect` | Hay PostgreSQL de otra versión mayor (no 16) | Avisar al desarrollador. No se toca nada. |
| Se detiene en `postgres.inspect` | Hay otras bases, roles con login ajenos o un superusuario extra | Avisar al desarrollador. Nada se borra sin una persona. |
| Se detiene en `node.install` | Hay una versión mayor de Node distinta de 24 | Avisar al desarrollador. |
| Se detiene en `windows.dailyuser` | El usuario del mostrador que elegiste es administrador | Lo decide el dueño. El instalador no lo saca de Administradores sin preguntar. |
| `postgres.superpassword` no entra | No se conoce la clave de `postgres` | Ver "Recuperar la clave de postgres" en la guía 02. |
| Antivirus borra o pone en cuarentena el `.exe` o un archivo | Detección del antivirus | No restaurarlo ni hacer excepciones. Avisar al desarrollador con el nombre de la detección. |
| Se detiene en `verify.nosecrets` | Apareció una clave escrita en un archivo o registro | **Aviso grave.** No uses la PC para el kiosco. Avisar al desarrollador. |

### Códigos de salida del instalador

| Código | Significa | Qué hacer |
|---|---|---|
| 0 | Terminó bien, o quedó para retomar | Nada. Si quedó algo pendiente, volver a correrlo. |
| 1 | Un paso falló | Leer el mensaje (dice qué pasó, qué hacer y en qué guía está el detalle). Arreglarlo y volver a correr. |
| 20 | Se rechazó un archivo de respuestas de prueba | No debería aparecer con una versión de entrega. Si aparece, avisar al desarrollador. |
| 21 | Los archivos internos no son los que se compilaron en el `.exe` | No instalar. Volver a bajar el `.exe` y comparar la huella. Avisar. |
| 22 | El entorno de PowerShell no es seguro, o se canceló | Revisar Smart App Control y modo de lenguaje, o retomar. |
| 23 | Falta un archivo del instalador | Volver a bajar el `.exe` y el `.zip` y comparar las huellas. |

## Cortar y retomar

- **Para cortar:** cerrá la ventana o apagá la PC. El progreso queda guardado en `C:\kiosco\installer\state.json`, **sin claves**.
- **Para retomar:** volvé a correr el mismo `.exe`. Antes lo verifica de nuevo. La pantalla muestra lo hecho (`[ok]`) y lo pendiente (`[..]`).
- Un paso que quedó a mitad se vuelve a hacer entero: los pasos se pueden repetir sin problema.
- **Las claves se vuelven a pedir** cuando hacen falta. El instalador nunca las guarda para ahorrarte el paso.

### Si se corta la luz durante la recuperación de la clave de postgres

Si estabas recuperando la clave de `postgres` (guía 02) y se corta la luz o se cierra la ventana:

> [!WARNING]
> **Antes de usar la PC, volvé a correr el instalador.** Mientras la recuperación estaba abierta, PostgreSQL quedó con inicio **Manual** y no arranca solo. El instalador cierra la ventana de recuperación y devuelve la configuración. Si no lo corrés, el sistema no funciona.

## Qué tener preparado

- [ ] PC con Windows 10 u 11 de 64 bits, con 8 GB de memoria, actualizada y **sin reinicio pendiente**.
- [ ] Sesión de **administrador** de Windows.
- [ ] Los archivos verificados (paso 2) y, si no hay internet, la carpeta `artefactos\`.
- [ ] Revisado Smart App Control (ver arriba). Si está activo, la decisión la tiene el dueño.
- [ ] Las claves **anotadas en la caja fuerte del dueño**, no en un archivo (ver abajo).
- [ ] El dueño presente, con el **pendrive de la clave** de las copias (guía 07).
- [ ] La [lista de datos del cliente](13-datos-del-cliente.md) completa.

### Claves que se van a pedir

El instalador no propone claves al azar: las escribís vos, y en algunos casos dos veces.

| Clave | Reglas | Nota |
|---|---|---|
| `postgres` (superusuario de la base) | Solo letras y números, 20 caracteres o más, distinta de las otras tres. | Si PostgreSQL ya estaba instalado, es la que tenga. |
| `kiosco_owner`, `kiosco_app` y `kiosco_backup` | Solo letras y números, 20 caracteres o más, las tres distintas entre sí. | Se usan en el `.env` (`kiosco_app` y `kiosco_backup`) y para migrar (`kiosco_owner`). |
| Dueño del sistema | Las mismas reglas que la aplicación pide para la contraseña. | Es la que entra al sistema. |
| Usuario del mostrador (`mostrador`) | La elige el dueño en el momento. **No vence.** | Decisión del dueño. Si el usuario ya existía, qué pasa con su clave **a confirmar en la prueba en VM**. |
| Clave de las copias | No es una clave que se tipee: se genera en el pendrive (guía 07). | Copia 1 en pendrive, copia 2 en papel o en otro pendrive. |

> [!WARNING]
> Las claves **nunca** van a un archivo, a una nota ni al repositorio. Se guardan solo en la caja fuerte o en el gestor de contraseñas del dueño.

## El registro (log) de la instalación

- Cada corrida genera un archivo en `C:\kiosco\installer\logs\`, con el nombre `instalacion-AAAAMMDD-HHMMSS.log`.
- Sólo lo pueden leer los administradores.
- **No tiene claves.** Si algo falla, mandale el archivo al desarrollador (no una captura de pantalla con datos).

## Siguiente

Con todo listo, seguí con el instalador: su resumen de pasos está en el [README de instalación](README.md).
