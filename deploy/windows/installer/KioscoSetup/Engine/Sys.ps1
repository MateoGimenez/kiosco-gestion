# Envoltorios finos sobre Windows (registro, servicios, usuarios, discos). Existen para dos cosas:
#   1) llamar a cada cmdlet CON el nombre de su módulo (M4: una función o alias con el mismo nombre no lo reemplaza);
#   2) que las pruebas (Pester) puedan simularlos con Mock sin tocar la PC.
# No tienen lógica de negocio.

function Get-SetupRegistryValue {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$Name)
  try {
    $item = Microsoft.PowerShell.Management\Get-ItemProperty -LiteralPath $Path -Name $Name -ErrorAction Stop
    return $item.$Name
  } catch {
    # Clave o valor inexistente: para el motor es lo mismo que "no está puesto".
    return $null
  }
}

function Get-SetupRegistrySubKeyName {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  try {
    @(Microsoft.PowerShell.Management\Get-ChildItem -LiteralPath $Path -ErrorAction Stop | ForEach-Object { $_.PSChildName })
  } catch {
    @()
  }
}

function Set-SetupRegistryValue {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)]$Value, [string]$Type = 'DWord')
  if (-not (Microsoft.PowerShell.Management\Test-Path -LiteralPath $Path)) {
    [void](Microsoft.PowerShell.Management\New-Item -Path $Path -Force)
  }
  [void](Microsoft.PowerShell.Management\New-ItemProperty -LiteralPath $Path -Name $Name -Value $Value -PropertyType $Type -Force)
}

function Test-SetupIsAdministrator {
  [OutputType([bool])]
  param()
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-SetupLanguageMode {
  [OutputType([string])]
  param()
  $ExecutionContext.SessionState.LanguageMode.ToString()
}

function Get-SetupOsInfo {
  param()
  [pscustomobject]@{
    Is64BitProcess   = [Environment]::Is64BitProcess
    Is64BitOs        = [Environment]::Is64BitOperatingSystem
    MajorVersion     = [Environment]::OSVersion.Version.Major
    Build            = [Environment]::OSVersion.Version.Build
    PowerShellVersion = $PSVersionTable.PSVersion.ToString()
  }
}

function Get-SetupService {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name)
  $svc = Microsoft.PowerShell.Management\Get-Service -Name $Name -ErrorAction SilentlyContinue
  if (-not $svc) { return $null }
  [pscustomobject]@{ Name = $svc.Name; Status = $svc.Status.ToString(); StartType = $svc.StartType.ToString() }
}

function Find-SetupServiceByPattern {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Pattern)
  @(Microsoft.PowerShell.Management\Get-Service -Name $Pattern -ErrorAction SilentlyContinue | ForEach-Object {
      [pscustomobject]@{ Name = $_.Name; Status = $_.Status.ToString(); StartType = $_.StartType.ToString() }
    })
}

function Get-SetupServiceImagePath {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name)
  Get-SetupRegistryValue -Path "HKLM:\SYSTEM\CurrentControlSet\Services\$Name" -Name 'ImagePath'
}

function Set-SetupServiceStartMode {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name, [Parameter(Mandatory = $true)][ValidateSet('Automatic', 'Manual', 'Disabled')][string]$Mode)
  Microsoft.PowerShell.Management\Set-Service -Name $Name -StartupType $Mode
}

function Stop-SetupService {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name, [int]$TimeoutSeconds = 60)
  $svc = Microsoft.PowerShell.Management\Get-Service -Name $Name -ErrorAction SilentlyContinue
  if (-not $svc -or $svc.Status -eq 'Stopped') { return }
  Microsoft.PowerShell.Management\Stop-Service -Name $Name -Force -ErrorAction Stop
  $svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds($TimeoutSeconds))
}

function Start-SetupService {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name, [int]$TimeoutSeconds = 60)
  Microsoft.PowerShell.Management\Start-Service -Name $Name -ErrorAction Stop
  (Microsoft.PowerShell.Management\Get-Service -Name $Name).WaitForStatus('Running', [TimeSpan]::FromSeconds($TimeoutSeconds))
}

