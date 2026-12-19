# Base de las pruebas del instalador en Windows (ADR 009 sección 15). Windows PowerShell 5.1.
# Marco de escenarios (cada uno en try/catch y con tiempo máximo), registro con hora, capturas de pantalla,
# procesos y escritura de resultados. No usa StrictMode a propósito: acá importa seguir adelante, no frenar.
# Regla de oro: nunca se escribe una contraseña, clave o secreto en el registro, en un detalle ni en un archivo de salida.

$script:Cfg = @{ Salida = ''; Capturas = ''; Registros = ''; Grupo = ''; LogCorrida = ''; Inicio = (Get-Date); PresupuestoMin = 62 }
$script:Resultados = New-Object Collections.Generic.List[object]
$script:Esc = $null
$script:SecretosCI = New-Object Collections.Generic.List[string]
$script:CapturasDisponibles = $true

# ---------------------------------------------------------------- registro
function Write-Log {
  param([string]$Mensaje)
  $line = '[{0:HH:mm:ss}] {1}' -f (Get-Date), $Mensaje
  Write-Host $line
  try { if ($script:Cfg.LogCorrida) { [IO.File]::AppendAllText($script:Cfg.LogCorrida, $line + "`r`n", (New-Object Text.UTF8Encoding($false))) } } catch { }
}

# Todo valor que se registre como "secreto de la prueba" se tacha en cualquier archivo que se copie a la salida.
function Add-SecretoCI {
  param([string]$Valor)
  if ($Valor -and $Valor.Length -ge 6 -and -not $script:SecretosCI.Contains($Valor)) { $script:SecretosCI.Add($Valor) }
}

function ConvertTo-TextoLimpio {
  param([string]$Texto)
  if ($null -eq $Texto) { return '' }
  $t = $Texto
  foreach ($s in $script:SecretosCI) { $t = $t.Replace($s, '***') }
  $t = [regex]::Replace($t, '://[^/\s:@]+:[^@\s/]*@', '://***@')
  $t = [regex]::Replace($t, 'AGE-SECRET-KEY-[A-Z0-9-]+', '***')
  $t = [regex]::Replace($t, '(JWT_SECRET\s*[=:]\s*"?)[^\s",*]+', '${1}***')
  return $t
}

function New-ClaveAzar {
  # 24 caracteres con mayúscula, minúscula, número y símbolo (cumple la complejidad de Windows).
  $b = New-Object byte[] 18
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($b) } finally { $rng.Dispose() }
  $s = ([Convert]::ToBase64String($b)).Replace('+', 'x').Replace('/', 'y').Replace('=', '')
  return ($s + 'aA1!zQ')
}

function Write-JsonSinBom {
  param([string]$Ruta, $Objeto)
  $json = $Objeto | ConvertTo-Json -Depth 8
  [IO.File]::WriteAllText($Ruta, $json, (New-Object Text.UTF8Encoding($false)))
}

function Read-J {
  param([string]$Ruta)
  try {
    if (-not (Test-Path -LiteralPath $Ruta)) { return $null }
    $t = [IO.File]::ReadAllText($Ruta, [Text.Encoding]::UTF8)
    if ($t.Trim() -eq '') { return $null }
    return ($t | ConvertFrom-Json)
  } catch { return $null }
}

function Get-Prop {
  param($Obj, [string]$Nombre, $Defecto = $null)
  if ($null -eq $Obj) { return $Defecto }
  $p = $Obj.PSObject.Properties[$Nombre]
  if ($null -eq $p -or $null -eq $p.Value) { return $Defecto }
  return $p.Value
}

# ---------------------------------------------------------------- escenarios
function Get-MinutosRestantes {
  return ($script:Cfg.PresupuestoMin - ((Get-Date) - $script:Cfg.Inicio).TotalMinutes)
}

function Assert-Plazo {
  if ($script:Esc -and (Get-Date) -gt $script:Esc.Limite) { throw ('TIMEOUT|' + $script:Esc.MaxMin) }
}

# Corta el escenario como "no se pudo probar" (falta algo que la prueba necesita; no es una falla del instalador).
function Stop-NoSePudo {
  param([string]$Motivo)
  throw ('NOSEPUDO|' + $Motivo)
}

