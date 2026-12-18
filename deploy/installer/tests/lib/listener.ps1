# Ocupa puertos TCP para probar que el instalador elige otros. Corre en un proceso aparte que queda vivo hasta que lo maten.
# Uso: powershell -File listener.ps1 -Puertos "3700,5491" -Marca <archivo que se crea cuando todos están ocupados>
param([Parameter(Mandatory = $true)][string]$Puertos, [Parameter(Mandatory = $true)][string]$Marca)
$ErrorActionPreference = 'Stop'
$ls = @()
try {
  foreach ($p in ($Puertos -split ',')) {
    $l = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Any, [int]$p.Trim())
    $l.Start()
    $ls += $l
  }
  [IO.File]::WriteAllText($Marca, 'listo')
} catch {
  [IO.File]::WriteAllText($Marca, ('error: ' + $_.Exception.Message))
  exit 1
}
while ($true) {
  foreach ($l in $ls) { while ($l.Pending()) { $c = $l.AcceptTcpClient(); $c.Close() } }
  Start-Sleep -Milliseconds 500
}
