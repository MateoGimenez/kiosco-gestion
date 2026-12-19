# Funciones compartidas del instalador de Kiosco (ADR 009). Compatible con Windows PowerShell 5.1.
# Se carga con ". comun.ps1" desde install.ps1, reparar.ps1, informe.ps1, desinstalar.ps1 y kiosco-admin.ps1.
# Regla de oro: acá no se escribe NINGUNA contraseña, clave ni secreto en logs, argumentos ni pantalla.
Set-StrictMode -Version Latest

# ---------------------------------------------------------------- constantes
$script:Sys32 = Join-Path $env:SystemRoot 'System32'
$script:SidAdmin  = '*S-1-5-32-544'   # Administradores
$script:SidSystem = '*S-1-5-18'       # SYSTEM
$script:SidUsers  = '*S-1-5-32-545'   # Usuarios
$script:EnDash = [string][char]0x2013
$script:NombreBaseServicio = 'Kiosco ' + $script:EnDash + ' Base de datos'
$script:NombreApiServicio  = 'Kiosco ' + $script:EnDash + ' Sistema de gesti' + [char]0xF3 + 'n'
$script:NombreFirewall = 'Kiosco ' + $script:EnDash + ' tablets y celulares del local'
# Program Files de 64 bits aunque el proceso que llama sea de 32 bits (WOW64).
$script:ProgFiles = $env:ProgramW6432
if (-not $script:ProgFiles) { $script:ProgFiles = $env:ProgramFiles }
$script:UninstallKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{6F1C2D7A-8B3E-4C59-9A1D-0E2F4B6C8D10}_is1'

function Get-KioscoPaths {
  param([string]$InstallDir = '')
  if ($InstallDir -eq '') {
    # Los scripts viven en <InstallDir>\scripts
    $InstallDir = Split-Path -Parent $PSScriptRoot
    if (-not (Test-Path -LiteralPath (Join-Path $InstallDir 'node'))) { $InstallDir = Join-Path $script:ProgFiles 'Kiosco' }
  }
  $pd = Join-Path $env:ProgramData 'Kiosco'
  $p = [ordered]@{
    Install = $InstallDir
    App = Join-Path $InstallDir 'app'
    Api = Join-Path $InstallDir 'app\apps\api'
    Cli = Join-Path $InstallDir 'app\apps\api\dist\cli'
    Node = Join-Path $InstallDir 'node\node.exe'
    PgBin = Join-Path $InstallDir 'pgsql\bin'
    Winsw = Join-Path $InstallDir 'tools\winsw'
    AgeDir = Join-Path $InstallDir 'tools\age'
    Launcher = Join-Path $InstallDir 'launcher\Kiosco.exe'
    Scripts = Join-Path $InstallDir 'scripts'
    Data = $pd
    Db = Join-Path $pd 'db'
    Config = Join-Path $pd 'config'
    EnvFile = Join-Path $pd 'config\kiosco.env'
    Secretos = Join-Path $pd 'secretos'
    SecretosJson = Join-Path $pd 'secretos\secretos.json'
    Uploads = Join-Path $pd 'uploads'
    BackupTmp = Join-Path $pd 'backup-tmp'
    Restaurar = Join-Path $pd 'restaurar'
    Logs = Join-Path $pd 'logs'
    DemoUploads = Join-Path $pd 'demo\uploads'
    Actualizacion = Join-Path $pd 'actualizacion'
    Anterior = Join-Path $pd 'actualizacion\anterior'
    Estado = Join-Path $pd 'estado'
    Informes = Join-Path $pd 'estado\informes'
    Copias = 'C:\KioscoCopias'
  }
  return $p
}

function Test-IsAdmin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  return (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# ---------------------------------------------------------------- errores con código
# Las funciones lanzan "KIOSCO_ERR|CODIGO|extra"; el que las llama lo convierte con Get-KioscoErrorInfo.
function Stop-Kiosco {
  param([string]$Codigo, [string]$Extra = '', [string]$Motivo = '')
  # Diagnóstico: motivo concreto (qué chequeo o carpeta; sin secretos) a la salida estándar y a motivo.txt junto al script.
  $cs = Get-PSCallStack
  $donde = ''
  if ($cs.Count -gt 1) { $donde = ' [{0}:{1}]' -f (Split-Path -Leaf ([string]$cs[1].ScriptName)), $cs[1].ScriptLineNumber }
  $m = "$Codigo $Motivo$donde".Trim()
  Write-Output "MOTIVO: $m"
  try { [IO.File]::AppendAllText((Join-Path $PSScriptRoot 'motivo.txt'), $m + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false))) } catch { }
  throw "KIOSCO_ERR|$Codigo|$Extra"
}

