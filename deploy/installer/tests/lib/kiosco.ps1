# Ayudantes para probar Kiosco instalado: rutas, estado, API con sesión, instalación en silencio, limpieza,
# permisos, usuarios de Windows de prueba y Edge. Windows PowerShell 5.1.
# Nada de esto escribe contraseñas, claves ni cuerpos de pedidos en el registro.

$script:PD = Join-Path $env:ProgramData 'Kiosco'
$script:PF = Join-Path $env:ProgramFiles 'Kiosco'
$script:EstadoDir = Join-Path $script:PD 'estado'
$script:CiDir = 'C:\kiosco-ci'
$script:Ctx = @{ Port = 0; DbPort = 0; Owner = $null; Real = $null; Setup = ''; SetupNueva = ''; SetupRota = ''; Marcador = $null; Listener = $null }

function Initialize-CiDir {
  New-Item -ItemType Directory -Force -Path $script:CiDir | Out-Null
  & icacls.exe $script:CiDir /grant '*S-1-5-32-545:(OI)(CI)M' | Out-Null
}

# ---------------------------------------------------------------- estado de la instalación
function Get-Instalacion { return (Read-J (Join-Path $script:EstadoDir 'instalacion.json')) }
function Get-ProgresoActual { return (Read-J (Join-Path $script:EstadoDir 'progreso.json')) }

function Get-ApiPort {
  $i = Get-Instalacion
  $p = [int](Get-Prop $i 'apiPort' 0)
  if ($p -gt 0) { return $p }
  return 0
}

function Test-Health {
  param([int]$Port, [string]$Anfitrion = '127.0.0.1')
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri ('http://{0}:{1}/api/health' -f $Anfitrion, $Port) -TimeoutSec 5
    return ($r.StatusCode -eq 200 -and $r.Content -match '"status"\s*:\s*"ok"')
  } catch { return $false }
}

function Get-SetupStatus {
  param([int]$Port)
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:{0}/api/setup/status' -f $Port) -TimeoutSec 8
    return ($r.Content | ConvertFrom-Json)
  } catch { return $null }
}

function Test-InstaladoEnDisco {
  return ((Test-Path -LiteralPath (Join-Path $script:PF 'node\node.exe')) -and (Test-Path -LiteralPath $script:EstadoDir))
}

function Get-VersionExe {
  # Versión (x.y.z) que lleva el .exe del instalador en sus propiedades.
  param([string]$Exe)
  try {
    $v = (Get-Item -LiteralPath $Exe).VersionInfo
    $parts = ([string]$v.FileVersion).Trim().Split('.') | ForEach-Object { $_.Trim() }
    if (@($parts).Count -ge 3) { return ($parts[0] + '.' + $parts[1] + '.' + $parts[2]) }
  } catch { }
  return ''
}

function Get-HashArchivo {
  param([string]$Ruta)
  try { return (Get-FileHash -LiteralPath $Ruta -Algorithm SHA256).Hash } catch { return '' }
}

# Puertos de la instalación (sin leer contraseñas): LOCAL_PORT y el puerto de DATABASE_URL.
function Get-PuertosConfig {
  $r = @{ Api = 0; Db = 0 }
  try {
    $f = Join-Path $script:PD 'config\kiosco.env'
    if (Test-Path -LiteralPath $f) {
      foreach ($l in [IO.File]::ReadAllLines($f, [Text.Encoding]::UTF8)) {
        if ($l -match '^LOCAL_PORT=(\d+)') { $r.Api = [int]$Matches[1] }
        if ($l -match '^DATABASE_URL=.*@127\.0\.0\.1:(\d+)/') { $r.Db = [int]$Matches[1] }
      }
    }
  } catch { }
  return $r
}

