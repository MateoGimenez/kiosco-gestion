<#
  Funciones comunes de los scripts de deploy/windows (ADR 009: secciones 5.1.2, 7.2 y 11, errores 2 y 7, B1 a B4, M2 y M5).
  Windows PowerShell 5.1 y .NET Framework 4.8 (no hay ProcessStartInfo.ArgumentList ni StandardInputEncoding).

  Lo que resuelve:
    - Invoke-NativeCommand: lanza programas con System.Diagnostics.Process SIN redirecciones de PowerShell (nada de 2>&1 ni
      2>$null: en 5.1 con ErrorActionPreference=Stop cortan el script ante cualquier aviso del programa). Argumentos con las
      reglas de comillas de Windows, entrada estándar en UTF-8 sin BOM, salida y error leídos en paralelo, entorno extra SOLO
      para el proceso hijo y carpeta de trabajo fija (no depende de la carpeta donde esté parada la consola).
    - Set-FolderAcl / Set-FileAcl: permisos armados DESDE CERO con .NET (sin icacls), en una sola llamada, y verificados.
    - Invoke-Psql: psql siempre con -X y -v ON_ERROR_STOP=1, la clave solo en el entorno del hijo.

  Prohibido en este archivo y en todo deploy/windows (lo controla un test de Pester): Invoke-Expression, [scriptblock]::Create,
  Add-Type y 2>&1 / 2>$null sobre programas.
#>
Set-StrictMode -Version Latest

# Carpeta de trabajo por defecto de los procesos hijos: System32 existe siempre y no es la carpeta de nadie.
function Get-DefaultWorkingDirectory {
  Join-Path $env:SystemRoot 'System32'
}

# --- Argumentos --------------------------------------------------------------------------------------------------------

