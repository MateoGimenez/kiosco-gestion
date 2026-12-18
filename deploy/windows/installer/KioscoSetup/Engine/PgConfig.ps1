# Lectura y edición de postgresql.conf, postgresql.auto.conf, pg_hba.conf y pg_ident.conf (ADR 009 8.3 y ADR 006 2.2).
# Todo es texto en memoria: no toca el disco salvo Read-PgConfTextFile / Write-PgConfTextFile (que conservan el fin de línea).

# Valores de ADR 006 2.2 que el instalador pone en postgresql.conf.
$script:PgExpectedSettings = [ordered]@{
  listen_addresses             = 'localhost'
  password_encryption          = 'scram-sha-256'
  shared_buffers               = '512MB'
  effective_cache_size         = '2GB'
  work_mem                     = '16MB'
  maintenance_work_mem         = '128MB'
  max_connections              = '30'
  timezone                     = 'America/Argentina/Buenos_Aires'
  log_min_duration_statement   = '2000'
}
# Los que no se tocan: tienen que quedar en "on" (NF-18).
$script:PgMustBeOn = @('fsync', 'full_page_writes', 'synchronous_commit')
# Extensiones que guardan o registran el texto de las consultas (M2).
$script:PgForbiddenPreload = @('pg_stat_statements', 'auto_explain', 'pgaudit')

# --- Lectura -----------------------------------------------------------------------------------------------------------

function Read-PgConfTextFile {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
}

# Escribe sin BOM y deja los saltos de línea como estaban.
function Write-PgConfTextFile {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text)
  [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-TextEol {
  [OutputType([string])]
  param([string]$Text)
  if ($Text.Contains("`r`n")) { "`r`n" } else { "`n" }
}

# Una línea de postgresql.conf. Devuelve $null si no tiene nada activo; si no, Name, Value y Kind
# (setting, include, include_if_exists o include_dir).
function ConvertFrom-PgConfLine {
  [CmdletBinding()]
  param([AllowEmptyString()][string]$Line)
  $m = [regex]::Match($Line, "^\s*([A-Za-z_][\w.]*)\s*(?:=\s*|\s+)(?:'((?:[^'\\]|''|\\.)*)'|([^\s#]+))\s*(?:#.*)?$")
  if (-not $m.Success) { return $null }
  $name = $m.Groups[1].Value.ToLowerInvariant()
  if ($m.Groups[2].Success) { $value = $m.Groups[2].Value.Replace("''", "'").Replace('\\', '\') } else { $value = $m.Groups[3].Value }
  $kind = if ($name -in @('include', 'include_if_exists', 'include_dir')) { $name } else { 'setting' }
  [pscustomobject]@{ Name = $name; Value = $value; Kind = $kind }
}

# Todas las entradas activas de un archivo, siguiendo include, include_if_exists e include_dir (rutas relativas a la carpeta
# del archivo que las nombra), en el orden en que PostgreSQL las aplica. Cada entrada: Name, Value, File, Line.
function Get-PgConfEntry {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [int]$Depth = 0)
  if ($Depth -gt 10) { throw "Demasiados include anidados en $Path." }
  $dir = [System.IO.Path]::GetDirectoryName($Path)
  $text = Read-PgConfTextFile -Path $Path
  $n = 0
  foreach ($line in ($text -split "\r?\n")) {
    $n++
    $e = ConvertFrom-PgConfLine -Line $line
    if ($null -eq $e) { continue }
    if ($e.Kind -eq 'setting') {
      [pscustomobject]@{ Name = $e.Name; Value = $e.Value; File = $Path; Line = $n }
      continue
    }
    $target = if ([System.IO.Path]::IsPathRooted($e.Value)) { $e.Value } else { [System.IO.Path]::Combine($dir, $e.Value) }
    switch ($e.Kind) {
      'include' {
        if (-not [System.IO.File]::Exists($target)) { throw "$Path (línea $n): falta el archivo incluido $target." }
        Get-PgConfEntry -Path $target -Depth ($Depth + 1)
      }
      'include_if_exists' {
        if ([System.IO.File]::Exists($target)) { Get-PgConfEntry -Path $target -Depth ($Depth + 1) }
      }
      'include_dir' {
        if (-not [System.IO.Directory]::Exists($target)) { throw "$Path (línea $n): falta la carpeta incluida $target." }
        $files = @([System.IO.Directory]::GetFiles($target, '*.conf') | Where-Object { -not [System.IO.Path]::GetFileName($_).StartsWith('.') } | Sort-Object { $_ } -CaseSensitive)
        foreach ($f in $files) { Get-PgConfEntry -Path $f -Depth ($Depth + 1) }
      }
    }
  }
}

# Lo que PostgreSQL termina usando: postgresql.conf (con sus include) y al final postgresql.auto.conf. Gana la última
# entrada de cada parámetro. Devuelve nombre -> entrada (Value, File, Line).
function Get-PgEffectiveSetting {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$ConfPath, [string]$AutoConfPath = '')
  $all = @(Get-PgConfEntry -Path $ConfPath)
  if ($AutoConfPath -ne '' -and [System.IO.File]::Exists($AutoConfPath)) { $all += @(Get-PgConfEntry -Path $AutoConfPath) }
  $map = @{}
  foreach ($e in $all) { $map[$e.Name] = $e }
  $map
}

# --- Normalización de valores (para comparar "512MB" con lo que muestra SHOW) --------------------------------------------

function ConvertTo-PgComparableValue {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Value, [string]$DefaultClass = '')
  $v = $Value.Trim()
  $m = [regex]::Match($v, '^(-?\d+(?:\.\d+)?)\s*(ms|s|min|h|d|B|kB|MB|GB|TB)?$')
  if (-not $m.Success) { return $v.ToLowerInvariant() }
  $num = [decimal]::Parse($m.Groups[1].Value, [System.Globalization.CultureInfo]::InvariantCulture)
  $unit = $m.Groups[2].Value
  $factor = switch ($unit) {
    'ms' { 1 } 's' { 1000 } 'min' { 60000 } 'h' { 3600000 } 'd' { 86400000 }
    'B' { 1 } 'kB' { 1024 } 'MB' { 1048576 } 'GB' { 1073741824 } 'TB' { 1099511627776 }
    default { 1 }
  }
  $unitClass = if ($unit -in @('ms', 's', 'min', 'h', 'd')) { 't' } elseif ($unit -ne '') { 'b' } else { $DefaultClass }
  '{0}{1}' -f ($num * $factor).ToString([System.Globalization.CultureInfo]::InvariantCulture), $unitClass
}

