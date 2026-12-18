<#
  Aplica (o vuelve a aplicar) los permisos de las carpetas del kiosco (ADR 006, sección 3.3).
  Es la ÚNICA definición de esos permisos: la usan install-service.ps1 (al instalar) y la actualización de versión.

  Por qué hace falta al actualizar: al reemplazar C:\kiosco\app por la carpeta de la versión nueva, esa carpeta hereda
  solo "Administradores" y "SYSTEM" de C:\kiosco, y el servicio (NT SERVICE\kiosco-api) no podría leer el código ni el
  .env. Este script deja todo de nuevo exactamente como lo dejó la instalación.

  Deja, sin herencia y ARMADOS DESDE CERO (cada carpeta queda con EXACTAMENTE lo que se indica; las entradas explícitas que
  hubiera antes se pierden):
    C:\kiosco                  Administradores y SYSTEM
    C:\kiosco\app              + el servicio: lectura y ejecución
    C:\kiosco\app\.env         + el servicio: solo lectura
    C:\kiosco\tools\winsw y \age   + el servicio: lectura y ejecución (nunca escribe)
    C:\kiosco\data\uploads, backup-tmp, logs   + el servicio: modificar
    C:\kiosco\data\restaurar   Administradores y SYSTEM (el servicio no entra)
    C:\KioscoCopias            + el servicio: modificar; + el usuario diario (-DailyUser): solo lectura
  Cómo: Set-FolderAcl / Set-FileAcl (lib\KioscoCommon.psm1) crean una ACL nueva y protegida con .NET, la aplican en UNA sola
  llamada (nunca hay un momento con la carpeta sin permisos) y la vuelven a leer con Get-Acl para compararla; si no coincide,
  frenan. Ya no se usa icacls (ADR 009, error 2). Rechaza cualquier carpeta que sea un enlace (junction o enlace simbólico).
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

Import-Module (Join-Path $PSScriptRoot 'lib\KioscoCommon.psm1') -Force -DisableNameChecking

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

# Una carpeta que es un enlace (junction o enlace simbólico) haría que se cambien los permisos de OTRO lugar:
# se rechaza antes de tocar nada (Set-FolderAcl también lo comprueba).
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

# No depender de la carpeta donde está parada la consola (error 2): se trabaja desde Windows y se vuelve al final.
Push-Location $env:SystemRoot
try {

  # Reglas de carpeta (se heredan hacia adentro). Las cuentas del servicio y del usuario diario se resuelven recién cuando se usan.
  $admin = New-AclRule -Identity 'S-1-5-32-544' -Rights FullControl   # Administradores
  $system = New-AclRule -Identity 'S-1-5-18' -Rights FullControl      # SYSTEM

  $tmpDir = Join-Path $DataDir 'backup-tmp'
  $restoreDir = Join-Path $DataDir 'restaurar'
  $uploadsDir = Join-Path $DataDir 'uploads'
  $logsDir = Join-Path $DataDir 'logs'

  # --- Carpetas: primero C:\kiosco sin herencia, después el resto (sin enlaces) ---------------------------------------
  New-SafeFolder $KioskRoot
  # La raíz queda solo para administradores y SYSTEM, así nada se hereda de C:\ (por ejemplo "Usuarios: lectura").
  Set-FolderAcl -Path $KioskRoot -Rule @($admin, $system)
  foreach ($dir in @($DataDir, $uploadsDir, $tmpDir, $logsDir, $restoreDir, (Split-Path $ToolsDir -Parent), $ToolsDir, $AgeDir, $BackupDir)) {
    New-SafeFolder $dir
  }
  Assert-NotLink $AppDir

  if ($LockdownOnly) {
    # Mientras se instalan las herramientas, solo los administradores tocan sus carpetas.
    foreach ($dir in @($ToolsDir, $AgeDir)) { Set-FolderAcl -Path $dir -Rule @($admin, $system) }
    Write-Host 'Carpetas creadas y bloqueadas para administradores.'
    return
  }

  # El servicio tiene que existir: Windows resuelve el nombre "NT SERVICE\kiosco-api" solo si el servicio está instalado.
  if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
    throw "El servicio $ServiceName no está instalado (corré install-service.ps1 primero)."
  }
  if (-not (Test-Path -LiteralPath $AppDir -PathType Container)) { throw "No existe la carpeta $AppDir." }
  $envFile = Join-Path $AppDir '.env'
  if (-not (Test-Path -LiteralPath $envFile)) { throw "Falta el archivo $envFile (copiá el de la versión anterior)." }

  $svcRead = New-AclRule -Identity $ServiceAccount -Rights ReadAndExecute
  $svcModify = New-AclRule -Identity $ServiceAccount -Rights Modify

  # --- Permisos (ADR 006, 3.3) ------------------------------------------------------------------------------------------
  # Código: el servicio solo lee y ejecuta; el usuario de Windows del kiosco, sin acceso.
  Set-FolderAcl -Path $AppDir -Rule @($admin, $system, $svcRead)
  # .env: solo lectura para el servicio, sin acceso para los demás (lleva las claves de la base y JWT_SECRET).
  Set-FileAcl -Path $envFile -Rule @(
    (New-AclRule -Identity 'S-1-5-32-544' -Rights FullControl -NoInherit),
    (New-AclRule -Identity 'S-1-5-18' -Rights FullControl -NoInherit),
    (New-AclRule -Identity $ServiceAccount -Rights Read -NoInherit))
  # Datos de la aplicación: el servicio modifica; nadie más.
  foreach ($dir in @($uploadsDir, $tmpDir, $logsDir)) {
    Set-FolderAcl -Path $dir -Rule @($admin, $system, $svcModify)
  }
  # restaurar (restaurar copias y prueba mensual): SOLO administradores y SYSTEM; el servicio no entra.
  Set-FolderAcl -Path $restoreDir -Rule @($admin, $system)
  # La carpeta temporal tiene la copia EN CLARO unos segundos: que la búsqueda de Windows no la indexe.
  # (atributo "no indexar contenido", el mismo que pone attrib +I; se hace con .NET, sin lanzar programas)
  [IO.File]::SetAttributes($tmpDir, ([IO.File]::GetAttributes($tmpDir) -bor [IO.FileAttributes]::NotContentIndexed))
  # Herramientas (M2 de la revisión): el servicio LEE y EJECUTA (WinSW, su XML y age) pero nunca escribe; si pudiera
  # reemplazar age.exe, ese programa recibiría la copia en claro. Los demás, nada.
  foreach ($dir in @($ToolsDir, $AgeDir)) { Set-FolderAcl -Path $dir -Rule @($admin, $system, $svcRead) }
  # Copias: el servicio escribe y el usuario de Windows (Google Drive para escritorio) solo lee (hay solo archivos cifrados).
  $backupRules = @($admin, $system, $svcModify)
  if ($DailyUser -ne '') { $backupRules += New-AclRule -Identity $DailyUser -Rights ReadAndExecute }
  Set-FolderAcl -Path $BackupDir -Rule $backupRules

  Write-Host "Permisos aplicados. El servicio $ServiceAccount puede leer $AppDir."
} finally {
  Pop-Location
}
