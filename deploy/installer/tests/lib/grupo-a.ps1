# Grupo A (windows-2025): los escenarios 1 y 3 a 7 del dueño. Cada función se corre dentro de Invoke-Escenario.
# Windows PowerShell 5.1.

# ---------------------------------------------------------------- preparación: puertos ocupados y PostgreSQL ajeno
function Start-OcuparPuertos {
  param([int[]]$Puertos)
  $marca = Join-Path $script:CiDir 'listener.ok'
  Remove-Item -LiteralPath $marca -Force -ErrorAction SilentlyContinue
  $ps1 = Join-Path $PSScriptRoot 'listener.ps1'
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $p = Start-Process -FilePath $psExe -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $ps1 + '" -Puertos "' + ($Puertos -join ',') + '" -Marca "' + $marca + '"') -PassThru -WindowStyle Hidden
  $ok = Wait-Until -TimeoutSec 30 -Condicion { Test-Path -LiteralPath $marca }
  $txt = ''
  if ($ok) { $txt = [IO.File]::ReadAllText($marca) }
  if ($txt -ne 'listo') { try { $p.Kill() } catch { }; return $null }
  return $p
}

function Start-PostgresAjeno {
  $svcs = @(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue)
  if ($svcs.Count -eq 0) { Add-Nota 'El runner no trae ningun servicio postgresql*: no se pudo probar la convivencia con un PostgreSQL ajeno.'; return $null }
  $svc = $svcs[0]
  try {
    if ($svc.StartType -eq 'Disabled') { Set-Service -Name $svc.Name -StartupType Manual }
    if ($svc.Status -ne 'Running') { Start-Service -Name $svc.Name -ErrorAction Stop }
  } catch { Add-Nota ('No se pudo arrancar el servicio ' + $svc.Name + ': ' + $_.Exception.Message); return $null }
  $cim = Get-CimInstance Win32_Service -Filter ("Name='" + $svc.Name + "'")
  $m = [regex]::Match([string]$cim.PathName, '^"?([^"]*?)\\pg_ctl\.exe"?')
  $bin = ''; if ($m.Success) { $bin = $m.Groups[1].Value }
  $dm = [regex]::Match([string]$cim.PathName, '-D\s+"([^"]+)"')
  $data = ''; if ($dm.Success) { $data = $dm.Groups[1].Value }
  $port = 5432
  if ($data -and (Test-Path -LiteralPath (Join-Path $data 'postgresql.conf'))) {
    $pm = [regex]::Match([IO.File]::ReadAllText((Join-Path $data 'postgresql.conf')), '(?m)^\s*port\s*=\s*(\d+)')
    if ($pm.Success) { $port = [int]$pm.Groups[1].Value }
  }
  $psql = Join-Path $bin 'psql.exe'
  if (-not $bin -or -not (Test-Path -LiteralPath $psql)) { Add-Nota ('No se encontro psql del servicio ' + $svc.Name + ' (ruta: ' + $cim.PathName + ').'); return $null }
  Wait-Until -TimeoutSec 40 -Condicion { (Invoke-Cmd -Archivo $psql -Argumentos @('-h', '127.0.0.1', '-p', "$port", '-U', 'postgres', '-w', '-d', 'postgres', '-tAc', 'select 1') -Env @{ PGPASSWORD = 'root' }).Code -eq 0 } | Out-Null
  $clave = $null
  foreach ($c in @('root', $env:PGPASSWORD, '')) {
    if ($null -eq $c) { continue }
    $r = Invoke-Cmd -Archivo $psql -Argumentos @('-h', '127.0.0.1', '-p', "$port", '-U', 'postgres', '-w', '-d', 'postgres', '-tAc', 'select 1') -Env @{ PGPASSWORD = $c }
    if ($r.Code -eq 0) { $clave = $c; break }
  }
  if ($null -eq $clave) { Add-Nota ('El servicio ' + $svc.Name + ' arranco pero no se pudo entrar como postgres (se probo la clave por defecto del runner).'); return @{ Servicio = $svc.Name; Port = $port; Psql = $psql; Clave = $null; Valor = $null } }
  $valor = 'marcador-ci-' + (Get-Random -Maximum 99999999)
  [void](Invoke-Cmd -Archivo $psql -Argumentos @('-h', '127.0.0.1', '-p', "$port", '-U', 'postgres', '-w', '-d', 'postgres', '-c', 'DROP DATABASE IF EXISTS marcador_ajeno') -Env @{ PGPASSWORD = $clave })
  $c1 = Invoke-Cmd -Archivo $psql -Argumentos @('-h', '127.0.0.1', '-p', "$port", '-U', 'postgres', '-w', '-d', 'postgres', '-c', 'CREATE DATABASE marcador_ajeno') -Env @{ PGPASSWORD = $clave }
  $c2 = Invoke-Cmd -Archivo $psql -Argumentos @('-h', '127.0.0.1', '-p', "$port", '-U', 'postgres', '-w', '-d', 'marcador_ajeno', '-c', ("CREATE TABLE marcador(v text); INSERT INTO marcador VALUES ('" + $valor + "')")) -Env @{ PGPASSWORD = $clave }
  if ($c1.Code -ne 0 -or $c2.Code -ne 0) { Add-Nota 'No se pudo crear la base/tabla marcador en el PostgreSQL ajeno.'; return @{ Servicio = $svc.Name; Port = $port; Psql = $psql; Clave = $clave; Valor = $null } }
  Write-Log ('  PostgreSQL ajeno: servicio ' + $svc.Name + ', puerto ' + $port + ', marcador creado')
  return @{ Servicio = $svc.Name; Port = $port; Psql = $psql; Clave = $clave; Valor = $valor }
}

function Get-MarcadorAjeno {
  param($M)
  $r = Invoke-Cmd -Archivo $M.Psql -Argumentos @('-h', '127.0.0.1', '-p', [string]$M.Port, '-U', 'postgres', '-w', '-d', 'marcador_ajeno', '-tAc', 'select v from marcador') -Env @{ PGPASSWORD = $M.Clave }
  return ([string]$r.Out).Trim()
}

