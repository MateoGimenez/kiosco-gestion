<#
  Aplica (o vuelve a aplicar) los permisos de las carpetas del kiosco (ADR 006, sección 3.3).
  Es la ÚNICA definición de esos permisos: la usan install-service.ps1 (al instalar) y la actualización de versión.

  Por qué hace falta al actualizar: al reemplazar C:\kiosco\app por la carpeta de la versión nueva, esa carpeta hereda
  solo "Administradores" y "SYSTEM" de C:\kiosco, y el servicio (NT SERVICE\kiosco-api) no podría leer el código ni el
  .env. Este script deja todo de nuevo exactamente como lo dejó la instalación.

  Deja, sin herencia (cada carpeta tiene solo lo que se indica):
    C:\kiosco                  Administradores y SYSTEM
    C:\kiosco\app              + el servicio: lectura y ejecución
    C:\kiosco\app\.env         + el servicio: solo lectura
    C:\kiosco\tools\winsw y \age   + el servicio: lectura y ejecución (nunca escribe)
    C:\kiosco\data\uploads, backup-tmp, logs   + el servicio: modificar
    C:\kiosco\data\restaurar   Administradores y SYSTEM (el servicio no entra)
    C:\KioscoCopias            + el servicio: modificar; + el usuario diario (-DailyUser): solo lectura
  Rechaza cualquier carpeta que sea un enlace (junction o enlace simbólico) y verifica el código de salida de cada icacls.
  Se puede correr todas las veces que haga falta: el resultado es siempre el mismo.

  Uso (consola de PowerShell COMO ADMINISTRADOR, con el servicio kiosco-api ya instalado):
    powershell -ExecutionPolicy Bypass -File deploy\windows\apply-permissions.ps1 [-DailyUser <usuario de Windows>]
  Después de actualizar C:\kiosco\app y ANTES de iniciar el servicio.

  -LockdownOnly (lo usa install-service.ps1): crea las carpetas y deja la raíz y las herramientas solo para
  administradores, porque todavía no existe la cuenta del servicio.
#>
[CmdletBinding()]
param(
  [string]$KioskRoot = 'C:\kiosco',
  [string]$AppDir = 'C:\kiosco\app',
  [string]$DataDir = 'C:\kiosco\data',
  [string]$ToolsDir = 'C:\kiosco\tools\winsw',
  [string]$AgeDir = 'C:\kiosco\tools\age',
  [string]$BackupDir = 'C:\KioscoCopias',
  # Usuario de Windows con el que corre Google Drive para escritorio (solo lee las copias).
  [string]$DailyUser = '',
  [switch]$LockdownOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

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

$admin = '*S-1-5-32-544:(OI)(CI)F'   # Administradores
$system = '*S-1-5-18:(OI)(CI)F'      # SYSTEM
$svcRead = "${ServiceAccount}:(OI)(CI)RX"
$svcModify = "${ServiceAccount}:(OI)(CI)M"

$tmpDir = Join-Path $DataDir 'backup-tmp'
$restoreDir = Join-Path $DataDir 'restaurar'
$uploadsDir = Join-Path $DataDir 'uploads'
$logsDir = Join-Path $DataDir 'logs'

# --- Carpetas: primero C:\kiosco sin herencia, después el resto (sin enlaces) ---------------------------------------
New-SafeFolder $KioskRoot
# La raíz queda solo para administradores y SYSTEM, así nada se hereda de C:\ (por ejemplo "Usuarios: lectura").
Set-FolderAcl -Path $KioskRoot -Rules @($admin, $system)
foreach ($dir in @($DataDir, $uploadsDir, $tmpDir, $logsDir, $restoreDir, (Split-Path $ToolsDir -Parent), $ToolsDir, $AgeDir, $BackupDir)) {
  New-SafeFolder $dir
}
Assert-NotLink $AppDir

if ($LockdownOnly) {
  # Mientras se instalan las herramientas, solo los administradores tocan sus carpetas.
  foreach ($dir in @($ToolsDir, $AgeDir)) { Set-FolderAcl -Path $dir -Rules @($admin, $system) }
  Write-Host 'Carpetas creadas y bloqueadas para administradores.'
  return
}

# El servicio tiene que existir: icacls resuelve el nombre "NT SERVICE\kiosco-api" solo si el servicio está instalado.
if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
  throw "El servicio $ServiceName no está instalado (corré install-service.ps1 primero)."
}
if (-not (Test-Path -LiteralPath $AppDir -PathType Container)) { throw "No existe la carpeta $AppDir." }
$envFile = Join-Path $AppDir '.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw "Falta el archivo $envFile (copiá el de la versión anterior)." }

# --- Permisos (ADR 006, 3.3) ------------------------------------------------------------------------------------------
# Código: el servicio solo lee y ejecuta; el usuario de Windows del kiosco, sin acceso.
Set-FolderAcl -Path $AppDir -Rules @($admin, $system, $svcRead)
# .env: solo lectura para el servicio, sin acceso para los demás (lleva las claves de la base y JWT_SECRET).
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
if ($LASTEXITCODE -ne 0) { throw "attrib falló en $tmpDir." }
# Herramientas (M2 de la revisión): el servicio LEE y EJECUTA (WinSW, su XML y age) pero nunca escribe; si pudiera
# reemplazar age.exe, ese programa recibiría la copia en claro. Los demás, nada.
foreach ($dir in @($ToolsDir, $AgeDir)) { Set-FolderAcl -Path $dir -Rules @($admin, $system, $svcRead) }
# Copias: el servicio escribe y el usuario de Windows (Google Drive para escritorio) solo lee (hay solo archivos cifrados).
$backupRules = @($admin, $system, $svcModify)
if ($DailyUser -ne '') { $backupRules += "${DailyUser}:(OI)(CI)RX" }
Set-FolderAcl -Path $BackupDir -Rules $backupRules

Write-Host "Permisos aplicados. El servicio $ServiceAccount puede leer $AppDir."
