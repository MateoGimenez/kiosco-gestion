<#
  Arma el payload del instalador y compila el .exe con Inno Setup (ADR 009 5.1 y 9.3). Corre en CI (windows-latest) después
  de Build-AppPackage.ps1.

  Payload (lo que viaja DENTRO del .exe y se extrae a {tmp}\payload; ver PACKAGING.md):
    Start-KioscoSetup.ps1, KioscoSetup\...          el motor (carpeta deploy\windows\installer, sin build, tests ni .iss)
    deploy\windows\*.ps1, lib\, sql\, kiosco-api.xml los scripts que el motor llama (única fuente de verdad)
    artifacts.json                                  el manifiesto completo (con el SHA-256 del paquete del código)
    app-tree-hashes.json                            SHA-256 de cada archivo del paquete del código (verificación A2)
    build-info.json                                 versión, commit y "flavor" (delivery o test)
    payload-hashes.json                             SHA-256 de CADA archivo de arriba (M4); su propio hash va compilado en el .exe

  Reproducible: las partes del payload no llevan fechas (los hashes son de contenido) y el ZIP del paquete usa fecha fija.
  Lo que NO es reproducible: el .exe de Inno lleva la hora de compilación (ADR 009 9.3 punto 4).

  Windows PowerShell 5.1. Sin Invoke-Expression, Add-Type ni 2>&1.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$')][string]$Version,
  # Carpeta que dejó Build-AppPackage.ps1 (ZIP, app-tree-hashes.json y app-package-info.json).
  [Parameter(Mandatory = $true)][string]$AppPackageDir,
  [Parameter(Mandatory = $true)][string]$OutDir,
  # Raíz del repositorio. Por defecto, la que corresponde a la ubicación de este script.
  [string]$RepoRoot = (Join-Path $PSScriptRoot '..\..\..\..'),
  # "owner/nombre" del repositorio de GitHub (para la dirección del paquete en los Releases).
  [string]$Repository = $env:GITHUB_REPOSITORY,
  # Commit de la etiqueta. Por defecto, HEAD.
  [string]$Commit,
  # delivery: el que se entrega (rechaza el archivo de respuestas de prueba). test: solo para el job de integración, nunca se publica.
  [ValidateSet('delivery', 'test')][string]$Flavor = 'delivery',
  # Ruta de ISCC.exe. Por defecto: INNO_SETUP_DIR o las carpetas de instalación habituales.
  [string]$IsccPath,
  # Solo armar el payload (sin compilar): para revisar o probar sin Inno Setup instalado.
  [switch]$PayloadOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot '..\..\lib\KioscoCommon.psm1') -Force -DisableNameChecking
Import-Module (Join-Path $PSScriptRoot 'PackagingCommon.psm1') -Force -DisableNameChecking

$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).ProviderPath
$AppPackageDir = (Resolve-Path -LiteralPath $AppPackageDir).ProviderPath
[void](New-Item -ItemType Directory -Path $OutDir -Force)
$OutDir = (Resolve-Path -LiteralPath $OutDir).ProviderPath
$installerDir = Join-Path $RepoRoot 'deploy\windows\installer'
$winDir = Join-Path $RepoRoot 'deploy\windows'

if (-not $Commit) {
  $Commit = (Invoke-NativeCommand -FilePath 'git' -ArgumentList @('rev-parse', 'HEAD') -WorkingDirectory $RepoRoot -ThrowOnError).Output.Trim()
}
if ($Commit -notmatch '^[0-9a-f]{40}$') { throw "El commit '$Commit' no es válido." }
if ($Flavor -eq 'delivery' -and -not $Repository) { throw 'Falta -Repository (o la variable GITHUB_REPOSITORY): la dirección del paquete del código la necesita.' }
if (-not $Repository) { $Repository = 'local/kiosco' }
if ($Repository -notmatch '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') { throw "El repositorio '$Repository' no es válido." }

# --- 1. El paquete del código ya armado ---------------------------------------------------------------------------------

