# Interfaz de consola (la ÚNICA capa de interfaz, ADR 009 5.1): pantalla con la lista de pasos, preguntas y claves.
# Si algún día se quiere una ventana en vez de consola, se cambia solo este archivo.
#
# Modo de pruebas automáticas (CI): si se llamó a Enable-SetupAnswers, las preguntas se contestan desde una tabla
# (archivo de respuestas de prueba, SIN claves) y las claves de prueba se leen de variables de entorno
# KIOSCO_TEST_SECRET_<CLAVE> (mecanismo solo de pruebas; ver README). El modo de entrega nunca lo habilita.

$script:Answers = $null

# Títulos de los grupos que se ven en pantalla (6.1). La clave es el número de grupo de cada paso.
$script:GroupTitles = @{
  0 = 'Controles previos (administrador, Smart App Control, registro de PowerShell, carpeta C:\kiosco)'
  1 = 'Preparar la PC (zona horaria, región, energía, red privada, usuario del mostrador)'
  2 = 'PostgreSQL 16'
  3 = 'Node 24 y el código'
  4 = 'Base, usuarios y .env'
  5 = 'Migrar y datos iniciales'
  6 = 'Servicio, permisos y firewall'
  7 = 'Clave de las copias (con el dueño y el pendrive)'
  8 = 'Comprobaciones finales'
}

function Enable-SetupAnswers {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Answers)
  $script:Answers = $Answers
}

function Disable-SetupAnswers { [CmdletBinding()] param() $script:Answers = $null }

function Test-SetupAnswersMode { [OutputType([bool])] param() $null -ne $script:Answers }

# Ajustes del MODO DE PRUEBAS (solo existen si hay archivo de respuestas, o sea en el instalador de pruebas; en el de entrega
# vuelve siempre $null). Van en el mismo archivo de respuestas, con la clave "test.<nombre>":
#   test.skipSteps  lista de ids de pasos que no se pueden hacer en un runner de CI (por ejemplo la región del usuario interactivo);
#   test.keyDrive   letra de una unidad que hace de pendrive de la clave (el runner no tiene unidades extraíbles).
function Get-SetupTestSetting {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name)
  if (-not (Test-SetupAnswersMode)) { return $null }
  $key = "test.$Name"
  if (-not $script:Answers.ContainsKey($key)) { return $null }
  $script:Answers[$key]
}

function Get-SetupAnswer {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Key)
  if (-not $script:Answers.ContainsKey($Key)) { throw "Falta la respuesta '$Key' en el archivo de respuestas de prueba." }
  $script:Answers[$Key]
}

# Todo lo que se muestra pasa por acá (así una prueba lo puede simular y el modo sin consola no falla).
function Write-SetupHost {
  [CmdletBinding()]
  param([AllowEmptyString()][string]$Text, [string]$Color = 'Gray')
  Microsoft.PowerShell.Utility\Write-Host $Text -ForegroundColor $Color
}

function Assert-SetupConsole {
  if (-not (Test-SetupAnswersMode) -and -not [Environment]::UserInteractive) {
    throw 'El instalador necesita una consola para hacer preguntas.'
  }
}

# Pregunta de texto (la respuesta se ve).
function Read-SetupText {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Key, [Parameter(Mandatory = $true)][string]$Prompt, [string]$Default = '')
  if (Test-SetupAnswersMode) { return [string](Get-SetupAnswer -Key $Key) }
  Assert-SetupConsole
  $suffix = if ($Default -ne '') { " [$Default]" } else { '' }
  $answer = Microsoft.PowerShell.Utility\Read-Host "$Prompt$suffix"
  if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }
  $answer.Trim()
}