function Get-KioscoErrorInfo {
  param($ErrorRecord, [string]$CodigoPorDefecto)
  $msg = ''
  if ($ErrorRecord -is [System.Management.Automation.ErrorRecord]) { $msg = [string]$ErrorRecord.Exception.Message } else { $msg = [string]$ErrorRecord }
  if ($msg -match '^KIOSCO_ERR\|([A-Z_]+)\|(.*)$') { return @{ Codigo = $Matches[1]; Extra = $Matches[2]; Detalle = '' } }
  return @{ Codigo = $CodigoPorDefecto; Extra = ''; Detalle = $msg }
}

# Textos de ADR 009 sección 14, partidos en: qué pasó / si los datos están a salvo / qué hacer.
function Get-KioscoErrorTexts {
  param([string]$Codigo, [string]$Extra = '')
  $t = @{
    UAC_DENIED = @('Windows no dio permiso para instalar.', 'No se cambi' + [char]0xF3 + ' nada en tu PC.', 'Toc' + [char]0xE1 + ' Reintentar y, cuando Windows pregunte, toc' + [char]0xE1 + ' S' + [char]0xED + '.')
    WINDOWS_UNSUPPORTED = @('Kiosco necesita Windows 10 (versi' + [char]0xF3 + 'n 1809 o m' + [char]0xE1 + 's nueva) u 11, de 64 bits.', 'No se cambi' + [char]0xF3 + ' nada en tu PC.', 'Us' + [char]0xE1 + ' otra PC.')
    DISK_SPACE = @("Falta espacio en el disco C: (hacen falta $Extra GB libres).", 'No se cambi' + [char]0xF3 + ' nada.', 'Liber' + [char]0xE1 + ' espacio y toc' + [char]0xE1 + ' Reintentar.')
    MANUAL_INSTALL_FOUND = @('Esta PC tiene una instalaci' + [char]0xF3 + 'n de Kiosco hecha a mano. Para cuidar esos datos, el instalador no sigue.', 'No cambi' + [char]0xF3 + ' nada.', 'Llam' + [char]0xE1 + ' a soporte.')
    FOLDER_NOT_SAFE = @('Encontramos una carpeta de Kiosco que no cre' + [char]0xF3 + ' este instalador. Por seguridad no seguimos.', 'No se cambi' + [char]0xF3 + ' nada.', 'Llam' + [char]0xE1 + ' a soporte.')
    NO_FREE_PORT = @('Otro programa est' + [char]0xE1 + ' usando lo que Kiosco necesita para atender.', 'Tus datos no se tocaron.', 'Cerr' + [char]0xE1 + ' los dem' + [char]0xE1 + 's programas y toc' + [char]0xE1 + ' Reintentar.')
    DB_INIT_FAILED = @('No pudimos preparar la base de datos.', 'Todav' + [char]0xED + 'a no hab' + [char]0xED + 'a datos tuyos.', 'Toc' + [char]0xE1 + ' Reintentar; si vuelve a pasar, guard' + [char]0xE1 + ' el informe y llam' + [char]0xE1 + ' a soporte.')
    START_FAILED = @('Kiosco qued' + [char]0xF3 + ' instalado pero no arranc' + [char]0xF3 + '.', 'Tus datos est' + [char]0xE1 + 'n a salvo.', 'Toc' + [char]0xE1 + ' Reintentar.')
    INTERRUPTED = @('La instalaci' + [char]0xF3 + 'n anterior qued' + [char]0xF3 + ' a medias (por ejemplo, se apag' + [char]0xF3 + ' la PC).', 'Tus datos est' + [char]0xE1 + 'n a salvo.', 'Toc' + [char]0xE1 + ' Continuar para terminarla.')
    DATA_WITHOUT_SECRETS = @('Encontramos datos de una instalaci' + [char]0xF3 + 'n anterior, pero falta su configuraci' + [char]0xF3 + 'n.', 'No tocamos nada.', 'Llam' + [char]0xE1 + ' a soporte.')
    DOWNGRADE = @("Ya ten" + [char]0xE9 + "s una versi" + [char]0xF3 + "n m" + [char]0xE1 + "s nueva de Kiosco ($Extra).", 'No se cambi' + [char]0xF3 + ' nada.', 'No hace falta instalar esta.')
    UPDATE_ROLLED_BACK = @('No se pudo actualizar. Volvimos a la versi' + [char]0xF3 + 'n anterior.', 'Tus datos quedaron como estaban antes de empezar.', 'Pod' + [char]0xE9 + 's seguir trabajando.')
    UPDATE_ROLLBACK_FAILED = @('No se pudo actualizar ni volver a la versi' + [char]0xF3 + 'n anterior.', 'Tus datos est' + [char]0xE1 + 'n guardados en una copia hecha antes de empezar.', 'No borres nada y llam' + [char]0xE1 + ' a soporte.')
    REPAIR_FAILED = @('No pudimos arreglarlo solos.', 'Tus datos no se tocaron.', 'Guard' + [char]0xE1 + ' el informe y mand' + [char]0xE1 + 'selo a soporte.')
  }
  if (-not $t.ContainsKey($Codigo)) { $Codigo = 'START_FAILED' }
  $v = $t[$Codigo]
  return @{ codigo = $Codigo; quePaso = $v[0]; datosASalvo = $v[1]; queHacer = $v[2]; extra = $Extra }
}

