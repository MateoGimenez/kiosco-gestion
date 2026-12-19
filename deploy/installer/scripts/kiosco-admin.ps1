# Procedimientos de administrador de Kiosco (ADR 006 6.7 y 7; ADR 009 sección 11). Se corre como Administrador:
#   kiosco-admin.ps1 set-backup-key   -KeyFile E:\clave-copias-kiosco.txt
#   kiosco-admin.ps1 prueba-mensual   -KeyFile E:\clave-copias-kiosco.txt     (o -KeyPrompt)
#   kiosco-admin.ps1 restaurar        -Copia C:\KioscoCopias\bases\<archivo>.dump.age -KeyFile E:\clave-copias-kiosco.txt
# La clave privada NUNCA se copia a C: ni se escribe en ningún archivo. Las contraseñas salen de secretos\secretos.json
# y viajan solo por variables de entorno del proceso hijo.
[CmdletBinding()]
param(
  [Parameter(Position = 0)][ValidateSet('set-backup-key', 'prueba-mensual', 'restaurar', 'ayuda')][string]$Comando = 'ayuda',
  [string]$KeyFile = '',
  [switch]$KeyPrompt,
  [string]$Copia = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'comun.ps1')
$P = Get-KioscoPaths
if ($Comando -eq 'ayuda') { Get-Content -LiteralPath $PSCommandPath -TotalCount 8 | ForEach-Object { Write-Host $_ }; return }
if (-not (Test-IsAdmin)) { throw 'Hay que correr este script como Administrador.' }
$sec = Read-JsonFile $P.SecretosJson
if ($null -eq $sec) { throw 'No se encuentra la configuración de Kiosco (secretos).' }
$envVals = Read-EnvFile $P.EnvFile
$dbPort = [int](([string]$envVals['DATABASE_URL'] -replace '^.*:(\d+)/.*$', '$1'))

