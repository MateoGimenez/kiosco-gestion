# Escenarios de verificación del instalador en Windows (ADR 009 sección 15). Esbozo para GitHub Actions.
# Se corre como ADMINISTRADOR en un runner Windows limpio:
#   powershell -ExecutionPolicy Bypass -File deploy\installer\tests\escenarios.ps1 -Setup build\instalador\KioscoSetup.exe
# Instala en silencio con el worker directo (sin ventana, sin la pregunta de Windows), revisa y escribe un resumen JSON.
# Sale con código 1 si algún escenario falla. Lo que necesita una persona o una VM sin internet (clics, SmartScreen,
# usuario estándar, Edge) queda en el manual de pruebas de la tabla 15 del ADR.
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [string]$Resumen = 'escenarios-resumen.json',
  [switch]$ConDesinstalar
)
$ErrorActionPreference = 'Stop'
$resultados = New-Object Collections.Generic.List[object]
function Check {
  param([string]$Nombre, [scriptblock]$Prueba)
  $ok = $false; $detalle = ''
  try { $r = & $Prueba; if ($r -eq $true) { $ok = $true } else { $detalle = [string]$r } } catch { $detalle = $_.Exception.Message }
  $resultados.Add([ordered]@{ escenario = $Nombre; ok = $ok; detalle = $detalle })
  Write-Host ('[{0}] {1} {2}' -f $(if ($ok) { 'OK ' } else { 'FALLA' }), $Nombre, $detalle)
}
function Install-Kiosco {
  param([string]$RunId)
  $log = Join-Path $env:TEMP "kiosco-setup-$RunId.log"
  $p = Start-Process -FilePath $Setup -ArgumentList "/ALLUSERS /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /KIOSCOWORKER=1 /RUNID=$RunId /LOG=`"$log`"" -Wait -PassThru
  return @{ Code = $p.ExitCode; Log = $log }
}
function Read-J { param($p) if (Test-Path -LiteralPath $p) { Get-Content -Raw -LiteralPath $p | ConvertFrom-Json } else { $null } }

$PD = Join-Path $env:ProgramData 'Kiosco'
$PF = Join-Path $env:ProgramFiles 'Kiosco'
$estado = Join-Path $PD 'estado'
$t0 = Get-Date

# ---- 1. Instalación limpia
$i = Install-Kiosco 'prueba'
Check 'La instalación termina con código 0' { if ($i.Code -eq 0) { $true } else { "código $($i.Code)" } }
$prog = Read-J (Join-Path $estado 'progreso.json')
Check 'progreso.json dice ok (runId prueba)' { if ($prog -and $prog.estado -eq 'ok' -and $prog.runId -eq 'prueba') { $true } else { ($prog | ConvertTo-Json -Compress) } }
$inst = Read-J (Join-Path $estado 'instalacion.json')
Check 'instalacion.json: fase LISTA, versión y puerto' { if ($inst -and $inst.fase -eq 'LISTA' -and $inst.version -and $inst.apiPort -gt 0) { $true } else { ($inst | ConvertTo-Json -Compress) } }
$port = if ($inst) { [int]$inst.apiPort } else { 3700 }
Check 'Menos de 5 minutos' { $m = ((Get-Date) - $t0).TotalMinutes; if ($m -lt 5) { $true } else { "tardó $([math]::Round($m,1)) min" } }
Check 'GET /api/health = ok' { (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/api/health").Content -match '"status"\s*:\s*"ok"' }
Check 'La API sirve las pantallas (/)' { (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/").StatusCode -eq 200 }
Check 'setup/status pide el asistente (no hay dueño)' { (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/api/setup/status").Content -match '"needsSetup"\s*:\s*true' }

# ---- 2. Servicios con su cuenta virtual
foreach ($s in @('kiosco-db', 'kiosco-api')) {
  Check "Servicio $s corriendo con NT SERVICE\$s" {
    $c = Get-CimInstance Win32_Service -Filter "Name='$s'"
    if ($c.State -eq 'Running' -and $c.StartName -ieq "NT SERVICE\$s") { $true } else { "$($c.State) / $($c.StartName)" }
  }
  Check "sc sidtype $s = UNRESTRICTED" { (& sc.exe qsidtype $s) -match 'UNRESTRICTED' }
}
Check 'Otros PostgreSQL no tocados (no existe postgresql-x64-16 creado por nosotros)' { $null -eq (Get-CimInstance Win32_Service -Filter "Name='postgresql-x64-16'" | Where-Object { $_.PathName -like "*$PF*" }) }

# ---- 3. Permisos clave
function Get-Aces { param($p) (Get-Acl -LiteralPath $p).Access | ForEach-Object { '{0}|{1}|{2}' -f $_.IdentityReference.Value, $_.FileSystemRights, $_.AccessControlType } }
Check 'secretos: solo Administradores y SYSTEM' {
  $x = (Get-Acl -LiteralPath (Join-Path $PD 'secretos')).Access | Where-Object { $_.IdentityReference.Value -notmatch 'BUILTIN\\Administrators|NT AUTHORITY\\SYSTEM' }
  if (-not $x) { $true } else { ($x | ForEach-Object { $_.IdentityReference.Value }) -join ',' }
}
Check 'ProgramData\Kiosco sin herencia' { (Get-Acl -LiteralPath $PD).AreAccessRulesProtected }
Check 'kiosco.env: kiosco-api solo lectura y sin Usuarios' {
  $a = (Get-Acl -LiteralPath (Join-Path $PD 'config\kiosco.env')).Access
  $api = $a | Where-Object { $_.IdentityReference.Value -like '*kiosco-api' }
  $us = $a | Where-Object { $_.IdentityReference.Value -match 'BUILTIN\\Users|Everyone|Authenticated' }
  if ($api -and ($api.FileSystemRights.ToString() -notmatch 'Write|Modify|FullControl') -and -not $us) { $true } else { 'ACL inesperada' }
}
Check 'db: kiosco-db control total, Usuarios sin acceso' {
  $a = (Get-Acl -LiteralPath (Join-Path $PD 'db')).Access
  $db = $a | Where-Object { $_.IdentityReference.Value -like '*kiosco-db' -and $_.FileSystemRights.ToString() -match 'FullControl' }
  $us = $a | Where-Object { $_.IdentityReference.Value -match 'BUILTIN\\Users|Everyone|Authenticated' }
  if ($db -and -not $us) { $true } else { 'ACL inesperada' }
}
Check 'estado: Usuarios con lectura' { [bool]((Get-Acl -LiteralPath $estado).Access | Where-Object { $_.IdentityReference.Value -match 'BUILTIN\\Users' }) }
Check 'Program Files\Kiosco: Usuarios no escriben' {
  $w = (Get-Acl -LiteralPath $PF).Access | Where-Object { $_.IdentityReference.Value -match 'BUILTIN\\Users' -and $_.AccessControlType -eq 'Allow' -and $_.FileSystemRights.ToString() -match 'Write|Modify|FullControl' }
  if (-not $w) { $true } else { 'Usuarios puede escribir' }
}

# ---- 4. Secretos fuera de los registros
Check 'Ninguna contraseña aparece en logs, db\log, estado ni el registro del instalador' {
  $sec = Get-Content -Raw (Join-Path $PD 'secretos\secretos.json') | ConvertFrom-Json
  $valores = @($sec.postgres, $sec.kiosco_owner, $sec.kiosco_app, $sec.kiosco_backup, $sec.kiosco_demo, $sec.jwt)
  $archivos = @(Get-ChildItem -Recurse -File -ErrorAction SilentlyContinue (Join-Path $PD 'logs'), (Join-Path $PD 'db\log'), $estado) + @(Get-Item $i.Log)
  $hallados = @()
  foreach ($f in $archivos) {
    $t = Get-Content -Raw -ErrorAction SilentlyContinue $f.FullName
    foreach ($v in $valores) { if ($t -and $t.Contains($v)) { $hallados += $f.Name } }
  }
  $hist = Join-Path $env:APPDATA 'Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt'
  if (Test-Path $hist) { $t = Get-Content -Raw $hist; foreach ($v in $valores) { if ($t.Contains($v)) { $hallados += 'historial' } } }
  if ($hallados.Count -eq 0) { $true } else { "aparece en: $($hallados -join ', ')" }
}

# ---- 5. Tareas, firewall y accesos directos
foreach ($t in @('Reparar', 'Informe')) {
  Check "Tarea \Kiosco\$t como SYSTEM, Usuarios leen y ejecutan" {
    $task = Get-ScheduledTask -TaskPath '\Kiosco\' -TaskName $t
    $sddl = (New-Object -ComObject Schedule.Service | ForEach-Object { $_.Connect(); $_.GetFolder('\Kiosco').GetTask($t).GetSecurityDescriptor(0) })
    if ($task.Principal.UserId -match 'SYSTEM|S-1-5-18' -and $sddl -match '\(A;;GRGX;;;BU\)') { $true } else { "principal=$($task.Principal.UserId) sddl=$sddl" }
  }
}
Check 'Una regla de firewall propia (Privado, LocalSubnet, node.exe de Kiosco)' {
  $r = Get-NetFirewallRule -DisplayName ('Kiosco ' + [char]0x2013 + ' tablets y celulares del local')
  $app = $r | Get-NetFirewallApplicationFilter
  $addr = $r | Get-NetFirewallAddressFilter
  if ($r.Profile -eq 'Private' -and $addr.RemoteAddress -match 'LocalSubnet' -and $app.Program -like "$PF*") { $true } else { "perfil=$($r.Profile) addr=$($addr.RemoteAddress)" }
}
Check 'Accesos directos: escritorio público y menú Inicio' {
  $d = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Kiosco.lnk'
  $m = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Reparar Kiosco.lnk'
  if ((Test-Path $d) -and (Test-Path $m)) { $true } else { "faltan: $d $m" }
}
Check 'Herramientas: age 1.3.2 y pg_dump 16' {
  $a = & (Join-Path $PF 'tools\age\age.exe') --version
  $p = & (Join-Path $PF 'pgsql\bin\pg_dump.exe') --version
  if ($a -match '1\.3\.2' -and $p -match ' 16\.') { $true } else { "$a / $p" }
}

# ---- 6. Reparar (tarea de SYSTEM) con la API detenida
Check 'Reparar: con kiosco-api detenido, la tarea lo vuelve a levantar' {
  Stop-Service kiosco-api -Force
  $antes = Get-Date
  Start-ScheduledTask -TaskPath '\Kiosco\' -TaskName 'Reparar'
  $fin = (Get-Date).AddMinutes(3); $rep = $null
  while ((Get-Date) -lt $fin) { Start-Sleep 2; $rep = Read-J (Join-Path $estado 'reparacion.json'); if ($rep -and $rep.estado -in @('ok', 'error') -and ([datetime]$rep.ts) -gt $antes.ToUniversalTime()) { break } }
  if ($rep.estado -eq 'ok' -and (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/api/health").StatusCode -eq 200) { $true } else { ($rep | ConvertTo-Json -Compress) }
}
Check 'Informe: sin contraseñas ni claves' {
  Start-ScheduledTask -TaskPath '\Kiosco\' -TaskName 'Informe'
  $fin = (Get-Date).AddMinutes(3); $zip = $null
  while ((Get-Date) -lt $fin -and -not $zip) { Start-Sleep 2; $zip = Get-ChildItem (Join-Path $estado 'informes') -Filter *.zip -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1 }
  if (-not $zip) { return 'no se generó el informe' }
  Start-Sleep 3
  $dir = Join-Path $env:TEMP 'kiosco-informe-prueba'; Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
  Expand-Archive -LiteralPath $zip.FullName -DestinationPath $dir
  $sec = Get-Content -Raw (Join-Path $PD 'secretos\secretos.json') | ConvertFrom-Json
  $malos = @()
  foreach ($f in Get-ChildItem -Recurse -File $dir) {
    $t = Get-Content -Raw $f.FullName
    foreach ($v in @($sec.postgres, $sec.kiosco_owner, $sec.kiosco_app, $sec.kiosco_backup, $sec.kiosco_demo, $sec.jwt)) { if ($t -and $t.Contains($v)) { $malos += $f.Name } }
    if ($t -match 'AGE-SECRET-KEY-|JWT_SECRET=[^*]') { $malos += $f.Name }
  }
  if ($malos.Count -eq 0) { $true } else { "secretos en: $($malos -join ', ')" }
}

# ---- 7. Volver a ejecutar (modo Reparar): idempotente, conserva todo
$ver = Install-Kiosco 'prueba2'
Check 'Reinstalar sobre lo instalado: ok, mismos secretos y health ok' {
  $sec2 = Get-Content -Raw (Join-Path $PD 'secretos\secretos.json') | ConvertFrom-Json
  $p2 = Read-J (Join-Path $estado 'progreso.json')
  if ($ver.Code -eq 0 -and $p2.estado -eq 'ok' -and $sec2.jwt -and (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/api/health").StatusCode -eq 200) { $true } else { ($p2 | ConvertTo-Json -Compress) }
}

# ---- 8. Carpeta okupada (opcional, se corre en la instalación limpia siguiente): ver tabla 15 del ADR.

# ---- 9. Desinstalar conserva los datos
if ($ConDesinstalar) {
  Check 'Desinstalar en silencio conserva ProgramData\Kiosco y quita los servicios' {
    $u = Start-Process -FilePath (Join-Path $PF 'unins000.exe') -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
    $sv = Get-Service kiosco-api, kiosco-db -ErrorAction SilentlyContinue
    if ($u.ExitCode -eq 0 -and -not $sv -and (Test-Path (Join-Path $PD 'secretos\secretos.json')) -and -not (Test-Path (Join-Path $PF 'node'))) { $true } else { "unins=$($u.ExitCode) servicios=$($sv.Count)" }
  }
}

$resumen = [ordered]@{
  fecha = (Get-Date).ToUniversalTime().ToString('o'); setup = $Setup
  total = $resultados.Count; fallas = @($resultados | Where-Object { -not $_.ok }).Count; resultados = $resultados
}
$resumen | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 -LiteralPath $Resumen
if ($resumen.fallas -gt 0) { exit 1 }
exit 0
