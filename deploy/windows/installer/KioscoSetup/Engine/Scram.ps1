# Verificador SCRAM-SHA-256 del lado del cliente (ADR 009 7.3, S3): lo mismo que hace \password de psql.
# La clave no viaja a PostgreSQL: viaja el verificador "SCRAM-SHA-256$4096:salt$StoredKey:ServerKey".
# La clave se maneja como byte[] y se borra al terminar (B2). Como las claves de la base son solo letras y números ASCII
# (S2), la normalización SASLprep no cambia nada y no hace falta implementarla.

function Get-HmacSha256 {
  [OutputType([byte[]])]
  param([byte[]]$Key, [byte[]]$Data)
  $h = New-Object -TypeName System.Security.Cryptography.HMACSHA256 -ArgumentList (,$Key)
  try { , $h.ComputeHash($Data) } finally { $h.Dispose() }
}

# Núcleo con byte[]: sirve para el test con vectores conocidos (sal e iteraciones fijas).
function New-ScramSha256VerifierFromBytes {
  [CmdletBinding()]
  [OutputType([string])]
  param(
    [Parameter(Mandatory = $true)][byte[]]$PasswordBytes,
    [Parameter(Mandatory = $true)][byte[]]$Salt,
    [int]$Iterations = 4096
  )
  $saltedPassword = $null
  $clientKey = $null
  try {
    # PBKDF2-HMAC-SHA256 con la sobrecarga de byte[] (.NET Framework 4.7.2 o más): la clave nunca pasa a string.
    $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($PasswordBytes, $Salt, $Iterations, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
    try { $saltedPassword = $kdf.GetBytes(32) } finally { $kdf.Dispose() }
    $clientKey = Get-HmacSha256 -Key $saltedPassword -Data ([System.Text.Encoding]::UTF8.GetBytes('Client Key'))
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { $storedKey = $sha.ComputeHash($clientKey) } finally { $sha.Dispose() }
    $serverKey = Get-HmacSha256 -Key $saltedPassword -Data ([System.Text.Encoding]::UTF8.GetBytes('Server Key'))
    'SCRAM-SHA-256${0}:{1}${2}:{3}' -f $Iterations, [Convert]::ToBase64String($Salt), [Convert]::ToBase64String($storedKey), [Convert]::ToBase64String($serverKey)
  } finally {
    Clear-ByteArray $saltedPassword
    Clear-ByteArray $clientKey
  }
}

# Verificador para una clave tipeada. Sal de 16 bytes al azar (RNGCryptoServiceProvider) salvo que se pase una (tests).
function New-ScramSha256Verifier {
  [CmdletBinding()]
  [OutputType([string])]
  param(
    [Parameter(Mandatory = $true)][System.Security.SecureString]$Password,
    [byte[]]$Salt = $null,
    [int]$Iterations = 4096
  )
  if ($null -eq $Salt) {
    $Salt = New-Object byte[] 16
    $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
    try { $rng.GetBytes($Salt) } finally { $rng.Dispose() }
  }
  $bytes = ConvertTo-PasswordBytes -Password $Password
  try {
    $verifier = New-ScramSha256VerifierFromBytes -PasswordBytes $bytes -Salt $Salt -Iterations $Iterations
    # El verificador se trata como secreto: nunca va al registro.
    Register-SessionSecret -Value $verifier
    $verifier
  } finally { Clear-ByteArray $bytes }
}
