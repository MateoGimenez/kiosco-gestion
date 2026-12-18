<#
  Pone la clave PÚBLICA de las copias en el .env (ADR 006 6.7.5 y 6.7.6). Se corre como Administrador, con el dueño presente,
  DESPUÉS de generar el par de claves directo en el pendrive del dueño:
    C:\kiosco\tools\age\age-keygen.exe -pq -o E:\clave-copias-kiosco.txt
  Este script saca la clave pública de la privada (age-keygen -y), escribe BACKUP_AGE_RECIPIENT en el .env sin tocar el
  resto, vuelve a aplicar los permisos del .env y muestra el FINAL de la clave pública (últimos 8 caracteres) para anotarlo
  en la hoja de la clave. NUNCA copia la clave privada a ningún lado: la lee desde el pendrive. Después hay que reiniciar
  el servicio (Restart-Service kiosco-api) y hacer la prueba de restauración (npm run backup:test-restore).

  Uso:
    powershell -ExecutionPolicy Bypass -File deploy\windows\set-backup-key.ps1 -KeyFile E:\clave-copias-kiosco.txt
#>
[CmdletBinding()]
param(
  # Archivo con la clave privada (el pendrive del dueño). No puede estar en el disco del sistema (C:).
  [Parameter(Mandatory = $true)][string]$KeyFile,
  [string]$EnvFile = 'C:\kiosco\app\.env',
  [string]$AgeDir = 'C:\kiosco\tools\age',
  [string]$ServiceAccount = 'NT SERVICE\kiosco-api'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot 'lib\KioscoCommon.psm1') -Force -DisableNameChecking

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Hay que correr este script como Administrador.'
}
if (-not (Test-Path -LiteralPath $KeyFile -PathType Leaf)) { throw "No existe el archivo de la clave: $KeyFile" }
if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) { throw "No existe el .env: $EnvFile" }
$keygen = Join-Path $AgeDir 'age-keygen.exe'
if (-not (Test-Path -LiteralPath $keygen)) { throw "No está $keygen (corré install-service.ps1 primero)." }
# Rutas completas ahora: más abajo se cambia de carpeta de trabajo (error 2).
$KeyFile = (Resolve-Path -LiteralPath $KeyFile).ProviderPath
$EnvFile = (Resolve-Path -LiteralPath $EnvFile).ProviderPath

# No depender de la carpeta donde está parada la consola (error 2).
Push-Location $env:SystemRoot
try {
  # La clave privada no puede estar en el disco de la PC (ni de casualidad): tiene que estar en el pendrive.
  $keyRoot = [IO.Path]::GetPathRoot($KeyFile).TrimEnd('\').ToUpper()
  if ($keyRoot -eq $env:SystemDrive.ToUpper()) {
    throw "La clave privada está en el disco de la PC ($keyRoot). Generala directo en el pendrive del dueño y borrá este archivo."
  }

  # Clave pública a partir de la privada. Solo se muestra la pública (y apenas su final).
  $gen = Invoke-NativeCommand -FilePath $keygen -ArgumentList @('-y', $KeyFile)
  $public = ($gen.Output -split "\r?\n" | Where-Object { $_ -ne '' } | Select-Object -First 1)
  if ($gen.ExitCode -ne 0 -or -not $public) { throw 'age-keygen no pudo leer la clave (¿es el archivo correcto?).' }
  $public = "$public".Trim()
  if ($public -notmatch '^age1pq1[a-z0-9]+$') {
    throw 'La clave no es post-cuántica (age1pq1...). Se genera con: age-keygen.exe -pq -o <archivo>'
  }

  # Se reescribe el .env cambiando solo la línea BACKUP_AGE_RECIPIENT (o agregándola).
  $text = [IO.File]::ReadAllText($EnvFile)
  $eol = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
  $lines = $text -split "\r?\n"
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match '^\s*BACKUP_AGE_RECIPIENT\s*=') { $lines[$i] = "BACKUP_AGE_RECIPIENT=$public"; $found = $true }
  }
  if (-not $found) {
    if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines[$lines.Count - 1] = "BACKUP_AGE_RECIPIENT=$public"; $lines += '' }
    else { $lines += "BACKUP_AGE_RECIPIENT=$public" }
  }
  $tmp = "$EnvFile.nuevo"
  [IO.File]::WriteAllText($tmp, ($lines -join $eol), (New-Object Text.UTF8Encoding($false)))
  Move-Item -Force -LiteralPath $tmp -Destination $EnvFile

  # Permisos del .env otra vez (ADR 006 3.3), armados desde cero: administradores y SYSTEM control total, el servicio solo lectura,
  # nadie más.
  Set-FileAcl -Path $EnvFile -Rule @(
    (New-AclRule -Identity 'S-1-5-32-544' -Rights FullControl -NoInherit),
    (New-AclRule -Identity 'S-1-5-18' -Rights FullControl -NoInherit),
    (New-AclRule -Identity $ServiceAccount -Rights Read -NoInherit))

  $end = $public.Substring($public.Length - 8)
  Write-Host 'Listo: la clave pública quedó en el .env.'
  Write-Host "Final de la clave pública (anotalo en la hoja de la clave privada): $end"
  Write-Host 'Siguiente: Restart-Service kiosco-api, npm run backup:now y la prueba de restauración con las DOS copias de la clave.'
} finally {
  Pop-Location
}