# Arma UN argumento de la línea de comandos con las reglas de CommandLineToArgvW (las que usan .NET y casi todos los programas):
# se encierra entre comillas si tiene espacios, tabulaciones o comillas, las comillas internas llevan barra invertida y las
# barras invertidas que preceden a una comilla (o al final, antes de la comilla de cierre) se duplican.
function ConvertTo-CommandLineArgument {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Argument)

  if ($Argument.Length -eq 0) { return '""' }
  if ($Argument -notmatch '[\s"]') { return $Argument }

  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $backslashes = 0
  foreach ($ch in $Argument.ToCharArray()) {
    if ($ch -eq [char]'\') {
      $backslashes++
    } elseif ($ch -eq [char]'"') {
      # Las barras previas se duplican y la comilla se escapa.
      [void]$sb.Append('\', ($backslashes * 2 + 1))
      [void]$sb.Append('"')
      $backslashes = 0
    } else {
      if ($backslashes -gt 0) { [void]$sb.Append('\', $backslashes); $backslashes = 0 }
      [void]$sb.Append($ch)
    }
  }
  # Barras al final: se duplican porque van pegadas a la comilla de cierre.
  if ($backslashes -gt 0) { [void]$sb.Append('\', ($backslashes * 2)) }
  [void]$sb.Append('"')
  $sb.ToString()
}

# Reemplaza cada valor secreto por *** en un texto (para errores, salida y mensajes de depuración).
function Protect-SecretText {
  [CmdletBinding()]
  [OutputType([string])]
  param([AllowNull()][AllowEmptyString()][string]$Text, [string[]]$SecretValue)

  if ($null -eq $Text) { return '' }
  foreach ($secret in @($SecretValue)) {
    if (-not [string]::IsNullOrEmpty($secret)) { $Text = $Text.Replace($secret, '***') }
  }
  $Text
}

# --- Procesos hijos ----------------------------------------------------------------------------------------------------

<#
  Lanza un programa y devuelve [pscustomobject] con ExitCode, Output, Error y TimedOut. El éxito se decide SOLO por el código
  de salida (con -ThrowOnError, un código distinto de 0 lanza una excepción).
    -StdIn            Texto que se escribe en la entrada estándar, en UTF-8 sin BOM (así llegan bien los acentos y las eñes).
    -Environment      Variables de entorno EXTRA para ese proceso (valor $null = quitarla). Nunca se toca $env: de la sesión.
    -SecretValue      Textos que nunca deben verse (claves): se reemplazan por *** en errores, salida devuelta y eco.
    -WorkingDirectory Por defecto System32; si hace falta otra (por ejemplo la carpeta de la app para npm), se pasa explícita.
    -Echo             Muestra la salida a medida que llega (ya redactada) además de devolverla.
    -TimeoutSeconds   0 = sin límite. Si vence, se mata el proceso (y sus hijos) y TimedOut = $true.
#>
function Invoke-NativeCommand {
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
    [int]$TimeoutSeconds = 0
  )

  # Se resuelve el programa por nombre (por ejemplo npm.cmd en el PATH) para no depender de cómo busca .NET.
  $resolved = $FilePath
  if (-not [IO.Path]::IsPathRooted($FilePath)) {
    $cmd = Get-Command -Name $FilePath -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $cmd) { throw "No se encontró el programa '$FilePath'." }
    $resolved = $cmd.Source
  }
  if ($WorkingDirectory -eq '') { $WorkingDirectory = Get-DefaultWorkingDirectory }

  $argLine = (@($ArgumentList) | ForEach-Object { ConvertTo-CommandLineArgument -Argument ([string]$_) }) -join ' '

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $resolved
  $psi.Arguments = $argLine
  $psi.WorkingDirectory = $WorkingDirectory
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardInput = $true   # siempre: así el hijo nunca queda esperando la consola
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $psi.StandardOutputEncoding = $utf8NoBom
  $psi.StandardErrorEncoding = $utf8NoBom
  # El entorno del hijo parte de una copia del de la sesión; lo extra se agrega solo acá.
  foreach ($key in $Environment.Keys) {
    if ($null -eq $Environment[$key]) { [void]$psi.EnvironmentVariables.Remove([string]$key) }
    else { $psi.EnvironmentVariables[[string]$key] = [string]$Environment[$key] }
  }

  $shown = Protect-SecretText -Text "$resolved $argLine" -SecretValue $SecretValue
  Write-Verbose "Ejecutando: $shown"

  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  $outSb = New-Object System.Text.StringBuilder
  $errSb = New-Object System.Text.StringBuilder
  $timedOut = $false
  # .NET Framework crea el StreamWriter de la entrada estándar con Console.InputEncoding y AutoFlush = true: si la consola está
  # en UTF-8 CON marca (página 65001, como en un runner de CI o con la opción "UTF-8 mundial" de Windows), escribe el BOM
  # (EF BB BF) al arrancar el proceso y el hijo lo recibe como primeros bytes (psql lo vería pegado al SQL). Se cambia a UTF-8
  # SIN marca solo mientras se lanza el proceso y se restaura. Sin consola el cambio no se puede hacer y no hace falta.
  $savedInputEncoding = $null
  try {
    $currentInput = [Console]::InputEncoding
    if ($currentInput.GetPreamble().Length -gt 0) {
      [Console]::InputEncoding = $utf8NoBom
      $savedInputEncoding = $currentInput
    }
  } catch [System.IO.IOException] {
    Write-Verbose 'No hay consola: no se cambia la codificación de la entrada.'
  }
  try {
    try { [void]$proc.Start() } finally {
      if ($null -ne $savedInputEncoding) {
        try { [Console]::InputEncoding = $savedInputEncoding } catch [System.IO.IOException] { Write-Verbose 'No se pudo restaurar la codificación de la consola.' }
      }
    }
    # Lectura asíncrona de las dos salidas ANTES de escribir la entrada: un hijo que escribe mucho no se cuelga.
    $outTask = $proc.StandardOutput.ReadLineAsync()
    $errTask = $proc.StandardError.ReadLineAsync()

    # Entrada estándar: bytes UTF-8 sin BOM directo al BaseStream (.NET 4.8 no tiene StandardInputEncoding).
    try {
      if ($null -ne $StdIn -and $StdIn.Length -gt 0) {
        $bytes = $utf8NoBom.GetBytes($StdIn)
        $proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        $proc.StandardInput.BaseStream.Flush()
      }
    } catch [System.IO.IOException] {
      # El hijo cerró la entrada antes de leer todo: no es un error nuestro; manda el código de salida.
      Write-Verbose 'El proceso cerró la entrada estándar antes de terminar de leerla.'
    } finally {
      try { $proc.StandardInput.Close() } catch [System.IO.IOException] { Write-Verbose 'Entrada ya cerrada.' }
    }

    $deadline = if ($TimeoutSeconds -gt 0) { [DateTime]::UtcNow.AddSeconds($TimeoutSeconds) } else { [DateTime]::MaxValue }
    while ($null -ne $outTask -or $null -ne $errTask) {
      $pending = New-Object 'System.Collections.Generic.List[System.Threading.Tasks.Task]'
      if ($null -ne $outTask) { $pending.Add($outTask) }
      if ($null -ne $errTask) { $pending.Add($errTask) }
      [void][System.Threading.Tasks.Task]::WaitAny($pending.ToArray(), 200)

      if ($null -ne $outTask -and $outTask.IsCompleted) {
        $line = $outTask.Result
        if ($null -eq $line) { $outTask = $null }
        else {
          [void]$outSb.AppendLine($line)
          if ($Echo) { Write-Host (Protect-SecretText -Text $line -SecretValue $SecretValue) }
          $outTask = $proc.StandardOutput.ReadLineAsync()
        }
      }
      if ($null -ne $errTask -and $errTask.IsCompleted) {
        $line = $errTask.Result
        if ($null -eq $line) { $errTask = $null }
        else {
          [void]$errSb.AppendLine($line)
          if ($Echo) { Write-Host (Protect-SecretText -Text $line -SecretValue $SecretValue) }
          $errTask = $proc.StandardError.ReadLineAsync()
        }
      }
      if ([DateTime]::UtcNow -gt $deadline) {
        $timedOut = $true
        # Se mata el proceso principal (los nietos, si los hay, no se tocan).
        try { $proc.Kill() } catch [System.InvalidOperationException] { Write-Verbose 'El proceso ya había terminado.' }
        break
      }
    }
    if (-not $timedOut) { $proc.WaitForExit() }
    $exitCode = if ($timedOut) { -1 } else { $proc.ExitCode }
  } finally {
    $proc.Dispose()
  }

  $result = [pscustomobject]@{
    ExitCode = $exitCode
    Output   = (Protect-SecretText -Text $outSb.ToString() -SecretValue $SecretValue)
    Error    = (Protect-SecretText -Text $errSb.ToString() -SecretValue $SecretValue)
    TimedOut = $timedOut
  }
  if ($ThrowOnError -and $result.ExitCode -ne 0) {
    $why = if ($timedOut) { 'se agotó el tiempo' } else { "terminó con código $($result.ExitCode)" }
    throw "$([IO.Path]::GetFileName($resolved)) $why. $($result.Error.Trim())"
  }
  $result
}

# --- psql --------------------------------------------------------------------------------------------------------------

# Argumentos fijos de psql (M2): -X (sin .psqlrc), ON_ERROR_STOP y -q. Las órdenes SQL van por entrada estándar, nunca por -c.
function Get-PsqlArgumentList {
  [CmdletBinding()]
  [OutputType([string[]])]
  param(
    [Parameter(Mandatory = $true)][string]$User,
    [string]$Database = 'postgres',
    [string]$HostName = '127.0.0.1',
    [int]$Port = 5432,
    [hashtable]$Variable = @{}
  )
  $list = New-Object 'System.Collections.Generic.List[string]'
  foreach ($a in @('-X', '-v', 'ON_ERROR_STOP=1', '-q', '-w', '-h', $HostName, '-p', [string]$Port, '-U', $User, '-d', $Database)) { $list.Add($a) }
  foreach ($name in ($Variable.Keys | Sort-Object)) { $list.Add('-v'); $list.Add("$name=$($Variable[$name])") }
  , $list.ToArray()
}

# Corre psql con el SQL por entrada estándar (UTF-8) y la clave solo en el entorno del proceso hijo (PGPASSWORD).
function Invoke-Psql {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$PsqlPath,
    [Parameter(Mandatory = $true)][string]$User,
    [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Sql,
    [string]$Database = 'postgres',
    [string]$HostName = '127.0.0.1',
    [int]$Port = 5432,
    [hashtable]$Variable = @{},
    [System.Security.SecureString]$Password,
    [switch]$ThrowOnError
  )
  $plain = ''
  $bstr = [IntPtr]::Zero
  try {
    $envExtra = @{ PGCLIENTENCODING = 'UTF8' }
    if ($null -ne $Password) {
      $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Password)
      $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
      $envExtra['PGPASSWORD'] = $plain
    }
    $psqlArgs = Get-PsqlArgumentList -User $User -Database $Database -HostName $HostName -Port $Port -Variable $Variable
    Invoke-NativeCommand -FilePath $PsqlPath -ArgumentList $psqlArgs -StdIn $Sql -Environment $envExtra `
      -SecretValue @($plain) -ThrowOnError:$ThrowOnError
  } finally {
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    $plain = $null
  }
}

# --- Permisos (ACL) ----------------------------------------------------------------------------------------------------

# Convierte una cuenta (SID tipo 'S-1-5-18' o nombre tipo 'NT SERVICE\kiosco-api') en SecurityIdentifier.
function ConvertTo-SidObject {
  [CmdletBinding()]
  [OutputType([System.Security.Principal.SecurityIdentifier])]
  param([Parameter(Mandatory = $true)][string]$Identity)
  if ($Identity -match '^S-\d+(-\d+)+$') { return (New-Object System.Security.Principal.SecurityIdentifier($Identity)) }
  $account = New-Object System.Security.Principal.NTAccount($Identity)
  try {
    [System.Security.Principal.SecurityIdentifier]$account.Translate([System.Security.Principal.SecurityIdentifier])
  } catch [System.Security.Principal.IdentityNotMappedException] {
    throw "No existe la cuenta '$Identity' (si es la del servicio, tiene que estar instalado)."
  }
}

# Una regla de permiso. Rights: FullControl, Modify, ReadAndExecute o Read. Para carpetas se hereda a lo de adentro
# (equivale al (OI)(CI) de icacls) salvo -NoInherit; para archivos no se usa herencia.
function New-AclRule {
  [CmdletBinding()]
  [OutputType([System.Security.AccessControl.FileSystemAccessRule])]
  param(
    [Parameter(Mandatory = $true)][string]$Identity,
    [Parameter(Mandatory = $true)][ValidateSet('FullControl', 'Modify', 'ReadAndExecute', 'Read')][string]$Rights,
    [switch]$NoInherit
  )
  $sid = ConvertTo-SidObject -Identity $Identity
  $inherit = if ($NoInherit) { [System.Security.AccessControl.InheritanceFlags]::None }
  else { [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit' }
  New-Object System.Security.AccessControl.FileSystemAccessRule(
    $sid,
    [System.Security.AccessControl.FileSystemRights]$Rights,
    $inherit,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Allow)
}

function Assert-NotReparsePoint {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  $item = Microsoft.PowerShell.Management\Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "$Path es un enlace (junction, enlace simbólico o punto de montaje). Se rechaza: una persona tiene que resolverlo."
  }
}

# Texto comparable de una regla: cuenta (SID), derechos, herencia y tipo.
function Get-AclRuleKey {
  param($Rule)
  $sid = $Rule.IdentityReference
  if ($sid -isnot [System.Security.Principal.SecurityIdentifier]) {
    $sid = $sid.Translate([System.Security.Principal.SecurityIdentifier])
  }
  # SYNCHRONIZE (0x100000) puede aparecer o no al volver a leer: no cambia el acceso real que se pidió.
  $rights = [int]$Rule.FileSystemRights -band (-bnot 0x100000)
  '{0}|{1}|{2}|{3}|{4}' -f $sid.Value, $rights, [int]$Rule.InheritanceFlags, [int]$Rule.PropagationFlags, [int]$Rule.AccessControlType
}

# Compara lo que quedó en disco con lo pedido: protegida (sin herencia), dueño correcto y exactamente las reglas pedidas.
function Assert-AclMatches {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemAccessRule[]]$Rule,
    [Parameter(Mandatory = $true)][System.Security.Principal.SecurityIdentifier]$OwnerSid
  )
  $acl = Microsoft.PowerShell.Security\Get-Acl -LiteralPath $Path
  if (-not $acl.AreAccessRulesProtected) { throw "ACL de ${Path}: sigue heredando permisos." }
  $ownerNow = $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
  if ($ownerNow -ne $OwnerSid.Value) { throw "ACL de ${Path}: el dueño es $ownerNow y se esperaba $($OwnerSid.Value)." }

  $actual = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object { Get-AclRuleKey -Rule $_ } | Sort-Object)
  $expected = @($Rule | ForEach-Object { Get-AclRuleKey -Rule $_ } | Sort-Object)
  $diff = @(Compare-Object -ReferenceObject $expected -DifferenceObject $actual)
  if ($diff.Count -gt 0) {
    throw ("ACL de ${Path}: no coincide con lo pedido. Diferencias (<= pedido, => encontrado): " + (($diff | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }) -join '; '))
  }
}

# Arma la ACL de una carpeta DESDE CERO (error 2 y A2 del ADR 009):
#   - DirectorySecurity nuevo (sin entradas), protegido (sin herencia) y con SOLO las reglas pedidas;
#   - se aplica con UNA llamada a [IO.Directory]::SetAccessControl: reemplaza todo de una vez, sin un instante con la ACL
#     vacía y sin que sobrevivan entradas explícitas viejas (icacls /inheritance:r + /grant:r no las borra);
#   - rechaza enlaces y verifica después con Get-Acl (si no coincide, lanza una excepción).
# Dueño por defecto: Administradores (S-1-5-32-544).
function Set-FolderAcl {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemAccessRule[]]$Rule,
    [string]$Owner = 'S-1-5-32-544'
  )
  if (-not (Microsoft.PowerShell.Management\Test-Path -LiteralPath $Path -PathType Container)) { throw "No existe la carpeta $Path." }
  Assert-NotReparsePoint -Path $Path
  $ownerSid = ConvertTo-SidObject -Identity $Owner

  $security = New-Object System.Security.AccessControl.DirectorySecurity
  $security.SetAccessRuleProtection($true, $false)
  $security.SetOwner($ownerSid)
  foreach ($r in $Rule) { $security.AddAccessRule($r) }
  [System.IO.Directory]::SetAccessControl($Path, $security)

  Assert-AclMatches -Path $Path -Rule $Rule -OwnerSid $ownerSid
}

# Lo mismo para un archivo (por ejemplo el .env): FileSecurity + [IO.File]::SetAccessControl.
function Set-FileAcl {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemAccessRule[]]$Rule,
    [string]$Owner = 'S-1-5-32-544'
  )
  if (-not (Microsoft.PowerShell.Management\Test-Path -LiteralPath $Path -PathType Leaf)) { throw "No existe el archivo $Path." }
  Assert-NotReparsePoint -Path $Path
  $ownerSid = ConvertTo-SidObject -Identity $Owner

  $security = New-Object System.Security.AccessControl.FileSecurity
  $security.SetAccessRuleProtection($true, $false)
  $security.SetOwner($ownerSid)
  foreach ($r in $Rule) { $security.AddAccessRule($r) }
  [System.IO.File]::SetAccessControl($Path, $security)

  Assert-AclMatches -Path $Path -Rule $Rule -OwnerSid $ownerSid
}

# --- Firewall ----------------------------------------------------------------------------------------------------------

# ¿El puerto está en lo que dice la regla? LocalPort puede ser '5432', '3000-3010', 'Any', 'RPC'... (lista o un solo valor).
# 'Any' NO cuenta: una regla sin puerto concreto se trata por programa, no por puerto.
function Test-PortInSpec {
  [CmdletBinding()]
  [OutputType([bool])]
  param([AllowNull()][string[]]$Spec, [Parameter(Mandatory = $true)][int]$Port)
  foreach ($item in @($Spec)) {
    if ($null -eq $item) { continue }
    foreach ($part in ($item -split ',')) {
      $p = $part.Trim()
      if ($p -match '^(\d+)$') { if ([int]$Matches[1] -eq $Port) { return $true } }
      elseif ($p -match '^(\d+)-(\d+)$') { if ($Port -ge [int]$Matches[1] -and $Port -le [int]$Matches[2]) { return $true } }
    }
  }
  $false
}

Export-ModuleMember -Function @(
  'ConvertTo-CommandLineArgument', 'Protect-SecretText', 'Invoke-NativeCommand',
  'Get-PsqlArgumentList', 'Invoke-Psql',
  'New-AclRule', 'Set-FolderAcl', 'Set-FileAcl', 'Test-PortInSpec',
  # Usadas también por el motor del instalador (installer\KioscoSetup).
  'ConvertTo-SidObject', 'Assert-NotReparsePoint', 'Assert-AclMatches'
)