$infoPath = Join-Path $AppPackageDir 'app-package-info.json'
$treePath = Join-Path $AppPackageDir 'app-tree-hashes.json'
foreach ($p in @($infoPath, $treePath)) { if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "Falta $p (corré Build-AppPackage.ps1 primero)." } }
$info = Get-Content -LiteralPath $infoPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($info.version -ne $Version) { throw "El paquete del código es de la versión $($info.version), no de $Version." }
$zipPath = Join-Path $AppPackageDir $info.zipFileName
if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) { throw "Falta el ZIP $zipPath." }
$zipSha = Get-FileSha256Hex -Path $zipPath
if ($zipSha -ne $info.zipSha256.ToUpperInvariant()) { throw 'El SHA-256 del ZIP no coincide con app-package-info.json.' }
if ((Get-FileSha256Hex -Path $treePath) -ne $info.treeHashesSha256.ToUpperInvariant()) { throw 'app-tree-hashes.json cambió después de armar el paquete.' }

# --- 2. Payload ---------------------------------------------------------------------------------------------------------

$payload = Join-Path $OutDir 'payload'
if (Test-Path -LiteralPath $payload) { Remove-Item -LiteralPath $payload -Recurse -Force }
[void](New-Item -ItemType Directory -Path $payload)

$entries = New-Object 'System.Collections.Generic.List[object]'

# El motor: todo lo de deploy\windows\installer menos lo que no viaja.
$notInPayload = @('build', 'tests', 'kiosco-setup.iss', 'artifacts.json', 'PACKAGING.md')
foreach ($child in (Get-ChildItem -LiteralPath $installerDir -Force)) {
  if ($notInPayload -contains $child.Name -or $child.Extension -eq '.md') { continue }
  if ($child.PSIsContainer) {
    foreach ($e in (Get-PackagingFileList -Root $child.FullName -RelPrefix $child.Name)) { $entries.Add($e) }
  } else {
    $entries.Add([pscustomobject]@{ Rel = $child.Name; Full = $child.FullName })
  }
}
$startScript = Join-Path $installerDir 'Start-KioscoSetup.ps1'
if (-not (Test-Path -LiteralPath $startScript -PathType Leaf)) { throw 'Falta deploy\windows\installer\Start-KioscoSetup.ps1 (el punto de entrada del motor).' }

# Los scripts de deploy\windows (fuente única): los .ps1 de la carpeta, kiosco-api.xml, lib\ y sql\.
foreach ($f in (Get-ChildItem -LiteralPath $winDir -File)) {
  if ($f.Extension -in @('.ps1', '.xml')) { $entries.Add([pscustomobject]@{ Rel = "deploy/windows/$($f.Name)"; Full = $f.FullName }) }
}
foreach ($d in @('lib', 'sql')) {
  foreach ($e in (Get-PackagingFileList -Root (Join-Path $winDir $d) -RelPrefix "deploy/windows/$d")) { $entries.Add($e) }
}

