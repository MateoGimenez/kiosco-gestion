# Compila Kiosco.exe con csc.exe de .NET Framework 4.x (viene con Windows).
# Salida: deploy\installer\launcher\bin\Kiosco.exe
$ErrorActionPreference = 'Stop'
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$icono = Join-Path $aqui '..\assets\kiosco.ico'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
New-Item -ItemType Directory -Force (Join-Path $aqui 'bin') | Out-Null
& $csc /nologo /target:winexe /platform:anycpu /optimize+ `
  "/out:$aqui\bin\Kiosco.exe" "/win32icon:$icono" "/win32manifest:$aqui\app.manifest" `
  "/resource:$icono,kiosco.ico" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll `
  /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll `
  "$aqui\Kiosco.cs"
if ($LASTEXITCODE -ne 0) { throw "csc.exe fallo con codigo $LASTEXITCODE" }
Write-Host "Listo: $aqui\bin\Kiosco.exe"