# Elegir entre opciones: Choices es una lista de @{ Value = 'x'; Label = 'texto' }. Devuelve el Value.
function Read-SetupChoice {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Key, [Parameter(Mandatory = $true)][string]$Prompt, [Parameter(Mandatory = $true)][hashtable[]]$Choices)
  if (Test-SetupAnswersMode) {
    $v = [string](Get-SetupAnswer -Key $Key)
    if (@($Choices | Where-Object { $_.Value -eq $v }).Count -eq 0) { throw "La respuesta '$v' de '$Key' no es una de las opciones." }
    return $v
  }
  Assert-SetupConsole
  Write-SetupHost -Text $Prompt -Color 'White'
  for ($i = 0; $i -lt $Choices.Count; $i++) { Write-SetupHost -Text ("  {0}) {1}" -f ($i + 1), $Choices[$i].Label) }
  while ($true) {
    $raw = Microsoft.PowerShell.Utility\Read-Host 'Número'
    $n = 0
    if ([int]::TryParse($raw, [ref]$n) -and $n -ge 1 -and $n -le $Choices.Count) { return [string]$Choices[$n - 1].Value }
    Write-SetupHost -Text 'Escribí uno de los números de la lista.' -Color 'Yellow'
  }
}

# Sí o no.
function Confirm-SetupAction {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][string]$Key, [Parameter(Mandatory = $true)][string]$Prompt, [bool]$Default = $false)
  if (Test-SetupAnswersMode) { return [bool](Get-SetupAnswer -Key $Key) }
  Assert-SetupConsole
  $hint = if ($Default) { 'S/n' } else { 's/N' }
  while ($true) {
    $raw = (Microsoft.PowerShell.Utility\Read-Host "$Prompt ($hint)").Trim().ToLowerInvariant()
    if ($raw -eq '') { return $Default }
    if ($raw -in @('s', 'si', 'sí', 'y', 'yes')) { return $true }
    if ($raw -in @('n', 'no')) { return $false }
  }
}

# Confirmación fuerte: hay que escribir una palabra exacta (por ejemplo RECUPERAR).
function Confirm-SetupWord {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][string]$Key, [Parameter(Mandatory = $true)][string]$Prompt, [Parameter(Mandatory = $true)][string]$Word)
  if (Test-SetupAnswersMode) { return ([string](Get-SetupAnswer -Key $Key) -ceq $Word) }
  Assert-SetupConsole
  $raw = Microsoft.PowerShell.Utility\Read-Host $Prompt
  $raw.Trim() -ceq $Word
}

# Una clave, sin mostrarla (Read-Host -AsSecureString: no va al historial ni a la transcripción).
function Read-SetupSecret {
  [CmdletBinding()]
  [OutputType([System.Security.SecureString])]
  param([Parameter(Mandatory = $true)][string]$Key, [Parameter(Mandatory = $true)][string]$Prompt)
  if (Test-SetupAnswersMode) {
    # Mecanismo SOLO de pruebas: la clave de prueba sale de una variable de entorno, nunca del archivo de respuestas.
    $envName = 'KIOSCO_TEST_SECRET_' + (($Key.ToUpperInvariant()) -replace '[^A-Z0-9]', '_')
    $value = [Environment]::GetEnvironmentVariable($envName)
    if ([string]::IsNullOrEmpty($value)) { throw "Falta la clave de prueba $envName." }
    return (ConvertTo-SecureStringFromPlain -Text $value)
  }
  Assert-SetupConsole
  Microsoft.PowerShell.Utility\Read-Host -Prompt $Prompt -AsSecureString
}

