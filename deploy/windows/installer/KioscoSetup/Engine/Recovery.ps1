# PostgreSQL: instalación silenciosa con clave de un solo uso (ADR 009 8.1, M1) y recuperación de la clave de postgres
# (8.2, A1, error 5). Las funciones chicas (respaldar, restaurar, recargar, reiniciar, consultar) están separadas para que
# Pester las pueda simular y comprobar que el "finally" siempre cierra la ventana.
#
# VÍA DE LA VENTANA (SSPI o trust): se elige con $Ctx.RecoveryMode ('sspi' por defecto). Se decide en la VM (ADR 8.2); el
# código es el mismo, solo cambia el texto del pg_hba.conf temporal.

# --- Contexto de PostgreSQL (rutas reales guardadas por postgres.detect / postgres.inspect) ----------------------------------

function Get-PgContext {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $s = $Ctx.State
  $base = [string](Get-StateChoice -State $s -Name 'pg.baseDir' -Default '')
  $data = [string](Get-StateChoice -State $s -Name 'pg.dataDir' -Default '')
  $conf = [string](Get-StateChoice -State $s -Name 'pg.confFile' -Default $(if ($data) { [System.IO.Path]::Combine($data, 'postgresql.conf') } else { '' }))
  [pscustomobject]@{
    Service      = [string](Get-StateChoice -State $s -Name 'pg.service' -Default 'postgresql-x64-16')
    BaseDir      = $base
    DataDir      = $data
    ConfFile     = $conf
    AutoConfFile = [string](Get-StateChoice -State $s -Name 'pg.autoConfFile' -Default $(if ($data) { [System.IO.Path]::Combine($data, 'postgresql.auto.conf') } else { '' }))
    HbaFile      = [string](Get-StateChoice -State $s -Name 'pg.hbaFile' -Default $(if ($data) { [System.IO.Path]::Combine($data, 'pg_hba.conf') } else { '' }))
    IdentFile    = [string](Get-StateChoice -State $s -Name 'pg.identFile' -Default $(if ($data) { [System.IO.Path]::Combine($data, 'pg_ident.conf') } else { '' }))
    PsqlPath     = $(if ($base) { Get-PgBinPath -BaseDir $base -Program 'psql.exe' } else { '' })
    PgCtlPath    = $(if ($base) { Get-PgBinPath -BaseDir $base -Program 'pg_ctl.exe' } else { '' })
  }
}

# --- Piezas simulables ------------------------------------------------------------------------------------------------

# Copia byte a byte y devuelve la ruta del respaldo y su SHA-256. Los respaldos no llevan claves (esos archivos no tienen ninguna).
function Backup-SetupFile {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$BackupDir, [DateTime]$Now = (Get-SetupNow))
  [void][System.IO.Directory]::CreateDirectory($BackupDir)
  $dest = [System.IO.Path]::Combine($BackupDir, ('{0}.{1:yyyyMMdd-HHmmss}' -f [System.IO.Path]::GetFileName($Path), $Now))
  [System.IO.File]::Copy($Path, $dest, $true)
  [pscustomobject]@{ Backup = $dest; Sha256 = (Get-FileSha256 -Path $dest) }
}

# Vuelve a escribir el archivo desde el respaldo y comprueba su SHA-256.
function Restore-SetupFile {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Backup, [Parameter(Mandatory = $true)][string]$Target, [Parameter(Mandatory = $true)][string]$ExpectedSha256)
  [System.IO.File]::Copy($Backup, $Target, $true)
  $now = Get-FileSha256 -Path $Target
  if (-not [string]::Equals($now, $ExpectedSha256, [StringComparison]::OrdinalIgnoreCase)) { throw "$Target no quedó igual que su respaldo (SHA-256 distinto)." }
}

# Recarga la configuración (pg_ctl reload); si no anda, reinicia el servicio.
function Invoke-PgReload {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$Pg)
  $r = Invoke-SetupNative -FilePath $Pg.PgCtlPath -ArgumentList @('reload', '-D', $Pg.DataDir)
  if ($r.ExitCode -ne 0) {
    Write-SetupLog -Message 'pg_ctl reload no anduvo: se reinicia el servicio.' -Level WARN
    Restart-SetupService -Name $Pg.Service
  }
}

function Save-SetupStateIfEnabled {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  if ($Ctx.StateEnabled) { Save-SetupState -State $Ctx.State -Path $Ctx.Paths.StateFile }
}

# --- Foto de seguridad de la base postgres (8.2 pasos 6 y 9) -----------------------------------------------------------

