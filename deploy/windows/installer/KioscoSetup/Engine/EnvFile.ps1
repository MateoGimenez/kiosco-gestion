# El .env de C:\kiosco\app (ADR 009 6.7). Se crea VACÍO, se le ponen los permisos y recién DESPUÉS se escribe el contenido
# (nunca existe con claves y permisos abiertos). UTF-8 sin BOM con .NET (Set-Content/Out-File en 5.1 pueden agregar BOM).

# Cambia (o agrega) "NOMBRE=valor" en el texto de un .env conservando comentarios y el resto de las líneas.
function Set-EnvText {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text, [Parameter(Mandatory = $true)][hashtable]$Value)
  $eol = Get-TextEol -Text $Text
  $lines = New-Object 'System.Collections.Generic.List[string]'
  foreach ($l in ($Text -split "\r?\n")) { $lines.Add($l) }
  foreach ($name in ($Value.Keys | Sort-Object)) {
    $done = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match ('^\s*' + [regex]::Escape($name) + '\s*=')) {
        if (-not $done) { $lines[$i] = "$name=$($Value[$name])"; $done = $true }
      }
    }
    if (-not $done) {
      $at = if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines.Count - 1 } else { $lines.Count }
      $lines.Insert($at, "$name=$($Value[$name])")
    }
  }
  $lines -join $eol
}

# Valor de una variable del texto de un .env ($null si no está o está vacía).
function Get-EnvTextValue {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text, [Parameter(Mandatory = $true)][string]$Name)
  $m = [regex]::Match($Text, '(?m)^\s*' + [regex]::Escape($Name) + '\s*=(.*?)\r?$')
  if (-not $m.Success) { return $null }
  $v = $m.Groups[1].Value.Trim()
  if ($v -eq '') { return $null }
  $v
}

# Quita usuario y clave de una URL de base de datos y devuelve @{ User; Password; ... } (solo para comprobar conexiones).
function ConvertFrom-DatabaseUrl {
  [CmdletBinding()]
  param([AllowNull()][string]$Url)
  if ([string]::IsNullOrEmpty($Url)) { return $null }
  $m = [regex]::Match($Url, '^postgres(?:ql)?://([^:/@]+):([^@]*)@([^:/]+):(\d+)/([^?]+)')
  if (-not $m.Success) { return $null }
  @{ User = [Uri]::UnescapeDataString($m.Groups[1].Value); Password = [Uri]::UnescapeDataString($m.Groups[2].Value); Host = $m.Groups[3].Value; Port = [int]$m.Groups[4].Value; Database = $m.Groups[5].Value }
}

# Escribe el .env nuevo: (1) si ya había uno, se renombra a .env.no-confiable-<fecha> (nunca se borra ni se usa);
# (2) se crea vacío; (3) permisos (solo Administradores y SYSTEM); (4) recién ahí el contenido.
function Write-KioscoEnvFile {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Content, [DateTime]$Now = (Get-SetupNow))
  if ([System.IO.File]::Exists($Path)) {
    $old = '{0}.no-confiable-{1:yyyyMMdd-HHmmss}' -f $Path, $Now
    [System.IO.File]::Move($Path, $old)
    Write-SetupLog -Message "Había un .env anterior: se apartó como $old (no se usa)." -Level WARN
  }
  $stream = New-Object System.IO.FileStream($Path, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
  $stream.Dispose()
  Set-FileAcl -Path $Path -Rule @(
    (New-AclRule -Identity 'S-1-5-32-544' -Rights FullControl -NoInherit),
    (New-AclRule -Identity 'S-1-5-18' -Rights FullControl -NoInherit))
  [System.IO.File]::WriteAllText($Path, $Content, (New-Object System.Text.UTF8Encoding($false)))
}
