<#
  Prepara la carpeta artefactos\ del modo sin internet (ADR 009 5.5): baja los artefactos del manifiesto (artifacts.json),
  verifica el SHA-256 de cada uno y los deja listos para copiar al pendrive junto al .exe.

  Cómo trabaja (mismo criterio que ADR 006 3.2: lo que se verifica es lo que se usa):
    1. Cada archivo se baja (o se copia desde -SourceDir) a una carpeta de trabajo BLOQUEADA, con permisos armados desde
       cero (solo quien corre el script y SYSTEM).
    2. El SHA-256 se calcula SOBRE ESA COPIA y tiene que ser igual al del manifiesto. Si no coincide, se frena: no hay
       "seguir igual".
    3. Si el manifiesto trae authenticodeSubject, se comprueba además la firma (estado Valid y firmante esperado).
    4. Recién entonces se copia a -OutDir y se vuelve a calcular el SHA-256 de la copia final.

  Modo sin internet: con -SourceDir (por ejemplo, la carpeta artefactos\ que está al lado del .exe) se usan los archivos que
  estén ahí y no se baja nada; con -Offline, un archivo que falte es un error (no se intenta bajarlo).

  Ejemplos:
    .\Get-KioscoArtifacts.ps1 -OutDir D:\artefactos -Id postgresql,node,winsw,age
    .\Get-KioscoArtifacts.ps1 -ManifestPath .\artifacts.json -OutDir D:\artefactos          (con el manifiesto del release)
    .\Get-KioscoArtifacts.ps1 -OutDir D:\artefactos -SourceDir E:\artefactos -Offline        (solo verificar lo que hay)

  Windows PowerShell 5.1. Sin Invoke-Expression, Add-Type ni 2>&1.
#>
[CmdletBinding()]
param(
  # Manifiesto con los artefactos. Por defecto, el de la carpeta del instalador (plantilla del repositorio).
  [string]$ManifestPath = (Join-Path $PSScriptRoot '..\artifacts.json'),
  # Carpeta de salida (artefactos\). Se crea si no existe.
  [string]$OutDir,
  # Carpeta con archivos ya descargados (modo sin internet). Opcional.
  [string]$SourceDir,
  # No intentar descargar nada: lo que falte en -SourceDir es un error.
  [switch]$Offline,
  # Solo estos artefactos (por id). Sin esto, todos los del manifiesto.
  [string[]]$Id = @(),
  # Dónde crear la carpeta de trabajo bloqueada. Por defecto, TEMP de quien corre.
  [string]$StagingRoot = $env:TEMP
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot '..\..\lib\KioscoCommon.psm1') -Force -DisableNameChecking
Import-Module (Join-Path $PSScriptRoot 'PackagingCommon.psm1') -Force -DisableNameChecking

# Lee el manifiesto y comprueba lo mínimo (formato, https, SHA-256 de 64 caracteres hexadecimales).
function Read-ArtifactManifest {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "No se encuentra el manifiesto $Path." }
  $manifest = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.formatVersion -ne 1) { throw "El manifiesto tiene un formato desconocido ($($manifest.formatVersion))." }
  $manifest
}

function Assert-ArtifactComplete {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$Artifact)
  foreach ($field in @('id', 'fileName', 'url', 'sha256')) {
    if (-not ($Artifact.PSObject.Properties.Name -contains $field) -or [string]::IsNullOrWhiteSpace([string]$Artifact.$field)) {
      throw "El artefacto '$($Artifact.id)' no tiene '$field' en el manifiesto (si es el paquete del código, usá el manifiesto armado por el release)."
    }
  }
  if ($Artifact.sha256 -notmatch '^[0-9A-Fa-f]{64}$') { throw "El SHA-256 de '$($Artifact.id)' en el manifiesto no es válido." }
  if ($Artifact.url -notmatch '^https://') { throw "La dirección de '$($Artifact.id)' no es https." }
  # El nombre de archivo se usa para armar rutas: nada de carpetas ni caracteres raros.
  if ($Artifact.fileName -notmatch '^[A-Za-z0-9][A-Za-z0-9._+-]*$') { throw "El nombre de archivo de '$($Artifact.id)' no es válido." }
}

# Carpeta de trabajo bloqueada: ACL armada desde cero (solo el usuario actual y SYSTEM), dueño el usuario actual.
function New-LockedStagingFolder {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][string]$Root)
  $path = Join-Path $Root ('kiosco-artifacts-' + [Guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory -Path $path)
  $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  Set-FolderAcl -Path $path -Owner $me -Rule @(
    (New-AclRule -Identity $me -Rights FullControl),
    (New-AclRule -Identity 'S-1-5-18' -Rights FullControl)
  )
  $path
}

function Save-ArtifactDownload {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Url, [Parameter(Mandatory = $true)][string]$Destination)
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  # La barra de progreso de Invoke-WebRequest en 5.1 hace la descarga muchas veces más lenta.
  $previous = $ProgressPreference
  $ProgressPreference = 'SilentlyContinue'
  try {
    $lastError = $null
    foreach ($attempt in 1..3) {
      try {
        Invoke-WebRequest -Uri $Url -OutFile $Destination -UseBasicParsing
        return
      } catch {
        $lastError = $_
        Write-Warning "Intento $attempt de 3 fallido para ${Url}: $($_.Exception.Message)"
        if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Force }
        Start-Sleep -Seconds (2 * $attempt)
      }
    }
    throw "No se pudo descargar $Url. $($lastError.Exception.Message)"
  } finally { $ProgressPreference = $previous }
}

