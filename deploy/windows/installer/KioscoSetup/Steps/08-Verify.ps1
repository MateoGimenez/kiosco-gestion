# Grupo 8: guía 08, comprobaciones finales (ADR 009 6.6 y 6.5) y lista de control manual.

$script:NoSecretMaxFileBytes = 20MB

# ¿Este archivo tiene alguno de los secretos (en UTF-8 o en UTF-16)? Devuelve $true/$false; nunca muestra el secreto.
function Test-FileContainsSecret {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string[]]$Secret)
  try {
    $info = New-Object System.IO.FileInfo($Path)
    if ($info.Length -gt $script:NoSecretMaxFileBytes -or $info.Length -eq 0) { return $false }
    $bytes = [System.IO.File]::ReadAllBytes($Path)
  } catch {
    return $false
  }
  $latin = [System.Text.Encoding]::GetEncoding(28591)
  $asLatin = $latin.GetString($bytes)
  $asUtf16 = [System.Text.Encoding]::Unicode.GetString($bytes)
  foreach ($s in $Secret) {
    if ([string]::IsNullOrEmpty($s)) { continue }
    $needle = $latin.GetString([System.Text.Encoding]::UTF8.GetBytes($s))
    if ($asLatin.Contains($needle) -or $asUtf16.Contains($s)) { return $true }
  }
  $false
}