function Assert-KeyOutsideC {
  if ($KeyFile -eq '') { throw 'Falta -KeyFile (la clave privada tiene que estar en el pendrive).' }
  if (-not (Test-Path -LiteralPath $KeyFile -PathType Leaf)) { throw "No existe el archivo de la clave: $KeyFile" }
  $root = [IO.Path]::GetPathRoot((Resolve-Path -LiteralPath $KeyFile).ProviderPath).TrimEnd('\').ToUpper()
  if ($root -eq $env:SystemDrive.ToUpper()) { throw "La clave privada está en el disco de la PC ($root). Usá el pendrive y borrá esa copia." }
}
$nodeEnv = @{ PRISMA_TARGET = 'migrate'; KIOSCO_ENV_FILE = $P.EnvFile; NODE_ENV = 'production'; MIGRATION_DATABASE_URL = (Get-DbUrl 'kiosco_owner' $sec.kiosco_owner $dbPort 'kiosco') }

switch ($Comando) {
  'set-backup-key' {
    Assert-KeyOutsideC
    $pub = (& (Join-Path $P.AgeDir 'age-keygen.exe') -y $KeyFile | Select-Object -First 1)
    if ($LASTEXITCODE -ne 0 -or -not $pub) { throw 'age-keygen no pudo leer la clave.' }
    $pub = "$pub".Trim()
    if ($pub -notmatch '^age1pq1[a-z0-9]+$') { throw 'La clave no es post-cuántica (age1pq1...). Se genera con: age-keygen.exe -pq -o <archivo>' }
    # Cambiar una clave ya puesta solo lo puede hacer kiosco_owner (trigger BACKUP_KEY_LOCKED, ADR 009 sección 11).
    $sql = Join-Path $P.Secretos ('k-' + [Guid]::NewGuid().ToString('N') + '.sql')
    [IO.File]::WriteAllText($sql, "UPDATE settings SET backup_age_recipient = '$pub' WHERE id = 1;", (New-Object Text.UTF8Encoding($false)))
    try {
      $r = Invoke-Native -File (Join-Path $P.PgBin 'psql.exe') -Arguments @('-h', '127.0.0.1', '-p', "$dbPort", '-U', 'kiosco_owner', '-d', 'kiosco', '-v', 'ON_ERROR_STOP=1', '--no-psqlrc', '-w', '-f', $sql) -Env @{ PGPASSWORD = $sec.kiosco_owner }
    } finally { Remove-Item -LiteralPath $sql -Force -ErrorAction SilentlyContinue }
    if ($r.Code -ne 0) { throw 'No se pudo guardar la clave pública.' }
    Write-Host 'Listo: la clave pública quedó guardada. La API la lee al empezar cada copia.'
    Write-Host ('Final de la clave pública (anotalo en la hoja de la clave privada): ' + $pub.Substring($pub.Length - 8))
  }
  'prueba-mensual' {
    $a = @((Join-Path $P.Cli 'backup-test-restore.mjs'))
    if ($KeyPrompt) { $a += '--key-prompt' } else { Assert-KeyOutsideC; $a += @('--key', $KeyFile) }
    if ($Copia -ne '') { $a += @('--file', $Copia) }
    # Interactivo cuando es con papel: hereda la consola.
    $env:PRISMA_TARGET = 'migrate'; $env:KIOSCO_ENV_FILE = $P.EnvFile; $env:MIGRATION_DATABASE_URL = $nodeEnv.MIGRATION_DATABASE_URL
    try { & $P.Node @a; if ($LASTEXITCODE -ne 0) { throw 'La prueba de restauración falló.' } }
    finally { Remove-Item Env:\MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue; Remove-Item Env:\PRISMA_TARGET -ErrorAction SilentlyContinue; Remove-Item Env:\KIOSCO_ENV_FILE -ErrorAction SilentlyContinue }
    Write-Host 'La prueba de restauración salió bien.'
  }
  'restaurar' {
    Assert-KeyOutsideC
    if ($Copia -eq '' -or -not (Test-Path -LiteralPath $Copia -PathType Leaf)) { throw 'Falta -Copia (archivo .dump.age).' }
    # Pasos 2 y 3 del ADR 006 sección 7: descifrar a restaurar\ y probar primero en otra base.
    $dump = Join-Path $P.Restaurar ([IO.Path]::GetFileNameWithoutExtension($Copia))
    try {
      $r = Invoke-Native -File (Join-Path $P.AgeDir 'age.exe') -Arguments @('--decrypt', '--identity', $KeyFile, '--output', $dump, $Copia)
      if ($r.Code -ne 0) { throw 'No se pudo abrir la copia con esa clave.' }
      $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_restore.exe') -Arguments @('--list', $dump)
      if ($r.Code -ne 0) { throw 'La copia está dañada.' }
      $q = Join-Path $P.Secretos ('r-' + [Guid]::NewGuid().ToString('N') + '.sql')
      [IO.File]::WriteAllText($q, "DROP DATABASE IF EXISTS kiosco_restaurada WITH (FORCE); CREATE DATABASE kiosco_restaurada OWNER kiosco_owner TEMPLATE template0 ENCODING 'UTF8';", (New-Object Text.UTF8Encoding($false)))
      try { $r = Invoke-Native -File (Join-Path $P.PgBin 'psql.exe') -Arguments @('-h', '127.0.0.1', '-p', "$dbPort", '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '--no-psqlrc', '-w', '-f', $q) -Env @{ PGPASSWORD = $sec.postgres } } finally { Remove-Item -LiteralPath $q -Force -ErrorAction SilentlyContinue }
      if ($r.Code -ne 0) { throw 'No se pudo crear la base de prueba.' }
      $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_restore.exe') -Arguments @('--exit-on-error', '--no-owner', '--no-privileges', '--role=kiosco_owner', '-h', '127.0.0.1', '-p', "$dbPort", '-U', 'kiosco_owner', '-d', 'kiosco_restaurada', '-w', $dump) -Env @{ PGPASSWORD = $sec.kiosco_owner } -TimeoutSec 3600
      if ($r.Code -ne 0) { throw 'No se pudo restaurar la copia en la base de prueba.' }
      Write-Host 'La copia se restauró en la base "kiosco_restaurada". Revisala con psql antes de reemplazar la real (ADR 006 sección 7, pasos 3 y 4).'
    } finally { Remove-Item -LiteralPath $dump -Force -ErrorAction SilentlyContinue }
  }
}
