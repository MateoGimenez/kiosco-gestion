<#
  Aplica las migraciones y los permisos de la base (ADR 006, secciones 2.3, 8 paso 5 y 9).
  Corre `npm run db:migrate:deploy` y `npm run db:grants` con el usuario DUEÑO de las tablas (kiosco_owner), que NO es el
  de la aplicación: su contraseña se escribe en el momento, no está en el .env ni en ningún archivo, y se borra de la
  memoria al terminar (PRISMA_TARGET=migrate toma la conexión de MIGRATION_DATABASE_URL).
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

$secure = Read-Host -AsSecureString 'Contraseña del usuario kiosco_owner'
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $encoded = [Uri]::EscapeDataString($plain)
  # Solo vive en las variables de ESTE proceso: nunca se escribe en un archivo ni se muestra.
  $env:MIGRATION_DATABASE_URL = "postgresql://kiosco_owner:$encoded@${DatabaseHost}:${DatabasePort}/${DatabaseName}?schema=public"
  $env:PRISMA_TARGET = 'migrate'
  Push-Location $AppDir
  try {
    Write-Host '1/2 Migraciones...'
    & npm.cmd run db:migrate:deploy
    if ($LASTEXITCODE -ne 0) { throw 'Fallaron las migraciones.' }
    Write-Host '2/2 Permisos...'
    & npm.cmd run db:grants
    if ($LASTEXITCODE -ne 0) { throw 'Fallaron los permisos (db:grants).' }
  } finally {
    Pop-Location
  }
  Write-Host 'Base al día.'
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  Remove-Item Env:\MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:\PRISMA_TARGET -ErrorAction SilentlyContinue
  $plain = $null
  $encoded = $null
}
