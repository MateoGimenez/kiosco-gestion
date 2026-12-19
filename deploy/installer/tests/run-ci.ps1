# Escenarios del instalador de Kiosco en GitHub Actions (ADR 009 secciones 6 a 10, 14 y 15). Windows PowerShell 5.1.
# Lo llama .github\workflows\instalador.yml en un runner Windows limpio (administrador, escritorio interactivo):
#   deploy\installer\tests\run-ci.ps1 -Setup <KioscoSetup.exe> -Salida <carpeta> -Grupo A|B
# Grupo A (windows-2025): instalación real con la interfaz (clics y minutos), primer uso por la API, actualización con datos
#   y vuelta atrás, Reparar, desinstalar y reinstalar, informe sin secretos.
# Grupo B (windows-2022): usuario de Windows con espacios y acentos, carpeta okupada, instalación interrumpida.
# Deja en -Salida: resultados.json, resumen.md, capturas\*.png, registros\ (sin secretos: nunca secretos\, config\ ni db\).
# Nunca corta a la mitad: cada escenario va en try/catch con tiempo máximo y sigue con el siguiente. Sale siempre con código 0
# (el workflow lee resultados.json para decidir si falla).
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [Parameter(Mandatory = $true)][string]$Salida,
  [Parameter(Mandatory = $true)][ValidateSet('A', 'B')][string]$Grupo,
  [string]$SetupNueva = '',
  [string]$SetupRota = ''
)
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

. (Join-Path $PSScriptRoot 'lib\base.ps1')
. (Join-Path $PSScriptRoot 'lib\ui.ps1')
. (Join-Path $PSScriptRoot 'lib\kiosco.ps1')
. (Join-Path $PSScriptRoot 'lib\ui-instalador.ps1')
. (Join-Path $PSScriptRoot 'lib\grupo-a.ps1')
. (Join-Path $PSScriptRoot 'lib\grupo-b.ps1')

New-Item -ItemType Directory -Force -Path $Salida | Out-Null
$Salida = (Resolve-Path -LiteralPath $Salida).Path
$script:Cfg.Salida = $Salida
$script:Cfg.Capturas = Join-Path $Salida 'capturas'
$script:Cfg.Registros = Join-Path $Salida 'registros'
$script:Cfg.LogCorrida = Join-Path $Salida 'corrida.log'
$script:Cfg.Grupo = $Grupo
$script:Cfg.Inicio = Get-Date
New-Item -ItemType Directory -Force -Path $script:Cfg.Capturas, $script:Cfg.Registros | Out-Null

function Invoke-Y {
  # Un escenario y, enseguida, los resultados en disco (si el paso del workflow se corta, no se pierde lo ya probado).
  param([string]$Nombre, [int]$MaxMin, [scriptblock]$Cuerpo)
  try { Invoke-Escenario -Nombre $Nombre -MaxMin $MaxMin -Cuerpo $Cuerpo } catch { Write-Log ('Error en el marco de escenarios: ' + $_.Exception.Message) }
  try { Close-VentanasKiosco } catch { }
  Write-Resultados
}

function Invoke-YSiHayInstalacion {
  # Los escenarios 3 a 7 parten de la instalación del 1: si no terminó, no tiene sentido correrlos.
  param([string]$Nombre, [int]$MaxMin, [scriptblock]$Cuerpo)
  if ($script:Ctx.InstaladoOk) { Invoke-Y $Nombre $MaxMin $Cuerpo; return }
  $e = New-Object psobject -Property @{ Nombre = $Nombre; MaxMin = $MaxMin; Inicio = (Get-Date); Limite = (Get-Date); Lineas = (New-Object Collections.ArrayList); Fallas = (New-Object Collections.ArrayList); Notas = (New-Object Collections.ArrayList); Clics = $null; Minutos = 0; Resultado = 'no se pudo probar'; Capturas = 0; Error = 'la instalación del escenario 1 no terminó' }
  [void]$script:Resultados.Add($e)
  Write-Log ('=== ' + $Nombre + ' -> no se pudo probar (la instalación del escenario 1 no terminó) ===')
  Write-Resultados
}

