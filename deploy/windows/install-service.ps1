<#
  Instala la API del kiosco como servicio de Windows (ADR 006, secciones 3 y 8 paso 7).
  Hace, en este orden:
    1. Verifica el SHA-256 de WinSW y crea C:\kiosco SIN herencia de permisos; rechaza cualquier carpeta que sea un enlace
       (junction o enlace simbólico) antes de tocar permisos.
    2. Baja `age` 1.3.2 (cifrado de las copias) del release oficial, verifica su SHA-256 FIJO y deja age, age-inspect y
       age-keygen en C:\kiosco\tools\age (con Unblock-File).
    3. Instala el servicio con WinSW y lo pasa a la CUENTA DE SERVICIO VIRTUAL "NT SERVICE\kiosco-api": sin contraseña,
       sin usuario local que crear ni administrar y sin permiso de administrador. Se cambia ANTES de iniciarlo.
    4. Aplica los permisos con apply-permissions.ps1 (armados desde cero con .NET, sin herencia; cada ACL se vuelve a leer y se compara). Ese mismo
       script se vuelve a correr al actualizar la versión.
    5. Inicia el servicio.
  Se corre UNA vez, en una consola de PowerShell abierta COMO ADMINISTRADOR, con la versión ya instalada en C:\kiosco\app
  (npm ci y npm run build hechos, y el archivo .env creado). Para reinstalar el servicio, se puede volver a correr.
  Si quedó el usuario local "kiosco-svc" de una instalación anterior, ya no se usa: se puede borrar (Remove-LocalUser).

  Uso:
    powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 `
      -WinSwExe $env:USERPROFILE\Downloads\WinSW.NET461.exe
    (el SHA-256 de WinSW 2.12.0 va fijo en el script; -WinSwSha256 solo acepta ese mismo valor)
    (sin internet: agregar -AgeZip $env:USERPROFILE\Downloads\age-v1.3.2-windows-amd64.zip; se verifica igual)
#>
[CmdletBinding()]
param(
  # WinSW 2.12.0 (WinSW.NET461.exe) descargado de los releases oficiales.
  [Parameter(Mandatory = $true)][string]$WinSwExe,
  # SHA-256 esperado de WinSW.NET461.exe 2.12.0. Valor FIJO por defecto (igual que age). El proyecto WinSW NO publica una suma
  # de verificación ni firma el ejecutable: este valor sale de bajar el release oficial 2.12.0 y calcularlo (comparado con una
  # segunda descarga desde otra red). Si se pasa otro valor distinto del fijado, el script avisa y frena: para pasar a otra
  # versión se cambia el valor de acá (cambio revisado), no se acepta por parámetro.
  [string]$WinSwSha256 = 'B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F',
  # Zip de age ya descargado (opcional): si falta, se baja del release oficial. En los dos casos se verifica el SHA-256 fijo.
  [string]$AgeZip = '',
  [string]$KioskRoot = 'C:\kiosco',
  [string]$AppDir = 'C:\kiosco\app',
  [string]$DataDir = 'C:\kiosco\data',
  [string]$ToolsDir = 'C:\kiosco\tools\winsw',
  [string]$AgeDir = 'C:\kiosco\tools\age',
  [string]$BackupDir = 'C:\KioscoCopias',
  # Usuario de Windows con el que se trabaja todos los días y con el que corre Google Drive para escritorio (solo lee las copias).
  [string]$DailyUser = '',
  # Apaga el "Inicio rápido" de Windows (si no, al apagar la PC los servicios no se reinician: ADR 006 6.2 punto 3).
  [switch]$DisableFastStartup
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot 'lib\KioscoCommon.psm1') -Force -DisableNameChecking

# SHA-256 fijado de WinSW 2.12.0 (ver el comentario del parámetro -WinSwSha256: el proyecto no publica hash ni firma).
$WinSwPinnedSha256 = 'B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F'

# age 1.3.2 (ADR 006 6.7.2): versión y SHA-256 FIJOS. Para pasar a otra versión se cambian a mano (cambio revisado).
$AgeVersion = '1.3.2'
$AgeUrl = 'https://github.com/FiloSottile/age/releases/download/v1.3.2/age-v1.3.2-windows-amd64.zip'
# Este SHA-256 coincide con el "digest" que GitHub publica para este archivo en el release v1.3.2 de age (comprobado el
# 2026-12-18; ADR 006 §1 y §10).
$AgeZipSha256 = 'F48D8F8F9EBE903AB5027ED067652F2CC1DB94BC206976430133B905DCD8E8C7'
$AgeFiles = @('age.exe', 'age-inspect.exe', 'age-keygen.exe')

# Cuenta de servicio virtual: Windows la crea sola cuando el servicio existe; no tiene contraseña.
$ServiceName = 'kiosco-api'
$ServiceAccount = "NT SERVICE\$ServiceName"

# Los permisos viven en UN solo lugar (apply-permissions.ps1), el mismo que se usa al actualizar la versión.
$ApplyPermissions = Join-Path $PSScriptRoot 'apply-permissions.ps1'
$permArgs = @{ KioskRoot = $KioskRoot; AppDir = $AppDir; DataDir = $DataDir; ToolsDir = $ToolsDir; AgeDir = $AgeDir; BackupDir = $BackupDir; DailyUser = $DailyUser }

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Hay que correr este script como Administrador.'
  }
}

Assert-Admin

if ($WinSwSha256.ToUpper().Replace(' ', '') -ne $WinSwPinnedSha256) {
  throw "El SHA-256 de WinSW que se pasó no es el fijado en el script para la versión 2.12.0 ($WinSwPinnedSha256). No se instala."
}

# Las rutas relativas se resuelven ANTES de cambiar de carpeta (si no, apuntarían a otro lado).
$WinSwExe = (Resolve-Path -LiteralPath $WinSwExe).ProviderPath
if ($AgeZip -ne '') { $AgeZip = (Resolve-Path -LiteralPath $AgeZip).ProviderPath }

# No depender de la carpeta donde está parada la consola (error 2): se trabaja desde Windows y se vuelve al final.
Push-Location $env:SystemRoot
try {

  if (-not (Test-Path (Join-Path $AppDir 'apps\api\dist\server.mjs'))) {
    throw "No está la API compilada en $AppDir (falta apps\api\dist\server.mjs). Corré npm ci y npm run build primero."
  }
  if (-not (Test-Path (Join-Path $AppDir '.env'))) {
    throw "Falta el archivo $AppDir\.env (copiá .env.example y completalo)."
  }
  if (-not (Test-Path (Join-Path $AppDir 'apps\web\dist\index.html'))) {
    throw "Falta la pantalla compilada (apps\web\dist\index.html): la API no arranca sin ella."
  }

  # --- Carpetas: se crean sin herencia y sin enlaces; las herramientas quedan solo para administradores --------------------
  & $ApplyPermissions @permArgs -LockdownOnly

  # --- Copia de trabajo BLOQUEADA: primero se COPIA, después se verifica la copia y se usa SOLO la copia --------------------
  # (si se verificara el archivo original y recién después se copiara, un programa del usuario del mostrador podría
  # cambiarlo en el medio: una carpeta de descargas puede dejar escribir a "Usuarios autenticados"). La carpeta de trabajo vive dentro
  # de las herramientas, que ya son solo de Administradores y SYSTEM.
  $exe = Join-Path $ToolsDir 'kiosco-api.exe'
  $xml = Join-Path $ToolsDir 'kiosco-api.xml'
  $work = Join-Path $ToolsDir ('stage-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    # Comprobación: la carpeta de trabajo no puede dar permisos a nadie que no sea Administradores o SYSTEM.
    $allowedSids = @('S-1-5-32-544', 'S-1-5-18')
    foreach ($rule in (Get-Acl -Path $work).Access) {
      $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
      if ($allowedSids -notcontains $sid) {
        throw "La carpeta de trabajo $work da permisos a $($rule.IdentityReference): no es segura. No se instala."
      }
    }

    # --- WinSW ---------------------------------------------------------------------------------------------------------
    $stagedWinSw = Join-Path $work 'winsw.exe'
    Copy-Item -Path $WinSwExe -Destination $stagedWinSw
    $actual = (Get-FileHash -Algorithm SHA256 -Path $stagedWinSw).Hash
    if ($actual -ne $WinSwSha256.ToUpper().Replace(' ', '')) {
      throw 'El SHA-256 de WinSW no coincide con el esperado. No se instala.'
    }

    # --- age 1.3.2: SHA-256 fijo, Unblock-File y solo los tres programas que se usan -------------------------------------
    $zip = Join-Path $work 'age.zip'
    if ($AgeZip -eq '') {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -UseBasicParsing -Uri $AgeUrl -OutFile $zip
    } else {
      Copy-Item -Path $AgeZip -Destination $zip
    }
    $ageActual = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash
    if ($ageActual -ne $AgeZipSha256) {
      throw "El SHA-256 de age no coincide con el de la versión $AgeVersion. No se instala."
    }
    Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'x') -Force
    foreach ($file in $AgeFiles) {
      $src = Get-ChildItem -Path (Join-Path $work 'x') -Recurse -Filter $file | Select-Object -First 1
      if (-not $src) { throw "No está $file dentro del zip de age." }
      Copy-Item -Force $src.FullName (Join-Path $AgeDir $file)
      Unblock-File -Path (Join-Path $AgeDir $file)
    }

    # --- Programa del servicio: se reemplaza el anterior (si lo hay) por la copia ya verificada ------------------------------
    if (Test-Path $exe) {
      # Si el servicio no estaba instalado, WinSW devuelve un código distinto de 0: acá no importa (se reinstala enseguida).
      [void](Invoke-NativeCommand -FilePath $exe -ArgumentList @('stop'))
      [void](Invoke-NativeCommand -FilePath $exe -ArgumentList @('uninstall'))
    }
    Copy-Item -Force $stagedWinSw $exe
    Unblock-File -Path $exe
  } finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  }
  $ageCheck = Invoke-NativeCommand -FilePath (Join-Path $AgeDir 'age.exe') -ArgumentList @('--version')
  if ($ageCheck.ExitCode -ne 0 -or $ageCheck.Output -notmatch "v?$([Regex]::Escape($AgeVersion))") {
    throw "age no responde la versión $AgeVersion."
  }

  # --- Servicio -------------------------------------------------------------------------------------------------------
  # El XML del repo no lleva cuenta ni contraseña: WinSW lo instala primero como LocalSystem y enseguida se cambia.
  Copy-Item -Force (Join-Path $PSScriptRoot 'kiosco-api.xml') $xml
  $r = Invoke-NativeCommand -FilePath $exe -ArgumentList @('install')
  if ($r.ExitCode -ne 0) { throw "No se pudo instalar el servicio. $($r.Error.Trim())" }
  # ANTES de iniciarlo: cuenta virtual (sin contraseña) y SID de servicio, para poder darle permisos por nombre.
  $sc = Join-Path $env:SystemRoot 'System32\sc.exe'
  $r = Invoke-NativeCommand -FilePath $sc -ArgumentList @('config', $ServiceName, 'obj=', $ServiceAccount)
  if ($r.ExitCode -ne 0) { throw "No se pudo pasar el servicio a la cuenta $ServiceAccount. $($r.Output.Trim())" }
  $r = Invoke-NativeCommand -FilePath $sc -ArgumentList @('sidtype', $ServiceName, 'unrestricted')
  if ($r.ExitCode -ne 0) { throw "No se pudo activar el SID del servicio. $($r.Output.Trim())" }

  # --- Permisos (ADR 006, 3.3): recién ahora existe la cuenta del servicio ---------------------------------------------
  & $ApplyPermissions @permArgs

  $r = Invoke-NativeCommand -FilePath $exe -ArgumentList @('start')
  if ($r.ExitCode -ne 0) { throw 'El servicio se instaló pero no arrancó. Mirá C:\kiosco\data\logs.' }

  if ($DisableFastStartup) {
    $r = Invoke-NativeCommand -FilePath (Join-Path $env:SystemRoot 'System32\powercfg.exe') -ArgumentList @('/h', 'off')
    if ($r.ExitCode -ne 0) { throw "No se pudo apagar el inicio rápido. $($r.Output.Trim())" }
  }

  Write-Host "Servicio $ServiceName instalado e iniciado con la cuenta $ServiceAccount (sin contraseña)."
  Write-Host "age $AgeVersion instalado en $AgeDir."
  Write-Host 'Siguiente paso: generar la clave de las copias con el dueño presente (set-backup-key.ps1, ADR 006 6.7.5).'
  Write-Host 'Verificá: GET http://localhost:3000/api/health  (tiene que dar ok).'
} finally {
  Pop-Location
}
