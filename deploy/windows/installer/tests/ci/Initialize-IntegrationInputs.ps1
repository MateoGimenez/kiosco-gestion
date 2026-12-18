<#
  Prepara las entradas de la prueba de integración del instalador (ADR 009 12.2). Solo CI.

  1. Genera las claves de prueba AL AZAR (no hay ninguna fija en el repositorio), las enmascara en el registro del workflow
     con ::add-mask:: ANTES de usarlas y las deja en las variables KIOSCO_TEST_SECRET_<PREGUNTA> del resto del job
     (GITHUB_ENV). Son las que lee el modo de pruebas del instalador (Read-SetupSecret); el archivo de respuestas no lleva claves.
  2. Arma el archivo de respuestas del job a partir de answers.test.json con lo que depende del runner: la red elegida y su
     subred, y la unidad que hace de pendrive de la clave.
  Windows PowerShell 5.1.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$AnswerTemplate,
  [Parameter(Mandatory = $true)][string]$AnswerOut,
  # Letra de la unidad que hace de pendrive de la clave (el runner no tiene unidades extraíbles).
  [string]$KeyDrive = 'D'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function New-RandomAlphanumeric {
  param([int]$Length)
  $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
  try {
    $sb = New-Object System.Text.StringBuilder
    $buf = New-Object byte[] 1
    while ($sb.Length -lt $Length) {
      $rng.GetBytes($buf)
      # Se descartan los valores que sesgarían el reparto (256 no es múltiplo de 62).
      if ($buf[0] -lt 248) { [void]$sb.Append($alphabet[$buf[0] % $alphabet.Length]) }
    }
    $sb.ToString()
  } finally { $rng.Dispose() }
}

$distinct = @{
  POSTGRES      = (New-RandomAlphanumeric -Length 24)
  KIOSCO_APP    = (New-RandomAlphanumeric -Length 24)
  KIOSCO_BACKUP = (New-RandomAlphanumeric -Length 24)
  KIOSCO_OWNER  = (New-RandomAlphanumeric -Length 24)
  OWNER         = (New-RandomAlphanumeric -Length 16)
}
$secrets = @{}
foreach ($k in $distinct.Keys) { $secrets[$k] = $distinct[$k] }
# Las que el motor vuelve a pedir al reanudar o en la segunda corrida son las mismas.
$secrets['POSTGRES_EXISTING'] = $distinct['POSTGRES']
$secrets['KIOSCO_OWNER_EXISTING'] = $distinct['KIOSCO_OWNER']

# Primero se enmascaran todas, recién después se escriben en el entorno.
foreach ($v in $distinct.Values) { Write-Host "::add-mask::$v" }
$envLines = New-Object System.Collections.Generic.List[string]
foreach ($k in ($secrets.Keys | Sort-Object)) { $envLines.Add("KIOSCO_TEST_SECRET_$k=$($secrets[$k])") }
[System.IO.File]::AppendAllText($env:GITHUB_ENV, (($envLines -join "`n") + "`n"))
Write-Host "Claves de prueba generadas y enmascaradas: $($secrets.Count) variables KIOSCO_TEST_SECRET_*."

# --- Respuestas del job -------------------------------------------------------------------------------------------------

function Get-Ipv4Network {
  param([string]$IPAddress, [int]$PrefixLength)
  $bytes = ([System.Net.IPAddress]::Parse($IPAddress)).GetAddressBytes()
  $out = @()
  for ($i = 0; $i -lt 4; $i++) {
    $bits = [Math]::Min(8, [Math]::Max(0, $PrefixLength - (8 * $i)))
    $mask = (256 - [int][Math]::Pow(2, 8 - $bits)) -band 255
    $out += ([int]$bytes[$i] -band $mask)
  }
  '{0}/{1}' -f ($out -join '.'), $PrefixLength
}

$profiles = @(Get-NetConnectionProfile)
Write-Host 'Conexiones de red del runner:'
$profiles | ForEach-Object { Write-Host ("  {0} (interfaz {1}, {2}) categoría {3}" -f $_.Name, $_.InterfaceIndex, $_.InterfaceAlias, $_.NetworkCategory) }
if ($profiles.Count -eq 0) { throw 'El runner no tiene ninguna conexión de red.' }
$chosen = $null
foreach ($p in $profiles) {
  $ip = @(Get-NetIPAddress -InterfaceIndex $p.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '169.254.*' }) | Select-Object -First 1
  if ($null -ne $ip -and $null -eq $chosen) { $chosen = @{ Profile = $p; Ip = $ip } }
}
if ($null -eq $chosen) { throw 'Ninguna conexión del runner tiene una dirección IPv4.' }
$subnet = Get-Ipv4Network -IPAddress $chosen.Ip.IPAddress -PrefixLength ([int]$chosen.Ip.PrefixLength)
Write-Host "Red elegida: interfaz $($chosen.Profile.InterfaceIndex), IP $($chosen.Ip.IPAddress), subred $subnet"

if (-not (Test-Path "${KeyDrive}:\")) { throw "No existe la unidad ${KeyDrive}: para hacer de pendrive de la clave." }
if ($KeyDrive.ToUpperInvariant() -eq ([string]$env:SystemDrive).TrimEnd(':').ToUpperInvariant()) { throw 'La unidad del pendrive de prueba no puede ser la del sistema.' }
if (Test-Path "${KeyDrive}:\clave-copias-kiosco.txt") { Remove-Item -LiteralPath "${KeyDrive}:\clave-copias-kiosco.txt" -Force }

$answers = [System.IO.File]::ReadAllText($AnswerTemplate, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$answers.'windows.network.choice' = [string]$chosen.Profile.InterfaceIndex
$answers.'windows.network.subnet' = $subnet
$answers.'test.keyDrive' = $KeyDrive.ToUpperInvariant()
$answers.'backup.keydrive' = $KeyDrive.ToUpperInvariant()
$json = $answers | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($AnswerOut, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Respuestas del job: $AnswerOut"
