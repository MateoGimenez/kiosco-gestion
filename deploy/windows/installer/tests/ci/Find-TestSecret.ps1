<#
  Busca las claves de prueba (variables KIOSCO_TEST_SECRET_*) y la clave de un solo uso del instalador de EDB en el disco y en
  los eventos de Windows (ADR 009 12.2). Solo CI. Termina con código 1 si aparece alguna donde no debe.

  Dónde busca (UTF-8 y UTF-16): C:\kiosco (sin node_modules, que es el árbol verificado del paquete), %TEMP%, C:\Windows\Temp, el
  perfil del administrador (escritorio, documentos, descargas, AppData\Roaming, npm-cache\_logs), la carpeta de PostgreSQL (con
  su registro; sin las carpetas de datos de la base) y los eventos 4103, 4104 (PowerShell) y 4688 (procesos).
  Excepciones aceptadas por el ADR 8.1: kiosco_app y kiosco_backup en C:\kiosco\app\.env; la clave de un solo uso en el 4688 del
  instalador de EDB (la línea de comandos lleva --superpassword; ya no sirve).
  La clave de un solo uso no se conoce de antes: se saca del 4688 del instalador de EDB y se busca igual en todo lo demás.
  Para no pasar "en vacío" exige que haya eventos 4104 y 4688 (si el registro estuviera apagado, no probaría nada).
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$secrets = @{}
foreach ($v in Get-ChildItem Env: | Where-Object { $_.Name -like 'KIOSCO_TEST_SECRET_*' }) {
  if ($v.Value.Length -ge 8) { $secrets[$v.Name.Substring('KIOSCO_TEST_SECRET_'.Length)] = $v.Value }
}
# Las variables "EXISTING" repiten las otras: se busca una sola vez.
foreach ($dup in @('POSTGRES_EXISTING', 'KIOSCO_OWNER_EXISTING')) { [void]$secrets.Remove($dup) }
if ($secrets.Count -lt 5) { throw "Faltan claves de prueba en el entorno (hay $($secrets.Count))." }

# --- Eventos ------------------------------------------------------------------------------------------------------------

function Get-EventMessage {
  param([string]$LogName, [int[]]$Id)
  @(Get-WinEvent -FilterHashtable @{ LogName = $LogName; Id = $Id } -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.Message })
}

$ps = @(Get-EventMessage -LogName 'Microsoft-Windows-PowerShell/Operational' -Id @(4103, 4104))
$procs = @(Get-EventMessage -LogName 'Security' -Id @(4688))
Write-Host "Eventos: $($ps.Count) de PowerShell (4103/4104), $($procs.Count) de procesos (4688)."
if ($ps.Count -eq 0) { throw 'No hay eventos 4104: el registro de bloques de script no estaba prendido, la búsqueda no probaría nada.' }
if ($procs.Count -eq 0) { throw 'No hay eventos 4688: la auditoría de procesos no estaba prendida, la búsqueda no probaría nada.' }

# La clave de un solo uso de EDB sale de la línea de comandos de su instalador.
$otp = $null
foreach ($m in $procs) {
  $hit = [regex]::Match($m, '--superpassword\s+([A-Za-z0-9]+)')
  if ($hit.Success) { $otp = $hit.Groups[1].Value; break }
}
if ($null -eq $otp) { Write-Host 'AVISO: no apareció --superpassword en ningún 4688 (el instalador de EDB no se ejecutó en esta corrida o la auditoría no lo registró).' }
else { Write-Host "Clave de un solo uso de EDB encontrada en el 4688 del instalador de EDB (largo $($otp.Length); excepción aceptada en ese evento)." }

$hits = New-Object System.Collections.Generic.List[string]
foreach ($name in ($secrets.Keys | Sort-Object)) {
  foreach ($m in $ps) { if ($m.Contains($secrets[$name])) { $hits.Add("evento 4103/4104 de PowerShell: $name"); break } }
  foreach ($m in $procs) { if ($m.Contains($secrets[$name])) { $hits.Add("evento 4688 (procesos): $name"); break } }
}
if ($null -ne $otp) { foreach ($m in $ps) { if ($m.Contains($otp)) { $hits.Add('evento 4103/4104 de PowerShell: clave de un solo uso de EDB'); break } } }

# --- Archivos -----------------------------------------------------------------------------------------------------------

$all = New-Object System.Collections.Generic.Dictionary[string, string]
foreach ($k in $secrets.Keys) { $all[$k] = $secrets[$k] }
if ($null -ne $otp) { $all['EDB_UN_SOLO_USO'] = $otp }

$latin = [System.Text.Encoding]::GetEncoding(28591)
$needles = @{}
foreach ($k in $all.Keys) { $needles[$k] = @{ Latin = $latin.GetString([System.Text.Encoding]::UTF8.GetBytes($all[$k])); Plain = $all[$k] } }
$maxBytes = 20MB
$scanned = 0
$skippedBig = 0

