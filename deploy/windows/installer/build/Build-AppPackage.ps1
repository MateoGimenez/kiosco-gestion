<#
  Arma el paquete precompilado del código para Windows (ADR 009 5.5, P-3). Corre en CI (windows-latest), desde la etiqueta.

  Resultado en -OutDir:
    kiosco-app-v<Version>-win-x64.zip   el código listo para extraer en C:\kiosco\app (sin carpeta raíz adentro)
    app-tree-hashes.json                SHA-256 de CADA archivo del paquete (verificación A2: "hash del árbol")
    app-package-info.json               versión, SHA-256 del ZIP y cantidad de archivos (lo usa Build-Installer.ps1)

  Qué lleva el paquete (ADR 009 5.5, confirmado por base-datos):
    - package.json, package-lock.json, tsconfig.base.json, .env.example, .nvmrc de la raíz.
    - apps/api: dist (API compilada), src COMPLETO con generated/ (lo necesita tsx: seed de producción, db:grants,
      owner:reset), prisma (esquema y migraciones), prisma.config.ts, scripts, package.json y tsconfig.json.
    - apps/web: package.json y dist (pantallas compiladas).
    - packages/shared: package.json, tsconfig.json y src.
    - node_modules: SOLO producción (lo que lista "npm ls --omit=dev" de @kiosco/api) más tsx y sus dependencias, con sus
      accesos directos de node_modules/.bin. Incluye @prisma/engines con schema-engine-windows.exe, que baja el postinstall
      de @prisma/engines durante "npm ci" en CI (por eso npm ci corre CON scripts). @kiosco/shared va como carpeta real
      (los enlaces de los workspaces no entran en un ZIP).
  En la PC NO se corre npm ci, npm install ni npm run build.

  Reproducibilidad: entradas únicas en orden ordinal, fecha fija (SOURCE_DATE_EPOCH) y compresión fija.

  Uso (CI):  .\Build-AppPackage.ps1 -Version 1.2.0 -OutDir $env:RUNNER_TEMP\release
  Uso (local, sin reinstalar):  .\Build-AppPackage.ps1 -Version 0.1.0 -OutDir C:\temp\out -SkipNpm -SourceDateEpoch 1767225600

  Windows PowerShell 5.1. Sin Invoke-Expression, Add-Type ni 2>&1.
#>
[CmdletBinding()]
param(
  # Versión sin la "v" (tiene que ser igual a la "version" del package.json de la raíz).
  [Parameter(Mandatory = $true)][ValidatePattern('^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$')][string]$Version,
  [Parameter(Mandatory = $true)][string]$OutDir,
  # Raíz del repositorio. Por defecto, la que corresponde a la ubicación de este script.
  [string]$RepoRoot = (Join-Path $PSScriptRoot '..\..\..\..'),
  # Segundos Unix para la fecha fija del ZIP. Si no se pasa: SOURCE_DATE_EPOCH, y si no, la fecha del último commit.
  [long]$SourceDateEpoch = -1,
  # No correr npm ci ni npm run build (el árbol ya está armado). Solo para pruebas locales.
  [switch]$SkipNpm
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot '..\..\lib\KioscoCommon.psm1') -Force -DisableNameChecking
Import-Module (Join-Path $PSScriptRoot 'PackagingCommon.psm1') -Force -DisableNameChecking

$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).ProviderPath
[void](New-Item -ItemType Directory -Path $OutDir -Force)
$OutDir = (Resolve-Path -LiteralPath $OutDir).ProviderPath

# --- Dependencias entre paquetes de node_modules (para sumar tsx, que es de desarrollo pero se usa en la PC) --------------

# Busca node_modules\<name> desde una carpeta hacia arriba (como Node).
function Resolve-PackageDirectory {
  param([string]$Name, [string]$FromDir, [string]$StopDir)
  $dir = $FromDir
  while ($true) {
    $candidate = Join-Path (Join-Path $dir 'node_modules') $Name
    if (Test-Path -LiteralPath (Join-Path $candidate 'package.json') -PathType Leaf) { return $candidate }
    if ($dir -eq $StopDir) { return $null }
    $parent = Split-Path -Parent $dir
    if (-not $parent -or $parent -eq $dir) { return $null }
    $dir = $parent
  }
}

