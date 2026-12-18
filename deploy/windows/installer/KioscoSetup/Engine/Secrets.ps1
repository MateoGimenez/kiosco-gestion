# Claves: lista de secretos de la sesión (para redactar), validación (S2, P-4), clave de un solo uso y manejo en byte[] (B2).
# Nunca se guarda una clave en disco desde acá. Las claves viven en memoria (SecureString) hasta que termina el instalador.

# Textos secretos de esta sesión (valor exacto y su forma codificada para URL). Los usa Protect-LogText y verify.nosecrets.
$script:SessionSecrets = New-Object 'System.Collections.Generic.List[string]'
# Claves ya tipeadas en esta sesión: nombre -> SecureString.
$script:SecretCache = @{}

function Register-SessionSecret {
  [CmdletBinding()]
  param([AllowNull()][AllowEmptyString()][string]$Value)
  # Textos muy cortos redactarían palabras comunes del registro: las claves reales tienen 8 o más caracteres.
  if ([string]::IsNullOrEmpty($Value) -or $Value.Length -lt 4) { return }
  foreach ($v in @($Value, [Uri]::EscapeDataString($Value))) {
    if (-not $script:SessionSecrets.Contains($v)) { $script:SessionSecrets.Add($v) }
  }
}

function Get-SessionSecretList {
  [CmdletBinding()]
  param()
  $script:SessionSecrets.ToArray()
}

# Borra todo lo guardado en memoria (al terminar el instalador).
function Clear-SessionSecret {
  [CmdletBinding()]
  param()
  $script:SessionSecrets.Clear()
  foreach ($k in @($script:SecretCache.Keys)) {
    $script:SecretCache[$k].Dispose()
  }
  $script:SecretCache.Clear()
}

# --- SecureString <-> byte[] (B2) -------------------------------------------------------------------------------------

# Saca los bytes UTF-8 de la clave sin pasar por un string de PowerShell (que no se puede borrar de la memoria).
function ConvertTo-PasswordBytes {
  [CmdletBinding()]
  [OutputType([byte[]])]
  param([Parameter(Mandatory = $true)][System.Security.SecureString]$Password)
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Password)
  $chars = New-Object char[] $Password.Length
  try {
    [Runtime.InteropServices.Marshal]::Copy($bstr, $chars, 0, $chars.Length)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($chars)
  } finally {
    [Array]::Clear($chars, 0, $chars.Length)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
  , $bytes
}

function Clear-ByteArray {
  [CmdletBinding()]
  param([AllowNull()][byte[]]$Bytes)
  if ($null -ne $Bytes) { [Array]::Clear($Bytes, 0, $Bytes.Length) }
}

# Texto plano de una SecureString. Solo para lo que no admite otra cosa (PGPASSWORD en el entorno del hijo, la URL de
# Prisma). Quien lo llama lo registra como secreto y lo suelta apenas termina.
function ConvertFrom-SecureStringPlain {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][System.Security.SecureString]$Secure)
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function ConvertTo-SecureStringFromPlain {
  [CmdletBinding()]
  [OutputType([System.Security.SecureString])]
  param([Parameter(Mandatory = $true)][string]$Text)
  $s = New-Object System.Security.SecureString
  foreach ($c in $Text.ToCharArray()) { $s.AppendChar($c) }
  $s.MakeReadOnly()
  $s
}

function Test-ByteArrayEqual {
  [OutputType([bool])]
  param([byte[]]$A, [byte[]]$B)
  if ($A.Length -ne $B.Length) { return $false }
  $diff = 0
  for ($i = 0; $i -lt $A.Length; $i++) { $diff = $diff -bor ($A[$i] -bxor $B[$i]) }
  $diff -eq 0
}

# --- Reglas de las claves ---------------------------------------------------------------------------------------------

function New-PasswordCheck {
  param([bool]$Valid, [string]$Reason = '')
  [pscustomobject]@{ Valid = $Valid; Reason = $Reason }
}

