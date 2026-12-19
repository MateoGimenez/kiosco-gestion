# Instalación, actualización y reparación de Kiosco (ADR 009 secciones 6 y 7). Windows PowerShell 5.1, sin ventanas.
# Lo corre el instalador elevado en dos tandas:
#   -Fase Previa   antes de copiar archivos: revisión, carpetas seguras y, si es una actualización, copia de los datos y
#                  puesta a un lado de los programas viejos.
#   -Fase Instalar después de copiar: pasos 2 a 4 (base de datos, configuración, revisión final).
# Cada paso se puede repetir (idempotente) y retomar. Escribe estado\progreso.json e instalacion.json de forma atómica y
# anota los pasos en estado\instalacion-pasos.log SIN secretos. Las contraseñas nunca van por línea de comandos.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('Previa', 'Instalar')][string]$Fase,
  [string]$RunId = 'manual',
  [string]$InstallDir = '',
  [string]$Version = '',
  [int]$ApiPort = 0,
  [int]$DbPort = 0
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'comun.ps1')
Set-Location -LiteralPath $env:SystemRoot

if ($InstallDir -eq '') { $InstallDir = Join-Path $script:ProgFiles 'Kiosco' }
# El instalador visible no es de fiar: todo lo que llega por parámetros se valida acá (ADR 009 "Para seguridad").
function Stop-Parametro {
  param([string]$Motivo)
  $motivoFile = Join-Path $PSScriptRoot 'motivo.txt'
  try { [IO.File]::AppendAllText($motivoFile, "FOLDER_NOT_SAFE $Motivo`r`n", (New-Object Text.UTF8Encoding($false))) } catch { }
  exit 11
}
if ($RunId -notmatch '^[A-Za-z0-9-]{1,40}$') { Stop-Parametro 'RunId invalido' }
foreach ($n in @($ApiPort, $DbPort)) { if ($n -ne 0 -and ($n -lt 1024 -or $n -gt 65000)) { Stop-Parametro 'puerto fuera de rango' } }
if ($InstallDir -match '\.\.|~|^\\\\' -or $InstallDir -notmatch '^[A-Za-z]:\\') { Stop-Parametro "carpeta de programas invalida: $InstallDir" }
try { $InstallDir = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\') } catch { Stop-Parametro 'carpeta de programas ilegible' }
$pfCheck = $script:ProgFiles.TrimEnd('\') + '\'
if (-not ($InstallDir + '\').StartsWith($pfCheck, [StringComparison]::OrdinalIgnoreCase)) { Stop-Parametro "la carpeta de programas $InstallDir no esta dentro de $pfCheck" }
$P = Get-KioscoPaths -InstallDir $InstallDir
$piezas = Read-JsonFile (Join-Path $PSScriptRoot 'piezas.json')
if ($Version -eq '') { $Version = [string](Get-Prop $piezas 'version' '0.0.0') }
$script:Paso = 1
$script:Pct = 0
$script:PuedeEscribir = $false
# Códigos de salida de la Fase Previa (el instalador los traduce a mensajes cuando todavía no se escribió nada).
$script:CodigosSalida = @{ FOLDER_NOT_SAFE = 11; MANUAL_INSTALL_FOUND = 12; DISK_SPACE = 13; DOWNGRADE = 14; DATA_WITHOUT_SECRETS = 15; UPDATE_ROLLED_BACK = 16; UAC_DENIED = 17; NO_FREE_PORT = 18; INTERRUPTED = 19; DB_INIT_FAILED = 20; START_FAILED = 21; UPDATE_ROLLBACK_FAILED = 22 }

function Set-P {
  param([int]$Paso, [int]$Pct, [string]$Detalle = '')
  $script:Paso = $Paso; $script:Pct = $Pct
  Set-Progreso -RunId $RunId -Estado 'corriendo' -Paso $Paso -Mensaje $script:PasoMensajes[$Paso] -Porcentaje $Pct -Detalle $Detalle
}

# Diagnóstico: últimas 50 líneas (redactadas) de los registros de la API, a instalacion-pasos.log.
function Write-ApiLogTail {
  foreach ($n in @('kiosco-api.err.log', 'kiosco-api.wrapper.log')) {
    try {
      $f = Join-Path $P.Logs $n
      if (Test-Path -LiteralPath $f) {
        $t = (Get-Content -LiteralPath $f -Tail 50 -ErrorAction Stop) -join "`n"
        Write-Paso ("--- ultimas 50 lineas de ${n} ---`n" + (ConvertTo-Redacted $t))
      } else { Write-Paso "No hay $n" }
    } catch { Write-Paso ("No se pudo leer ${n}: " + $_.Exception.Message) }
  }
}

function Set-Fallo {
  param([string]$Codigo, [string]$Extra = '')
  $t = Get-KioscoErrorTexts -Codigo $Codigo -Extra $Extra
  Set-Progreso -RunId $RunId -Estado 'error' -Paso $script:Paso -Mensaje $script:PasoMensajes[$script:Paso] -Porcentaje $script:Pct -ErrorInfo $t
}

# ---------------------------------------------------------------- ayudantes de base
function Invoke-NodeCli {
  param([string]$Cli, [string[]]$CliArgs = @(), [hashtable]$Env = @{})
  $file = Join-Path $P.Cli ($Cli + '.mjs')
  if (-not (Test-Path -LiteralPath $file)) { throw "Falta $Cli.mjs en la instalaci$([char]0xF3)n" }
  $e = @{ NODE_ENV = 'production'; PRISMA_SCHEMA_ENGINE_BINARY = (Join-Path $P.App 'node_modules\@prisma\engines\schema-engine-windows.exe') }
  foreach ($k in $Env.Keys) { $e[$k] = $Env[$k] }
  $r = Invoke-Native -File $P.Node -Arguments (@($file) + $CliArgs) -Env $e -WorkDir $P.Api -TimeoutSec 600
  Write-Paso ("{0}: c{1}digo {2}" -f $Cli, [char]0xF3, $r.Code)
  if ($r.Code -ne 0) {
    # Solo la última línea de error, redactada: el ayudante escribe {"codigo","mensaje"} sin secretos.
    $last = (($r.Err -split "`r?`n") | Where-Object { $_.Trim() -ne '' } | Select-Object -Last 1)
    Write-Paso ("{0} fall{1}: {2}" -f $Cli, [char]0xF3, (ConvertTo-Redacted ([string]$last)))
    throw "$Cli fall$([char]0xF3)"
  }
  return $r
}

function Invoke-Migrate {
  param([string]$Url)
  $prisma = Join-Path $P.App 'node_modules\prisma\build\index.js'
  $e = @{
    PRISMA_TARGET = 'migrate'; MIGRATION_DATABASE_URL = $Url; CHECKPOINT_DISABLE = '1'; PRISMA_HIDE_UPDATE_MESSAGE = '1'
    PRISMA_SCHEMA_ENGINE_BINARY = (Join-Path $P.App 'node_modules\@prisma\engines\schema-engine-windows.exe'); NO_COLOR = '1'
  }
  $r = Invoke-Native -File $P.Node -Arguments @($prisma, 'migrate', 'deploy') -Env $e -WorkDir $P.Api -TimeoutSec 900
  Write-Paso ("migrate deploy: c{0}digo {1}" -f [char]0xF3, $r.Code)
  if ($r.Code -ne 0) {
    $last = (($r.Err + "`n" + $r.Out) -split "`r?`n" | Where-Object { $_.Trim() -ne '' } | Select-Object -Last 2) -join ' | '
    Write-Paso ("migrate fall$([char]0xF3): " + (ConvertTo-Redacted $last))
    throw 'Fallaron las migraciones'
  }
}

# psql como postgres con el SQL en un archivo (UTF-8) y la clave solo en el entorno del proceso hijo.
function Invoke-Psql {
  param([string]$Sql, [string]$Password, [int]$Port, [string]$Db = 'postgres', [string]$User = 'postgres', [switch]$Tuples)
  $f = Join-Path $P.Secretos ('q-' + [Guid]::NewGuid().ToString('N') + '.sql')
  [IO.File]::WriteAllText($f, $Sql, (New-Object Text.UTF8Encoding($false)))
  try {
    $a = @('-h', '127.0.0.1', '-p', "$Port", '-U', $User, '-d', $Db, '-v', 'ON_ERROR_STOP=1', '--no-psqlrc', '-w', '-f', $f)
    if ($Tuples) { $a += @('-A', '-t') }
    $r = Invoke-Native -File (Join-Path $P.PgBin 'psql.exe') -Arguments $a -Env @{ PGPASSWORD = $Password; PGCLIENTENCODING = 'UTF8' } -TimeoutSec 300
  } finally { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
  if ($r.Code -ne 0) { Write-Paso ("psql fall$([char]0xF3): " + (ConvertTo-Redacted (($r.Err -split "`r?`n" | Select-Object -First 1) -join ' '))); throw "psql fall$([char]0xF3)" }
  return $r.Out
}

# ---------------------------------------------------------------- Fase Previa
function Invoke-Previa {
  if (-not (Test-IsAdmin)) { Stop-Kiosco 'UAC_DENIED' }
  $mutex = New-Object Threading.Mutex($false, 'Global\KioscoInstalador')
  if (-not $mutex.WaitOne(0)) { Stop-Kiosco 'INTERRUPTED' }
  $script:Mutex = $mutex

  # Programas solo bajo Program Files: así heredan "solo administradores escriben".
  $pf = $script:ProgFiles.TrimEnd('\') + '\'
  if (-not ($P.Install.TrimEnd('\') + '\').StartsWith($pf, [StringComparison]::OrdinalIgnoreCase)) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "la carpeta de programas $($P.Install) no esta dentro de $pf" }
  if (Test-Path -LiteralPath $P.Install) { if (Test-ReparsePoint $P.Install) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$($P.Install) es un enlace" } }

  # Instalación manual vieja (decisión f: no se migra).
  $svcKey = 'HKLM:\SYSTEM\CurrentControlSet\Services\kiosco-api'
  # Solo frena una instalación manual de verdad (ADR 006 1.1): la API compilada, los datos de la instalación manual o un
  # servicio kiosco-api que apunta a C:\kiosco\. Una carpeta C:\kiosco con otra cosa no frena.
  $manual = $false
  $motivoManual = ''
  if (Test-Path -LiteralPath 'C:\kiosco\app\apps\api\dist\server.mjs') { $manual = $true; $motivoManual = 'existe C:\kiosco\app\apps\api\dist\server.mjs' }
  elseif (Test-Path -LiteralPath 'C:\kiosco\data\uploads') { $manual = $true; $motivoManual = 'existe C:\kiosco\data\uploads' }
  elseif (Test-Path -LiteralPath 'C:\kiosco\data\backup-tmp') { $manual = $true; $motivoManual = 'existe C:\kiosco\data\backup-tmp' }
  elseif (Test-Path -LiteralPath $svcKey) {
    $img = [string](Get-ItemProperty -LiteralPath $svcKey -ErrorAction SilentlyContinue).ImagePath
    if ($img -match '(?i)^"?c:\\kiosco\\') { $manual = $true; $motivoManual = 'el servicio kiosco-api apunta a C:\kiosco\' }
  }
  if ($manual) { Stop-Kiosco 'MANUAL_INSTALL_FOUND' '' $motivoManual }

  # Carpetas de otros: se revisan ANTES de escribir nada (ADR 009 "Para seguridad" 1).
  foreach ($d in @($P.Data, $P.Copias)) { if (-not (Test-FolderSafe $d)) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "${d}: $($script:MotivoUltimo)" } }
  if ((Test-Path -LiteralPath $P.Install) -and (Test-Path -LiteralPath $P.Install -PathType Container) -and -not (Test-FolderSafe $P.Install)) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$($P.Install): $($script:MotivoUltimo)" }
  if ((Test-Path -LiteralPath (Join-Path $P.Db 'PG_VERSION')) -and -not (Test-Path -LiteralPath $P.SecretosJson)) { Stop-Kiosco 'DATA_WITHOUT_SECRETS' '' 'hay db sin secretos.json' }

  # Espacio: 2 GB (al actualizar, 2 GB + 2 veces la base).
  $prev = if (Test-Path -LiteralPath $P.Estado) { Get-InstalledState $P } else { $null }
  $esAct = ($null -ne $prev) -and ((Get-Prop $prev 'fase') -eq 'LISTA') -and ((Compare-KioscoVersion (Get-Prop $prev 'version' '0.0.0') $Version) -lt 0)
  $need = 2.0
  if ($esAct -and (Test-Path -LiteralPath $P.Db)) {
    $sz = (Get-ChildItem -LiteralPath $P.Db -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
    if ($sz) { $need += 2 * ($sz / 1GB) }
  }
  $need = [math]::Ceiling($need * 10) / 10
  if ((Get-FreeSpaceGB) -lt $need) { Stop-Kiosco 'DISK_SPACE' ("{0}" -f ([string]$need).Replace(',', '.')) }

  $modo = 'nueva'
  if ($null -ne $prev) {
    $cmp = Compare-KioscoVersion (Get-Prop $prev 'version' '0.0.0') $Version
    $fasePrev = Get-Prop $prev 'fase' ''
    if ($fasePrev -eq 'LISTA') {
      if ($cmp -gt 0) { Stop-Kiosco 'DOWNGRADE' (Get-Prop $prev 'version' '') }
      elseif ($cmp -lt 0) { $modo = 'actualizar' } else { $modo = 'reparar' }
    } elseif ((Get-Prop $prev 'modo' '') -eq 'actualizar') { $modo = 'actualizar' }
    else { $modo = 'continuar' }
  }
  # Carpetas de datos: la raíz NACE sin herencia; después el resto (sin enlaces). Copias se crea (o se revalida) acá mismo,
  # justo después de revisarla, para que no quede un hueco hasta la fase siguiente.
  New-LockedDirectory $P.Data
  New-LockedDirectory $P.Copias
  foreach ($d in @($P.Estado, $P.Informes, $P.Logs, $P.Config, $P.Secretos, $P.Actualizacion)) { New-SafeSubfolder $d }
  Set-FolderAcl -Path $P.Secretos -Rules @("$($script:SidAdmin):(OI)(CI)F", "$($script:SidSystem):(OI)(CI)F")
  Set-FolderAcl -Path $P.Estado -Rules @("$($script:SidAdmin):(OI)(CI)F", "$($script:SidSystem):(OI)(CI)F", "$($script:SidUsers):(OI)(CI)RX")
  Set-FolderAcl -Path $P.Data -Rules @("$($script:SidAdmin):(OI)(CI)F", "$($script:SidSystem):(OI)(CI)F", "$($script:SidUsers):(X)")
  $script:PuedeEscribir = $true
  Set-P 1 2 'Revisando la PC'

  $versionAnterior = [string](Get-Prop $prev 'versionAnterior' (Get-Prop $prev 'version' ''))
  $apiPrev = [int](Get-Prop $prev 'apiPort' 0)
  Write-Paso "Modo: $modo (version nueva $Version, anterior $versionAnterior)"

  if ($modo -eq 'actualizar') { Invoke-ActualizarPrevia -Prev $prev -VersionAnterior $versionAnterior }
  Write-InstalacionJson -P $P -Fase 'COPIANDO' -Version $Version -ApiPort $apiPrev -RunId $RunId -Extra @{ modo = $modo; versionAnterior = $versionAnterior; installDir = $P.Install }
  Set-P 1 5 'Copiando archivos'
}

$script:Carpetas = @('app', 'node', 'pgsql', 'tools', 'launcher', 'scripts')

function Invoke-ActualizarPrevia {
  param($Prev, [string]$VersionAnterior)
  Set-P 1 3 'Guardando una copia de tus datos'
  $marker = Join-Path $P.Actualizacion 'estado.json'
  $m = Read-JsonFile $marker
  $yaMovido = ($null -ne $m) -and ((Get-Prop $m 'fase') -in @('MOVIDO', 'MIGRANDO'))
  if (-not $yaMovido) {
    $envOld = Read-EnvFile $P.EnvFile
    $sec = Read-JsonFile $P.SecretosJson
    if ($null -eq $sec -or -not $envOld.ContainsKey('LOCAL_PORT')) { Stop-Kiosco 'DATA_WITHOUT_SECRETS' }
    $dbPort = [int](([string]$envOld['DATABASE_URL'] -replace '^.*:(\d+)/.*$', '$1'))
    try {
      Stop-ServiceSafe 'kiosco-api'
      if (Test-ServiceExists 'kiosco-db') { Start-ServiceSafe 'kiosco-db' }
      if (-not (Wait-PgReady $P $dbPort 60)) { throw 'La base no respondio' }
      # La anterior copia se borra al empezar; se guarda solo la última.
      Get-ChildItem -LiteralPath $P.Actualizacion -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'anterior' } | Remove-Item -Recurse -Force
      $dump = Join-Path $P.Actualizacion 'kiosco.dump'
      $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_dump.exe') -Arguments @('-Fc', '-h', '127.0.0.1', '-p', "$dbPort", '-U', 'kiosco_owner', '-d', 'kiosco', '-f', $dump, '-w') -Env @{ PGPASSWORD = $sec.kiosco_owner } -TimeoutSec 3600
      if ($r.Code -ne 0) { throw 'pg_dump fallo' }
      $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_restore.exe') -Arguments @('--list', $dump) -TimeoutSec 600
      if ($r.Code -ne 0) { throw 'La copia no se puede leer' }
    } catch {
      Write-Paso ("Actualizar: se frena sin cambiar nada: " + (ConvertTo-Redacted $_.Exception.Message))
      try { if (Test-ServiceExists 'kiosco-db') { Start-ServiceSafe 'kiosco-db' }; if (Test-ServiceExists 'kiosco-api') { Start-ServiceSafe 'kiosco-api' } } catch { }
      Stop-Kiosco 'UPDATE_ROLLED_BACK'
    }
    Write-JsonAtomic -Path $marker -Object @{ fase = 'DUMP_OK'; versionAnterior = $VersionAnterior; ts = (Get-IsoNow) }
    # Programas viejos a un lado (misma unidad: instantáneo).
    Set-P 1 4 'Guardando la version anterior'
    try {
      Stop-ServiceSafe 'kiosco-db'
      if (Test-Path -LiteralPath $P.Anterior) { Remove-Item -LiteralPath $P.Anterior -Recurse -Force }
      New-Item -ItemType Directory -Force -Path $P.Anterior | Out-Null
      foreach ($d in $script:Carpetas) {
        $src = Join-Path $P.Install $d
        if (Test-Path -LiteralPath $src) { Move-Item -LiteralPath $src -Destination (Join-Path $P.Anterior $d) -ErrorAction Stop }
      }
      Write-JsonAtomic -Path $marker -Object @{ fase = 'MOVIDO'; versionAnterior = $VersionAnterior; ts = (Get-IsoNow) }
    } catch {
      Write-Paso ("No se pudieron apartar los programas viejos: " + $_.Exception.Message)
      foreach ($d in $script:Carpetas) {
        $bak = Join-Path $P.Anterior $d
        if ((Test-Path -LiteralPath $bak) -and -not (Test-Path -LiteralPath (Join-Path $P.Install $d))) { Move-Item -LiteralPath $bak -Destination (Join-Path $P.Install $d) -ErrorAction SilentlyContinue }
      }
      try { Start-ServiceSafe 'kiosco-db'; Start-ServiceSafe 'kiosco-api' } catch { }
      Stop-Kiosco 'UPDATE_ROLLED_BACK'
    }
  }
}

# ---------------------------------------------------------------- Fase Instalar
# M5: la copia en claro (kiosco.dump) y los programas viejos se borran apenas la actualización sale bien (o se vuelve atrás bien).
# Solo se conservan si la vuelta atrás falló (UPDATE_ROLLBACK_FAILED): ahí soporte los necesita.
function Remove-UpdateLeftovers {
  try {
    Remove-Item -LiteralPath (Join-Path $P.Actualizacion 'kiosco.dump') -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $P.Anterior) { if (-not (Test-TreeHasLinks $P.Anterior)) { Remove-Item -LiteralPath $P.Anterior -Recurse -Force -ErrorAction SilentlyContinue } }
    Write-Paso 'Se borraron la copia previa y los programas anteriores'
  } catch { Write-Paso ('No se pudieron borrar los restos de la actualizacion: ' + $_.Exception.Message) }
}

function Resolve-Ports {
  $envOld = Read-EnvFile $P.EnvFile
  $oldDb = 0
  if ($envOld.ContainsKey('DATABASE_URL')) { $oldDb = [int](([string]$envOld['DATABASE_URL'] -replace '^.*:(\d+)/.*$', '$1')) }
  $pref = @{
    api = $(if ($ApiPort -gt 0) { $ApiPort } elseif ($envOld.ContainsKey('LOCAL_PORT')) { [int]$envOld['LOCAL_PORT'] } else { 3700 })
    remote = $(if ($envOld.ContainsKey('REMOTE_PORT')) { [int]$envOld['REMOTE_PORT'] } elseif ($ApiPort -gt 0) { $ApiPort + 1 } else { 3701 })
    demo = $(if ($envOld.ContainsKey('DEMO_PORT')) { [int]$envOld['DEMO_PORT'] } elseif ($ApiPort -gt 0) { $ApiPort + 2 } else { 3702 })
    db = $(if ($DbPort -gt 0) { $DbPort } elseif ($oldDb -gt 0) { $oldDb } else { 5491 })
  }
  $usados = @()
  $r = @{}
  foreach ($k in @('api', 'remote', 'demo', 'db')) {
    $r[$k] = Get-FreePort -Preferred $pref[$k] -Usados $usados
    $usados += $r[$k]
  }
  return $r
}

function Get-LocaleCandidates { return @('es-AR', 'Spanish_Argentina.1252') }

function Invoke-InitDb {
  param($Sec)
  $pw = Join-Path $P.Secretos 'pwfile.tmp'
  $res = Join-Path $P.Secretos 'initdb.resultado'
  $taskName = 'IniciarBase'
  $ok = $false
  foreach ($loc in (Get-LocaleCandidates)) {
    try {
      if (Test-Path -LiteralPath $P.Db) { Get-ChildItem -LiteralPath $P.Db -Force | Remove-Item -Recurse -Force }
      else { New-SafeSubfolder $P.Db }
      Set-FolderAcl -Path $P.Db -Rules @("$($script:SidAdmin):(OI)(CI)F", "$($script:SidSystem):(OI)(CI)F")
      Remove-Item -LiteralPath $res -Force -ErrorAction SilentlyContinue
      [IO.File]::WriteAllText($pw, [string]$Sec.postgres, (New-Object Text.UTF8Encoding($false)))
      $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      $arg = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -PgBin "{1}" -DataDir "{2}" -PwFile "{3}" -Locale "{4}" -ResultFile "{5}"' -f (Join-Path $P.Scripts 'initdb-sistema.ps1'), $P.PgBin, $P.Db, $pw, $loc, $res
      $action = New-ScheduledTaskAction -Execute $psExe -Argument $arg
      $principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
      $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
      Unregister-ScheduledTask -TaskName $taskName -TaskPath '\Kiosco\' -Confirm:$false -ErrorAction SilentlyContinue
      Register-ScheduledTask -TaskName $taskName -TaskPath '\Kiosco\' -Action $action -Principal $principal -Settings $settings -Force | Out-Null
      Start-ScheduledTask -TaskName $taskName -TaskPath '\Kiosco\'
      $end = (Get-Date).AddMinutes(8)
      while (-not (Test-Path -LiteralPath $res) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 700 }
      if (Test-Path -LiteralPath $res) {
        $txt = [IO.File]::ReadAllText($res, [Text.Encoding]::UTF8)
        $code = ($txt -split "`r?`n")[0]
        Write-Paso ("initdb ($loc): codigo $code")
        if ($code.Trim() -eq '0') { $ok = $true } else { Write-Paso ("initdb salida: " + (ConvertTo-Redacted (($txt -split "`r?`n" | Select-Object -Skip 1 | Select-Object -Last 3) -join ' | '))) }
      } else { Write-Paso 'initdb: tiempo agotado' }
    } finally {
      Unregister-ScheduledTask -TaskName $taskName -TaskPath '\Kiosco\' -Confirm:$false -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath $pw -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath $res -Force -ErrorAction SilentlyContinue
    }
    if ($ok) { return }
  }
  Stop-Kiosco 'DB_INIT_FAILED'
}

function Write-DbConfig {
  param([int]$Port)
  $nl = "`r`n"
  $conf = @(
    '# Configuracion de Kiosco (la escribe el instalador; ADR 006 2.2 y ADR 009 seccion 3).',
    "port = $Port",
    "listen_addresses = 'localhost'",
    "unix_socket_directories = ''",
    "password_encryption = 'scram-sha-256'",
    "shared_buffers = 512MB", "effective_cache_size = 2GB", "work_mem = 16MB", "maintenance_work_mem = 128MB",
    "max_connections = 30",
    "timezone = 'America/Argentina/Buenos_Aires'", "log_timezone = 'America/Argentina/Buenos_Aires'",
    "log_min_duration_statement = 2000",
    "logging_collector = on", "log_directory = 'log'", "log_filename = 'postgresql-%a.log'",
    "log_truncate_on_rotation = on", "log_rotation_age = 1d"
  ) -join $nl
  $enc = New-Object Text.UTF8Encoding($false)
  [IO.File]::WriteAllText((Join-Path $P.Db 'kiosco.conf'), $conf + $nl, $enc)
  $main = Join-Path $P.Db 'postgresql.conf'
  $txt = [IO.File]::ReadAllText($main)
  if ($txt -notmatch "(?m)^\s*include\s+'kiosco\.conf'") { [IO.File]::AppendAllText($main, $nl + "include 'kiosco.conf'" + $nl, $enc) }
  $hba = @(
    '# Solo desde esta PC y siempre con contrasena (nunca trust).',
    '# TYPE  DATABASE  USER  ADDRESS        METHOD',
    'host    all       all   127.0.0.1/32   scram-sha-256',
    'host    all       all   ::1/128        scram-sha-256'
  ) -join $nl
  [IO.File]::WriteAllText((Join-Path $P.Db 'pg_hba.conf'), $hba + $nl, $enc)
}

function Register-DbService {
  if (-not (Test-ServiceExists 'kiosco-db')) {
    $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_ctl.exe') -Arguments @('register', '-N', 'kiosco-db', '-D', $P.Db, '-S', 'auto', '-w') -TimeoutSec 120
    if ($r.Code -ne 0) { Write-Paso ("pg_ctl register: " + (ConvertTo-Redacted $r.Err)); throw 'No se pudo registrar kiosco-db' }
  }
  Invoke-Sc @('config', 'kiosco-db', 'obj=', 'NT SERVICE\kiosco-db')
  Invoke-Sc @('sidtype', 'kiosco-db', 'unrestricted')
  Invoke-Sc @('config', 'kiosco-db', 'DisplayName=', $script:NombreBaseServicio)
  Invoke-Sc @('config', 'kiosco-db', 'start=', 'auto')
  Invoke-Sc @('failure', 'kiosco-db', 'reset=', '3600', 'actions=', 'restart/10000/restart/10000/restart/10000')
}

function Write-EnvFile {
  param($Sec, $Ports)
  $L = @(
    'NODE_ENV=production',
    ('DATABASE_URL=' + (Get-DbUrl 'kiosco_app' $Sec.kiosco_app $Ports.db 'kiosco')),
    ('BACKUP_DATABASE_URL=' + (Get-DbUrl 'kiosco_backup' $Sec.kiosco_backup $Ports.db 'kiosco')),
    ('DEMO_DATABASE_URL=' + (Get-DbUrl 'kiosco_demo' $Sec.kiosco_demo $Ports.db 'kiosco_demo')),
    ('JWT_SECRET=' + $Sec.jwt),
    ('LOCAL_PORT=' + $Ports.api), 'LOCAL_BIND=127.0.0.1', 'NETWORK_ACCESS_MODE=settings',
    ('DEMO_PORT=' + $Ports.demo), ('REMOTE_PORT=' + $Ports.remote),
    ('UPLOADS_DIR=' + $P.Uploads), ('BACKUP_TMP_DIR=' + $P.BackupTmp), ('BACKUP_DIR=' + $P.Copias),
    ('PG_BIN_DIR=' + $P.PgBin), ('AGE_BIN_DIR=' + $P.AgeDir), 'BCRYPT_COST=12'
  )
  $tmp = Join-Path $P.Config ('e-' + [Guid]::NewGuid().ToString('N') + '.tmp')
  [IO.File]::WriteAllText($tmp, ($L -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding($false)))
  Move-FileReplace -Tmp $tmp -Path $P.EnvFile
}

function Update-DemoDatabase {
  param($Sec, $Ports, [bool]$Recrear)
  $marker = Join-Path $P.Config 'demo.ok'
  if (-not $Recrear -and (Test-Path -LiteralPath $marker)) { return }
  Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
  Invoke-Psql -Sql 'DROP DATABASE IF EXISTS kiosco_demo WITH (FORCE);' -Password $Sec.postgres -Port $Ports.db | Out-Null
  Invoke-NodeCli 'db-setup' @('--secrets', $P.SecretosJson, '--port', "$($Ports.db)") | Out-Null
  $demoUrl = Get-DbUrl 'kiosco_demo' $Sec.kiosco_demo $Ports.db 'kiosco_demo'
  Invoke-Migrate $demoUrl
  Invoke-NodeCli 'seed-demo' @() @{ DEMO_DATABASE_URL = $demoUrl } | Out-Null
  [IO.File]::WriteAllText($marker, (Get-IsoNow), (New-Object Text.UTF8Encoding($false)))
}

function Invoke-Instalar {
  if (-not (Test-IsAdmin)) { Stop-Kiosco 'UAC_DENIED' }
  $script:PuedeEscribir = $true
  $prev = Get-InstalledState $P
  $modo = [string](Get-Prop $prev 'modo' 'nueva')
  $versionAnterior = [string](Get-Prop $prev 'versionAnterior' '')
  $migro = $false
  try {
    # ---- Paso 1: carpetas y permisos (los archivos ya los copió el instalador)
    Set-P 1 20 'Preparando carpetas'
    foreach ($d in @($P.Uploads, $P.BackupTmp, $P.Restaurar, $P.Logs, $P.Config, $P.Secretos, $P.Actualizacion, $P.Informes, (Join-Path $P.Data 'demo'), $P.DemoUploads)) { New-SafeSubfolder $d }
    if (-not (Test-FolderSafe $P.Install)) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$($P.Install): $($script:MotivoUltimo)" }
    foreach ($f in @($P.Node, (Join-Path $P.PgBin 'postgres.exe'), (Join-Path $P.Winsw 'kiosco-api.exe'), (Join-Path $P.Api 'dist\server.mjs'))) {
      if (-not (Test-Path -LiteralPath $f)) { throw "Falta $f" }
    }
    Stop-ServiceSafe 'kiosco-api'
    if ($modo -ne 'actualizar') { Stop-ServiceSafe 'kiosco-db' }
    Set-KioscoPermissions $P
    Set-P 1 25 'Listo'

    # ---- Paso 2: base de datos
    Set-P 2 27 'Creando las claves'
    $script:Paso = 2
    $ports = Resolve-Ports
    $sec = Initialize-Secrets $P
    $initDone = Test-Path -LiteralPath (Join-Path $P.Db 'global\pg_control')
    if (-not $initDone) { Set-P 2 32 'Creando la base de datos'; Invoke-InitDb -Sec $sec }
    Write-DbConfig -Port $ports.db
    Set-P 2 40 'Preparando el arranque'
    Register-DbService
    Set-KioscoPermissions $P
    Start-ServiceSafe 'kiosco-db'
    if (-not (Wait-PgReady $P $ports.db 60)) { throw 'La base no arranco' }
    Set-P 2 46 'Creando las cuentas'
    Invoke-NodeCli 'db-setup' @('--secrets', $P.SecretosJson, '--port', "$($ports.db)") | Out-Null
    Set-P 2 50 'Armando las tablas'
    if ($modo -eq 'actualizar') { Write-JsonAtomic -Path (Join-Path $P.Actualizacion 'estado.json') -Object @{ fase = 'MIGRANDO'; versionAnterior = $versionAnterior; ts = (Get-IsoNow) } }
    $migro = $true
    $ownerUrl = Get-DbUrl 'kiosco_owner' $sec.kiosco_owner $ports.db 'kiosco'
    Invoke-Migrate $ownerUrl
    Invoke-NodeCli 'db-grants' @() @{ PRISMA_TARGET = 'migrate'; MIGRATION_DATABASE_URL = $ownerUrl } | Out-Null
    $seedMarker = Join-Path $P.Config 'seed-production.ok'
    if (-not (Test-Path -LiteralPath $seedMarker)) {
      Invoke-NodeCli 'seed-production' @() @{ DATABASE_URL = $ownerUrl } | Out-Null
      [IO.File]::WriteAllText($seedMarker, (Get-IsoNow), (New-Object Text.UTF8Encoding($false)))
    }
    Set-P 2 56 'Cargando los datos de ejemplo'
    Update-DemoDatabase -Sec $sec -Ports $ports -Recrear:($modo -eq 'actualizar')
    Set-P 2 60 'Listo'

    # ---- Paso 3: configuración
    $script:Paso = 3
    Set-P 3 62 'Escribiendo la configuracion'
    Write-EnvFile -Sec $sec -Ports $ports
    Set-P 3 66 'Registrando el programa'
    Install-ApiService $P
    Set-KioscoPermissions $P
    Set-P 3 72 'Protegiendo el acceso'
    Register-KioscoFirewall $P $ports.api
    Set-P 3 76 'Preparando la reparacion'
    Register-KioscoTasks $P
    Set-P 3 80 'Listo'

    # ---- Paso 4: revisión final
    $script:Paso = 4
    Set-P 4 82 'Iniciando Kiosco'
    Start-ServiceSafe 'kiosco-api'
    if (-not (Wait-KioscoHealth -Port $ports.api -TimeoutSec 90)) { Write-ApiLogTail; Stop-Kiosco 'START_FAILED' '' 'la API no respondio /api/health en 90 s' }
    Set-P 4 92 'Revisando las herramientas'
    $r = Invoke-Native -File (Join-Path $P.AgeDir 'age.exe') -Arguments @('--version') -TimeoutSec 30
    $ageV = [string](Get-Prop $piezas 'age' '1.3.2')
    if ($r.Code -ne 0 -or $r.Out -notmatch ('v' + [regex]::Escape($ageV))) { throw 'age no responde la version esperada' }
    $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_dump.exe') -Arguments @('--version') -TimeoutSec 30
    $pgM = [string](Get-Prop $piezas 'pgMajor' 16)
    if ($r.Code -ne 0 -or $r.Out -notmatch (' ' + $pgM + '\.')) { throw 'pg_dump no es de la version esperada' }
    Set-P 4 96 'Revisando el idioma de la base'
    $regional = Invoke-Psql -Sql "SELECT (lower('ÁÉÑ') = 'áéñ')::text || ',' || (unaccent('Café') = 'Cafe')::text;" -Password $sec.postgres -Port $ports.db -Db 'kiosco' -Tuples
    if (($regional -split "`r?`n" | Where-Object { $_.Trim() -ne '' } | Select-Object -First 1).Trim() -ne 'true,true') { throw 'La verificacion regional fallo' }
    Remove-Item -LiteralPath (Join-Path $P.Actualizacion 'estado.json') -Force -ErrorAction SilentlyContinue
    Write-InstalacionJson -P $P -Fase 'LISTA' -Version $Version -ApiPort $ports.api -RunId $RunId -Extra @{ dbPort = $ports.db; demoPort = $ports.demo; remotePort = $ports.remote; modo = $modo; installDir = $P.Install }
    if ($modo -eq 'actualizar') { Remove-UpdateLeftovers }
    Set-Progreso -RunId $RunId -Estado 'ok' -Paso 4 -Mensaje $script:PasoMensajes[4] -Porcentaje 100
  } catch {
    $info = Get-KioscoErrorInfo $_ $(if ($script:Paso -ge 3) { 'START_FAILED' } else { 'DB_INIT_FAILED' })
    Write-Paso ("Error en paso $($script:Paso): $($info.Codigo) $(ConvertTo-Redacted $info.Detalle)")
    if ($modo -eq 'actualizar') {
      # El resultado va por variable de script: la salida de la función puede traer ruido de otros comandos.
      $script:ResultadoRollback = 'UPDATE_ROLLBACK_FAILED'
      Invoke-Rollback -VersionAnterior $versionAnterior -Migro $migro | Out-Null
      $codigo = [string]$script:ResultadoRollback
      Set-Fallo $codigo
      if ($codigo -eq 'UPDATE_ROLLED_BACK') { exit 16 }
      exit 22
    } else {
      if ($info.Codigo -eq 'START_FAILED' -or $script:Paso -ge 3) { Write-InstalacionJson -P $P -Fase 'INCOMPLETA' -Version $Version -ApiPort 0 -RunId $RunId -Extra @{ modo = $modo } }
      Set-Fallo $info.Codigo $info.Extra
    }
    exit 1
  }
}

# ---------------------------------------------------------------- vuelta atrás (ADR 009 sección 7, punto 6)
function Invoke-Rollback {
  param([string]$VersionAnterior, [bool]$Migro)
  Write-Paso 'Vuelta atras: empieza'
  try {
    Set-Location -LiteralPath $env:SystemRoot
    $envOld = Read-EnvFile $P.EnvFile
    $sec = Read-JsonFile $P.SecretosJson
    $dbPort = [int](([string]$envOld['DATABASE_URL'] -replace '^.*:(\d+)/.*$', '$1'))
    $apiPort = [int]$envOld['LOCAL_PORT']
    Stop-ServiceSafe 'kiosco-api'
    Stop-ServiceSafe 'kiosco-db'
    foreach ($d in $script:Carpetas) {
      $bak = Join-Path $P.Anterior $d
      if (Test-Path -LiteralPath $bak) {
        $dst = Join-Path $P.Install $d
        if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }
        Move-Item -LiteralPath $bak -Destination $dst
      }
    }
    Start-ServiceSafe 'kiosco-db'
    if (-not (Wait-PgReady $P $dbPort 60)) { throw 'La base anterior no arranco' }
    $dump = Join-Path $P.Actualizacion 'kiosco.dump'
    if ($Migro) {
      Write-Paso 'Vuelta atras: se restaura la base desde la copia'
      $q = "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'kiosco';"
      Invoke-Psql -Sql $q -Password $sec.postgres -Port $dbPort | Out-Null
      $loc = (Invoke-Psql -Sql "SELECT datcollate || '|' || datctype FROM pg_database WHERE datname = 'kiosco';" -Password $sec.postgres -Port $dbPort -Tuples) -split "`r?`n" | Where-Object { $_.Trim() -ne '' } | Select-Object -First 1
      $parts = $loc.Trim().Split('|')
      if ($parts.Count -ne 2 -or $parts[0] -notmatch '^[A-Za-z0-9_.@-]+$' -or $parts[1] -notmatch '^[A-Za-z0-9_.@-]+$') { throw 'No se pudo leer el idioma de la base' }
      Invoke-Psql -Sql 'DROP DATABASE IF EXISTS kiosco_fallida WITH (FORCE); ALTER DATABASE kiosco RENAME TO kiosco_fallida;' -Password $sec.postgres -Port $dbPort | Out-Null
      Invoke-Psql -Sql ("CREATE DATABASE kiosco OWNER kiosco_owner TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE '{0}' LC_CTYPE '{1}';" -f $parts[0], $parts[1]) -Password $sec.postgres -Port $dbPort | Out-Null
      Invoke-NodeCli 'db-setup' @('--secrets', $P.SecretosJson, '--port', "$dbPort") | Out-Null
      $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_restore.exe') -Arguments @('--no-owner', '--role=kiosco_owner', '--exit-on-error', '-h', '127.0.0.1', '-p', "$dbPort", '-U', 'kiosco_owner', '-d', 'kiosco', '-w', $dump) -Env @{ PGPASSWORD = $sec.kiosco_owner } -TimeoutSec 3600
      if ($r.Code -ne 0) { throw 'pg_restore fallo' }
      Invoke-NodeCli 'db-grants' @() @{ PRISMA_TARGET = 'migrate'; MIGRATION_DATABASE_URL = (Get-DbUrl 'kiosco_owner' $sec.kiosco_owner $dbPort 'kiosco') } | Out-Null
      Invoke-Psql -Sql 'DROP DATABASE IF EXISTS kiosco_fallida WITH (FORCE);' -Password $sec.postgres -Port $dbPort | Out-Null
    }
    Set-KioscoPermissions $P
    Start-ServiceSafe 'kiosco-api'
    if (-not (Wait-KioscoHealth -Port $apiPort -TimeoutSec 90)) { throw 'La version anterior no responde' }
    Write-InstalacionJson -P $P -Fase 'LISTA' -Version $VersionAnterior -ApiPort $apiPort -RunId $RunId -Extra @{ modo = 'reparar'; installDir = $P.Install }
    Remove-Item -LiteralPath (Join-Path $P.Actualizacion 'estado.json') -Force -ErrorAction SilentlyContinue
    try { Set-ItemProperty -LiteralPath $script:UninstallKey -Name DisplayVersion -Value $VersionAnterior } catch { }
    Remove-UpdateLeftovers
    Write-Paso 'Vuelta atras: terminada'
    $script:ResultadoRollback = 'UPDATE_ROLLED_BACK'
    return
  } catch {
    Write-Paso ('Vuelta atras fallo: ' + (ConvertTo-Redacted $_.Exception.Message))
    $script:ResultadoRollback = 'UPDATE_ROLLBACK_FAILED'
    return
  }
}

# ---------------------------------------------------------------- principal
# Cierre garantizado: cualquier salida con falla deja progreso.json en estado "error" con su código.
$script:Fallo = $false
function Close-Progress {
  if (-not $script:PuedeEscribir) { return }
  if ($Fase -eq 'Previa' -and -not $script:Fallo) { return }
  try {
    $j = Read-JsonFile (Join-Path $P.Estado 'progreso.json')
    if ((Get-Prop $j 'runId') -eq $RunId -and (Get-Prop $j 'estado') -eq 'corriendo') {
      $codigo = 'INTERRUPTED'; if ($script:Paso -ge 3) { $codigo = 'START_FAILED' }
      Set-Fallo $codigo
    }
  } catch { Write-Paso ('Close-Progress: ' + $_.Exception.Message) }
}
try {
  try {
    if ($Fase -eq 'Previa') { Invoke-Previa } else { Invoke-Instalar }
    exit 0
  } catch {
    $script:Fallo = $true
    $info = Get-KioscoErrorInfo $_ 'INTERRUPTED'
    Write-Paso ("Error ($Fase): $($info.Codigo) $(ConvertTo-Redacted $info.Detalle)")
    if ($script:PuedeEscribir) { try { Set-Fallo $info.Codigo $info.Extra } catch { Write-Paso ('Set-Fallo: ' + $_.Exception.Message) } }
    $c = 1
    if ($script:CodigosSalida.ContainsKey($info.Codigo)) { $c = $script:CodigosSalida[$info.Codigo] }
    # Falta de espacio: 100 + GB necesarios (el asistente lo muestra en el mensaje).
    if ($info.Codigo -eq 'DISK_SPACE') { $gb = 0.0; if ([double]::TryParse($info.Extra, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$gb)) { $c = 100 + [int][math]::Ceiling($gb) } }
    exit $c
  }
} finally {
  Close-Progress
}
