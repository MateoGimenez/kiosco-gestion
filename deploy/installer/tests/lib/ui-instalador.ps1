# Maneja el asistente REAL de KioscoSetup.exe con UI Automation: cuenta clics y minutos, saca capturas de cada página.
# Textos exactos de kiosco.iss: ventana "Kiosco" (clase TWizardForm), botón "Instalar"/"Actualizar"/"Reparar"/"Continuar",
# vínculo "Opciones avanzadas", páginas de progreso "(paso N de 4)", botón final "Listo" y casilla "Abrir Kiosco".

function Find-VentanaAsistente {
  return (Find-Ventana -Clase 'TWizardForm' -Nombre 'Kiosco')
}

function Find-VentanaEdgeKiosco {
  # Ventana de Edge en modo aplicación abierta por el lanzador (--app=http://127.0.0.1:<puerto>/).
  $pids = @()
  foreach ($p in (Get-ProcesosPorLinea -Texto '--app=http://127.0.0.1' -Nombre 'msedge.exe')) { $pids += [int]$p.ProcessId }
  if ($pids.Count -eq 0) { return $null }
  foreach ($w in (Get-VentanasRaiz)) {
    try {
      $c = $w.Current
      if ($c.ClassName -eq 'Chrome_WidgetWin_1' -and ($pids -contains $c.ProcessId) -and -not $c.IsOffscreen -and $c.BoundingRectangle.Width -gt 200) { return $w }
    } catch { }
  }
  return $null
}

