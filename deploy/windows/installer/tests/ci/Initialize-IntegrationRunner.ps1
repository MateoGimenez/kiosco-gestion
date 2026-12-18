<#
  Prepara el runner de GitHub (windows-latest) para la prueba de integración del instalador (ADR 009 12.2). Solo CI.

  Tres tareas, cada una con su parámetro, para correrlas en pasos separados del workflow:
    -CleanRunner     saca el PostgreSQL y el Node que trae la imagen (si no, postgres.detect o node.install no instalarían nada
                     y la prueba no probaría la instalación) y comprueba que C:\kiosco no existe.
    -EnableAudit     prende el registro de bloques de script (con invocación, eventos 4104), la auditoría de creación de
                     procesos con línea de comandos (evento 4688) y vacía esos registros para que solo quede lo de la prueba.
    -BlockNpm        manda registry.npmjs.org y binaries.prisma.sh a 127.0.0.1 (archivo hosts): la instalación no puede usar la
                     red para npm ni para los motores de Prisma ("migrando sin red"). Comprueba que quedó bloqueado.
  Windows PowerShell 5.1. Sin Invoke-Expression, Add-Type ni 2>&1.
#>
[CmdletBinding()]
param([switch]$CleanRunner, [switch]$EnableAudit, [switch]$BlockNpm)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-Program {
  param([string]$FilePath, [string[]]$ArgumentList)
  $p = Start-Process -FilePath $FilePath -ArgumentList $ArgumentList -Wait -PassThru -NoNewWindow
  $p.ExitCode
}

if ($CleanRunner) {
  Write-Host '--- PostgreSQL y Node que trae la imagen ---'
  Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "Servicio: $($_.Name) $($_.Status) $($_.StartType)" }
  Get-ChildItem 'HKLM:\SOFTWARE\PostgreSQL\Installations' -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "Registro: $($_.PSChildName)" }
  if (Test-Path 'C:\Program Files\nodejs\node.exe') { Write-Host ('Node de la imagen: ' + (& 'C:\Program Files\nodejs\node.exe' -v)) }

  # PostgreSQL: servicio fuera, desinstalador de EDB (si existe) y después se borran a mano los restos que lo detectan.
  foreach ($svc in @(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue)) {
    if ($svc.Status -ne 'Stopped') { Stop-Service -Name $svc.Name -Force -ErrorAction SilentlyContinue }
  }
  foreach ($uninstaller in @(Get-ChildItem 'C:\Program Files\PostgreSQL' -Filter 'uninstall-postgresql*.exe' -Recurse -ErrorAction SilentlyContinue)) {
    Write-Host "Desinstalando con $($uninstaller.FullName)"
    $code = Invoke-Program -FilePath $uninstaller.FullName -ArgumentList @('--mode', 'unattended')
    Write-Host "Código de salida: $code"
  }
  foreach ($svc in @(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue)) {
    Write-Host "Borrando el servicio $($svc.Name)"
    [void](Invoke-Program -FilePath (Join-Path $env:SystemRoot 'System32\sc.exe') -ArgumentList @('delete', $svc.Name))
  }
  if (Test-Path 'HKLM:\SOFTWARE\PostgreSQL') { Remove-Item -LiteralPath 'HKLM:\SOFTWARE\PostgreSQL' -Recurse -Force }
  if (Test-Path 'C:\Program Files\PostgreSQL') { Remove-Item -LiteralPath 'C:\Program Files\PostgreSQL' -Recurse -Force }

  # Node: el MSI de la imagen se desinstala por su código de producto; si no se encuentra, se borra la carpeta.
  $uninstallKeys = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
  foreach ($entry in @(Get-ItemProperty -Path $uninstallKeys -ErrorAction SilentlyContinue | Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq 'Node.js' })) {
    if ($entry.PSChildName -match '^\{[0-9A-Fa-f-]{36}\}$') {
      Write-Host "Desinstalando Node.js $($entry.PSChildName)"
      $code = Invoke-Program -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -ArgumentList @('/x', $entry.PSChildName, '/qn', '/norestart')
      Write-Host "Código de salida: $code"
    }
  }
  if (Test-Path 'C:\Program Files\nodejs') { Remove-Item -LiteralPath 'C:\Program Files\nodejs' -Recurse -Force }

  if (Test-Path 'C:\kiosco') { throw 'C:\kiosco ya existe en el runner: la prueba necesita una PC limpia.' }
  if (Test-Path 'C:\Program Files\PostgreSQL') { throw 'No se pudo sacar el PostgreSQL de la imagen.' }
  if (@(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue).Count -gt 0) { throw 'Sigue un servicio de PostgreSQL en el runner.' }
  Write-Host 'Runner limpio.'
}

if ($EnableAudit) {
  # Registro de bloques de script con invocación (eventos 4104) como política de equipo: el instalador lo ve y lo anota.
  $sb = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\PowerShell\ScriptBlockLogging'
  if (-not (Test-Path $sb)) { [void](New-Item -Path $sb -Force) }
  New-ItemProperty -Path $sb -Name 'EnableScriptBlockLogging' -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $sb -Name 'EnableScriptBlockInvocationLogging' -Value 1 -PropertyType DWord -Force | Out-Null
  # Auditoría de creación de procesos con la línea de comandos (evento 4688).
  $aud = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System\Audit'
  if (-not (Test-Path $aud)) { [void](New-Item -Path $aud -Force) }
  New-ItemProperty -Path $aud -Name 'ProcessCreationIncludeCmdLine_Enabled' -Value 1 -PropertyType DWord -Force | Out-Null
  $code = Invoke-Program -FilePath (Join-Path $env:SystemRoot 'System32\auditpol.exe') -ArgumentList @('/set', '"/subcategory:Process Creation"', '/success:enable', '/failure:enable')
  if ($code -ne 0) { throw "auditpol terminó con código $code." }
  # Registros vacíos: solo cuenta lo que pasa desde acá.
  foreach ($log in @('Security', 'Microsoft-Windows-PowerShell/Operational')) {
    $code = Invoke-Program -FilePath (Join-Path $env:SystemRoot 'System32\wevtutil.exe') -ArgumentList @('cl', $log)
    if ($code -ne 0) { throw "wevtutil cl $log terminó con código $code." }
  }
  Write-Host 'Registro de bloques de script (4104), auditoría de procesos con línea de comandos (4688) y registros vaciados.'
}

if ($BlockNpm) {
  $hosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
  $lines = @('127.0.0.1 registry.npmjs.org', '127.0.0.1 binaries.prisma.sh', '127.0.0.1 registry.yarnpkg.com')
  [System.IO.File]::AppendAllText($hosts, ("`r`n# Prueba de integración del instalador: sin red hacia npm ni Prisma`r`n" + ($lines -join "`r`n") + "`r`n"))
  [void](Invoke-Program -FilePath (Join-Path $env:SystemRoot 'System32\ipconfig.exe') -ArgumentList @('/flushdns'))
  $reachable = $false
  try {
    # Si el bloqueo anda, esto llega a 127.0.0.1 (donde no escucha nadie) y falla.
    [void](Invoke-WebRequest -Uri 'https://registry.npmjs.org/' -UseBasicParsing -TimeoutSec 10)
    $reachable = $true
  } catch { Write-Host "registry.npmjs.org bloqueado (esperado): $($_.Exception.Message)" }
  if ($reachable) { throw 'registry.npmjs.org sigue alcanzable: el bloqueo por hosts no funcionó.' }
  Write-Host 'Sin red hacia npm ni Prisma.'
}
