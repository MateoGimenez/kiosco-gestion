<#
  Restaura los adjuntos cifrados del espejo de copias (ADR 006 sección 7, paso 5). Descifra cada <nombre>.age a <nombre> en
  la carpeta de adjuntos SIN pisar lo que ya hay (cada uno a un .tmp y renombrado, siempre con --output: nunca con ">", que
  en Windows PowerShell 5.1 arruina los archivos). Al final aplica los permisos de la carpeta de adjuntos. Se corre como
  Administrador, con la clave privada del pendrive (que NO se copia al disco).

  Uso:
    powershell -ExecutionPolicy Bypass -File deploy\windows\restore-attachments.ps1 `
      -KeyFile E:\clave-copias-kiosco.txt -From C:\KioscoCopias\adjuntos -To C:\kiosco\data\uploads
  Un adjunto borrado hace menos de 30 días: -From C:\KioscoCopias\adjuntos-borrados\AAAA-MM-DD
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$KeyFile,
  [Parameter(Mandatory = $true)][string]$From,
  [string]$To = 'C:\kiosco\data\uploads',
  [string]$AgeDir = 'C:\kiosco\tools\age',
  [string]$ServiceAccount = 'NT SERVICE\kiosco-api'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Hay que correr este script como Administrador.'
}
$age = Join-Path $AgeDir 'age.exe'
if (-not (Test-Path -LiteralPath $age)) { throw "No está $age." }
if (-not (Test-Path -LiteralPath $KeyFile -PathType Leaf)) { throw "No existe el archivo de la clave: $KeyFile" }
if (-not (Test-Path -LiteralPath $From -PathType Container)) { throw "No existe la carpeta de origen: $From" }

New-Item -ItemType Directory -Force -Path $To | Out-Null
# Un enlace (junction) haría que icacls cambie permisos de otro lugar: se rechaza.
if (((Get-Item -LiteralPath $To -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw "La carpeta $To es un enlace (junction o enlace simbólico). Se rechaza."
}

$restored = 0; $skipped = 0; $failed = 0
foreach ($file in Get-ChildItem -LiteralPath $From -Filter '*.age' -File) {
  # Solo los nombres que usa el sistema (ADR 005): 32 hex + .jpg/.png/.pdf + .age
  if ($file.Name -notmatch '^[0-9a-f]{32}\.(jpg|png|pdf)\.age$') {
    Write-Warning "Se ignora $($file.Name): no tiene nombre de adjunto."
    $skipped++
    continue
  }
  $target = Join-Path $To $file.Name.Substring(0, $file.Name.Length - 4)
  if (Test-Path -LiteralPath $target) { $skipped++; continue }   # sin pisar lo que ya hay
  $tmp = "$target.tmp"
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
  & $age --decrypt --identity $KeyFile --output $tmp $file.FullName
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $tmp)) {
    Write-Warning "No se pudo descifrar $($file.Name)."
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    $failed++
    continue
  }
  Move-Item -LiteralPath $tmp -Destination $target
  $restored++
}

# Permisos de la carpeta de adjuntos (ADR 006 3.3): el servicio modifica; el usuario de Windows del kiosco, nada.
& icacls.exe $To /inheritance:r | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'icacls falló al sacar la herencia.' }
& icacls.exe $To /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "${ServiceAccount}:(OI)(CI)M" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'icacls falló al dar permisos.' }

Write-Host "Adjuntos: $restored restaurados, $skipped sin tocar (ya estaban o no son adjuntos), $failed con error."
if ($failed -gt 0) { exit 1 }