# ---------------------------------------------------------------- JSON atómico y registro de pasos
function ConvertTo-AsciiJson {
  param($Object)
  $json = $Object | ConvertTo-Json -Depth 8 -Compress
  # Solo ASCII en el archivo: lo leen el lanzador (C#) y el instalador (Pascal) sin sorpresas de codificación.
  $sb = New-Object Text.StringBuilder
  foreach ($c in $json.ToCharArray()) {
    if ([int]$c -gt 126) { [void]$sb.Append(('\u{0:x4}' -f [int]$c)) } else { [void]$sb.Append($c) }
  }
  return $sb.ToString()
}

# Reemplazo del archivo: el tmp se crea en la MISMA carpeta y se mueve encima con 5 reintentos de 100 ms (el asistente
# visible puede tenerlo abierto un instante; tolera que falte un momento). Sin Add-Type: no compila nada en C:\Windows\Temp.
function Move-FileReplace {
  param([string]$Tmp, [string]$Path)
  $ultimo = ''
  for ($i = 0; $i -lt 5; $i++) {
    try { Move-Item -LiteralPath $Tmp -Destination $Path -Force -ErrorAction Stop; return } catch { $ultimo = $_.Exception.Message }
    Start-Sleep -Milliseconds 100
  }
  Remove-Item -LiteralPath $Tmp -Force -ErrorAction SilentlyContinue
  throw "No se pudo escribir $(Split-Path -Leaf $Path): $ultimo"
}

function Write-JsonAtomic {
  param([string]$Path, $Object)
  $dir = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $tmp = "$Path.$([Guid]::NewGuid().ToString('N')).tmp"
  [IO.File]::WriteAllText($tmp, (ConvertTo-AsciiJson $Object), (New-Object Text.UTF8Encoding($false)))
  Move-FileReplace -Tmp $tmp -Path $Path
}

