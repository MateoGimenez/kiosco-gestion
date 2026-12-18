<#
  Tailscale en la PC del kiosco (ADR 009, sección 4, pasos 4, 5 y 7). Se corre como Administrador de Windows, y como el MISMO
  administrador que prendió Tailscale (el modo desatendido deja la configuración en manos de ese usuario). Se puede volver a correr.

  Qué hace:
    1. Aplica `tailscale set` con todo lo prohibido apagado: sin SSH, sin exit node, sin rutas anunciadas ni aceptadas, sin
       conector de aplicaciones, sin servidor de relay, sin informe de postura, sin control remoto total (remote-config), sin interfaz web; actualización
       automática prendida. Modo desatendido prendido. "Shields up" apagado (si no, `tailscale serve` no recibiría nada).
    2. Configura `tailscale serve --bg --yes --https=443 http://127.0.0.1:<REMOTE_PORT>` (HTTPS en el 443 hacia la puerta
       REMOTA de la API; nunca hacia la local). NUNCA usa `tailscale funnel`.
    3. VERIFICA que quedó exactamente así (`tailscale serve status --json` y `tailscale debug prefs`). Si algo no coincide,
       APAGA lo publicado, falla con un mensaje y sale con código 1 (nunca queda serve prendido sin validar).
    Falla cerrado: si antes ya había algo publicado que no es la configuración esperada, no toca nada (se revisa y se corre
    a mano `tailscale serve reset`). Se niega si no existe el .env, si REMOTE_ENABLED no es true o si REMOTE_HOST no es el
    nombre de Tailscale de la PC. Solo usa el tailscale.exe de Program Files, con firma válida de Tailscale Inc.

  Del .env solo lee REMOTE_ENABLED, REMOTE_HOST, REMOTE_PORT y REMOTE_BIND (el resto tiene contraseñas y no se lee ni se muestra).
  No toca el firewall de Windows (ADR 009, sección 4, paso 6).

  Uso:
    powershell -ExecutionPolicy Bypass -File deploy\windows\tailscale-setup.ps1
#>
[CmdletBinding()]
param(
  [string]$AppDir = 'C:\kiosco\app'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Hay que correr este script como Administrador.'
  }
}

# Ruta de tailscale.exe: SOLO la carpeta de instalación (no el PATH: un tailscale.exe puesto en otro lado correría como
# administrador) y con firma digital válida de Tailscale Inc.
function Get-TailscaleExe {
  $exe = Join-Path ${env:ProgramFiles} 'Tailscale\tailscale.exe'
  if (-not (Test-Path -LiteralPath $exe)) {
    throw "No se encontró $exe. Instalá Tailscale con el instalador oficial (ADR 009, sección 4, pasos 1 y 2) y volvé a correr este script."
  }
  $signature = Get-AuthenticodeSignature -LiteralPath $exe
  if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate -or $signature.SignerCertificate.Subject -notlike '*Tailscale Inc.*') {
    throw "$exe no tiene la firma digital válida de Tailscale Inc. No se sigue: reinstalá Tailscale con el instalador oficial."
  }
  return $exe
}

# Corre tailscale.exe y devuelve lo que escribió (texto). Si termina con error, corta.
function Invoke-Tailscale {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)
  $output = & $script:Tailscale @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Falló: tailscale $($Arguments -join ' ') (código $LASTEXITCODE)." }
  return ($output | Out-String)
}

function ConvertFrom-JsonText {
  param([string]$Text, [string]$What)
  if ([string]::IsNullOrWhiteSpace($Text)) { return (New-Object PSObject) }
  try { return ($Text | ConvertFrom-Json) } catch { throw "No se pudo leer la salida de $What como JSON." }
}

# Propiedad de un objeto JSON, o $null si no existe (con StrictMode, acceder a una que falta corta).
function Get-Prop {
  param($Object, [string]$Name)
  if ($null -eq $Object) { return $null }
  $prop = $Object.PSObject.Properties[$Name]
  if ($null -eq $prop) { return $null }
  return $prop.Value
}

# Nombres de las propiedades de un objeto JSON (por ejemplo, los puertos o rutas configurados).
function Get-Names {
  param($Object)
  if ($null -eq $Object) { return @() }
  return @($Object.PSObject.Properties | ForEach-Object { $_.Name })
}

# Una lista JSON vacía llega como $null o como arreglo sin elementos.
function Test-EmptyList {
  param($Value)
  return (@($Value | Where-Object { $null -ne $_ -and "$_" -ne '' }).Count -eq 0)
}