# Reinicio REAL (parar y arrancar): corta todas las conexiones abiertas (8.2 paso 7).
function Restart-SetupService {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name, [int]$TimeoutSeconds = 90)
  Stop-SetupService -Name $Name -TimeoutSeconds $TimeoutSeconds
  Start-SetupService -Name $Name -TimeoutSeconds $TimeoutSeconds
}

function Get-SetupRemovableDrive {
  [CmdletBinding()]
  param()
  $vols = @(Storage\Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveType -eq 'Removable' -and $_.DriveLetter })
  foreach ($v in $vols) {
    $serial = ''
    $disk = CimCmdlets\Get-CimInstance -ClassName Win32_LogicalDisk -Filter ("DeviceID='{0}:'" -f $v.DriveLetter) -ErrorAction SilentlyContinue
    if ($disk) { $serial = [string]$disk.VolumeSerialNumber }
    [pscustomobject]@{ Letter = [string]$v.DriveLetter; Label = [string]$v.FileSystemLabel; SizeGB = [math]::Round($v.Size / 1GB, 1); Serial = $serial }
  }
  # Modo de pruebas (CI): un runner no tiene pendrives; el archivo de respuestas puede nombrar una unidad que hace de pendrive.
  $testLetter = [string](Get-SetupTestSetting -Name 'keyDrive')
  if ($testLetter -match '^[A-Za-z]$' -and @($vols | Where-Object { [string]$_.DriveLetter -eq $testLetter }).Count -eq 0) {
    $disk = CimCmdlets\Get-CimInstance -ClassName Win32_LogicalDisk -Filter ("DeviceID='{0}:'" -f $testLetter) -ErrorAction SilentlyContinue
    if ($disk) {
      [pscustomobject]@{ Letter = $testLetter.ToUpperInvariant(); Label = 'PENDRIVE-DE-PRUEBA'; SizeGB = [math]::Round([double]$disk.Size / 1GB, 1); Serial = [string]$disk.VolumeSerialNumber }
    }
  }
}

function Get-SetupLocalUser {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name)
  $u = Microsoft.PowerShell.LocalAccounts\Get-LocalUser -Name $Name -ErrorAction SilentlyContinue
  if (-not $u) { return $null }
  [pscustomobject]@{ Name = $u.Name; Enabled = [bool]$u.Enabled; Sid = $u.SID.Value; PasswordNeverExpires = ($null -eq $u.PasswordExpires) }
}

function Test-SetupLocalUserIsAdministrator {
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][string]$Sid)
  $members = @(Microsoft.PowerShell.LocalAccounts\Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue)
  foreach ($m in $members) { if ($m.SID.Value -eq $Sid) { return $true } }
  $false
}

# GET simple a la API; devuelve el texto o $null si no responde.
function Get-SetupHttpText {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Url, [int]$TimeoutSeconds = 5)
  try {
    $r = Microsoft.PowerShell.Utility\Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSeconds -ErrorAction Stop
    return [string]$r.Content
  } catch {
    return $null
  }
}

# Espera a que /api/health responda ok (reintentos cada 2 s).
function Wait-SetupHealth {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][string]$Url, [int]$TimeoutSeconds = 60)
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  do {
    $text = Get-SetupHttpText -Url $Url
    if ($null -ne $text -and $text -match '"status"\s*:\s*"ok"') { return $true }
    Microsoft.PowerShell.Utility\Start-Sleep -Seconds 2
  } while ([DateTime]::UtcNow -lt $deadline)
  $false
}

function Get-SetupNow {
  [OutputType([DateTime])]
  param()
  try {
    [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, 'Argentina Standard Time')
  } catch {
    Get-Date
  }
}

# --- Red, región, hora y firewall -------------------------------------------------------------------------------------

function Get-SetupNetworkProfile {
  [CmdletBinding()]
  param()
  @(NetConnection\Get-NetConnectionProfile | ForEach-Object {
      [pscustomobject]@{ Name = $_.Name; InterfaceIndex = [int]$_.InterfaceIndex; InterfaceAlias = [string]$_.InterfaceAlias; NetworkCategory = $_.NetworkCategory.ToString() }
    })
}

function Set-SetupNetworkPrivate {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][int]$InterfaceIndex)
  NetConnection\Set-NetConnectionProfile -InterfaceIndex $InterfaceIndex -NetworkCategory Private
}

