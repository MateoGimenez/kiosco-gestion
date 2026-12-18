<#
  Restaura los adjuntos cifrados del espejo de copias (ADR 006 sección 7, paso 5). Descifra cada <nombre>.age a <nombre> en
  la carpeta de adjuntos SIN pisar lo que ya hay (cada uno a un .tmp y renombrado, siempre con --output: nunca con ">", que
  en Windows PowerShell 5.1 arruina los archivos). Al final aplica los permisos de la carpeta de adjuntos. Se corre como
  Administrador, con la clave privada del pendrive o de la copia en papel (en ningún caso se copia al disco).

  Uso (hay que elegir UNA de las dos formas de dar la clave; PowerShell rechaza que vengan las dos):
    1) Clave en el pendrive:
    powershell -ExecutionPolicy Bypass -File deploy\windows\restore-attachments.ps1 `
      -KeyFile E:\clave-copias-kiosco.txt -From C:\KioscoCopias\adjuntos -To C:\kiosco\data\uploads
    2) Clave en papel (ADR 006 sección 7.1): el script la pide una vez (no se ve al tipearla), la guarda solo en memoria
       y se la pasa a age por la entrada estándar; nunca la escribe en un archivo. Muestra los ÚLTIMOS 8 CARACTERES de la
       clave pública: tienen que coincidir con la hoja de la clave antes de seguir.
    powershell -ExecutionPolicy Bypass -File deploy\windows\restore-attachments.ps1 `
      -KeyPrompt -From C:\KioscoCopias\adjuntos -To C:\kiosco\data\uploads
    (Conviene correrlo en una ventana nueva y cerrarla al terminar.)
  Un adjunto borrado hace menos de 30 días: -From C:\KioscoCopias\adjuntos-borrados\AAAA-MM-DD
#>
[CmdletBinding(DefaultParameterSetName = 'KeyFile')]
param(
  [Parameter(Mandatory = $true, ParameterSetName = 'KeyFile')][string]$KeyFile,
  [Parameter(Mandatory = $true, ParameterSetName = 'KeyPrompt')][switch]$KeyPrompt,
  [Parameter(Mandatory = $true)][string]$From,
  [string]$To = 'C:\kiosco\data\uploads',
  [string]$AgeDir = 'C:\kiosco\tools\age',
  [string]$ServiceAccount = 'NT SERVICE\kiosco-api'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot 'lib\KioscoCommon.psm1') -Force -DisableNameChecking

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Hay que correr este script como Administrador.'
}
$age = Join-Path $AgeDir 'age.exe'
if (-not (Test-Path -LiteralPath $age)) { throw "No está $age." }
if ($PSCmdlet.ParameterSetName -eq 'KeyFile' -and -not (Test-Path -LiteralPath $KeyFile -PathType Leaf)) {
  throw "No existe el archivo de la clave: $KeyFile"
}
$keygen = Join-Path $AgeDir 'age-keygen.exe'
if ($PSCmdlet.ParameterSetName -eq 'KeyPrompt' -and -not (Test-Path -LiteralPath $keygen)) { throw "No está $keygen." }
if (-not (Test-Path -LiteralPath $From -PathType Container)) { throw "No existe la carpeta de origen: $From" }

