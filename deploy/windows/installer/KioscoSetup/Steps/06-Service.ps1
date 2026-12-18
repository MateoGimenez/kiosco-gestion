# Grupo 6: guía 06, servicio, permisos y firewall (ADR 009 6.6). Llama a los scripts de deploy\windows desde la copia
# verificada (run\deploy\windows): son la única definición de servicio, permisos y firewall.

$script:HealthUrl = 'http://127.0.0.1:3000/api/health'
$script:FirewallRuleName = 'Kiosco - API (WiFi del local)'

function Get-KioscoServiceConfigText {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Verb)
  $sc = [System.IO.Path]::Combine($env:SystemRoot, 'System32\sc.exe')
  $r = Invoke-SetupNative -FilePath $sc -ArgumentList @($Verb, 'kiosco-api')
  if ($r.ExitCode -ne 0) { return '' }
  $r.Output
}

# Lista de problemas de permisos según ADR 006 3.3. DailyUser puede ir vacío.
function Get-KioscoAclProblem {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $p = $Ctx.Paths
  $base = @('S-1-5-32-544', 'S-1-5-18')
  $svc = Get-KioscoServiceSid
  $problems = New-Object System.Collections.Generic.List[string]
  if (-not $svc) { return @('No existe la cuenta NT SERVICE\kiosco-api (el servicio no está instalado).') }
  $dailyName = [string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.name' -Default '')
  $daily = $null
  if ($dailyName -ne '') { $u = Get-SetupLocalUser -Name $dailyName; if ($u) { $daily = $u.Sid } }
  $specs = @(
    @{ Path = $p.Root; Allowed = $base; Protected = $true; Svc = 'none' }
    @{ Path = $p.Data; Allowed = $base; Protected = $false; Svc = 'none' }
    @{ Path = $p.App; Allowed = ($base + $svc); Protected = $true; Svc = 'read' }
    @{ Path = ([System.IO.Path]::Combine($p.Data, 'uploads')); Allowed = ($base + $svc); Protected = $true; Svc = 'any' }
    @{ Path = ([System.IO.Path]::Combine($p.Data, 'backup-tmp')); Allowed = ($base + $svc); Protected = $true; Svc = 'any' }
    @{ Path = $p.DataLogs; Allowed = ($base + $svc); Protected = $true; Svc = 'any' }
    @{ Path = ([System.IO.Path]::Combine($p.Data, 'restaurar')); Allowed = $base; Protected = $true; Svc = 'none' }
    @{ Path = $p.ToolsWinSw; Allowed = ($base + $svc); Protected = $true; Svc = 'read' }
    @{ Path = $p.ToolsAge; Allowed = ($base + $svc); Protected = $true; Svc = 'read' }
    @{ Path = $p.Installer; Allowed = $base; Protected = $true; Svc = 'none' }
    @{ Path = $p.Copies; Allowed = ($base + $svc + $(if ($daily) { $daily } else { @() })); Protected = $true; Svc = 'any' }
  )
  foreach ($s in $specs) {
    if (-not [System.IO.Directory]::Exists($s.Path)) { $problems.Add("Falta la carpeta $($s.Path)."); continue }
    $acl = Microsoft.PowerShell.Security\Get-Acl -LiteralPath $s.Path
    if ($s.Protected -and -not $acl.AreAccessRulesProtected) { $problems.Add("$($s.Path) hereda permisos.") }
    foreach ($r in $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])) {
      $sid = $r.IdentityReference.Value
      if ($s.Allowed -notcontains $sid) { $problems.Add("$($s.Path): tiene permisos para $sid (no corresponde).") }
      if ($sid -eq $svc) {
        if ($s.Svc -eq 'none') { $problems.Add("$($s.Path): el servicio no debería tener acceso.") }
        if ($s.Svc -eq 'read' -and (([int]$r.FileSystemRights -band 0x1D6) -ne 0)) { $problems.Add("$($s.Path): el servicio puede escribir (solo tiene que leer y ejecutar).") }
      }
    }
  }
  if (-not (Test-EnvFileProtected -Path $p.EnvFile)) { $problems.Add('El .env tiene permisos de más.') }
  else {
    $envAcl = Microsoft.PowerShell.Security\Get-Acl -LiteralPath $p.EnvFile
    foreach ($r in $envAcl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])) {
      if ($r.IdentityReference.Value -eq $svc -and (([int]$r.FileSystemRights -band 0x1D6) -ne 0)) { $problems.Add('El servicio puede escribir el .env (solo lectura).') }
    }
  }
  $tmp = [System.IO.Path]::Combine($p.Data, 'backup-tmp')
  if ([System.IO.Directory]::Exists($tmp) -and (([System.IO.File]::GetAttributes($tmp) -band [System.IO.FileAttributes]::NotContentIndexed) -eq 0)) { $problems.Add('backup-tmp no está marcada "no indexar".') }
  $problems.ToArray()
}

