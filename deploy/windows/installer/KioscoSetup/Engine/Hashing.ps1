# SHA-256 de archivos, hash del árbol de carpetas (app\, ADR 009 5.5) y verificación del payload (M4, 5.1.1).
# Formato de las listas de hashes (payload-hashes.json y app-tree-hashes.json):
#   { "formatVersion": 1, "files": { "ruta/relativa/con/barras": "SHA256 EN HEXADECIMAL", ... } }

function Get-FileSha256 {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][string]$Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
  try { $bytes = $sha.ComputeHash($fs) } finally { $fs.Dispose(); $sha.Dispose() }
  ([BitConverter]::ToString($bytes)).Replace('-', '')
}

# Lee una lista de hashes (JSON) y devuelve un hashtable ruta -> SHA-256 (las claves no distinguen mayúsculas).
function Read-HashList {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  $json = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($json.formatVersion -ne 1) { throw "La lista de hashes $Path tiene un formato desconocido." }
  $map = @{}
  foreach ($p in $json.files.PSObject.Properties) { $map[$p.Name.Replace('\', '/')] = [string]$p.Value }
  $map
}

# Recorre una carpeta sin seguir enlaces: si hay cualquier punto de reanálisis, lanza una excepción (5.1.2).
# Devuelve ruta relativa (con /) -> SHA-256. -ExcludeRelative: rutas relativas que no cuentan (por ejemplo ".env").
function Get-TreeHash {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Root, [string[]]$ExcludeRelative = @())
  $Root = $Root.TrimEnd('\', '/')
  $result = @{}
  $stack = New-Object 'System.Collections.Generic.Stack[string]'
  $stack.Push($Root)
  while ($stack.Count -gt 0) {
    $dir = $stack.Pop()
    foreach ($entry in [System.IO.Directory]::GetFileSystemEntries($dir)) {
      $attr = [System.IO.File]::GetAttributes($entry)
      if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Hay un enlace dentro de $Root ($entry). Se rechaza: lo resuelve una persona." }
      if (($attr -band [System.IO.FileAttributes]::Directory) -ne 0) { $stack.Push($entry); continue }
      $rel = $entry.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/')
      if ($ExcludeRelative -contains $rel) { continue }
      $result[$rel] = Get-FileSha256 -Path $entry
    }
  }
  $result
}

# Compara lo esperado con lo encontrado: de menos (Missing), de más (Extra) y distintos (Different).
function Compare-HashMap {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Expected, [Parameter(Mandatory = $true)][hashtable]$Actual)
  $missing = New-Object System.Collections.Generic.List[string]
  $extra = New-Object System.Collections.Generic.List[string]
  $different = New-Object System.Collections.Generic.List[string]
  foreach ($k in $Expected.Keys) {
    if (-not $Actual.ContainsKey($k)) { $missing.Add($k) }
    elseif (-not [string]::Equals($Expected[$k], $Actual[$k], [StringComparison]::OrdinalIgnoreCase)) { $different.Add($k) }
  }
  foreach ($k in $Actual.Keys) { if (-not $Expected.ContainsKey($k)) { $extra.Add($k) } }
  [pscustomobject]@{
    Match     = ($missing.Count -eq 0 -and $extra.Count -eq 0 -and $different.Count -eq 0)
    Missing   = $missing.ToArray()
    Extra     = $extra.ToArray()
    Different = $different.ToArray()
  }
}

function Format-HashDifference {
  param($Comparison)
  $parts = @()
  if ($Comparison.Missing.Count) { $parts += "faltan: $((@($Comparison.Missing) | Select-Object -First 5) -join ', ')" }
  if ($Comparison.Extra.Count) { $parts += "sobran: $((@($Comparison.Extra) | Select-Object -First 5) -join ', ')" }
  if ($Comparison.Different.Count) { $parts += "distintos: $((@($Comparison.Different) | Select-Object -First 5) -join ', ')" }
  $parts -join '; '
}

# Hash del árbol de app\: coincide exactamente con app-tree-hashes.json (sin contar el .env).
function Test-AppTree {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$AppDir, [Parameter(Mandatory = $true)][hashtable]$Expected)
  if (-not (Microsoft.PowerShell.Management\Test-Path -LiteralPath $AppDir -PathType Container)) {
    return [pscustomobject]@{ Match = $false; Missing = @('(la carpeta no existe)'); Extra = @(); Different = @() }
  }
  $actual = Get-TreeHash -Root $AppDir -ExcludeRelative @('.env')
  $expectedNoEnv = @{}
  foreach ($k in $Expected.Keys) { if ($k -ne '.env') { $expectedNoEnv[$k] = $Expected[$k] } }
  Compare-HashMap -Expected $expectedNoEnv -Actual $actual
}

# M4: copia el payload a run\ (antes la vacía) y verifica CADA archivo de la copia contra la lista en memoria, sin archivos
# de más ni de menos. Si algo no coincide, lanza una excepción. -HashesFileName se copia también (se usa al reanudar).
function Copy-PayloadToRun {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$PayloadRoot,
    [Parameter(Mandatory = $true)][string]$RunDir,
    [Parameter(Mandatory = $true)][hashtable]$ExpectedHashes,
    [string]$HashesFileName = 'payload-hashes.json'
  )
  $PayloadRoot = $PayloadRoot.TrimEnd('\')
  # Se vacía run\ (carpeta propia, solo administradores). Si hay enlaces adentro, Get-TreeHash lo rechaza antes de borrar.
  if (Microsoft.PowerShell.Management\Test-Path -LiteralPath $RunDir -PathType Container) {
    [void](Get-TreeHash -Root $RunDir)
    foreach ($child in [System.IO.Directory]::GetFileSystemEntries($RunDir)) {
      Microsoft.PowerShell.Management\Remove-Item -LiteralPath $child -Recurse -Force
    }
  } else {
    [void][System.IO.Directory]::CreateDirectory($RunDir)
  }
  $names = @($ExpectedHashes.Keys) + @($HashesFileName)
  foreach ($rel in $names) {
    $src = [System.IO.Path]::Combine($PayloadRoot, $rel.Replace('/', '\'))
    $dst = [System.IO.Path]::Combine($RunDir, $rel.Replace('/', '\'))
    [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($dst))
    [System.IO.File]::Copy($src, $dst, $false)
  }
  # Se verifica lo COPIADO (no el original): lo que se verifica es lo que se ejecuta.
  $actual = Get-TreeHash -Root $RunDir -ExcludeRelative @($HashesFileName)
  $cmp = Compare-HashMap -Expected $ExpectedHashes -Actual $actual
  if (-not $cmp.Match) { throw "La copia verificada del instalador no coincide con la lista de hashes ($(Format-HashDifference $cmp))." }
}
