# Procesos hijos del motor: un envoltorio de Invoke-NativeCommand (lib\KioscoCommon.psm1, la única definición) que
# agrega los secretos de la sesión al redactor y deja el comando, el código de salida y la salida (ya redactada) en el
# registro. Nunca se arma una línea de comandos "a mano" ni se usa 2>&1 / 2>$null.

function Invoke-SetupNative {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$FilePath,
    [string[]]$ArgumentList = @(),
    [AllowNull()][string]$StdIn = $null,
    [hashtable]$Environment = @{},
    [string[]]$SecretValue = @(),
    [string]$WorkingDirectory = '',
    [switch]$Echo,
    [switch]$ThrowOnError,
    [int]$TimeoutSeconds = 0,
    # Para programas cuya salida no debe ir al registro (age-keygen muestra la clave pública entera).
    [switch]$NoLogOutput
  )
  $allSecrets = @($SecretValue) + @(Get-SessionSecretList)
  Write-SetupLog -Message ("Ejecuta: {0} {1}" -f $FilePath, ($ArgumentList -join ' ')) -Level STEP
  $params = @{
    FilePath       = $FilePath
    ArgumentList   = $ArgumentList
    Environment    = $Environment
    SecretValue    = $allSecrets
    TimeoutSeconds = $TimeoutSeconds
  }
  if ($null -ne $StdIn) { $params['StdIn'] = $StdIn }
  if ($WorkingDirectory -ne '') { $params['WorkingDirectory'] = $WorkingDirectory }
  if ($Echo) { $params['Echo'] = $true }
  try {
    $r = Invoke-NativeCommand @params
  } catch {
    Write-SetupLog -Message ("No se pudo ejecutar {0}: {1}" -f $FilePath, $_.Exception.Message) -Level ERROR
    throw
  }
  Write-SetupLog -Message ("Terminó con código {0}{1}" -f $r.ExitCode, $(if ($r.TimedOut) { ' (se agotó el tiempo)' } else { '' })) -Level STEP
  if (-not $NoLogOutput) {
    if ($r.Output.Trim() -ne '') { Write-SetupLog -Message $r.Output.TrimEnd() -Level OUT }
    if ($r.Error.Trim() -ne '') { Write-SetupLog -Message $r.Error.TrimEnd() -Level OUT }
  }
  if ($ThrowOnError -and $r.ExitCode -ne 0) {
    $name = [System.IO.Path]::GetFileName($FilePath)
    $detail = if ($NoLogOutput) { '' } else { ' ' + (Protect-LogText -Text $r.Error.Trim()) }
    throw "$name terminó con código $($r.ExitCode).$detail"
  }
  $r
}

# powershell.exe de 64 bits para lanzar los scripts de deploy\windows desde run\.
function Get-PowerShellExe {
  [OutputType([string])]
  param()
  [System.IO.Path]::Combine($env:SystemRoot, 'System32\WindowsPowerShell\v1.0\powershell.exe')
}

# Corre un .ps1 de run\deploy... en un proceso hijo propio (como lo hace Inno), con -NoProfile.
function Invoke-SetupScript {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$ScriptPath,
    [string[]]$ScriptArgument = @(),
    [hashtable]$Environment = @{},
    [switch]$NoLogOutput,
    [switch]$Echo
  )
  $psArgs = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $ScriptPath) + $ScriptArgument
  Invoke-SetupNative -FilePath (Get-PowerShellExe) -ArgumentList $psArgs -Environment $Environment -NoLogOutput:$NoLogOutput -Echo:$Echo -ThrowOnError
}

# Ruta dentro de deploy\windows de la copia que corre el motor (run\deploy\windows\..., o el repositorio en las pruebas).
function Get-DeployPath {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx, [Parameter(Mandatory = $true)][string]$Relative)
  $dir = [System.IO.Path]::Combine([string]$Ctx.RunRoot, 'deploy\windows')
  if (-not [System.IO.Directory]::Exists($dir)) { $dir = $script:DeployDir }
  [System.IO.Path]::Combine($dir, $Relative)
}

# Programa que usa la consola del instalador (la persona tipea ahí, por ejemplo la clave privada de papel: el instalador
# NUNCA la ve, S6). No se redirige nada y la salida no va al registro; solo el código de salida.
function Invoke-SetupInteractive {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$FilePath, [string[]]$ArgumentList = @(), [string]$WorkingDirectory = '', [hashtable]$Environment = @{})
  $line = (@($ArgumentList) | ForEach-Object { ConvertTo-CommandLineArgument -Argument ([string]$_) }) -join ' '
  Write-SetupLog -Message "Ejecuta con la consola de quien instala: $FilePath $line" -Level STEP
  if ($WorkingDirectory -eq '') { $WorkingDirectory = [System.IO.Path]::Combine($env:SystemRoot, 'System32') }
  $saved = @{}
  foreach ($k in $Environment.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, [string]$Environment[$k], 'Process') }
  try {
    $p = Microsoft.PowerShell.Management\Start-Process -FilePath $FilePath -ArgumentList $line -WorkingDirectory $WorkingDirectory -NoNewWindow -Wait -PassThru
    Write-SetupLog -Message "Terminó con código $($p.ExitCode)" -Level STEP
    $p.ExitCode
  } finally {
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
  }
}