# La subred como la muestra el firewall: 192.168.1.0/255.255.255.0 (o con prefijo, según la versión).
function Test-FirewallAddressMatchesSubnet {
  [CmdletBinding()]
  [OutputType([bool])]
  param([string[]]$RemoteAddress, [string]$Subnet)
  $prefix = [int]($Subnet -split '/')[1]
  $net = ($Subnet -split '/')[0]
  $maskBytes = for ($i = 0; $i -lt 4; $i++) { 256 - [int][Math]::Pow(2, 8 - [Math]::Min(8, [Math]::Max(0, $prefix - 8 * $i))) }
  $mask = $maskBytes -join '.'
  foreach ($a in $RemoteAddress) { if ($a -eq $Subnet -or $a -eq "$net/$mask") { return $true } }
  $false
}

# Reglas de entrada que no deberían existir (8.3): 5432, programas node/postgres/pg_ctl, 3000 o 3001 que no sean la del kiosco.
function Get-FirewallProblem {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$Rule, [Parameter(Mandatory = $true)][string]$Subnet)
  $p = New-Object System.Collections.Generic.List[string]
  $ours = @($Rule | Where-Object { $_.DisplayName -eq $script:FirewallRuleName })
  if ($ours.Count -ne 1) { $p.Add("Tiene que haber una sola regla '$($script:FirewallRuleName)' y hay $($ours.Count).") }
  else {
    $r = $ours[0]
    if ($r.Protocol -ne 'TCP' -or -not (Test-PortInSpec -Spec $r.LocalPort -Port 3000)) { $p.Add('La regla del kiosco no es TCP 3000.') }
    if ($r.Profile -notmatch 'Private') { $p.Add("La regla del kiosco no es solo del perfil Privado ($($r.Profile)).") }
    if (-not (Test-FirewallAddressMatchesSubnet -RemoteAddress $r.RemoteAddress -Subnet $Subnet)) { $p.Add("La regla del kiosco no está limitada a la subred $Subnet.") }
  }
  foreach ($r in $Rule) {
    if ($r.DisplayName -eq $script:FirewallRuleName) { continue }
    if (Test-PortInSpec -Spec $r.LocalPort -Port 5432) { $p.Add("Hay una regla que abre el 5432: $($r.DisplayName).") }
    if ((Test-PortInSpec -Spec $r.LocalPort -Port 3000) -or (Test-PortInSpec -Spec $r.LocalPort -Port 3001)) { $p.Add("Hay otra regla que abre el 3000 o el 3001: $($r.DisplayName).") }
    if ($r.Program -match '(^|\\)(node|postgres|pg_ctl)\.exe$') { $p.Add("Hay una regla de entrada para el programa $($r.Program): $($r.DisplayName).") }
  }
  $p.ToArray()
}