# ---------------------------------------------------------------- instalación en silencio (el worker directo)
function Install-Silencioso {
  param([string]$Exe, [string]$RunId, [int]$TimeoutMin = 12, [string]$ExtraArgs = '')
  $log = Join-Path $env:TEMP ('kiosco-setup-' + $RunId + '.log')
  $a = ('/ALLUSERS /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /KIOSCOWORKER=1 /RUNID={0} /LOG="{1}" {2}' -f $RunId, $log, $ExtraArgs).Trim()
  Write-Log ('  instalando en silencio: ' + (Split-Path -Leaf $Exe) + ' (runId ' + $RunId + ')')
  $t0 = Get-Date
  $r = Start-Esperar -Archivo $Exe -Argumentos $a -TimeoutSec ($TimeoutMin * 60)
  # Si el proceso exterior salió antes de que el worker terminara, esperamos al estado final.
  $prog = Get-ProgresoActual
  if ((Get-Prop $prog 'runId' '') -eq $RunId -and (Get-Prop $prog 'estado' '') -eq 'corriendo') {
    [void](Wait-Until -TimeoutSec 90 -Condicion { $p = Get-ProgresoActual; (Get-Prop $p 'runId' '') -ne $RunId -or (Get-Prop $p 'estado' '') -ne 'corriendo' })
    $prog = Get-ProgresoActual
  }
  if ((Get-Prop $prog 'runId' '') -ne $RunId) { $prog = $null }
  $min = [math]::Round(((Get-Date) - $t0).TotalMinutes, 1)
  Write-Log ('  worker terminó: código ' + $r.Code + ', estado ' + (Get-Prop $prog 'estado' '(sin progreso)') + ', ' + $min + ' min')
  return @{ Code = $r.Code; TimedOut = $r.TimedOut; Progreso = $prog; Minutos = $min; Log = $log }
}

