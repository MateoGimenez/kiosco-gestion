# Todo lo que habla con PostgreSQL: psql (siempre -X, -v ON_ERROR_STOP=1, -q; SQL por entrada estándar, nunca -c; la clave
# solo en el entorno del proceso hijo, 7.2) y la detección de lo instalado (8.3).

$script:PgRoleNamePattern = '^[a-z_][a-z0-9_]*$'

# --- Detección ----------------------------------------------------------------------------------------------------------

# Instalaciones de PostgreSQL en la PC, mirando el registro (HKLM:\SOFTWARE\PostgreSQL\Installations\*) y los servicios.
# No se conecta a nada. Cada una: ServiceName, Version, Major, BaseDir, DataDir.
function Get-PgInstallation {
  [CmdletBinding()]
  param()
  $found = @{}
  $root = 'HKLM:\SOFTWARE\PostgreSQL\Installations'
  foreach ($id in @(Get-SetupRegistrySubKeyName -Path $root)) {
    $key = "$root\$id"
    $svc = [string](Get-SetupRegistryValue -Path $key -Name 'Service ID')
    if ($svc -eq '') { $svc = $id }
    $ver = [string](Get-SetupRegistryValue -Path $key -Name 'Version')
    $found[$svc] = [pscustomobject]@{
      ServiceName = $svc; Version = $ver
      BaseDir = [string](Get-SetupRegistryValue -Path $key -Name 'Base Directory')
      DataDir = [string](Get-SetupRegistryValue -Path $key -Name 'Data Directory')
    }
  }
  foreach ($s in @(Find-SetupServiceByPattern -Pattern 'postgresql*')) {
    $image = Get-SetupServiceImagePath -Name $s.Name
    $data = Get-PgDataDirFromImagePath -ImagePath $image
    if ($found.ContainsKey($s.Name)) {
      # El -D de la línea de comandos del servicio manda sobre el registro (8.3: se confirman las rutas reales).
      if ($data -ne '') { $found[$s.Name].DataDir = $data }
      continue
    }
    $base = ''
    $m = [regex]::Match([string]$image, '(?i)"?([A-Za-z]:\\[^"]*?)\\bin\\pg_ctl\.exe')
    if ($m.Success) { $base = $m.Groups[1].Value }
    $found[$s.Name] = [pscustomobject]@{ ServiceName = $s.Name; Version = ''; BaseDir = $base; DataDir = $data }
  }
  foreach ($e in $found.Values) {
    $major = 0
    $vm = [regex]::Match([string]$e.Version, '^\s*(\d+)')
    if ($vm.Success) { $major = [int]$vm.Groups[1].Value }
    else {
      $sm = [regex]::Match($e.ServiceName, '(\d+)$')
      if ($sm.Success) { $major = [int]$sm.Groups[1].Value }
    }
    $e | Add-Member -NotePropertyName Major -NotePropertyValue $major -PassThru
  }
}

function Get-PgBinPath {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][string]$BaseDir, [Parameter(Mandatory = $true)][string]$Program)
  [System.IO.Path]::Combine($BaseDir, 'bin', $Program)
}

# Borra los registros que deja el instalador de EDB en %TEMP% (pueden tener la clave de un solo uso, 8.1 paso 6).
function Remove-EdbInstallerLog {
  [CmdletBinding()]
  param([string]$TempDir = [System.IO.Path]::GetTempPath())
  $count = 0
  foreach ($pattern in @('install-postgresql*.log', 'bitrock_installer*', 'postgresql-*-installer*.log')) {
    foreach ($f in @([System.IO.Directory]::GetFiles($TempDir, $pattern))) {
      try { [System.IO.File]::Delete($f); $count++ } catch { Write-SetupLog -Message "No se pudo borrar $f." -Level WARN }
    }
  }
  $count
}

# --- psql -------------------------------------------------------------------------------------------------------------

