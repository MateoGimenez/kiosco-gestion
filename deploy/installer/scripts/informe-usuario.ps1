# Informe para soporte armado por el asistente de instalación (sin permisos de administrador).
# Junta lo que el usuario puede leer: estado\*.json y estado\*.log, el registro del instalador y datos de Windows.
# Todo pasa por ConvertTo-Redacted (sin contraseñas, claves ni datos de ventas). Deja el .zip en el Escritorio.
param([Parameter(Mandatory = $true)][string]$InnoLog, [string]$WorkerLog = '', [Parameter(Mandatory = $true)][string]$Destino)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'comun.ps1')
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$estado = Join-Path $env:ProgramData 'Kiosco\estado'
$tmp = $Destino + '.tmp'
if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
$zip = [IO.Compression.ZipFile]::Open($tmp, 'Create')
function Add-Text {
  param([string]$Entry, [string]$Text)
  $e = $zip.CreateEntry($Entry)
  $w = New-Object IO.StreamWriter($e.Open(), (New-Object Text.UTF8Encoding($false)))
  $w.Write((ConvertTo-Redacted $Text)); $w.Dispose()
}
function Read-Shared {
  param([string]$Path)
  try {
    $fs = New-Object IO.FileStream($Path, 'Open', 'Read', 'ReadWrite,Delete')
    $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
    $t = $sr.ReadToEnd(); $sr.Dispose(); return $t
  } catch { return '' }
}
try {
  if (Test-Path -LiteralPath $estado) {
    foreach ($f in @(Get-ChildItem -LiteralPath $estado -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in @('.json', '.log') })) {
      Add-Text ('estado/' + $f.Name) (Read-Shared $f.FullName)
    }
  }
  if ($InnoLog -ne '' -and (Test-Path -LiteralPath $InnoLog)) {
    $t = Read-Shared $InnoLog
    $l = $t -split "`r?`n"
    if ($l.Count -gt 2000) { $l = $l | Select-Object -Last 2000 }
    Add-Text 'instalador.log' ($l -join "`n")
  }
  if ($WorkerLog -ne '' -and (Test-Path -LiteralPath $WorkerLog)) {
    $l = (Read-Shared $WorkerLog) -split "`r?`n"
    if ($l.Count -gt 2000) { $l = $l | Select-Object -Last 2000 }
    Add-Text 'instalador-worker.log' ($l -join "`n")
  }
  $os = Get-CimInstance Win32_OperatingSystem
  Add-Text 'sistema.txt' ("Windows: $($os.Caption) $($os.Version) (compilacion $($os.BuildNumber)), $($os.OSArchitecture)`nEspacio libre en C: $(Get-FreeSpaceGB) GB`nFecha: $(Get-IsoNow)")
} finally { $zip.Dispose() }
if (Test-Path -LiteralPath $Destino) { Remove-Item -LiteralPath $Destino -Force }
Move-Item -LiteralPath $tmp -Destination $Destino
exit 0
