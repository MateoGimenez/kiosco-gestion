<#
  Instala la API del kiosco como servicio de Windows (ADR 006, secciones 3 y 8 paso 7).
  Hace, en este orden:
    1. Crea (o reutiliza) la cuenta local "kiosco-svc", usuario estándar, con una contraseña larga al azar que NO se muestra
       ni se guarda en ningún archivo del repo: solo la usa este script para instalar el servicio.
    2. Crea las carpetas de datos y aplica los permisos con icacls (sin herencia).
    3. Copia WinSW y su XML a C:\kiosco\tools\winsw, instala el servicio y borra la contraseña del XML.
    4. Inicia el servicio.
  Se corre UNA vez, en una consola de PowerShell abierta COMO ADMINISTRADOR, con la versión ya instalada en C:\kiosco\app
  (npm ci y npm run build hechos, y el archivo .env creado). Para reinstalar el servicio, se puede volver a correr.

  Uso:
    powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 `
      -WinSwExe C:\descargas\WinSW.NET461.exe -WinSwSha256 <SHA-256 del archivo descargado>
#>
[CmdletBinding()]
param(
  # WinSW 2.12.0 (WinSW.NET461.exe) descargado de los releases oficiales.
  [Parameter(Mandatory = $true)][string]$WinSwExe,
  # SHA-256 esperado del archivo (se verifica antes de usarlo).
  [Parameter(Mandatory = $true)][string]$WinSwSha256,
  [string]$AppDir = 'C:\kiosco\app',
  [string]$DataDir = 'C:\kiosco\data',
  [string]$ToolsDir = 'C:\kiosco\tools\winsw',
  [string]$BackupDir = 'C:\KioscoCopias',
  [string]$ServiceUser = 'kiosco-svc',
  # Usuario de Windows con el que se trabaja todos los días y con el que corre Google Drive para escritorio (solo lee las copias).
  [string]$DailyUser = '',
  # Apaga el "Inicio rápido" de Windows (si no, al apagar la PC los servicios no se reinician: ADR 006 6.2 punto 3).
  [switch]$DisableFastStartup
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Hay que correr este script como Administrador.'
  }
}

# Contraseña larga al azar (no hace falta recordarla: si se pierde, se vuelve a correr este script).
function New-RandomPassword {
  $bytes = New-Object byte[] 48
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return ([Convert]::ToBase64String($bytes) -replace '[^A-Za-z0-9]', 'x') + 'aA1!'
}

# Permisos: se quita la herencia y se deja SOLO lo indicado. Cada regla: "cuenta:(OI)(CI)permiso".
function Set-FolderAcl {
  param([string]$Path, [string[]]$Rules)
  & icacls.exe $Path /inheritance:r | Out-Null
  foreach ($rule in $Rules) { & icacls.exe $Path /grant:r $rule | Out-Null }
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

# --- Cuenta del servicio --------------------------------------------------------------------------------------------
$password = New-RandomPassword
$secure = ConvertTo-SecureString $password -AsPlainText -Force
if (Get-LocalUser -Name $ServiceUser -ErrorAction SilentlyContinue) {
  Set-LocalUser -Name $ServiceUser -Password $secure
} else {
  New-LocalUser -Name $ServiceUser -Password $secure -PasswordNeverExpires -UserMayNotChangePassword `
    -AccountNeverExpires -Description 'Cuenta del servicio del kiosco (sin permisos de administrador)' | Out-Null
}
# Usuario estándar: sin pertenecer al grupo Administradores.
# (El grupo se busca por su identificador: el nombre cambia según el idioma de Windows.)
$adminGroup = Get-LocalGroup -SID 'S-1-5-32-544'
if (Get-LocalGroupMember -Group $adminGroup.Name -Member $ServiceUser -ErrorAction SilentlyContinue) {
  Remove-LocalGroupMember -Group $adminGroup.Name -Member $ServiceUser
}

# --- Carpetas y permisos (ADR 006, 3.3) -----------------------------------------------------------------------------
$tmpDir = Join-Path $DataDir 'backup-tmp'
foreach ($dir in @((Join-Path $DataDir 'uploads'), $tmpDir, (Join-Path $DataDir 'logs'), $ToolsDir, $BackupDir)) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
}
$admin = '*S-1-5-32-544:(OI)(CI)F'   # Administradores
$system = '*S-1-5-18:(OI)(CI)F'      # SYSTEM
$svcModify = "${ServiceUser}:(OI)(CI)M"

# Código: el servicio solo lee y ejecuta; el usuario de Windows del kiosco, sin acceso.
Set-FolderAcl -Path $AppDir -Rules @($admin, $system, "${ServiceUser}:(OI)(CI)RX")
# .env: solo lectura para el servicio, sin acceso para los demás (lleva las claves de la base y JWT_SECRET).
$envFile = Join-Path $AppDir '.env'
& icacls.exe $envFile /inheritance:r | Out-Null
& icacls.exe $envFile /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' "${ServiceUser}:R" | Out-Null
# Datos de la aplicación: el servicio modifica; nadie más.
foreach ($dir in @((Join-Path $DataDir 'uploads'), $tmpDir, (Join-Path $DataDir 'logs'))) {
  Set-FolderAcl -Path $dir -Rules @($admin, $system, $svcModify)
}
# Copias: el servicio escribe y el usuario de Windows (Google Drive para escritorio) solo lee.
$backupRules = @($admin, $system, $svcModify)
if ($DailyUser -ne '') { $backupRules += "${DailyUser}:(OI)(CI)RX" }
Set-FolderAcl -Path $BackupDir -Rules $backupRules
# Carpeta de WinSW: solo administradores (el XML tiene la contraseña unos segundos).
Set-FolderAcl -Path $ToolsDir -Rules @($admin, $system)

# --- Servicio -------------------------------------------------------------------------------------------------------
$exe = Join-Path $ToolsDir 'kiosco-api.exe'
$xml = Join-Path $ToolsDir 'kiosco-api.xml'
if (Test-Path $exe) {
  & $exe stop 2>$null | Out-Null
  & $exe uninstall 2>$null | Out-Null
}
Copy-Item -Force $WinSwExe $exe
$template = Join-Path $PSScriptRoot 'kiosco-api.xml'
$content = Get-Content -Raw -Encoding UTF8 $template
$content = $content.Replace('<password></password>', "<password>$([Security.SecurityElement]::Escape($password))</password>")
Set-Content -Path $xml -Value $content -Encoding UTF8
try {
  & $exe install
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo instalar el servicio.' }
} finally {
  # La contraseña ya está en el administrador de servicios de Windows: se saca del archivo y de la memoria.
  $clean = (Get-Content -Raw -Encoding UTF8 $template)
  Set-Content -Path $xml -Value $clean -Encoding UTF8
  $password = $null
}
& $exe start
if ($LASTEXITCODE -ne 0) { throw 'El servicio se instaló pero no arrancó. Mirá C:\kiosco\data\logs.' }

if ($DisableFastStartup) { & powercfg.exe /h off }

Write-Host 'Servicio kiosco-api instalado e iniciado.'
Write-Host 'Verificá: GET http://localhost:3000/api/health  (tiene que dar ok).'