# Copia de los archivos del repositorio al payload (con las mismas rutas relativas).
function Copy-ToPayload {
  param([Parameter(Mandatory = $true)]$Entry)
  $dest = Join-Path $payload ($Entry.Rel.Replace('/', '\'))
  [void](New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force)
  Copy-Item -LiteralPath $Entry.Full -Destination $dest
}
foreach ($e in (Select-UniqueSortedEntry -Entry $entries.ToArray())) { Copy-ToPayload -Entry $e }

# artifacts.json completo: se parte de la plantilla del repositorio.
$manifest = Get-Content -LiteralPath (Join-Path $installerDir 'artifacts.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$manifest.release.version = $Version
$manifest.release.commit = $Commit
$app = @($manifest.artifacts | Where-Object { $_.id -eq 'app' })
if ($app.Count -ne 1) { throw 'artifacts.json tiene que tener exactamente un artefacto "app".' }
foreach ($field in @('version', 'fileName', 'url')) {
  $app[0].$field = ([string]$app[0].$field).Replace('{version}', $Version).Replace('{repository}', $Repository)
}
if ($app[0].fileName -ne $info.zipFileName) { throw "El nombre del paquete en artifacts.json ($($app[0].fileName)) no es el del ZIP armado ($($info.zipFileName))." }
$app[0].sha256 = $zipSha
$app[0].hashSource = "Calculado por CI al armar el paquete de la etiqueta v$Version (commit $Commit)."
foreach ($a in $manifest.artifacts) {
  if ($a.sha256 -cnotmatch '^[0-9A-F]{64}$') { throw "El SHA-256 de '$($a.id)' en artifacts.json no es válido (64 caracteres hexadecimales en mayúsculas)." }
  if ($a.url -match '\{') { throw "Quedaron marcadores sin reemplazar en la dirección de '$($a.id)'." }
}
Write-Utf8NoBomFile -Path (Join-Path $payload 'artifacts.json') -Text (($manifest | ConvertTo-Json -Depth 6) + "`n")

Copy-Item -LiteralPath $treePath -Destination (Join-Path $payload 'app-tree-hashes.json')

$epoch = if ($env:SOURCE_DATE_EPOCH -match '^\d+$') { $env:SOURCE_DATE_EPOCH } else { '0' }
$buildInfo = "{`n  `"formatVersion`": 1,`n  `"version`": $(ConvertTo-JsonStringLiteral -Text $Version),`n  `"commit`": $(ConvertTo-JsonStringLiteral -Text $Commit),`n  `"flavor`": $(ConvertTo-JsonStringLiteral -Text $Flavor),`n  `"sourceDateEpoch`": $epoch`n}`n"
Write-Utf8NoBomFile -Path (Join-Path $payload 'build-info.json') -Text $buildInfo

# payload-hashes.json: hash de CADA archivo del payload (todos menos él mismo).
$payloadEntries = @(Get-PackagingFileList -Root $payload)
$hashes = Get-EntryHashMap -Entry $payloadEntries
$extra = New-Object System.Collections.Specialized.OrderedDictionary
$extra.Add('version', $Version)
$extra.Add('flavor', $Flavor)
$payloadHashesPath = Join-Path $payload 'payload-hashes.json'
Write-HashManifest -Path $payloadHashesPath -Hash $hashes -Extra $extra
$payloadHashesSha = Get-FileSha256Hex -Path $payloadHashesPath
$startSha = Get-FileSha256Hex -Path (Join-Path $payload 'Start-KioscoSetup.ps1')
Write-Host "Payload: $($hashes.Count) archivos. payload-hashes.json $payloadHashesSha"

if ($PayloadOnly) { Write-Host "Solo payload: $payload"; return }

# --- 3. Inno Setup ------------------------------------------------------------------------------------------------------

if (-not $IsccPath) {
  $candidates = @()
  if ($env:INNO_SETUP_DIR) { $candidates += (Join-Path $env:INNO_SETUP_DIR 'ISCC.exe') }
  $candidates += @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe")
  $IsccPath = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (-not $IsccPath -or -not (Test-Path -LiteralPath $IsccPath -PathType Leaf)) { throw 'No se encuentra ISCC.exe (Inno Setup 6.4 o más nuevo). Pasá -IsccPath o INNO_SETUP_DIR.' }

$baseName = if ($Flavor -eq 'delivery') { "kiosco-instalador-v$Version" } else { "kiosco-instalador-test-v$Version" }
$issArgs = @(
  '/Qp',
  "/DAppVersion=$Version",
  "/DPayloadDir=$payload",
  "/DOutputDir=$OutDir",
  "/DOutputBaseName=$baseName",
  "/DStartScriptSha256=$startSha",
  "/DPayloadHashesSha256=$payloadHashesSha",
  "/DFlavor=$Flavor",
  (Join-Path $installerDir 'kiosco-setup.iss')
)
[void](Invoke-NativeCommand -FilePath $IsccPath -ArgumentList $issArgs -WorkingDirectory $installerDir -Echo -ThrowOnError)

$exe = Join-Path $OutDir "$baseName.exe"
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "ISCC no dejó $exe." }
Write-Host "Instalador: $exe"
Write-Host "SHA-256:    $(Get-FileSha256Hex -Path $exe)"
