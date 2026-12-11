<#
  Firewall de Windows para el kiosco (ADR 006, sección 5): UNA sola regla de entrada nueva, TCP en el puerto local de la
  API, perfil Privado, y solo desde la subred del WiFi del local (la misma de LOCAL_CIDRS). Ninguna regla para PostgreSQL
  (5432) ni para la puerta remota (3001, solo escucha en la propia PC). Si el instalador de PostgreSQL abrió el 5432, esa
  regla se borra. También se borran las reglas de entrada de PROGRAMA `node.exe` (las que crea Windows cuando alguien
  acepta el aviso "Permitir acceso" al arrancar Node: abrirían la API a cualquier red y puerto). Se corre como
  Administrador. Se puede volver a correr.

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

if ($Subnet -notmatch '^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$') { throw 'La subred tiene que ser como 192.168.1.0/24.' }
if ($Subnet -match '^0\.0\.0\.0/') { throw 'La subred no puede ser todo internet.' }

$name = 'Kiosco - API (WiFi del local)'
Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port `
  -RemoteAddress $Subnet -Profile Private | Out-Null

# Nadie de afuera de la PC le habla a la base: se borran las reglas de PostgreSQL (5432) que haya dejado el instalador.
Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue | ForEach-Object {
  $rule = $_
  $ports = $rule | Get-NetFirewallPortFilter
  if ($ports.LocalPort -contains '5432') {
    Write-Host "Se borra la regla '$($rule.DisplayName)' (puerto 5432)."
    $rule | Remove-NetFirewallRule
  }
}

# Windows crea solo reglas de entrada por PROGRAMA (node.exe) si alguien acepta el aviso de firewall: dejan pasar a Node en
# cualquier puerto y red, y pisan la regla de la subred. Se borran (la única que vale es la de arriba).
Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue | ForEach-Object {
  $rule = $_
  $app = $rule | Get-NetFirewallApplicationFilter
  if ($app.Program -and $app.Program -match '(^|\\)node\.exe$') {
    Write-Host "Se borra la regla '$($rule.DisplayName)' (programa $($app.Program))."
    $rule | Remove-NetFirewallRule
  }
}

Write-Host "Regla creada: TCP $Port, perfil Privado, solo desde $Subnet."
Write-Host 'Recordá: la red WiFi del local tiene que estar marcada como "Privada" en Windows.'
