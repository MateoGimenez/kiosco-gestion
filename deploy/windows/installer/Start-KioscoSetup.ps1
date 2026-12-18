<#
.SYNOPSIS
  Punto de entrada del instalador del kiosco (ADR 009). Lo lanza el .exe de Inno Setup (ver PACKAGING.md, sección 3).

.DESCRIPTION
  Corre el plan "install" en dos fases: (1) desde la carpeta temporal, los controles previos y la copia verificada del
  instalador a C:\kiosco\installer\run\; (2) desde esa copia, todo lo demás. Se puede cerrar y volver a abrir: sigue donde
  quedó (state.json, sin claves).

  Códigos de salida: 0 = terminó bien o quedó para reanudar sin error; 1 = un paso falló o se frenó; 20 = archivo de
  respuestas rechazado (B5); 21 = el payload no coincide con el SHA-256 compilado en el .exe; 22 = el entorno de
  PowerShell no es seguro (A3); 23 = el payload está incompleto.

.PARAMETER SourceDir
  Carpeta del .exe (llega como "<dir>\."). Ahí se busca artefactos\ (modo sin internet).
.PARAMETER PayloadHashesSha256
  SHA-256 de payload-hashes.json compilado dentro del .exe (segunda barrera).
.PARAMETER AnswerFile
  SOLO pruebas automáticas: archivo de respuestas sin claves. El instalador de entrega lo rechaza (código 20).
.PARAMETER Plan
  Plan a correr. Hoy solo "install" ("update" queda reservado, ADR 009 5.6).
.PARAMETER RecoveryMode
  Cómo se recupera la clave de postgres si se perdió: sspi (por defecto) o trust.
#>
[CmdletBinding()]
param(
  [string]$SourceDir = '',
  [string]$PayloadHashesSha256 = '',
  [string]$AnswerFile = '',
  [ValidateSet('install')][string]$Plan = 'install',
  [ValidateSet('sspi', 'trust')][string]$RecoveryMode = 'sspi'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot

# --- B5: antes de tocar NADA, el instalador de entrega rechaza el archivo de respuestas de prueba -----------------------
# El tipo ("flavor") lo fija el build en build-info.json, que está en payload-hashes.json (el .exe ya lo verificó).
# Si no se puede leer, se trata como entrega (falla cerrado).
$flavor = 'delivery'
$version = '0.0.0'
$buildInfoPath = [System.IO.Path]::Combine($root, 'build-info.json')
if ([System.IO.File]::Exists($buildInfoPath)) {
  try {
    $bi = [System.IO.File]::ReadAllText($buildInfoPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    if ($bi.flavor -eq 'test') { $flavor = 'test' }
    if ($bi.version) { $version = [string]$bi.version }
  } catch { $flavor = 'delivery' }
}
if ($AnswerFile -ne '' -and $flavor -ne 'test') {
  Microsoft.PowerShell.Utility\Write-Host 'Este instalador de entrega no acepta archivos de respuestas (solo el de pruebas). No se hizo ningún cambio.' -ForegroundColor Red
  exit 20
}

# --- Entorno seguro del proceso (ADR 009 5.1.1, M4) -------------------------------------------------------------------
# Los módulos solo se buscan en la carpeta de Windows PowerShell (no en carpetas del usuario) y las funciones propias van
# calificadas con el nombre del módulo.
$env:PSModulePath = [System.IO.Path]::Combine($env:SystemRoot, 'System32\WindowsPowerShell\v1.0\Modules')

function Stop-Setup {
  param([string]$Message, [int]$Code)
  Microsoft.PowerShell.Utility\Write-Host $Message -ForegroundColor Red
  exit $Code
}

# payload-hashes.json: el SHA-256 de su propio archivo tiene que ser el que quedó compilado en el .exe.
$hashesPath = [System.IO.Path]::Combine($root, 'payload-hashes.json')
if (-not [System.IO.File]::Exists($hashesPath)) { Stop-Setup -Message 'Falta payload-hashes.json: el instalador está incompleto.' -Code 23 }
if ($PayloadHashesSha256 -ne '') {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $own = ([BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($hashesPath)))).Replace('-', '') } finally { $sha.Dispose() }
  if (-not [string]::Equals($own, $PayloadHashesSha256, [StringComparison]::OrdinalIgnoreCase)) {
    Stop-Setup -Message 'La lista de hashes del instalador no es la que se compiló en el .exe. No se instala nada.' -Code 21
  }
}