function Get-PgSecuritySnapshot {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$Pg, [AllowNull()][System.Security.SecureString]$Password)
  $q = {
    param($sql, $db)
    Invoke-SetupQuery -PsqlPath $Pg.PsqlPath -User 'postgres' -Password $Password -Database $db -Sql $sql
  }
  $roles = & $q "SELECT rolname, rolsuper, rolcanlogin, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY 1;" 'postgres'
  $ext = & $q 'SELECT extname FROM pg_extension ORDER BY 1;' 'postgres'
  $fn = & $q "SELECT n.nspname || '.' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1;" 'postgres'
  $evt = & $q 'SELECT evtname FROM pg_event_trigger ORDER BY 1;' 'postgres'
  $flat = { param($rows) @($rows | ForEach-Object { $_ -join '|' }) }
  @{ Roles = (& $flat $roles); Extensions = (& $flat $ext); Functions = (& $flat $fn); EventTriggers = (& $flat $evt) }
}

# Compara contra la foto de antes de la ventana (o, si no hay, contra una instalación limpia). Devuelve la lista de problemas.
function Compare-PgSecuritySnapshot {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$After, $Before = $null)
  $problems = New-Object System.Collections.Generic.List[string]
  $supers = @($After.Roles | Where-Object { ($_ -split '\|')[1] -eq 't' } | ForEach-Object { ($_ -split '\|')[0] })
  if (@($supers | Where-Object { $_ -ne 'postgres' }).Count -gt 0) { $problems.Add("hay superusuarios que no son postgres: $(($supers | Where-Object { $_ -ne 'postgres' }) -join ', ')") }
  if ($null -ne $Before) {
    foreach ($kind in @('Roles', 'Extensions', 'Functions', 'EventTriggers')) {
      $diff = @(Compare-Object -ReferenceObject @($Before[$kind]) -DifferenceObject @($After[$kind]))
      if ($diff.Count -gt 0) { $problems.Add("cambió '$kind' durante la ventana ($(@($diff | ForEach-Object { $_.InputObject }) -join '; '))") }
    }
  } else {
    if (@($After.Extensions | Where-Object { $_ -ne 'plpgsql' }).Count -gt 0) { $problems.Add('hay extensiones que no trae una instalación limpia') }
    if (@($After.Functions).Count -gt 0) { $problems.Add('hay funciones propias en la base postgres') }
    if (@($After.EventTriggers).Count -gt 0) { $problems.Add('hay disparadores de eventos en la base postgres') }
  }
  $problems.ToArray()
}

# --- Cierre de la ventana (8.2 paso 7) --------------------------------------------------------------------------------

# SIEMPRE: vuelve a escribir pg_hba.conf y pg_ident.conf desde los respaldos, comprueba su SHA-256, REINICIA el servicio
# (no solo recarga: corta todas las conexiones abiertas en la ventana) y devuelve el modo de inicio original.
# Cada paso se intenta aunque falle el anterior; al final lanza una excepción si algo falló y deja pgHbaRecoveryOpen en true.
function Close-RecoveryWindow {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $s = $Ctx.State
  $pg = Get-PgContext -Ctx $Ctx
  $errors = New-Object System.Collections.Generic.List[string]
  $attempt = {
    param($what, $action)
    try { & $action } catch { $errors.Add("${what}: $($_.Exception.Message)"); Write-SetupLog -Message "Cierre de la ventana, falló '$what': $($_.Exception.Message)" -Level ERROR }
  }
  & $attempt 'restaurar pg_hba.conf' {
    Restore-SetupFile -Backup ([string](Get-StateChoice -State $s -Name 'pg.hbaBackup')) -Target $pg.HbaFile -ExpectedSha256 ([string](Get-StateChoice -State $s -Name 'pg.hbaBackupSha256'))
  }
  & $attempt 'restaurar pg_ident.conf' {
    Restore-SetupFile -Backup ([string](Get-StateChoice -State $s -Name 'pg.identBackup')) -Target $pg.IdentFile -ExpectedSha256 ([string](Get-StateChoice -State $s -Name 'pg.identBackupSha256'))
  }
  & $attempt 'reiniciar el servicio de PostgreSQL' { Restart-SetupService -Name $pg.Service }
  $original = [string]$s.marks.pgServiceOriginalStartMode
  if ($original -eq '') { $original = 'Automatic' }
  & $attempt 'devolver el modo de inicio del servicio' { Set-SetupServiceStartMode -Name $pg.Service -Mode $original }
  if ($errors.Count -eq 0) {
    $s.marks.pgHbaRecoveryOpen = $false
    Save-SetupStateIfEnabled -Ctx $Ctx
  } else {
    throw ("NO se pudo cerrar la ventana de recuperación de PostgreSQL ($($errors -join ' | ')). Volvé a correr el instalador (lo reintenta antes de preguntar nada) y no uses esta PC para el kiosco hasta que termine.")
  }
}

