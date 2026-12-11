<#
  Instala la API del kiosco como servicio de Windows (ADR 006, secciones 3 y 8 paso 7).
  Hace, en este orden:
    1. Verifica el SHA-256 de WinSW y crea C:\kiosco SIN herencia de permisos; rechaza cualquier carpeta que sea un enlace
       (junction o enlace simbólico) antes de tocar permisos.
    2. Baja `age` 1.3.2 (cifrado de las copias) del release oficial, verifica su SHA-256 FIJO y deja age, age-inspect y
       age-keygen en C:\kiosco\tools\age (con Unblock-File).
    3. Instala el servicio con WinSW y lo pasa a la CUENTA DE SERVICIO VIRTUAL "NT SERVICE\kiosco-api": sin contraseña,
       sin usuario local que crear ni administrar y sin permiso de administrador. Se cambia ANTES de iniciarlo.
    4. Aplica los permisos con icacls (sin herencia; cada paso verifica que icacls anduvo bien).
    5. Inicia el servicio.
  Se corre UNA vez, en una consola de PowerShell abierta COMO ADMINISTRADOR, con la versión ya instalada en C:\kiosco\app
  (npm ci y npm run build hechos, y el archivo .env creado). Para reinstalar el servicio, se puede volver a correr.
  Si quedó el usuario local "kiosco-svc" de una instalación anterior, ya no se usa: se puede borrar (Remove-LocalUser).

  Uso:
    powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 `
      -WinSwExe C:\descargas\WinSW.NET461.exe -WinSwSha256 <SHA-256 del archivo descargado>
    (sin internet: agregar -AgeZip C:\descargas\age-v1.3.2-windows-amd64.zip; se verifica igual)
#>
[CmdletBinding()]
param(
  # WinSW 2.12.0 (WinSW.NET461.exe) descargado de los releases oficiales.
  [Parameter(Mandatory = $true)][string]$WinSwExe,
  # SHA-256 esperado del archivo (se verifica antes de usarlo).
  [Parameter(Mandatory = $true)][string]$WinSwSha256,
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

# age 1.3.2 (ADR 006 6.7.2): versión y SHA-256 FIJOS. Para pasar a otra versión se cambian a mano (cambio revisado).
$AgeVersion = '1.3.2'
$AgeUrl = 'https://github.com/FiloSottile/age/releases/download/v1.3.2/age-v1.3.2-windows-amd64.zip'
$AgeZipSha256 = 'F48D8F8F9EBE903AB5027ED067652F2CC1DB94BC206976430133B905DCD8E8C7'
$AgeFiles = @('age.exe', 'age-inspect.exe', 'age-keygen.exe')

# Cuenta de servicio virtual: Windows la crea sola cuando el servicio existe; no tiene contraseña.
$ServiceName = 'kiosco-api'
$ServiceAccount = "NT SERVICE\$ServiceName"

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Hay que correr este script como Administrador.'
  }
}

# icacls con control de errores (un permiso que no se aplicó NO puede pasar como si nada).
function Invoke-Icacls {
  param([string[]]$Arguments)
  & icacls.exe @Arguments | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls falló con: $($Arguments -join ' ')" }
}

# Permisos: se quita la herencia y se deja SOLO lo indicado. Cada regla: "cuenta:(OI)(CI)permiso".
function Set-FolderAcl {
  param([string]$Path, [string[]]$Rules)
  Invoke-Icacls @($Path, '/inheritance:r')
  foreach ($rule in $Rules) { Invoke-Icacls @($Path, '/grant:r', $rule) }
}

# Una carpeta que es un enlace (junction o enlace simbólico) haría que icacls cambie los permisos de OTRO lugar:
# se rechaza antes de tocar nada.
function Assert-NotLink {
  param([string]$Path)
  $item = Get-Item -LiteralPath $Path -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "La carpeta $Path es un enlace (junction o enlace simbólico). Se rechaza: borralo y creá una carpeta común."
  }
}

function New-SafeFolder {
  param([string]$Path)
  New-Item -ItemType Directory -Force -Path $Path | Out-Null
  Assert-NotLink $Path
}

Assert-Admin

if (-not (Test-Path (Join-Path $AppDir 'apps\api\dist\server.mjs'))) {
  throw "No está la API compilada en $AppDir (falta apps\api\dist\server.mjs). Corré npm ci y npm run build primero."
}
if (-not (Test-Path (Join-Path $AppDir '.env'))) {
  throw "Falta el archivo $AppDir\.env (copiá .env.example y completalo)."
}
if (-not (Test-Path (Join-Path $AppDir 'apps\web\dist\index.html'))) {
  throw "Falta la pantalla compilada (apps\web\dist\index.html): la API no arranca sin ella."
}

# --- WinSW: se verifica el SHA-256 del archivo descargado -----------------------------------------------------------
$actual = (Get-FileHash -Algorithm SHA256 -Path $WinSwExe).Hash
if ($actual -ne $WinSwSha256.ToUpper().Replace(' ', '')) {
  throw 'El SHA-256 de WinSW no coincide con el esperado. No se instala.'
}

# --- Carpetas: primero C:\kiosco sin herencia, después el resto (sin enlaces) ---------------------------------------
$admin = '*S-1-5-32-544:(OI)(CI)F'   # Administradores
$system = '*S-1-5-18:(OI)(CI)F'      # SYSTEM
$svcRead = "${ServiceAccount}:(OI)(CI)RX"
$svcModify = "${ServiceAccount}:(OI)(CI)M"

New-SafeFolder $KioskRoot
# La raíz queda solo para administradores y SYSTEM, así nada se hereda de C:\ (por ejemplo "Usuarios: lectura").
Set-FolderAcl -Path $KioskRoot -Rules @($admin, $system)

$tmpDir = Join-Path $DataDir 'backup-tmp'
$restoreDir = Join-Path $DataDir 'restaurar'
$uploadsDir = Join-Path $DataDir 'uploads'
$logsDir = Join-Path $DataDir 'logs'
foreach ($dir in @($DataDir, $uploadsDir, $tmpDir, $logsDir, $restoreDir, (Split-Path $ToolsDir -Parent), $ToolsDir, $AgeDir, $BackupDir)) {
  New-SafeFolder $dir
}
Assert-NotLink $AppDir
# Mientras se instalan las herramientas, solo los administradores tocan sus carpetas.
foreach ($dir in @($ToolsDir, $AgeDir)) { Set-FolderAcl -Path $dir -Rules @($admin, $system) }

# --- age 1.3.2: SHA-256 fijo, Unblock-File y solo los tres programas que se usan ------------------------------------------
$work = Join-Path ([IO.Path]::GetTempPath()) ("kiosco-age-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  $zip = $AgeZip
  if ($zip -eq '') {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $zip = Join-Path $work 'age.zip'
    Invoke-WebRequest -UseBasicParsing -Uri $AgeUrl -OutFile $zip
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
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
$ageOut = & (Join-Path $AgeDir 'age.exe') --version
if ($LASTEXITCODE -ne 0 -or "$ageOut" -notmatch "v$([Regex]::Escape($AgeVersion))") {
  throw "age no responde la versión $AgeVersion."
}

# --- Servicio -------------------------------------------------------------------------------------------------------
$exe = Join-Path $ToolsDir 'kiosco-api.exe'
$xml = Join-Path $ToolsDir 'kiosco-api.xml'
if (Test-Path $exe) {
  & $exe stop 2>$null | Out-Null
  & $exe uninstall 2>$null | Out-Null
}
Copy-Item -Force $WinSwExe $exe
Unblock-File -Path $exe
# El XML del repo no lleva cuenta ni contraseña: WinSW lo instala primero como LocalSystem y enseguida se cambia.
Copy-Item -Force (Join-Path $PSScriptRoot 'kiosco-api.xml') $xml
& $exe install
if ($LASTEXITCODE -ne 0) { throw 'No se pudo instalar el servicio.' }
# ANTES de iniciarlo: cuenta virtual (sin contraseña) y SID de servicio, para poder darle permisos por nombre.
& sc.exe config $ServiceName obj= $ServiceAccount | Out-Null
if ($LASTEXITCODE -ne 0) { throw "No se pudo pasar el servicio a la cuenta $ServiceAccount." }
& sc.exe sidtype $ServiceName unrestricted | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'No se pudo activar el SID del servicio.' }

# --- Permisos (ADR 006, 3.3): recién ahora existe la cuenta del servicio ---------------------------------------------
# Código: el servicio solo lee y ejecuta; el usuario de Windows del kiosco, sin acceso.
Set-FolderAcl -Path $AppDir -Rules @($admin, $system, $svcRead)
# .env: solo lectura para el servicio, sin acceso para los demás (lleva las claves de la base y JWT_SECRET).
$envFile = Join-Path $AppDir '.env'
Invoke-Icacls @($envFile, '/inheritance:r')
Invoke-Icacls @($envFile, '/grant:r', '*S-1-5-32-544:F', '*S-1-5-18:F', "${ServiceAccount}:R")
# Datos de la aplicación: el servicio modifica; nadie más.
foreach ($dir in @($uploadsDir, $tmpDir, $logsDir)) {
  Set-FolderAcl -Path $dir -Rules @($admin, $system, $svcModify)
}
# restaurar (restaurar copias y prueba mensual): SOLO administradores y SYSTEM; el servicio no entra.
Set-FolderAcl -Path $restoreDir -Rules @($admin, $system)
# La carpeta temporal tiene la copia EN CLARO unos segundos: que la búsqueda de Windows no la indexe.
& attrib.exe +I $tmpDir
# Herramientas (M2 de la revisión): el servicio LEE y EJECUTA (WinSW, su XML y age) pero nunca escribe; si pudiera
# reemplazar age.exe, ese programa recibiría la copia en claro. Los demás, nada.
foreach ($dir in @($ToolsDir, $AgeDir)) { Set-FolderAcl -Path $dir -Rules @($admin, $system, $svcRead) }
# Copias: el servicio escribe y el usuario de Windows (Google Drive para escritorio) solo lee (hay solo archivos cifrados).
$backupRules = @($admin, $system, $svcModify)
if ($DailyUser -ne '') { $backupRules += "${DailyUser}:(OI)(CI)RX" }
Set-FolderAcl -Path $BackupDir -Rules $backupRules

& $exe start
if ($LASTEXITCODE -ne 0) { throw 'El servicio se instaló pero no arrancó. Mirá C:\kiosco\data\logs.' }

if ($DisableFastStartup) { & powercfg.exe /h off }

Write-Host "Servicio $ServiceName instalado e iniciado con la cuenta $ServiceAccount (sin contraseña)."
Write-Host "age $AgeVersion instalado en $AgeDir."
Write-Host 'Siguiente paso: generar la clave de las copias con el dueño presente (set-backup-key.ps1, ADR 006 6.7.5).'
Write-Host 'Verificá: GET http://localhost:3000/api/health  (tiene que dar ok).'