# ---------------------------------------------------------------- limpieza total (máquina limpia)
function Reset-Kiosco {
  Write-Log '  dejando la máquina limpia (desinstalar y borrar datos y copias)'
  Close-VentanasKiosco
  $un = Join-Path $script:PF 'unins000.exe'
  if (Test-Path -LiteralPath $un) {
    [void](Start-Esperar -Archivo $un -Argumentos '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -TimeoutSec 300)
    [void](Wait-Until -TimeoutSec 90 -Condicion { -not (Test-Path -LiteralPath (Join-Path $script:PF 'node')) })
  }
  foreach ($s in @('kiosco-api', 'kiosco-db')) {
    if (Get-Service -Name $s -ErrorAction SilentlyContinue) {
      try { Stop-Service -Name $s -Force -ErrorAction Stop } catch { }
      Start-Sleep -Seconds 2
      [void](Invoke-Cmd -Archivo 'sc.exe' -Argumentos @('delete', $s))
    }
  }
  Stop-ProcesosPorLinea -Texto ($script:PF + '\')
  try { Get-ScheduledTask -TaskPath '\Kiosco\*' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false -ErrorAction SilentlyContinue } catch { }
  try { Get-NetFirewallRule -DisplayName ('Kiosco ' + [char]0x2013 + ' tablets y celulares del local') -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue } catch { }
  Start-Sleep -Seconds 2
  foreach ($d in @($script:PD, 'C:\KioscoCopias', $script:PF)) {
    if (-not (Test-Path -LiteralPath $d)) { continue }
    # Un enlace (junction) se quita sin seguirlo.
    foreach ($l in @(& cmd.exe /c ('dir "' + $d + '" /AL /S /B 2>nul'))) { if ($l -and "$l".Trim() -ne '') { & cmd.exe /c ('rmdir "' + "$l".Trim() + '" 2>nul') | Out-Null } }
    & cmd.exe /c ('rmdir /s /q "' + $d + '" 2>nul') | Out-Null
    if (Test-Path -LiteralPath $d) {
      & takeown.exe /f $d /r /d y 2>&1 | Out-Null
      & icacls.exe $d /grant '*S-1-5-32-544:(OI)(CI)F' /t /c 2>&1 | Out-Null
      & cmd.exe /c ('rmdir /s /q "' + $d + '" 2>nul') | Out-Null
    }
  }
  foreach ($lnk in @((Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Kiosco.lnk'), (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Kiosco.lnk'), (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Reparar Kiosco.lnk'))) {
    Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{6F1C2D7A-8B3E-4C59-9A1D-0E2F4B6C8D10}_is1' -Recurse -Force -ErrorAction SilentlyContinue
  $limpia = (-not (Test-Path -LiteralPath $script:PD)) -and (-not (Test-Path -LiteralPath $script:PF)) -and (-not (Test-Path -LiteralPath 'C:\KioscoCopias'))
  Write-Log ('  máquina limpia: ' + $limpia)
  return $limpia
}

# ---------------------------------------------------------------- servicios, permisos
function Get-ServicioInfo {
  param([string]$Nombre)
  $r = @{ Existe = $false; Estado = ''; Cuenta = ''; Qc = '' }
  $svc = Get-Service -Name $Nombre -ErrorAction SilentlyContinue
  if (-not $svc) { return $r }
  $r.Existe = $true
  $r.Estado = [string]$svc.Status
  $qc = Invoke-Cmd -Archivo 'sc.exe' -Argumentos @('qc', $Nombre)
  $r.Qc = $qc.Out
  $m = [regex]::Match($qc.Out, 'SERVICE_START_NAME\s*:\s*(.+)')
  if ($m.Success) { $r.Cuenta = $m.Groups[1].Value.Trim() }
  if (-not $r.Cuenta) { try { $r.Cuenta = [string](Get-CimInstance Win32_Service -Filter ("Name='" + $Nombre + "'")).StartName } catch { } }
  return $r
}

# ¿Usuarios (o Todos / Usuarios autenticados) tienen algún permiso de leer datos o listar en esta ruta?
function Get-LecturaDeUsuarios {
  param([string]$Ruta)
  $resultado = @{ Lee = $false; Sin = $false; Detalle = '' }
  try {
    $acl = Get-Acl -LiteralPath $Ruta
    $resultado.Sin = [bool]$acl.AreAccessRulesProtected
    foreach ($ace in $acl.Access) {
      if ($ace.AccessControlType -ne 'Allow') { continue }
      $sid = ''
      try { $sid = $ace.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { $sid = [string]$ace.IdentityReference }
      if ($sid -in @('S-1-5-32-545', 'S-1-1-0', 'S-1-5-11')) {
        if (([int]$ace.FileSystemRights -band 1) -ne 0) { $resultado.Lee = $true; $resultado.Detalle += ($ace.IdentityReference.Value + ':' + $ace.FileSystemRights + ' ') }
      }
    }
  } catch { $resultado.Detalle = $_.Exception.Message }
  return $resultado
}

function Get-SddlTarea {
  # Descriptor de seguridad por COM (Schedule.Service). Se prueban varios juegos de banderas y se anota qué devolvió.
  param([string]$Nombre)
  $script:UltimoSddlInfo = ''
  try {
    $svc = New-Object -ComObject Schedule.Service
    $svc.Connect()
    $t = $svc.GetFolder('\Kiosco').GetTask($Nombre)
    foreach ($f in @(0xF, 4, 0)) {
      try {
        $x = [string]$t.GetSecurityDescriptor($f)
        $script:UltimoSddlInfo += ('flags ' + $f + ' -> "' + $x + '"; ')
        if ($x) { return $x }
      } catch { $script:UltimoSddlInfo += ('flags ' + $f + ' fallo: ' + $_.Exception.Message + '; ') }
    }
  } catch { $script:UltimoSddlInfo = 'COM fallo: ' + $_.Exception.Message }
  return ''
}

# ---------------------------------------------------------------- API con sesión
function New-ApiClient {
  param([string]$Base)
  return @{ Base = $Base.TrimEnd('/'); Sesion = (New-Object Microsoft.PowerShell.Commands.WebRequestSession) }
}

# Devuelve @{ Status; Json; Text }. Nunca registra el cuerpo del pedido ni de la respuesta.
function Invoke-Api {
  param($Cliente, [string]$Metodo, [string]$Ruta, $Cuerpo = $null, [int]$TimeoutSec = 60)
  $uri = $Cliente.Base + $Ruta
  $p = @{ Uri = $uri; Method = $Metodo; UseBasicParsing = $true; TimeoutSec = $TimeoutSec; WebSession = $Cliente.Sesion }
  $h = @{}
  if ($Metodo -ne 'GET') {
    $h['X-Kiosco'] = '1'
    $h['Origin'] = $Cliente.Base
    if ($null -ne $Cuerpo) {
      $json = $Cuerpo | ConvertTo-Json -Depth 8 -Compress
      $p['Body'] = [Text.Encoding]::UTF8.GetBytes($json)
      $p['ContentType'] = 'application/json; charset=utf-8'
    }
  }
  $p['Headers'] = $h
  $status = 0; $text = ''
  try {
    $r = Invoke-WebRequest @p
    $status = [int]$r.StatusCode; $text = [string]$r.Content
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $status = [int]$resp.StatusCode
      try { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $text = $sr.ReadToEnd(); $sr.Dispose() } catch { }
    } else { $text = [string]$_.Exception.Message }
  }
  $json = $null
  try { if ($text) { $json = $text | ConvertFrom-Json } } catch { }
  return @{ Status = $status; Json = $json; Text = $text }
}

# Primer uso completo por la API (como lo haría el asistente). Devuelve @{ Pasos = [lista de texto]; Ok }.
# La clave privada pasa por memoria y nunca se escribe ni se registra.
function Invoke-PrimerUso {
  param($Cliente, [string]$Usuario, [string]$Clave)
  $pasos = New-Object Collections.ArrayList
  $ok = $true
  $st = Invoke-Api $Cliente 'GET' '/api/setup/status'
  [void]$pasos.Add('setup/status: ' + $st.Status + ' needsSetup=' + (Get-Prop $st.Json 'needsSetup' '?') + ' fromThisPc=' + (Get-Prop $st.Json 'fromThisPc' '?'))
  $kp = Invoke-Api $Cliente 'POST' '/api/setup/backup-key'
  $pub = [string](Get-Prop $kp.Json 'publicKey' '')
  $priv = [string](Get-Prop $kp.Json 'privateKey' '')
  $fmt = 'SIN el formato esperado'; if ($priv -like 'AGE-SECRET-KEY-PQ-1*') { $fmt = 'con el formato esperado' }
  [void]$pasos.Add('backup-key: ' + $kp.Status + ' (clave publica ' + $pub.Length + ' caracteres, clave privada ' + $fmt + ')')
  Add-SecretoCI $priv
  if ($kp.Status -ne 200 -or $pub -eq '') { $ok = $false }
  $body = @{
    storeName = 'Kiosco de prueba CI'
    owner = @{ username = $Usuario; fullName = ('Due' + [char]0xF1 + 'o de prueba'); password = $Clave }
    backupDir = $null; backupExtraDir = $null; recipient = $pub
  }
  $c = Invoke-Api $Cliente 'POST' '/api/setup/complete' $body
  [void]$pasos.Add('complete: ' + $c.Status)
  if ($c.Status -ne 201) { $ok = $false; [void]$pasos.Add('complete respondio: ' + (Get-Prop $c.Json 'code' '(sin codigo)')) }
  $priv = $null; $kp = $null
  $me = Invoke-Api $Cliente 'GET' '/api/auth/me'
  $rol = [string](Get-Prop (Get-Prop $me.Json 'user' $null) 'role' '')
  [void]$pasos.Add('auth/me con la sesion del asistente: ' + $me.Status + ' rol ' + $rol)
  if ($me.Status -ne 200 -or $rol -ne 'OWNER') { $ok = $false }
  return @{ Ok = $ok; Pasos = $pasos; Status = $c.Status }
}

function Invoke-Login {
  param($Cliente, [string]$Usuario, [string]$Clave)
  return (Invoke-Api $Cliente 'POST' '/api/auth/login' @{ username = $Usuario; password = $Clave })
}

# Crea un producto y (si puede) una venta con la sesión del dueño. Devuelve @{ ProductoId; Nombre; VentaId; Notas }.
function New-DatosDePrueba {
  param($Cliente, [string]$Nombre)
  $res = @{ ProductoId = 0; Nombre = $Nombre; VentaId = 0; Notas = @() }
  $cat = Invoke-Api $Cliente 'GET' '/api/categories'
  $sub = 0
  foreach ($c in @(Get-Prop $cat.Json 'items' @())) {
    foreach ($s in @(Get-Prop $c 'subcategories' @())) { if (-not $sub -and (Get-Prop $s 'isActive' $true)) { $sub = [int]$s.id } }
  }
  if (-not $sub) { $res.Notas += ('no hay subcategorias (categories ' + $cat.Status + ')'); return $res }
  $prod = Invoke-Api $Cliente 'POST' '/api/products' @{ name = $Nombre; saleUnit = 'UNIT'; subcategoryId = $sub; netCostPrice = '800'; salePrice = '1500'; initialStock = '10' }
  if ($prod.Status -ne 201 -and $prod.Status -ne 200) { $res.Notas += ('crear producto: ' + $prod.Status + ' ' + (Get-Prop $prod.Json 'code' '')); return $res }
  $res.ProductoId = [int](Get-Prop $prod.Json 'id' (Get-Prop (Get-Prop $prod.Json 'product' $null) 'id' 0))
  if (-not $res.ProductoId) { $res.Notas += 'el producto se creo pero no se pudo leer su id'; return $res }
  $pm = Invoke-Api $Cliente 'GET' '/api/payment-methods'
  $efectivo = 0
  foreach ($m in @(Get-Prop $pm.Json 'items' @())) { if ($m.kind -eq 'CASH' -and -not $efectivo) { $efectivo = [int]$m.id } }
  $caja = Invoke-Api $Cliente 'GET' '/api/cash-sessions/current'
  $abierta = Get-Prop $caja.Json 'session' (Get-Prop $caja.Json 'cashSession' $null)
  if (-not $abierta) {
    $o = Invoke-Api $Cliente 'POST' '/api/cash-sessions' @{ shift = 'MORNING'; openingCash = '1000' }
    if ($o.Status -ne 201 -and $o.Status -ne 200) { $res.Notas += ('abrir caja: ' + $o.Status + ' ' + (Get-Prop $o.Json 'code' '')); return $res }
  }
  if (-not $efectivo) { $res.Notas += 'no se encontro el medio de pago en efectivo'; return $res }
  $venta = Invoke-Api $Cliente 'POST' '/api/sales' @{
    clientRequestId = ([Guid]::NewGuid().ToString()); items = @(@{ productId = $res.ProductoId; quantity = '1' })
    payments = @(@{ paymentMethodId = $efectivo; amount = '1500' }); cashTendered = '2000'; expectedTotal = '1500'
  }
  if ($venta.Status -ne 201 -and $venta.Status -ne 200) { $res.Notas += ('cobrar venta: ' + $venta.Status + ' ' + (Get-Prop $venta.Json 'code' '')); return $res }
  $res.VentaId = 1
  return $res
}

function Get-CantidadVentas {
  param($Cliente)
  $r = Invoke-Api $Cliente 'GET' '/api/sales?pageSize=1'
  if ($r.Status -ne 200) { return -1 }
  return [int](Get-Prop $r.Json 'total' -1)
}

function Test-ProductoExiste {
  param($Cliente, [string]$Nombre)
  $r = Invoke-Api $Cliente 'GET' ('/api/products?search=' + [Uri]::EscapeDataString($Nombre))
  if ($r.Status -ne 200) { return $false }
  foreach ($p in @(Get-Prop $r.Json 'items' @())) { if ([string]$p.name -eq $Nombre) { return $true } }
  return $false
}

# ---------------------------------------------------------------- usuarios de Windows de prueba y tareas "como ese usuario"
function New-UsuarioLocal {
  param([string]$Nombre, [switch]$Administrador)
  $clave = New-ClaveAzar
  Add-SecretoCI $clave
  Remove-LocalUser -Name $Nombre -ErrorAction SilentlyContinue
  $sec = ConvertTo-SecureString $clave -AsPlainText -Force
  New-LocalUser -Name $Nombre -Password $sec -PasswordNeverExpires -AccountNeverExpires -Description 'Prueba del instalador de Kiosco' | Out-Null
  $grupoUsuarios = (Get-LocalGroup -SID 'S-1-5-32-545').Name
  Add-LocalGroupMember -Group $grupoUsuarios -Member $Nombre -ErrorAction SilentlyContinue
  if ($Administrador) {
    $grupoAdmin = (Get-LocalGroup -SID 'S-1-5-32-544').Name
    Add-LocalGroupMember -Group $grupoAdmin -Member $Nombre
  }
  return @{ Nombre = $Nombre; Clave = $clave; Admin = [bool]$Administrador }
}

function Remove-UsuarioLocal {
  param($Usuario)
  if ($null -eq $Usuario) { return }
  try { Remove-LocalUser -Name $Usuario.Nombre -ErrorAction SilentlyContinue } catch { }
}

# Corre un texto de PowerShell como ese usuario (tarea programada con su contraseña, perfil cargado).
# Dentro del texto se puede usar: Salida 'algo' (deja líneas que se devuelven al terminar). $null = no terminó.
$script:UltimoAsUser = ''
$script:UltimoSddlInfo = ''
function Invoke-AsUser {
  param($Usuario, [string]$Texto, [switch]$Elevado, [int]$TimeoutSec = 900)
  Initialize-CiDir
  $id = [Guid]::NewGuid().ToString('N').Substring(0, 8)
  $ps1 = Join-Path $script:CiDir ('u-' + $id + '.ps1')
  $out = Join-Path $script:CiDir ('kiosco-ci-' + $id + '.out')
  $fin = $out + '.fin'
  $cabeza = '$ErrorActionPreference = ''Continue''' + "`r`n" +
    '$SalidaArchivo = ''' + $out + '''' + "`r`n" +
    'function Salida($t) { [IO.File]::AppendAllText($SalidaArchivo, [string]$t + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false))) }' + "`r`n" +
    'try {' + "`r`n"
  $pie = "`r`n" + '} catch { Salida (''ERROR: '' + $_.Exception.Message) }' + "`r`n" + '[IO.File]::WriteAllText(''' + $fin + ''', ''fin'')' + "`r`n"
  [IO.File]::WriteAllText($ps1, $cabeza + $Texto + $pie, (New-Object Text.UTF8Encoding($true)))
  $nombreTarea = 'kiosco-ci-' + $id
  $nivel = 'Limited'; if ($Elevado) { $nivel = 'Highest' }
  try {
    $act = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Argument ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $ps1 + '"')
    $cuenta = $env:COMPUTERNAME + '\' + $Usuario.Nombre
    $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes ([math]::Ceiling($TimeoutSec / 60) + 1))
    Register-ScheduledTask -TaskName $nombreTarea -Action $act -User $cuenta -Password $Usuario.Clave -RunLevel $nivel -Settings $set -Force | Out-Null
    Start-ScheduledTask -TaskName $nombreTarea
    $listo = Wait-Until -TimeoutSec $TimeoutSec -CadaMs 1000 -Condicion { Test-Path -LiteralPath $fin }
    if (-not $listo) {
      # Diagnóstico de la tarea y, como plan B, otro inicio de sesión (Start-Process -Credential).
      $diag = ''
      try { $inf = Get-ScheduledTaskInfo -TaskName $nombreTarea; $diag = 'LastTaskResult=' + $inf.LastTaskResult + ' estado=' + (Get-ScheduledTask -TaskName $nombreTarea).State + ' ultimaEjecucion=' + $inf.LastRunTime } catch { $diag = 'sin datos de la tarea: ' + $_.Exception.Message }
      try { Stop-ScheduledTask -TaskName $nombreTarea } catch { }
      $script:UltimoAsUser = 'la tarea programada no termino (' + $diag + ')'
      Write-Log ('  Invoke-AsUser: ' + $script:UltimoAsUser + '; se prueba con Start-Process -Credential')
      try {
        $cred = New-Object Management.Automation.PSCredential($cuenta, (ConvertTo-SecureString $Usuario.Clave -AsPlainText -Force))
        $pp = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $ps1 + '"') -Credential $cred -WorkingDirectory $script:CiDir -LoadUserProfile -WindowStyle Hidden -PassThru
        $listo2 = Wait-Until -TimeoutSec ([math]::Min(90, $TimeoutSec)) -CadaMs 1000 -Condicion { Test-Path -LiteralPath $fin }
        if ($listo2) { $listo = $true; $script:UltimoAsUser = '' } else { try { $pp.Kill() } catch { }; $script:UltimoAsUser += ' | Start-Process -Credential tampoco termino' }
      } catch { $script:UltimoAsUser += ' | Start-Process -Credential fallo: ' + $_.Exception.Message }
    }
    $texto = ''
    if (Test-Path -LiteralPath $out) { $texto = [IO.File]::ReadAllText($out, [Text.Encoding]::UTF8) }
    if (-not $listo) { return $null }
    return $texto
  } finally {
    Unregister-ScheduledTask -TaskName $nombreTarea -Confirm:$false -ErrorAction SilentlyContinue
  }
}

# ---------------------------------------------------------------- Edge y lanzador
function Get-EdgePath {
  foreach ($k in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe')) {
    try { $v = (Get-ItemProperty -LiteralPath $k -ErrorAction Stop).'(default)'; if ($v -and (Test-Path -LiteralPath $v)) { return $v } } catch { }
  }
  foreach ($r in @(${env:ProgramFiles(x86)}, $env:ProgramFiles)) {
    if (-not $r) { continue }
    $p = Join-Path $r 'Microsoft\Edge\Application\msedge.exe'
    if (Test-Path -LiteralPath $p) { return $p }
  }
  return ''
}

function Save-CapturaEdgeHeadless {
  # msedge --headless --screenshot (1366x900). Devuelve la ruta o $null.
  param([string]$Url, [string]$Nombre)
  $edge = Get-EdgePath
  if (-not $edge) { Add-Nota 'No se encontro Microsoft Edge: no se pudieron sacar capturas con Edge.'; return $null }
  New-Item -ItemType Directory -Force -Path $script:Cfg.Capturas | Out-Null
  $ruta = Join-Path $script:Cfg.Capturas (($Nombre -replace '[^A-Za-z0-9._-]+', '-') + '.png')
  $perfil = Join-Path $script:CiDir ('edge-' + [Guid]::NewGuid().ToString('N').Substring(0, 6))
  $a = ('--headless=new --disable-gpu --no-sandbox --no-first-run --no-default-browser-check --hide-scrollbars --user-data-dir="{0}" --virtual-time-budget=10000 --window-size=1366,900 --screenshot="{1}" {2}' -f $perfil, $ruta, $Url)
  $r = Start-Esperar -Archivo $edge -Argumentos $a -TimeoutSec 90
  Stop-ProcesosPorLinea -Texto $perfil -Nombre 'msedge.exe'
  if (Test-Path -LiteralPath $ruta) { if ($script:Esc) { $script:Esc.Capturas++ }; Write-Log ('  captura (Edge headless): ' + (Split-Path -Leaf $ruta)); return $ruta }
  Add-Nota ('Edge headless no dejo la captura ' + $Nombre + ' (codigo ' + $r.Code + ').')
  return $null
}

function Save-CapturaLanzador {
  # Kiosco.exe --captura=<pantalla> --salida=<png>: dibuja la pantalla del lanzador sin necesitar nada abierto.
  param([string]$Pantalla, [string]$Prefijo)
  $exe = Join-Path $script:PF 'launcher\Kiosco.exe'
  New-Item -ItemType Directory -Force -Path $script:Cfg.Capturas | Out-Null
  $ruta = Join-Path $script:Cfg.Capturas ($Prefijo + '-lanzador-' + $Pantalla + '.png')
  if (-not (Test-Path -LiteralPath $exe)) { return $false }
  $r = Start-Esperar -Archivo $exe -Argumentos ('--captura=' + $Pantalla + ' --salida="' + $ruta + '"') -TimeoutSec 60
  $ok = Test-Path -LiteralPath $ruta
  if ($ok -and $script:Esc) { $script:Esc.Capturas++ }
  $txt = 'ok'; if (-not $ok) { $txt = 'sin archivo (codigo ' + $r.Code + ')' }
  Write-Log ('  lanzador --captura=' + $Pantalla + ': ' + $txt)
  return $ok
}

# Garantiza que haya una instalación andando (si un escenario anterior no la dejó). Devuelve el puerto.
function Confirm-Instalado {
  $port = Get-ApiPort
  if ($port -gt 0 -and (Test-Health -Port $port)) { return $port }
  if (Test-InstaladoEnDisco) {
    Add-Nota 'La instalacion estaba parada; se intenta levantar los servicios.'
    foreach ($s in @('kiosco-db', 'kiosco-api')) { try { Start-Service -Name $s -ErrorAction Stop } catch { } }
    if (Wait-Until -TimeoutSec 90 -Condicion { Test-Health -Port (Get-ApiPort) }) { return (Get-ApiPort) }
  }
  Add-Nota 'No habia una instalacion andando: se instalo en silencio para poder seguir con este escenario.'
  $exe = $script:Ctx.Setup
  if ((Test-Path -LiteralPath (Join-Path $script:EstadoDir 'instalacion.json')) -and $script:Ctx.SetupNueva) {
    $v = [string](Get-Prop (Get-Instalacion) 'version' '')
    if ($v -and $v -eq (Get-VersionExe $script:Ctx.SetupNueva)) { $exe = $script:Ctx.SetupNueva }
  }
  [void](Install-Silencioso -Exe $exe -RunId ('auto' + (Get-Random -Maximum 9999)) -TimeoutMin 12)
  $port = Get-ApiPort
  if ($port -gt 0 -and (Test-Health -Port $port)) { return $port }
  Stop-NoSePudo 'No hay una instalacion que funcione para probar este escenario (la instalacion en silencio tampoco anduvo).'
}

# Garantiza que el dueño de prueba exista y haya una sesión de dueño. Devuelve el cliente de la API.
function Confirm-Dueno {
  param([int]$Port)
  $base = 'http://127.0.0.1:' + $Port
  if ($script:Ctx.Real -and $script:Ctx.Real.Base -eq $base -and $script:Ctx.Owner) {
    $me = Invoke-Api $script:Ctx.Real 'GET' '/api/auth/me'
    if ($me.Status -eq 200) { return $script:Ctx.Real }
  }
  $cli = New-ApiClient $base
  if ($script:Ctx.Owner) {
    $l = Invoke-Login -Cliente $cli -Usuario $script:Ctx.Owner.Usuario -Clave $script:Ctx.Owner.Clave
    if ($l.Status -eq 200) { $script:Ctx.Real = $cli; return $cli }
  }
  $st = Get-SetupStatus -Port $Port
  if ($st -and (Get-Prop $st 'needsSetup' $false)) {
    $clave = New-ClaveAzar; Add-SecretoCI $clave
    $script:Ctx.Owner = @{ Usuario = 'dueno'; Clave = $clave }
    $r = Invoke-PrimerUso -Cliente $cli -Usuario 'dueno' -Clave $clave
    if ($r.Ok) { $script:Ctx.Real = $cli; Add-Nota 'El dueño de prueba se creo en este escenario (el primer uso por la API no lo habia dejado).'; return $cli }
  }
  Stop-NoSePudo 'No hay un dueño con el que entrar a la API para probar este escenario.'
}