# S2 y P-4: solo letras y números (A-Z, a-z, 0-9), 20 caracteres o más. -Distinct: las que NO pueden repetirse con esta
# (las otras de la base y, para la de postgres, las tres; con -DistinctName para decir cuál). Devuelve Valid y Reason.
function Test-DbPassword {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][System.Security.SecureString]$Password,
    [System.Security.SecureString[]]$Distinct = @(),
    [string[]]$DistinctName = @()
  )
  $bytes = ConvertTo-PasswordBytes -Password $Password
  try {
    if ($bytes.Length -lt 20) { return (New-PasswordCheck $false 'Tiene que tener 20 caracteres o más.') }
    foreach ($b in $bytes) {
      $ok = ($b -ge 48 -and $b -le 57) -or ($b -ge 65 -and $b -le 90) -or ($b -ge 97 -and $b -le 122)
      if (-not $ok) { return (New-PasswordCheck $false 'Usá solo letras (sin acentos ni eñe) y números: nada de espacios ni símbolos.') }
    }
    for ($i = 0; $i -lt $Distinct.Count; $i++) {
      $other = ConvertTo-PasswordBytes -Password $Distinct[$i]
      try {
        if (Test-ByteArrayEqual -A $bytes -B $other) {
          $who = if ($i -lt $DistinctName.Count) { " ($($DistinctName[$i]))" } else { '' }
          return (New-PasswordCheck $false "Es igual a otra de las claves$who. Tienen que ser todas distintas.")
        }
      } finally { Clear-ByteArray $other }
    }
    New-PasswordCheck $true
  } finally { Clear-ByteArray $bytes }
}

# Reglas de la aplicación (PasswordSchema de packages/shared: mínimo 8 caracteres y máximo 72 bytes en UTF-8, sin recortar).
function Test-OwnerPassword {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][System.Security.SecureString]$Password)
  if ($Password.Length -lt 8) { return (New-PasswordCheck $false 'Tiene que tener al menos 8 caracteres.') }
  $bytes = ConvertTo-PasswordBytes -Password $Password
  try {
    if ($bytes.Length -gt 72) { return (New-PasswordCheck $false 'Es demasiado larga (máximo 72 bytes).') }
    New-PasswordCheck $true
  } finally { Clear-ByteArray $bytes }
}

# UsernameSchema: minúsculas, 3 a 30 caracteres de [a-z0-9._-] (se recorta y se pasa a minúsculas, como la aplicación).
function Test-OwnerUsername {
  [CmdletBinding()]
  param([AllowEmptyString()][string]$Name)
  $n = $Name.Trim().ToLowerInvariant()
  if ($n -notmatch '^[a-z0-9._-]{3,30}$') {
    return (New-PasswordCheck $false 'Usá de 3 a 30 letras sin acento, números, punto, guion o guion bajo.')
  }
  New-PasswordCheck $true
}

# FullNameSchema: de 1 a 80 caracteres sin contar los espacios de los extremos.
function Test-OwnerFullName {
  [CmdletBinding()]
  param([AllowEmptyString()][string]$Name)
  $n = $Name.Trim()
  if ($n.Length -lt 1) { return (New-PasswordCheck $false 'Ingresá el nombre.') }
  if ($n.Length -gt 80) { return (New-PasswordCheck $false 'El nombre es demasiado largo (máximo 80).') }
  New-PasswordCheck $true
}

# Clave de un solo uso del instalador de EDB (M1): 32 caracteres [A-Za-z0-9] del generador criptográfico de .NET, con
# descarte de valores para no sesgar (248 = 62 x 4). Queda registrada de inmediato en la lista del redactor.
function New-OneTimePassword {
  [CmdletBinding()]
  [OutputType([string])]
  param([int]$Length = 32)
  $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
  $sb = New-Object System.Text.StringBuilder
  $buf = New-Object byte[] 1
  try {
    while ($sb.Length -lt $Length) {
      $rng.GetBytes($buf)
      if ($buf[0] -ge 248) { continue }
      [void]$sb.Append($alphabet[$buf[0] % 62])
    }
  } finally { $rng.Dispose() }
  $value = $sb.ToString()
  Register-SessionSecret -Value $value
  $value
}

# JWT_SECRET: 48 bytes al azar en base64url, dentro del proceso (nunca se imprime).
function New-JwtSecret {
  [CmdletBinding()]
  [OutputType([string])]
  param()
  $bytes = New-Object byte[] 48
  $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $text = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  Clear-ByteArray $bytes
  Register-SessionSecret -Value $text
  $text
}

# --- Caché de claves de la sesión -------------------------------------------------------------------------------------

function Set-CachedSecret {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name, [Parameter(Mandatory = $true)][System.Security.SecureString]$Value)
  $copy = $Value.Copy()
  $copy.MakeReadOnly()
  if ($script:SecretCache.ContainsKey($Name)) { $script:SecretCache[$Name].Dispose() }
  $script:SecretCache[$Name] = $copy
  Register-SessionSecret -Value (ConvertFrom-SecureStringPlain -Secure $Value)
}

function Get-CachedSecret {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name)
  if ($script:SecretCache.ContainsKey($Name)) { return $script:SecretCache[$Name] }
  $null
}

function Test-CachedSecret {
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)][string]$Name)
  $script:SecretCache.ContainsKey($Name)
}