# Cierre de dependencias (dependencies + optionalDependencies) de uno o más paquetes. Las opcionales que no estén instaladas
# (por ejemplo, las de otras plataformas) se saltean; una dependencia obligatoria que falte es un error.
function Get-PackageClosure {
  param([string[]]$Name, [string]$RepoRoot)
  $found = New-Object 'System.Collections.Generic.Dictionary[string,string]' ([System.StringComparer]::OrdinalIgnoreCase)
  $queue = New-Object 'System.Collections.Generic.Queue[object]'
  foreach ($n in $Name) { $queue.Enqueue(@($n, $RepoRoot, $true)) }
  while ($queue.Count -gt 0) {
    $item = $queue.Dequeue()
    $dir = Resolve-PackageDirectory -Name $item[0] -FromDir $item[1] -StopDir $RepoRoot
    if (-not $dir) {
      if ($item[2]) { throw "Falta el paquete '$($item[0])' en node_modules (dependencia obligatoria)." }
      continue
    }
    if ($found.ContainsKey($dir)) { continue }
    $found.Add($dir, $item[0])
    $pkg = Get-Content -LiteralPath (Join-Path $dir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($field in @('dependencies', 'optionalDependencies')) {
      if ($pkg.PSObject.Properties.Name -contains $field) {
        foreach ($dep in $pkg.$field.PSObject.Properties.Name) { $queue.Enqueue(@($dep, $dir, ($field -eq 'dependencies'))) }
      }
    }
  }
  , @($found.Keys)
}

function Get-RelativePath {
  param([string]$Root, [string]$Path)
  $r = $Root.TrimEnd('\') + '\'
  if (-not $Path.StartsWith($r, [System.StringComparison]::OrdinalIgnoreCase)) { throw "$Path no está dentro de $Root." }
  $Path.Substring($r.Length).Replace('\', '/')
}

# --- 1. Controles de entrada --------------------------------------------------------------------------------------------

$rootPkg = Get-Content -LiteralPath (Join-Path $RepoRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($rootPkg.version -ne $Version) {
  throw "La versión pedida ($Version) no es la del package.json de la raíz ($($rootPkg.version)). Cambiá la versión del código antes de crear la etiqueta."
}

if ($SourceDateEpoch -lt 0) {
  if ($env:SOURCE_DATE_EPOCH -match '^\d+$') { $SourceDateEpoch = [long]$env:SOURCE_DATE_EPOCH }
  else {
    $git = Invoke-NativeCommand -FilePath 'git' -ArgumentList @('log', '-1', '--format=%ct') -WorkingDirectory $RepoRoot -ThrowOnError
    $SourceDateEpoch = [long]($git.Output.Trim())
  }
}
$timestamp = ConvertTo-ZipTimestamp -Epoch $SourceDateEpoch
Write-Host "Versión ${Version}, fecha fija del paquete $($timestamp.ToString('u'))."

# --- 2. npm ci (CON scripts) y npm run build ----------------------------------------------------------------------------

if (-not $SkipNpm) {
  # Sin DATABASE_URL ni variantes: "npm ci" corre prisma generate y no tiene que pedirla (error 1 del ADR 009).
  $cleanEnv = @{ DATABASE_URL = $null; DATABASE_URL_TEST = $null; MIGRATION_DATABASE_URL = $null; PRISMA_TARGET = $null }
  Write-Host '== npm ci'
  [void](Invoke-NativeCommand -FilePath 'npm.cmd' -ArgumentList @('ci', '--no-audit', '--no-fund') -WorkingDirectory $RepoRoot -Environment $cleanEnv -Echo -ThrowOnError)
  Write-Host '== npm run build'
  [void](Invoke-NativeCommand -FilePath 'npm.cmd' -ArgumentList @('run', 'build') -WorkingDirectory $RepoRoot -Environment $cleanEnv -Echo -ThrowOnError)
}

# --- 3. Lo que tiene que existir antes de empaquetar --------------------------------------------------------------------

$required = @(
  'apps\api\dist\server.mjs',
  'apps\web\dist\index.html',
  'apps\api\src\generated\client.ts',
  'apps\api\prisma\schema.prisma',
  'apps\api\prisma.config.ts',
  'node_modules\prisma\package.json',
  'node_modules\tsx\package.json',
  'node_modules\@prisma\client\package.json',
  # Lo baja el postinstall de @prisma/engines durante "npm ci" (ADR 009 5.5): sin este archivo la PC no puede migrar.
  'node_modules\@prisma\engines\schema-engine-windows.exe',
  'package.json', 'package-lock.json', 'tsconfig.base.json', '.env.example', '.nvmrc'
)
foreach ($rel in $required) {
  if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot $rel) -PathType Leaf)) { throw "Falta ${rel}: el paquete no se puede armar." }
}
$migrations = @(Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'apps\api\prisma\migrations') -Directory)
if ($migrations.Count -eq 0) { throw 'No hay migraciones en apps/api/prisma/migrations.' }