# ¿El valor leído coincide con el esperado? Un tiempo sin unidad son milisegundos, igual que en PostgreSQL
# (log_min_duration_statement: 2000 es lo mismo que 2s).
function Test-PgValueEqual {
  [OutputType([bool])]
  param([string]$Actual, [string]$Expected, [string]$Name = '')
  $class = if ($Name -eq 'log_min_duration_statement') { 't' } else { '' }
  (ConvertTo-PgComparableValue -Value $Actual -DefaultClass $class) -ceq (ConvertTo-PgComparableValue -Value $Expected -DefaultClass $class)
}

# Parámetros de ADR 006 2.2 cuyo valor efectivo (archivos) no es el esperado. Devuelve la lista de nombres.
function Get-PgSettingMismatch {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Effective)
  $bad = New-Object System.Collections.Generic.List[string]
  foreach ($name in $script:PgExpectedSettings.Keys) {
    if (-not $Effective.ContainsKey($name) -or -not (Test-PgValueEqual -Actual $Effective[$name].Value -Expected $script:PgExpectedSettings[$name] -Name $name)) { $bad.Add($name) }
  }
  foreach ($name in $script:PgMustBeOn) {
    if ($Effective.ContainsKey($name) -and $Effective[$name].Value.ToLowerInvariant() -notin @('on', 'true', 'yes', '1')) { $bad.Add($name) }
  }
  $bad.ToArray()
}

# Entradas de postgresql.auto.conf que no son de la tabla de ADR 006 2.2 (hay que frenar: las revisa el desarrollador).
function Get-PgAutoConfUnknown {
  [CmdletBinding()]
  param([AllowEmptyCollection()][object[]]$Entry = @())
  $known = @($script:PgExpectedSettings.Keys) + $script:PgMustBeOn
  @($Entry | Where-Object { $known -notcontains $_.Name })
}

