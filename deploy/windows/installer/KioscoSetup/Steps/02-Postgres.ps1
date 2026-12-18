# Grupo 2: guía 02, PostgreSQL 16 (ADR 009 6.6, 8.1, 8.2 y 8.3).
# Orden: detectar (sin conectarse) -> instalar si falta -> clave de postgres (o recuperarla) -> inspeccionar (ya conectado)
# -> postgresql.conf -> pg_hba.conf -> reiniciar y comprobar.

$script:PgAllowedDatabases = @('kiosco', 'kiosco_prueba', 'postgres')
$script:PgAllowedLoginRoles = @('postgres', 'kiosco_owner', 'kiosco_app', 'kiosco_backup')

# Guarda en el estado las rutas de la instalación de PostgreSQL 16 (sin secretos). Devuelve $true si hay una.
function Save-PgInstallationChoice {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $s = $Ctx.State
  $all = @(Get-PgInstallation)
  Set-StateChoice -State $s -Name 'pg.otherMajor' -Value @($all | Where-Object { $_.Major -ne 16 } | ForEach-Object { "$($_.ServiceName) ($($_.Major))" })
  $pg16 = @($all | Where-Object { $_.Major -eq 16 }) | Select-Object -First 1
  Set-StateChoice -State $s -Name 'pg.installed' -Value ($null -ne $pg16)
  if ($null -eq $pg16) { return $false }
  Set-StateChoice -State $s -Name 'pg.service' -Value $pg16.ServiceName
  Set-StateChoice -State $s -Name 'pg.baseDir' -Value $pg16.BaseDir
  Set-StateChoice -State $s -Name 'pg.dataDir' -Value $pg16.DataDir
  foreach ($k in @('pg.confFile', 'pg.autoConfFile', 'pg.hbaFile', 'pg.identFile')) { if ($s.choices.ContainsKey($k)) { $s.choices.Remove($k) } }
  $pg = Get-PgContext -Ctx $Ctx
  # hba_file e ident_file pueden estar puestos en postgresql.conf apuntando a otro lado (8.3).
  if ([System.IO.File]::Exists($pg.ConfFile)) {
    $eff = Get-PgEffectiveSetting -ConfPath $pg.ConfFile -AutoConfPath $pg.AutoConfFile
    foreach ($pair in @(@('hba_file', 'pg.hbaFile'), @('ident_file', 'pg.identFile'))) {
      if ($eff.ContainsKey($pair[0])) {
        $v = [string]$eff[$pair[0]].Value
        if (-not [System.IO.Path]::IsPathRooted($v)) { $v = [System.IO.Path]::Combine($pg.DataDir, $v) }
        Set-StateChoice -State $s -Name $pair[1] -Value $v.Replace('/', '\')
      }
    }
  }
  $true
}

# Problemas de configuración que se ven leyendo archivos, sin conectarse (postgres.detect, 8.3). Lista de textos.
function Get-PgDetectionProblem {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $s = $Ctx.State
  $problems = New-Object System.Collections.Generic.List[string]
  $other = @(Get-StateChoice -State $s -Name 'pg.otherMajor' -Default @())
  if ($other.Count -gt 0) {
    $problems.Add("Hay otra versión de PostgreSQL instalada: $($other -join ', '). El instalador solo trabaja con la 16 y no toca otras (P-8). Avisá al desarrollador.")
  }
  if (-not [bool](Get-StateChoice -State $s -Name 'pg.installed' -Default $false)) { return $problems.ToArray() }
  $pg = Get-PgContext -Ctx $Ctx
  if (-not [System.IO.File]::Exists($pg.ConfFile)) { $problems.Add("No se encuentra postgresql.conf en $($pg.ConfFile)."); return $problems.ToArray() }
  $eff = Get-PgEffectiveSetting -ConfPath $pg.ConfFile -AutoConfPath $pg.AutoConfFile
  $preload = if ($eff.ContainsKey('shared_preload_libraries')) { $eff['shared_preload_libraries'].Value } else { '' }
  $risk = @(Get-PgPreloadRisk -Value $preload)
  if ($risk.Count -gt 0) { $problems.Add("shared_preload_libraries tiene $($risk -join ', '): guardarían el texto de las órdenes (con los verificadores de las claves). Lo revisa el desarrollador (M2).") }
  $arch = @(Get-PgArchiveRisk -Effective $eff)
  if ($arch.Count -gt 0) { $problems.Add("El archivado de PostgreSQL está activo ($($arch -join ', ')): copiaría la base a otro lado (M2).") }
  if ([System.IO.File]::Exists($pg.AutoConfFile)) {
    $unknown = @(Get-PgAutoConfUnknown -Entry @(Get-PgConfEntry -Path $pg.AutoConfFile))
    if ($unknown.Count -gt 0) {
      $problems.Add("postgresql.auto.conf tiene parámetros que el instalador no conoce ($(($unknown | ForEach-Object { "$($_.Name) = $($_.Value)" }) -join '; ')). Se puso con ALTER SYSTEM: lo revisa el desarrollador (M3).")
    }
  }
  $problems.ToArray()
}

# Problemas que se ven ya conectado (postgres.inspect, 8.3). Entradas: bases, roles (nombre|super|login), número de tablas de
# 'kiosco', valores vivos y si la instalación de la base es nuestra. Pura, para probarla.
function Get-PgInspectionProblem {
  [CmdletBinding()]
  param(
    [string[]]$Database = @(), [string[]]$RoleRow = @(), [int]$KioscoTableCount = 0, [bool]$KioscoIsOurs = $false,
    [string]$PreloadValue = '', [string]$ArchiveMode = 'off', [string]$ArchiveCommand = '', [string]$ArchiveLibrary = ''
  )
  $p = New-Object System.Collections.Generic.List[string]
  $extraDb = @($Database | Where-Object { $script:PgAllowedDatabases -notcontains $_ })
  if ($extraDb.Count -gt 0) { $p.Add("Hay otras bases en este PostgreSQL ($($extraDb -join ', ')): puede ser de otra aplicación. No se toca nada (P-7).") }
  $roles = @($RoleRow | ForEach-Object { , ($_ -split '\|') })
  $supers = @($roles | Where-Object { $_[1] -eq 't' -and $_[0] -ne 'postgres' } | ForEach-Object { $_[0] })
  if ($supers.Count -gt 0) { $p.Add("Hay superusuarios que no son postgres: $($supers -join ', '). Puede ser de otra aplicación o una puerta trasera (M3).") }
  $logins = @($roles | Where-Object { $_[2] -eq 't' -and $script:PgAllowedLoginRoles -notcontains $_[0] } | ForEach-Object { $_[0] })
  if ($logins.Count -gt 0) { $p.Add("Hay usuarios con permiso de entrar que no son nuestros: $($logins -join ', '). No se borra nada sin una persona (M3).") }
  if (@(Get-PgPreloadRisk -Value $PreloadValue).Count -gt 0) { $p.Add("shared_preload_libraries (valor vivo) tiene $((Get-PgPreloadRisk -Value $PreloadValue) -join ', ') (M2).") }
  if ($ArchiveMode -in @('on', 'always') -or $ArchiveCommand.Trim() -notin @('', '(disabled)') -or $ArchiveLibrary.Trim() -ne '') {
    $p.Add('El archivado de PostgreSQL está activo (valor vivo) (M2).')
  }
  if ($KioscoTableCount -gt 0 -and -not $KioscoIsOurs) {
    $p.Add("La base 'kiosco' ya tiene $KioscoTableCount tablas y no es de esta instalación: parece una instalación hecha a mano y en uso. Seguí la guía 09 (actualizar) o avisá al desarrollador.")
  }
  $p.ToArray()
}

function Wait-PgReady {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)]$Pg, [AllowNull()][System.Security.SecureString]$Password, [int]$TimeoutSeconds = 60)
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  do {
    if (Test-PgLogin -PsqlPath $Pg.PsqlPath -User 'postgres' -Password $Password) { return $true }
    Microsoft.PowerShell.Utility\Start-Sleep -Seconds 2
  } while ([DateTime]::UtcNow -lt $deadline)
  $false
}

