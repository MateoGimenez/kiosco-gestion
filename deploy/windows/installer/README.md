# Instalador del kiosco: motor (ADR 009)

Motor en Windows PowerShell 5.1, asistente de consola en castellano rioplatense. Lo lanza el .exe de Inno Setup
(`kiosco-setup.iss`). El contrato con el empaquetado está en `PACKAGING.md`; esto describe el motor.

## Estructura

| Ruta | Qué es |
|---|---|
| `Start-KioscoSetup.ps1` | Punto de entrada. Parámetros: `-SourceDir`, `-PayloadHashesSha256`, `-AnswerFile` (solo pruebas), `-Plan install`, `-RecoveryMode sspi\|trust`. |
| `KioscoSetup\KioscoSetup.psm1` | Módulo. Reusa `deploy\windows\lib\KioscoCommon.psm1` (no se duplica nada). |
| `KioscoSetup\Engine\` | Motor: pasos Test/Apply/Verify, estado, registro, claves, SCRAM, hashes, PostgreSQL, interfaz. |
| `KioscoSetup\Steps\` | Los pasos de las guías 01 a 08 (`preflight`, `windows`, `postgres`, `node/app`, `db`, `service`, `backup`, `verify`). |
| `KioscoSetup\Plans\install.psd1` | Lista ordenada de pasos. `update` (guía 09) queda reservado: `Plans\update.psd1`. |
| `tests\` | Pester 5 (`Invoke-Pester deploy/windows/installer/tests`). `tests\fixtures\answers.test.json`: respuestas de prueba SIN claves. |

## Contrato con el empaquetado

- **Payload**: se extrae a `{tmp}\payload`; su raíz es la carpeta de `Start-KioscoSetup.ps1`. Lleva `KioscoSetup\`, `deploy\windows\...`
  (scripts, `lib\`, `sql\`, `kiosco-api.xml`), `artifacts.json`, `app-tree-hashes.json`, `build-info.json` y `payload-hashes.json`.
- **`payload-hashes.json`** y **`app-tree-hashes.json`**: `{ "formatVersion": 1, "files": { "ruta/con/barras": "SHA256 EN MAYÚSCULAS" } }`.
  El motor compara sin distinguir mayúsculas. El SHA-256 de `payload-hashes.json` llega por `-PayloadHashesSha256` (segunda barrera).
- **Copia verificada (M4)**: el paso `preflight.copyrun` copia TODO el payload a `C:\kiosco\installer\run\` y verifica cada archivo de la
  copia contra la lista (ni de más ni de menos). Después el motor recarga el módulo desde `run\` y sigue desde ahí.
- **`artifacts.json`**: manifiesto `{ formatVersion: 1, artifacts: [ { id, version, fileName, url, sha256, authenticodeSubject?, treeHashes? } ] }`
  con los ids `postgresql`, `node`, `winsw`, `age`, `app`. El motor falla si falta un SHA-256.
- **`artefactos\`** (modo sin internet): junto al .exe (`-SourceDir`). Si el archivo está ahí se usa; si no, se baja. En los dos casos se
  copia a una carpeta de trabajo y el SHA-256 (y la firma, si el manifiesto la trae) se comprueba sobre la copia.
- **Paquete del código (P-3)**: ZIP precompilado `kiosco-app-v<versión>-win-x64.zip`; el motor lo extrae a `C:\kiosco\app.nuevo`, verifica el
  hash de cada archivo contra `app-tree-hashes.json` con .NET (excluye `.env`) y recién entonces lo renombra a `app`.
- **`build-info.json`**: `flavor` = `delivery` | `test`. Con `delivery` y `-AnswerFile` el motor sale con código **20** antes de tocar nada
  (B5). Sin `build-info.json` se trata como `delivery`.
- **Códigos de salida**: 0 bien o para reanudar; 1 un paso falló; 20 respuestas rechazadas; 21 payload distinto del compilado en el .exe;
  22 entorno inseguro/cancelado; 23 payload incompleto.

## Modo de pruebas (solo flavor `test`)

`-AnswerFile` es un JSON con respuestas a las preguntas (clave de pregunta -> valor; los sí/no son `true`/`false`). **Nunca lleva claves**:
las claves de prueba se leen de variables de entorno `KIOSCO_TEST_SECRET_<PREGUNTA>` (por ejemplo `KIOSCO_TEST_SECRET_POSTGRES`, `..._OWNER`,
`..._KIOSCO_APP`). El instalador de entrega no tiene esta puerta.

## Estado, registro y secretos

- `C:\kiosco\installer\state.json` (permisos: Administradores y SYSTEM) guarda pasos, elecciones y marcas; nunca claves. Se escribe de forma
  atómica y `Assert-StateHasNoSecret` frena si algo parece un secreto.
- Registro `C:\kiosco\installer\logs\instalacion-*.log`: se abre con CreateNew, rechaza enlaces y pasa todo por `Protect-LogText`.
- Claves: `Read-Host -AsSecureString`, bytes UTF-8 que se ponen en cero, el instalador nunca propone claves. Las de PostgreSQL se entregan
  como verificador SCRAM-SHA-256 calculado en el cliente (`ALTER ROLE` por entrada estándar, con `log_statement` apagado en la sesión).
  Única excepción: la clave de un solo uso de EDB (M1), que se cambia al terminar.

## Probar en VM (no se puede probar en la PC de desarrollo)

Instalación silenciosa de EDB y la clave de un solo uso; recuperación de la clave de postgres (SSPI con `pg_ident` y el caso del nombre
`usuario@EQUIPO`; `trust` como alternativa); `age-keygen -pq` y la prueba 0 con el pendrive; WinSW, permisos y firewall reales;
región/zona horaria/Fast Startup/suspensión; Smart App Control; el .exe con ISCC; reanudar tras cortar la luz en cada paso;
`verify.nosecrets` contra los archivos y eventos reales.