# preflight.pending: si quedó una ventana abierta (corte de luz, ventana cerrada), la cierra ANTES de cualquier pregunta
# (pasos 7 a 10; los controles de los pasos 8 y 9 se hacen cuando se vuelva a pedir la clave). Si quedó la clave de un
# solo uso de EDB activa, se anota que hay que pasar por la recuperación.
function Close-PendingRecovery {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $s = $Ctx.State
  if ($s.marks.pgHbaRecoveryOpen) {
    Write-SetupMessage -Kind Warn -Text 'Quedó abierta la ventana de recuperación de la clave de PostgreSQL (se cortó la luz o se cerró el instalador). La cierro ahora.'
    Close-RecoveryWindow -Ctx $Ctx
    Restore-ApiAfterRecovery -Ctx $Ctx
  }
  if ($s.marks.edbTempPasswordActive) {
    Set-StateChoice -State $s -Name 'recovery.needed' -Value $true
    Write-SetupMessage -Kind Warn -Text 'La instalación de PostgreSQL se cortó antes de poner la clave definitiva: hay que pasar por la recuperación de la clave de postgres (se va a pedir confirmación).'
  }
}

function Restore-ApiAfterRecovery {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $s = $Ctx.State
  if ($s.marks.apiStoppedForRecovery) {
    if ($null -ne (Get-SetupService -Name 'kiosco-api')) { Start-SetupService -Name 'kiosco-api' }
    $s.marks.apiStoppedForRecovery = $false
    Save-SetupStateIfEnabled -Ctx $Ctx
  }
}

# --- Recuperación de la clave (8.2) -----------------------------------------------------------------------------------

# Paso 1: sin conectarse. listen_addresses a localhost (si estaba abierto se corrige y se reinicia ANTES), nada que registre
# consultas (M2) ni archivado. Anota el SHA-256 de postgresql.auto.conf. Lanza una excepción si hay que frenar.
function Assert-RecoveryPreconditions {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $pg = Get-PgContext -Ctx $Ctx
  $eff = Get-PgEffectiveSetting -ConfPath $pg.ConfFile -AutoConfPath $pg.AutoConfFile
  $preload = if ($eff.ContainsKey('shared_preload_libraries')) { $eff['shared_preload_libraries'].Value } else { '' }
  $risky = @(Get-PgPreloadRisk -Value $preload)
  if ($risky.Count -gt 0) { throw "PostgreSQL carga $($risky -join ', ') al arrancar (shared_preload_libraries): guardarían las órdenes con las claves. No se abre la ventana. Lo revisa el desarrollador." }
  $arch = @(Get-PgArchiveRisk -Effective $eff)
  if ($arch.Count -gt 0) { throw "PostgreSQL tiene archivado de datos ($($arch -join ', ')): copiaría la base a otro lado. No se abre la ventana. Lo revisa el desarrollador." }
  $listen = if ($eff.ContainsKey('listen_addresses')) { $eff['listen_addresses'].Value } else { 'localhost' }
  if ($listen.Trim().ToLowerInvariant() -notin @('localhost', '127.0.0.1', '::1')) {
    if ($eff['listen_addresses'].File -eq $pg.AutoConfFile) { throw "listen_addresses viene de postgresql.auto.conf ($listen). Se corrige con ALTER SYSTEM RESET después de recuperar la clave; por ahora lo revisa el desarrollador." }
    Write-SetupMessage -Kind Warn -Text "PostgreSQL escucha en '$listen': se corrige a localhost y se reinicia antes de abrir nada."
    $text = Read-PgConfTextFile -Path $eff['listen_addresses'].File
    [void](Backup-SetupFile -Path $eff['listen_addresses'].File -BackupDir $Ctx.Paths.Backup)
    Write-PgConfTextFile -Path $eff['listen_addresses'].File -Text (Set-PgConfSetting -Text $text -Name 'listen_addresses' -Value 'localhost')
    Restart-SetupService -Name $pg.Service
  }
  if ([System.IO.File]::Exists($pg.AutoConfFile)) { Set-StateChoice -State $Ctx.State -Name 'pg.autoConfSha256' -Value (Get-FileSha256 -Path $pg.AutoConfFile) }
  else { Set-StateChoice -State $Ctx.State -Name 'pg.autoConfSha256' -Value '' }
}

