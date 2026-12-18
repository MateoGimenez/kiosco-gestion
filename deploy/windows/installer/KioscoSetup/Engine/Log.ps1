# Registro de la instalación con redacción en dos capas (ADR 009 5.4):
#   1) por construcción: las claves no se pasan nunca al registro ni a argumentos;
#   2) filtro de salida (Protect-LogText): todo texto que llega al registro pasa por acá y se reemplazan por [oculto] los
#      secretos registrados en la sesión y los patrones conocidos.
# El archivo se abre con FileMode.CreateNew (si ya existe, o es un enlace, falla y el instalador frena).

$script:LogWriter = $null
$script:LogPath = $null
# Mensajes de antes de que exista la carpeta del registro (controles previos): se vuelcan al abrirlo.
$script:LogBuffer = New-Object 'System.Collections.Generic.List[string]'

function Protect-LogText {
  [CmdletBinding()]
  [OutputType([string])]
  param([AllowNull()][AllowEmptyString()][string]$Text)
  if ([string]::IsNullOrEmpty($Text)) { return '' }

  # (a) secretos de la sesión, los más largos primero (para que uno no deje a medias a otro).
  $secrets = @(Get-SessionSecretList | Sort-Object { $_.Length } -Descending)
  foreach ($s in $secrets) {
    if (-not [string]::IsNullOrEmpty($s)) { $Text = $Text.Replace($s, '[oculto]') }
  }
  # (b) patrones.
  $Text = [regex]::Replace($Text, '(?i)(postgres(?:ql)?://[^:/\s@]+):[^@\s]+@', '$1:[oculto]@')
  $Text = [regex]::Replace($Text, 'AGE-SECRET-KEY-\S+', '[oculto]')
  $Text = [regex]::Replace($Text, 'SCRAM-SHA-256\$\S+', '[oculto]')
  $Text = [regex]::Replace($Text, '(?i)--superpassword(?:=|\s+)\S+', '--superpassword [oculto]')
  $Text = [regex]::Replace($Text, '(?i)\b(PGPASSWORD|JWT_SECRET|BACKUP_DATABASE_URL|MIGRATION_DATABASE_URL|DATABASE_URL)\s*=[^\r\n]*', '$1=[oculto]')
  $Text
}

function Open-SetupLog {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$LogsDir, [DateTime]$Now = (Get-SetupNow))
  if (-not (Microsoft.PowerShell.Management\Test-Path -LiteralPath $LogsDir -PathType Container)) { throw "No existe la carpeta del registro: $LogsDir" }
  Assert-NotReparsePoint -Path $LogsDir
  $path = [System.IO.Path]::Combine($LogsDir, ('instalacion-{0:yyyyMMdd-HHmmss}.log' -f $Now))
  # CreateNew: si el archivo ya existe (alguien lo preparó) o es un enlace, lanza una excepción y no se escribe nada.
  $stream = New-Object System.IO.FileStream($path, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
  $script:LogWriter = New-Object System.IO.StreamWriter($stream, (New-Object System.Text.UTF8Encoding($false)))
  $script:LogWriter.AutoFlush = $true
  $script:LogPath = $path
  foreach ($line in $script:LogBuffer) { $script:LogWriter.WriteLine($line) }
  $script:LogBuffer.Clear()
  $path
}

# Reabre el MISMO registro para seguir escribiendo (al recargar el módulo desde run\). Solo agrega al final; no crea nada.
function Resume-SetupLog {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  Assert-NotReparsePoint -Path $Path
  $stream = New-Object System.IO.FileStream($Path, [System.IO.FileMode]::Append, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
  $script:LogWriter = New-Object System.IO.StreamWriter($stream, (New-Object System.Text.UTF8Encoding($false)))
  $script:LogWriter.AutoFlush = $true
  $script:LogPath = $Path
}

function Close-SetupLog {
  [CmdletBinding()]
  param()
  if ($null -ne $script:LogWriter) { $script:LogWriter.Dispose(); $script:LogWriter = $null }
}

function Get-SetupLogPath { [OutputType([string])] param() $script:LogPath }

function Write-SetupLog {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Message, [ValidateSet('INFO', 'WARN', 'ERROR', 'STEP', 'OUT')][string]$Level = 'INFO')
  $stamp = (Get-SetupNow).ToString('yyyy-MM-dd HH:mm:ss')
  $safe = Protect-LogText -Text $Message
  foreach ($line in ($safe -split "\r?\n")) {
    $entry = "$stamp [$Level] $line"
    if ($null -ne $script:LogWriter) { $script:LogWriter.WriteLine($entry) } else { $script:LogBuffer.Add($entry) }
  }
}

# Lo que el motor imprime en pantalla y en el registro. Kind: Info, Ok, Warn, Error.
function Write-SetupMessage {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text, [ValidateSet('Info', 'Ok', 'Warn', 'Error')][string]$Kind = 'Info')
  $safe = Protect-LogText -Text $Text
  $color = switch ($Kind) { 'Ok' { 'Green' } 'Warn' { 'Yellow' } 'Error' { 'Red' } default { 'Gray' } }
  Write-SetupHost -Text $safe -Color $color
  $level = switch ($Kind) { 'Warn' { 'WARN' } 'Error' { 'ERROR' } default { 'INFO' } }
  Write-SetupLog -Message $safe -Level $level
}
