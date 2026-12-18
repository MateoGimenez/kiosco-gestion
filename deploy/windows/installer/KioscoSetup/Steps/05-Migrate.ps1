# Grupo 5: guía 05, migrar y datos iniciales (ADR 009 6.6 y 7.2). Los npm run llevan siempre --ignore-scripts y los secretos
# van solo en el entorno del proceso hijo o por entrada estándar.

# npm run <script> en C:\kiosco\app con Node 24 (por ruta absoluta; el PATH de la sesión no se actualiza solo).
function Invoke-AppNpm {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][hashtable]$Ctx, [Parameter(Mandatory = $true)][string]$Script,
    [string[]]$ScriptArgument = @(), [hashtable]$Environment = @{}, [AllowNull()][string]$StdIn = $null,
    [string[]]$SecretValue = @(), [switch]$Echo, [switch]$Inherit
  )
  $npmArgs = @('run', $Script, '--ignore-scripts')
  if ($ScriptArgument.Count -gt 0) { $npmArgs += '--'; $npmArgs += $ScriptArgument }
  $envAll = @{ PATH = "$script:NodeDir;$env:PATH" }
  foreach ($k in $Environment.Keys) { $envAll[$k] = $Environment[$k] }
  Invoke-SetupNative -FilePath (Get-NpmCmdPath) -ArgumentList $npmArgs -WorkingDirectory $Ctx.Paths.App -Environment $envAll `
    -StdIn $StdIn -SecretValue $SecretValue -Echo:$Echo
}

# Clave de kiosco_owner: la de esta sesión o, si se reanudó, se vuelve a pedir y se comprueba conectando (nunca se guarda).
function Get-OwnerSecret {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $c = Get-CachedSecret -Name 'kiosco_owner'
  if ($null -ne $c) { return $c }
  $pg = Get-PgContext -Ctx $Ctx
  $typed = Read-SetupSecret -Key 'kiosco_owner.existing' -Prompt 'Clave de kiosco_owner (la que se puso en el paso de las claves)'
  if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'kiosco_owner' -Password $typed -Database 'kiosco')) { throw 'kiosco_owner no entra con esa clave.' }
  Set-CachedSecret -Name 'kiosco_owner' -Value $typed
  $typed
}

function Get-MigrateStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'db.migrate' -Title 'Migraciones y permisos de la base' -Guide '05, paso 1' -Group 5 -Requires @('db.credentials') -Secrets @('kiosco_owner') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $dirs = @([System.IO.Directory]::GetDirectories([System.IO.Path]::Combine($Ctx.Paths.App, 'apps\api\prisma\migrations'))).Count
      try {
        $r = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password (Get-CachedSecret -Name 'postgres') -Database 'kiosco' -Sql 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL;'
      } catch { return (New-TestResult -Status NotDone) }
      New-TestResult -Status $(if ([int]$r[0][0] -eq $dirs -and $dirs -gt 0) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $owner = Get-OwnerSecret -Ctx $Ctx
      $plain = ConvertFrom-SecureStringPlain -Secure $owner
      try {
        # MIGRATION_DATABASE_URL solo en el entorno del hijo (B1), nunca en $env: de esta sesión.
        $url = "postgresql://kiosco_owner:$([Uri]::EscapeDataString($plain))@127.0.0.1:5432/kiosco?schema=public"
        Register-SessionSecret -Value $url
        $childEnv = @{ MIGRATION_DATABASE_URL = $url; PRISMA_TARGET = 'migrate' }
        foreach ($script in @('db:migrate:deploy', 'db:grants')) {
          $r = Invoke-AppNpm -Ctx $Ctx -Script $script -Environment $childEnv -SecretValue @($plain, $url)
          if ($r.ExitCode -ne 0) { throw "npm run $script terminó con código $($r.ExitCode)." }
        }
      } finally { $plain = $null; $url = $null; $childEnv = $null }
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $app = Get-CachedSecret -Name 'kiosco_app'
      if ($null -eq $app) { $c = Get-EnvDatabaseCredential -EnvFile $Ctx.Paths.EnvFile -Name 'DATABASE_URL'; if ($c) { $app = $c.Password } }
      $a = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'kiosco_app' -Password $app -Database 'kiosco' -Sql "SELECT unaccent(U&'Caf\00E9');"
      if ($a[0][0] -ne 'Cafe') { return (New-CheckResult -Ok $false -Message "unaccent('Café') no da 'Cafe'.") }
      # kiosco_app no puede modificar ni borrar la auditoría (equivale a probar un UPDATE que falla, sin tocar datos).
      $b = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'kiosco_app' -Password $app -Database 'kiosco' -Sql "SELECT has_table_privilege('kiosco_app','audit_logs','UPDATE'), has_table_privilege('kiosco_app','audit_logs','DELETE'), has_table_privilege('kiosco_app','audit_logs','TRUNCATE');"
      if ($b[0] -contains 't') { return (New-CheckResult -Ok $false -Message 'kiosco_app puede modificar o borrar audit_logs: los permisos (db:grants) no quedaron bien.') }
      New-CheckResult -Ok $true -Message 'Migraciones al día, unaccent anda y la auditoría no se puede modificar con kiosco_app.'
    }

  New-SetupStep -Id 'db.seedproduction' -Title 'Datos iniciales (medios de pago y "Varios")' -Guide '05, paso 2' -Group 5 -Requires @('db.migrate') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $r = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password (Get-CachedSecret -Name 'postgres') -Database 'kiosco' -Sql "SELECT (SELECT count(*) FROM payment_methods), (SELECT count(*) FROM products WHERE lower(name) = 'varios');"
      New-TestResult -Status $(if ([int]$r[0][0] -ge 5 -and [int]$r[0][1] -ge 1) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      # Nunca npm run db:seed (datos de ejemplo).
      $r = Invoke-AppNpm -Ctx $Ctx -Script 'db:seed:production'
      if ($r.ExitCode -ne 0) { throw "El seed de producción terminó con código $($r.ExitCode)." }
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $r = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password (Get-CachedSecret -Name 'postgres') -Database 'kiosco' -Sql "SELECT (SELECT count(*) FROM payment_methods), (SELECT count(*) FROM products WHERE lower(name) = 'varios');"
      if ([int]$r[0][0] -lt 5) { return (New-CheckResult -Ok $false -Message "Faltan medios de pago (hay $($r[0][0]), tienen que ser 5).") }
      if ([int]$r[0][1] -lt 1) { return (New-CheckResult -Ok $false -Message 'Falta el producto "Varios".') }
      New-CheckResult -Ok $true -Message 'Existe "Varios" y los medios de pago.'
    }

  New-SetupStep -Id 'db.owner' -Title 'Dueño del sistema' -Guide '05, paso 3' -Group 5 -Requires @('db.seedproduction') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $r = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password (Get-CachedSecret -Name 'postgres') -Database 'kiosco' -Sql "SELECT count(*) FROM users WHERE role = 'OWNER';"
      New-TestResult -Status $(if ([int]$r[0][0] -ge 1) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $user = $null
      for ($i = 0; $i -lt 3 -and $null -eq $user; $i++) {
        $u = Read-SetupText -Key 'db.owner.username' -Prompt 'Usuario del dueño del sistema (minúsculas, sin acentos)'
        $chk = Test-OwnerUsername -Name $u
        if ($chk.Valid) { $user = $u.Trim().ToLowerInvariant() } else { Write-SetupMessage -Kind Warn -Text $chk.Reason }
      }
      if ($null -eq $user) { throw 'No se pudo elegir un nombre de usuario válido para el dueño.' }
      $full = Read-SetupText -Key 'db.owner.fullname' -Prompt 'Nombre completo del dueño'
      $chk = Test-OwnerFullName -Name $full
      if (-not $chk.Valid) { throw $chk.Reason }
      $pw = Read-SetupNewSecret -Key 'owner' -Prompt 'Clave del dueño (mínimo 8 caracteres)' -Validate { param($p) Test-OwnerPassword -Password $p }
      $plain = ConvertFrom-SecureStringPlain -Secure $pw
      try {
        # Las respuestas van por entrada estándar en UTF-8 (B4: el nombre puede llevar acentos o eñe): usuario, nombre, clave, clave.
        $stdin = "$user`n$($full.Trim())`n$plain`n$plain`n"
        $r = Invoke-AppNpm -Ctx $Ctx -Script 'owner:reset' -StdIn $stdin -SecretValue @($plain)
        if ($r.ExitCode -ne 0) { throw "owner:reset terminó con código $($r.ExitCode). $($r.Output.Trim())" }
      } finally { $plain = $null; $stdin = $null; $pw.Dispose() }
      $script:LastOwnerUser = $user
      $script:LastOwnerFullName = $full.Trim()
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $sql = "SELECT count(*) FROM users WHERE role = 'OWNER'"
      if ($script:LastOwnerFullName) { $sql += " AND username = $(ConvertTo-SqlUnicodeLiteral -Text $script:LastOwnerUser) AND full_name = $(ConvertTo-SqlUnicodeLiteral -Text $script:LastOwnerFullName)" }
      $r = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password (Get-CachedSecret -Name 'postgres') -Database 'kiosco' -Sql ($sql + ';')
      if ([int]$r[0][0] -lt 1) { return (New-CheckResult -Ok $false -Message 'No existe el usuario dueño con ese nombre (revisá que los acentos hayan quedado bien).') }
      New-CheckResult -Ok $true -Message 'Dueño del sistema creado.'
    }
}

$script:LastOwnerUser = ''
$script:LastOwnerFullName = ''