# Extensiones de shared_preload_libraries que guardan consultas (M2). Devuelve las que están.
function Get-PgPreloadRisk {
  [CmdletBinding()]
  param([AllowNull()][AllowEmptyString()][string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return @() }
  $items = @($Value -split ',' | ForEach-Object { ($_.Trim().Trim('"', "'") -replace '^.*[\\/]', '' -replace '\.(so|dll)$', '').ToLowerInvariant() })
  @($items | Where-Object { $script:PgForbiddenPreload -contains $_ })
}

# Archivado activo (copiaría la base a otro lado). Devuelve textos con lo encontrado.
function Get-PgArchiveRisk {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Effective)
  $found = New-Object System.Collections.Generic.List[string]
  if ($Effective.ContainsKey('archive_mode') -and $Effective['archive_mode'].Value.ToLowerInvariant() -in @('on', 'always', 'true', 'yes', '1')) { $found.Add('archive_mode activo') }
  foreach ($n in @('archive_command', 'archive_library')) {
    if ($Effective.ContainsKey($n) -and -not [string]::IsNullOrWhiteSpace($Effective[$n].Value)) { $found.Add("$n puesto") }
  }
  $found.ToArray()
}

# --- Edición ----------------------------------------------------------------------------------------------------------

function Format-PgConfValue {
  [OutputType([string])]
  param([string]$Value)
  if ($Value -match '^(-?\d+(\.\d+)?(ms|s|min|h|d|B|kB|MB|GB|TB)?|on|off)$') { return $Value }
  "'" + $Value.Replace("'", "''") + "'"
}

# Pone "nombre = valor" en el texto de un postgresql.conf sin perder comentarios ni otras líneas: la primera línea activa del
# parámetro se reemplaza, las repetidas se comentan y, si no había ninguna, se agrega al final.
function Set-PgConfSetting {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text, [Parameter(Mandatory = $true)][string]$Name, [Parameter(Mandatory = $true)][string]$Value)
  $eol = Get-TextEol -Text $Text
  $lines = New-Object 'System.Collections.Generic.List[string]'
  foreach ($l in ($Text -split "\r?\n")) { $lines.Add($l) }
  $key = $Name.ToLowerInvariant()
  $replaced = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $e = ConvertFrom-PgConfLine -Line $lines[$i]
    if ($null -eq $e -or $e.Kind -ne 'setting' -or $e.Name -ne $key) { continue }
    if (-not $replaced) { $lines[$i] = "$Name = $(Format-PgConfValue -Value $Value)  # kiosco (ADR 006 2.2)"; $replaced = $true }
    else { $lines[$i] = '# (kiosco, repetido) ' + $lines[$i] }
  }
  if (-not $replaced) {
    # Antes del último elemento vacío (el texto terminaba con salto de línea).
    $at = if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines.Count - 1 } else { $lines.Count }
    $lines.Insert($at, "$Name = $(Format-PgConfValue -Value $Value)  # kiosco (ADR 006 2.2)")
  }
  $lines -join $eol
}

# --- pg_hba.conf ------------------------------------------------------------------------------------------------------

# Separa una línea de pg_hba.conf en campos (comillas dobles, # de comentario fuera de comillas).
function Split-PgHbaFields {
  [CmdletBinding()]
  param([AllowEmptyString()][string]$Line)
  $fields = New-Object System.Collections.Generic.List[string]
  $sb = New-Object System.Text.StringBuilder
  $inQuote = $false
  $has = $false
  foreach ($ch in $Line.ToCharArray()) {
    if ($ch -eq '"') { $inQuote = -not $inQuote; $has = $true; continue }
    if (-not $inQuote -and $ch -eq '#') { break }
    if (-not $inQuote -and [char]::IsWhiteSpace($ch)) {
      if ($has -or $sb.Length -gt 0) { $fields.Add($sb.ToString()); [void]$sb.Clear(); $has = $false }
      continue
    }
    [void]$sb.Append($ch)
  }
  if ($has -or $sb.Length -gt 0) { $fields.Add($sb.ToString()) }
  $fields.ToArray()
}