# ---------------------------------------------------------------- escenario 1: instalación desde cero con la interfaz real
function Test-InstalacionDesdeCero {
  Initialize-CiDir
  $pathAntes = ([Environment]::GetEnvironmentVariable('Path', 'Machine') + '||' + [Environment]::GetEnvironmentVariable('Path', 'User'))
  # 2a: puertos 3700 y 5491 ocupados por un proceso aparte que queda vivo.
  $script:Ctx.Listener = Start-OcuparPuertos -Puertos @(3700, 5491)
  if (-not $script:Ctx.Listener) { Add-Nota 'No se pudieron ocupar los puertos 3700 y 5491 (otro proceso ya los usa?): la prueba de puertos ocupados no vale.' }
  else { Write-Log ('  puertos 3700 y 5491 ocupados por el proceso ' + $script:Ctx.Listener.Id) }
  # 2b: PostgreSQL ajeno con una base/tabla marcador.
  $script:Ctx.Marcador = Start-PostgresAjeno
  $estadoAjenoAntes = ''
  if ($script:Ctx.Marcador) { $estadoAjenoAntes = [string](Get-Service -Name $script:Ctx.Marcador.Servicio).Status }

  $ui = Invoke-InstaladorUI -Exe $script:Ctx.Setup -Boton 'Instalar' -Prefijo '01' -ConAvanzadas -EsperarAsistente -TimeoutMin 14
  $minutos = $ui.MinutosListo; if ($null -eq $minutos) { $minutos = $ui.MinutosTotal }
  Set-Metricas -Clics $ui.Clics -Minutos $minutos
  Add-Nota ('Clics del camino normal: ' + $ui.Clics + ' (doble clic en el .exe + Instalar + pregunta de Windows [no aparece en el runner, se cuenta igual] + Listo). Opciones avanzadas: ' + $ui.ClicsAvanzadas + ' clics aparte.')
  if (-not $ui.Ok) { Check 'El asistente real llegó a la página final' $false $ui.Motivo }
  else {
    [void](Check 'El asistente real llegó a la página final' $true)
    [void](Check 'Páginas de progreso vistas: pasos 1 a 4' ((($ui.Pasos | Sort-Object -Unique) -join ',') -match '1' -and (($ui.Pasos | Sort-Object -Unique) -join ',') -match '4') ('pasos vistos: ' + ($ui.Pasos -join ',')))
    [void](Check ('Se abrió el lanzador al tocar Listo con "Abrir Kiosco" (casilla: ' + $ui.CasillaAbrir + ')') $ui.LanzadorAbrio)
    Add-Nota ('Edge en modo aplicación abrió: ' + $ui.EdgeAbrio)
  }
  $clicsOk = ($null -ne $ui.Clics) -and ($ui.Clics -le 5)
  [void](Check 'Clics <= 5' $clicsOk ('clics=' + $ui.Clics))
  [void](Check 'Menos de 5 minutos hasta que /api/health responde y el asistente de primer uso está disponible' (($null -ne $minutos) -and ($minutos -lt 5)) ('minutos=' + $minutos))

  $inst = Get-Instalacion
  $cfg = Get-PuertosConfig
  $api = [int](Get-Prop $inst 'apiPort' 0); $db = [int](Get-Prop $inst 'dbPort' $cfg.Db)
  [void](Check 'instalacion.json: fase LISTA' ((Get-Prop $inst 'fase' '') -eq 'LISTA') ('fase=' + (Get-Prop $inst 'fase' '?')))
  $script:Ctx.Port = $api; $script:Ctx.DbPort = $db
  [void](Check 'GET /api/health responde ok' ($api -gt 0 -and (Test-Health -Port $api)) ('puerto ' + $api))
  $st = Get-SetupStatus -Port $api
  [void](Check 'GET /api/setup/status: needsSetup true' ($st -and (Get-Prop $st 'needsSetup' $false) -eq $true))
  # Servicios con su cuenta virtual.
  foreach ($s in @('kiosco-db', 'kiosco-api')) {
    $i = Get-ServicioInfo $s
    [void](Check ('Servicio ' + $s + ' corriendo con NT SERVICE\' + $s + ' (sc.exe qc)') ($i.Existe -and $i.Estado -eq 'Running' -and $i.Cuenta -ieq ('NT SERVICE\' + $s)) ('estado=' + $i.Estado + ' cuenta=' + $i.Cuenta))
  }
  # Otros puertos.
  [void](Check 'Eligió otro puerto para la API (no 3700)' ($api -gt 0 -and $api -ne 3700) ('api=' + $api))
  [void](Check 'Eligió otro puerto para la base (no 5491)' ($db -gt 0 -and $db -ne 5491) ('base=' + $db))
  if ($script:Ctx.Listener) { [void](Check 'El proceso que ocupaba 3700 y 5491 sigue vivo (no se le tocó nada)' (-not $script:Ctx.Listener.HasExited)) }
  # PostgreSQL ajeno.
  if ($script:Ctx.Marcador -and $script:Ctx.Marcador.Valor) {
    $m = $script:Ctx.Marcador
    $estAhora = [string](Get-Service -Name $m.Servicio).Status
    [void](Check ('El PostgreSQL ajeno (' + $m.Servicio + ') sigue corriendo') ($estAhora -eq 'Running' -and $estadoAjenoAntes -eq 'Running') ('antes=' + $estadoAjenoAntes + ' ahora=' + $estAhora))
    [void](Check ('El PostgreSQL ajeno conserva su marcador en el puerto ' + $m.Port) ((Get-MarcadorAjeno $m) -eq $m.Valor))
    [void](Check 'El PostgreSQL ajeno sigue en su puerto y el de Kiosco es otro' ($m.Port -ne $db))
  } else { Add-Nota 'No se pudo comprobar la convivencia con el PostgreSQL ajeno (no hay servicio o no se pudo entrar).' }
  $pathDespues = ([Environment]::GetEnvironmentVariable('Path', 'Machine') + '||' + [Environment]::GetEnvironmentVariable('Path', 'User'))
  [void](Check 'No se agregó nada al PATH (máquina ni usuario)' ($pathAntes -eq $pathDespues))
  # Permisos: Usuarios no leen config, secretos ni db.
  foreach ($d in @('config', 'secretos', 'db')) {
    $l = Get-LecturaDeUsuarios (Join-Path $script:PD $d)
    [void](Check ('ACL de ' + $d + ': sin herencia y Usuarios no leen') ((-not $l.Lee) -and $l.Sin) ('lee=' + $l.Lee + ' sinHerencia=' + $l.Sin + ' ' + $l.Detalle))
  }
  $l = Get-LecturaDeUsuarios (Join-Path $script:PD 'config\kiosco.env')
  [void](Check 'ACL de config\kiosco.env: Usuarios no leen' (-not $l.Lee) $l.Detalle)
  $l = Get-LecturaDeUsuarios $script:PD
  [void](Check 'ACL de ProgramData\Kiosco: Usuarios solo atraviesan (no listan)' ((-not $l.Lee) -and $l.Sin) $l.Detalle)
  # Prueba real con un usuario estándar de Windows.
  try {
    if (-not $script:Ctx.Std) { $script:Ctx.Std = New-UsuarioLocal -Nombre 'kioscoestandar' }
    $txt = Invoke-AsUser -Usuario $script:Ctx.Std -TimeoutSec 240 -Texto @'
foreach ($p in @('C:\ProgramData\Kiosco\secretos', 'C:\ProgramData\Kiosco\config\kiosco.env', 'C:\ProgramData\Kiosco\config', 'C:\ProgramData\Kiosco\db', 'C:\ProgramData\Kiosco')) {
  $lee = $false
  try { $null = Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop; $lee = $true } catch { }
  if (-not $lee) { try { $null = Get-Content -LiteralPath $p -TotalCount 1 -ErrorAction Stop; $lee = $true } catch { } }
  if ($lee) { Salida ('LEE|' + $p) } else { Salida ('NO|' + $p) }
}
$e = $false; try { $null = Get-Content -LiteralPath 'C:\ProgramData\Kiosco\estado\instalacion.json' -ErrorAction Stop; $e = $true } catch { }
if ($e) { Salida 'LEE|estado' } else { Salida 'NO|estado' }
$w = $false; try { Set-Content -LiteralPath 'C:\Program Files\Kiosco\prueba-usuario.txt' -Value 'x' -ErrorAction Stop; $w = $true; Remove-Item -LiteralPath 'C:\Program Files\Kiosco\prueba-usuario.txt' -Force } catch { }
if ($w) { Salida 'ESCRIBE|ProgramFiles' } else { Salida 'NO|ProgramFiles' }
'@
    if ($null -eq $txt) { Add-Nota 'La prueba con un usuario estándar de Windows no terminó (se confía en la revisión de ACL).' }
    else {
      $lecturas = @($txt -split "`r?`n" | Where-Object { $_ -like 'LEE|*' })
      $permitidas = @('LEE|C:\ProgramData\Kiosco\estado', 'LEE|estado')
      $malas = @($lecturas | Where-Object { $_ -ne 'LEE|estado' })
      [void](Check 'Usuario estándar de Windows: NO puede leer secretos, config, db ni listar ProgramData\Kiosco' ($malas.Count -eq 0) ($malas -join ', '))
      [void](Check 'Usuario estándar de Windows: SÍ puede leer estado\instalacion.json' ($txt -match 'LEE\|estado') $txt.Replace("`r`n", ' '))
      [void](Check 'Usuario estándar de Windows: no puede escribir en Program Files\Kiosco' ($txt -notmatch 'ESCRIBE\|ProgramFiles'))
    }
  } catch { Add-Nota ('No se pudo probar con un usuario estándar de Windows: ' + $_.Exception.Message) }
  $script:Ctx.InstaladoOk = [bool]($api -gt 0 -and (Get-Prop $inst 'fase' '') -eq 'LISTA' -and (Test-Health -Port $api))
  Close-VentanasKiosco
}

# ---------------------------------------------------------------- escenario 3: primer uso por la API
function Test-PrimerUsoApi {
  $port = Confirm-Instalado
  $base = 'http://127.0.0.1:' + $port
  # Capturas del asistente ANTES de completar.
  [void](Save-CapturaEdgeHeadless -Url ($base + '/') -Nombre '03-asistente-pantalla-inicial-headless')
  $node = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($node) {
    try {
      $pw = Join-Path $script:CiDir 'pw'
      New-Item -ItemType Directory -Force -Path $pw | Out-Null
      Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'captura-asistente.mjs') -Destination (Join-Path $pw 'captura-asistente.mjs') -Force
      Set-Content -LiteralPath (Join-Path $pw 'package.json') -Value '{"name":"captura","version":"1.0.0","type":"module"}' -Encoding ASCII
      $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
      if ($npm) {
        $i = Invoke-Cmd -Archivo 'cmd.exe' -Argumentos @('/c', ('cd /d "' + $pw + '" && npm install playwright-core@1 --no-audit --no-fund --loglevel=error')) -TimeoutSec 180
        if ($i.Code -eq 0) {
          New-Item -ItemType Directory -Force -Path $script:Cfg.Capturas | Out-Null
          $o = Invoke-Cmd -Archivo $node.Source -Argumentos @((Join-Path $pw 'captura-asistente.mjs'), ($base + '/'), $script:Cfg.Capturas, '03-asistente') -TimeoutSec 150
          Write-Log ('  capturas del asistente (Playwright + Edge): ' + (($o.Out -split "`r?`n" | Select-Object -First 3) -join ' / '))
          if ($script:Esc) { $script:Esc.Capturas += @(Get-ChildItem -LiteralPath $script:Cfg.Capturas -Filter '03-asistente-paso*.png' -ErrorAction SilentlyContinue).Count }
        } else { Add-Nota 'No se pudo instalar playwright-core: solo hay la captura inicial del asistente.' }
      }
    } catch { Add-Nota ('Las capturas de los pasos del asistente fallaron: ' + $_.Exception.Message) }
  }

  $cli = New-ApiClient $base
  $clave = New-ClaveAzar; Add-SecretoCI $clave
  $script:Ctx.Owner = @{ Usuario = 'dueno'; Clave = $clave }
  $antes = Get-SetupStatus -Port $port
  [void](Check 'setup/status antes: needsSetup true y fromThisPc true' ($antes -and $antes.needsSetup -eq $true -and $antes.fromThisPc -eq $true))
  $r = Invoke-PrimerUso -Cliente $cli -Usuario 'dueno' -Clave $clave
  [void](Check 'Primer uso: backup-key, complete (201) y queda la sesión de dueño' $r.Ok ($r.Pasos -join ' / '))
  $script:Ctx.Real = $cli
  $despues = Get-SetupStatus -Port $port
  [void](Check 'setup/status después: needsSetup false' ($despues -and $despues.needsSetup -eq $false))
  $cli2 = New-ApiClient $base
  $l = Invoke-Login -Cliente $cli2 -Usuario 'dueno' -Clave $clave
  [void](Check 'El dueño puede volver a entrar con usuario y contraseña (login 200)' ($l.Status -eq 200) ('estado ' + $l.Status))
  $repetido = Invoke-Api (New-ApiClient $base) 'POST' '/api/setup/complete' @{ storeName = 'x'; owner = @{ username = 'otro'; fullName = 'Otro'; password = 'ClaveLarga-123' }; backupDir = $null; backupExtraDir = $null; recipient = $null }
  [void](Check 'Completar el asistente por segunda vez responde 404' ($repetido.Status -eq 404) ('estado ' + $repetido.Status))

  # Datos de ejemplo.
  $ventasReal0 = Get-CantidadVentas $cli
  $d = Invoke-Api $cli 'POST' '/api/demo/start'
  $url = [string](Get-Prop $d.Json 'url' '')
  [void](Check 'demo/start devuelve una URL' ($d.Status -eq 200 -and $url -match '^http://localhost:\d+/?$') ('estado ' + $d.Status + ' url ' + $url))
  if ($url -match '^http://localhost:(\d+)') {
    $dport = [int]$Matches[1]
    [void](Check 'La URL del ejemplo responde /api/health' (Wait-Until -TimeoutSec 40 -Condicion { Test-Health -Port $dport -Anfitrion 'localhost' }) ('puerto ' + $dport))
    [void](Check 'El puerto del ejemplo es distinto al de la API real' ($dport -ne $port))
    $demo = New-ApiClient ('http://localhost:' + $dport)
    $ds = Invoke-Api $demo 'GET' '/api/setup/status'
    [void](Check 'El ejemplo dice isDemo true' ((Get-Prop $ds.Json 'isDemo' $false) -eq $true))
    [void](Save-CapturaEdgeHeadless -Url ('http://localhost:' + $dport + '/') -Nombre '03-demo-pantalla-inicial-headless')
    $dl = Invoke-Login -Cliente $demo -Usuario 'prueba' -Clave 'prueba1234'
    [void](Check 'El login de ejemplo (usuario de ejemplo) entra' ($dl.Status -eq 200) ('estado ' + $dl.Status))
    $nombreDemo = 'SoloEnElEjemplo ' + (Get-Random -Maximum 999999)
    if ($dl.Status -eq 200) {
      $dd = New-DatosDePrueba -Cliente $demo -Nombre $nombreDemo
      foreach ($n in $dd.Notas) { Add-Nota ('ejemplo: ' + $n) }
      [void](Check 'Se creó un producto en el ejemplo' ($dd.ProductoId -gt 0))
      [void](Check 'El producto del ejemplo SÍ está en el ejemplo' (Test-ProductoExiste -Cliente $demo -Nombre $nombreDemo))
      [void](Check 'El producto del ejemplo NO aparece en la base real' (-not (Test-ProductoExiste -Cliente $cli -Nombre $nombreDemo)))
      $ventasReal1 = Get-CantidadVentas $cli
      [void](Check 'La venta del ejemplo no suma ventas en la base real' ($ventasReal0 -ge 0 -and $ventasReal1 -eq $ventasReal0) ('antes=' + $ventasReal0 + ' después=' + $ventasReal1))
    }
    # La cookie de la sesión real no sirve en el ejemplo.
    $sinSesion = Invoke-Api (New-ApiClient ('http://localhost:' + $dport)) 'GET' '/api/auth/me'
    [void](Check 'El ejemplo no reconoce la sesión real (otra cookie y otro host)' ($sinSesion.Status -eq 401) ('estado ' + $sinSesion.Status))
  }
  Close-VentanasKiosco
}

# ---------------------------------------------------------------- escenario 4: actualización con datos cargados
function Get-FotoDatos {
  param($Cli, [string]$Nombre)
  $inst = Get-Instalacion
  return @{
    Version = ([string](Get-Prop $inst 'version' '')).Trim(); Api = [int](Get-Prop $inst 'apiPort' 0); Db = [int](Get-Prop $inst 'dbPort' 0)
    Config = (Get-PuertosConfig); Secretos = (Get-HashArchivo (Join-Path $script:PD 'secretos\secretos.json'))
    Ventas = (Get-CantidadVentas $Cli); Producto = (Test-ProductoExiste -Cliente $Cli -Nombre $Nombre)
  }
}

function Test-DatosIguales {
  param($Antes, [string]$Nombre, [int]$Port)
  $cli = New-ApiClient ('http://127.0.0.1:' + $Port)
  $l = Invoke-Login -Cliente $cli -Usuario $script:Ctx.Owner.Usuario -Clave $script:Ctx.Owner.Clave
  [void](Check 'El dueño sigue entrando con su contraseña' ($l.Status -eq 200) ('estado ' + $l.Status))
  $st = Get-SetupStatus -Port $Port
  [void](Check 'needsSetup sigue en false (no pide el asistente)' ($st -and (Get-Prop $st 'needsSetup' $true) -eq $false))
  if ($l.Status -eq 200) {
    [void](Check 'El producto cargado sigue estando' (Test-ProductoExiste -Cliente $cli -Nombre $Nombre))
    $v = Get-CantidadVentas $cli
    [void](Check 'La cantidad de ventas es la misma' ($v -eq $Antes.Ventas) ('antes=' + $Antes.Ventas + ' ahora=' + $v))
    $script:Ctx.Real = $cli
  }
  $cfg = Get-PuertosConfig
  [void](Check 'Mismos puertos (API y base)' ($cfg.Api -eq $Antes.Config.Api -and $cfg.Db -eq $Antes.Config.Db) ('antes ' + $Antes.Config.Api + '/' + $Antes.Config.Db + ' ahora ' + $cfg.Api + '/' + $cfg.Db))
  [void](Check 'Mismos secretos (secretos.json idéntico)' ($Antes.Secretos -ne '' -and (Get-HashArchivo (Join-Path $script:PD 'secretos\secretos.json')) -eq $Antes.Secretos))
}

function Test-ActualizacionConDatos {
  $port = Confirm-Instalado
  $cli = Confirm-Dueno $port
  if (-not (Test-Path -LiteralPath $script:Ctx.SetupNueva)) { Stop-NoSePudo ('No está KioscoSetup-nueva.exe (' + $script:Ctx.SetupNueva + '): el armado no generó la variante.') }
  $nombre = 'Producto CI ' + (Get-Random -Maximum 999999)
  $dd = New-DatosDePrueba -Cliente $cli -Nombre $nombre
  foreach ($n in $dd.Notas) { Add-Nota ('datos: ' + $n) }
  if ($dd.ProductoId -le 0) { Stop-NoSePudo 'No se pudo crear un producto por la API: no hay datos con qué probar la actualización.' }
  if ($dd.VentaId -le 0) { Add-Nota 'Se cargó un producto pero no se pudo cobrar una venta por la API.' }
  $antes = Get-FotoDatos -Cli $cli -Nombre $nombre
  Write-Log ('  datos antes: versión ' + $antes.Version + ', ventas ' + $antes.Ventas)
  $vNueva = Get-VersionExe $script:Ctx.SetupNueva
  $vRota = Get-VersionExe $script:Ctx.SetupRota
  Add-Nota ('Versión instalada ' + $antes.Version + '; nueva ' + $vNueva + '; rota ' + $vRota)

  # 4a: actualización buena, en silencio con el worker.
  $res = Install-Silencioso -Exe $script:Ctx.SetupNueva -RunId 'nueva' -TimeoutMin 18
  $prog = $res.Progreso
  [void](Check 'Actualización a la versión nueva: el instalador termina con código 0' ($res.Code -eq 0 -and -not $res.TimedOut) ('código ' + $res.Code))
  [void](Check 'progreso.json dice ok' ((Get-Prop $prog 'estado' '') -eq 'ok') ('estado=' + (Get-Prop $prog 'estado' '?') + ' error=' + (Get-Prop (Get-Prop $prog 'error' $null) 'codigo' '-')))
  $inst = Get-Instalacion
  $okVer = ((Get-Prop $inst 'version' '') -eq $vNueva) -and ($vNueva -ne '')
  [void](Check 'instalacion.json tiene la versión nueva y fase LISTA' ($okVer -and (Get-Prop $inst 'fase' '') -eq 'LISTA') ('version=' + (Get-Prop $inst 'version' '?') + ' esperada=' + $vNueva))
  $p2 = Get-ApiPort
  [void](Check 'GET /api/health ok después de actualizar' ($p2 -gt 0 -and (Wait-Until -TimeoutSec 60 -Condicion { Test-Health -Port $p2 })))
  [void](Check 'La actualización no abrió ventanas ni preguntó nada (modo silencioso)' ($null -eq (Find-VentanaAsistente)))
  Test-DatosIguales -Antes $antes -Nombre $nombre -Port $p2
  [void](Check 'Al terminar bien la actualización se borraron actualizacion\kiosco.dump y actualizacion\anterior' ((-not (Test-Path -LiteralPath (Join-Path $script:PD 'actualizacion\kiosco.dump'))) -and (-not (Test-Path -LiteralPath (Join-Path $script:PD 'actualizacion\anterior')))))

  # 4b: actualización con migración que falla: vuelta atrás.
  if (-not (Test-Path -LiteralPath $script:Ctx.SetupRota)) { Stop-NoSePudo ('No está KioscoSetup-rota.exe (' + $script:Ctx.SetupRota + '): se probó solo la actualización buena.') }
  $antes2 = Get-FotoDatos -Cli (Confirm-Dueno $p2) -Nombre $nombre
  $res2 = Install-Silencioso -Exe $script:Ctx.SetupRota -RunId 'rota' -TimeoutMin 25
  $prog2 = $res2.Progreso
  $codigo = [string](Get-Prop (Get-Prop $prog2 'error' $null) 'codigo' '')
  [void](Check 'Con la migración que falla: resultado UPDATE_ROLLED_BACK' ($codigo -eq 'UPDATE_ROLLED_BACK') ('estado=' + (Get-Prop $prog2 'estado' '?') + ' codigo=' + $codigo + ' código de salida ' + $res2.Code))
  $inst2 = Get-Instalacion
  [void](Check 'Después de la vuelta atrás, instalacion.json tiene la versión anterior y fase LISTA' ((Get-Prop $inst2 'version' '') -eq $vNueva -and (Get-Prop $inst2 'fase' '') -eq 'LISTA') ('version=' + (Get-Prop $inst2 'version' '?') + ' fase=' + (Get-Prop $inst2 'fase' '?')))
  $p3 = Get-ApiPort
  [void](Check 'La versión anterior abre (health ok)' ($p3 -gt 0 -and (Wait-Until -TimeoutSec 90 -Condicion { Test-Health -Port $p3 })))
  Test-DatosIguales -Antes $antes2 -Nombre $nombre -Port $p3
  [void](Check 'Después de la vuelta atrás tampoco quedan actualizacion\kiosco.dump ni actualizacion\anterior' ((-not (Test-Path -LiteralPath (Join-Path $script:PD 'actualizacion\kiosco.dump'))) -and (-not (Test-Path -LiteralPath (Join-Path $script:PD 'actualizacion\anterior')))))
  # La base fallida no tiene que quedar.
  try {
    $sec = Read-J (Join-Path $script:PD 'secretos\secretos.json')
    $psql = Join-Path $script:PF 'pgsql\bin\psql.exe'
    $cfg = Get-PuertosConfig
    $q = Invoke-Cmd -Archivo $psql -Argumentos @('-h', '127.0.0.1', '-p', [string]$cfg.Db, '-U', 'postgres', '-w', '-d', 'postgres', '-tAc', 'select datname from pg_database order by 1') -Env @{ PGPASSWORD = [string]$sec.postgres }
    if ($q.Code -eq 0) { [void](Check 'No quedó la base kiosco_fallida' ($q.Out -notmatch 'kiosco_fallida') (($q.Out -replace "[\r\n]+", ' ').Trim())) }
  } catch { }
}

# ---------------------------------------------------------------- escenario 5: servicio detenido, Reparar y el lanzador
function Wait-Reparacion {
  param([datetime]$Desde, [int]$TimeoutSec = 200)
  return (Wait-Until -TimeoutSec $TimeoutSec -CadaMs 2000 -Condicion {
      $rep = Read-J (Join-Path $script:EstadoDir 'reparacion.json')
      if ($rep -and (Get-Prop $rep 'estado' '') -in @('ok', 'error') -and (Convert-Ts (Get-Prop $rep 'ts' '')) -gt $Desde.ToUniversalTime()) { $rep } else { $null }
    })
}

function Test-ServicioDetenidoReparar {
  $port = Confirm-Instalado
  Stop-Service -Name 'kiosco-api' -Force -ErrorAction SilentlyContinue
  [void](Wait-Until -TimeoutSec 60 -Condicion { (Get-Service 'kiosco-api').Status -eq 'Stopped' })
  [void](Check 'Con kiosco-api detenido, /api/health no responde' (-not (Test-Health -Port $port)))
  $antes = (Get-Date).AddSeconds(-2)
  $t0 = Get-Date
  $r = Invoke-Cmd -Archivo 'schtasks.exe' -Argumentos @('/run', '/tn', '\Kiosco\Reparar')
  [void](Check 'schtasks /run /tn \Kiosco\Reparar se acepta' ($r.Code -eq 0) ($r.Out.Trim()))
  $rep = Wait-Reparacion -Desde $antes
  [void](Check 'reparacion.json termina con estado ok' ($rep -and (Get-Prop $rep 'estado' '') -eq 'ok') ('estado=' + (Get-Prop $rep 'estado' 'sin archivo nuevo') + ' paso=' + (Get-Prop $rep 'paso' '?') + ' ' + (Get-Prop $rep 'mensaje' '')))
  $p2 = Get-ApiPort
  [void](Check 'Después de Reparar, health ok' ($p2 -gt 0 -and (Wait-Until -TimeoutSec 60 -Condicion { Test-Health -Port $p2 })))
  Set-Metricas -Minutos (((Get-Date) - $t0).TotalMinutes)
  # Descriptor de seguridad de las dos tareas: exactamente los tres permisos de ADR 009 sección 10.
  foreach ($t in @('Reparar', 'Informe')) {
    $sddl = Get-SddlTarea $t
    $dacl = $sddl; $iD = $sddl.IndexOf('D:'); if ($iD -ge 0) { $dacl = $sddl.Substring($iD) }; $iS = $dacl.IndexOf('S:'); if ($iS -ge 0) { $dacl = $dacl.Substring(0, $iS) }
    $aces = @([regex]::Matches($dacl, '\(([^)]*)\)') | ForEach-Object { $_.Groups[1].Value })
    # Windows guarda GRGX ya traducido (0x1200a9) y suma permisos heredados de la carpeta \Kiosco y uno de lectura para
    # SYSTEM. Lo que importa (ADR 009 sección 10): Usuarios (BU) tiene SOLO leer y ejecutar, y ninguna otra cuenta que no
    # sea Administradores o SYSTEM tiene permisos.
    $soloLectura = @('GRGX', 'GR', 'GX', '0x1200a9', '0x120089', 'FR', 'FX')
    $buOk = @($aces | Where-Object { $_ -match ';;;BU$' }).Count -ge 1
    $ajenos = @($aces | Where-Object {
        $partes = $_ -split ';'
        $quien = $partes[5]; $derechos = $partes[2]
        ($quien -notin @('BA', 'SY')) -and -not ($quien -eq 'BU' -and $derechos -in $soloLectura)
      })
    [void](Check ('Descriptor de seguridad de la tarea \Kiosco\' + $t + ': Usuarios solo leen y ejecutan') ($buOk -and $ajenos.Count -eq 0) ('sddl=' + $sddl + ' ajenos=' + ($ajenos -join ',') + ' ' + $script:UltimoSddlInfo))
    $task = Get-ScheduledTask -TaskPath '\Kiosco\' -TaskName $t -ErrorAction SilentlyContinue
    $disparadores = if ($task) { ($task.Triggers | Measure-Object).Count } else { -1 }
    [void](Check ('La tarea ' + $t + ' corre como SYSTEM sin disparadores') ($task -and ([string]$task.Principal.UserId -match 'SYSTEM|S-1-5-18') -and $disparadores -eq 0) ('usuario=' + $(if ($task) { $task.Principal.UserId } else { 'no existe' }) + ' disparadores=' + $disparadores))
  }
  # Usuario estándar: puede ejecutar la tarea pero no modificarla.
  try {
    if (-not $script:Ctx.Std) { $script:Ctx.Std = New-UsuarioLocal -Nombre 'kioscoestandar' }
    $ant2 = (Get-Date).AddSeconds(-2)
    $txt = Invoke-AsUser -Usuario $script:Ctx.Std -TimeoutSec 240 -Texto @'
$o = & schtasks.exe /change /tn "\Kiosco\Reparar" /disable 2>&1
Salida ('CAMBIAR|' + $LASTEXITCODE)
$o = & schtasks.exe /run /tn "\Kiosco\Reparar" 2>&1
Salida ('EJECUTAR|' + $LASTEXITCODE)
'@
    if ($null -eq $txt) { Add-Nota 'La prueba de la tarea con usuario estándar no terminó.' }
    else {
      $mc = [regex]::Match($txt, 'CAMBIAR\|(-?\d+)'); $me = [regex]::Match($txt, 'EJECUTAR\|(-?\d+)')
      [void](Check 'Usuario estándar: schtasks /change falla (no puede modificar la tarea)' ($mc.Success -and $mc.Groups[1].Value -ne '0') $txt.Replace("`r`n", ' '))
      [void](Check 'Usuario estándar: schtasks /run funciona (puede ejecutarla)' ($me.Success -and $me.Groups[1].Value -eq '0') $txt.Replace("`r`n", ' '))
      $rep2 = Wait-Reparacion -Desde $ant2 -TimeoutSec 200
      [void](Check 'La reparación pedida por el usuario estándar termina ok' ($rep2 -and (Get-Prop $rep2 'estado' '') -eq 'ok') ('estado=' + (Get-Prop $rep2 'estado' 'sin archivo nuevo')))
    }
  } catch { Add-Nota ('Prueba con usuario estándar: ' + $_.Exception.Message) }
  $p2 = Get-ApiPort
  [void](Wait-Until -TimeoutSec 90 -Condicion { Test-Health -Port $p2 })

  # Todas las pantallas del lanzador.
  $pantallas = @('abriendo', 'abriendo-lento', 'problema', 'reparando', 'reparado', 'error', 'ocupado', 'noinstalado', 'informe')
  $hechas = 0
  foreach ($pa in $pantallas) { if (Save-CapturaLanzador -Pantalla $pa -Prefijo '05') { $hechas++ } }
  [void](Check ('Kiosco.exe --captura= generó las ' + $pantallas.Count + ' pantallas') ($hechas -eq $pantallas.Count) ('generadas ' + $hechas))

  # Pantalla de problema real: servicio detenido y lanzador normal a los ~65 s.
  Close-VentanasKiosco
  Stop-Service -Name 'kiosco-api' -Force -ErrorAction SilentlyContinue
  [void](Wait-Until -TimeoutSec 60 -Condicion { (Get-Service 'kiosco-api').Status -eq 'Stopped' })
  $exe = Join-Path $script:PF 'launcher\Kiosco.exe'
  $proc = Start-Process -FilePath $exe -PassThru
  Write-Log '  lanzador abierto con el servicio detenido; se espera ~65 s para la pantalla de problema'
  $fin = (Get-Date).AddSeconds(66)
  while ((Get-Date) -lt $fin) { Assert-Plazo; Start-Sleep -Seconds 2 }
  $vl = Find-Ventana -Nombre 'Kiosco' -ProcesoId $proc.Id
  if ($vl) {
    [void](Save-CapturaVentana -Nombre '05-lanzador-problema-real-65s' -Ventana $vl)
    $txt = Get-TextoVentana $vl
    Add-Nota ('Texto del lanzador a los 65 s: ' + $txt)
    $btns = @(Get-Elementos $vl | Where-Object { $_.Tipo -like '*Button*' -or $_.Nombre -match 'Reparar|Reintentar|informe' } | ForEach-Object { $_.Nombre })
    [void](Check 'A los 65 s el lanzador muestra la pantalla de problema (Reparar / Reintentar / informe)' (($txt -match 'Reparar') -or ($btns -join ' ') -match 'Reparar') ($txt))
  } else {
    Save-Captura -Nombre '05-lanzador-problema-real-65s-sin-ventana' | Out-Null
    [void](Check 'A los 65 s el lanzador sigue abierto con su pantalla de problema' $false 'no se encontró su ventana')
  }
  Close-VentanasKiosco
  Start-Service -Name 'kiosco-api' -ErrorAction SilentlyContinue
  [void](Wait-Until -TimeoutSec 90 -Condicion { Test-Health -Port (Get-ApiPort) })
}

# ---------------------------------------------------------------- escenario 6: desinstalar conservando datos y reinstalar
function Test-DesinstalarYReinstalar {
  $port = Confirm-Instalado
  $cli = Confirm-Dueno $port
  $nombre = 'Producto desinstalar ' + (Get-Random -Maximum 999999)
  $dd = New-DatosDePrueba -Cliente $cli -Nombre $nombre
  foreach ($n in $dd.Notas) { Add-Nota ('datos: ' + $n) }
  $antes = Get-FotoDatos -Cli $cli -Nombre $nombre
  $un = Join-Path $script:PF 'unins000.exe'
  if (-not (Test-Path -LiteralPath $un)) { Stop-NoSePudo 'No existe unins000.exe: no hay nada que desinstalar.' }

  # 6a: la ventana de desinstalación con la interfaz real; se cancela.
  Close-VentanasKiosco
  [void](Start-Process -FilePath $un -PassThru)
  $f = Wait-Until -TimeoutSec 60 -CadaMs 700 -Condicion { Find-Ventana -Nombre 'Desinstalar Kiosco' }
  if ($f) {
    Start-Sleep -Milliseconds 600
    [void](Save-CapturaVentana -Nombre '06-desinstalar-pregunta' -Ventana $f)
    $c1 = Find-Elemento $f 'Borrar tambi.n los datos del kiosco' 'CheckBox'
    $c2 = Find-Elemento $f 'Borrar tambi.n las copias de seguridad' 'CheckBox'
    [void](Check 'La pregunta de desinstalación tiene las dos casillas' ($null -ne $c1 -and $null -ne $c2))
    if ($c1 -and $c2) {
      $e1 = Get-EstadoCasilla $c1; $e2 = Get-EstadoCasilla $c2
      [void](Check 'Las dos casillas están sin marcar' ($e1 -eq 'sin marcar' -and $e2 -eq 'sin marcar') ('datos: ' + $e1 + ', copias: ' + $e2))
    }
    $cancel = Find-Elemento $f '^Cancelar$' 'Button'
    if ($cancel) { [void](Click-Elemento $cancel) }
    [void](Wait-Until -TimeoutSec 30 -Condicion { -not (Find-Ventana -Nombre 'Desinstalar Kiosco') })
    Start-Sleep -Seconds 3
    [void](Check 'Al cancelar no se desinstaló nada (servicios y health siguen)' ((Get-Service kiosco-api -ErrorAction SilentlyContinue) -and (Test-Health -Port (Get-ApiPort))))
  } else {
    Save-Captura -Nombre '06-desinstalar-sin-ventana' | Out-Null
    Add-Nota 'No apareció la ventana "Desinstalar Kiosco" al abrir unins000.exe sin parámetros.'
    Close-VentanasKiosco
  }

  # 6b: desinstalación en silencio (conserva los datos por defecto).
  $r = Start-Esperar -Archivo $un -Argumentos '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -TimeoutSec 300
  [void](Wait-Until -TimeoutSec 120 -Condicion { -not (Test-Path -LiteralPath (Join-Path $script:PF 'node')) })
  [void](Check 'unins000.exe /VERYSILENT termina' (-not $r.TimedOut) ('código ' + $r.Code))
  [void](Check 'Se fueron los servicios kiosco-api y kiosco-db' (-not (Get-Service -Name 'kiosco-api', 'kiosco-db' -ErrorAction SilentlyContinue)))
  $tareas = @(Get-ScheduledTask -TaskPath '\Kiosco\*' -ErrorAction SilentlyContinue)
  [void](Check 'Se fueron las tareas programadas \Kiosco\*' ($tareas.Count -eq 0) ('quedan ' + $tareas.Count))
  $fw = @(Get-NetFirewallRule -DisplayName ('Kiosco ' + [char]0x2013 + ' tablets y celulares del local') -ErrorAction SilentlyContinue)
  [void](Check 'Se fue la regla de firewall' ($fw.Count -eq 0))
  [void](Check 'Se fue Program Files\Kiosco' (-not (Test-Path -LiteralPath $script:PF)))
  [void](Check 'Se fueron los accesos directos' (-not (Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Kiosco.lnk'))))
  [void](Check 'Quedó ProgramData\Kiosco con los datos y los secretos' ((Test-Path -LiteralPath (Join-Path $script:PD 'secretos\secretos.json')) -and (Test-Path -LiteralPath (Join-Path $script:PD 'db\PG_VERSION'))))
  [void](Check 'Quedó C:\KioscoCopias' (Test-Path -LiteralPath 'C:\KioscoCopias'))
  if ($script:Ctx.Marcador -and $script:Ctx.Marcador.Valor) { [void](Check 'El PostgreSQL ajeno no se tocó al desinstalar' ((Get-MarcadorAjeno $script:Ctx.Marcador) -eq $script:Ctx.Marcador.Valor)) }

  # 6c: reinstalar sobre los datos conservados (con el mismo instalador que dejó la versión instalada).
  $exe = $script:Ctx.Setup
  $vInst = $antes.Version
  if ($script:Ctx.SetupNueva -and (Get-VersionExe $script:Ctx.SetupNueva) -eq $vInst) { $exe = $script:Ctx.SetupNueva }
  Add-Nota ('Se reinstala con ' + (Split-Path -Leaf $exe) + ' (versión que había: ' + $vInst + ')')
  $t0 = Get-Date
  $res = Install-Silencioso -Exe $exe -RunId 'reinstalar' -TimeoutMin 15
  Set-Metricas -Minutos (((Get-Date) - $t0).TotalMinutes)
  [void](Check 'Reinstalar en silencio termina bien (código 0, progreso ok)' ($res.Code -eq 0 -and (Get-Prop $res.Progreso 'estado' '') -eq 'ok') ('código ' + $res.Code + ' estado ' + (Get-Prop $res.Progreso 'estado' '?')))
  $p2 = Get-ApiPort
  [void](Check 'Después de reinstalar, health ok' ($p2 -gt 0 -and (Wait-Until -TimeoutSec 90 -Condicion { Test-Health -Port $p2 })))
  Test-DatosIguales -Antes $antes -Nombre $nombre -Port $p2
}

# ---------------------------------------------------------------- escenario 7: informe para soporte sin secretos
function Test-InformeSinSecretos {
  $port = Confirm-Instalado
  $informes = Join-Path $script:EstadoDir 'informes'
  $antes = (Get-Date).AddSeconds(-2)
  $r = Invoke-Cmd -Archivo 'schtasks.exe' -Argumentos @('/run', '/tn', '\Kiosco\Informe')
  [void](Check 'schtasks /run /tn \Kiosco\Informe se acepta' ($r.Code -eq 0) ($r.Out.Trim()))
  $zip = Wait-Until -TimeoutSec 240 -CadaMs 2000 -Condicion {
    Get-ChildItem -LiteralPath $informes -Filter 'Informe-*.zip' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt $antes } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  }
  if (-not $zip) { [void](Check 'La tarea Informe generó el .zip' $false 'no apareció un informe nuevo en 4 minutos'); return }
  [void](Check 'La tarea Informe generó el .zip' $true ($zip.Name + ', ' + [math]::Round($zip.Length / 1KB) + ' KB'))
  Start-Sleep -Seconds 2
  $dir = Join-Path $script:CiDir 'informe-extraido'
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip.FullName, $dir)
  $archivos = @(Get-ChildItem -LiteralPath $dir -Recurse -File)
  Add-Nota ('El informe trae ' + $archivos.Count + ' archivos: ' + (($archivos | ForEach-Object { $_.FullName.Substring($dir.Length + 1) }) -join ', '))
  $sec = Read-J (Join-Path $script:PD 'secretos\secretos.json')
  $valores = @()
  foreach ($n in @('postgres', 'kiosco_owner', 'kiosco_app', 'kiosco_backup', 'kiosco_demo', 'jwt')) { $v = [string](Get-Prop $sec $n ''); if ($v) { $valores += $v; Add-SecretoCI $v } }
  $hallados = @(); $avisos = @()
  foreach ($f in $archivos) {
    $t = [IO.File]::ReadAllText($f.FullName, [Text.Encoding]::UTF8)
    $nom = $f.FullName.Substring($dir.Length + 1)
    foreach ($v in $valores) { if ($t.Contains($v)) { $hallados += ('valor de secretos.json en ' + $nom) } }
    if ($t -match 'AGE-SECRET-KEY') { $hallados += ('AGE-SECRET-KEY en ' + $nom) }
    if ($t -match 'JWT_SECRET=[^*\s]') { $hallados += ('JWT_SECRET=<valor> en ' + $nom) }
    elseif ($t -match 'JWT_SECRET=') { $avisos += $nom }
  }
  [void](Check 'El informe no contiene ningún valor de secretos.json, AGE-SECRET-KEY ni JWT_SECRET=<valor>' ($hallados.Count -eq 0) (($hallados | Select-Object -Unique) -join '; '))
  if ($avisos.Count -gt 0) { Add-Nota ('Aparece el texto "JWT_SECRET=" ya tachado (***) en: ' + (($avisos | Select-Object -Unique) -join ', ') + '. La redacción funcionó, pero algo escribe esa variable en un registro.') }
  [void](Check 'El informe no trae archivos de config, secretos ni db' (@($archivos | Where-Object { $_.Name -match 'kiosco\.env|secretos\.json|PG_VERSION|\.dump$' }).Count -eq 0))
  # Los registros de la instalación tampoco tienen que tener secretos (ADR 009 sección 15, "Secretos fuera de la consola").
  $busca = @()
  foreach ($d in @((Join-Path $script:PD 'logs'), (Join-Path $script:PD 'db\log'), $script:EstadoDir)) { if (Test-Path -LiteralPath $d) { $busca += @(Get-ChildItem -LiteralPath $d -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -ne '.zip' }) } }
  foreach ($t in @($env:TEMP, 'C:\kiosco-ci')) { if (Test-Path -LiteralPath $t) { $busca += @(Get-ChildItem -LiteralPath $t -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'Setup Log*' -or $_.Name -like 'kiosco-setup-*' }) } }
  $hist = Join-Path $env:APPDATA 'Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt'
  if (Test-Path -LiteralPath $hist) { $busca += (Get-Item -LiteralPath $hist) }
  $fugas = @()
  foreach ($f in $busca) {
    $t = ''
    try { $fs = New-Object IO.FileStream($f.FullName, 'Open', 'Read', 'ReadWrite,Delete'); $sr = New-Object IO.StreamReader($fs); $t = $sr.ReadToEnd(); $sr.Dispose() } catch { continue }
    foreach ($v in $valores) { if ($t.Contains($v)) { $fugas += $f.Name } }
  }
  [void](Check ('Ninguna contraseña de secretos.json aparece en logs, db\log, estado, el registro del instalador ni el historial de PowerShell (' + $busca.Count + ' archivos revisados)') ($fugas.Count -eq 0) (($fugas | Select-Object -Unique) -join ', '))
}