# Valores vivos de pg_settings de la tabla de ADR 006 2.2: devuelve los que NO coinciden o vienen de postgresql.auto.conf.
function Get-PgLiveSettingProblem {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$Pg, [Parameter(Mandatory = $true)][System.Security.SecureString]$Password)
  $names = @($script:PgExpectedSettings.Keys) + $script:PgMustBeOn
  $list = ($names | ForEach-Object { "'$_'" }) -join ','
  $rows = Invoke-SetupQuery -PsqlPath $Pg.PsqlPath -User 'postgres' -Password $Password -Sql "SELECT name, setting, COALESCE(unit, ''), COALESCE(sourcefile, '') FROM pg_settings WHERE name IN ($list);"
  $seen = @{}
  $bad = New-Object System.Collections.Generic.List[string]
  foreach ($r in $rows) {
    $name = $r[0]; $seen[$name] = $true
    if ($r[3] -like '*postgresql.auto.conf') { $bad.Add("$name viene de postgresql.auto.conf"); continue }
    if ($script:PgMustBeOn -contains $name) { if ($r[1] -ne 'on') { $bad.Add("$name no está en on") }; continue }
    $actual = Get-PgSettingComparable -Setting $r[1] -Unit $r[2]
    $class = if ($name -eq 'log_min_duration_statement') { 't' } else { '' }
    $expected = ConvertTo-PgComparableValue -Value $script:PgExpectedSettings[$name] -DefaultClass $class
    if ($actual -cne $expected) { $bad.Add("$name es '$($r[1])$($r[2])' y tiene que ser '$($script:PgExpectedSettings[$name])'") }
  }
  foreach ($n in $names) { if (-not $seen.ContainsKey($n)) { $bad.Add("no se pudo leer $n") } }
  $bad.ToArray()
}

