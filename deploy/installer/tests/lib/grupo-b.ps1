# Grupo B (windows-2022): usuario de Windows con espacios y acentos, instalación interrumpida y carpeta okupada.
# Windows PowerShell 5.1.

function Get-NombreConAcentos {
  # "José Pérez Ñandú" armado con códigos de carácter para no depender de la codificación del archivo.
  return ('Jos' + [char]0xE9 + ' P' + [char]0xE9 + 'rez ' + [char]0xD1 + 'and' + [char]0xFA)
}

function Test-BuscarSecretosEnZip {
  param([string]$Zip)
  $dir = Join-Path $script:CiDir ('zip-' + [Guid]::NewGuid().ToString('N').Substring(0, 6))
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($Zip, $dir)
  $sec = Read-J (Join-Path $script:PD 'secretos\secretos.json')
  $hall = @()
  foreach ($f in @(Get-ChildItem -LiteralPath $dir -Recurse -File)) {
    $t = [IO.File]::ReadAllText($f.FullName, [Text.Encoding]::UTF8)
    foreach ($n in @('postgres', 'kiosco_owner', 'kiosco_app', 'kiosco_backup', 'kiosco_demo', 'jwt')) { $v = [string](Get-Prop $sec $n ''); if ($v -and $t.Contains($v)) { $hall += ($n + ' en ' + $f.Name) } }
    if ($t -match 'AGE-SECRET-KEY' -or $t -match 'JWT_SECRET=[^*\s]') { $hall += ('clave en ' + $f.Name) }
  }
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
  return $hall
}