function Read-JsonFile {
  param([string]$Path)
  try {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $text = [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
    if ($text.Trim() -eq '') { return $null }
    return ($text | ConvertFrom-Json)
  } catch { return $null }
}

function Get-Prop {
  param($Obj, [string]$Name, $Default = $null)
  if ($null -eq $Obj) { return $Default }
  $p = $Obj.PSObject.Properties[$Name]
  if ($null -eq $p -or $null -eq $p.Value) { return $Default }
  return $p.Value
}

function Get-IsoNow { return (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') }

# Anota un paso en estado\instalacion-pasos.log. NUNCA recibe secretos: se redacta igual por las dudas.
function Write-Paso {
  param([string]$Mensaje, [string]$LogName = 'instalacion-pasos.log')
  try {
    $p = Get-KioscoPaths
    if (-not (Test-Path -LiteralPath $p.Estado)) { return }
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), (ConvertTo-Redacted $Mensaje)
    [IO.File]::AppendAllText((Join-Path $p.Estado $LogName), $line + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
  } catch { }
}

# progreso.json (lo lee el asistente visible). estado: corriendo | ok | error
function Set-Progreso {
  param([string]$RunId, [string]$Estado, [int]$Paso, [string]$Mensaje, [int]$Porcentaje, [string]$Detalle = '', $ErrorInfo = $null)
  $p = Get-KioscoPaths
  $obj = [ordered]@{
    runId = $RunId; estado = $Estado; paso = $Paso; total = 4; mensaje = $Mensaje; detalle = $Detalle
    porcentaje = $Porcentaje; error = $ErrorInfo; ts = (Get-IsoNow)
  }
  try { Write-JsonAtomic -Path (Join-Path $p.Estado 'progreso.json') -Object $obj } catch { Write-Paso ('progreso.json: ' + $_.Exception.Message) }
  Write-Paso ("[{0}] paso {1}/4 {2}% {3} {4}" -f $Estado, $Paso, $Porcentaje, $Mensaje, $Detalle)
}

$script:PasoMensajes = @{
  1 = 'Copiando archivos (paso 1 de 4)'
  2 = 'Preparando la base de datos (paso 2 de 4)'
  3 = 'Configurando el sistema (paso 3 de 4)'
  4 = 'Revisando que todo funcione (paso 4 de 4)'
}

# ---------------------------------------------------------------- redacción (ADR 009 sección 10)
function ConvertTo-Redacted {
  param([string]$Text)
  if ($null -eq $Text -or $Text -eq '') { return '' }
  $lines = $Text -split "`r?`n"
  $keep = New-Object Collections.Generic.List[string]
  foreach ($l in $lines) {
    if ($l -match '(STATEMENT:|DETAIL:\s+parameters)') { continue }
    $keep.Add($l)
  }
  $t = ($keep -join "`n")
  $t = [regex]::Replace($t, '://[^/\s:@]+:[^@\s/]*@', '://***@')
  $t = [regex]::Replace($t, 'AGE-SECRET-KEY-[A-Z0-9-]+', '***')
  $t = [regex]::Replace($t, '(JWT_SECRET\s*[=:]\s*"?)[^\s",]+', '${1}***')
  $t = [regex]::Replace($t, '(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/=_-]{32,}(?![A-Za-z0-9+/=_-])', '***')
  return $t
}

# ---------------------------------------------------------------- secretos
function New-RandomSecret {
  param([int]$Bytes = 32)
  $b = New-Object byte[] $Bytes
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($b) } finally { $rng.Dispose() }
  return ([Convert]::ToBase64String($b)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

# Genera secretos.json (nombres fijos del contrato con backend) o reutiliza el que existe. Devuelve el objeto.
function Initialize-Secrets {
  param($P)
  $cur = Read-JsonFile $P.SecretosJson
  $names = @('postgres', 'kiosco_owner', 'kiosco_app', 'kiosco_backup', 'kiosco_demo', 'jwt')
  $ok = $null -ne $cur
  if ($ok) { foreach ($n in $names) { if (-not (Get-Prop $cur $n)) { $ok = $false } } }
  if ($ok) { return $cur }
  $h = [ordered]@{}
  foreach ($n in $names) {
    $bytes = 32; if ($n -eq 'jwt') { $bytes = 48 }
    $existing = Get-Prop $cur $n
    if ($existing) { $h[$n] = $existing } else { $h[$n] = New-RandomSecret -Bytes $bytes }
  }
  # El archivo se crea dentro de secretos\ (solo Administradores y SYSTEM); sin BOM.
  $tmp = Join-Path $P.Secretos ('s-' + [Guid]::NewGuid().ToString('N') + '.tmp')
  [IO.File]::WriteAllText($tmp, ($h | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
  Move-FileReplace -Tmp $tmp -Path $P.SecretosJson
  return (Read-JsonFile $P.SecretosJson)
}

# ---------------------------------------------------------------- permisos y carpetas seguras
function Invoke-Icacls {
  param([string[]]$Arguments)
  $out = & (Join-Path $script:Sys32 'icacls.exe') @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) { throw "icacls fall$([char]0xF3) (c$([char]0xF3)digo $LASTEXITCODE) con: $($Arguments -join ' ')" }
}

# Sin herencia y solo lo indicado (cada regla: "cuenta:(OI)(CI)permiso").
function Set-FolderAcl {
  param([string]$Path, [string[]]$Rules)
  Invoke-Icacls @($Path, '/inheritance:r')
  foreach ($r in $Rules) { Invoke-Icacls @($Path, '/grant:r', $r) }
}

function Test-ReparsePoint {
  param([string]$Path)
  $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  return (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)
}

# Hay algún enlace (junction o enlace simbólico) en TODO el árbol?
function Test-TreeHasLinks {
  param([string]$Path)
  if (Test-ReparsePoint $Path) { return $true }
  $out = & (Join-Path $script:Sys32 'cmd.exe') /c "dir `"$Path`" /AL /S /B 2>nul"
  foreach ($l in @($out)) { if ($l -and "$l".Trim() -ne '') { return $true } }
  return $false
}

# Una carpeta que ya existe es "segura" si la creó un administrador/SYSTEM, ningún usuario común puede escribir en ella
# y no hay enlaces adentro (ADR 009 sección 2 y "Para seguridad" 1). Las cuentas de servicio propias se aceptan.
function Test-FolderSafe {
  param([string]$Path)
  $script:MotivoUltimo = ''
  if (-not (Test-Path -LiteralPath $Path)) { return $true }
  try {
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { $script:MotivoUltimo = "$Path no es una carpeta"; return $false }
    if (Test-TreeHasLinks $Path) { $script:MotivoUltimo = "$Path tiene enlaces"; return $false }
    $acl = Get-Acl -LiteralPath $Path
    $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($owner -ne 'S-1-5-32-544' -and $owner -ne 'S-1-5-18' -and $owner -ne 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464') { $script:MotivoUltimo = "$Path tiene due$([char]0xF1)o $owner"; return $false }
    $writeBits = [int][Security.AccessControl.FileSystemRights]::WriteData -bor [int][Security.AccessControl.FileSystemRights]::AppendData `
      -bor [int][Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [int][Security.AccessControl.FileSystemRights]::Delete `
      -bor [int][Security.AccessControl.FileSystemRights]::ChangePermissions -bor [int][Security.AccessControl.FileSystemRights]::TakeOwnership
    foreach ($ace in $acl.Access) {
      if ($ace.AccessControlType -ne 'Allow') { continue }
      if (($ace.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) { continue }
      if (([int]$ace.FileSystemRights -band $writeBits) -eq 0) { continue }
      $sid = $ace.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
      if ($sid -eq 'S-1-5-18' -or $sid -eq 'S-1-5-32-544' -or $sid -eq 'S-1-3-0') { continue }
      if ($sid -like 'S-1-5-80-*') { continue }   # cuentas de servicio (kiosco-api, kiosco-db, TrustedInstaller)
      $script:MotivoUltimo = "$Path permite escribir a $sid"
      return $false
    }
    return $true
  } catch { $script:MotivoUltimo = "$Path error: $($_.Exception.Message)"; return $false }
}

# Crea una carpeta que NACE con el descriptor de seguridad pedido (sin herencia): no hay ventana en la que otro pueda entrar.
function New-LockedDirectory {
  param([string]$Path)
  if (Test-Path -LiteralPath $Path) {
    # Ya existía: tiene que ser una carpeta común (no enlace) de Administradores/SYSTEM y sin escritura de otros.
    if (-not (Test-FolderSafe $Path)) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "${Path}: $($script:MotivoUltimo)" }
    return
  }
  $sec = New-Object Security.AccessControl.DirectorySecurity
  $sec.SetAccessRuleProtection($true, $false)
  foreach ($sidStr in @('S-1-5-32-544', 'S-1-5-18')) {
    $sid = New-Object Security.Principal.SecurityIdentifier($sidStr)
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $sec.AddAccessRule($rule)
  }
  [void][IO.Directory]::CreateDirectory($Path, $sec)
  if (Test-ReparsePoint $Path) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$Path es un enlace" }
  if (@(Get-ChildItem -LiteralPath $Path -Force -ErrorAction SilentlyContinue).Count -ne 0) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$Path no estaba vacia" }
}

# M4: antes de cualquier icacls sobre una carpeta con contenido, el árbol no puede tener enlaces.
function Assert-NoLinks {
  param([string]$Path)
  if ((Test-Path -LiteralPath $Path) -and (Test-TreeHasLinks $Path)) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$Path tiene enlaces" }
}

# Carpetas hijas: se crean dentro de una raíz ya bloqueada y se rechaza cualquier enlace.
function New-SafeSubfolder {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { New-Item -ItemType Directory -Force -Path $Path | Out-Null }
  if (Test-ReparsePoint $Path) { Stop-Kiosco 'FOLDER_NOT_SAFE' }
}

# ADR 009 sección 2: la ÚNICA definición de permisos. Se usa al instalar, actualizar y reparar, siempre sobre RUTAS FIJAS
# (nunca sobre una ruta que venga de la base: "Para seguridad" 2). Las reglas de cada cuenta de servicio se aplican solo si
# el servicio ya existe (icacls resuelve "NT SERVICE\x" únicamente con el servicio registrado).
function Set-KioscoPermissions {
  param($P)
  $api = 'NT SERVICE\kiosco-api'
  $db = 'NT SERVICE\kiosco-db'
  $hayApi = Test-ServiceExists 'kiosco-api'
  $hayDb = Test-ServiceExists 'kiosco-db'
  $adm = "$($script:SidAdmin):(OI)(CI)F"; $sys = "$($script:SidSystem):(OI)(CI)F"
  $subs = @($P.Db, $P.Config, $P.Secretos, $P.Uploads, $P.BackupTmp, $P.Restaurar, $P.Logs, $P.Actualizacion, $P.Estado, (Join-Path $P.Data 'demo'), $P.DemoUploads)
  foreach ($d in (@($P.Data) + $subs)) { if (Test-Path -LiteralPath $d) { if (Test-ReparsePoint $d) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$d es un enlace" } } }
  # Carpetas con contenido que el servicio o el usuario pueden haber llenado: sin enlaces en TODO el árbol.
  foreach ($d in @($P.Uploads, $P.BackupTmp, $P.Logs, $P.DemoUploads)) { Assert-NoLinks $d }
  $copiasOk = $false
  if (Test-Path -LiteralPath $P.Copias) {
    if (-not (Test-FolderSafe $P.Copias)) { Stop-Kiosco 'FOLDER_NOT_SAFE' '' "$($P.Copias): $($script:MotivoUltimo)" }
    $copiasOk = $true
  } else { Write-Paso 'C:\KioscoCopias no existe: no se crea ni se le aplican permisos aca' }
  # Raíz de datos: Usuarios y las cuentas de los servicios solo atraviesan (sin listar ni leer).
  $rootRules = @($adm, $sys, "$($script:SidUsers):(X)")
  if ($hayApi) { $rootRules += "${api}:(X)" }
  if ($hayDb) { $rootRules += "${db}:(X)" }
  Set-FolderAcl -Path $P.Data -Rules $rootRules
  foreach ($d in @($P.Secretos, $P.Restaurar, $P.Actualizacion)) { if (Test-Path -LiteralPath $d) { Set-FolderAcl -Path $d -Rules @($adm, $sys) } }
  Set-FolderAcl -Path $P.Estado -Rules @($adm, $sys, "$($script:SidUsers):(OI)(CI)RX")
  $dbRules = @($adm, $sys); if ($hayDb) { $dbRules += "${db}:(OI)(CI)F" }
  if (Test-Path -LiteralPath $P.Db) { Set-FolderAcl -Path $P.Db -Rules $dbRules }
  $cfgRules = @($adm, $sys); if ($hayApi) { $cfgRules += "${api}:(X)" }
  Set-FolderAcl -Path $P.Config -Rules $cfgRules
  if ((Test-Path -LiteralPath $P.EnvFile) -and $hayApi) {
    Invoke-Icacls @($P.EnvFile, '/inheritance:r')
    Invoke-Icacls @($P.EnvFile, '/grant:r', "$($script:SidAdmin):F", "$($script:SidSystem):F", "${api}:R")
  }
  foreach ($d in @($P.Uploads, $P.BackupTmp, $P.Logs, $P.DemoUploads)) {
    if (-not (Test-Path -LiteralPath $d)) { continue }
    $r = @($adm, $sys); if ($hayApi) { $r += "${api}:(OI)(CI)M" }
    Set-FolderAcl -Path $d -Rules $r
  }
  $demoDir = Join-Path $P.Data 'demo'
  if (Test-Path -LiteralPath $demoDir) { $r = @($adm, $sys); if ($hayApi) { $r += "${api}:(X)" }; Set-FolderAcl -Path $demoDir -Rules $r }
  if (Test-Path -LiteralPath $P.BackupTmp) { & (Join-Path $script:Sys32 'attrib.exe') +I $P.BackupTmp | Out-Null }
  if (Test-Path -LiteralPath $P.Informes) { Set-FolderAcl -Path $P.Informes -Rules @($adm, $sys, "$($script:SidUsers):(OI)(CI)RX") }
  # C:\KioscoCopias: la API modifica y los Usuarios leen (Google Drive). Solo esta ruta fija.
  if ($copiasOk) {
    $r = @($adm, $sys, "$($script:SidUsers):(OI)(CI)RX"); if ($hayApi) { $r += "${api}:(OI)(CI)M" }
    Set-FolderAcl -Path $P.Copias -Rules $r
  }
  # Programas: heredan Program Files (solo admins escriben). Reglas explícitas para las cuentas de servicio.
  if ($hayApi) { Invoke-Icacls @($P.Install, '/grant', "${api}:(OI)(CI)RX") }
  if ($hayDb) {
    Invoke-Icacls @($P.Install, '/grant', "${db}:(RX)")
    Invoke-Icacls @((Join-Path $P.Install 'pgsql'), '/grant', "${db}:(OI)(CI)RX")
  }
}

# ---------------------------------------------------------------- procesos sin ventanas
# Ejecuta un programa sin consola, captura salida y devuelve @{ Code; Out; Err }. Los secretos van SOLO en -Env.
function Invoke-Native {
  param([string]$File, [string[]]$Arguments = @(), [hashtable]$Env = @{}, [string]$WorkDir = '', [int]$TimeoutSec = 600, [string]$StdIn = '')
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $File
  $psi.Arguments = (($Arguments | ForEach-Object { if ($_ -match '[\s"]' -or $_ -eq '') { '"' + ($_ -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"' } else { $_ } }) -join ' ')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardInput = ($StdIn -ne '')
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
  if ($WorkDir -ne '') { $psi.WorkingDirectory = $WorkDir }
  foreach ($k in $Env.Keys) { $psi.EnvironmentVariables[$k] = [string]$Env[$k] }
  $proc = New-Object Diagnostics.Process
  $proc.StartInfo = $psi
  [void]$proc.Start()
  if ($StdIn -ne '') { $proc.StandardInput.Write($StdIn); $proc.StandardInput.Close() }
  $outTask = $proc.StandardOutput.ReadToEndAsync()
  $errTask = $proc.StandardError.ReadToEndAsync()
  if (-not $proc.WaitForExit($TimeoutSec * 1000)) { try { $proc.Kill() } catch { }; return @{ Code = -1; Out = ''; Err = 'tiempo agotado' } }
  $proc.WaitForExit()
  return @{ Code = $proc.ExitCode; Out = $outTask.Result; Err = $errTask.Result }
}

# ---------------------------------------------------------------- puertos
function Test-PortFree {
  param([int]$Port)
  foreach ($ip in @('127.0.0.1', '0.0.0.0')) {
    $l = $null
    try {
      $l = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Parse($ip), $Port)
      $l.ExclusiveAddressUse = $true
      $l.Start()
    } catch { return $false } finally { if ($l) { try { $l.Stop() } catch { } } }
  }
  return $true
}

# Primer puerto libre desde $Preferred (hasta +50), sin repetir los de $Usados. Si no hay: NO_FREE_PORT.
function Get-FreePort {
  param([int]$Preferred, [int[]]$Usados = @(), [switch]$TratarComoLibre)
  for ($i = 0; $i -le 50; $i++) {
    $c = $Preferred + $i
    if ($c -gt 65000) { break }
    if ($Usados -contains $c) { continue }
    if ($TratarComoLibre -and $i -eq 0) { return $c }
    if (Test-PortFree $c) { return $c }
  }
  Stop-Kiosco 'NO_FREE_PORT'
}

# ---------------------------------------------------------------- servicios
function Test-ServiceExists { param([string]$Name) return ($null -ne (Get-Service -Name $Name -ErrorAction SilentlyContinue)) }

function Stop-ServiceSafe {
  param([string]$Name, [int]$TimeoutSec = 60)
  if (-not (Test-ServiceExists $Name)) { return }
  $svc = Get-Service -Name $Name
  if ($svc.Status -eq 'Stopped') { return }
  try { Stop-Service -Name $Name -Force -ErrorAction Stop } catch { }
  $end = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $end) {
    if ((Get-Service -Name $Name).Status -eq 'Stopped') { return }
    Start-Sleep -Milliseconds 500
  }
  throw "No se pudo detener $Name"
}

function Start-ServiceSafe {
  param([string]$Name, [int]$TimeoutSec = 60)
  $svc = Get-Service -Name $Name -ErrorAction Stop
  if ($svc.Status -ne 'Running') { Start-Service -Name $Name -ErrorAction Stop }
  $svc.WaitForStatus('Running', (New-TimeSpan -Seconds $TimeoutSec))
}

function Invoke-Sc {
  param([string[]]$Arguments)
  $o = & (Join-Path $script:Sys32 'sc.exe') @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) { throw "sc.exe fall$([char]0xF3) ($LASTEXITCODE): $($Arguments[0]) $($Arguments[1])" }
}

# ---------------------------------------------------------------- salud
function Wait-KioscoHealth {
  param([int]$Port, [int]$TimeoutSec = 90)
  $end = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $end) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5
      if ($r.StatusCode -eq 200 -and $r.Content -match '"status"\s*:\s*"ok"') { return $true }
    } catch { }
    Start-Sleep -Seconds 1
  }
  return $false
}

function Wait-PgReady {
  param($P, [int]$Port, [int]$TimeoutSec = 60)
  $end = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $end) {
    $r = Invoke-Native -File (Join-Path $P.PgBin 'pg_isready.exe') -Arguments @('-h', '127.0.0.1', '-p', "$Port") -TimeoutSec 10
    if ($r.Code -eq 0) { return $true }
    Start-Sleep -Seconds 1
  }
  return $false
}

# ---------------------------------------------------------------- configuración leída de kiosco.env
function Read-EnvFile {
  param([string]$Path)
  $h = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $h }
  foreach ($l in [IO.File]::ReadAllLines($Path, [Text.Encoding]::UTF8)) {
    if ($l -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') { $h[$Matches[1]] = $Matches[2] }
  }
  return $h
}

function Get-InstalledState { param($P) return (Read-JsonFile (Join-Path $P.Estado 'instalacion.json')) }

function Write-InstalacionJson {
  param($P, [string]$Fase, [string]$Version, [int]$ApiPort, [string]$RunId, [hashtable]$Extra = @{})
  $o = [ordered]@{ fase = $Fase; version = $Version; apiPort = $ApiPort; runId = $RunId; ts = (Get-IsoNow) }
  foreach ($k in $Extra.Keys) { $o[$k] = $Extra[$k] }
  Write-JsonAtomic -Path (Join-Path $P.Estado 'instalacion.json') -Object $o
}

function Get-DbUrl {
  param([string]$User, [string]$Password, [int]$Port, [string]$Db)
  return ('postgresql://{0}:{1}@127.0.0.1:{2}/{3}' -f $User, [Uri]::EscapeDataString($Password), $Port, $Db)
}

# ---------------------------------------------------------------- firewall y tareas
function Register-KioscoFirewall {
  param($P, [int]$ApiPort)
  $name = $script:NombreFirewall
  # Solo se toca la regla PROPIA: nunca reglas de otros programas (ADR 009 sección 5).
  Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $ApiPort `
    -Profile Private -RemoteAddress LocalSubnet -Program (Join-Path $P.Install 'node\node.exe') | Out-Null
}

function Register-KioscoTask {
  param([string]$Nombre, [string]$Script, [string]$Descripcion)
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $arg = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $Script
  $action = New-ScheduledTaskAction -Execute $psExe -Argument $arg
  $principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Unregister-ScheduledTask -TaskName $Nombre -TaskPath '\Kiosco\' -Confirm:$false -ErrorAction SilentlyContinue
  Register-ScheduledTask -TaskName $Nombre -TaskPath '\Kiosco\' -Action $action -Principal $principal -Settings $settings -Description $Descripcion -Force | Out-Null
  # Administradores y SYSTEM control total; Usuarios: leer y ejecutar (ADR 009 sección 10).
  $svc = New-Object -ComObject Schedule.Service
  $svc.Connect()
  $task = $svc.GetFolder('\Kiosco').GetTask($Nombre)
  $task.SetSecurityDescriptor('D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;BU)', 0)
}

function Register-KioscoTasks {
  param($P)
  Register-KioscoTask -Nombre 'Reparar' -Script (Join-Path $P.Scripts 'reparar.ps1') -Descripcion 'Arregla Kiosco sin tocar los datos.'
  Register-KioscoTask -Nombre 'Informe' -Script (Join-Path $P.Scripts 'informe.ps1') -Descripcion ('Arma el informe para soporte (sin contrase' + [char]0xF1 + 'as).')
}

# ---------------------------------------------------------------- WinSW
function New-ApiServiceXml {
  param($P)
  $tpl = [IO.File]::ReadAllText((Join-Path $P.Scripts 'kiosco-api.xml.template'), [Text.Encoding]::UTF8)
  $map = @{
    '@@NOMBRE@@' = [Security.SecurityElement]::Escape($script:NombreApiServicio)
    '@@NODE@@' = [Security.SecurityElement]::Escape($P.Node)
    '@@SERVER@@' = [Security.SecurityElement]::Escape((Join-Path $P.Api 'dist\server.mjs'))
    '@@WORKDIR@@' = [Security.SecurityElement]::Escape($P.Api)
    '@@ENVFILE@@' = [Security.SecurityElement]::Escape($P.EnvFile)
    '@@LOGS@@' = [Security.SecurityElement]::Escape($P.Logs)
  }
  foreach ($k in $map.Keys) { $tpl = $tpl.Replace($k, $map[$k]) }
  [IO.File]::WriteAllText((Join-Path $P.Winsw 'kiosco-api.xml'), $tpl, (New-Object Text.UTF8Encoding($true)))
}

function Install-ApiService {
  param($P)
  New-ApiServiceXml $P
  $exe = Join-Path $P.Winsw 'kiosco-api.exe'
  if (Test-ServiceExists 'kiosco-api') {
    $r = Invoke-Native -File $exe -Arguments @('refresh')
  } else {
    $r = Invoke-Native -File $exe -Arguments @('install')
    if ($r.Code -ne 0) { throw 'WinSW no pudo registrar kiosco-api' }
  }
  # ANTES de iniciarlo: cuenta virtual (sin contraseña) y SID propio.
  Invoke-Sc @('config', 'kiosco-api', 'obj=', 'NT SERVICE\kiosco-api')
  Invoke-Sc @('sidtype', 'kiosco-api', 'unrestricted')
}

# ---------------------------------------------------------------- límite de tiempo y utilidades chicas
function Get-FreeSpaceGB {
  $d = New-Object IO.DriveInfo($env:SystemDrive)
  return [math]::Round($d.AvailableFreeSpace / 1GB, 1)
}

function Compare-KioscoVersion {
  param([string]$A, [string]$B)
  try { return ([version]$A).CompareTo([version]$B) } catch { return 0 }
}