# Una clave NUEVA: se pide dos veces y se valida con -Validate (scriptblock que recibe la SecureString y devuelve
# Valid/Reason). Después de 5 intentos fallidos lanza una excepción. La registra en la lista de secretos.
function Read-SetupNewSecret {
  [CmdletBinding()]
  [OutputType([System.Security.SecureString])]
  param(
    [Parameter(Mandatory = $true)][string]$Key,
    [Parameter(Mandatory = $true)][string]$Prompt,
    [Parameter(Mandatory = $true)][scriptblock]$Validate
  )
  for ($try = 1; $try -le 5; $try++) {
    $first = Read-SetupSecret -Key $Key -Prompt $Prompt
    $check = & $Validate $first
    if (-not $check.Valid) {
      if (Test-SetupAnswersMode) { throw "La clave de prueba '$Key' no es válida: $($check.Reason)" }
      Write-SetupHost -Text $check.Reason -Color 'Yellow'
      continue
    }
    if (-not (Test-SetupAnswersMode)) {
      $second = Read-SetupSecret -Key "$Key.repeat" -Prompt 'Repetila para confirmar'
      $a = ConvertTo-PasswordBytes -Password $first
      $b = ConvertTo-PasswordBytes -Password $second
      try { $same = Test-ByteArrayEqual -A $a -B $b } finally { Clear-ByteArray $a; Clear-ByteArray $b; $second.Dispose() }
      if (-not $same) { Write-SetupHost -Text 'No coinciden. Probá de nuevo.' -Color 'Yellow'; $first.Dispose(); continue }
    }
    Register-SessionSecret -Value (ConvertFrom-SecureStringPlain -Secure $first)
    return $first
  }
  throw 'Demasiados intentos con una clave que no sirve. Volvé a correr el instalador.'
}

# --- Pantalla ---------------------------------------------------------------------------------------------------------

function Get-GroupStatus {
  param([object[]]$Steps, [hashtable]$State, [int]$Group)
  $inGroup = @($Steps | Where-Object { $_.Group -eq $Group })
  if ($inGroup.Count -eq 0) { return $null }
  $statuses = @($inGroup | ForEach-Object { [string](Get-StepRecord -State $State -Id $_.Id).status })
  if ($statuses -contains 'Failed' -or $statuses -contains 'Blocked') { return '!!' }
  if (@($statuses | Where-Object { $_ -notin @('Done', 'Skipped') }).Count -eq 0) {
    if (@($statuses | Where-Object { $_ -eq 'Skipped' }).Count -eq $statuses.Count) { return '--' }
    return 'ok'
  }
  '..'
}

# Dibuja la lista completa con el estado de cada grupo y, si hay un paso en curso, cuál es.
function Show-SetupScreen {
  [CmdletBinding()]
  param([object[]]$Steps, [hashtable]$State, [string]$Version = '', [string]$LogPath = '', [string]$CurrentTitle = '')
  if (-not (Test-SetupAnswersMode) -and $Host.Name -eq 'ConsoleHost') {
    try { Microsoft.PowerShell.Utility\Clear-Host } catch { Write-SetupLog -Message 'No se pudo limpiar la pantalla.' -Level WARN }
  }
  Write-SetupHost -Text " Instalador del kiosco  v$Version" -Color 'Cyan'
  if ($LogPath -ne '') { Write-SetupHost -Text " Registro: $LogPath" -Color 'DarkGray' }
  Write-SetupHost -Text ''
  foreach ($g in (0..8)) {
    $mark = Get-GroupStatus -Steps $Steps -State $State -Group $g
    if ($null -eq $mark) { continue }
    $color = switch ($mark) { 'ok' { 'Green' } '!!' { 'Red' } '--' { 'DarkGray' } default { 'Gray' } }
    $line = " [{0}]  {1}. {2}" -f $mark, $g, $script:GroupTitles[$g]
    if ($CurrentTitle -ne '' -and ($Steps | Where-Object { $_.Group -eq $g -and $_.Title -eq $CurrentTitle })) { $line += "  ->  ahora: $CurrentTitle" }
    Write-SetupHost -Text $line -Color $color
  }
  if ($State.manual.Count -gt 0) {
    $done = @($State.manual.Values | Where-Object { $_ -eq 'done' }).Count
    Write-SetupHost -Text ("       Lista de control a mano: {0} de {1} hechos" -f $done, $State.manual.Count) -Color 'DarkGray'
  }
  Write-SetupHost -Text ''
}