function Test-File {
  param([string]$Path)
  try {
    $info = New-Object System.IO.FileInfo($Path)
    if ($info.Length -eq 0) { return }
    if ($info.Length -gt $maxBytes) { $script:skippedBig++; return }
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try { $bytes = New-Object byte[] ([int]$info.Length); $n = $fs.Read($bytes, 0, $bytes.Length) } finally { $fs.Dispose() }
    if ($n -ne $bytes.Length) { return }
  } catch { return }
  $script:scanned++
  $asLatin = $latin.GetString($bytes)
  $asUtf16 = [System.Text.Encoding]::Unicode.GetString($bytes)
  # El .env lleva las claves de kiosco_app y kiosco_backup (aceptado); cualquier otra clave no.
  $isEnv = $Path -ieq 'C:\kiosco\app\.env'
  foreach ($k in $needles.Keys) {
    if ($isEnv -and ($k -eq 'KIOSCO_APP' -or $k -eq 'KIOSCO_BACKUP')) { continue }
    if ($asLatin.Contains($needles[$k].Latin) -or $asUtf16.Contains($needles[$k].Plain)) { $script:hits.Add("$Path : $k") }
  }
}

function Search-Folder {
  param([string]$Root, [string[]]$ExcludeContains = @())
  if (-not (Test-Path -LiteralPath $Root)) { Write-Host "  (no existe) $Root"; return }
  $before = $script:scanned
  $stack = New-Object 'System.Collections.Generic.Stack[string]'
  $stack.Push($Root.TrimEnd('\'))
  while ($stack.Count -gt 0) {
    $dir = $stack.Pop()
    try {
      foreach ($f in [System.IO.Directory]::GetFiles($dir)) { Test-File -Path $f }
      foreach ($d in [System.IO.Directory]::GetDirectories($dir)) {
        $skip = $false
        foreach ($x in $ExcludeContains) { if ($d.IndexOf($x, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $skip = $true } }
        if ($skip) { continue }
        if (([System.IO.File]::GetAttributes($d) -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
        $stack.Push($d)
      }
    } catch { continue }
  }
  Write-Host ("  {0}: {1} archivos revisados" -f $Root, ($script:scanned - $before))
}

Write-Host 'Archivos:'
$userHome = $env:USERPROFILE
Search-Folder -Root 'C:\kiosco' -ExcludeContains @('\app\node_modules')
Search-Folder -Root ([System.IO.Path]::GetTempPath())
Search-Folder -Root 'C:\Windows\Temp'
foreach ($sub in @('Desktop', 'Documents', 'Downloads', 'AppData\Roaming', 'AppData\Local\npm-cache\_logs')) { Search-Folder -Root (Join-Path $userHome $sub) }
# PostgreSQL: registros e instalación; sin las carpetas de datos de la base (ADR 12.3: "sin la base").
Search-Folder -Root 'C:\Program Files\PostgreSQL' -ExcludeContains @('\data\base', '\data\global', '\data\pg_wal', '\data\pg_xact', '\data\pg_multixact', '\data\pg_stat', '\data\pg_commit_ts', '\data\pg_subtrans', '\data\pg_logical')
Search-Folder -Root 'C:\ProgramData\Microsoft\Windows\WER'
# Volcados de memoria configurados en la PC (ADR 009 B1): la carpeta sale del registro (en el runner hay una de Service Fabric).
$dumpKey = 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps'
if (Test-Path $dumpKey) {
  $dumpFolders = @((Get-ItemProperty -Path $dumpKey -ErrorAction SilentlyContinue).PSObject.Properties | Where-Object { $_.Name -eq 'DumpFolder' } | ForEach-Object { [string]$_.Value })
  foreach ($sub in @(Get-ChildItem -Path $dumpKey -ErrorAction SilentlyContinue)) {
    $dumpFolders += @((Get-ItemProperty -Path $sub.PSPath -ErrorAction SilentlyContinue).PSObject.Properties | Where-Object { $_.Name -eq 'DumpFolder' } | ForEach-Object { [string]$_.Value })
  }
  foreach ($d in ($dumpFolders | Where-Object { $_ } | Sort-Object -Unique)) { Search-Folder -Root ([Environment]::ExpandEnvironmentVariables($d)) }
}
Write-Host "Revisados $scanned archivos ($skippedBig de más de 20 MB no se revisan)."

if ($hits.Count -gt 0) {
  Write-Host '::error::Apareció una clave de prueba donde no debe (se muestra el lugar y el nombre de la clave, nunca su valor):'
  $hits | Sort-Object -Unique | ForEach-Object { Write-Host "  $_" }
  exit 1
}
Write-Host 'Ninguna clave de prueba apareció en el disco ni en los eventos 4103/4104/4688 (salvo las excepciones aceptadas).'