# Archivos de una carpeta (recursivo, sin seguir enlaces, sin las carpetas excluidas). Los errores de acceso se ignoran.
function Get-FilesForSecretScan {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Root, [string[]]$ExcludeDir = @())
  if (-not [System.IO.Directory]::Exists($Root)) { return @() }
  $out = New-Object System.Collections.Generic.List[string]
  $stack = New-Object 'System.Collections.Generic.Stack[string]'
  $stack.Push($Root.TrimEnd('\'))
  while ($stack.Count -gt 0) {
    $dir = $stack.Pop()
    try {
      foreach ($f in [System.IO.Directory]::GetFiles($dir)) { $out.Add($f) }
      foreach ($d in [System.IO.Directory]::GetDirectories($dir)) {
        $attr = [System.IO.File]::GetAttributes($d)
        if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
        if ($ExcludeDir -contains $d.TrimEnd('\')) { continue }
        $stack.Push($d)
      }
    } catch { Write-SetupLog -Message "No se pudo leer $dir (se saltea)." -Level WARN }
  }
  $out.ToArray()
}

# B7: busca cada secreto de la sesión en el registro, el estado, C:\kiosco\installer, el historial de PowerShell, %TEMP%, los
# registros de npm y de PostgreSQL, la carpeta de volcados y los eventos 4103/4104. Devuelve dónde apareció (no el secreto).
function Find-SecretLeak {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $secrets = @(Get-SessionSecretList | Where-Object { $_.Length -ge 8 })
  if ($secrets.Count -eq 0) { return @() }
  $hits = New-Object System.Collections.Generic.List[string]
  $files = New-Object System.Collections.Generic.List[string]
  foreach ($f in @(Get-FilesForSecretScan -Root $Ctx.Paths.Installer -ExcludeDir @($Ctx.Paths.Staging))) { $files.Add($f) }
  $hist = [System.IO.Path]::Combine([string]$env:APPDATA, 'Microsoft\Windows\PowerShell\PSReadLine')
  foreach ($f in @(Get-FilesForSecretScan -Root $hist)) { $files.Add($f) }
  foreach ($f in @(Get-FilesForSecretScan -Root ([System.IO.Path]::GetTempPath()))) { $files.Add($f) }
  foreach ($f in @(Get-FilesForSecretScan -Root ([System.IO.Path]::Combine([string]$env:LOCALAPPDATA, 'npm-cache\_logs')))) { $files.Add($f) }
  $dataDir = [string](Get-StateChoice -State $Ctx.State -Name 'pg.dataDir' -Default '')
  if ($dataDir -ne '') { foreach ($f in @(Get-FilesForSecretScan -Root ([System.IO.Path]::Combine($dataDir, 'log')))) { $files.Add($f) } }
  $wer = [string](Get-StateChoice -State $Ctx.State -Name 'wer.folder' -Default '')
  if ($wer -ne '' -and [System.IO.Path]::IsPathRooted($wer)) { foreach ($f in @(Get-FilesForSecretScan -Root $wer)) { $files.Add($f) } }
  foreach ($f in $files) { if (Test-FileContainsSecret -Path $f -Secret $secrets) { $hits.Add($f) } }
  $since = (Get-Date).AddDays(-1)
  foreach ($msg in @(Get-SetupPowerShellEventText -Since $since)) {
    foreach ($s in $secrets) { if ($msg.Contains($s)) { $hits.Add('evento 4103/4104 de PowerShell'); break } }
  }
  @($hits | Select-Object -Unique)
}

function Get-ManualItem {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $items = @(
    @{ Id = 'router-ip'; Text = 'Reservar la IP de la PC en el router (guía 06, paso 4).' }
    @{ Id = 'drive'; Text = 'Google Drive para escritorio con el usuario del mostrador y SOLO C:\KioscoCopias (guía 07, paso 3).' }
    @{ Id = 'copy2'; Text = 'Copia 2 de la clave (papel o segundo pendrive) y prueba 0 con la copia 2.' }
    @{ Id = 'reboot'; Text = 'Reiniciar la PC SIN iniciar sesión y probar http://<IP>:3000/api/health desde la tablet (guía 08, pasos 1 y 2).' }
    @{ Id = 'offline'; Text = 'Vender sin internet y medir el login y la búsqueda por código (guía 08, pasos 3 y 4).' }
  )
  if ([string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.mode' -Default '') -eq 'existing') {
    $items += @{ Id = 'region'; Text = 'Comprobar en la sesión del usuario del mostrador que la región es "Español (Argentina)".' }
  }
  $items
}

function Get-VerifyStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'verify.service' -Title 'Servicio kiosco-api' -Guide '08' -Group 8 -Requires @('backup.test0paper') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Verify {
      param($Ctx)
      $s = Get-SetupService -Name 'kiosco-api'
      if ($null -eq $s -or $s.Status -ne 'Running' -or $s.StartType -ne 'Automatic') { return (New-CheckResult -Ok $false -Message 'kiosco-api tiene que estar Running y Automatic.') }
      $cfg = Get-KioscoServiceConfigText -Verb 'qc'
      if ($cfg -notmatch '(?i)NT SERVICE\\kiosco-api') { return (New-CheckResult -Ok $false -Message 'La cuenta del servicio no es NT SERVICE\kiosco-api.') }
      if ($cfg -notmatch '(?i)postgresql-x64-16') { return (New-CheckResult -Ok $false -Message 'El servicio no depende de postgresql-x64-16.') }
      New-CheckResult -Ok $true -Message 'Servicio Running/Automatic, cuenta virtual, depende de PostgreSQL.'
    }

  New-SetupStep -Id 'verify.health' -Title '/api/health por localhost y por la IP' -Guide '08' -Group 8 -Requires @('verify.service') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Verify {
      param($Ctx)
      $ip = [string](Get-StateChoice -State $Ctx.State -Name 'net.ip')
      foreach ($h in @('127.0.0.1', $ip)) {
        if (-not (Wait-SetupHealth -Url "http://${h}:3000/api/health" -TimeoutSeconds 20)) { return (New-CheckResult -Ok $false -Message "http://${h}:3000/api/health no responde ok.") }
      }
      New-CheckResult -Ok $true -Message "health ok por 127.0.0.1 y por $ip."
    }

  New-SetupStep -Id 'verify.dailyuser' -Title 'El usuario del mostrador no ve lo sensible' -Guide '08, paso 5' -Group 8 -Requires @('verify.health') `
    -Test {
      param($Ctx)
      if ([string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.mode' -Default '') -eq 'none') { return (New-TestResult -Status Skipped -Reason 'No hay usuario del mostrador.') }
      New-TestResult -Status NotDone
    } `
    -Verify {
      param($Ctx)
      $name = [string](Get-StateChoice -State $Ctx.State -Name 'dailyUser.name')
      $u = Get-SetupLocalUser -Name $name
      if ($null -eq $u) { return (New-CheckResult -Ok $false -Message "No existe el usuario $name.") }
      if (Test-SetupLocalUserIsAdministrator -Sid $u.Sid) { return (New-CheckResult -Ok $false -Message "$name es administrador.") }
      $bad = @('S-1-5-32-545', 'S-1-5-11', $u.Sid)
      $pgData = [string](Get-StateChoice -State $Ctx.State -Name 'pg.dataDir' -Default '')
      $paths = @(
        [System.IO.Path]::Combine($Ctx.Paths.Data, 'backup-tmp'), [System.IO.Path]::Combine($Ctx.Paths.Data, 'restaurar'), $Ctx.Paths.App, $Ctx.Paths.EnvFile,
        $Ctx.Paths.ToolsWinSw, $Ctx.Paths.ToolsAge, $Ctx.Paths.Installer, $pgData) | Where-Object { $_ -and (Microsoft.PowerShell.Management\Test-Path -LiteralPath $_) }
      foreach ($p in $paths) {
        $acl = Microsoft.PowerShell.Security\Get-Acl -LiteralPath $p
        foreach ($r in $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])) {
          if ($bad -contains $r.IdentityReference.Value -and $r.AccessControlType -eq 'Allow') { return (New-CheckResult -Ok $false -Message "$p da permisos a $($r.IdentityReference.Value) (usuario del mostrador, Usuarios o Usuarios autenticados).") }
        }
      }
      New-CheckResult -Ok $true -Message "$name es estándar y no figura en las carpetas sensibles."
    }

  New-SetupStep -Id 'verify.encrypted' -Title 'Las copias están cifradas' -Guide '08, paso 6' -Group 8 -Requires @('verify.dailyuser') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Verify {
      param($Ctx)
      $dirs = @($Ctx.Paths.Copies)
      $extra = Get-EnvTextValue -Text ([System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)) -Name 'BACKUP_EXTRA_DIR'
      if ($extra -and [System.IO.Directory]::Exists($extra)) { $dirs += $extra }
      $magic = [System.Text.Encoding]::ASCII.GetBytes('age-encryption.org/v1')
      foreach ($d in $dirs) {
        foreach ($f in @(Get-FilesForSecretScan -Root $d)) {
          if ([System.IO.Path]::GetFileName($f) -eq 'CLAVE-PUBLICA.txt') { continue }
          $buf = New-Object byte[] $magic.Length
          $fs = [System.IO.File]::Open($f, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
          try { $n = $fs.Read($buf, 0, $buf.Length) } finally { $fs.Dispose() }
          if ($n -lt $magic.Length -or -not (Test-ByteArrayEqual -A $buf -B $magic)) { return (New-CheckResult -Ok $false -Message "$f no es un archivo cifrado con age.") }
        }
      }
      New-CheckResult -Ok $true -Message 'Todo lo que hay en las carpetas de copias está cifrado.'
    }

  New-SetupStep -Id 'verify.postgres' -Title 'PostgreSQL cerrado' -Guide '08' -Group 8 -Requires @('verify.encrypted') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      $q = { param($sql) Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Sql $sql }
      if ((& $q 'SHOW listen_addresses;')[0][0] -ne 'localhost') { return (New-CheckResult -Ok $false -Message "listen_addresses no es 'localhost'.") }
      if ([int](& $q "SELECT count(*) FROM pg_hba_file_rules WHERE auth_method IN ('trust','sspi');")[0][0] -ne 0) { return (New-CheckResult -Ok $false -Message 'Hay reglas trust o sspi en pg_hba.conf.') }
      if (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $null) { return (New-CheckResult -Ok $false -Message 'ALERTA: se puede entrar como postgres sin clave.') }
      $supers = & $q "SELECT rolname FROM pg_roles WHERE rolsuper AND rolname <> 'postgres';"
      if ($supers.Count -gt 0) { return (New-CheckResult -Ok $false -Message 'Hay otros superusuarios además de postgres.') }
      $fw = @(Get-FirewallProblem -Rule @(Get-SetupInboundAllowRule) -Subnet ([string](Get-StateChoice -State $Ctx.State -Name 'net.subnet')))
      if ($fw.Count -gt 0) { return (New-CheckResult -Ok $false -Message ($fw -join ' ')) }
      New-CheckResult -Ok $true -Message 'Solo localhost, sin trust ni sspi, sin acceso sin clave, un solo superusuario, firewall limpio.'
    }

  New-SetupStep -Id 'verify.nosecrets' -Title 'Ninguna clave quedó escrita en el disco' -Guide '08' -Group 8 -Requires @('verify.postgres') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Verify {
      param($Ctx)
      $hits = @(Find-SecretLeak -Ctx $Ctx)
      if ($hits.Count -gt 0) {
        return (New-CheckResult -Ok $false -Message ("AVISO GRAVE: apareció una clave de esta sesión en: $($hits -join '; '). Borrá esos archivos, cambiá las claves y avisá al desarrollador."))
      }
      New-CheckResult -Ok $true -Message 'No apareció ninguna clave en el registro, el estado, el historial, %TEMP%, npm, PostgreSQL, volcados ni eventos.'
    }

  New-SetupStep -Id 'manual.checklist' -Title 'Lista de control a mano' -Guide '08' -Group 8 -Requires @('verify.nosecrets') `
    -Test {
      param($Ctx)
      $left = @(Get-ManualItem -Ctx $Ctx | Where-Object { [string]$Ctx.State.manual[$_.Id] -ne 'done' })
      New-TestResult -Status $(if ($left.Count -eq 0) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      Write-SetupHost -Text 'Lo que falta hacer a mano (el instalador no lo puede hacer por vos):' -Color 'White'
      foreach ($it in (Get-ManualItem -Ctx $Ctx)) {
        if ([string]$Ctx.State.manual[$it.Id] -eq 'done') { continue }
        $yes = Confirm-SetupAction -Key "manual.$($it.Id)" -Prompt "$($it.Text) ¿Ya está hecho?"
        $Ctx.State.manual[$it.Id] = $(if ($yes) { 'done' } else { 'pending' })
      }
    } `
    -Verify {
      param($Ctx)
      $items = @(Get-ManualItem -Ctx $Ctx)
      $pending = @($items | Where-Object { [string]$Ctx.State.manual[$_.Id] -ne 'done' })
      if ($pending.Count -gt 0) { Write-SetupMessage -Kind Warn -Text "Quedan pendientes a mano: $(($pending | ForEach-Object { $_.Text }) -join ' | ')" }
      New-CheckResult -Ok $true -Message "Lista de control: $($items.Count - $pending.Count) de $($items.Count) hechos."
    }

  New-SetupStep -Id 'final.complete' -Title 'Fin de la instalación' -Guide '08' -Group 8 -Requires @('manual.checklist') `
    -Test { param($Ctx) New-TestResult -Status $(if ([bool](Get-StateChoice -State $Ctx.State -Name 'installCompleted' -Default $false)) { 'Done' } else { 'NotDone' }) } `
    -Apply { param($Ctx) Set-StateChoice -State $Ctx.State -Name 'installCompleted' -Value $true } `
    -Verify { param($Ctx) New-CheckResult -Ok $true -Message 'Instalación completa.' }
}