# ---------------------------------------------------------------- B1: usuario con espacios y acentos
function Test-UsuarioConAcentos {
  Initialize-CiDir
  if (-not (Reset-Kiosco)) { Add-Nota 'La máquina no quedó 100% limpia antes de empezar.' }
  $nombre = Get-NombreConAcentos
  $u = New-UsuarioLocal -Nombre $nombre -Administrador
  Add-Nota ('Usuario de Windows de prueba: "' + $nombre + '" (administrador, contraseña al azar)')
  $copia = Join-Path $script:CiDir 'KioscoSetup.exe'
  Copy-Item -LiteralPath $script:Ctx.Setup -Destination $copia -Force
  $texto = @'
Salida ('USUARIO=' + $env:USERNAME)
Salida ('TEMP=' + $env:TEMP)
Add-Type -MemberDefinition '[DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern uint GetLongPathName(string s, System.Text.StringBuilder b, uint n);' -Name LP -Namespace K
$sb = New-Object Text.StringBuilder 1024; [void][K.LP]::GetLongPathName($env:TEMP, $sb, 1024); Salida ('TEMPLARGO=' + $sb.ToString())
$sb2 = New-Object Text.StringBuilder 1024; [void][K.LP]::GetLongPathName($env:LOCALAPPDATA, $sb2, 1024); Salida ('LOCALLARGO=' + $sb2.ToString())
Salida ('LOCALAPPDATA=' + $env:LOCALAPPDATA)
Salida ('ESCRITORIO=' + [Environment]::GetFolderPath('Desktop'))
$log = Join-Path $env:TEMP 'kiosco-setup-acentos.log'
$p = Start-Process -FilePath '@@COPIA@@' -ArgumentList ('/ALLUSERS /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /KIOSCOWORKER=1 /RUNID=acentos /LOG="' + $log + '"') -PassThru -Wait
Salida ('EXIT=' + $p.ExitCode)
if (Test-Path -LiteralPath $log) { Copy-Item -LiteralPath $log -Destination 'C:\kiosco-ci\kiosco-setup-acentos.log' -Force }
foreach ($w in @(Get-ChildItem -LiteralPath $env:TEMP -Filter 'kiosco-worker*' -ErrorAction SilentlyContinue)) { Copy-Item -LiteralPath $w.FullName -Destination ('C:\kiosco-ci\kiosco-worker-acentos-' + $w.Name) -Force }
'@
  $texto = $texto.Replace('@@COPIA@@', $copia)
  $t0 = Get-Date
  $txt = Invoke-AsUser -Usuario $u -Texto $texto -Elevado -TimeoutSec (16 * 60)
  Set-Metricas -Minutos (((Get-Date) - $t0).TotalMinutes)
  if ($null -eq $txt) { [void](Check 'La instalación como ese usuario terminó a tiempo' $false 'la tarea no terminó'); return }
  $linea = { param($k) $m = [regex]::Match($txt, ('(?m)^' + $k + '=(.*)$')); if ($m.Success) { $m.Groups[1].Value.Trim() } else { '' } }
  $temp = & $linea 'TEMP'; $local = & $linea 'LOCALAPPDATA'; $tempL = & $linea 'TEMPLARGO'; $localL = & $linea 'LOCALLARGO'; if (-not $tempL) { $tempL = $temp }; if (-not $localL) { $localL = $local }; $esc = & $linea 'ESCRITORIO'; $exit = & $linea 'EXIT'
  Add-Nota ('Rutas del usuario: TEMP=' + $temp + ' (nombre largo ' + $tempL + ') ESCRITORIO=' + $esc + '. El nombre corto 8.3 es normal en Windows.')
  $conAcento = { param($s) ($s -match ' ') -and ($s -match '[^\x00-\x7F]') }
  [void](Check '%TEMP% (nombre largo) tiene espacios y acentos' (& $conAcento $tempL) ('corto ' + $temp + ', largo ' + $tempL))
  [void](Check '%LOCALAPPDATA% (nombre largo) tiene espacios y acentos' (& $conAcento $localL) ('corto ' + $local + ', largo ' + $localL))
  [void](Check 'El escritorio del usuario tiene espacios y acentos' (& $conAcento $esc) $esc)
  [void](Check 'La instalación como ese usuario termina con código 0' ($exit -eq '0') ('EXIT=' + $exit + ' ' + $txt.Replace("`r`n", ' ')))
  $prog = Get-ProgresoActual
  [void](Check 'progreso.json dice ok (runId acentos)' ((Get-Prop $prog 'estado' '') -eq 'ok' -and (Get-Prop $prog 'runId' '') -eq 'acentos') ('estado=' + (Get-Prop $prog 'estado' '?') + ' error=' + (Get-Prop (Get-Prop $prog 'error' $null) 'codigo' '-')))
  $port = Get-ApiPort
  [void](Check 'GET /api/health ok' ($port -gt 0 -and (Wait-Until -TimeoutSec 60 -Condicion { Test-Health -Port $port })) ('puerto ' + $port))
  [void](Check 'instalacion.json: fase LISTA' ((Get-Prop (Get-Instalacion) 'fase' '') -eq 'LISTA'))
  $st = Get-SetupStatus -Port $port
  [void](Check 'setup/status: needsSetup true' ($st -and (Get-Prop $st 'needsSetup' $false) -eq $true))
  foreach ($s in @('kiosco-db', 'kiosco-api')) { $i = Get-ServicioInfo $s; [void](Check ('Servicio ' + $s + ' corriendo con NT SERVICE\' + $s) ($i.Existe -and $i.Estado -eq 'Running' -and $i.Cuenta -ieq ('NT SERVICE\' + $s)) ('estado=' + $i.Estado + ' cuenta=' + $i.Cuenta)) }

  # El lanzador y el informe de usuario, como ese usuario.
  $png = Join-Path $script:CiDir 'captura-acentos.png'
  Remove-Item -LiteralPath $png -Force -ErrorAction SilentlyContinue
  $texto2 = @'
$p = Start-Process -FilePath '@@LANZADOR@@' -ArgumentList '--captura=abriendo --salida="@@PNG@@"' -PassThru -Wait
Salida ('LANZADOR=' + $p.ExitCode)
$d = [Environment]::GetFolderPath('Desktop'); New-Item -ItemType Directory -Force -Path $d | Out-Null
$zip = Join-Path $d 'Informe Kiosco prueba.zip'
$inno = Join-Path $env:TEMP 'kiosco-setup-acentos.log'
$q = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "@@INFORME@@" -InnoLog "' + $inno + '" -Destino "' + $zip + '"') -PassThru -Wait
Salida ('INFORME=' + $q.ExitCode + '|' + (Test-Path -LiteralPath $zip))
if (Test-Path -LiteralPath $zip) { Copy-Item -LiteralPath $zip -Destination 'C:\kiosco-ci\informe-usuario-acentos.zip' -Force }
'@
  $texto2 = $texto2.Replace('@@LANZADOR@@', (Join-Path $script:PF 'launcher\Kiosco.exe')).Replace('@@PNG@@', $png).Replace('@@INFORME@@', (Join-Path $script:PF 'scripts\informe-usuario.ps1'))
  $txt2 = Invoke-AsUser -Usuario $u -Texto $texto2 -Elevado -TimeoutSec 240
  if ($null -eq $txt2) { Add-Nota 'La parte del lanzador y el informe como ese usuario no terminó.' }
  else {
    $lan = [regex]::Match($txt2, 'LANZADOR=(-?\d+)')
    [void](Check 'Kiosco.exe --captura=abriendo como ese usuario genera la imagen' ($lan.Success -and $lan.Groups[1].Value -eq '0' -and (Test-Path -LiteralPath $png)) $txt2.Replace("`r`n", ' '))
    if (Test-Path -LiteralPath $png) { New-Item -ItemType Directory -Force -Path $script:Cfg.Capturas | Out-Null; Copy-Item -LiteralPath $png -Destination (Join-Path $script:Cfg.Capturas 'B1-lanzador-abriendo-usuario-con-acentos.png') -Force; if ($script:Esc) { $script:Esc.Capturas++ } }
    $inf = [regex]::Match($txt2, 'INFORME=(-?\d+)\|(\w+)')
    [void](Check 'El informe de usuario se arma en su escritorio (con acentos)' ($inf.Success -and $inf.Groups[1].Value -eq '0' -and $inf.Groups[2].Value -eq 'True') $txt2.Replace("`r`n", ' '))
    $zip = Join-Path $script:CiDir 'informe-usuario-acentos.zip'
    if (Test-Path -LiteralPath $zip) {
      $h = Test-BuscarSecretosEnZip $zip
      [void](Check 'El informe de usuario no contiene secretos' ($h.Count -eq 0) ($h -join '; '))
    }
  }
  Remove-UsuarioLocal $u
  Close-VentanasKiosco
}

# ---------------------------------------------------------------- B2: carpeta okupada
function Test-CarpetaOkupada {
  Initialize-CiDir
  if (-not (Reset-Kiosco)) { Stop-NoSePudo 'No se pudo dejar la máquina limpia para probar la carpeta okupada.' }
  $std = New-UsuarioLocal -Nombre 'kioscoestandar'
  $script:OkupadaN = 0
  $script:OkupadaOmitidas = 0
  $variante = {
    param([string]$Nombre, [scriptblock]$Preparar, [scriptblock]$Limpiar, [string]$CarpetaOcupada, [bool]$PorUsuarioEstandar = $false)
    $script:OkupadaN++
    Write-Log ('  --- variante: ' + $Nombre)
    $script:UltimoAsUser = ''
    & $Preparar
    if ($PorUsuarioEstandar) {
      $dueno = ''
      if (Test-Path -LiteralPath $CarpetaOcupada) { try { $dueno = [string](Get-Acl -LiteralPath $CarpetaOcupada).Owner } catch { } }
      $okDueno = ($dueno -like '*\kioscoestandar')
      if (-not $okDueno) {
        $motivo = 'la carpeta no quedo creada por el usuario estandar (dueño: "' + $dueno + '"; existe: ' + (Test-Path -LiteralPath $CarpetaOcupada) + '). ' + $script:UltimoAsUser
        Write-Log ('  NO SE PUDO PROBAR la variante: ' + $motivo)
        if ($script:Esc) { [void]$script:Esc.Lineas.Add('NO SE PUDO PROBAR: ' + $Nombre + ' - ' + $motivo) }
        Add-Nota ('Variante "' + $Nombre + '" no se pudo probar: ' + $motivo)
        $script:OkupadaOmitidas++
        & $Limpiar
        return
      }
      Write-Log ('  dueño de la carpeta creada: ' + $dueno)
      [void](Check ($Nombre + ': la carpeta quedó con el usuario estándar como dueño') $okDueno $dueno)
    }
    $antes = @()
    if (Test-Path -LiteralPath $CarpetaOcupada) { $antes = @(Get-ChildItem -LiteralPath $CarpetaOcupada -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) }
    $res = Install-Silencioso -Exe $script:Ctx.Setup -RunId ('okupada' + $script:OkupadaN) -TimeoutMin 6
    [void](Check ($Nombre + ': el instalador termina con el código de FOLDER_NOT_SAFE (11)') ($res.Code -eq 11) ('código ' + $res.Code + ' timeout=' + $res.TimedOut))
    $despues = @()
    if (Test-Path -LiteralPath $CarpetaOcupada) { $despues = @(Get-ChildItem -LiteralPath $CarpetaOcupada -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) }
    [void](Check ($Nombre + ': no se escribió nada en la carpeta okupada') (($antes -join ',') -eq ($despues -join ',')) ('antes [' + ($antes -join ',') + '] después [' + ($despues -join ',') + ']'))
    [void](Check ($Nombre + ': no se creó secretos\ ni kiosco.env ni Program Files\Kiosco') ((-not (Test-Path -LiteralPath (Join-Path $script:PD 'secretos'))) -and (-not (Test-Path -LiteralPath (Join-Path $script:PD 'config'))) -and (-not (Test-Path -LiteralPath $script:PF))))
    [void](Check ($Nombre + ': no se registró ningún servicio') (-not (Get-Service -Name 'kiosco-api', 'kiosco-db' -ErrorAction SilentlyContinue)))
    & $Limpiar
  }
  $pdd = $script:PD
  # 1. Creada por OTRO usuario (estándar): el dueño de la carpeta no es Administradores.
  & $variante 'Carpeta creada por un usuario estándar' {
    $t = Invoke-AsUser -Usuario $std -TimeoutSec 60 -Texto ('New-Item -ItemType Directory -Force -Path "' + $pdd + '" | Out-Null; Salida (''creada='' + (Test-Path -LiteralPath "' + $pdd + '"))')
    Add-Nota ('Creación por el usuario estándar: ' + ($t -replace "[\r\n]+", ' '))
  } { Remove-Item -LiteralPath $pdd -Recurse -Force -ErrorAction SilentlyContinue } $pdd $true
  # 2. Creada por un administrador pero con escritura para Usuarios.
  & $variante 'Carpeta con escritura para Usuarios' {
    New-Item -ItemType Directory -Force -Path $pdd | Out-Null
    & icacls.exe $pdd /grant '*S-1-5-32-545:(OI)(CI)M' | Out-Null
  } { Remove-Item -LiteralPath $pdd -Recurse -Force -ErrorAction SilentlyContinue } $pdd
  # 3. Con un junction (enlace) adentro.
  & $variante 'Carpeta con un enlace (junction) adentro' {
    New-Item -ItemType Directory -Force -Path $pdd | Out-Null
    & cmd.exe /c ('mklink /J "' + $pdd + '\enlace" C:\Windows\Temp') | Out-Null
  } {
    & cmd.exe /c ('rmdir "' + $pdd + '\enlace"') | Out-Null
    Remove-Item -LiteralPath $pdd -Recurse -Force -ErrorAction SilentlyContinue
  } $pdd
  # 4. C:\KioscoCopias creada por un usuario estándar.
  & $variante 'C:\KioscoCopias creada por un usuario estándar' {
    $t = Invoke-AsUser -Usuario $std -TimeoutSec 60 -Texto 'New-Item -ItemType Directory -Force -Path "C:\KioscoCopias" | Out-Null; Salida (''creada='' + (Test-Path -LiteralPath "C:\KioscoCopias"))'
    Add-Nota ('Creación de C:\KioscoCopias por el usuario estándar: ' + ($t -replace "[\r\n]+", ' '))
  } { Remove-Item -LiteralPath 'C:\KioscoCopias' -Recurse -Force -ErrorAction SilentlyContinue } 'C:\KioscoCopias' $true
  if ($script:OkupadaOmitidas -ge 2) { Add-Nota ('Las variantes con usuario estandar no se pudieron probar (' + $script:OkupadaOmitidas + ' de 2).') }
  Remove-UsuarioLocal $std
}

# ---------------------------------------------------------------- B3: instalación interrumpida y vuelta a ejecutar
function Stop-ArbolDeInstalacion {
  foreach ($p in @(Get-Process -Name 'KioscoSetup*' -ErrorAction SilentlyContinue)) { try { $p.Kill() } catch { } }
  Stop-ProcesosPorLinea -Texto 'install.ps1' -Nombre 'powershell.exe'
  Stop-ProcesosPorLinea -Texto 'initdb-sistema.ps1' -Nombre 'powershell.exe'
  foreach ($n in @('initdb', 'postgres', 'psql', 'pg_ctl')) {
    foreach ($p in @(Get-Process -Name $n -ErrorAction SilentlyContinue)) {
      $ruta = ''; try { $ruta = [string]$p.Path } catch { }
      # Solo los de Kiosco: el PostgreSQL del runner no se toca.
      if ($ruta -like ($script:PF + '\*')) { try { $p.Kill() } catch { } }
    }
  }
  foreach ($p in @(Get-Process -Name 'node' -ErrorAction SilentlyContinue)) {
    $ruta = ''; try { $ruta = [string]$p.Path } catch { }
    if ($ruta -like ($script:PF + '\*')) { try { $p.Kill() } catch { } }
  }
  Start-Sleep -Seconds 2
}

function Test-InstalacionInterrumpida {
  Initialize-CiDir
  if (-not (Reset-Kiosco)) { Stop-NoSePudo 'No se pudo dejar la máquina limpia para probar la instalación interrumpida.' }
  $log = Join-Path $env:TEMP 'kiosco-setup-cortada.log'
  $a = ('/ALLUSERS /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /KIOSCOWORKER=1 /RUNID=cortada /LOG="' + $log + '"')
  [void](Start-Process -FilePath $script:Ctx.Setup -ArgumentList $a -PassThru)
  $llego = Wait-Until -TimeoutSec 420 -CadaMs 700 -Condicion { $p = Get-ProgresoActual; (Get-Prop $p 'runId' '') -eq 'cortada' -and [int](Get-Prop $p 'paso' 0) -ge 2 }
  [void](Check 'La instalación llegó al paso 2 (según progreso.json)' ([bool]$llego))
  if (-not $llego) { Stop-ArbolDeInstalacion; return }
  Start-Sleep -Seconds 4
  $pg = Get-ProgresoActual
  Add-Nota ('Se corta la instalación en paso ' + (Get-Prop $pg 'paso' '?') + ' (' + (Get-Prop $pg 'porcentaje' '?') + '%): ' + (Get-Prop $pg 'mensaje' ''))
  Stop-ArbolDeInstalacion
  $inst = Get-Instalacion
  Add-Nota ('Después de cortar: instalacion.json fase=' + (Get-Prop $inst 'fase' '(no existe)') + ', progreso estado=' + (Get-Prop (Get-ProgresoActual) 'estado' '?'))
  [void](Check 'Quedó marcada como incompleta (no LISTA)' ((Get-Prop $inst 'fase' '') -ne 'LISTA'))
  # Volver a ejecutar el instalador: con la interfaz real (botón Continuar); si no se la puede manejar, en silencio.
  $t0 = Get-Date
  $ui = Invoke-InstaladorUI -Exe $script:Ctx.Setup -Boton 'Continuar' -Prefijo 'B3' -EsperarAsistente -TimeoutMin 14
  if (-not $ui.Ok) {
    Add-Nota ('No se pudo completar con la interfaz (' + $ui.Motivo + '): se vuelve a ejecutar en silencio.')
    Close-VentanasKiosco
    $res = Install-Silencioso -Exe $script:Ctx.Setup -RunId 'continuar' -TimeoutMin 14
    [void](Check 'La segunda ejecución (silenciosa) termina con código 0' ($res.Code -eq 0) ('código ' + $res.Code))
  } else {
    Add-Nota ('Segunda ejecución por la interfaz: ' + $ui.Clics + ' clics, texto de bienvenida: ' + $ui.TextoBienvenida)
    [void](Check 'La segunda ejecución por la interfaz llegó al final sin pedir nada más que Continuar' $true)
  }
  Set-Metricas -Minutos (((Get-Date) - $t0).TotalMinutes)
  $port = Get-ApiPort
  [void](Check 'GET /api/health ok' ($port -gt 0 -and (Wait-Until -TimeoutSec 90 -Condicion { Test-Health -Port $port })) ('puerto ' + $port))
  [void](Check 'instalacion.json: fase LISTA' ((Get-Prop (Get-Instalacion) 'fase' '') -eq 'LISTA') ('fase=' + (Get-Prop (Get-Instalacion) 'fase' '?')))
  $p2 = Get-ProgresoActual
  [void](Check 'progreso.json dice ok' ((Get-Prop $p2 'estado' '') -eq 'ok') ('estado=' + (Get-Prop $p2 'estado' '?') + ' error=' + (Get-Prop (Get-Prop $p2 'error' $null) 'codigo' '-')))
  $st = Get-SetupStatus -Port $port
  [void](Check 'setup/status: needsSetup true' ($st -and (Get-Prop $st 'needsSetup' $false) -eq $true))
  foreach ($s in @('kiosco-db', 'kiosco-api')) { $i = Get-ServicioInfo $s; [void](Check ('Servicio ' + $s + ' corriendo') ($i.Existe -and $i.Estado -eq 'Running') ('estado=' + $i.Estado)) }
  Close-VentanasKiosco
}