# Reglas activas de pg_hba.conf. Soporta tabulaciones y espacios raros, comillas, máscara en campo aparte y las
# directivas include (Kind = 'include'). Cada regla: Type, Database, User, Address, Method, Options, Kind, Line.
function ConvertFrom-PgHbaText {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text)
  $n = 0
  $rules = New-Object System.Collections.Generic.List[object]
  foreach ($line in ($Text -split "\r?\n")) {
    $n++
    $f = @(Split-PgHbaFields -Line $line)
    if ($f.Count -eq 0) { continue }
    $first = $f[0].ToLowerInvariant()
    if ($first -in @('include', 'include_if_exists', 'include_dir')) {
      $rules.Add([pscustomobject]@{ Kind = $first; Type = $first; Database = ''; User = ''; Address = ($f | Select-Object -Skip 1) -join ' '; Method = ''; Options = ''; Line = $n })
      continue
    }
    $type = $first
    if ($type -eq 'local') {
      if ($f.Count -lt 4) { $rules.Add([pscustomobject]@{ Kind = 'invalid'; Type = $type; Database = ''; User = ''; Address = ''; Method = ''; Options = ''; Line = $n }); continue }
      $rules.Add([pscustomobject]@{ Kind = 'rule'; Type = 'local'; Database = $f[1]; User = $f[2]; Address = ''; Method = $f[3].ToLowerInvariant(); Options = (($f | Select-Object -Skip 4) -join ' '); Line = $n })
      continue
    }
    if ($type -notmatch '^host(ssl|nossl|gssenc|nogssenc)?$' -or $f.Count -lt 5) {
      $rules.Add([pscustomobject]@{ Kind = 'invalid'; Type = $type; Database = ''; User = ''; Address = ''; Method = ''; Options = ''; Line = $n }); continue
    }
    $address = $f[3]
    $idx = 4
    # Dirección y máscara en dos campos (por ejemplo "127.0.0.1 255.255.255.255").
    if ($address -notmatch '/' -and $address -notin @('all', 'samehost', 'samenet') -and $f.Count -gt 5 -and $f[4] -match '^[0-9a-fA-F:.]+$' -and $f[4] -match '[.:]') {
      $address = "$address $($f[4])"; $idx = 5
    }
    if ($f.Count -le $idx) { $rules.Add([pscustomobject]@{ Kind = 'invalid'; Type = $type; Database = ''; User = ''; Address = ''; Method = ''; Options = ''; Line = $n }); continue }
    $rules.Add([pscustomobject]@{ Kind = 'rule'; Type = $type; Database = $f[1]; User = $f[2]; Address = $address; Method = $f[$idx].ToLowerInvariant(); Options = (($f | Select-Object -Skip ($idx + 1)) -join ' '); Line = $n })
  }
  $rules.ToArray()
}

# Las tres líneas definitivas de ADR 006 2.2.
function New-PgHbaText {
  [CmdletBinding()]
  [OutputType([string])]
  param([string]$Eol = "`r`n")
  @(
    '# pg_hba.conf del kiosco (ADR 006 2.2). Lo escribe el instalador. Nunca trust ni sspi (salvo la ventana de recuperación).',
    '# TYPE  DATABASE  USER  ADDRESS        METHOD',
    'local   all       all                  scram-sha-256',
    'host    all       all   127.0.0.1/32   scram-sha-256',
    'host    all       all   ::1/128         scram-sha-256',
    ''
  ) -join $Eol
}

function New-PgIdentText {
  [OutputType([string])]
  param([string]$Eol = "`r`n")
  @('# pg_ident.conf del kiosco: sin asignaciones activas. Lo escribe el instalador.', '') -join $Eol
}

# ¿Las reglas son EXACTAMENTE las tres definitivas?
function Test-PgHbaIsFinal {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][object[]]$Rule)
  $active = @($Rule)
  if ($active.Count -ne 3) { return $false }
  $expected = @(
    @{ Type = 'local'; Address = ''; }, @{ Type = 'host'; Address = '127.0.0.1/32' }, @{ Type = 'host'; Address = '::1/128' }
  )
  for ($i = 0; $i -lt 3; $i++) {
    $r = $active[$i]
    if ($r.Kind -ne 'rule' -or $r.Type -ne $expected[$i].Type -or $r.Address -ne $expected[$i].Address) { return $false }
    if ($r.Database -ne 'all' -or $r.User -ne 'all' -or $r.Method -ne 'scram-sha-256' -or $r.Options -ne '') { return $false }
  }
  $true
}

# Reglas con trust o sspi.
function Get-PgHbaTrustRule {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$Rule)
  @($Rule | Where-Object { $_.Kind -eq 'rule' -and $_.Method -in @('trust', 'sspi') })
}

