# Grupo 4: guía 04, base, usuarios y .env (ADR 009 6.6 y 6.7). Las tres claves de la base se piden dos veces, se validan (S2),
# se entregan como verificador SCRAM por entrada estándar (S3) y las dos del .env se escriben en el archivo ya protegido.

$script:DbRoles = @('kiosco_owner', 'kiosco_app', 'kiosco_backup')

# Cuentas con permiso en un archivo o carpeta que NO están en la lista permitida (por SID). Vacío = todo bien.
# Exige además que no herede permisos.
function Get-AclUnexpectedPrincipal {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string[]]$AllowedSid)
  $acl = Microsoft.PowerShell.Security\Get-Acl -LiteralPath $Path
  $bad = New-Object System.Collections.Generic.List[string]
  if (-not $acl.AreAccessRulesProtected) { $bad.Add('hereda permisos') }
  foreach ($rule in $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])) {
    if ($AllowedSid -notcontains $rule.IdentityReference.Value) { $bad.Add($rule.IdentityReference.Value) }
  }
  $bad.ToArray()
}

# SID de NT SERVICE\kiosco-api si el servicio existe ($null si todavía no).
function Get-KioscoServiceSid {
  [CmdletBinding()]
  param()
  try { (ConvertTo-SidObject -Identity 'NT SERVICE\kiosco-api').Value } catch { $null }
}

function Test-EnvFileProtected {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][string]$Path)
  $allowed = @('S-1-5-32-544', 'S-1-5-18')
  $svc = Get-KioscoServiceSid
  if ($svc) { $allowed += $svc }
  @(Get-AclUnexpectedPrincipal -Path $Path -AllowedSid $allowed).Count -eq 0
}

# Claves de una URL del .env como SecureString (para probar la conexión). Las registra para redactar.
function Get-EnvDatabaseCredential {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$EnvFile, [Parameter(Mandatory = $true)][string]$Name)
  if (-not [System.IO.File]::Exists($EnvFile)) { return $null }
  $text = [System.IO.File]::ReadAllText($EnvFile, [System.Text.Encoding]::UTF8)
  $parsed = ConvertFrom-DatabaseUrl -Url (Get-EnvTextValue -Text $text -Name $Name)
  if ($null -eq $parsed -or [string]::IsNullOrEmpty($parsed.Password)) { return $null }
  Register-SessionSecret -Value $parsed.Password
  @{ User = $parsed.User; Database = $parsed.Database; Port = $parsed.Port; Password = (ConvertTo-SecureStringFromPlain -Text $parsed.Password) }
}

