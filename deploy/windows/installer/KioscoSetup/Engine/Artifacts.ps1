# Artefactos (ADR 009 5.5): manifiesto artifacts.json, copia al staging, SHA-256 de lo COPIADO, Authenticode y modo sin internet.
#
# Formato de artifacts.json (va dentro del .exe, así que queda cubierto por el SHA-256 publicado):
#   { "formatVersion": 1,
#     "installerVersion": "1.2.0",
#     "artifacts": [ { "id", "version", "fileName", "url", "sha256", "displayName"?, "authenticodeSubject"?, "treeHashes"? } ] }
# ids que usa el motor: postgresql, node, winsw, age, app. Para "app", treeHashes es el nombre del archivo con los hashes
# del árbol (app-tree-hashes.json), que viaja en la raíz del payload.

function Read-ArtifactManifest {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not [System.IO.File]::Exists($Path)) { throw "No se encontró el manifiesto de artefactos: $Path" }
  $m = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($m.formatVersion -ne 1) { throw 'El manifiesto de artefactos tiene un formato desconocido.' }
  $m
}

function Get-ArtifactEntry {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$Manifest, [Parameter(Mandatory = $true)][string]$Id)
  $e = @($Manifest.artifacts | Where-Object { $_.id -eq $Id })
  if ($e.Count -ne 1) { throw "El manifiesto no tiene (o repite) el artefacto '$Id'." }
  $e[0]
}

# Descarga con TLS 1.2 a una ruta (se separa para poder simularla en las pruebas).
function Save-UrlToFile {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Url, [Parameter(Mandatory = $true)][string]$Path)
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
  $wc = New-Object System.Net.WebClient
  try { $wc.DownloadFile($Url, $Path) } finally { $wc.Dispose() }
}

function Get-FileSignatureInfo {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  $sig = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $Path
  [pscustomobject]@{
    Status  = $sig.Status.ToString()
    Subject = $(if ($sig.SignerCertificate) { [string]$sig.SignerCertificate.Subject } else { '' })
  }
}

function Test-ManifestValuePlaceholder {
  param([AllowNull()][string]$Value)
  [string]::IsNullOrWhiteSpace($Value) -or $Value.StartsWith('<')
}

# Obtiene un artefacto verificado y devuelve la RUTA DE LA COPIA en staging (lo único que después se usa).
#  1) busca <SourceDir>\artefactos\<fileName> (modo sin internet); si no, descarga de url;
#  2) primero COPIA (o descarga directo) a staging; DESPUÉS calcula el SHA-256 sobre esa copia;
#  3) si no coincide: borra la copia y frena; 4) Authenticode si el manifiesto lo pide; 5) Unblock-File.
function Get-Artifact {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)]$Entry,
    [Parameter(Mandatory = $true)][string]$SourceDir,
    [Parameter(Mandatory = $true)][string]$StagingDir
  )
  $title = if ($Entry.PSObject.Properties['displayName'] -and $Entry.displayName) { [string]$Entry.displayName } else { [string]$Entry.id }
  if (Test-ManifestValuePlaceholder -Value ([string]$Entry.sha256)) {
    throw "El manifiesto no tiene fijado el SHA-256 de $title. No se instala (hay que fijarlo antes de entregar)."
  }
  [void][System.IO.Directory]::CreateDirectory($StagingDir)
  $dest = [System.IO.Path]::Combine($StagingDir, [string]$Entry.fileName)
  $local = [System.IO.Path]::Combine($SourceDir, 'artefactos', [string]$Entry.fileName)

  if ([System.IO.File]::Exists($dest)) { [System.IO.File]::Delete($dest) }
  if ([System.IO.File]::Exists($local)) {
    Write-SetupLog -Message "Artefacto $($Entry.id): se usa el archivo local (modo sin internet)."
    [System.IO.File]::Copy($local, $dest, $false)
    $origin = 'local'
  } else {
    if (Test-ManifestValuePlaceholder -Value ([string]$Entry.url)) { throw "No hay archivo local ni dirección para bajar $title." }
    Write-SetupLog -Message "Artefacto $($Entry.id): se descarga de $($Entry.url)"
    Save-UrlToFile -Url ([string]$Entry.url) -Path $dest
    $origin = 'descarga'
  }

  # El SHA-256 se calcula sobre la COPIA: lo que se verifica es lo que se instala.
  $actual = Get-FileSha256 -Path $dest
  if (-not [string]::Equals($actual, ([string]$Entry.sha256).Replace(' ', ''), [StringComparison]::OrdinalIgnoreCase)) {
    [System.IO.File]::Delete($dest)
    Write-SetupLog -Message "SHA-256 distinto para $($Entry.id) ($origin): esperado $($Entry.sha256), encontrado $actual" -Level ERROR
    throw "$title no es el esperado (el SHA-256 no coincide). No se instala."
  }
  $subject = if ($Entry.PSObject.Properties['authenticodeSubject']) { [string]$Entry.authenticodeSubject } else { '' }
  if (-not (Test-ManifestValuePlaceholder -Value $subject)) {
    $sig = Get-FileSignatureInfo -Path $dest
    if ($sig.Status -ne 'Valid' -or $sig.Subject -notlike "*$subject*") {
      [System.IO.File]::Delete($dest)
      throw "La firma de $title no es la esperada (estado $($sig.Status)). No se instala."
    }
  }
  Microsoft.PowerShell.Utility\Unblock-File -LiteralPath $dest
  Write-SetupLog -Message "Artefacto $($Entry.id) verificado ($origin): $dest"
  $dest
}

# Descomprime un .zip con .NET (sin Add-Type: el ensamblado se carga por nombre). ExtractToDirectory rechaza rutas que
# salen de la carpeta de destino. Después se verifica el hash del árbol, que atrapa cualquier archivo de más.
function Expand-ZipArchive {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$ZipPath, [Parameter(Mandatory = $true)][string]$Destination)
  [void][System.Reflection.Assembly]::Load('System.IO.Compression.FileSystem, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089')
  [System.IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $Destination)
}

# ¿Hay archivos de artefactos en la carpeta artefactos\? (modo sin internet)
function Get-OfflineArtifactName {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$SourceDir)
  $dir = [System.IO.Path]::Combine($SourceDir, 'artefactos')
  if (-not [System.IO.Directory]::Exists($dir)) { return @() }
  @([System.IO.Directory]::GetFiles($dir) | ForEach-Object { [System.IO.Path]::GetFileName($_) })
}