# Recuperación completa. -NewPassword: la clave nueva de postgres (ya pedida dos veces y validada). Lanza una excepción si algo
# sale mal; el "finally" cierra la ventana siempre.
function Invoke-PostgresRecovery {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx, [Parameter(Mandatory = $true)][System.Security.SecureString]$NewPassword)
  $s = $Ctx.State
  $pg = Get-PgContext -Ctx $Ctx
  $mode = if ($Ctx.ContainsKey('RecoveryMode') -and $Ctx.RecoveryMode) { [string]$Ctx.RecoveryMode } else { 'sspi' }

  # 1) Antes de abrir nada, sin conectarse.
  Assert-RecoveryPreconditions -Ctx $Ctx

  # 2) kiosco-api detenido durante la ventana.
  $api = Get-SetupService -Name 'kiosco-api'
  if ($null -ne $api -and $api.Status -eq 'Running') {
    Stop-SetupService -Name 'kiosco-api'
    $s.marks.apiStoppedForRecovery = $true
    Save-SetupStateIfEnabled -Ctx $Ctx
  }

  # 4) Respaldos y marcas ANTES de tocar los archivos; PostgreSQL pasa a inicio Manual (si se corta la luz con la ventana
  #    abierta, no arranca solo con esa configuración).
  $hbaB = Backup-SetupFile -Path $pg.HbaFile -BackupDir $Ctx.Paths.Backup
  $identB = Backup-SetupFile -Path $pg.IdentFile -BackupDir $Ctx.Paths.Backup
  Set-StateChoice -State $s -Name 'pg.hbaBackup' -Value $hbaB.Backup
  Set-StateChoice -State $s -Name 'pg.hbaBackupSha256' -Value $hbaB.Sha256
  Set-StateChoice -State $s -Name 'pg.identBackup' -Value $identB.Backup
  Set-StateChoice -State $s -Name 'pg.identBackupSha256' -Value $identB.Sha256
  $svc = Get-SetupService -Name $pg.Service
  $s.marks.pgServiceOriginalStartMode = $(if ($null -ne $svc -and $svc.StartType) { [string]$svc.StartType } else { 'Automatic' })
  Set-SetupServiceStartMode -Name $pg.Service -Mode 'Manual'
  $s.marks.pgHbaRecoveryOpen = $true
  Save-SetupStateIfEnabled -Ctx $Ctx

  $before = $null
  $failure = $null
  try {
    # 5) Archivos temporales y recarga.
    $account = if ($Ctx.ContainsKey('WindowsAccount') -and $Ctx.WindowsAccount) { [string]$Ctx.WindowsAccount } else { "$([Environment]::UserDomainName)\$([Environment]::UserName)" }
    Write-PgConfTextFile -Path $pg.HbaFile -Text (New-PgHbaRecoveryText -Mode $mode)
    Write-PgConfTextFile -Path $pg.IdentFile -Text $(if ($mode -eq 'sspi') { New-PgIdentRecoveryText -WindowsAccount $account } else { New-PgIdentText })
    Invoke-PgReload -Pg $pg

    # 6) Foto de lo que hay y cambio de la clave (sin clave: SSPI o trust).
    $before = Get-PgSecuritySnapshot -Pg $pg -Password $null
    Set-PgRolePassword -PsqlPath $pg.PsqlPath -AdminUser 'postgres' -AdminPassword $null -Role 'postgres' -NewPassword $NewPassword
  } catch {
    $failure = $_
    Write-SetupLog -Message "La recuperación falló: $($_.Exception.Message)" -Level ERROR
  } finally {
    # 7) SIEMPRE, salga bien o mal.
    Close-RecoveryWindow -Ctx $Ctx
  }
  if ($null -ne $failure) { throw $failure }

  # 8) Comprobación REAL de que se cerró (pg_hba_file_rules mira el archivo, no lo que el servidor tiene cargado).
  if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $NewPassword)) {
    throw 'Después de cerrar la ventana, postgres no entra con la clave nueva. No se sigue.'
  }
  if (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $null) {
    throw 'ALERTA: PostgreSQL deja entrar como postgres SIN clave después de cerrar la ventana. No uses esta PC para el kiosco hasta revisarla con el desarrollador.'
  }

  # 9) Que nadie haya aprovechado la ventana.
  $problems = New-Object System.Collections.Generic.List[string]
  $after = Get-PgSecuritySnapshot -Pg $pg -Password $NewPassword
  foreach ($p in @(Compare-PgSecuritySnapshot -After $after -Before $before)) { $problems.Add($p) }
  $shaBefore = [string](Get-StateChoice -State $s -Name 'pg.autoConfSha256' -Default '')
  $shaNow = if ([System.IO.File]::Exists($pg.AutoConfFile)) { Get-FileSha256 -Path $pg.AutoConfFile } else { '' }
  if ($shaBefore -ne $shaNow) { $problems.Add('cambió postgresql.auto.conf durante la ventana') }
  if ($problems.Count -gt 0) {
    throw ("ALERTA: durante la ventana de recuperación pasó algo inesperado ($($problems -join '; ')). No uses esta PC para el kiosco hasta revisarla con el desarrollador.")
  }

  # 10) kiosco-api otra vez.
  Restore-ApiAfterRecovery -Ctx $Ctx
  $s.marks.edbTempPasswordActive = $false
  Set-StateChoice -State $s -Name 'recovery.needed' -Value $false
  Save-SetupStateIfEnabled -Ctx $Ctx
  Write-SetupMessage -Kind Ok -Text 'La clave de postgres quedó cambiada y la ventana cerrada (entrar sin clave falla).'
}

