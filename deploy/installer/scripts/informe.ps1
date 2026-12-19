# Informe para soporte (ADR 009 sección 10). La corre la tarea \Kiosco\Informe como SYSTEM, sin parámetros.
# Arma estado\informes\Informe-<fecha>.zip (se guardan los 3 últimos) SIN contraseñas, claves ni datos de ventas:
# nunca incluye kiosco.env, secretos, db, uploads ni copias; los registros pasan por ConvertTo-Redacted.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'comun.ps1')
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$P = Get-KioscoPaths

function Get-LastLines {
  param([string]$Path, [int]$Count = 2000)
  try {
    $fs = New-Object IO.FileStream($Path, 'Open', 'Read', 'ReadWrite,Delete')
    $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
    $q = New-Object Collections.Generic.Queue[string]
    while (-not $sr.EndOfStream) { $q.Enqueue($sr.ReadLine()); if ($q.Count -gt $Count) { [void]$q.Dequeue() } }
    $sr.Dispose()
    return ($q.ToArray() -join "`n")
  } catch { return '' }
}

$null = New-Item -ItemType Directory -Force -Path $P.Informes
$name = 'Informe-{0}.zip' -f (Get-Date -Format 'yyyyMMdd-HHmmss')
$tmp = Join-Path $P.Informes ($name + '.tmp')
$zip = [IO.Compression.ZipFile]::Open($tmp, 'Create')
function Add-Text {
  param([string]$Entry, [string]$Text)
  $e = $zip.CreateEntry($Entry)
  $w = New-Object IO.StreamWriter($e.Open(), (New-Object Text.UTF8Encoding($false)))
  $w.Write((ConvertTo-Redacted $Text)); $w.Dispose()
}
try {
  foreach ($f in @(Get-ChildItem -LiteralPath $P.Estado -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in @('.json', '.log') })) {
    Add-Text ('estado/' + $f.Name) (Get-LastLines $f.FullName 2000)
  }
  # Sistema
  $os = Get-CimInstance Win32_OperatingSystem
  $lines = @("Windows: $($os.Caption) $($os.Version) (compilacion $($os.BuildNumber)), $($os.OSArchitecture)", "Espacio libre en C: $(Get-FreeSpaceGB) GB", "Fecha: $(Get-IsoNow)")
  foreach ($s in @('kiosco-db', 'kiosco-api')) {
    $svc = Get-Service -Name $s -ErrorAction SilentlyContinue
    if ($svc) { $c = Get-CimInstance Win32_Service -Filter "Name='$s'"; $lines += "Servicio ${s}: $($svc.Status), inicio $($c.StartMode), cuenta $($c.StartName)" } else { $lines += "Servicio ${s}: no registrado" }
  }
  $envVals = Read-EnvFile $P.EnvFile
  foreach ($k in @('LOCAL_PORT', 'REMOTE_PORT', 'DEMO_PORT')) { if ($envVals.ContainsKey($k)) { $lines += "$k = $($envVals[$k])" } }
  if ($envVals.ContainsKey('DATABASE_URL')) { $lines += 'Puerto de la base: ' + ([string]$envVals['DATABASE_URL'] -replace '^.*:(\d+)/.*$', '$1') }
  $fw = Get-NetFirewallRule -DisplayName $script:NombreFirewall -ErrorAction SilentlyContinue
  if ($fw) { $lines += "Regla de firewall: habilitada=$($fw.Enabled) perfil=$($fw.Profile)" } else { $lines += 'Regla de firewall: no existe' }
  $out = & (Join-Path $script:Sys32 'netsh.exe') int ipv4 show excludedportrange protocol=tcp 2>&1
  $lines += ''; $lines += 'Rangos reservados por Windows:'; $lines += @($out)
  Add-Text 'sistema.txt' ($lines -join "`n")
  # Registros (últimas 2.000 líneas, redactados)
  $logs = @()
  if (Test-Path -LiteralPath $P.Logs) { $logs += @(Get-ChildItem -LiteralPath $P.Logs -File -ErrorAction SilentlyContinue) }
  $pgLog = Join-Path $P.Db 'log'
  if (Test-Path -LiteralPath $pgLog) { $logs += @(Get-ChildItem -LiteralPath $pgLog -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3) }
  foreach ($f in $logs) {
    $dir = if ($f.DirectoryName -eq $pgLog) { 'registros/base' } else { 'registros' }
    Add-Text ("$dir/" + $f.Name) (Get-LastLines $f.FullName 2000)
  }
} finally { $zip.Dispose() }
Move-Item -Force -LiteralPath $tmp -Destination (Join-Path $P.Informes $name)
# Se guardan los 3 últimos.
Get-ChildItem -LiteralPath $P.Informes -Filter '*.zip' | Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Remove-Item -Force -ErrorAction SilentlyContinue
exit 0