# Corre psql con el SQL por entrada estándar. -Password $null = sin clave (para probar que NO entra): se limpia también
# PGPASSWORD y se apunta PGPASSFILE a un archivo que no existe, para que un pgpass.conf del administrador no ayude.
function Invoke-SetupPsql {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$PsqlPath,
    [Parameter(Mandatory = $true)][string]$User,
    [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Sql,
    [string]$Database = 'postgres',
    [AllowNull()][System.Security.SecureString]$Password = $null,
    [int]$Port = 5432,
    [string]$HostName = '127.0.0.1',
    [hashtable]$Variable = @{},
    [string[]]$ExtraArgument = @(),
    [switch]$ThrowOnError
  )
  $argList = @(Get-PsqlArgumentList -User $User -Database $Database -HostName $HostName -Port $Port -Variable $Variable) + $ExtraArgument
  $plain = ''
  try {
    $envExtra = @{ PGCLIENTENCODING = 'UTF8'; PGPASSWORD = $null; PGPASSFILE = $null; PGSSLMODE = 'disable' }
    if ($null -ne $Password) {
      $plain = ConvertFrom-SecureStringPlain -Secure $Password
      $envExtra['PGPASSWORD'] = $plain
    } else {
      $envExtra['PGPASSFILE'] = [System.IO.Path]::Combine($env:SystemRoot, 'System32', 'kiosco-sin-pgpass.conf')
    }
    Invoke-SetupNative -FilePath $PsqlPath -ArgumentList $argList -StdIn $Sql -Environment $envExtra `
      -SecretValue @($plain) -ThrowOnError:$ThrowOnError
  } finally { $plain = $null }
}

# Consulta que devuelve filas: cada fila es un array de campos (psql -A -t -F '|'). Falla si psql falla.
function Invoke-SetupQuery {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$PsqlPath, [Parameter(Mandatory = $true)][string]$User,
    [Parameter(Mandatory = $true)][string]$Sql, [string]$Database = 'postgres',
    [AllowNull()][System.Security.SecureString]$Password = $null, [int]$Port = 5432
  )
  $r = Invoke-SetupPsql -PsqlPath $PsqlPath -User $User -Sql $Sql -Database $Database -Password $Password -Port $Port `
    -ExtraArgument @('-A', '-t', '-F', '|') -ThrowOnError
  $rows = @()
  foreach ($line in ($r.Output -split "\r?\n")) {
    if ($line.Trim() -eq '') { continue }
    $rows += , ($line -split '\|', -1)
  }
  , $rows
}

# ¿Entra este usuario con esta clave (o sin clave)? Devuelve $true si SELECT 1 anda.
function Test-PgLogin {
  [CmdletBinding()]
  [OutputType([bool])]
  param(
    [Parameter(Mandatory = $true)][string]$PsqlPath, [Parameter(Mandatory = $true)][string]$User,
    [AllowNull()][System.Security.SecureString]$Password = $null, [string]$Database = 'postgres', [int]$Port = 5432
  )
  $r = Invoke-SetupPsql -PsqlPath $PsqlPath -User $User -Sql 'SELECT 1;' -Database $Database -Password $Password -Port $Port -ExtraArgument @('-A', '-t')
  ($r.ExitCode -eq 0 -and $r.Output.Trim() -eq '1')
}

# Pone la clave de un rol con el verificador SCRAM calculado acá (S3): la clave nunca viaja. Las tres primeras líneas
# evitan que la orden quede en el registro de PostgreSQL ni siquiera si falla (M2). Devuelve el verificador (secreto).
function Set-PgRolePassword {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$PsqlPath,
    [Parameter(Mandatory = $true)][string]$AdminUser,
    [AllowNull()][System.Security.SecureString]$AdminPassword,
    [Parameter(Mandatory = $true)][string]$Role,
    [Parameter(Mandatory = $true)][System.Security.SecureString]$NewPassword,
    [string]$Database = 'postgres'
  )
  if ($Role -notmatch $script:PgRoleNamePattern) { throw "Nombre de rol no válido: $Role" }
  $verifier = New-ScramSha256Verifier -Password $NewPassword
  $sql = @(
    "SET log_statement = 'none';",
    'SET log_min_duration_statement = -1;',
    "SET log_min_error_statement = 'panic';",
    "ALTER ROLE $Role PASSWORD '$verifier';",
    ''
  ) -join "`n"
  [void](Invoke-SetupPsql -PsqlPath $PsqlPath -User $AdminUser -Password $AdminPassword -Database $Database -Sql $sql -ThrowOnError)
}

# Texto SQL con acentos y eñes seguro: U&'...' con escapes \XXXX (así no depende de la codificación de la consola).
function ConvertTo-SqlUnicodeLiteral {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text)
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append("U&'")
  foreach ($ch in $Text.ToCharArray()) {
    $code = [int]$ch
    if ($ch -eq "'") { [void]$sb.Append("''") }
    elseif ($ch -eq '\') { [void]$sb.Append('\\') }
    elseif ($code -ge 32 -and $code -lt 127) { [void]$sb.Append($ch) }
    else { [void]$sb.Append(('\{0:X4}' -f $code)) }
  }
  [void]$sb.Append("'")
  $sb.ToString()
}
