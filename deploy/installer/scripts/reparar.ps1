# Reparar Kiosco (ADR 009 sección 10). La corre la tarea \Kiosco\Reparar como SYSTEM, SIN parámetros.
# Superficie de elevación: solo lee archivos que escriben administradores (kiosco.env, instalacion.json) y solo toca
# rutas fijas. No toca datos de la base, migraciones, contraseñas, uploads, copias ni settings.
# Escribe estado\reparacion.json: { estado: en_curso|ok|error, paso, total, mensaje, ts }.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'comun.ps1')
Set-Location -LiteralPath $env:SystemRoot
$P = Get-KioscoPaths
$total = 7
$script:PasoActual = 0

function Set-Rep {
  param([string]$Estado, [int]$Paso, [string]$Mensaje)
  $script:PasoActual = $Paso
  Write-JsonAtomic -Path (Join-Path $P.Estado 'reparacion.json') -Object ([ordered]@{ ts = (Get-IsoNow); estado = $Estado; paso = $Paso; total = $total; mensaje = $Mensaje })
  Write-Paso ("[$Estado] paso $Paso/$total $Mensaje") 'reparacion-pasos.log'
}

function Set-PortInFile {
  param([string]$Path, [string]$Pattern, [string]$Replacement)
  if (Test-ReparsePoint $Path) { throw "$Path es un enlace" }
  $txt = [IO.File]::ReadAllText($Path)
  $new = [regex]::Replace($txt, $Pattern, $Replacement)
  if ($new -ne $txt) { [IO.File]::WriteAllText($Path, $new, (New-Object Text.UTF8Encoding($false))) }
}

try {
  if (-not (Test-IsAdmin)) { throw 'No corre con permisos suficientes' }
  Set-Rep 'en_curso' 1 'Revisando cuántas veces se reparó'
  # (1) Máximo 6 reparaciones por hora.
  $logFile = Join-Path $P.Estado 'reparaciones.log'
  $ahora = Get-Date
  $recientes = @()
  if (Test-Path -LiteralPath $logFile) {
    foreach ($l in [IO.File]::ReadAllLines($logFile)) {
      $t = [datetime]::MinValue
      if ([datetime]::TryParse($l, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$t) -and $t -gt $ahora.AddHours(-1)) { $recientes += $l }
    }
  }
  if ($recientes.Count -ge 6) { Set-Rep 'error' 1 'Se intentó reparar demasiadas veces en la última hora'; exit 1 }
  $recientes += $ahora.ToString('o')
  [IO.File]::WriteAllLines($logFile, [string[]]$recientes)

  # (2) Espacio libre.
  Set-Rep 'en_curso' 2 'Revisando el espacio en el disco'
  if ((Get-FreeSpaceGB) -lt 0.5) { Set-Rep 'error' 2 'Falta espacio en el disco'; exit 1 }

  # (3) Servicios registrados (se vuelven a registrar desde los archivos de Program Files).
  Set-Rep 'en_curso' 3 'Revisando los programas registrados'
  foreach ($f in @($P.Node, (Join-Path $P.PgBin 'postgres.exe'), (Join-Path $P.Winsw 'kiosco-api.exe'), (Join-Path $P.Api 'dist\server.mjs'))) {
    if (-not (Test-Path -LiteralPath $f)) { throw "Faltan archivos del programa: $f" }
  }
  $envOld = Read-EnvFile $P.EnvFile
  $inst = Get-InstalledState $P
  foreach ($k in @('DATABASE_URL', 'LOCAL_PORT')) { if (-not $envOld.ContainsKey($k)) { throw 'Falta la configuración' } }
  $dbPort = [int](([string]$envOld['DATABASE_URL'] -replace '^.*:(\d+)/.*$', '$1'))
  $apiPort = [int]$envOld['LOCAL_PORT']
  if (-not (Test-ServiceExists 'kiosco-db')) {
    $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_ctl.exe') -Arguments @('register', '-N', 'kiosco-db', '-D', $P.Db, '-S', 'auto', '-w')
    if ($r.Code -ne 0) { throw 'No se pudo registrar la base' }
  }
  Invoke-Sc @('config', 'kiosco-db', 'obj=', 'NT SERVICE\kiosco-db')
  Invoke-Sc @('sidtype', 'kiosco-db', 'unrestricted')
  Invoke-Sc @('config', 'kiosco-db', 'DisplayName=', $script:NombreBaseServicio)
  Invoke-Sc @('failure', 'kiosco-db', 'reset=', '3600', 'actions=', 'restart/10000/restart/10000/restart/10000')
  Install-ApiService $P

  # (4) Puertos: solo si el programa no arranca porque otro ocupa el puerto.
  Set-Rep 'en_curso' 4 'Revisando los accesos'
  Stop-ServiceSafe 'kiosco-api'
  Stop-ServiceSafe 'kiosco-db'
  $usados = @($dbPort, $apiPort)
  if (-not (Test-PortFree $dbPort)) {
    $nuevo = Get-FreePort -Preferred ($dbPort + 1) -Usados $usados
    Set-PortInFile (Join-Path $P.Db 'kiosco.conf') '(?m)^port\s*=\s*\d+' "port = $nuevo"
    Set-PortInFile $P.EnvFile '(?m)^((?:DATABASE_URL|BACKUP_DATABASE_URL|DEMO_DATABASE_URL)=.*@127\.0\.0\.1:)\d+(/)' ('${1}' + $nuevo + '${2}')
    $dbPort = $nuevo; $usados += $nuevo
  }
  if (-not (Test-PortFree $apiPort)) {
    $nuevo = Get-FreePort -Preferred ($apiPort + 1) -Usados $usados
    Set-PortInFile $P.EnvFile '(?m)^LOCAL_PORT=\d+' "LOCAL_PORT=$nuevo"
    $apiPort = $nuevo
  }
  Write-InstalacionJson -P $P -Fase 'LISTA' -Version ([string](Get-Prop $inst 'version' '0.0.0')) -ApiPort $apiPort -RunId 'reparar' -Extra @{ dbPort = $dbPort; modo = 'reparar'; installDir = $P.Install }

  # (5) Permisos, solo sobre rutas fijas.
  Set-Rep 'en_curso' 5 'Revisando los permisos'
  Set-KioscoPermissions $P

  # (6) Regla de firewall propia.
  Set-Rep 'en_curso' 6 'Revisando la protección de la red'
  Register-KioscoFirewall $P $apiPort

  # (7) Reiniciar y esperar.
  Set-Rep 'en_curso' 7 'Volviendo a iniciar Kiosco'
  Start-ServiceSafe 'kiosco-db'
  if (-not (Wait-PgReady $P $dbPort 60)) { throw 'La base no arranca' }
  Start-ServiceSafe 'kiosco-api'
  if (-not (Wait-KioscoHealth -Port $apiPort -TimeoutSec 90)) { throw 'Kiosco no responde' }
  Set-Rep 'ok' 7 'Listo'
  exit 0
} catch {
  Write-Paso ('REPAIR_FAILED: ' + (ConvertTo-Redacted $_.Exception.Message)) 'reparacion-pasos.log'
  try { Set-Rep 'error' ([math]::Max(1, $script:PasoActual)) 'No pudimos arreglarlo solos' } catch { }
  exit 1
}