# Del .env se leen SOLO las variables REMOTE_*: el resto del archivo tiene contraseñas y no se toca.
function Read-RemoteEnv {
  param([string]$Path)
  $values = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $values }
  foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8)) {
    if ($line -match '^\s*(REMOTE_(?:ENABLED|HOST|PORT|BIND))\s*=\s*(.*?)\s*$') {
      $key = $Matches[1]
      $value = $Matches[2]
      if ($value -match '^"(.*)"$' -or $value -match "^'(.*)'$") { $value = $Matches[1] }
      else { $value = ($value -replace '\s+#.*$', '').Trim() }
      $values[$key] = $value
    }
  }
  return $values
}

# Qué tiene que mostrar `tailscale serve status --json`: un solo HTTPS en el 443, un solo destino "/" y nada más.
function Test-ServeConfig {
  param($Config, [string]$DnsName, [string]$ExpectedProxy)
  $problems = New-Object System.Collections.Generic.List[string]

  $tcp = Get-Prop $Config 'TCP'
  $ports = @(Get-Names $tcp)
  if ($ports.Count -ne 1 -or $ports[0] -ne '443') {
    $problems.Add("Tiene que haber un solo puerto (443) y hay: $(if ($ports.Count -eq 0) { 'ninguno' } else { $ports -join ', ' }).")
  } else {
    $handler = Get-Prop $tcp '443'
    if ((Get-Prop $handler 'HTTPS') -ne $true) { $problems.Add('El puerto 443 no está como HTTPS.') }
    foreach ($field in 'HTTP', 'TCPForward', 'TerminateTLS') {
      $value = Get-Prop $handler $field
      if ($value -eq $true -or ($value -is [string] -and $value -ne '')) {
        $problems.Add("El puerto 443 tiene configurado $field (no se permite: nada de --tcp ni --tls-terminated-tcp).")
      }
    }
  }

  $web = Get-Prop $Config 'Web'
  $hosts = @(Get-Names $web)
  if ($hosts.Count -ne 1 -or $hosts[0] -ne "${DnsName}:443") {
    $problems.Add("Tiene que haber un solo sitio (${DnsName}:443) y hay: $(if ($hosts.Count -eq 0) { 'ninguno' } else { $hosts -join ', ' }).")
  } else {
    $handlers = Get-Prop (Get-Prop $web $hosts[0]) 'Handlers'
    $paths = @(Get-Names $handlers)
    if ($paths.Count -ne 1 -or $paths[0] -ne '/') {
      $problems.Add("Tiene que haber un solo destino para '/' y hay: $(if ($paths.Count -eq 0) { 'ninguno' } else { $paths -join ', ' }).")
    } else {
      $route = Get-Prop $handlers '/'
      if ((Get-Prop $route 'Proxy') -ne $ExpectedProxy) {
        $problems.Add("El destino de '/' tiene que ser $ExpectedProxy y es: '$(Get-Prop $route 'Proxy')'.")
      }
      foreach ($field in 'Path', 'Text', 'Redirect') {
        if (-not [string]::IsNullOrEmpty([string](Get-Prop $route $field))) {
          $problems.Add("La ruta '/' tiene configurado $field (solo se permite el proxy).")
        }
      }
    }
  }

  $funnel = Get-Prop $Config 'AllowFunnel'
  foreach ($name in (Get-Names $funnel)) {
    if ((Get-Prop $funnel $name) -eq $true) { $problems.Add("FUNNEL ACTIVADO en $name: publica el sistema en internet.") }
  }
  if (@(Get-Names (Get-Prop $Config 'Services')).Count -gt 0) { $problems.Add('Hay servicios de Tailscale configurados (no se usan).') }
  if (@(Get-Names (Get-Prop $Config 'Foreground')).Count -gt 0) { $problems.Add('Hay una configuración de serve en primer plano (no se usa).') }
  return , $problems
}