function Get-PostgresStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'postgres.detect' -Title 'Buscar PostgreSQL ya instalado' -Guide '02' -Group 2 -Requires @('windows.dailyuser') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Apply { param($Ctx) [void](Save-PgInstallationChoice -Ctx $Ctx) } `
    -Verify {
      param($Ctx)
      $problems = @(Get-PgDetectionProblem -Ctx $Ctx)
      if ($problems.Count -gt 0) { return (New-CheckResult -Ok $false -Message ($problems -join ' ')) }
      $installed = [bool](Get-StateChoice -State $Ctx.State -Name 'pg.installed' -Default $false)
      New-CheckResult -Ok $true -Message $(if ($installed) { 'PostgreSQL 16 ya instalado; configuración revisada sin conectarse.' } else { 'PostgreSQL no está instalado.' })
    }

  New-SetupStep -Id 'postgres.install' -Title 'Instalar PostgreSQL 16' -Guide '02, paso 1' -Group 2 -Requires @('postgres.detect') -Secrets @('postgres') `
    -Test { param($Ctx) New-TestResult -Status $(if ([bool](Get-StateChoice -State $Ctx.State -Name 'pg.installed' -Default $false)) { 'Done' } else { 'NotDone' }) } `
    -Apply {
      param($Ctx)
      $real = Read-SetupNewSecret -Key 'postgres' -Prompt 'Elegí la clave de postgres (20 o más letras y números; la tipea quien instala, nunca se propone una)' `
        -Validate { param($p) Test-DbPassword -Password $p }
      Set-CachedSecret -Name 'postgres' -Value $real
      $installer = Get-Artifact -Entry (Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'postgresql') -SourceDir $Ctx.SourceDir -StagingDir $Ctx.Paths.Staging
      Install-PostgresWithOneTimePassword -Ctx $Ctx -InstallerPath $installer -RealPassword $real
      Set-StateChoice -State $Ctx.State -Name 'pg.installed' -Value $true
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $svc = Get-SetupService -Name $pg.Service
      if ($null -eq $svc) { return (New-CheckResult -Ok $false -Message "No existe el servicio $($pg.Service).") }
      if ($svc.Status -ne 'Running') { return (New-CheckResult -Ok $false -Message "El servicio $($pg.Service) está $($svc.Status) y tiene que estar Running.") }
      if ($svc.StartType -ne 'Automatic') { return (New-CheckResult -Ok $false -Message "El servicio $($pg.Service) tiene inicio $($svc.StartType) y tiene que ser Automatic.") }
      $v = Invoke-SetupNative -FilePath $pg.PsqlPath -ArgumentList @('--version')
      if ($v.ExitCode -ne 0 -or $v.Output -notmatch '\s16\.\d+') { return (New-CheckResult -Ok $false -Message "psql no dice 16.x ($($v.Output.Trim()))." ) }
      New-CheckResult -Ok $true -Message "Servicio $($pg.Service) en marcha; $($v.Output.Trim())."
    }

  New-SetupStep -Id 'postgres.superpassword' -Title 'Clave de postgres' -Guide '02, paso 3' -Group 2 -Requires @('postgres.install') -Secrets @('postgres') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $cached = Get-CachedSecret -Name 'postgres'
      if ($null -ne $cached -and -not [bool](Get-StateChoice -State $Ctx.State -Name 'recovery.needed' -Default $false) -and (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $cached)) { return (New-TestResult -Status Done) }
      New-TestResult -Status NotDone
    } `
    -Apply {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $needRecovery = [bool](Get-StateChoice -State $Ctx.State -Name 'recovery.needed' -Default $false)
      if (-not $needRecovery) {
        $knows = Confirm-SetupAction -Key 'postgres.knows' -Prompt 'PostgreSQL ya estaba instalado: ¿sabés la clave del usuario postgres?' -Default $true
        if ($knows) {
          $typed = Read-SetupSecret -Key 'postgres.existing' -Prompt 'Clave actual de postgres'
          if (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $typed) {
            $check = Test-DbPassword -Password $typed
            if ($check.Valid) { Set-CachedSecret -Name 'postgres' -Value $typed; return }
            # La clave sirve para entrar pero no cumple las reglas (P-4): se cambia ahora.
            Write-SetupMessage -Kind Warn -Text "La clave de postgres no cumple las reglas del kiosco ($($check.Reason)). Hay que cambiarla."
            Set-CachedSecret -Name 'postgres.old' -Value $typed
            $new = Read-SetupNewSecret -Key 'postgres' -Prompt 'Clave nueva para postgres (20 o más letras y números)' -Validate { param($p) Test-DbPassword -Password $p }
            Set-PgRolePassword -PsqlPath $pg.PsqlPath -AdminUser 'postgres' -AdminPassword $typed -Role 'postgres' -NewPassword $new
            Set-CachedSecret -Name 'postgres' -Value $new
            return
          }
          Write-SetupMessage -Kind Warn -Text 'Esa clave no entra.'
        }
      }
      $go = Confirm-SetupWord -Key 'postgres.recover.confirm' -Word 'RECUPERAR' `
        -Prompt 'Voy a abrir la base sin clave unos segundos, solo para tu usuario de Windows y solo desde esta PC, para poner una clave nueva a postgres. Conviene que no haya nadie con sesión iniciada en la cuenta del mostrador. Escribí RECUPERAR para seguir'
      if (-not $go) { throw 'No se confirmó la recuperación de la clave de postgres. No se cambió nada.' }
      $new2 = Read-SetupNewSecret -Key 'postgres' -Prompt 'Clave NUEVA para postgres (20 o más letras y números)' -Validate { param($p) Test-DbPassword -Password $p }
      Invoke-PostgresRecovery -Ctx $Ctx -NewPassword $new2
      Set-CachedSecret -Name 'postgres' -Value $new2
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $c = Get-CachedSecret -Name 'postgres'
      if ($null -eq $c -or -not (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $c)) { return (New-CheckResult -Ok $false -Message 'No se pudo entrar como postgres con la clave escrita.') }
      New-CheckResult -Ok $true -Message 'Entra como postgres.'
    }

  New-SetupStep -Id 'postgres.inspect' -Title 'Revisar bases, usuarios y configuración viva' -Guide '02' -Group 2 -Requires @('postgres.superpassword') -Secrets @('postgres') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Apply {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      $q = { param($sql, $db) Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Database $db -Sql $sql }
      # Las rutas reales las dice el servidor (no se suponen).
      $live = @{}
      foreach ($r in (& $q "SELECT name, setting FROM pg_settings WHERE name IN ('config_file','hba_file','ident_file','data_directory','shared_preload_libraries','archive_mode','archive_command','archive_library');" 'postgres')) { $live[$r[0]] = $r[1] }
      $norm = { param($p) ([string]$p).Replace('/', '\').TrimEnd('\') }
      if ($live.ContainsKey('data_directory') -and (& $norm $live['data_directory']) -ine (& $norm $pg.DataDir)) {
        throw "La carpeta de datos que dice el servidor ($($live['data_directory'])) no coincide con la que se detectó ($($pg.DataDir))."
      }
      Set-StateChoice -State $Ctx.State -Name 'pg.confFile' -Value (& $norm $live['config_file'])
      Set-StateChoice -State $Ctx.State -Name 'pg.hbaFile' -Value (& $norm $live['hba_file'])
      Set-StateChoice -State $Ctx.State -Name 'pg.identFile' -Value (& $norm $live['ident_file'])
      $dbs = @(& $q 'SELECT datname FROM pg_database WHERE NOT datistemplate;' 'postgres' | ForEach-Object { $_[0] })
      $roleRows = @(& $q "SELECT rolname, rolsuper, rolcanlogin FROM pg_roles WHERE rolname !~ '^pg_';" 'postgres' | ForEach-Object { $_ -join '|' })
      $tables = 0
      if ($dbs -contains 'kiosco') { $tables = [int]((& $q "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';" 'kiosco')[0][0]) }
      $ours = ([string](Get-StepRecord -State $Ctx.State -Id 'db.migrate').status -eq 'Done') -or ([int](Get-StepRecord -State $Ctx.State -Id 'db.migrate').attempts -gt 0)
      $problems = @(Get-PgInspectionProblem -Database $dbs -RoleRow $roleRows -KioscoTableCount $tables -KioscoIsOurs $ours `
          -PreloadValue ([string]$live['shared_preload_libraries']) -ArchiveMode ([string]$live['archive_mode']) -ArchiveCommand ([string]$live['archive_command']) -ArchiveLibrary ([string]$live['archive_library']))
      Set-StateChoice -State $Ctx.State -Name 'inspect.problems' -Value $problems
      Write-SetupLog -Message "Bases: $($dbs -join ', '). Roles: $($roleRows -join '; ')."
    } `
    -Verify {
      param($Ctx)
      $p = @(Get-StateChoice -State $Ctx.State -Name 'inspect.problems' -Default @())
      if ($p.Count -gt 0) { return (New-CheckResult -Ok $false -Message ($p -join ' ')) }
      New-CheckResult -Ok $true -Message 'Sin bases, usuarios ni extensiones ajenas.'
    }

  New-SetupStep -Id 'postgres.conf' -Title 'Ajustar postgresql.conf' -Guide '02, paso 2' -Group 2 -Requires @('postgres.inspect') -Secrets @('postgres') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $eff = Get-PgEffectiveSetting -ConfPath $pg.ConfFile -AutoConfPath $pg.AutoConfFile
      $bad = @(Get-PgSettingMismatch -Effective $eff)
      $fromAuto = @($eff.Values | Where-Object { $_.File -eq $pg.AutoConfFile -and (@($script:PgExpectedSettings.Keys) + $script:PgMustBeOn) -contains $_.Name })
      New-TestResult -Status $(if ($bad.Count -eq 0 -and $fromAuto.Count -eq 0) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      $eff = Get-PgEffectiveSetting -ConfPath $pg.ConfFile -AutoConfPath $pg.AutoConfFile
      $dataRoot = ([string]$pg.DataDir).TrimEnd('\') + '\'
      [void](Backup-SetupFile -Path $pg.ConfFile -BackupDir $Ctx.Paths.Backup)
      # Primero se sacan de postgresql.auto.conf (ALTER SYSTEM RESET) los parámetros que son nuestros: pisarían a postgresql.conf.
      $known = @($script:PgExpectedSettings.Keys) + $script:PgMustBeOn
      $inAuto = @($eff.Values | Where-Object { $_.File -eq $pg.AutoConfFile -and $known -contains $_.Name } | ForEach-Object { $_.Name })
      if ($inAuto.Count -gt 0) {
        $sql = ($inAuto | ForEach-Object { "ALTER SYSTEM RESET $($_);" }) -join "`n"
        [void](Invoke-SetupPsql -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Sql $sql -ThrowOnError)
        Write-SetupLog -Message "ALTER SYSTEM RESET de: $($inAuto -join ', ')"
      }
      # Cada parámetro se corrige en el archivo donde está (si es un include, tiene que estar dentro de la carpeta de datos).
      $targets = @{}
      foreach ($name in $script:PgExpectedSettings.Keys) { $targets[$name] = $script:PgExpectedSettings[$name] }
      foreach ($name in $script:PgMustBeOn) { if ($eff.ContainsKey($name) -and $eff[$name].Value.ToLowerInvariant() -notin @('on', 'true', 'yes', '1')) { $targets[$name] = 'on' } }
      foreach ($name in $targets.Keys) {
        $file = $pg.ConfFile
        if ($eff.ContainsKey($name) -and $eff[$name].File -ne $pg.AutoConfFile) {
          $file = $eff[$name].File
          if (-not $file.StartsWith($dataRoot, [StringComparison]::OrdinalIgnoreCase) -and $file -ne $pg.ConfFile) {
            throw "El parámetro $name viene de $file, que está fuera de la carpeta de datos. Lo revisa el desarrollador."
          }
          if ($file -ne $pg.ConfFile) { [void](Backup-SetupFile -Path $file -BackupDir $Ctx.Paths.Backup) }
        }
        $text = Read-PgConfTextFile -Path $file
        Write-PgConfTextFile -Path $file -Text (Set-PgConfSetting -Text $text -Name $name -Value $targets[$name])
      }
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $eff = Get-PgEffectiveSetting -ConfPath $pg.ConfFile -AutoConfPath $pg.AutoConfFile
      $bad = @(Get-PgSettingMismatch -Effective $eff)
      if ($bad.Count -gt 0) { return (New-CheckResult -Ok $false -Message "Los archivos no tienen el valor esperado de: $($bad -join ', ').") }
      $fromAuto = @($eff.Values | Where-Object { $_.File -eq $pg.AutoConfFile -and (@($script:PgExpectedSettings.Keys) + $script:PgMustBeOn) -contains $_.Name })
      if ($fromAuto.Count -gt 0) { return (New-CheckResult -Ok $false -Message "postgresql.auto.conf todavía pisa: $(($fromAuto | ForEach-Object { $_.Name }) -join ', ').") }
      New-CheckResult -Ok $true -Message 'postgresql.conf con los valores de ADR 006 2.2 (el valor vivo se comprueba al reiniciar).'
    }

  New-SetupStep -Id 'postgres.hba' -Title 'Quién puede entrar a la base (pg_hba.conf)' -Guide '02, paso 4' -Group 2 -Requires @('postgres.conf') -Secrets @('postgres') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $hba = @(ConvertFrom-PgHbaText -Text (Read-PgConfTextFile -Path $pg.HbaFile))
      $ident = @(ConvertFrom-PgHbaText -Text (Read-PgConfTextFile -Path $pg.IdentFile))
      # pg_ident.conf: sin líneas activas (el analizador de pg_hba sirve para ver si hay alguna).
      New-TestResult -Status $(if ((Test-PgHbaIsFinal -Rule $hba) -and $ident.Count -eq 0) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      # Una clave guardada en formato md5 dejaría de servir con scram-sha-256: se vuelve a poner la de postgres como SCRAM.
      Set-PgRolePassword -PsqlPath $pg.PsqlPath -AdminUser 'postgres' -AdminPassword $pw -Role 'postgres' -NewPassword $pw
      $hb = Backup-SetupFile -Path $pg.HbaFile -BackupDir $Ctx.Paths.Backup
      $ib = Backup-SetupFile -Path $pg.IdentFile -BackupDir $Ctx.Paths.Backup
      Set-StateChoice -State $Ctx.State -Name 'pg.hbaOriginalBackup' -Value $hb.Backup
      Set-StateChoice -State $Ctx.State -Name 'pg.hbaOriginalBackupSha256' -Value $hb.Sha256
      Set-StateChoice -State $Ctx.State -Name 'pg.identOriginalBackup' -Value $ib.Backup
      Write-PgConfTextFile -Path $pg.HbaFile -Text (New-PgHbaText)
      Write-PgConfTextFile -Path $pg.IdentFile -Text (New-PgIdentText)
      Invoke-PgReload -Pg $pg
      Microsoft.PowerShell.Utility\Start-Sleep -Seconds 2
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      $rules = @(ConvertFrom-PgHbaText -Text (Read-PgConfTextFile -Path $pg.HbaFile))
      if (-not (Test-PgHbaIsFinal -Rule $rules)) { return (New-CheckResult -Ok $false -Message 'pg_hba.conf no tiene exactamente las tres líneas definitivas.') }
      # pg_hba_file_rules mira el ARCHIVO; la prueba real es conectar sin clave (ya recargado).
      $rows = Invoke-SetupQuery -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw -Sql "SELECT count(*), count(*) FILTER (WHERE error IS NOT NULL), count(*) FILTER (WHERE auth_method IN ('trust', 'sspi')) FROM pg_hba_file_rules;"
      $r = $rows[0]
      if ([int]$r[0] -ne 3 -or [int]$r[1] -ne 0 -or [int]$r[2] -ne 0) { return (New-CheckResult -Ok $false -Message "pg_hba_file_rules no coincide (reglas $($r[0]), con error $($r[1]), con trust o sspi $($r[2])).") }
      if (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $null) { return (New-CheckResult -Ok $false -Message 'ALERTA: se puede entrar como postgres SIN clave. No uses esta PC hasta revisarla.') }
      if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw)) { return (New-CheckResult -Ok $false -Message 'Con la configuración nueva, postgres no entra con su clave.') }
      New-CheckResult -Ok $true -Message 'pg_hba.conf con las tres reglas, sin trust ni sspi; entrar sin clave falla.'
    }

  New-SetupStep -Id 'postgres.restart' -Title 'Reiniciar PostgreSQL y comprobar' -Guide '02, paso 5' -Group 2 -Requires @('postgres.hba') -Secrets @('postgres') `
    -Test {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $pw)) { return (New-TestResult -Status NotDone) }
      New-TestResult -Status $(if (@(Get-PgLiveSettingProblem -Pg $pg -Password $pw).Count -eq 0) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      Restart-SetupService -Name $pg.Service
      if (-not (Wait-PgReady -Pg $pg -Password (Get-CachedSecret -Name 'postgres'))) { throw 'PostgreSQL no volvió a responder después de reiniciar.' }
    } `
    -Verify {
      param($Ctx)
      $pg = Get-PgContext -Ctx $Ctx
      $pw = Get-CachedSecret -Name 'postgres'
      $svc = Get-SetupService -Name $pg.Service
      if ($null -eq $svc -or $svc.Status -ne 'Running' -or $svc.StartType -ne 'Automatic') { return (New-CheckResult -Ok $false -Message "El servicio $($pg.Service) tiene que estar Running y Automatic.") }
      $bad = @(Get-PgLiveSettingProblem -Pg $pg -Password $pw)
      if ($bad.Count -gt 0) { return (New-CheckResult -Ok $false -Message "PostgreSQL no tiene la configuración esperada: $($bad -join '; ').") }
      New-CheckResult -Ok $true -Message 'PostgreSQL reiniciado: valores vivos correctos, fsync y compañía en on.'
    }
}