# Firma Authenticode (segunda barrera: no reemplaza al SHA-256).
function Assert-ArtifactSignature {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$ExpectedSubject)
  $sig = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $Path
  if ($sig.Status -ne 'Valid') { throw "La firma de $([IO.Path]::GetFileName($Path)) no es válida (estado: $($sig.Status))." }
  if ($sig.SignerCertificate.Subject -ne $ExpectedSubject) {
    throw "El firmante de $([IO.Path]::GetFileName($Path)) no es el esperado. Esperado: $ExpectedSubject. Encontrado: $($sig.SignerCertificate.Subject)."
  }
}

# Obtiene UN artefacto verificado y lo deja en OutDir. Devuelve un objeto con Id, FileName, Path, Sha256 y Origin.
function Get-VerifiedArtifact {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)]$Artifact,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [Parameter(Mandatory = $true)][string]$StagingDir,
    [string]$SourceDir,
    [switch]$Offline
  )
  Assert-ArtifactComplete -Artifact $Artifact
  $name = $Artifact.fileName
  $expected = $Artifact.sha256.ToUpperInvariant()
  $staged = Join-Path $StagingDir $name

  $origin = 'descarga'
  $local = $null
  if ($SourceDir) {
    $candidate = Join-Path $SourceDir $name
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $local = $candidate }
  }
  if ($local) {
    # Primero se COPIA a la carpeta bloqueada y se verifica la copia: si el original cambia después, no afecta.
    Copy-Item -LiteralPath $local -Destination $staged
    $origin = 'carpeta local'
  } elseif ($Offline) {
    throw "Falta $name en la carpeta de artefactos y está pedido el modo sin internet."
  } else {
    Write-Host "Bajando $name ..."
    Save-ArtifactDownload -Url $Artifact.url -Destination $staged
  }

  $actual = Get-FileSha256Hex -Path $staged
  if ($actual -ne $expected) {
    throw "El SHA-256 de $name no es el esperado (esperado $expected, encontrado $actual). No se usa."
  }
  if ($Artifact.PSObject.Properties.Name -contains 'authenticodeSubject' -and -not [string]::IsNullOrWhiteSpace([string]$Artifact.authenticodeSubject)) {
    Assert-ArtifactSignature -Path $staged -ExpectedSubject $Artifact.authenticodeSubject
  }

  [void](New-Item -ItemType Directory -Path $OutDir -Force)
  $final = Join-Path $OutDir $name
  $sameFile = $local -and ([IO.Path]::GetFullPath($local) -eq [IO.Path]::GetFullPath($final))
  if (-not $sameFile) {
    # Se copia con un nombre temporal y se renombra: nunca queda un archivo a medias con el nombre final.
    $tmp = "$final.part"
    Copy-Item -LiteralPath $staged -Destination $tmp -Force
    Move-Item -LiteralPath $tmp -Destination $final -Force
  }
  $finalHash = Get-FileSha256Hex -Path $final
  if ($finalHash -ne $expected) {
    if (-not $sameFile) { Remove-Item -LiteralPath $final -Force }
    throw "La copia final de $name no coincide con el SHA-256 del manifiesto."
  }
  Microsoft.PowerShell.Utility\Unblock-File -LiteralPath $final
  [pscustomobject]@{ Id = $Artifact.id; FileName = $name; Path = $final; Sha256 = $finalHash; Origin = $origin }
}

# --- Programa principal (no corre si el archivo se carga con ". .\Get-KioscoArtifacts.ps1", por ejemplo en los tests) ---------

if ($MyInvocation.InvocationName -ne '.') {
  if (-not $OutDir) { throw 'Falta -OutDir (la carpeta artefactos\ de destino).' }
  $manifest = Read-ArtifactManifest -Path $ManifestPath
  $list = @($manifest.artifacts)
  if ($Id.Count -gt 0) {
    $unknown = @($Id | Where-Object { $list.id -notcontains $_ })
    if ($unknown.Count -gt 0) { throw "Artefactos que no están en el manifiesto: $($unknown -join ', ')." }
    $list = @($list | Where-Object { $Id -contains $_.id })
  }
  if ($list.Count -eq 0) { throw 'No hay artefactos para preparar.' }

  $staging = New-LockedStagingFolder -Root $StagingRoot
  try {
    $done = foreach ($artifact in $list) {
      Get-VerifiedArtifact -Artifact $artifact -OutDir $OutDir -StagingDir $staging -SourceDir $SourceDir -Offline:$Offline
    }
  } finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
  }
  Write-Host ''
  foreach ($d in $done) { Write-Host ("[ok] {0}  {1}  ({2})" -f $d.FileName, $d.Sha256, $d.Origin) }
  Write-Host "Listo: $(@($done).Count) archivo(s) verificados en $OutDir."
}
