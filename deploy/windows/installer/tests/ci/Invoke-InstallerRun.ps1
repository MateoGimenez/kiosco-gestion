<#
  Corre el instalador (flavor test) como lo hace el .exe de Inno: un powershell.exe 5.1 nuevo con -NoProfile y
  -ExecutionPolicy Bypass, sobre Start-KioscoSetup.ps1 del payload. Solo CI (ADR 009 12.2).

  Antes saca del entorno las variables que el workflow pone para los tests de la API (NODE_ENV=test, DATABASE_URL, etc.):
  el instalador y los npm run que lanza tienen que ver el entorno de una PC de verdad. Las claves de prueba
  (KIOSCO_TEST_SECRET_*) sí quedan: es el mecanismo de pruebas del instalador.
  Devuelve el código de salida del motor (el script termina con él).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PayloadDir,
  [Parameter(Mandatory = $true)][string]$SourceDir,
  [Parameter(Mandatory = $true)][string]$AnswerFile,
  [string]$Label = 'corrida'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

foreach ($name in @('NODE_ENV', 'DATABASE_URL', 'DATABASE_URL_TEST', 'SESSION_HOURS', 'REMOTE_SESSION_HOURS', 'LOGIN_MAX_ATTEMPTS',
    'LOGIN_WINDOW_MINUTES', 'LOGIN_LOCK_MINUTES', 'BCRYPT_COST', 'LOG_LEVEL', 'JWT_SECRET', 'AGE_BIN_DIR')) {
  [Environment]::SetEnvironmentVariable($name, $null, 'Process')
}

$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$start = Join-Path $PayloadDir 'Start-KioscoSetup.ps1'
$hashes = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $PayloadDir 'payload-hashes.json')).Hash
Write-Host "::group::Instalador - $Label"
$p = Start-Process -FilePath $ps -Wait -PassThru -NoNewWindow -ArgumentList @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$start`"",
  '-SourceDir', "`"$SourceDir`"", '-PayloadHashesSha256', $hashes, '-AnswerFile', "`"$AnswerFile`"")
Write-Host '::endgroup::'
Write-Host "Código de salida del instalador ($Label): $($p.ExitCode)"
exit $p.ExitCode
