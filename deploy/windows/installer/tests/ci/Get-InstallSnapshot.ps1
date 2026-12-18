<#
  Foto del estado de la instalación para comprobar que la segunda corrida del instalador no cambia nada (ADR 009 12.2).
  Solo CI. Escribe un JSON con lo que importa: archivos de configuración (hash), el .env, el servicio, el firewall, las
  cuentas, la hora, y el hash de las claves guardadas de los roles de PostgreSQL (si la segunda corrida volviera a poner una
  clave, el verificador SCRAM cambiaría por la sal al azar). Aparte, cuántas veces se aplicó cada paso (state.json), solo
  informativo: hay pasos que siempre se aplican y no cambian nada.
#>
[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$OutFile)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Get-Sha256OfFile {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return 'no existe' }
  (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash
}

$snap = [ordered]@{}
$pgRoot = 'C:\Program Files\PostgreSQL\16'
$data = Join-Path $pgRoot 'data'
foreach ($rel in @('postgresql.conf', 'postgresql.auto.conf', 'pg_hba.conf', 'pg_ident.conf')) { $snap["pg/$rel"] = Get-Sha256OfFile -Path (Join-Path $data $rel) }
$snap['env'] = Get-Sha256OfFile -Path 'C:\kiosco\app\.env'
$snap['app/package.json'] = Get-Sha256OfFile -Path 'C:\kiosco\app\package.json'

# El código: cantidad de archivos y fecha de modificación más nueva (sin el .env). Si la segunda corrida lo extrajera de nuevo, cambia.
$count = 0
$newest = [DateTime]::MinValue
if (Test-Path 'C:\kiosco\app') {
  foreach ($f in [System.IO.Directory]::EnumerateFiles('C:\kiosco\app', '*', [System.IO.SearchOption]::AllDirectories)) {
    if ($f -like '*\.env') { continue }
    $count++
    $t = [System.IO.File]::GetLastWriteTimeUtc($f)
    if ($t -gt $newest) { $newest = $t }
  }
}
$snap['app/files'] = $count
$snap['app/newest'] = $newest.ToString('o')
$snap['app/untrustedFolders'] = @(Get-ChildItem 'C:\kiosco' -Directory -Filter '*no-confiable*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })

$sc = Join-Path $env:SystemRoot 'System32\sc.exe'
foreach ($name in @('kiosco-api', 'postgresql-x64-16')) {
  $svc = Get-Service -Name $name -ErrorAction SilentlyContinue
  $snap["service/$name"] = if ($svc) { "$($svc.Status)/$($svc.StartType)" } else { 'no existe' }
}
$snap['service/kiosco-api/config'] = (& $sc qc kiosco-api | Out-String).Trim()
$snap['firewall'] = @(Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow -ErrorAction SilentlyContinue | ForEach-Object { $_.DisplayName } | Sort-Object)
$snap['users'] = @(Get-LocalUser | ForEach-Object { "$($_.Name)/$($_.Enabled)" } | Sort-Object)
$snap['timezone'] = (Get-TimeZone).Id
$snap['network'] = @(Get-NetConnectionProfile | ForEach-Object { "$($_.InterfaceIndex)/$($_.NetworkCategory)" })

# Claves guardadas de los roles (hash del verificador; no se escribe el verificador) y datos que no tienen que cambiar.
$psql = Join-Path $pgRoot 'bin\psql.exe'
if ((Test-Path $psql) -and $env:KIOSCO_TEST_SECRET_POSTGRES) {
  $env:PGPASSWORD = $env:KIOSCO_TEST_SECRET_POSTGRES
  try {
    $sql = "SELECT rolname || ':' || md5(coalesce(rolpassword, '')) || ':' || rolsuper::text || ':' || rolcanlogin::text FROM pg_authid WHERE rolname !~ '^pg_' ORDER BY 1;"
    $roles = & $psql -X -q -A -t -h 127.0.0.1 -U postgres -d postgres -c $sql
    if ($LASTEXITCODE -ne 0) { throw "psql terminó con código $LASTEXITCODE." }
    $snap['pg/roles'] = @($roles | ForEach-Object { [string]$_ })
    $sql2 = "SELECT (SELECT count(*) FROM payment_methods), (SELECT count(*) FROM users WHERE role = 'OWNER'), (SELECT count(*) FROM _prisma_migrations);"
    $counts = & $psql -X -q -A -t -h 127.0.0.1 -U postgres -d kiosco -c $sql2
    if ($LASTEXITCODE -ne 0) { throw "psql terminó con código $LASTEXITCODE." }
    $snap['pg/counts'] = @($counts | ForEach-Object { [string]$_ })
  } finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
}

$attempts = [ordered]@{}
$statePath = 'C:\kiosco\installer\state.json'
if (Test-Path $statePath) {
  $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($p in $state.steps.PSObject.Properties) { $attempts[$p.Name] = "$($p.Value.status)/$($p.Value.attempts)" }
}

$result = [ordered]@{ snapshot = $snap; attempts = $attempts }
[System.IO.File]::WriteAllText($OutFile, ($result | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Foto guardada en $OutFile ($($snap.Count) datos, $($attempts.Count) pasos)."
