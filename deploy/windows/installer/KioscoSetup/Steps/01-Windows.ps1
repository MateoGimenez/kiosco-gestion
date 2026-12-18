# Grupo 1: guía 01, preparar la PC (ADR 009 6.6). Cada Verify mira el RESULTADO, no el comando.

# Red (dirección y prefijo) -> "a.b.c.d/p" de la subred. Pura, para probarla.
function Get-Ipv4Network {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][string]$IPAddress, [Parameter(Mandatory = $true)][int]$PrefixLength)
  $bytes = ([System.Net.IPAddress]::Parse($IPAddress)).GetAddressBytes()
  $out = @()
  for ($i = 0; $i -lt 4; $i++) {
    $bits = [Math]::Min(8, [Math]::Max(0, $PrefixLength - (8 * $i)))
    $maskOctet = (256 - [int][Math]::Pow(2, 8 - $bits)) -band 255
    $out += ([int]$bytes[$i] -band $maskOctet)
  }
  '{0}/{1}' -f ($out -join '.'), $PrefixLength
}

# firewall.ps1 y LOCAL_CIDRS: subred como 192.168.1.0/24; se rechaza todo internet y las redes demasiado grandes.
function Test-LocalSubnet {
  [CmdletBinding()]
  [OutputType([bool])]
  param([string]$Subnet)
  $m = [regex]::Match($Subnet, '^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})/(\d{1,2})$')
  if (-not $m.Success) { return $false }
  foreach ($i in 1..4) { if ([int]$m.Groups[$i].Value -gt 255) { return $false } }
  $p = [int]$m.Groups[5].Value
  ($p -ge 16 -and $p -le 30)
}

function Test-DailyUserPassword {
  param([System.Security.SecureString]$Password)
  if ($Password.Length -lt 8) { return (New-PasswordCheck $false 'Tiene que tener al menos 8 caracteres.') }
  New-PasswordCheck $true
}

