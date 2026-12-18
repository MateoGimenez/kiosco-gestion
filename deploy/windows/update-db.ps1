<#
  Aplica las migraciones y los permisos de la base (ADR 006, secciones 2.3, 8 paso 5 y 9).
  Corre `npm run db:migrate:deploy` y `npm run db:grants` con el usuario DUEÑO de las tablas (kiosco_owner), que NO es el
  de la aplicación: su contraseña se escribe en el momento, no está en el .env ni en ningún archivo, y se borra de la
  memoria al terminar (PRISMA_TARGET=migrate toma la conexión de MIGRATION_DATABASE_URL).
  Las dos variables van SOLO en el entorno de los procesos hijos (npm y lo que lance): nunca en $env: de esta consola (ADR 009, B1).
  Se corre después de instalar una versión nueva (con el servicio detenido) y también la primera vez.

  Uso (en C:\kiosco\app, con Node en el PATH):
    powershell -ExecutionPolicy Bypass -File deploy\windows\update-db.ps1
#>
[CmdletBinding()]
param(
  [string]$AppDir = 'C:\kiosco\app',
  [string]$DatabaseName = 'kiosco',
  [string]$DatabaseHost = '127.0.0.1',
  [int]$DatabasePort = 5432
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot 'lib\KioscoCommon.psm1') -Force -DisableNameChecking

$secure = Read-Host -AsSecureString 'Contraseña del usuario kiosco_owner'
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $encoded = [Uri]::EscapeDataString($plain)
  # Solo vive en el entorno de los procesos hijos: nunca en $env: de esta sesión, ni en un archivo, ni en pantalla.
  $url = "postgresql://kiosco_owner:$encoded@${DatabaseHost}:${DatabasePort}/${DatabaseName}?schema=public"
  $childEnv = @{ MIGRATION_DATABASE_URL = $url; PRISMA_TARGET = 'migrate' }
  # La contraseña (tal cual y codificada) y la URL se tapan en cualquier salida o error.
  $secrets = @($plain, $encoded, $url)
  $npm = 'npm.cmd'

  Write-Host '1/2 Migraciones...'
  $r = Invoke-NativeCommand -FilePath $npm -ArgumentList @('run', 'db:migrate:deploy') -WorkingDirectory $AppDir `
    -Environment $childEnv -SecretValue $secrets -Echo
  if ($r.ExitCode -ne 0) { throw "Fallaron las migraciones (código $($r.ExitCode))." }
  Write-Host '2/2 Permisos...'
  $r = Invoke-NativeCommand -FilePath $npm -ArgumentList @('run', 'db:grants') -WorkingDirectory $AppDir `
    -Environment $childEnv -SecretValue $secrets -Echo
  if ($r.ExitCode -ne 0) { throw "Fallaron los permisos (db:grants, código $($r.ExitCode))." }
  Write-Host 'Base al día.'
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $plain = $null
  $encoded = $null
  $url = $null
  $childEnv = $null
  $secrets = $null
}
