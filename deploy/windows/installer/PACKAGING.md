# Empaquetado y publicación del instalador: contrato con el motor

Qué es este documento: lo que el ADR 009 no fija y que el empaquetado (`build/`, `kiosco-setup.iss`, `release.yml`) y el motor
(`Start-KioscoSetup.ps1`, `KioscoSetup/`) tienen que respetar los dos. Si el motor necesita cambiar algo de acá, se cambia acá
primero.

## 1. Qué hay en cada lugar

| Archivo | Para qué |
|---|---|
| `artifacts.json` | Plantilla del manifiesto (PostgreSQL, Node, WinSW, `age` con versión, URL, SHA-256 y firmante; el paquete del código como plantilla). Build-Installer lo completa y lo mete en el payload. |
| `build/PackagingCommon.psm1` | SHA-256, ZIP determinista, escritura de manifiestos. |
| `build/Build-AppPackage.ps1` | CI: `npm ci` (con scripts), `npm run build`, ZIP del código, `app-tree-hashes.json`, `app-package-info.json`. |
| `build/Build-Installer.ps1` | CI: arma el payload, `payload-hashes.json`, compila con ISCC. |
| `build/Get-KioscoArtifacts.ps1` | Preparar `artefactos\` (modo sin internet) y verificar artefactos; también sirve en CI. |
| `kiosco-setup.iss` | Inno Setup (envoltorio fino). |
| `../../../.github/workflows/release.yml` | Publicación. `ci.yml` suma un job `windows-scripts` (Pester en cada push). |

## 2. Contenido del payload (lo que el .exe extrae)

El .exe lo extrae a **`{tmp}\payload`** (no a `{tmp}` suelto: `{tmp}` tiene archivos propios de Inno y la comparación de
"ni de más ni de menos" de 5.1.1 tiene que ser sobre una carpeta solo nuestra). La raíz del payload es la carpeta donde está
`Start-KioscoSetup.ps1` (`$PSScriptRoot`).

```text
Start-KioscoSetup.ps1                 punto de entrada (de deploy\windows\installer)
KioscoSetup\...                       el motor: TODO lo que haya en deploy\windows\installer menos build\, tests\, *.iss, *.md y artifacts.json
deploy\windows\*.ps1, kiosco-api.xml  los scripts de deploy\windows (solo .ps1 y .xml de esa carpeta)
deploy\windows\lib\...                KioscoCommon.psm1
deploy\windows\sql\...                setup-database.sql
artifacts.json                        manifiesto COMPLETO (con el SHA-256 y la URL del paquete del código)
app-tree-hashes.json                  hash de cada archivo del paquete del código
build-info.json                       { formatVersion, version, commit, flavor, sourceDateEpoch }
payload-hashes.json                   hash de CADA archivo anterior (menos él mismo)
```

- Las rutas de `payload-hashes.json` y de `app-tree-hashes.json` van con **`/`** y en el orden ordinal; los hashes en **MAYÚSCULAS**
  (como `Get-FileHash`). Hay que comparar sin distinguir mayúsculas.
- Formato de los dos: `{ "formatVersion": 1, "version": "...", ["flavor": "..."], "files": { "ruta/relativa": "HASH", ... } }`,
  UTF-8 sin BOM. `app-tree-hashes.json` no lleva `flavor`.
- El motor copia **todo el payload** a `C:\kiosco\installer\run\` con la misma estructura y verifica contra `payload-hashes.json`
  (que también se copia; no se hashea a sí mismo). Los scripts de `deploy\windows` se llaman como
  `run\deploy\windows\<script>`; `psql -f run\deploy\windows\sql\setup-database.sql`.
- Todo archivo que agregue el motor dentro de `deploy\windows\installer\` (fuera de `build\`, `tests\`, `*.md`, `*.iss`,
  `artifacts.json`) viaja solo. Si agrega algo nuevo en otro lugar del repositorio, hay que sumarlo a `Build-Installer.ps1`.

## 3. Cómo llama el .exe al motor

```text
{sys}\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass
  -File "{tmp}\payload\Start-KioscoSetup.ps1"
  -SourceDir "<carpeta del .exe>\."
  -PayloadHashesSha256 <SHA-256 de payload-hashes.json, 64 hex>
  [-AnswerFile "<ruta>"]                      solo si el .exe recibió /AnswerFile=<ruta>
