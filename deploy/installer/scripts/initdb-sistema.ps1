# Corre initdb como SYSTEM (lo lanza install.ps1 con una tarea de una sola vez).
# Por qué: PostgreSQL en Windows no corre con permisos de administrador (initdb le saca el grupo Administradores
# a su propio proceso) y la carpeta de datos solo da acceso a Administradores, SYSTEM y la cuenta kiosco-db.
# Como SYSTEM entra por su propio nombre. Recibe solo rutas: la contraseña va en el archivo --pwfile (carpeta secretos).
param(
  [Parameter(Mandatory = $true)][string]$PgBin,
  [Parameter(Mandatory = $true)][string]$DataDir,
  [Parameter(Mandatory = $true)][string]$PwFile,
  [Parameter(Mandatory = $true)][string]$Locale,
  [Parameter(Mandatory = $true)][string]$ResultFile
)
$ErrorActionPreference = 'Continue'
$out = & (Join-Path $PgBin 'initdb.exe') -D $DataDir -U postgres "--pwfile=$PwFile" -E UTF8 "--locale=$Locale" --auth=scram-sha-256 2>&1 | Out-String
$code = $LASTEXITCODE
$tmp = "$ResultFile.tmp"
[IO.File]::WriteAllText($tmp, ("{0}`r`n{1}" -f $code, $out), (New-Object Text.UTF8Encoding($false)))
Move-Item -Force -LiteralPath $tmp -Destination $ResultFile