New-Item -ItemType Directory -Force -Path $To | Out-Null
# Un enlace (junction) haría que se cambien permisos de otro lugar: se rechaza.
if (((Get-Item -LiteralPath $To -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw "La carpeta $To es un enlace (junction o enlace simbólico). Se rechaza."
}
# Rutas completas ahora: más abajo se cambia de carpeta de trabajo (error 2).
$From = (Resolve-Path -LiteralPath $From).ProviderPath
$To = (Resolve-Path -LiteralPath $To).ProviderPath
if ($PSCmdlet.ParameterSetName -eq 'KeyFile') { $KeyFile = (Resolve-Path -LiteralPath $KeyFile).ProviderPath }

# Clave en papel: solo en memoria. Nunca se escribe $k en un archivo, ni en Write-Verbose/Write-Host, ni en un mensaje
# de error, ni en un transcript (no usar Start-Transcript en esta ventana).
$k = $null
$bstr = [IntPtr]::Zero
$exitCode = 0
# No depender de la carpeta donde está parada la consola (error 2).
Push-Location $env:SystemRoot
try {
  if ($PSCmdlet.ParameterSetName -eq 'KeyPrompt') {
    $secure = Read-Host 'Clave privada del papel (AGE-SECRET-KEY-PQ-1...; no se ve al tipear)' -AsSecureString
    try {
      $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
      $k = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    } finally {
      $secure.Dispose()
    }
    $k = ($k -replace '\s', '').ToUpperInvariant()
    # Sin espacios y en mayúsculas (age rechaza minúsculas). Si no tiene el formato, se corta SIN mostrar lo tipeado.
    if ($k -cnotmatch '^AGE-SECRET-KEY-PQ-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]+$') {
      throw 'La clave no tiene el formato esperado (AGE-SECRET-KEY-PQ-1 seguido de letras y números). Revisá lo tipeado contra el papel y volvé a correr el script.'
    }
    # La clave va por la entrada estándar en UTF-8 sin BOM (Invoke-NativeCommand): nunca por la línea de comandos. Si apareciera
    # en alguna salida o error, se tapa.
    $pub = Invoke-NativeCommand -FilePath $keygen -ArgumentList @('-y', '-') -StdIn "$k`n" -SecretValue @($k)
    if ($pub.ExitCode -ne 0 -or -not $pub.Output.Trim()) {
      throw 'age-keygen no aceptó la clave (probablemente hay una letra mal tipeada). No se descifró nada.'
    }
    $pubText = (($pub.Output -split "\r?\n" | Where-Object { $_ -ne '' }) -join '').Trim()
    Write-Host ("Clave pública que corresponde a la clave tipeada: termina en {0}" -f $pubText.Substring($pubText.Length - 8))
    Write-Host 'Compará esos 8 caracteres con la hoja de la clave (y con CLAVE-PUBLICA.txt). Si no coinciden, cortá con Ctrl+C.'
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
    if ($PSCmdlet.ParameterSetName -eq 'KeyPrompt') {
      # La clave va por la entrada estándar (--identity -): no pasa por la línea de comandos ni por ningún archivo.
      $dec = Invoke-NativeCommand -FilePath $age -StdIn "$k`n" -SecretValue @($k) `
        -ArgumentList @('--decrypt', '--identity', '-', '--output', $tmp, $file.FullName)
    } else {
      $dec = Invoke-NativeCommand -FilePath $age `
        -ArgumentList @('--decrypt', '--identity', $KeyFile, '--output', $tmp, $file.FullName)
    }
    if ($dec.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $tmp)) {
      Write-Warning "No se pudo descifrar $($file.Name)."
      Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
      $failed++
      continue
    }
    Move-Item -LiteralPath $tmp -Destination $target
    $restored++
  }

  # Permisos de la carpeta de adjuntos (ADR 006 3.3): el servicio modifica; el usuario de Windows del kiosco, nada.
  # Armados desde cero (sin icacls): quedan exactamente estas tres cuentas, sin herencia.
  Set-FolderAcl -Path $To -Rule @(
    (New-AclRule -Identity 'S-1-5-32-544' -Rights FullControl),
    (New-AclRule -Identity 'S-1-5-18' -Rights FullControl),
    (New-AclRule -Identity $ServiceAccount -Rights Modify))

  Write-Host "Adjuntos: $restored restaurados, $skipped sin tocar (ya estaban o no son adjuntos), $failed con error."

  if ($failed -gt 0) { $exitCode = 1 }
} finally {
  # Borrar la clave de la memoria en cuanto se puede.
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  Pop-Location
  Remove-Variable -Name k, pub, pubText -ErrorAction SilentlyContinue
}
exit $exitCode
