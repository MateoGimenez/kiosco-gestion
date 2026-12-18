<#
  Funciones comunes de los scripts de armado del instalador (ADR 009 5.5 y 9.3). Windows PowerShell 5.1 / .NET Framework 4.8.

  Lo que resuelve:
    - SHA-256 de archivos y mapas de hashes de un árbol (rutas relativas con "/", orden ordinal, sin depender de la PC).
    - ZIP determinista: mismas entradas, mismo orden, misma fecha fija y mismo nivel de compresión => mismo archivo.
    - Escritura de archivos de texto en UTF-8 sin BOM (los manifiestos JSON).

  Prohibido acá (lo controla el lint de Pester): Invoke-Expression, [scriptblock]::Create, Add-Type y 2>&1 / 2>$null.
  Por eso el ensamblado de compresión se carga con [Reflection.Assembly]::Load y no con Add-Type.
#>
Set-StrictMode -Version Latest

# Carga System.IO.Compression (en PowerShell 5.1 no está cargado por defecto; en 7 ya lo está y esto no hace nada malo).
[void][System.Reflection.Assembly]::Load('System.IO.Compression, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089')

# SHA-256 de un archivo, en MAYÚSCULAS (igual que Get-FileHash y que los valores fijados en install-service.ps1).
function Get-FileSha256Hex {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][string]$Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
    try { $bytes = $sha.ComputeHash($stream) } finally { $stream.Dispose() }
  } finally { $sha.Dispose() }
  ([System.BitConverter]::ToString($bytes)).Replace('-', '')
}

# Lista los archivos de una carpeta (recursivo) como objetos { Rel; Full }. Rel usa "/" y lleva el prefijo pedido.
# - Un punto de reanálisis (junction o enlace simbólico) es un error: el paquete no puede llevar enlaces (ADR 009 5.1.2).
# - Se excluyen carpetas de caché (.cache, .vite, .vite-temp, .git), todo .env* salvo .env.example y los .tsbuildinfo.
function Get-PackagingFileList {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$Root,
    [string]$RelPrefix = '',
    [string[]]$ExcludeDirectoryName = @('.cache', '.vite', '.vite-temp', '.git')
  )
  $rootInfo = New-Object System.IO.DirectoryInfo($Root)
  if (-not $rootInfo.Exists) { throw "No existe la carpeta $Root." }
  if (($rootInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { throw "$Root es un enlace: el paquete no puede llevar enlaces." }

  $result = New-Object 'System.Collections.Generic.List[object]'
  $stack = New-Object 'System.Collections.Generic.Stack[object]'
  $stack.Push(@($rootInfo, $RelPrefix.TrimEnd('/')))
  while ($stack.Count -gt 0) {
    $item = $stack.Pop()
    $dir = $item[0]
    $prefix = $item[1]
    foreach ($info in $dir.EnumerateFileSystemInfos()) {
      if (($info.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "$($info.FullName) es un enlace (junction o enlace simbólico): el paquete no puede llevar enlaces."
      }
      $rel = if ($prefix -eq '') { $info.Name } else { "$prefix/$($info.Name)" }
      if (($info.Attributes -band [System.IO.FileAttributes]::Directory) -ne 0) {
        if ($ExcludeDirectoryName -contains $info.Name) { continue }
        $stack.Push(@($info, $rel))
      } else {
        $name = $info.Name
        if ($name -like '.env*' -and $name -ne '.env.example') { continue }
        if ($name -like '*.tsbuildinfo') { continue }
        $result.Add([pscustomobject]@{ Rel = $rel; Full = $info.FullName })
      }
    }
  }
  $result.ToArray()
}

# Quita duplicados por ruta relativa (gana el primero) y ordena en orden ORDINAL (no depende de la cultura de la PC).
function Select-UniqueSortedEntry {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$Entry)
  $seen = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([System.StringComparer]::Ordinal)
  foreach ($e in $Entry) { if (-not $seen.ContainsKey($e.Rel)) { $seen.Add($e.Rel, $e) } }
  $keys = New-Object 'System.Collections.Generic.List[string]'
  foreach ($k in $seen.Keys) { $keys.Add($k) }
  $keys.Sort([System.StringComparer]::Ordinal)
  @($keys | ForEach-Object { $seen[$_] })
}

# SHA-256 de cada archivo de la lista: devuelve un mapa ordenado ruta relativa -> hash.
function Get-EntryHashMap {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$Entry)
  $map = New-Object 'System.Collections.Specialized.OrderedDictionary'
  foreach ($e in (Select-UniqueSortedEntry -Entry $Entry)) { $map.Add($e.Rel, (Get-FileSha256Hex -Path $e.Full)) }
  $map
}