$modulePath = [System.IO.Path]::Combine($root, 'KioscoSetup\KioscoSetup.psd1')
Microsoft.PowerShell.Core\Import-Module -Name $modulePath -Force -DisableNameChecking

if ($SourceDir -ne '') { $SourceDir = [System.IO.Path]::GetFullPath($SourceDir) }

$exitCode = 1
try {
  # Controles del entorno de PowerShell (A3): modo de lenguaje, Smart App Control y registro (se vuelven a mirar en el paso).
  $payload = KioscoSetup\Read-HashList -Path $hashesPath
  $paths = KioscoSetup\Get-SetupPaths
  $state = KioscoSetup\New-SetupState -InstallerVersion $version -Plan $Plan
  $ctx = KioscoSetup\New-SetupContext -Paths $paths -State $state -SourceDir $SourceDir -PayloadRoot $root -Version $version `
    -Flavor $flavor -RecoveryMode $RecoveryMode -PayloadHashes $payload

  if ($AnswerFile -ne '') {
    $raw = [System.IO.File]::ReadAllText($AnswerFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $answers = @{}
    foreach ($p in $raw.PSObject.Properties) { $answers[$p.Name] = $p.Value }
    KioscoSetup\Enable-SetupAnswers -Answers $answers
  }

  # Fase 1: desde la carpeta temporal.
  $all = @(KioscoSetup\Get-SetupPlanStep -Name $Plan)
  $boot = @($all | Where-Object { $_.Phase -eq 'bootstrap' })
  $r = KioscoSetup\Invoke-SetupPlan -Step $boot -Ctx $ctx -AllStep $all
  if (-not $r.Success) { throw [System.OperationCanceledException]::new($r.Message) }

  # Fase 2: se recarga el módulo DESDE la copia verificada (run\), que es lo que se ejecuta de acá en adelante.
  $logPath = KioscoSetup\Get-SetupLogPath
  KioscoSetup\Close-SetupLog
  $runModule = [System.IO.Path]::Combine($paths.Run, 'KioscoSetup\KioscoSetup.psd1')
  Microsoft.PowerShell.Core\Remove-Module -Name KioscoSetup -Force
  Microsoft.PowerShell.Core\Import-Module -Name $runModule -Force -DisableNameChecking
  KioscoSetup\Resume-SetupLog -Path $logPath
  if ($AnswerFile -ne '') { KioscoSetup\Enable-SetupAnswers -Answers $answers }
  $ctx.PayloadRoot = $paths.Run
  $ctx.RunRoot = $paths.Run

  $all = @(KioscoSetup\Get-SetupPlanStep -Name $Plan)
  $main = @($all | Where-Object { $_.Phase -eq 'main' })
  $r = KioscoSetup\Invoke-SetupPlan -Step $main -Ctx $ctx -AllStep $all
  if ($r.Success) {
    KioscoSetup\Write-SetupMessage -Kind Ok -Text 'Listo. Revisá la lista de control a mano que quedó en pantalla.'
    $exitCode = 0
  } else {
    KioscoSetup\Write-SetupMessage -Kind Error -Text "El instalador se detuvo en '$($r.FailedStep)'. Corregí lo que dice arriba y volvé a abrirlo: sigue desde acá."
  }
} catch [System.OperationCanceledException] {
  Microsoft.PowerShell.Utility\Write-Host ("Se detuvo: " + $_.Exception.Message) -ForegroundColor Red
  $exitCode = 22
} catch {
  Microsoft.PowerShell.Utility\Write-Host ("Error: " + $_.Exception.Message) -ForegroundColor Red
  try { KioscoSetup\Write-SetupLog -Message ("Error no controlado: " + $_.Exception.Message) -Level ERROR } catch { $null = $_ }
  $exitCode = 1
} finally {
  try { KioscoSetup\Clear-SessionSecret } catch { $null = $_ }
  try { KioscoSetup\Close-SetupLog } catch { $null = $_ }
}
exit $exitCode