try {
  Write-Log ('Corrida del grupo ' + $Grupo + ' - PowerShell ' + $PSVersionTable.PSVersion + ' - usuario ' + $env:USERNAME + ' - administrador: ' + (Test-IsAdminCI))
  try { Write-Log ('Sistema: ' + (Get-CimInstance Win32_OperatingSystem).Caption + ' ' + (Get-CimInstance Win32_OperatingSystem).Version + ' - sesión interactiva: ' + [Environment]::UserInteractive + ' - sesión ' + $env:SESSIONNAME) } catch { }
  $setupDir = Split-Path -Parent (Resolve-Path -LiteralPath $Setup).Path
  $script:Ctx.Setup = (Resolve-Path -LiteralPath $Setup).Path
  if (-not $SetupNueva) { $SetupNueva = Join-Path $setupDir 'KioscoSetup-nueva.exe' }
  if (-not $SetupRota) { $SetupRota = Join-Path $setupDir 'KioscoSetup-rota.exe' }
  $script:Ctx.SetupNueva = $SetupNueva
  $script:Ctx.SetupRota = $SetupRota
  Write-Log ('Instalador: ' + $script:Ctx.Setup + ' (versión ' + (Get-VersionExe $script:Ctx.Setup) + ')')
  Write-Log ('Variantes: nueva ' + $(if (Test-Path -LiteralPath $SetupNueva) { Get-VersionExe $SetupNueva } else { 'NO ESTA' }) + ', rota ' + $(if (Test-Path -LiteralPath $SetupRota) { Get-VersionExe $SetupRota } else { 'NO ESTA' }))
  Initialize-CiDir
  try {
    $env0 = @('Edge: ' + (Get-EdgePath), ('Node: ' + [string](& node.exe --version 2>&1)), ('Servicios postgresql: ' + ((Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name + '=' + $_.Status }) -join ', ')))
    [IO.File]::WriteAllText((Join-Path $script:Cfg.Registros 'entorno.txt'), ($env0 -join "`r`n"), (New-Object Text.UTF8Encoding($false)))
  } catch { }

  if ($Grupo -eq 'A') {
    Invoke-Y '1. Instalación desde cero con la interfaz real (puertos ocupados y PostgreSQL ajeno)' 24 { Test-InstalacionDesdeCero }
    Invoke-YSiHayInstalacion '3. Primer uso por la API y datos de ejemplo' 14 { Test-PrimerUsoApi }
    Invoke-YSiHayInstalacion '4. Actualización con datos cargados y vuelta atrás' 50 { Test-ActualizacionConDatos }
    Invoke-YSiHayInstalacion '5. Servicio detenido: Reparar y pantallas del lanzador' 18 { Test-ServicioDetenidoReparar }
    Invoke-YSiHayInstalacion '6. Desinstalar conservando los datos y volver a instalar' 24 { Test-DesinstalarYReinstalar }
    Invoke-YSiHayInstalacion '7. Informe para soporte sin secretos' 10 { Test-InformeSinSecretos }
  } else {
    Invoke-Y 'B1. Usuario de Windows con espacios y acentos' 24 { Test-UsuarioConAcentos }
    Invoke-Y 'B2. Carpeta okupada (FOLDER_NOT_SAFE)' 14 { Test-CarpetaOkupada }
    Invoke-Y 'B3. Instalación interrumpida y vuelta a ejecutar' 28 { Test-InstalacionInterrumpida }
  }
} catch {
  Write-Log ('Error general (se escriben igual los resultados): ' + $_.Exception.Message)
} finally {
  try { if ($script:Ctx.Listener -and -not $script:Ctx.Listener.HasExited) { $script:Ctx.Listener.Kill() } } catch { }
  try { Remove-UsuarioLocal $script:Ctx.Std } catch { }
  try { Close-VentanasKiosco } catch { }
  try { Save-Registros -Etiqueta 'final' } catch { }
  Write-Resultados
  Write-Log ('Fin. Resultados en ' + $Salida)
}
exit 0