# Texto de un valor JSON de tipo cadena (comillas, barras y caracteres de control escapados).
function ConvertTo-JsonStringLiteral {
  [CmdletBinding()]
  [OutputType([string])]
  param([AllowEmptyString()][string]$Text)
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  foreach ($ch in $Text.ToCharArray()) {
    switch ($ch) {
      '"' { [void]$sb.Append('\"') }
      '\' { [void]$sb.Append('\\') }
      default {
        if ([int]$ch -lt 0x20) { [void]$sb.Append(('\u{0:x4}' -f [int]$ch)) } else { [void]$sb.Append($ch) }
      }
    }
  }
  [void]$sb.Append('"')
  $sb.ToString()
}

# Escribe un manifiesto de hashes: { "formatVersion": 1, <campos extra>, "files": { "ruta": "HASH", ... } }, UTF-8 sin BOM, LF.
function Write-HashManifest {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][System.Collections.Specialized.OrderedDictionary]$Hash,
    [System.Collections.Specialized.OrderedDictionary]$Extra
  )
  $lines = New-Object 'System.Collections.Generic.List[string]'
  $lines.Add('{')
  $lines.Add('  "formatVersion": 1,')
  if ($null -ne $Extra) {
    foreach ($k in $Extra.Keys) { $lines.Add("  $(ConvertTo-JsonStringLiteral -Text $k): $(ConvertTo-JsonStringLiteral -Text ([string]$Extra[$k])),") }
  }
  $lines.Add('  "files": {')
  $keys = @($Hash.Keys)
  for ($i = 0; $i -lt $keys.Count; $i++) {
    $comma = if ($i -lt $keys.Count - 1) { ',' } else { '' }
    $lines.Add("    $(ConvertTo-JsonStringLiteral -Text $keys[$i]): $(ConvertTo-JsonStringLiteral -Text ([string]$Hash[$keys[$i]]))$comma")
  }
  $lines.Add('  }')
  $lines.Add('}')
  Write-Utf8NoBomFile -Path $Path -Text (($lines -join "`n") + "`n")
}

function Write-Utf8NoBomFile {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text)
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Text, $utf8NoBom)
}

# Fecha fija para las entradas del ZIP a partir de SOURCE_DATE_EPOCH (segundos Unix). El formato ZIP guarda la hora en pasos de
# 2 segundos y no admite antes de 1980: se redondea hacia abajo a un segundo par y se respeta el mínimo.
function ConvertTo-ZipTimestamp {
  [CmdletBinding()]
  [OutputType([DateTimeOffset])]
  param([Parameter(Mandatory = $true)][long]$Epoch)
  $min = [DateTimeOffset]::new(1980, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
  $t = [DateTimeOffset]::FromUnixTimeSeconds($Epoch)
  if ($t -lt $min) { $t = $min }
  $t = $t.AddSeconds(-($t.Second % 2))
  # Sin milisegundos.
  [DateTimeOffset]::new($t.Year, $t.Month, $t.Day, $t.Hour, $t.Minute, $t.Second, [TimeSpan]::Zero)
}

# Arma un ZIP determinista: entradas únicas en orden ordinal, fecha fija, compresión Optimal. Dos corridas con las mismas
# entradas dan el mismo archivo byte a byte (en la misma versión de .NET). Si el ZIP ya existe, se reemplaza.
function New-DeterministicZip {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$ZipPath,
    [Parameter(Mandatory = $true)][object[]]$Entry,
    [Parameter(Mandatory = $true)][DateTimeOffset]$Timestamp
  )
  if (Test-Path -LiteralPath $ZipPath) { Remove-Item -LiteralPath $ZipPath -Force }
  $fs = [System.IO.File]::Open($ZipPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
  try {
    $zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create, $false)
    try {
      foreach ($e in (Select-UniqueSortedEntry -Entry $Entry)) {
        $zipEntry = $zip.CreateEntry($e.Rel, [System.IO.Compression.CompressionLevel]::Optimal)
        $zipEntry.LastWriteTime = $Timestamp
        $out = $zipEntry.Open()
        try {
          $in = [System.IO.File]::Open($e.Full, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
          try { $in.CopyTo($out) } finally { $in.Dispose() }
        } finally { $out.Dispose() }
      }
    } finally { $zip.Dispose() }
  } finally { $fs.Dispose() }
}

# Nombres de las entradas de un ZIP (para comprobar el resultado).
function Get-ZipEntryName {
  [CmdletBinding()]
  [OutputType([string[]])]
  param([Parameter(Mandatory = $true)][string]$ZipPath)
  $fs = [System.IO.File]::Open($ZipPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
  try {
    $zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Read, $false)
    try { @($zip.Entries | ForEach-Object { $_.FullName }) } finally { $zip.Dispose() }
  } finally { $fs.Dispose() }
}

Export-ModuleMember -Function @(
  'Get-FileSha256Hex', 'Get-PackagingFileList', 'Select-UniqueSortedEntry', 'Get-EntryHashMap',
  'ConvertTo-JsonStringLiteral', 'Write-HashManifest', 'Write-Utf8NoBomFile',
  'ConvertTo-ZipTimestamp', 'New-DeterministicZip', 'Get-ZipEntryName'
)