# Para el pg_hba.conf que deja EDB (8.1 paso 3): solo local, 127.0.0.1/32 o ::1/128 y nunca trust. Devuelve los problemas.
function Get-PgHbaLocalOnlyViolation {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$Rule)
  $bad = New-Object System.Collections.Generic.List[string]
  foreach ($r in $Rule) {
    if ($r.Kind -ne 'rule') { $bad.Add("línea $($r.Line): directiva o línea que no se puede revisar ($($r.Type))"); continue }
    if ($r.Method -eq 'trust') { $bad.Add("línea $($r.Line): usa trust") }
    if ($r.Type -ne 'local' -and $r.Address -notin @('127.0.0.1/32', '::1/128', '127.0.0.1', '::1', 'localhost')) {
      $bad.Add("línea $($r.Line): acepta conexiones de $($r.Address)")
    }
  }
  $bad.ToArray()
}

# Línea temporal de la recuperación (8.2): SSPI con asignación o trust, solo base postgres, usuario postgres, 127.0.0.1/32.
function New-PgHbaRecoveryText {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][ValidateSet('sspi', 'trust')][string]$Mode, [string]$Eol = "`r`n")
  $line = if ($Mode -eq 'sspi') { 'host  postgres  postgres  127.0.0.1/32  sspi  map=recuperar  include_realm=1' }
  else { 'host  postgres  postgres  127.0.0.1/32  trust' }
  $head = @('# VENTANA TEMPORAL DE RECUPERACION (instalador del kiosco). Si ves esto, volve a correr el instalador.', $line) -join $Eol
  # Después de la línea temporal van las tres definitivas: nada más queda abierto durante la ventana.
  $head + $Eol + (New-PgHbaText -Eol $Eol)
}

# pg_ident.conf de la recuperación: una sola línea con la cuenta de Windows de quien instala.
function New-PgIdentRecoveryText {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][string]$WindowsAccount, [string]$Eol = "`r`n")
  # WindowsAccount llega como "EQUIPO\usuario"; con include_realm=1 PostgreSQL lo ve como "usuario@EQUIPO".
  $parts = $WindowsAccount -split '\\', 2
  if ($parts.Count -ne 2 -or $parts[0] -eq '' -or $parts[1] -eq '') { throw "La cuenta '$WindowsAccount' no tiene el formato EQUIPO\usuario." }
  $systemName = ('{0}@{1}' -f $parts[1], $parts[0]).Replace('"', '')
  @('# pg_ident.conf TEMPORAL (recuperacion). Solo la cuenta de Windows de quien instala.', ('recuperar  "{0}"  postgres' -f $systemName), '') -join $Eol
}

# Parámetros de pg_ctl / ruta de datos a partir del ImagePath del servicio ("...pg_ctl.exe" runservice -N "postgresql-x64-16" -D "C:\...\data" -w).
function Get-PgDataDirFromImagePath {
  [CmdletBinding()]
  [OutputType([string])]
  param([AllowNull()][string]$ImagePath)
  if ([string]::IsNullOrWhiteSpace($ImagePath)) { return '' }
  $m = [regex]::Match($ImagePath, '(?i)\s-D\s+(?:"([^"]+)"|(\S+))')
  if (-not $m.Success) { return '' }
  if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
}

# Valor de pg_settings (setting + unit, por ejemplo 65536 y "8kB") en la forma comparable de ConvertTo-PgComparableValue.
function Get-PgSettingComparable {
  [CmdletBinding()]
  [OutputType([string])]
  param([AllowEmptyString()][string]$Setting, [AllowEmptyString()][string]$Unit = '')
  if ($Unit -eq '') { return (ConvertTo-PgComparableValue -Value $Setting) }
  $m = [regex]::Match($Unit, '^(\d+)?(B|kB|MB|GB|TB|ms|s|min|h|d)$')
  if (-not $m.Success -or -not ($Setting -match '^-?\d+$')) { return (ConvertTo-PgComparableValue -Value $Setting) }
  $mult = if ($m.Groups[1].Success) { [decimal]$m.Groups[1].Value } else { [decimal]1 }
  $total = [decimal]$Setting * $mult
  ConvertTo-PgComparableValue -Value ('{0}{1}' -f $total.ToString([System.Globalization.CultureInfo]::InvariantCulture), $m.Groups[2].Value)
}
