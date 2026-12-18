# Estado del instalador: C:\kiosco\installer\state.json (ADR 009 5.3). NUNCA guarda claves.
# El estado es un hashtable anidado. Se escribe a un .tmp en la misma carpeta y se renombra (nunca queda a medias).

$script:StateFormatVersion = 1
# Nombres de campo que no pueden guardarse con un valor que no sea true/false (las marcas como edbTempPasswordActive son
# booleanas y están permitidas).
$script:ForbiddenStateKeyPattern = '(?i)(password|passwd|secret|clave|verifier|verificador|private|token|jwt|credential)'

function New-SetupState {
  [CmdletBinding()]
  param([string]$InstallerVersion = '', [string]$Plan = 'install')
  @{
    formatVersion    = $script:StateFormatVersion
    installationId   = [Guid]::NewGuid().ToString()
    installerVersion = $InstallerVersion
    appVersion       = ''
    plan             = $Plan
    mode             = 'online'
    steps            = @{}
    choices          = @{}
    manual           = @{}
    marks            = @{
      pgHbaRecoveryOpen        = $false
      edbTempPasswordActive    = $false
      apiStoppedForRecovery    = $false
      pgServiceOriginalStartMode = ''
    }
  }
}

# Convierte lo que devuelve ConvertFrom-Json (PSCustomObject) en hashtables y arrays comunes.
function ConvertTo-HashtableDeep {
  [CmdletBinding()]
  param([AllowNull()]$InputObject)
  if ($null -eq $InputObject) { return $null }
  if ($InputObject -is [System.Management.Automation.PSCustomObject]) {
    $h = @{}
    foreach ($p in $InputObject.PSObject.Properties) { $h[$p.Name] = ConvertTo-HashtableDeep -InputObject $p.Value }
    return $h
  }
  if ($InputObject -is [System.Array]) {
    $list = @()
    foreach ($item in $InputObject) { $list += , (ConvertTo-HashtableDeep -InputObject $item) }
    return , $list
  }
  $InputObject
}

# Revisa que el estado no tenga nada que parezca una clave: nombres de campo sospechosos con un valor que no es booleano,
# secretos registrados en la sesión y formatos de claves conocidos (age, SCRAM). Lanza una excepción si encuentra algo.
function Assert-StateHasNoSecret {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$State)

  $walk = $null
  $walk = {
    param($node, $path)
    if ($node -is [hashtable]) {
      foreach ($k in $node.Keys) {
        $value = $node[$k]
        if ([string]$k -match $script:ForbiddenStateKeyPattern -and $value -isnot [bool]) {
          throw "El estado no puede guardar el campo '$path$k' (parece una clave)."
        }
        & $walk $value "$path$k."
      }
    } elseif ($node -is [System.Array]) {
      foreach ($item in $node) { & $walk $item $path }
    }
  }
  & $walk $State ''

  $json = ConvertTo-Json -InputObject $State -Depth 10 -Compress
  foreach ($s in @(Get-SessionSecretList)) {
    if (-not [string]::IsNullOrEmpty($s) -and $json.Contains($s)) { throw 'El estado contiene un valor secreto de esta sesión. No se guarda.' }
  }
  if ($json -match 'AGE-SECRET-KEY-|SCRAM-SHA-256\$|age1pq1') { throw 'El estado contiene una clave de age o un verificador SCRAM. No se guarda.' }
}

# Guarda de forma atómica: .tmp en la misma carpeta y renombrar.
function Save-SetupState {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$State, [Parameter(Mandatory = $true)][string]$Path)
  Assert-StateHasNoSecret -State $State
  $json = ConvertTo-Json -InputObject $State -Depth 10
  $tmp = $Path + '.tmp'
  [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
  if ([System.IO.File]::Exists($Path)) { [System.IO.File]::Replace($tmp, $Path, [NullString]::Value) }
  else { [System.IO.File]::Move($tmp, $Path) }
}

# Lee el estado. Devuelve $null si no existe; lanza una excepción si está dañado o no tiene nuestro formato.
function Read-SetupState {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not [System.IO.File]::Exists($Path)) { return $null }
  try {
    $obj = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  } catch {
    throw "El archivo de estado $Path está dañado: $($_.Exception.Message)"
  }
  $state = ConvertTo-HashtableDeep -InputObject $obj
  if ($state -isnot [hashtable] -or $state['formatVersion'] -ne $script:StateFormatVersion -or [string]::IsNullOrEmpty([string]$state['installationId'])) {
    throw "El archivo de estado $Path no tiene el formato del instalador."
  }
  foreach ($k in @('steps', 'choices', 'manual', 'marks')) { if (-not $state.ContainsKey($k) -or $null -eq $state[$k]) { $state[$k] = @{} } }
  $default = (New-SetupState).marks
  foreach ($k in $default.Keys) { if (-not $state.marks.ContainsKey($k)) { $state.marks[$k] = $default[$k] } }
  $state
}

# --- Acceso a los pasos y a las elecciones -----------------------------------------------------------------------------

function Get-StepRecord {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$State, [Parameter(Mandatory = $true)][string]$Id)
  if ($State.steps.ContainsKey($Id)) { return $State.steps[$Id] }
  @{ status = 'Pending'; lastRun = ''; attempts = 0; summary = '' }
}

function Set-StepRecord {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][hashtable]$State, [Parameter(Mandatory = $true)][string]$Id,
    [Parameter(Mandatory = $true)][ValidateSet('Pending', 'Running', 'Done', 'Failed', 'Blocked', 'Skipped')][string]$Status,
    [string]$Summary = '', [switch]$CountAttempt
  )
  $rec = Get-StepRecord -State $State -Id $Id
  $rec = @{ status = $Status; lastRun = (Get-SetupNow).ToString('yyyy-MM-dd HH:mm:ss'); attempts = [int]$rec.attempts; summary = '' }
  if ($CountAttempt) { $rec.attempts = $rec.attempts + 1 }
  # El resumen del último Verify va sin datos sensibles y corto.
  $clean = Protect-LogText -Text $Summary
  if ($clean.Length -gt 300) { $clean = $clean.Substring(0, 300) }
  $rec.summary = $clean
  $State.steps[$Id] = $rec
}

function Get-StateChoice {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$State, [Parameter(Mandatory = $true)][string]$Name, $Default = $null)
  if ($State.choices.ContainsKey($Name)) { return $State.choices[$Name] }
  $Default
}

function Set-StateChoice {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$State, [Parameter(Mandatory = $true)][string]$Name, [AllowNull()]$Value)
  $State.choices[$Name] = $Value
}