function Get-SetupIPv4 {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][int]$InterfaceIndex)
  @(NetTCPIP\Get-NetIPAddress -InterfaceIndex $InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notlike '169.254.*' } |
      ForEach-Object { [pscustomobject]@{ IPAddress = [string]$_.IPAddress; PrefixLength = [int]$_.PrefixLength } })
}

function Get-SetupTimeZoneId { [OutputType([string])] param() (Microsoft.PowerShell.Management\Get-TimeZone).Id }
function Set-SetupTimeZoneId { [CmdletBinding()] param([Parameter(Mandatory = $true)][string]$Id) Microsoft.PowerShell.Management\Set-TimeZone -Id $Id }

# Argentina para el administrador y para la pantalla de bienvenida y las cuentas nuevas. Windows 11 trae
# Copy-UserInternationalSettingsToSystem; en Windows 10 se usa control.exe con un XML sin datos sensibles. PROBAR EN VM.
function Set-SetupRegionArgentina {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$ScratchDir)
  International\Set-WinHomeLocation -GeoId 11
  International\Set-Culture -CultureInfo 'es-AR'
  if (Get-Command -Name 'Copy-UserInternationalSettingsToSystem' -Module International -ErrorAction SilentlyContinue) {
    International\Copy-UserInternationalSettingsToSystem -WelcomeScreen $true -NewUser $true
  } else {
    $xml = Join-Path $ScratchDir 'region-es-AR.xml'
    $text = '<gs:GlobalizationServices xmlns:gs="urn:longhornGlobalizationUnattend"><gs:UserList><gs:User UserID="Current" CopySettingsToSystemAcct="true" CopySettingsToDefaultUserAcct="true"/></gs:UserList></gs:GlobalizationServices>'
    [System.IO.File]::WriteAllText($xml, $text, (New-Object System.Text.UTF8Encoding($false)))
    $r = Invoke-SetupNative -FilePath ([System.IO.Path]::Combine($env:SystemRoot, 'System32\control.exe')) -ArgumentList @('intl.cpl,,/f:"' + $xml + '"')
    if ($r.ExitCode -ne 0) { throw 'No se pudo copiar la configuración regional a las cuentas nuevas.' }
  }
}

# Reglas de entrada habilitadas que permiten tráfico, con sus filtros de puerto, programa y dirección ya unidos.
function Get-SetupInboundAllowRule {
  [CmdletBinding()]
  param()
  $rules = @(NetSecurity\Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow)
  $ports = @{}; foreach ($f in @(NetSecurity\Get-NetFirewallPortFilter -All)) { $ports[$f.InstanceID] = $f }
  $apps = @{}; foreach ($f in @(NetSecurity\Get-NetFirewallApplicationFilter -All)) { $apps[$f.InstanceID] = $f }
  $addr = @{}; foreach ($f in @(NetSecurity\Get-NetFirewallAddressFilter -All)) { $addr[$f.InstanceID] = $f }
  foreach ($r in $rules) {
    $p = $ports[$r.InstanceID]; $a = $apps[$r.InstanceID]; $d = $addr[$r.InstanceID]
    [pscustomobject]@{
      DisplayName = [string]$r.DisplayName; Profile = [string]$r.Profile
      Protocol = $(if ($p) { [string]$p.Protocol } else { 'Any' })
      LocalPort = $(if ($p) { @($p.LocalPort | ForEach-Object { [string]$_ }) } else { @('Any') })
      Program = $(if ($a) { [string]$a.Program } else { 'Any' })
      RemoteAddress = $(if ($d) { @($d.RemoteAddress | ForEach-Object { [string]$_ }) } else { @('Any') })
    }
  }
}

# Mensajes de los eventos 4103 y 4104 del registro de PowerShell desde una hora (B7). Vacío si el registro está apagado.
function Get-SetupPowerShellEventText {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][DateTime]$Since)
  $filter = @{ LogName = 'Microsoft-Windows-PowerShell/Operational'; Id = @(4103, 4104); StartTime = $Since }
  @(Microsoft.PowerShell.Diagnostics\Get-WinEvent -FilterHashtable $filter -MaxEvents 5000 -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.Message })
}