# --- Instalación silenciosa de PostgreSQL con clave de un solo uso (8.1) -----------------------------------------------------

function Install-PostgresWithOneTimePassword {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][hashtable]$Ctx,
    [Parameter(Mandatory = $true)][string]$InstallerPath,
    [Parameter(Mandatory = $true)][System.Security.SecureString]$RealPassword
  )
  $s = $Ctx.State
  # La clave de un solo uso: 32 caracteres criptográficos, ya registrada en el redactor.
  $otp = New-OneTimePassword
  $otpSecure = ConvertTo-SecureStringFromPlain -Text $otp
  $s.marks.edbTempPasswordActive = $true
  Save-SetupStateIfEnabled -Ctx $Ctx
  try {
    $edbArgs = @('--mode', 'unattended', '--unattendedmodeui', 'none', '--superpassword', $otp, '--serverport', '5432', '--disable-components', 'pgAdmin,stackbuilder')
    $r = Invoke-SetupNative -FilePath $InstallerPath -ArgumentList $edbArgs -SecretValue @($otp) -NoLogOutput
    if ($r.ExitCode -ne 0) { throw "El instalador de PostgreSQL terminó con código $($r.ExitCode)." }

    # Primera acción: que el pg_hba.conf que dejó EDB sea solo local y sin trust. Si no, se frena sin conectarse.
    $inst = @(Get-PgInstallation | Where-Object { $_.Major -eq 16 }) | Select-Object -First 1
    if ($null -eq $inst) { throw 'No se encuentra la instalación de PostgreSQL 16 que acaba de hacerse.' }
    Set-StateChoice -State $s -Name 'pg.service' -Value $inst.ServiceName
    Set-StateChoice -State $s -Name 'pg.baseDir' -Value $inst.BaseDir
    Set-StateChoice -State $s -Name 'pg.dataDir' -Value $inst.DataDir
    $pg = Get-PgContext -Ctx $Ctx
    $violations = @(Get-PgHbaLocalOnlyViolation -Rule (ConvertFrom-PgHbaText -Text (Read-PgConfTextFile -Path $pg.HbaFile)))
    if ($violations.Count -gt 0) {
      throw "El pg_hba.conf que dejó el instalador de PostgreSQL no es solo local ($($violations -join '; ')). No me conecto: sigo por la recuperación asistida por el desarrollador."
    }

    # Conectar con la de un solo uso y poner la real (verificador SCRAM).
    Set-PgRolePassword -PsqlPath $pg.PsqlPath -AdminUser 'postgres' -AdminPassword $otpSecure -Role 'postgres' -NewPassword $RealPassword
    if (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $otpSecure) { throw 'La clave de un solo uso sigue entrando después de reemplazarla.' }
    if (-not (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $RealPassword)) { throw 'La clave real de postgres no entra después de ponerla.' }
    $s.marks.edbTempPasswordActive = $false
    Save-SetupStateIfEnabled -Ctx $Ctx
  } finally {
    # Los registros de EDB pueden tener la clave de un solo uso (ya no sirve, pero se borran igual).
    $n = Remove-EdbInstallerLog
    Write-SetupLog -Message "Registros del instalador de PostgreSQL borrados de %TEMP%: $n."
    $otpSecure.Dispose()
    $otp = $null
  }
}
