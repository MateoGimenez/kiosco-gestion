# Manejo de ventanas con UI Automation (System.Windows.Automation) para probar la interfaz real del instalador.
# Windows PowerShell 5.1. Las ventanas de Inno Setup son de Delphi: clase "TWizardForm" (asistente) y "TSetupForm" (formularios propios).
# Regla: un clic sobre un botón del asistente se manda con BM_CLICK (asíncrono). InvokePattern.Invoke() se queda esperando
# hasta que el programa termina de atender el clic, y "Instalar" no vuelve hasta que termina toda la instalación.

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Get-VentanasRaiz {
  try {
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    return @($root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition))
  } catch { return @() }
}

function Get-Nombre {
  param($El)
  try { return [string]$El.Current.Name } catch { return '' }
}

# Busca una ventana de primer nivel por clase, nombre (con comodines) y/o proceso.
function Find-Ventana {
  param([string]$Clase = '', [string]$Nombre = '', [int]$ProcesoId = 0)
  foreach ($w in (Get-VentanasRaiz)) {
    try {
      $c = $w.Current
      if ($Clase -and $c.ClassName -ne $Clase) { continue }
      if ($Nombre -and ([string]$c.Name) -notlike $Nombre) { continue }
      if ($ProcesoId -gt 0 -and $c.ProcessId -ne $ProcesoId) { continue }
      return $w
    } catch { }
  }
  return $null
}

# Todos los elementos de una ventana (con su nombre limpio, sin el "&" de las teclas rápidas).
function Get-Elementos {
  param($Ventana)
  $r = @()
  if ($null -eq $Ventana) { return $r }
  try {
    $todos = $Ventana.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($e in $todos) {
      try {
        $n = (([string]$e.Current.Name) -replace '&', '').Trim()
        $r += [pscustomobject]@{ El = $e; Nombre = $n; Tipo = $e.Current.ControlType.ProgrammaticName; Clase = [string]$e.Current.ClassName; Fuera = [bool]$e.Current.IsOffscreen }
      } catch { }
    }
  } catch { }
  return $r
}

# $Patron: expresión regular contra el nombre. $Tipo: texto que tiene que estar en ProgrammaticName (Button, Text, CheckBox...).
function Find-Elemento {
  param($Ventana, [string]$Patron, [string]$Tipo = '')
  $cand = @(Get-Elementos $Ventana | Where-Object { $_.Nombre -match $Patron -and (-not $Tipo -or $_.Tipo -like "*$Tipo*") })
  $vis = @($cand | Where-Object { -not $_.Fuera })
  if ($vis.Count -gt 0) { return $vis[0] }
  if ($cand.Count -gt 0) { return $cand[0] }
  return $null
}

function Get-RectVentana {
  # Devuelve @(x, y, ancho, alto) enteros.
  param($El)
  try {
    $r = $El.Current.BoundingRectangle
    if ([double]::IsInfinity($r.X) -or $r.Width -lt 1) { return $null }
    return @([int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height)
  } catch { return $null }
}

function Set-VentanaAlFrente {
  param($Ventana)
  try {
    $h = [IntPtr]$Ventana.Current.NativeWindowHandle
    if ($h -ne [IntPtr]::Zero) { [void][KioscoWin]::ShowWindow($h, 9); [void][KioscoWin]::SetForegroundWindow($h) }
  } catch { }
}

# Captura el rectángulo de la ventana (o la pantalla entera si no se pudo medir).
function Save-CapturaVentana {
  param([string]$Nombre, $Ventana)
  $rect = $null
  if ($Ventana) { Set-VentanaAlFrente $Ventana; Start-Sleep -Milliseconds 400; $rect = Get-RectVentana $Ventana }
  return (Save-Captura -Nombre $Nombre -Rect $rect)
}

# Clic sobre un elemento. Botones con ventana propia: BM_CLICK. Lo demás: clic real del mouse en el centro.
# Devuelve el método usado ("mensaje", "mouse") o $null si no pudo.
function Click-Elemento {
  param($Item, [switch]$SoloMouse)
  if ($null -eq $Item) { return $null }
  $el = $Item.El
  if (-not $SoloMouse) {
    try {
      $h = [IntPtr]$el.Current.NativeWindowHandle
      if ($h -ne [IntPtr]::Zero -and ($Item.Tipo -like '*Button*' -or $Item.Tipo -like '*CheckBox*')) {
        if ([KioscoWin]::PostMessage($h, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)) { return 'mensaje' }
      }
    } catch { }
  }
  try {
    $r = $el.Current.BoundingRectangle
    if (-not [double]::IsInfinity($r.X) -and $r.Width -gt 0) {
      [KioscoWin]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
      return 'mouse'
    }
  } catch { }
  return $null
}

function Get-EstadoCasilla {
  # 'marcada' | 'sin marcar' | 'desconocido'
  param($Item)
  if ($null -eq $Item) { return 'desconocido' }
  try {
    $pat = $null
    if ($Item.El.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) {
      if ($pat.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::On) { return 'marcada' }
      if ($pat.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::Off) { return 'sin marcar' }
    }
  } catch { }
  return 'desconocido'
}

# Todo el texto visible de la ventana (para buscar "paso N de 4" y comprobar mensajes).
function Get-TextoVentana {
  param($Ventana)
  $t = @(Get-Elementos $Ventana | Where-Object { $_.Nombre -ne '' } | ForEach-Object { $_.Nombre })
  return ($t -join ' | ')
}

function Close-VentanasKiosco {
  # Cierra lo que haya quedado abierto de las pruebas (asistentes, formularios propios, lanzador, Edge del lanzador).
  foreach ($n in @('KioscoSetup', 'KioscoSetup.tmp', 'KioscoSetup-nueva', 'KioscoSetup-rota', 'Kiosco', 'unins000', '_unins.tmp')) {
    foreach ($p in @(Get-Process -Name $n -ErrorAction SilentlyContinue)) {
      if ($p.Id -ne $PID) { try { $p.Kill() } catch { } }
    }
  }
  Stop-ProcesosPorLinea -Texto 'Kiosco\Edge' -Nombre 'msedge.exe'
}

# Ventana de primer nivel visible por su título exacto, con la API nativa (no depende de UI Automation).
# Devuelve @{ Hwnd; Clase; Rect = @(x,y,ancho,alto) } o $null.
function Find-VentanaNativa {
  param([string]$Titulo)
  try {
    foreach ($l in [KioscoWin]::Ventanas()) {
      $f = $l -split '\|'
      if ($f.Count -ge 7 -and $f[2].Trim() -eq $Titulo) {
        return @{ Hwnd = [IntPtr][int64]$f[0]; Clase = $f[1]; Rect = @([int]$f[3], [int]$f[4], [int]$f[5], [int]$f[6]) }
      }
    }
  } catch { }
  return $null
}

# Clic (BM_CLICK) en un botón hijo de una ventana nativa, por su texto. Devuelve $true si lo encontró.
function Click-BotonNativo {
  param([IntPtr]$Hwnd, [string]$Texto)
  try {
    foreach ($l in [KioscoWin]::Hijos($Hwnd)) {
      $f = $l -split '\|'
      if ($f.Count -ge 7 -and $f[1].Replace('&', '').Trim() -eq $Texto -and $f[0] -like '*Button*') {
        # El identificador del hijo no viene en la lista: se busca de nuevo con su rectángulo y se hace clic en su centro.
        [KioscoWin]::Click([int]([int]$f[2] + [int]$f[4] / 2), [int]([int]$f[3] + [int]$f[5] / 2))
        return $true
      }
    }
  } catch { }
  return $false
}