function Add-Nota {
  param([string]$Texto)
  $t = ConvertTo-TextoLimpio $Texto
  Write-Log ('  nota: ' + $t)
  if ($script:Esc) { [void]$script:Esc.Lineas.Add('NOTA: ' + $t); [void]$script:Esc.Notas.Add($t) }
}

# Una verificación. $Ok tiene que ser $true o $false (nada de objetos).
function Check {
  param([string]$Descripcion, $Ok, [string]$Detalle = '', [switch]$PassThru)
  $bien = ($Ok -eq $true)
  $d = ConvertTo-TextoLimpio $Detalle
  if ($bien) {
    Write-Log ('  [OK]    ' + $Descripcion)
    if ($script:Esc) { [void]$script:Esc.Lineas.Add('OK: ' + $Descripcion) }
  } else {
    $txt = $Descripcion; if ($d -ne '') { $txt = $Descripcion + ' (' + $d + ')' }
    Write-Log ('  [FALLA] ' + $txt)
    if ($script:Esc) { [void]$script:Esc.Lineas.Add('FALLA: ' + $txt); [void]$script:Esc.Fallas.Add($txt) }
  }
  if ($PassThru) { return $bien }
}

function Set-Metricas {
  param($Clics = $null, $Minutos = $null)
  if (-not $script:Esc) { return }
  if ($null -ne $Clics) { $script:Esc.Clics = $Clics }
  if ($null -ne $Minutos) { $script:Esc.Minutos = [math]::Round([double]$Minutos, 1) }
}

