# Lo corre el asistente visible (sin permisos): vuelve a abrir KioscoSetup.exe pidiendo permisos (Windows muestra su
# pregunta UNA vez) y espera a que termine. Deja el resultado en un archivo dentro de la carpeta temporal del usuario:
#   uac     -> la persona tocó "No" en la pregunta de Windows
#   exit:N  -> el proceso con permisos terminó con el código N
#   fail    -> no se pudo abrir
param([Parameter(Mandatory = $true)][string]$Exe, [Parameter(Mandatory = $true)][string]$ArgLine, [Parameter(Mandatory = $true)][string]$Result)
$ErrorActionPreference = 'Stop'
function Save([string]$t) { [IO.File]::WriteAllText($Result, $t, (New-Object Text.UTF8Encoding($false))) }
try {
  $p = Start-Process -FilePath $Exe -ArgumentList $ArgLine -Verb RunAs -PassThru -WindowStyle Hidden
  # El asistente visible mira el PID para saber si el proceso con permisos sigue vivo.
  [IO.File]::WriteAllText((Join-Path (Split-Path -Parent $Result) 'worker.pid'), [string]$p.Id)
  $code = $null
  try { $p.WaitForExit(); $code = $p.ExitCode } catch { $code = $null }
  # Si el identificador no sirve para esperar, se espera por PID.
  while ($null -eq $code -and (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 500 }
  if ($null -eq $code) { Save 'gone' } else { Save ('exit:' + $code) }
} catch {
  $n = 0
  if ($_.Exception -is [ComponentModel.Win32Exception]) { $n = $_.Exception.NativeErrorCode }
  if ($n -eq 1223) { Save 'uac' } else { Save 'fail' }
}