function Get-ServiceStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'tools.stage' -Title 'WinSW y age verificados' -Guide '06, paso 1' -Group 6 -Requires @('db.owner') `
    -Test {
      param($Ctx)
      foreach ($pair in @(@('winsw', 'tools.winsw'), @('age', 'tools.ageZip'))) {
        $path = [string](Get-StateChoice -State $Ctx.State -Name $pair[1] -Default '')
        $e = Get-ArtifactEntry -Manifest $Ctx.Manifest -Id $pair[0]
        if ($path -eq '' -or -not [System.IO.File]::Exists($path) -or -not [string]::Equals((Get-FileSha256 -Path $path), [string]$e.sha256, [StringComparison]::OrdinalIgnoreCase)) { return (New-TestResult -Status NotDone) }
      }
      New-TestResult -Status Done
    } `
    -Apply {
      param($Ctx)
      Set-StateChoice -State $Ctx.State -Name 'tools.winsw' -Value (Get-Artifact -Entry (Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'winsw') -SourceDir $Ctx.SourceDir -StagingDir $Ctx.Paths.Staging)
      Set-StateChoice -State $Ctx.State -Name 'tools.ageZip' -Value (Get-Artifact -Entry (Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'age') -SourceDir $Ctx.SourceDir -StagingDir $Ctx.Paths.Staging)
    } `
    -Verify {
      param($Ctx)
      foreach ($pair in @(@('winsw', 'tools.winsw'), @('age', 'tools.ageZip'))) {
        $path = [string](Get-StateChoice -State $Ctx.State -Name $pair[1] -Default '')
        $e = Get-ArtifactEntry -Manifest $Ctx.Manifest -Id $pair[0]
        if ($path -eq '' -or -not [System.IO.File]::Exists($path)) { return (New-CheckResult -Ok $false -Message "Falta la copia verificada de $($pair[0]).") }
        if (-not [string]::Equals((Get-FileSha256 -Path $path), [string]$e.sha256, [StringComparison]::OrdinalIgnoreCase)) { return (New-CheckResult -Ok $false -Message "El SHA-256 de $($pair[0]) no es el del manifiesto.") }
      }
      New-CheckResult -Ok $true -Message 'WinSW y age con el SHA-256 del manifiesto.'
    }

  New-SetupStep -Id 'service.install' -Title 'Instalar el servicio kiosco-api' -Guide '06, pasos 1 y 2' -Group 6 -Requires @('tools.stage') `
    -Test {
      param($Ctx)
      $needsReinstall = [bool](Get-StateChoice -State $Ctx.State -Name 'rootUntrusted' -Default $false) -and -not [bool](Get-StateChoice -State $Ctx.State -Name 'tools.reinstalled' -Default $false)
      $cfg = Get-KioscoServiceConfigText -Verb 'qc'
      $age = [System.IO.File]::Exists([System.IO.Path]::Combine($Ctx.Paths.ToolsAge, 'age.exe'))
      New-TestResult -Status $(if (-not $needsReinstall -and $cfg -match '(?i)NT SERVICE\\kiosco-api' -and $age) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      # Una C:\kiosco que ya existía: tools\ no se usa, se aparta y se vuelve a instalar de los artefactos verificados.
      if ([bool](Get-StateChoice -State $Ctx.State -Name 'rootUntrusted' -Default $false) -and -not [bool](Get-StateChoice -State $Ctx.State -Name 'tools.reinstalled' -Default $false)) {
        if ($null -ne (Get-SetupService -Name 'kiosco-api')) { Stop-SetupService -Name 'kiosco-api' }
        if ([System.IO.Directory]::Exists($Ctx.Paths.Tools)) { [void](Move-ToUntrusted -Path $Ctx.Paths.Tools) }
      }
      $winsw = [string](Get-StateChoice -State $Ctx.State -Name 'tools.winsw')
      $zip = [string](Get-StateChoice -State $Ctx.State -Name 'tools.ageZip')
      $psArgs = @('-WinSwExe', $winsw, '-WinSwSha256', [string](Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'winsw').sha256, '-AgeZip', $zip)
      $daily = [string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.name' -Default '')
      if ($daily -ne '') { $psArgs += @('-DailyUser', $daily) }
      [void](Invoke-SetupScript -ScriptPath (Get-DeployPath -Ctx $Ctx -Relative 'install-service.ps1') -ScriptArgument $psArgs)
      Set-StateChoice -State $Ctx.State -Name 'tools.reinstalled' -Value $true
    } `
    -Verify {
      param($Ctx)
      if ((Get-KioscoServiceConfigText -Verb 'qc') -notmatch '(?i)SERVICE_START_NAME\s*:\s*NT SERVICE\\kiosco-api') { return (New-CheckResult -Ok $false -Message 'La cuenta del servicio no es NT SERVICE\kiosco-api.') }
      if ((Get-KioscoServiceConfigText -Verb 'qsidtype') -notmatch 'UNRESTRICTED') { return (New-CheckResult -Ok $false -Message 'El SID del servicio no es UNRESTRICTED.') }
      $age = Invoke-SetupNative -FilePath ([System.IO.Path]::Combine($Ctx.Paths.ToolsAge, 'age.exe')) -ArgumentList @('--version')
      if ($age.ExitCode -ne 0 -or $age.Output -notmatch '1\.3\.2') { return (New-CheckResult -Ok $false -Message "age --version no da v1.3.2 ($($age.Output.Trim()))." ) }
      New-CheckResult -Ok $true -Message 'Servicio con NT SERVICE\kiosco-api y age 1.3.2.'
    }

  New-SetupStep -Id 'service.permissions' -Title 'Permisos de las carpetas' -Guide '06, paso 2' -Group 6 -Requires @('service.install') `
    -Test { param($Ctx) New-TestResult -Status $(if (@(Get-KioscoAclProblem -Ctx $Ctx).Count -eq 0) { 'Done' } else { 'NotDone' }) } `
    -Apply {
      param($Ctx)
      $a = @()
      $daily = [string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.name' -Default '')
      if ($daily -ne '') { $a += @('-DailyUser', $daily) }
      [void](Invoke-SetupScript -ScriptPath (Get-DeployPath -Ctx $Ctx -Relative 'apply-permissions.ps1') -ScriptArgument $a)
    } `
    -Verify {
      param($Ctx)
      $p = @(Get-KioscoAclProblem -Ctx $Ctx)
      if ($p.Count -gt 0) { return (New-CheckResult -Ok $false -Message ($p -join ' ')) }
      New-CheckResult -Ok $true -Message 'Permisos de ADR 006 3.3 comprobados carpeta por carpeta.'
    }

  New-SetupStep -Id 'service.start' -Title 'Servicio en marcha' -Guide '06, paso 3' -Group 6 -Requires @('service.permissions') `
    -Test {
      param($Ctx)
      $s = Get-SetupService -Name 'kiosco-api'
      New-TestResult -Status $(if ($s -and $s.Status -eq 'Running' -and (Wait-SetupHealth -Url $script:HealthUrl -TimeoutSeconds 4)) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $s = Get-SetupService -Name 'kiosco-api'
      if ($s.Status -ne 'Running') { Start-SetupService -Name 'kiosco-api' }
    } `
    -Verify {
      param($Ctx)
      $s = Get-SetupService -Name 'kiosco-api'
      if ($null -eq $s -or $s.Status -ne 'Running' -or $s.StartType -ne 'Automatic') { return (New-CheckResult -Ok $false -Message 'kiosco-api tiene que estar Running y Automatic.') }
      if (-not (Wait-SetupHealth -Url $script:HealthUrl -TimeoutSeconds 60)) { return (New-CheckResult -Ok $false -Message "No responde $($script:HealthUrl) en 60 segundos. Mirá C:\kiosco\data\logs.") }
      New-CheckResult -Ok $true -Message 'Servicio Running y Automatic; /api/health ok.'
    }

  New-SetupStep -Id 'network.firewall' -Title 'Firewall (solo el WiFi del local)' -Guide '06, paso 3' -Group 6 -Requires @('service.start') `
    -Test {
      param($Ctx)
      $sub = [string](Get-StateChoice -State $Ctx.State -Name 'net.subnet')
      New-TestResult -Status $(if (@(Get-FirewallProblem -Rule @(Get-SetupInboundAllowRule) -Subnet $sub).Count -eq 0) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      [void](Invoke-SetupScript -ScriptPath (Get-DeployPath -Ctx $Ctx -Relative 'firewall.ps1') -ScriptArgument @('-Subnet', [string](Get-StateChoice -State $Ctx.State -Name 'net.subnet')))
    } `
    -Verify {
      param($Ctx)
      $p = @(Get-FirewallProblem -Rule @(Get-SetupInboundAllowRule) -Subnet ([string](Get-StateChoice -State $Ctx.State -Name 'net.subnet')))
      if ($p.Count -gt 0) { return (New-CheckResult -Ok $false -Message ($p -join ' ')) }
      New-CheckResult -Ok $true -Message 'Una sola regla (TCP 3000, Privado, subred); nada abre 5432, node ni postgres.'
    }

  New-SetupStep -Id 'network.envhosts' -Title 'Red permitida en el .env' -Guide '06, paso 4' -Group 6 -Requires @('network.firewall') `
    -Manual 'Reservar la IP de la PC en el router (guía 06, paso 4).' `
    -Test {
      param($Ctx)
      $text = [System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)
      $cidrs = "127.0.0.1/32,::1/128,$(Get-StateChoice -State $Ctx.State -Name 'net.subnet')"
      New-TestResult -Status $(if ((Get-EnvTextValue -Text $text -Name 'LOCAL_CIDRS') -eq $cidrs) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $text = [System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)
      $new = Set-EnvText -Text $text -Value @{
        LOCAL_CIDRS = "127.0.0.1/32,::1/128,$(Get-StateChoice -State $Ctx.State -Name 'net.subnet')"
        LOCAL_ALLOWED_HOSTS = "localhost,127.0.0.1,::1,$(Get-StateChoice -State $Ctx.State -Name 'net.ip')"
      }
      # Se escribe sobre el archivo ya protegido (conserva sus permisos).
      [System.IO.File]::WriteAllText($Ctx.Paths.EnvFile, $new, (New-Object System.Text.UTF8Encoding($false)))
      Restart-SetupService -Name 'kiosco-api'
    } `
    -Verify {
      param($Ctx)
      $text = [System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)
      $hosts = Get-EnvTextValue -Text $text -Name 'LOCAL_ALLOWED_HOSTS'
      if ($null -eq $hosts -or -not $hosts.Contains([string](Get-StateChoice -State $Ctx.State -Name 'net.ip'))) { return (New-CheckResult -Ok $false -Message 'El .env no tiene la IP de la PC en LOCAL_ALLOWED_HOSTS.') }
      if (-not (Wait-SetupHealth -Url $script:HealthUrl -TimeoutSeconds 60)) { return (New-CheckResult -Ok $false -Message 'La API no responde después de actualizar el .env.') }
      New-CheckResult -Ok $true -Message 'LOCAL_CIDRS y LOCAL_ALLOWED_HOSTS puestos; health ok.'
    }
}