function Invoke-Escenario {
  param([string]$Nombre, [int]$MaxMin, [scriptblock]$Cuerpo)
  Write-Log ('=== ESCENARIO: ' + $Nombre + ' (máximo ' + $MaxMin + ' min) ===')
  $esc = New-Object psobject -Property @{
    Nombre = $Nombre; MaxMin = $MaxMin; Inicio = (Get-Date); Limite = (Get-Date).AddMinutes($MaxMin)
    Lineas = (New-Object Collections.ArrayList); Fallas = (New-Object Collections.ArrayList); Notas = (New-Object Collections.ArrayList)
    Clics = $null; Minutos = $null; Resultado = 'paso'; Capturas = 0; Error = ''
  }
  if ((Get-MinutosRestantes) -lt 3) {
    $esc.Resultado = 'no se pudo probar'
    $esc.Error = 'Se acabó el tiempo total de la corrida antes de empezar este escenario.'
    [void]$script:Resultados.Add($esc)
    Write-Log ('  ' + $esc.Error)
    return
  }
  # El plazo del escenario no puede pasar del presupuesto total de la corrida.
  $tope = (Get-Date).AddMinutes([math]::Max(2, (Get-MinutosRestantes) - 1))
  if ($tope -lt $esc.Limite) { $esc.Limite = $tope }
  $script:Esc = $esc
  $esc.Minutos = $null
  try {
    & $Cuerpo
  } catch {
    $m = [string]$_.Exception.Message
    if ($m -like 'NOSEPUDO|*') {
      $esc.Resultado = 'no se pudo probar'
      $esc.Error = $m.Substring(9)
    } elseif ($m -like 'TIMEOUT|*') {
      $esc.Resultado = 'fallo'
      $esc.Error = 'Superó el tiempo máximo del escenario (' + $m.Substring(8) + ' min).'
    } else {
      $esc.Resultado = 'fallo'
      $linea = ''
      try { $linea = ' en ' + $_.InvocationInfo.ScriptName.Split('\')[-1] + ':' + $_.InvocationInfo.ScriptLineNumber } catch { }
      $esc.Error = 'Error inesperado: ' + (ConvertTo-TextoLimpio $m) + $linea
    }
    Write-Log ('  ' + $esc.Error)
    [void]$esc.Lineas.Add('ERROR: ' + $esc.Error)
  } finally {
    try { Save-Registros -Etiqueta ($Nombre -replace '[^A-Za-z0-9]+', '-').Trim('-') } catch { Write-Log ('  no se pudieron copiar los registros: ' + $_.Exception.Message) }
    $script:Esc = $null
  }
  if ($esc.Resultado -eq 'paso' -and $esc.Fallas.Count -gt 0) { $esc.Resultado = 'fallo' }
  if ($null -eq $esc.Minutos) { $esc.Minutos = [math]::Round(((Get-Date) - $esc.Inicio).TotalMinutes, 1) }
  [void]$script:Resultados.Add($esc)
  Write-Log ('=== ' + $Nombre + ' -> ' + $esc.Resultado + ' (' + $esc.Minutos + ' min) ===')
}

function Wait-Until {
  param([scriptblock]$Condicion, [int]$TimeoutSec = 60, [int]$CadaMs = 500)
  # Los nombres internos llevan prefijo wu: la condición ve las variables de quien llama y no tienen que pisarse.
  $wuFin = (Get-Date).AddSeconds($TimeoutSec)
  while ($true) {
    $wuR = $null
    try { $wuR = & $Condicion } catch { $wuR = $null }
    if ($wuR) { return $wuR }
    if ((Get-Date) -ge $wuFin) { return $null }
    Assert-Plazo
    Start-Sleep -Milliseconds $CadaMs
  }
}

# ---------------------------------------------------------------- capturas de pantalla
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
if (-not ('KioscoWin' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class KioscoWin {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  // Lista "clase|texto|x|y|ancho|alto" de todas las ventanas hijas visibles (controles nativos de Delphi/Win32).
  public static System.Collections.Generic.List<string> Hijos(IntPtr padre) {
    var r = new System.Collections.Generic.List<string>();
    EnumChildWindows(padre, delegate (IntPtr h, IntPtr l) {
      var c = new System.Text.StringBuilder(256); var t = new System.Text.StringBuilder(512);
      GetClassName(h, c, 256); GetWindowText(h, t, 512);
      RECT q; GetWindowRect(h, out q);
      r.Add(c + "|" + t + "|" + q.Left + "|" + q.Top + "|" + (q.Right - q.Left) + "|" + (q.Bottom - q.Top) + "|" + (IsWindowVisible(h) ? 1 : 0));
      return true;
    }, IntPtr.Zero);
    return r;
  }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  // Ventanas de primer nivel visibles: "hwnd|clase|texto|x|y|ancho|alto"
  public static System.Collections.Generic.List<string> Ventanas() {
    var r = new System.Collections.Generic.List<string>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var c = new System.Text.StringBuilder(256); var t = new System.Text.StringBuilder(512);
      GetClassName(h, c, 256); GetWindowText(h, t, 512);
      RECT q; GetWindowRect(h, out q);
      r.Add(h.ToInt64() + "|" + c + "|" + t + "|" + q.Left + "|" + q.Top + "|" + (q.Right - q.Left) + "|" + (q.Bottom - q.Top));
      return true;
    }, IntPtr.Zero);
    return r;
  }
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(80);
    mouse_event(2, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(70);
    mouse_event(4, 0, 0, 0, UIntPtr.Zero);
  }
}
'@
}
try { [void][KioscoWin]::SetProcessDPIAware() } catch { }

function Save-Captura {
  # $Rect: [int[]] @(x, y, ancho, alto) o $null para la pantalla completa. Devuelve la ruta o $null.
  param([string]$Nombre, $Rect = $null)
  if (-not $script:CapturasDisponibles) { return $null }
  try {
    New-Item -ItemType Directory -Force -Path $script:Cfg.Capturas | Out-Null
    $safe = ($Nombre -replace '[^A-Za-z0-9._-]+', '-').Trim('-')
    $ruta = Join-Path $script:Cfg.Capturas ($safe + '.png')
    $vx = [KioscoWin]::GetSystemMetrics(76); $vy = [KioscoWin]::GetSystemMetrics(77)
    $vw = [KioscoWin]::GetSystemMetrics(78); $vh = [KioscoWin]::GetSystemMetrics(79)
    if ($vw -le 0 -or $vh -le 0) { $vx = 0; $vy = 0; $vw = [Windows.Forms.SystemInformation]::PrimaryMonitorSize.Width; $vh = [Windows.Forms.SystemInformation]::PrimaryMonitorSize.Height }
    $x = $vx; $y = $vy; $w = $vw; $h = $vh
    if ($Rect) {
      $x = [int]$Rect[0]; $y = [int]$Rect[1]; $w = [int]$Rect[2]; $h = [int]$Rect[3]
      if ($x -lt $vx) { $w = $w - ($vx - $x); $x = $vx }
      if ($y -lt $vy) { $h = $h - ($vy - $y); $y = $vy }
      if ($x + $w -gt $vx + $vw) { $w = $vx + $vw - $x }
      if ($y + $h -gt $vy + $vh) { $h = $vy + $vh - $y }
      if ($w -lt 20 -or $h -lt 20) { $x = $vx; $y = $vy; $w = $vw; $h = $vh }
    }
    $bmp = New-Object Drawing.Bitmap($w, $h)
    try {
      $g = [Drawing.Graphics]::FromImage($bmp)
      try { $g.CopyFromScreen($x, $y, 0, 0, (New-Object Drawing.Size($w, $h))) } finally { $g.Dispose() }
      $bmp.Save($ruta, [Drawing.Imaging.ImageFormat]::Png)
    } finally { $bmp.Dispose() }
    if ($script:Esc) { $script:Esc.Capturas++ }
    Write-Log ('  captura: ' + $safe + '.png')
    return $ruta
  } catch {
    Write-Log ('  no se pudo capturar la pantalla (' + $safe + '): ' + $_.Exception.Message)
    $script:CapturasDisponibles = $false
    Add-Nota 'No hay escritorio interactivo para capturas de pantalla en este equipo: se siguen las pruebas sin capturas.'
    return $null
  }
}

# ---------------------------------------------------------------- procesos
function Get-ProcesosPorLinea {
  # Procesos cuyo ejecutable o línea de comandos contienen el texto (sin distinguir mayúsculas).
  param([string]$Texto, [string]$Nombre = '')
  $r = @()
  try {
    $todos = @(Get-CimInstance Win32_Process -ErrorAction Stop)
    foreach ($p in $todos) {
      if ($Nombre -and $p.Name -ne $Nombre) { continue }
      $hay = ([string]$p.CommandLine + ' ' + [string]$p.ExecutablePath)
      if ($hay.IndexOf($Texto, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $r += $p }
    }
  } catch { }
  return $r
}

function Stop-ProcesosPorLinea {
  param([string]$Texto, [string]$Nombre = '')
  foreach ($p in (Get-ProcesosPorLinea -Texto $Texto -Nombre $Nombre)) {
    if ($p.ProcessId -eq $PID) { continue }
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; Write-Log ('  proceso terminado: ' + $p.Name + ' ' + $p.ProcessId) } catch { }
  }
}

# Corre un programa y espera con tope. Devuelve @{ Code; TimedOut }.
function Start-Esperar {
  param([string]$Archivo, [string]$Argumentos = '', [int]$TimeoutSec = 600)
  $p = Start-Process -FilePath $Archivo -ArgumentList $Argumentos -PassThru -WindowStyle Hidden
  $fin = (Get-Date).AddSeconds($TimeoutSec)
  while (-not $p.HasExited) {
    if ((Get-Date) -ge $fin) { try { $p.Kill() } catch { }; return @{ Code = -1; TimedOut = $true } }
    Assert-Plazo
    Start-Sleep -Milliseconds 500
  }
  return @{ Code = $p.ExitCode; TimedOut = $false }
}

# Ejecuta un comando de consola y devuelve @{ Code; Out } (sin ventanas).
function Invoke-Cmd {
  param([string]$Archivo, [string[]]$Argumentos = @(), [int]$TimeoutSec = 120, [hashtable]$Env = @{})
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $Archivo
  $psi.Arguments = (($Argumentos | ForEach-Object { if ($_ -match '[\s"]' -or $_ -eq '') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' ')
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  foreach ($k in $Env.Keys) { $psi.EnvironmentVariables[$k] = [string]$Env[$k] }
  $p = New-Object Diagnostics.Process
  $p.StartInfo = $psi
  try { [void]$p.Start() } catch { return @{ Code = -2; Out = ('no se pudo ejecutar: ' + $_.Exception.Message) } }
  $o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
  if (-not $p.WaitForExit($TimeoutSec * 1000)) { try { $p.Kill() } catch { }; return @{ Code = -1; Out = 'tiempo agotado' } }
  $p.WaitForExit()
  return @{ Code = $p.ExitCode; Out = ([string]$o.Result + [string]$e.Result) }
}

function Convert-Ts {
  # El "ts" de los JSON del instalador (ISO UTC). Windows PowerShell 5.1 lo deja como texto; otras versiones, como fecha.
  param($Valor)
  try {
    if ($Valor -is [datetime]) { return $Valor.ToUniversalTime() }
    return [datetime]::Parse([string]$Valor, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
  } catch { return [datetime]::MinValue }
}

# ---------------------------------------------------------------- copia de registros (sin secretos)
# NUNCA se copian secretos\, config\ ni db\. Los textos se copian tachando los valores secretos conocidos.
function Copy-TextoRedactado {
  param([string]$Origen, [string]$Destino, [int]$Lineas = 4000)
  try {
    $ext = [IO.Path]::GetExtension($Origen).ToLowerInvariant()
    if ($ext -notin @('.log', '.txt', '.json', '.out', '.md', '.xml')) { return }
    $fs = New-Object IO.FileStream($Origen, 'Open', 'Read', 'ReadWrite,Delete')
    try {
      $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
      $q = New-Object Collections.Generic.Queue[string]
      while (-not $sr.EndOfStream) { $q.Enqueue($sr.ReadLine()); if ($q.Count -gt $Lineas) { [void]$q.Dequeue() } }
      $txt = ConvertTo-TextoLimpio ($q.ToArray() -join "`r`n")
    } finally { $fs.Dispose() }
    $dir = Split-Path -Parent $Destino
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [IO.File]::WriteAllText($Destino, $txt, (New-Object Text.UTF8Encoding($false)))
  } catch { Write-Log ('  no se pudo copiar ' + $Origen + ': ' + $_.Exception.Message) }
}

function Load-SecretosDeLaInstalacion {
  # Para poder tachar las contraseñas reales de esta corrida en lo que se copia.
  try {
    $s = Read-J (Join-Path $env:ProgramData 'Kiosco\secretos\secretos.json')
    if ($s) { foreach ($n in @('postgres', 'kiosco_owner', 'kiosco_app', 'kiosco_backup', 'kiosco_demo', 'jwt')) { Add-SecretoCI ([string](Get-Prop $s $n '')) } }
  } catch { }
}

function Save-Registros {
  param([string]$Etiqueta = 'general')
  Load-SecretosDeLaInstalacion
  $base = Join-Path $script:Cfg.Registros $Etiqueta
  $pd = Join-Path $env:ProgramData 'Kiosco'
  # estado\ (instalacion.json, progreso.json, reparacion.json, *.log) y logs\ (API, WinSW, registro de Inno).
  foreach ($par in @(@('estado', 'estado'), @('logs', 'logs'))) {
    $src = Join-Path $pd $par[0]
    if (-not (Test-Path -LiteralPath $src)) { continue }
    foreach ($f in @(Get-ChildItem -LiteralPath $src -File -ErrorAction SilentlyContinue)) {
      Copy-TextoRedactado -Origen $f.FullName -Destino (Join-Path (Join-Path $base $par[1]) $f.Name)
    }
  }
  # Registros del instalador en la carpeta temporal y del lanzador.
  foreach ($t in @($env:TEMP, 'C:\Windows\Temp', 'C:\kiosco-ci')) {
    if (-not $t -or -not (Test-Path -LiteralPath $t)) { continue }
    foreach ($f in @(Get-ChildItem -LiteralPath $t -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'Setup Log*' -or $_.Name -like 'kiosco-setup-*' -or $_.Name -like 'kiosco-worker*' -or $_.Name -like 'kiosco-ci-*.out' -or $_.Name -like 'unins*.txt' })) {
      Copy-TextoRedactado -Origen $f.FullName -Destino (Join-Path (Join-Path $base 'inno') $f.Name)
    }
  }
  $lan = Join-Path $env:LOCALAPPDATA 'Kiosco\lanzador.log'
  if (Test-Path -LiteralPath $lan) { Copy-TextoRedactado -Origen $lan -Destino (Join-Path (Join-Path $base 'lanzador') 'lanzador.log') }
}

# ---------------------------------------------------------------- resultados y resumen
function Get-ResultadosFinales {
  $lista = @()
  foreach ($e in $script:Resultados) {
    $partes = @()
    if ($e.Error) { $partes += $e.Error }
    if ($e.Fallas.Count -gt 0) { $partes += ('Fallaron: ' + ($e.Fallas -join '; ')) }
    if ($e.Resultado -eq 'paso') { $partes += ($e.Lineas | Where-Object { $_ -like 'OK:*' } | Measure-Object).Count.ToString() + ' verificaciones correctas' }
    if ($e.Notas.Count -gt 0) { $partes += ('Notas: ' + ($e.Notas -join '; ')) }
    if ($e.Capturas -gt 0) { $partes += ($e.Capturas.ToString() + ' capturas') }
    $detalle = (($partes -join ' | ') -replace "[\r\n]+", ' ')
    if ($detalle.Length -gt 3000) { $detalle = $detalle.Substring(0, 3000) + '…' }
    $lista += [ordered]@{ nombre = $e.Nombre; resultado = $e.Resultado; detalle = $detalle; minutos = $e.Minutos; clics = $e.Clics }
  }
  return $lista
}

function Write-Resultados {
  try {
    New-Item -ItemType Directory -Force -Path $script:Cfg.Salida | Out-Null
    $lista = @(Get-ResultadosFinales)
    $json = [ordered]@{ escenarios = $lista } | ConvertTo-Json -Depth 6
    [IO.File]::WriteAllText((Join-Path $script:Cfg.Salida 'resultados.json'), $json, (New-Object Text.UTF8Encoding($false)))

    $so = ''
    try { $so = (Get-CimInstance Win32_OperatingSystem).Caption } catch { }
    $paso = @($script:Resultados | Where-Object { $_.Resultado -eq 'paso' }).Count
    $fallo = @($script:Resultados | Where-Object { $_.Resultado -eq 'fallo' }).Count
    $no = @($script:Resultados | Where-Object { $_.Resultado -eq 'no se pudo probar' }).Count
    $tot = [math]::Round(((Get-Date) - $script:Cfg.Inicio).TotalMinutes, 1)
    $md = New-Object Text.StringBuilder
    [void]$md.AppendLine('## Instalador en ' + $so + ' (grupo ' + $script:Cfg.Grupo + ')')
    [void]$md.AppendLine('')
    [void]$md.AppendLine("Pasaron **$paso**, fallaron **$fallo**, no se pudieron probar **$no**. Duración total: $tot min.")
    [void]$md.AppendLine('')
    [void]$md.AppendLine('| Escenario | Resultado | Minutos | Clics | Detalle |')
    [void]$md.AppendLine('|---|---|---|---|---|')
    foreach ($x in $lista) {
      $det = ([string]$x.detalle) -replace '\|', '/'
      if ($det.Length -gt 600) { $det = $det.Substring(0, 600) + '…' }
      $cl = ''; if ($null -ne $x.clics) { $cl = [string]$x.clics }
      $mi = ''; if ($null -ne $x.minutos) { $mi = [string]$x.minutos }
      [void]$md.AppendLine('| ' + $x.nombre + ' | ' + $x.resultado + ' | ' + $mi + ' | ' + $cl + ' | ' + $det + ' |')
    }
    [void]$md.AppendLine('')
    [void]$md.AppendLine('### Verificaciones por escenario')
    foreach ($e in $script:Resultados) {
      [void]$md.AppendLine('')
      [void]$md.AppendLine('**' + $e.Nombre + '** - ' + $e.Resultado)
      [void]$md.AppendLine('')
      foreach ($l in $e.Lineas) { [void]$md.AppendLine('- ' + (($l -replace '[\r\n]+', ' ') -replace '\|', '/')) }
    }
    [IO.File]::WriteAllText((Join-Path $script:Cfg.Salida 'resumen.md'), $md.ToString(), (New-Object Text.UTF8Encoding($false)))
  } catch {
    Write-Host ('No se pudieron escribir los resultados: ' + $_.Exception.Message)
  }
}

function Test-IsAdminCI {
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    return (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}