# Qué tiene que mostrar `tailscale debug prefs` (lo que `tailscale set` dejó, y nada anunciado).
function Test-Prefs {
  param($Prefs)
  $problems = New-Object System.Collections.Generic.List[string]
  if ((Get-Prop $Prefs 'RunSSH') -ne $false) { $problems.Add('RunSSH tiene que ser false (Tailscale SSH apagado).') }
  if ((Get-Prop $Prefs 'RouteAll') -ne $false) { $problems.Add('RouteAll tiene que ser false (no aceptar rutas de otros equipos).') }
  if ((Get-Prop $Prefs 'ForceDaemon') -ne $true) { $problems.Add('ForceDaemon tiene que ser true (modo desatendido).') }
  if (-not (Test-EmptyList (Get-Prop $Prefs 'AdvertiseRoutes'))) { $problems.Add('AdvertiseRoutes tiene que estar vacío (no anunciar rutas ni exit node).') }
  if (-not [string]::IsNullOrEmpty([string](Get-Prop $Prefs 'ExitNodeID'))) { $problems.Add('ExitNodeID tiene que estar vacío (no usar exit node).') }
  if (-not [string]::IsNullOrEmpty([string](Get-Prop $Prefs 'ExitNodeIP'))) { $problems.Add('ExitNodeIP tiene que estar vacío (no usar exit node).') }
  if ((Get-Prop $Prefs 'RunWebClient') -ne $false) { $problems.Add('RunWebClient tiene que ser false (interfaz web apagada).') }
  if ($null -ne (Get-Prop $Prefs 'RelayServerPort')) { $problems.Add('RelayServerPort tiene que estar vacío (sin servidor de relay).') }
  if ((Get-Prop $Prefs 'ShieldsUp') -ne $false) { $problems.Add('ShieldsUp tiene que ser false (si no, tailscale serve no recibe pedidos).') }
  if ((Get-Prop $Prefs 'PostureChecking') -ne $false) { $problems.Add('PostureChecking tiene que ser false (sin informe de postura).') }
  if ((Get-Prop $Prefs 'RemoteConfig') -ne $false) { $problems.Add('RemoteConfig tiene que ser false (sin control remoto total desde la consola).') }
  $autoUpdate = Get-Prop $Prefs 'AutoUpdate'
  if ((Get-Prop $autoUpdate 'Apply') -ne $true) { $problems.Add('AutoUpdate.Apply tiene que ser true (actualización automática).') }
  if ((Get-Prop $autoUpdate 'Check') -ne $true) { $problems.Add('AutoUpdate.Check tiene que ser true (la actualización automática lo necesita).') }
  if (-not (Test-EmptyList (Get-Prop $Prefs 'AdvertiseServices'))) { $problems.Add('AdvertiseServices tiene que estar vacío.') }
  if ((Get-Prop (Get-Prop $Prefs 'AppConnector') 'Advertise') -ne $false) { $problems.Add('AppConnector.Advertise tiene que ser false (sin conector de aplicaciones).') }
  return , $problems
}

Assert-Admin
$script:Tailscale = Get-TailscaleExe

# --- .env: solo REMOTE_*. El .env se prepara ANTES de correr este script (ADR 009, sección 4, paso 5) ---
$envPath = Join-Path $AppDir '.env'
if (-not (Test-Path -LiteralPath $envPath)) {
  throw "No se encontró $envPath. Primero se crea el .env con REMOTE_ENABLED=true y REMOTE_HOST=<nombre de Tailscale de la PC> y después se corre este script."
}
$remote = Read-RemoteEnv -Path $envPath
if (-not $remote.ContainsKey('REMOTE_ENABLED') -or $remote['REMOTE_ENABLED'] -ne 'true') {
  throw 'REMOTE_ENABLED tiene que ser true en el .env (la puerta remota está apagada). Corregilo y volvé a correr este script.'
}
$port = 3001
if ($remote.ContainsKey('REMOTE_PORT') -and $remote['REMOTE_PORT'] -ne '') {
  if ($remote['REMOTE_PORT'] -notmatch '^\d{1,5}$' -or [int]$remote['REMOTE_PORT'] -lt 1 -or [int]$remote['REMOTE_PORT'] -gt 65535) {
    throw 'REMOTE_PORT del .env no es un puerto válido (1 a 65535).'
  }
  $port = [int]$remote['REMOTE_PORT']
}
if ($remote.ContainsKey('REMOTE_BIND') -and $remote['REMOTE_BIND'] -ne '' -and $remote['REMOTE_BIND'] -ne '127.0.0.1') {
  throw "REMOTE_BIND del .env es '$($remote['REMOTE_BIND'])': para tailscale serve tiene que ser 127.0.0.1."
}
$proxy = "http://127.0.0.1:$port"

# --- Estado de Tailscale: conectado y con nombre ---
$status = ConvertFrom-JsonText -Text (Invoke-Tailscale @('status', '--json')) -What 'tailscale status'
if ((Get-Prop $status 'BackendState') -ne 'Running') {
  throw "Tailscale no está conectado (estado: $(Get-Prop $status 'BackendState')). Entrá a Tailscale con la cuenta del dueño (ADR 009, sección 4, paso 2)."
}
$self = Get-Prop $status 'Self'
$dnsName = ([string](Get-Prop $self 'DNSName')).TrimEnd('.').ToLowerInvariant()
if ($dnsName -eq '') {
  throw 'Tailscale no informa el nombre de esta PC (DNSName). Prendé MagicDNS y HTTPS en la consola de Tailscale.'
}
$configuredHost = if ($remote.ContainsKey('REMOTE_HOST')) { $remote['REMOTE_HOST'].TrimEnd('.').ToLowerInvariant() } else { '' }
if ($configuredHost -ne $dnsName) {
  throw "REMOTE_HOST del .env ('$configuredHost') no coincide con el nombre de Tailscale de esta PC ('$dnsName'). Desde afuera se vería HOST_NOT_ALLOWED. Corregilo y volvé a correr este script."
}