function Get-WindowsStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'windows.timezone' -Title 'Zona horaria de Argentina' -Guide '01, paso 2' -Group 1 -Requires @('preflight.artifacts') `
    -Test { param($Ctx) New-TestResult -Status $(if ((Get-SetupTimeZoneId) -eq 'Argentina Standard Time') { 'Done' } else { 'NotDone' }) } `
    -Apply { param($Ctx) Set-SetupTimeZoneId -Id 'Argentina Standard Time' } `
    -Verify {
      param($Ctx)
      $id = Get-SetupTimeZoneId
      if ($id -ne 'Argentina Standard Time') { return (New-CheckResult -Ok $false -Message "La zona horaria es $id y tiene que ser Argentina Standard Time.") }
      New-CheckResult -Ok $true -Message 'Zona horaria: Argentina.'
    }

  New-SetupStep -Id 'windows.region' -Title 'Región y formato de Argentina' -Guide '01, paso 1' -Group 1 -Requires @('windows.timezone') `
    -Test {
      param($Ctx)
      $a = Get-SetupRegistryValue -Path 'HKCU:\Control Panel\International' -Name 'LocaleName'
      $b = Get-SetupRegistryValue -Path 'Registry::HKEY_USERS\.DEFAULT\Control Panel\International' -Name 'LocaleName'
      New-TestResult -Status $(if ($a -eq 'es-AR' -and $b -eq 'es-AR') { 'Done' } else { 'NotDone' })
    } `
    -Apply { param($Ctx) Set-SetupRegionArgentina -ScratchDir $Ctx.Paths.Staging } `
    -Verify {
      param($Ctx)
      $a = Get-SetupRegistryValue -Path 'HKCU:\Control Panel\International' -Name 'LocaleName'
      $b = Get-SetupRegistryValue -Path 'Registry::HKEY_USERS\.DEFAULT\Control Panel\International' -Name 'LocaleName'
      if ($a -ne 'es-AR') { return (New-CheckResult -Ok $false -Message "El formato regional del administrador es '$a' y tiene que ser es-AR.") }
      if ($b -ne 'es-AR') { return (New-CheckResult -Ok $false -Message "El formato regional de la pantalla de bienvenida y las cuentas nuevas es '$b' y tiene que ser es-AR.") }
      New-CheckResult -Ok $true -Message 'Región es-AR (administrador y cuentas nuevas).'
    }

  New-SetupStep -Id 'windows.faststartup' -Title 'Inicio rápido apagado' -Guide '01, paso 4' -Group 1 -Requires @('windows.region') `
    -Test {
      param($Ctx)
      $hiber = Get-SetupRegistryValue -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name 'HiberbootEnabled'
      $hib = Get-SetupRegistryValue -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' -Name 'HibernateEnabled'
      New-TestResult -Status $(if ($hiber -eq 0 -and $hib -eq 0) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      [void](Invoke-SetupNative -FilePath ([System.IO.Path]::Combine($env:SystemRoot, 'System32\powercfg.exe')) -ArgumentList @('/h', 'off') -ThrowOnError)
      Set-SetupRegistryValue -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name 'HiberbootEnabled' -Value 0
    } `
    -Verify {
      param($Ctx)
      $hiber = Get-SetupRegistryValue -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name 'HiberbootEnabled'
      $hib = Get-SetupRegistryValue -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' -Name 'HibernateEnabled'
      if ($hiber -ne 0 -or $hib -ne 0) { return (New-CheckResult -Ok $false -Message "El inicio rápido o la hibernación siguen prendidos (HiberbootEnabled=$hiber, HibernateEnabled=$hib).") }
      New-CheckResult -Ok $true -Message 'Inicio rápido e hibernación apagados.'
    }

  New-SetupStep -Id 'windows.sleep' -Title 'La PC no se suspende enchufada' -Guide '01, paso 5' -Group 1 -Requires @('windows.faststartup') `
    -Test { param($Ctx) New-TestResult -Status $(if ((Get-SleepTimeoutAc) -eq 0) { 'Done' } else { 'NotDone' }) } `
    -Apply {
      param($Ctx)
      [void](Invoke-SetupNative -FilePath ([System.IO.Path]::Combine($env:SystemRoot, 'System32\powercfg.exe')) -ArgumentList @('/change', 'standby-timeout-ac', '0') -ThrowOnError)
    } `
    -Verify {
      param($Ctx)
      $v = Get-SleepTimeoutAc
      if ($v -ne 0) { return (New-CheckResult -Ok $false -Message "La suspensión con corriente no está en 'nunca' (valor $v).") }
      New-CheckResult -Ok $true -Message 'Suspensión con corriente: nunca.'
    }

  New-SetupStep -Id 'windows.network' -Title 'Red del local como Privada' -Guide '01, paso 6' -Group 1 -Requires @('windows.sleep') `
    -Test {
      param($Ctx)
      $idx = Get-StateChoice -State $Ctx.State -Name 'net.interfaceIndex'
      $subnet = Get-StateChoice -State $Ctx.State -Name 'net.subnet'
      if ($null -eq $idx -or -not $subnet) { return (New-TestResult -Status NotDone) }
      New-TestResult -Status Done
    } `
    -Apply {
      param($Ctx)
      $profiles = @(Get-SetupNetworkProfile)
      if ($profiles.Count -eq 0) { throw 'Windows no ve ninguna conexión de red. Conectá la PC a la red del local y volvé a correr el instalador.' }
      if ($profiles.Count -eq 1) {
        $p = $profiles[0]
        if (-not (Confirm-SetupAction -Key 'windows.network.confirm' -Prompt "La red del local es '$($p.Name)' (interfaz $($p.InterfaceAlias)). ¿Es correcta?" -Default $true)) { throw 'Conectá la PC a la red del local y volvé a correr el instalador.' }
      } else {
        $choices = @($profiles | ForEach-Object { @{ Value = [string]$_.InterfaceIndex; Label = "$($_.Name) (interfaz $($_.InterfaceAlias), $($_.NetworkCategory))" } })
        $idx = Read-SetupChoice -Key 'windows.network.choice' -Prompt '¿Cuál es la red del local?' -Choices $choices
        $p = @($profiles | Where-Object { [string]$_.InterfaceIndex -eq $idx })[0]
      }
      if ($p.NetworkCategory -eq 'DomainAuthenticated') { throw "La red '$($p.Name)' es de dominio: el instalador no la cambia. Avisá al desarrollador." }
      Set-SetupNetworkPrivate -InterfaceIndex $p.InterfaceIndex
      $ip = @(Get-SetupIPv4 -InterfaceIndex $p.InterfaceIndex) | Select-Object -First 1
      if ($null -eq $ip) { throw "La interfaz $($p.InterfaceAlias) no tiene dirección IPv4." }
      $proposed = Get-Ipv4Network -IPAddress $ip.IPAddress -PrefixLength $ip.PrefixLength
      $subnet = Read-SetupText -Key 'windows.network.subnet' -Prompt "Subred del WiFi del local (la PC tiene $($ip.IPAddress))" -Default $proposed
      if (-not (Test-LocalSubnet -Subnet $subnet)) { throw "La subred '$subnet' no sirve: tiene que ser como 192.168.1.0/24 (prefijo entre 16 y 30)." }
      Set-StateChoice -State $Ctx.State -Name 'net.interfaceIndex' -Value $p.InterfaceIndex
      Set-StateChoice -State $Ctx.State -Name 'net.interfaceAlias' -Value $p.InterfaceAlias
      Set-StateChoice -State $Ctx.State -Name 'net.ip' -Value $ip.IPAddress
      Set-StateChoice -State $Ctx.State -Name 'net.subnet' -Value $subnet
    } `
    -Verify {
      param($Ctx)
      $idx = [int](Get-StateChoice -State $Ctx.State -Name 'net.interfaceIndex')
      $p = @(Get-SetupNetworkProfile | Where-Object { $_.InterfaceIndex -eq $idx }) | Select-Object -First 1
      if ($null -eq $p) { return (New-CheckResult -Ok $false -Message 'No se encuentra la conexión elegida para la red del local.') }
      if ($p.NetworkCategory -ne 'Private') { return (New-CheckResult -Ok $false -Message "La red '$($p.Name)' figura como $($p.NetworkCategory) y tiene que ser Privada.") }
      New-CheckResult -Ok $true -Message "Red '$($p.Name)' privada, subred $(Get-StateChoice -State $Ctx.State -Name 'net.subnet')."
    }

  New-SetupStep -Id 'windows.dailyuser' -Title 'Usuario del mostrador (estándar)' -Guide '01, paso 3' -Group 1 -Requires @('windows.network') `
    -Manual 'Si el usuario del mostrador ya existía: comprobar en su sesión que la región es "Español (Argentina)".' `
    -Test {
      param($Ctx)
      $mode = [string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.mode' -Default '')
      if ($mode -eq 'none') { return (New-TestResult -Status Skipped -Reason 'No se crea el usuario del mostrador (a pedido). El cifrado de las copias no protege si el personal usa una cuenta de administrador.') }
      $name = [string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.name' -Default '')
      if ($mode -in @('create', 'existing') -and $name -ne '' -and $null -ne (Get-SetupLocalUser -Name $name)) { return (New-TestResult -Status Done) }
      New-TestResult -Status NotDone
    } `
    -Apply {
      param($Ctx)
      $mode = Read-SetupChoice -Key 'windows.dailyuser.mode' -Prompt '¿Querés crear el usuario del mostrador ahora?' -Choices @(
        @{ Value = 'create'; Label = 'Sí, crear uno nuevo (estándar, la clave no vence)' },
        @{ Value = 'existing'; Label = 'Usar uno que ya existe en esta PC' },
        @{ Value = 'none'; Label = 'No crearlo ahora' })
      Set-StateChoice -State $Ctx.State -Name 'dailyUser.mode' -Value $mode
      if ($mode -eq 'none') { Set-StateChoice -State $Ctx.State -Name 'dailyUser.name' -Value ''; return }
      $name = Read-SetupText -Key 'windows.dailyuser.name' -Prompt 'Nombre del usuario de Windows del mostrador' -Default 'mostrador'
      if ($name -notmatch '^[A-Za-z0-9._-]{1,20}$') { throw "El nombre '$name' no sirve (letras sin acento, números, punto, guion; hasta 20 caracteres)." }
      if ($mode -eq 'create') {
        if ($null -ne (Get-SetupLocalUser -Name $name)) { throw "Ya existe el usuario '$name'. Elegí 'usar uno que ya existe'." }
        $pw = Read-SetupNewSecret -Key 'dailyuser' -Prompt "Clave para '$name' (la elige el dueño; no vence)" -Validate { param($p) Test-DailyUserPassword -Password $p }
        try {
          [void](Microsoft.PowerShell.LocalAccounts\New-LocalUser -Name $name -Password $pw -PasswordNeverExpires -AccountNeverExpires -FullName 'Mostrador del kiosco' -Description 'Usuario estándar del mostrador (instalador del kiosco)')
          Microsoft.PowerShell.LocalAccounts\Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $name
        } finally { $pw.Dispose() }
      } elseif ($null -eq (Get-SetupLocalUser -Name $name)) {
        throw "No existe el usuario '$name' en esta PC."
      }
      Set-StateChoice -State $Ctx.State -Name 'dailyUser.name' -Value $name
    } `
    -Verify {
      param($Ctx)
      # "No crearlo ahora" es una elección válida: no hay nada que comprobar (la primera corrida pasa por acá apenas lo elige).
      if ([string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.mode' -Default '') -eq 'none') {
        return (New-CheckResult -Ok $true -Message 'Sin usuario del mostrador (a pedido).')
      }
      $name = [string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.name' -Default '')
      $u = Get-SetupLocalUser -Name $name
      if ($null -eq $u) { return (New-CheckResult -Ok $false -Message "No existe el usuario '$name'.") }
      if (-not $u.Enabled) { return (New-CheckResult -Ok $false -Message "El usuario '$name' está deshabilitado.") }
      if (Test-SetupLocalUserIsAdministrator -Sid $u.Sid) {
        return (New-CheckResult -Ok $false -Message ("El usuario '$name' es ADMINISTRADOR. Los empleados usan esa sesión y un administrador puede leer el .env (claves de la base), la base entera y las copias en claro: " +
            'el cifrado de las copias no sirve así (ADR 006 3.3, A1). Lo tiene que decidir el dueño: el instalador no lo saca de Administradores. Creá un usuario estándar o sacalo del grupo a mano y volvé a correr el instalador.'))
      }
      New-CheckResult -Ok $true -Message "Usuario '$name' estándar y habilitado."
    }
}

# Valor de la suspensión con corriente del plan activo, en segundos (0 = nunca). La salida de powercfg cambia de idioma:
# se leen los dos últimos valores hexadecimales (corriente alterna y batería).
function Get-SleepTimeoutAc {
  [CmdletBinding()]
  [OutputType([int])]
  param()
  $r = Invoke-SetupNative -FilePath ([System.IO.Path]::Combine($env:SystemRoot, 'System32\powercfg.exe')) -ArgumentList @('/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE')
  if ($r.ExitCode -ne 0) { return -1 }
  $hex = @([regex]::Matches($r.Output, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value })
  if ($hex.Count -lt 2) { return -1 }
  [Convert]::ToInt32($hex[$hex.Count - 2], 16)
}