# --- 4. Lista de archivos -----------------------------------------------------------------------------------------------

$entries = New-Object 'System.Collections.Generic.List[object]'
function Add-File { param([string]$RelPath) $entries.Add([pscustomobject]@{ Rel = $RelPath.Replace('\', '/'); Full = (Join-Path $RepoRoot $RelPath) }) }
function Add-Directory {
  param([string]$RelPath)
  foreach ($e in (Get-PackagingFileList -Root (Join-Path $RepoRoot $RelPath) -RelPrefix $RelPath.Replace('\', '/'))) { $entries.Add($e) }
}

foreach ($f in @('package.json', 'package-lock.json', 'tsconfig.base.json', '.env.example', '.nvmrc',
    'apps\api\package.json', 'apps\api\tsconfig.json', 'apps\api\prisma.config.ts',
    'apps\web\package.json', 'packages\shared\package.json', 'packages\shared\tsconfig.json')) { Add-File -RelPath $f }
foreach ($d in @('apps\api\dist', 'apps\api\src', 'apps\api\prisma', 'apps\api\scripts', 'apps\web\dist', 'packages\shared\src')) { Add-Directory -RelPath $d }

# node_modules de producción: lo que dice npm (incluye anidados, como apps/api/node_modules/ipaddr.js) + tsx y lo suyo.
$ls = Invoke-NativeCommand -FilePath 'npm.cmd' -ArgumentList @('ls', '--omit=dev', '--all', '--parseable', '--workspace', '@kiosco/api') -WorkingDirectory $RepoRoot
# "npm ls" sale con código 1 por "invalid" cuando una dependencia pisada por "overrides" (effect) no cumple el rango que pide
# otro paquete: la lista es válida igual. Lo que sí frena es una dependencia que FALTA.
if ($ls.ExitCode -ne 0) {
  if ($ls.Error -match '(?m)^npm error missing:') { throw "npm ls informa dependencias que faltan: $($ls.Error.Trim())" }
  Write-Warning "npm ls terminó con código $($ls.ExitCode) (se sigue; no faltan dependencias): $(($ls.Error -split "`r?`n" | Select-Object -First 3) -join ' | ')"
}
$packageDirs = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($line in ($ls.Output -split "`r?`n")) {
  $p = $line.Trim()
  # Solo carpetas dentro de node_modules; los workspaces (@kiosco/api, @kiosco/shared...) son enlaces y se tratan aparte.
  if ($p -eq '' -or $p -notmatch '\\node_modules\\') { continue }
  if ($p -match '\\node_modules\\@kiosco\\') { continue }
  [void]$packageDirs.Add($p)
}
if ($packageDirs.Count -lt 50) { throw "npm ls devolvió muy pocos paquetes de producción ($($packageDirs.Count)): algo anda mal." }
foreach ($d in (Get-PackageClosure -Name @('tsx') -RepoRoot $RepoRoot)) { [void]$packageDirs.Add($d) }

# Si un paquete ya está dentro de otro que se copia entero, no se repite.
$sortedDirs = @($packageDirs | Sort-Object { $_.Length })
$topDirs = New-Object 'System.Collections.Generic.List[string]'
foreach ($d in $sortedDirs) {
  $covered = $false
  foreach ($t in $topDirs) { if ($d.StartsWith($t + '\', [System.StringComparison]::OrdinalIgnoreCase)) { $covered = $true; break } }
  if (-not $covered) { $topDirs.Add($d) }
}
foreach ($d in $topDirs) {
  $rel = Get-RelativePath -Root $RepoRoot -Path $d
  foreach ($e in (Get-PackagingFileList -Root $d -RelPrefix $rel)) { $entries.Add($e) }
}

# @kiosco/shared como carpeta real (los enlaces de los workspaces no entran en un ZIP). tsx la transpila igual dentro de node_modules.
$sharedRoot = Join-Path $RepoRoot 'packages\shared'
$entries.Add([pscustomobject]@{ Rel = 'node_modules/@kiosco/shared/package.json'; Full = (Join-Path $sharedRoot 'package.json') })
foreach ($e in (Get-PackagingFileList -Root (Join-Path $sharedRoot 'src') -RelPrefix 'node_modules/@kiosco/shared/src')) { $entries.Add($e) }

# Accesos directos de node_modules\.bin (npm run los pone en el PATH): los de los paquetes de primer nivel que se copian.
$binDir = Join-Path $RepoRoot 'node_modules\.bin'
foreach ($d in $topDirs) {
  # Solo los de primer nivel (node_modules\x o node_modules\@scope\x); los anidados no tienen accesos directos en .bin de la raíz.
  $inner = $d.Substring($RepoRoot.Length).TrimStart('\')
  $nmCount = @($inner.Split('\') | Where-Object { $_ -eq 'node_modules' }).Count
  if (-not $inner.StartsWith('node_modules\', [System.StringComparison]::OrdinalIgnoreCase) -or $nmCount -ne 1) { continue }
  $pkg = Get-Content -LiteralPath (Join-Path $d 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not ($pkg.PSObject.Properties.Name -contains 'bin') -or $null -eq $pkg.bin) { continue }
  $binNames = if ($pkg.bin -is [string]) { @($pkg.name.Split('/')[-1]) } else { @($pkg.bin.PSObject.Properties.Name) }
  foreach ($b in $binNames) {
    foreach ($suffix in @('', '.cmd', '.ps1')) {
      $shim = Join-Path $binDir ($b + $suffix)
      if (Test-Path -LiteralPath $shim -PathType Leaf) { $entries.Add([pscustomobject]@{ Rel = "node_modules/.bin/$b$suffix"; Full = $shim }) }
    }
  }
}

$entries = @(Select-UniqueSortedEntry -Entry $entries.ToArray())

# Controles sobre lo que se va a empaquetar.
$relNames = @($entries | ForEach-Object { $_.Rel })
foreach ($mustHave in @('apps/api/dist/server.mjs', 'apps/web/dist/index.html', 'apps/api/src/generated/client.ts',
    'node_modules/@prisma/engines/schema-engine-windows.exe', 'node_modules/.bin/prisma.cmd', 'node_modules/.bin/tsx.cmd',
    'node_modules/@kiosco/shared/src/index.ts', 'node_modules/tsx/package.json', 'node_modules/@prisma/adapter-pg/package.json')) {
  if ($relNames -notcontains $mustHave) { throw "El paquete no incluye $mustHave." }
}
$badName = @($relNames | Where-Object { $leaf = $_.Split('/')[-1]; $leaf -like '.env*' -and $leaf -ne '.env.example' })
if ($badName.Count -gt 0) { throw "El paquete incluiría archivos .env: $($badName -join ', ')." }
Write-Host "$($entries.Count) archivos para el paquete."

# --- 5. Hash del árbol, ZIP e información -------------------------------------------------------------------------------

$zipName = "kiosco-app-v$Version-win-x64.zip"
$zipPath = Join-Path $OutDir $zipName
$treePath = Join-Path $OutDir 'app-tree-hashes.json'

$hashes = Get-EntryHashMap -Entry $entries
$extra = New-Object System.Collections.Specialized.OrderedDictionary
$extra.Add('version', $Version)
Write-HashManifest -Path $treePath -Hash $hashes -Extra $extra

New-DeterministicZip -ZipPath $zipPath -Entry $entries -Timestamp $timestamp

# Se vuelve a leer el ZIP: tiene que tener exactamente las mismas entradas que el mapa de hashes.
$inZip = @(Get-ZipEntryName -ZipPath $zipPath)
$diff = @(Compare-Object -ReferenceObject @($hashes.Keys) -DifferenceObject $inZip)
if ($diff.Count -gt 0) { throw "El ZIP no coincide con la lista de archivos ($($diff.Count) diferencias)." }

$zipSha = Get-FileSha256Hex -Path $zipPath
$info = New-Object System.Collections.Specialized.OrderedDictionary
$info.Add('version', $Version)
$info.Add('zipFileName', $zipName)
$info.Add('zipSha256', $zipSha)
$info.Add('fileCount', [string]$entries.Count)
$info.Add('treeHashesFile', 'app-tree-hashes.json')
$info.Add('treeHashesSha256', (Get-FileSha256Hex -Path $treePath))
$infoLines = @('{') + @(($info.Keys | ForEach-Object { "  $(ConvertTo-JsonStringLiteral -Text $_): $(ConvertTo-JsonStringLiteral -Text ([string]$info[$_]))" }) -join ",`n") + @('}')
Write-Utf8NoBomFile -Path (Join-Path $OutDir 'app-package-info.json') -Text (($infoLines -join "`n") + "`n")

Write-Host "Paquete: $zipPath"
Write-Host "SHA-256: $zipSha"