# --- Falla CERRADO: si ya hay algo publicado y no es exactamente lo esperado, no se mezcla ---
$before = ConvertFrom-JsonText -Text (Invoke-Tailscale @('serve', 'status', '--json')) -What 'tailscale serve status'
$beforeEmpty = $true
foreach ($section in 'TCP', 'Web', 'Services', 'Foreground', 'AllowFunnel') {
  if (@(Get-Names (Get-Prop $before $section)).Count -gt 0) { $beforeEmpty = $false }
}
if (-not $beforeEmpty) {
  $existing = Test-ServeConfig -Config $before -DnsName $dnsName -ExpectedProxy $proxy
  if ($existing.Count -gt 0) {
    foreach ($p in $existing) { Write-Host "  - $p" -ForegroundColor Red }
    throw 'Ya hay algo publicado con tailscale serve/funnel que no es la configuración esperada (ver arriba). No se toca nada. Revisalo y, si corresponde, corré a mano: tailscale serve reset  y después volvé a correr este script.'
  }
}

# A partir de acá, si algo falla, lo publicado se apaga antes de salir: nunca queda serve prendido sin validar.
$serveTouched = -not $beforeEmpty
$ok = $false
try {
  # --- 1. tailscale set ---
  Write-Host '1/3 Configuración de Tailscale (tailscale set)...'
  # NO se aplica --accept-dns=false: el ADR 009 dice que se agrega solo si la prueba en la máquina virtual (sección 12) lo
  # aprueba, porque puede impedir que serve consiga el certificado de *.ts.net.
  Invoke-Tailscale @(
    'set',
    '--unattended=true',
    '--accept-routes=false',
    '--ssh=false',
    '--advertise-exit-node=false',
    '--advertise-routes=',
    '--advertise-connector=false',
    '--relay-server-port=',
    '--report-posture=false',
    '--exit-node=',
    '--shields-up=false',
    '--webclient=false',
    '--auto-update=true',
    '--remote-config=false'
  ) | Out-Null

  # --- 2. tailscale serve ---
  Write-Host "2/3 HTTPS en el 443 hacia $proxy (tailscale serve)..."
  $serveTouched = $true
  Invoke-Tailscale @('serve', '--bg', '--yes', '--https=443', $proxy) | Out-Null

  # --- 3. Verificación ---
  Write-Host '3/3 Verificación...'
  $serveNow = ConvertFrom-JsonText -Text (Invoke-Tailscale @('serve', 'status', '--json')) -What 'tailscale serve status'
  $prefsNow = ConvertFrom-JsonText -Text (Invoke-Tailscale @('debug', 'prefs')) -What 'tailscale debug prefs'
  $problems = New-Object System.Collections.Generic.List[string]
  foreach ($p in (Test-ServeConfig -Config $serveNow -DnsName $dnsName -ExpectedProxy $proxy)) { $problems.Add("serve: $p") }
  foreach ($p in (Test-Prefs -Prefs $prefsNow)) { $problems.Add("configuración: $p") }
  if ($problems.Count -gt 0) {
    foreach ($p in $problems) { Write-Host "  - $p" -ForegroundColor Red }
    throw 'La configuración de Tailscale NO quedó como corresponde (ver arriba).'
  }
  $ok = $true
} finally {
  # Corre también con Ctrl+C. En el camino exitoso no apaga nada; si no se llegó a validar bien, apaga lo publicado.
  if (-not $ok -and $serveTouched) {
    Write-Host 'Se apaga lo publicado con tailscale serve antes de salir...' -ForegroundColor Yellow
    try {
      if ($beforeEmpty) { & $script:Tailscale serve reset } else { & $script:Tailscale serve --https=443 off }
      # Un programa externo que falla no lanza excepción: se mira el código de salida.
      if ($LASTEXITCODE -ne 0) { throw 'serve no se apagó' }
    } catch {
      Write-Host 'No se pudo apagar serve. Corré a mano: tailscale serve reset' -ForegroundColor Red
    }
  }
}
Write-Host "Tailscale quedó bien: https://$dnsName -> $proxy (solo para el tailnet, sin Funnel)." -ForegroundColor Green

Write-Host ''
Write-Host 'Estado de tailscale serve:'
& $script:Tailscale serve status
