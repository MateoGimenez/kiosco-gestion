<#
  Firewall de Windows para el kiosco (ADR 006, sección 5; ADR 009 8.3, error 6): UNA sola regla de entrada nueva, TCP en el
  puerto local de la API, perfil Privado, y solo desde la subred del WiFi del local (la misma de LOCAL_CIDRS). Ninguna regla
  para PostgreSQL (5432) ni para la puerta remota (3001, solo escucha en la propia PC). Se borran:
    - las reglas de entrada del 5432 (las deja el instalador de PostgreSQL);
    - las reglas de entrada de PROGRAMA `node.exe`, `postgres.exe` y `pg_ctl.exe` (las que crea Windows cuando alguien acepta el
      aviso "Permitir acceso": abrirían la API o la base a cualquier red y puerto);
    - cualquier OTRA regla de entrada habilitada que permita el 3000 o el 3001 (solo vale la del kiosco, de arriba).
  Al final comprueba, mirando todas las reglas de entrada habilitadas, que no quedó ninguna de esas; si quedó, frena.
  Se corre como Administrador. Se puede volver a correr.

  Uso:
    powershell -ExecutionPolicy Bypass -File deploy\windows\firewall.ps1 -Subnet 192.168.1.0/24
#>
[CmdletBinding()]
param(
  # Subred del WiFi del personal, en formato CIDR (la misma que LOCAL_CIDRS, sin la propia PC).
  [Parameter(Mandatory = $true)][string]$Subnet,
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot 'lib\KioscoCommon.psm1') -Force -DisableNameChecking

if ($Subnet -notmatch '^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$') { throw 'La subred tiene que ser como 192.168.1.0/24.' }
if ($Subnet -match '^0\.0\.0\.0/') { throw 'La subred no puede ser todo internet.' }

$name = 'Kiosco - API (WiFi del local)'
# Programas que nunca deben tener una regla propia de entrada.
$blockedPrograms = '(^|\\)(node|postgres|pg_ctl)\.exe$'
# Puertos que solo puede abrir la regla del kiosco (la API) y los que no puede abrir nadie (la base).
$guardedPorts = @(3000, 3001)
$forbiddenPorts = @(5432)

Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule

# Reglas de entrada que cumplen alguno de los criterios de borrado. Devuelve objetos con la regla y el motivo.
function Get-OffendingRule {
  param([string]$KeepName)
  foreach ($rule in @(Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue)) {
    if ($rule.DisplayName -eq $KeepName) { continue }
    $ports = $rule | Get-NetFirewallPortFilter
    $app = $rule | Get-NetFirewallApplicationFilter
    $isAllowEnabled = ($rule.Enabled -eq 'True') -and ($rule.Action -eq 'Allow')

    $why = $null
    foreach ($p in $forbiddenPorts) {
      if (Test-PortInSpec -Spec @($ports.LocalPort) -Port $p) { $why = "puerto $p" }
    }
    if (-not $why -and $isAllowEnabled) {
      foreach ($p in $guardedPorts) {
        if (Test-PortInSpec -Spec @($ports.LocalPort) -Port $p) { $why = "puerto $p" }
      }
    }
    if (-not $why -and $app.Program -and ($app.Program -match $blockedPrograms)) { $why = "programa $($app.Program)" }
    if ($why) { [pscustomobject]@{ Rule = $rule; Reason = $why } }
  }
}

New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port `
  -RemoteAddress $Subnet -Profile Private | Out-Null

# Primero se borra y después se vuelve a mirar todo: así una regla que no se pudo borrar no pasa desapercibida.
foreach ($item in @(Get-OffendingRule -KeepName $name)) {
  Write-Host "Se borra la regla '$($item.Rule.DisplayName)' ($($item.Reason))."
  $item.Rule | Remove-NetFirewallRule
}
$left = @(Get-OffendingRule -KeepName $name)
if ($left.Count -gt 0) {
  $names = ($left | ForEach-Object { "'$($_.Rule.DisplayName)' ($($_.Reason))" }) -join ', '
  throw "Quedaron reglas de entrada que no corresponden: $names"
}

Write-Host "Regla creada: TCP $Port, perfil Privado, solo desde $Subnet."
Write-Host 'Recordá: la red WiFi del local tiene que estar marcada como "Privada" en Windows.'
