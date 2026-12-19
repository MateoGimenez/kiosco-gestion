# Desinstalación de Kiosco (ADR 009 sección 8): detiene y borra los dos servicios, las tareas y la regla de firewall.
# Los datos (C:\ProgramData\Kiosco) y las copias (C:\KioscoCopias) se conservan salvo que se pidan con parámetros explícitos.
# Nunca toca otras instalaciones de PostgreSQL o Node ni reglas de otros programas.
param([switch]$BorrarDatos, [switch]$BorrarCopias, [string]$InstallDir = '')
$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'comun.ps1')
Set-Location -LiteralPath $env:SystemRoot
$P = Get-KioscoPaths -InstallDir $InstallDir
$errores = 0

function Try-Step { param([string]$Texto, [scriptblock]$Bloque) try { & $Bloque; Write-Paso "Desinstalar: $Texto ok" 'desinstalacion.log' } catch { $script:errores++; Write-Paso ("Desinstalar: $Texto fallo: " + $_.Exception.Message) 'desinstalacion.log' } }

Try-Step 'detener kiosco-api' { Stop-ServiceSafe 'kiosco-api' 60 }
Try-Step 'detener kiosco-db' { Stop-ServiceSafe 'kiosco-db' 90 }
Try-Step 'borrar kiosco-api' {
  if (Test-ServiceExists 'kiosco-api') {
    $exe = Join-Path $P.Winsw 'kiosco-api.exe'
    if (Test-Path -LiteralPath $exe) { Invoke-Native -File $exe -Arguments @('uninstall') | Out-Null }
    if (Test-ServiceExists 'kiosco-api') { & (Join-Path $script:Sys32 'sc.exe') delete kiosco-api | Out-Null }
  }
}
Try-Step 'borrar kiosco-db' {
  if (Test-ServiceExists 'kiosco-db') {
    $pgctl = Join-Path $P.PgBin 'pg_ctl.exe'
    if (Test-Path -LiteralPath $pgctl) { Invoke-Native -File $pgctl -Arguments @('unregister', '-N', 'kiosco-db') | Out-Null }
    if (Test-ServiceExists 'kiosco-db') { & (Join-Path $script:Sys32 'sc.exe') delete kiosco-db | Out-Null }
  }
}
Try-Step 'borrar tareas' {
  foreach ($t in @('Reparar', 'Informe', 'IniciarBase')) { Unregister-ScheduledTask -TaskName $t -TaskPath '\Kiosco\' -Confirm:$false -ErrorAction SilentlyContinue }
  try { $svc = New-Object -ComObject Schedule.Service; $svc.Connect(); $svc.GetFolder('\').DeleteFolder('Kiosco', 0) } catch { }
}
Try-Step 'borrar regla de firewall' { Get-NetFirewallRule -DisplayName $script:NombreFirewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule }

# Borrado de datos: solo con pedido explícito y nunca si hay enlaces adentro (se seguirían a otro lugar).
function Remove-Safe {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return }
  if (Test-TreeHasLinks $Path) { throw "Hay enlaces dentro de ${Path}: no se borra" }
  Remove-Item -LiteralPath $Path -Recurse -Force
}
if ($BorrarDatos) { Try-Step 'borrar datos' { Remove-Safe $P.Data } }
if ($BorrarCopias) { Try-Step 'borrar copias' { Remove-Safe $P.Copias } }
if ($errores -gt 0) { exit 1 }
exit 0