```

`Start-KioscoSetup.ps1` tiene que declarar estos tres parámetros (`-SourceDir`, `-PayloadHashesSha256` y `-AnswerFile`).

- **`-SourceDir`**: carpeta donde está el .exe (termina en `\.`; normalizar con `[IO.Path]::GetFullPath`). Ahí se busca
  `artefactos\` (modo sin internet, ADR 5.5).
- **`-PayloadHashesSha256`**: el SHA-256 de `payload-hashes.json` que quedó **compilado dentro del .exe**. El motor lo compara con
  el de su propio `payload-hashes.json` antes de confiar en él. (Inno ya verificó `Start-KioscoSetup.ps1` y `payload-hashes.json`
  antes de lanzar; esto es la segunda barrera y deja el valor disponible para la copia a `run\`.)
- **Carpeta de trabajo** del proceso: `System32`. Directorio del .exe: no se usa para nada que no sea `artefactos\`.
- **Código de salida del motor**: 0 = terminó bien (o quedó para reanudar sin error); distinto de 0 = el .exe termina con error.
  Códigos fijados: **20 = archivo de respuestas rechazado** (ver 5). El resto los define el motor.
- La consola es de PowerShell (ventana visible; el .exe lo lanza con `SW_SHOW`).

## 4. Artefactos (`artifacts.json`)

Campos por artefacto: `id`, `version`, `fileName`, `url`, `sha256` (64 hex en MAYÚSCULAS), `hashSource`, `authenticodeSubject`
(texto exacto de `SignerCertificate.Subject`, o `null` si no tiene firma) y, solo para `app`, `treeHashes`. Más el bloque
`release` con `version` y `commit`. Ids: `postgresql`, `node`, `winsw`, `age`, `app`.

| id | fileName | Notas |
|---|---|---|
| `postgresql` | `postgresql-16.16-4-windows-x64.exe` | Build `-4` = el que lista la página de EDB hoy. Firma `EnterpriseDB Corporation` (comprobada). |
| `node` | `node-v24.24.0-x64.msi` | Firma `OpenJS Foundation` (comprobada). |
| `winsw` | `WinSW.NET461.exe` | Sin firma. SHA-256 igual al de `install-service.ps1`. |
| `age` | `age-v1.3.2-windows-amd64.zip` | Sin firma. SHA-256 igual al de `install-service.ps1`. |
| `app` | `kiosco-app-v<versión>-win-x64.zip` | `sha256` y `url` (GitHub Releases, `v<versión>`) los completa CI. |

- Cuando CI completa `app`, `version` es la de la etiqueta sin la `v`; tiene que ser igual al `version` del `package.json` de la raíz
  (Build-AppPackage lo exige) y el motor lo compara con el `package.json` de `C:\kiosco\app` (ADR 5.5/5.6).
- Si hay que cambiar una versión de un tercero: se cambia `artifacts.json` (versión, URL, `fileName`, SHA-256 y `hashSource`), lo
  aprueba `seguridad` (ADR 5.5) y hay que mantener iguales WinSW y `age` en `install-service.ps1` (un test de Pester lo comprueba).
- Verificado el 2026-12-18: los SHA-256 de PostgreSQL (archivo `.sha256` de EDB más descarga completa), Node (`SHASUMS256.txt` con
  firma GPG válida de la clave `5BE8A3F6C8A5C01D106C0AD820B1A390B168D356` de `nodejs/release-keys`, más descarga) y `age`/WinSW (descarga
  igual a lo fijado) coinciden. Falta, antes de entregar, la segunda descarga desde otra red de WinSW (no publica suma).

## 5. Prueba B5 (el .exe de entrega rechaza el archivo de respuestas de prueba)

Lo que **espera el workflow** (`release.yml`, paso "Prueba B5") del motor. **TODO(motor):** hasta que existan estos puntos, el paso
FALLA a propósito y no se puede publicar.

1. Existe `deploy/windows/installer/tests/fixtures/answers.test.json` (el archivo de respuestas de prueba de ADR 12.2; el nombre
   y la ruta los elige el motor, pero si cambian hay que cambiarlos en `release.yml`).
2. El workflow corre el .exe de **entrega** así:
   `kiosco-instalador-vX.Y.Z.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=<log> /AnswerFile=<ruta absoluta>`.
3. El motor, al ver `-AnswerFile` y `build-info.json` con `"flavor": "delivery"`, **termina con código 20 sin crear ni cambiar nada**
   (ni `C:\kiosco`, ni el registro, ni el estado) y **antes de cualquier otra cosa**. Solo con `"flavor": "test"` acepta `-AnswerFile`.
   (El flavor `test` se arma con `Build-Installer.ps1 -Flavor test`; da `kiosco-instalador-test-vX.Y.Z.exe`, que **nunca** se publica.)
4. El workflow comprueba: el .exe termina con código distinto de 0, el registro de Inno (`/LOG`) tiene la línea
   `Codigo de salida del motor: 20` y `C:\kiosco` no existe (el runner arranca limpio).

El flavor lo fija el build, no un parámetro: el motor lo lee de `build-info.json` **ya verificado** (está en `payload-hashes.json`).

## 6. Decisiones de empaquetado que el motor tiene que conocer

- **Paquete del código**: ZIP con las rutas relativas a `C:\kiosco\app` (sin carpeta raíz). Lleva `package.json`, `package-lock.json`,
  `tsconfig.base.json`, `.env.example`, `.nvmrc`, `apps/api` (`dist`, `src` completo con `generated/`, `prisma`, `scripts`,
  `prisma.config.ts`, `package.json`, `tsconfig.json`, y `node_modules/ipaddr.js` anidado), `apps/web` (`package.json` y `dist`),
  `packages/shared` (`package.json`, `tsconfig.json`, `src`) y `node_modules` (producción de `@kiosco/api` más `tsx` y lo suyo,
  con los accesos directos de `node_modules\.bin`). **No** lleva `.env`, ni `deploy\`, ni `docs\`, ni tests.
- `node_modules\@kiosco\shared` va como **carpeta real** (no enlace). No existen `@kiosco/api` ni `@kiosco/web` en `node_modules`.
  Un enlace dentro del paquete se rechaza al armarlo (el árbol no tiene puntos de reanálisis).
- **`app-tree-hashes.json`** tiene todos los archivos del ZIP (incluido `node_modules`; unos 14.000 archivos, 1,7 MB de JSON). La
  verificación A2 recalcula el SHA-256 de cada uno; para no tardar, hacerlo con .NET (`SHA256.Create()`), no con `Get-FileHash` en
  un bucle. El `.env` no está en el árbol: se excluye de la comparación.
- Lo que escribe la API **dentro de `C:\kiosco\app`** al correr: `backend` tiene que confirmarlo (ADR 5.5). Si algo escribe ahí,
  se excluye esa ruta de la comparación o se mueve a `data\`.
- Comandos `npm run` de la PC: siempre `--ignore-scripts`. `npm.cmd` (Node 24 de `C:\Program Files\nodejs`) por ruta absoluta.
  Los comandos siguen siendo los de la raíz: `db:migrate:deploy`, `db:grants`, `db:seed:production`, `owner:reset`, `backup:now`,
  `backup:test-restore`. Probado en el paquete extraído: `npm run db:generate` y un script con `tsx` que importa `@kiosco/shared` y
  el cliente de Prisma funcionan; `db:migrate:deploy` llega hasta la conexión (sin base) sin pedir nada de la red.
- **Reproducibilidad**: el ZIP es idéntico byte a byte con las mismas entradas y la misma `SOURCE_DATE_EPOCH` (dos corridas locales dieron
  el mismo SHA-256). El `.exe` de Inno **no** es reproducible (lleva la hora de compilación); se publica el SHA-256 del `.exe` y el del
  ZIP, y el payload es determinista salvo `build-info.json` (que lleva el commit).
- **Inno Setup 6.7.4**, SHA-256 y firmante fijados en `release.yml`. Se eligió 6.7.4 y no la rama 7.x (>= 6.4 se cumple, pero 7.x
  cambia el instalador y no hay motivo para estrenarla en una pieza que corre como administrador).
- **Release**: tres archivos: `kiosco-instalador-vX.Y.Z.exe`, `kiosco-app-vX.Y.Z-win-x64.zip` y `SHA256SUMS.txt` (formato
  `sha256sum`, hash en minúsculas). El SHA-256 del `.exe` queda en el resumen del job y en las notas del Release; mandarlo por el
  canal aparte es manual (M6).

## 7. Sin probar (hay que probarlo en CI o en la VM)

- La compilación de `kiosco-setup.iss` con ISCC (Inno no está instalado en esta PC): sintaxis y funciones de Pascal Script
  (`GetSHA256OfFile`, `{param:AnswerFile|}`, `RaiseException` dentro de `CurStepChanged`), y el **código de salida del .exe** cuando el
  motor falla (se espera distinto de 0; la prueba B5 lo comprueba).
- `npm ci` con scripts, `schema-engine-windows.exe` y `npm run build` en `windows-latest`, y `npm ls` allí (acá `npm ls` sale con
  código 1 por el `overrides` de `effect`; el script lo tolera si no faltan dependencias).
- Permisos de `{tmp}`, DLL plantada y Smart App Control (ADR 12.3).
- `release.yml` completo (se valida con un tag de prueba en una rama o repositorio de prueba; el environment `release` tiene que existir).