function Get-DatabaseStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'db.setup' -Title 'Crear la base y los tres usuarios' -Guide '04, paso 1' -Group 4 -Requires @('app.package') -Secrets @('postgres') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      $rows = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Sql "SELECT (SELECT count(*) FROM pg_roles WHERE rolname IN ('kiosco_owner','kiosco_app','kiosco_backup')), (SELECT count(*) FROM pg_database WHERE datname IN ('kiosco','kiosco_prueba'));"
      New-TestResult -Status $(if ($rows[0][0] -eq '3' -and $rows[0][1] -eq '2') { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $sqlFile = (Get-DeployPath -Ctx $Ctx -Relative 'sql\setup-database.sql')
      $sql = [System.IO.File]::ReadAllText($sqlFile, [System.Text.Encoding]::UTF8)
      [void](Invoke-SetupPsql -PsqlPath $pg.PsqlPath -User 'postgres' -Password (Get-CachedSecret -Name 'postgres') -Sql $sql -ThrowOnError)
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      # lower('ÁÉÑ') tiene que dar 'áéñ' (los índices únicos de nombres lo usan); escapes U& para no depender de la codificación.
      $a = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Database 'kiosco' -Sql "SELECT lower(U&'\00C1\00C9\00D1') = U&'\00E1\00E9\00F1';"
      if ($a[0][0] -ne 't') { return (New-CheckResult -Ok $false -Message "lower('ÁÉÑ') no da 'áéñ': la configuración regional de la base no sirve (ADR 006 2.3).") }
      $b = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Database 'kiosco' -Sql "SELECT (SELECT count(*) FROM pg_available_extensions WHERE name IN ('unaccent','pg_trgm')), (SELECT count(*) FROM pg_roles WHERE rolname IN ('kiosco_owner','kiosco_app','kiosco_backup') AND NOT rolsuper), (SELECT count(*) FROM pg_database WHERE datname IN ('kiosco','kiosco_prueba'));"
      if ($b[0][0] -ne '2') { return (New-CheckResult -Ok $false -Message 'Faltan las extensiones unaccent y pg_trgm (contrib de PostgreSQL).') }
      if ($b[0][1] -ne '3') { return (New-CheckResult -Ok $false -Message 'Los tres usuarios kiosco_* tienen que existir y no ser superusuarios.') }
      if ($b[0][2] -ne '2') { return (New-CheckResult -Ok $false -Message 'Tienen que existir las bases kiosco y kiosco_prueba.') }
      New-CheckResult -Ok $true -Message 'Base kiosco y kiosco_prueba, tres usuarios sin superusuario, extensiones disponibles.'
    }

  # Un solo paso para las tres claves y el .env (si se cortara entre los dos, el .env no tendría las claves que se pusieron).
  New-SetupStep -Id 'db.credentials' -Title 'Claves de la base y archivo .env' -Guide '04, pasos 1 y 2' -Group 4 -Requires @('db.setup') -Secrets @('postgres', 'kiosco_owner', 'kiosco_app', 'kiosco_backup') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      if (-not [bool](Get-StateChoice -State $Ctx.State -Name 'env.written' -Default $false) -or -not [System.IO.File]::Exists($Ctx.Paths.EnvFile)) { return (New-TestResult -Status NotDone) }
      $app = Get-EnvDatabaseCredential -EnvFile $Ctx.Paths.EnvFile -Name 'DATABASE_URL'
      $bak = Get-EnvDatabaseCredential -EnvFile $Ctx.Paths.EnvFile -Name 'BACKUP_DATABASE_URL'
      if ($null -eq $app -or $null -eq $bak) { return (New-TestResult -Status NotDone) }
      if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User $app.User -Password $app.Password -Database $app.Database)) { return (New-TestResult -Status NotDone) }
      if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User $bak.User -Password $bak.Password -Database $bak.Database)) { return (New-TestResult -Status NotDone) }
      $o = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Sql "SELECT rolpassword IS NOT NULL FROM pg_authid WHERE rolname = 'kiosco_owner';"
      if ($o[0][0] -ne 't') { return (New-TestResult -Status NotDone) }
      Set-CachedSecret -Name 'kiosco_app' -Value $app.Password
      Set-CachedSecret -Name 'kiosco_backup' -Value $bak.Password
      New-TestResult -Status Done
    } `
    -Apply {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      # S2: letras y números, 20 o más, las tres distintas entre sí y distintas de la de postgres.
      $chosen = New-Object 'System.Collections.Generic.List[System.Security.SecureString]'
      $names = New-Object 'System.Collections.Generic.List[string]'
      $chosen.Add($pw); $names.Add('postgres')
      $secrets = @{}
      foreach ($role in @('kiosco_app', 'kiosco_backup', 'kiosco_owner')) {
        $distinct = $chosen.ToArray()
        $distinctNames = $names.ToArray()
        $validator = { param($p) Test-DbPassword -Password $p -Distinct $distinct -DistinctName $distinctNames }.GetNewClosure()
        $sec = Read-SetupNewSecret -Key $role -Prompt "Elegí la clave de $role (20 o más letras y números, distinta de las demás)" -Validate $validator
        $secrets[$role] = $sec
        $chosen.Add($sec); $names.Add($role)
      }
      foreach ($role in $script:DbRoles) {
        Set-PgRolePassword -PsqlPath $pg.PsqlPath -AdminUser 'postgres' -AdminPassword $pw -Role $role -NewPassword $secrets[$role]
        Set-CachedSecret -Name $role -Value $secrets[$role]
      }
      # Cada usuario entra con su clave nueva.
      foreach ($role in $script:DbRoles) {
        if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User $role -Password $secrets[$role] -Database 'kiosco')) { throw "$role no entra con la clave que se acaba de poner." }
      }
      # El .env: se arma desde .env.example de la versión; solo cambian las variables de la guía 04 (6.7).
      $examplePath = [System.IO.Path]::Combine($Ctx.Paths.App, '.env.example')
      $text = [System.IO.File]::ReadAllText($examplePath, [System.Text.Encoding]::UTF8)
      $appPlain = ConvertFrom-SecureStringPlain -Secure $secrets['kiosco_app']
      $bakPlain = ConvertFrom-SecureStringPlain -Secure $secrets['kiosco_backup']
      try {
        $values = @{
          NODE_ENV              = 'production'
          DATABASE_URL          = "postgresql://kiosco_app:$appPlain@127.0.0.1:5432/kiosco?schema=public"
          BACKUP_DATABASE_URL   = "postgresql://kiosco_backup:$bakPlain@127.0.0.1:5432/kiosco"
          JWT_SECRET            = (New-JwtSecret)
          LOCAL_CIDRS           = '127.0.0.1/32,::1/128'
          LOCAL_ALLOWED_HOSTS   = 'localhost,127.0.0.1,::1'
          UPLOADS_DIR           = [System.IO.Path]::Combine($Ctx.Paths.Data, 'uploads')
          BACKUP_DIR            = $Ctx.Paths.Copies
          BACKUP_TMP_DIR        = [System.IO.Path]::Combine($Ctx.Paths.Data, 'backup-tmp')
          BACKUP_EXTRA_DIR      = ''
          BACKUP_AGE_RECIPIENT  = ''
          PG_BIN_DIR            = [System.IO.Path]::Combine($pg.BaseDir, 'bin')
          AGE_BIN_DIR           = $Ctx.Paths.ToolsAge
        }
        Write-KioscoEnvFile -Path $Ctx.Paths.EnvFile -Content (Set-EnvText -Text $text -Value $values)
      } finally { $appPlain = $null; $bakPlain = $null; $values = $null }
      Set-StateChoice -State $Ctx.State -Name 'env.written' -Value $true
      foreach ($s in $secrets.Values) { $s.Dispose() }
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      foreach ($role in $script:DbRoles) {
        $c = Get-CachedSecret -Name $role
        # kiosco_owner solo se conoce si se tipeó en esta sesión; los otros dos salen del .env.
        if ($null -ne $c -and -not (Test-PgLogin -PsqlPath $pg.PsqlPath -User $role -Password $c -Database 'kiosco')) { return (New-CheckResult -Ok $false -Message "$role no entra con su clave.") }
      }
      if (-not [System.IO.File]::Exists($Ctx.Paths.EnvFile)) { return (New-CheckResult -Ok $false -Message 'No existe C:\kiosco\app\.env.') }
      if (-not (Test-EnvFileProtected -Path $Ctx.Paths.EnvFile)) { return (New-CheckResult -Ok $false -Message 'El .env tiene permisos de más: tiene que ser solo para Administradores y SYSTEM (y el servicio, de lectura).') }
      foreach ($name in @('DATABASE_URL', 'BACKUP_DATABASE_URL')) {
        $cred = Get-EnvDatabaseCredential -EnvFile $Ctx.Paths.EnvFile -Name $name
        if ($null -eq $cred -or -not (Test-PgLogin -PsqlPath $pg.PsqlPath -User $cred.User -Password $cred.Password -Database $cred.Database)) { return (New-CheckResult -Ok $false -Message "La dirección $name del .env no conecta.") }
      }
      New-CheckResult -Ok $true -Message 'Los tres usuarios entran; .env protegido y sus dos direcciones conectan.'
    }
}