# Devuelve @{ Ok; Motivo; Clics; ClicsAvanzadas; MinutosListo; MinutosTotal; Pasos; Final; LanzadorAbrio; EdgeAbrio; CasillaAbrir; Uac }
function Invoke-InstaladorUI {
  param(
    [string]$Exe, [string]$Boton = 'Instalar', [string]$Prefijo = 'ui', [switch]$ConAvanzadas,
    [switch]$EsperarAsistente, [int]$TimeoutMin = 12
  )
  $r = @{ Ok = $false; Motivo = ''; Clics = 0; ClicsAvanzadas = 0; MinutosListo = $null; MinutosTotal = $null; Pasos = @(); Final = $false; LanzadorAbrio = $false; EdgeAbrio = $false; CasillaAbrir = 'desconocido'; TextoBienvenida = '' }
  Close-VentanasKiosco
  $t0 = Get-Date
  Write-Log ('  UI: doble clic en ' + (Split-Path -Leaf $Exe))
  [void](Start-Process -FilePath $Exe -PassThru)
  $r.Clics = 1   # el doble clic en el .exe
  $w = Wait-Until -TimeoutSec 180 -CadaMs 700 -Condicion { Find-VentanaAsistente }
  if (-not $w) { $r.Motivo = 'La ventana del asistente (Kiosco) no aparecio en 3 minutos.'; Save-Captura -Nombre ($Prefijo + '-sin-ventana') | Out-Null; return $r }
  Write-Log ('  UI: apareció el asistente a los ' + [math]::Round(((Get-Date) - $t0).TotalSeconds) + ' s')
  Start-Sleep -Milliseconds 800
  $w = Find-VentanaAsistente
  $r.TextoBienvenida = Get-TextoVentana $w
  Write-Log ('  UI: bienvenida: ' + $r.TextoBienvenida)
  [void](Save-CapturaVentana -Nombre ($Prefijo + '-1-bienvenida') -Ventana $w)
  if ($r.TextoBienvenida -match 'No pudimos terminar') {
    # La página de error ya estaba al abrir, antes de cualquier clic de la prueba: se corta con el motivo claro.
    $r.Motivo = 'El asistente mostró la página de error apenas se abrió (antes de cualquier clic de la prueba): ' + $r.TextoBienvenida
    return $r
  }

  # Opciones avanzadas: abrir, capturar y cerrar sin cambiar nada (no cuenta en los clics del camino normal).
  if ($ConAvanzadas) {
    $buscarAdv = { $v = Find-Ventana -Nombre 'Opciones avanzadas'; if ($v) { @{ Uia = $v; Nativa = $null } } else { $n = Find-VentanaNativa -Titulo 'Opciones avanzadas'; if ($n) { @{ Uia = $null; Nativa = $n } } else { $null } } }
    $adv = $null
    $link = Find-Elemento $w '^Opciones avanzadas$'
    if ($link) { [void](Click-Elemento $link -SoloMouse); $adv = Wait-Until -TimeoutSec 8 -Condicion $buscarAdv }
    if (-not $adv) {
      # El vínculo es un TNewStaticText: se lo busca como control nativo y se hace clic en su centro.
      $hijos = @()
      try { $hijos = @([KioscoWin]::Hijos([IntPtr]$w.Current.NativeWindowHandle)) } catch { }
      foreach ($h in $hijos) {
        $f = $h -split '\|'
        if ($f.Count -ge 7 -and $f[1].Trim() -eq 'Opciones avanzadas' -and $f[6] -eq '1') {
          Set-VentanaAlFrente $w
          [KioscoWin]::Click([int]([int]$f[2] + [int]$f[4] / 2), [int]([int]$f[3] + [int]$f[5] / 2))
          $adv = Wait-Until -TimeoutSec 8 -Condicion $buscarAdv
          if ($adv) { break }
        }
      }
    }
    if ($adv) {
      $r.ClicsAvanzadas = 1
      Start-Sleep -Milliseconds 600
      $adv = & $buscarAdv
      if ($adv.Uia) { [void](Save-CapturaVentana -Nombre ($Prefijo + '-2-opciones-avanzadas') -Ventana $adv.Uia); $txtAdv = Get-TextoVentana $adv.Uia }
      else { [void](Save-Captura -Nombre ($Prefijo + '-2-opciones-avanzadas') -Rect $adv.Nativa.Rect); $txtAdv = '(ventana nativa ' + $adv.Nativa.Clase + ')' }
      Write-Log ('  UI: opciones avanzadas abierta: ' + $txtAdv)
      # Cancelar: sin cambiar nada.
      $cancelo = $false
      if ($adv.Uia) { $cancel = Find-Elemento $adv.Uia '^Cancelar$' 'Button'; if ($cancel) { [void](Click-Elemento $cancel); $cancelo = $true } }
      if (-not $cancelo -and $adv.Nativa) { $cancelo = Click-BotonNativo -Hwnd $adv.Nativa.Hwnd -Texto 'Cancelar' }
      if (-not $cancelo) { Add-Nota 'No se encontro el boton Cancelar de Opciones avanzadas.' }
      $r.ClicsAvanzadas++
      $cerrada = Wait-Until -TimeoutSec 10 -Condicion { -not (& $buscarAdv) }
      [void](Check 'Opciones avanzadas se cierra con Cancelar antes de seguir' ([bool]$cerrada))
      if (-not $cerrada) { $r.Motivo = 'El dialogo Opciones avanzadas no se cerro con Cancelar.'; Save-Captura -Nombre ($Prefijo + '-2-opciones-avanzadas-sigue-abierta') | Out-Null; return $r }
      $r.AvanzadasTexto = $txtAdv
    } else {
      $r.AvanzadasTexto = ''
      Add-Nota 'No se pudo abrir "Opciones avanzadas" desde la bienvenida (ni UI Automation ni control nativo).'
      Save-Captura -Nombre ($Prefijo + '-2-opciones-avanzadas-NO-ABRIO') | Out-Null
    }
    $w = Find-VentanaAsistente
  }

  # Instalar / Actualizar / Reparar / Continuar.
  $btn = Find-Elemento $w ('^' + $Boton + '$') 'Button'
  if (-not $btn) {
    $r.Motivo = ('No se encontro el boton "' + $Boton + '" en la bienvenida. Texto de la ventana: ' + (Get-TextoVentana $w))
    Save-CapturaVentana -Nombre ($Prefijo + '-sin-boton') -Ventana $w | Out-Null
    return $r
  }
  $m = Click-Elemento $btn
  $r.Clics++
  $r.Clics++   # la pregunta de Windows (UAC): en el runner esta desactivada y no aparece, pero se cuenta igual
  $tClic = Get-Date
  Write-Log ('  UI: clic en "' + $Boton + '" (' + $m + '). La pregunta de Windows no aparece en el runner (UAC desactivado): se cuenta como 1 clic igual.')

  # Progreso: capturas al cambiar de paso y cada ~45 s; espera de la página final y de la API.
  $vistos = @{}; $ultimaCap = Get-Date; $cantPeriodicas = 0; $listo = $null; $limite = (Get-Date).AddMinutes($TimeoutMin)
  $finalW = $null
  while ((Get-Date) -lt $limite) {
    Assert-Plazo
    $w2 = Find-VentanaAsistente
    if ($w2) {
      $txt = Get-TextoVentana $w2
      $mm = [regex]::Match($txt, 'paso (\d) de 4')
      $paso = 0
      if ($mm.Success) { $paso = [int]$mm.Groups[1].Value }
      else { $pg = Get-ProgresoActual; $paso = [int](Get-Prop $pg 'paso' 0) }
      if ($paso -gt 0 -and -not $vistos.ContainsKey($paso)) {
        $vistos[$paso] = $true
        $r.Pasos += $paso
        Write-Log ('  UI: página de progreso, paso ' + $paso + ' de 4 (texto: ' + $(if ($mm.Success) { $mm.Value } else { 'no visible en UI Automation; se usa progreso.json' }) + ')')
        [void](Save-CapturaVentana -Nombre ($Prefijo + '-3-progreso-paso' + $paso) -Ventana $w2)
        $ultimaCap = Get-Date
      } elseif (((Get-Date) - $ultimaCap).TotalSeconds -ge 45 -and $cantPeriodicas -lt 6) {
        $cantPeriodicas++
        [void](Save-CapturaVentana -Nombre ($Prefijo + '-3-progreso-t' + [math]::Round(((Get-Date) - $tClic).TotalSeconds) + 's') -Ventana $w2)
        $ultimaCap = Get-Date
      }
      $fin = Find-Elemento $w2 '^(Listo|Finalizar|Finish)$' 'Button'
      if ($fin -and -not $fin.Fuera -and ($txt -match 'Kiosco est. listo' -or $txt -match 'Abrir Kiosco')) { $finalW = $w2; $r.Final = $true; break }
    }
    if (-not $listo) {
      $inst = Get-Instalacion
      $p = [int](Get-Prop $inst 'apiPort' 0)
      if ($p -gt 0 -and (Get-Prop $inst 'fase' '') -eq 'LISTA' -and (Test-Health -Port $p)) {
        $okAsist = $true
        if ($EsperarAsistente) { $st = Get-SetupStatus -Port $p; $okAsist = [bool]($st -and (Get-Prop $st 'needsSetup' $false)) }
        if ($okAsist) { $listo = Get-Date; $r.MinutosListo = [math]::Round(($listo - $t0).TotalMinutes, 1); Write-Log ('  UI: la API responde y el asistente de primer uso esta disponible a los ' + $r.MinutosListo + ' min') }
      }
    }
    Start-Sleep -Milliseconds 1500
  }
  if (-not $r.Final) {
    $r.Motivo = 'No llego a la pagina final del asistente en ' + $TimeoutMin + ' minutos.'
    Save-Captura -Nombre ($Prefijo + '-sin-final') | Out-Null
    $pg = Get-ProgresoActual
    $r.Motivo += ' progreso.json: estado ' + (Get-Prop $pg 'estado' '?') + ', paso ' + (Get-Prop $pg 'paso' '?') + ', error ' + (Get-Prop (Get-Prop $pg 'error' $null) 'codigo' '-')
    return $r
  }
  # Una vez en la página final, termina de medir la API (si todavia no respondia).
  if (-not $listo) {
    [void](Wait-Until -TimeoutSec 60 -Condicion {
        $p = Get-ApiPort
        $ok = ($p -gt 0 -and (Test-Health -Port $p))
        if ($ok -and $EsperarAsistente) { $st = Get-SetupStatus -Port $p; $ok = [bool]($st -and (Get-Prop $st 'needsSetup' $false)) }
        $ok
      })
    $p = Get-ApiPort
    if ($p -gt 0 -and (Test-Health -Port $p)) { $r.MinutosListo = [math]::Round(((Get-Date) - $t0).TotalMinutes, 1) }
  }
  $r.MinutosTotal = [math]::Round(((Get-Date) - $t0).TotalMinutes, 1)

  # Página final con "Abrir Kiosco" marcado.
  Start-Sleep -Milliseconds 700
  $finalW = Find-VentanaAsistente
  [void](Save-CapturaVentana -Nombre ($Prefijo + '-4-final') -Ventana $finalW)
  $casilla = Find-Elemento $finalW '^Abrir Kiosco'
  $r.CasillaAbrir = Get-EstadoCasilla $casilla
  Write-Log ('  UI: casilla "Abrir Kiosco": ' + $r.CasillaAbrir + ' (' + $(if ($casilla) { 'encontrada' } else { 'no visible en UI Automation' }) + ')')
  $fin = Find-Elemento $finalW '^(Listo|Finalizar|Finish)$' 'Button'
  [void](Click-Elemento $fin)
  $r.Clics++
  Write-Log '  UI: clic en el boton final (Listo)'

  # El lanzador (Kiosco.exe) y Edge en modo aplicación.
  $lan = Wait-Until -TimeoutSec 25 -CadaMs 150 -Condicion { Get-Process -Name 'Kiosco' -ErrorAction SilentlyContinue | Select-Object -First 1 }
  if ($lan) {
    $r.LanzadorAbrio = $true
    $vl = Wait-Until -TimeoutSec 5 -CadaMs 100 -Condicion { Find-Ventana -Nombre 'Kiosco' -ProcesoId $lan.Id }
    if ($vl) { [void](Save-CapturaVentana -Nombre ($Prefijo + '-5-lanzador') -Ventana $vl) }
    else { Add-Nota 'El lanzador abrio pero cerro tan rapido (la API ya respondia) que no se alcanzo a capturar su ventana.' }
  }
  $ew = Wait-Until -TimeoutSec 60 -CadaMs 700 -Condicion { Find-VentanaEdgeKiosco }
  if ($ew) { $r.EdgeAbrio = $true; Start-Sleep -Seconds 3; [void](Save-CapturaVentana -Nombre ($Prefijo + '-6-edge-modo-app') -Ventana (Find-VentanaEdgeKiosco)) }
  elseif ((Get-ProcesosPorLinea -Texto '--app=http://127.0.0.1' -Nombre 'msedge.exe').Count -gt 0) { $r.EdgeAbrio = $true; Save-Captura -Nombre ($Prefijo + '-6-edge-modo-app-pantalla') | Out-Null }
  $r.Ok = $true
  return $r
}
