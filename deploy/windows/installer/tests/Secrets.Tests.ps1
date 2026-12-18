# Claves: validación (S2, P-4), reglas del dueño, SCRAM con el vector de la RFC 7677 y limpieza de bytes (B2).
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Claves de la base (Test-DbPassword)' {
  It 'acepta 20 o más letras y números' {
    InModuleScope KioscoSetup {
      (Test-DbPassword -Password (ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234')).Valid | Should -BeTrue
    }
  }
  It 'rechaza menos de 20 caracteres' {
    InModuleScope KioscoSetup {
      (Test-DbPassword -Password (ConvertTo-SecureStringFromPlain -Text 'Corta1234')).Valid | Should -BeFalse
    }
  }
  It 'rechaza símbolos, espacios, acentos y eñe' {
    InModuleScope KioscoSetup {
      foreach ($t in @('AbCdEfGhIjKlMnOp12!4', 'AbCdEfGhIjKlMnOp 234', 'AbCdEfGhIjKlMnOp12ñ4', 'AbCdEfGhIjKlMnOp12é4')) {
        (Test-DbPassword -Password (ConvertTo-SecureStringFromPlain -Text $t)).Valid | Should -BeFalse -Because $t
      }
    }
  }
  It 'rechaza una clave igual a otra de las ya elegidas y lo dice' {
    InModuleScope KioscoSetup {
      $a = ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234'
      $b = ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234'
      $r = Test-DbPassword -Password $b -Distinct @($a) -DistinctName @('kiosco_app')
      $r.Valid | Should -BeFalse
      $r.Reason | Should -Match 'kiosco_app'
    }
  }
  It 'acepta una clave distinta de las otras' {
    InModuleScope KioscoSetup {
      $a = ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234'
      $c = ConvertTo-SecureStringFromPlain -Text 'ZyXwVuTsRqPoNmLk9876'
      (Test-DbPassword -Password $c -Distinct @($a) -DistinctName @('postgres')).Valid | Should -BeTrue
    }
  }
}

Describe 'Reglas del dueño (las de la aplicación)' {
  It 'la clave: mínimo 8 caracteres y máximo 72 bytes en UTF-8' {
    InModuleScope KioscoSetup {
      (Test-OwnerPassword -Password (ConvertTo-SecureStringFromPlain -Text '1234567')).Valid | Should -BeFalse
      (Test-OwnerPassword -Password (ConvertTo-SecureStringFromPlain -Text '12345678')).Valid | Should -BeTrue
      (Test-OwnerPassword -Password (ConvertTo-SecureStringFromPlain -Text ('a' * 72))).Valid | Should -BeTrue
      (Test-OwnerPassword -Password (ConvertTo-SecureStringFromPlain -Text ('a' * 73))).Valid | Should -BeFalse
      # 40 eñes = 80 bytes en UTF-8, aunque sean solo 40 caracteres.
      (Test-OwnerPassword -Password (ConvertTo-SecureStringFromPlain -Text ([string]::new([char]0x00F1, 40)))).Valid | Should -BeFalse
    }
  }
  It 'el usuario: minúsculas, 3 a 30, solo [a-z0-9._-] (se recorta y se pasa a minúsculas)' {
    InModuleScope KioscoSetup {
      (Test-OwnerUsername -Name ' Dueno ').Valid | Should -BeTrue
      (Test-OwnerUsername -Name 'ab').Valid | Should -BeFalse
      (Test-OwnerUsername -Name 'due ño').Valid | Should -BeFalse
      (Test-OwnerUsername -Name ('a' * 31)).Valid | Should -BeFalse
    }
  }
  It 'el nombre completo: de 1 a 80 caracteres y acepta acentos' {
    InModuleScope KioscoSetup {
      (Test-OwnerFullName -Name '  ').Valid | Should -BeFalse
      (Test-OwnerFullName -Name ('a' * 81)).Valid | Should -BeFalse
      (Test-OwnerFullName -Name 'María Núñez').Valid | Should -BeTrue
    }
  }
}

Describe 'Bytes de la clave (B2)' {
  It 'ConvertTo-PasswordBytes devuelve UTF-8 y Clear-ByteArray los pone en cero' {
    InModuleScope KioscoSetup {
      $b = ConvertTo-PasswordBytes -Password (ConvertTo-SecureStringFromPlain -Text 'añ1')
      ($b -join ',') | Should -Be '97,195,177,49'
      Clear-ByteArray $b
      @($b | Where-Object { $_ -ne 0 }).Count | Should -Be 0
    }
  }
  It 'la clave de un solo uso tiene 32 caracteres alfanuméricos, es distinta cada vez y queda registrada para el registro' {
    InModuleScope KioscoSetup {
      Clear-SessionSecret
      $a = New-OneTimePassword
      $b = New-OneTimePassword
      $a | Should -Match '^[A-Za-z0-9]{32}$'
      $a | Should -Not -Be $b
      Get-SessionSecretList | Should -Contain $a
    }
  }
  It 'el secreto JWT es base64url de 48 bytes' {
    InModuleScope KioscoSetup {
      (New-JwtSecret) | Should -Match '^[A-Za-z0-9_-]{64}$'
    }
  }
}

Describe 'Verificador SCRAM-SHA-256 (S3)' {
  # Vector de la RFC 7677 (usuario "user", clave "pencil", sal W22Z..., 4096 iteraciones).
  BeforeAll {
    $script:AuthMessage = 'n=user,r=rOprNGfwEbeRWgbNEkqO,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096,c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0'
  }
  It 'con el vector de la RFC, el verificador reproduce la firma del servidor y la prueba del cliente' {
    InModuleScope KioscoSetup -Parameters @{ AuthMessage = $script:AuthMessage } {
      param($AuthMessage)
      $salt = [Convert]::FromBase64String('W22ZaJ0SNY7soEsUEjb6gQ==')
      $v = New-ScramSha256Verifier -Password (ConvertTo-SecureStringFromPlain -Text 'pencil') -Salt $salt -Iterations 4096
      $v | Should -Match '^SCRAM-SHA-256\$4096:W22ZaJ0SNY7soEsUEjb6gQ==\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$'
      $parts = ($v -split '\$')[2] -split ':'
      $storedKey = [Convert]::FromBase64String($parts[0])
      $serverKey = [Convert]::FromBase64String($parts[1])
      $msg = [System.Text.Encoding]::UTF8.GetBytes($AuthMessage)
      # ServerSignature = HMAC(ServerKey, AuthMessage), valor publicado en la RFC 7677.
      [Convert]::ToBase64String((Get-HmacSha256 -Key $serverKey -Data $msg)) | Should -Be '6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4='
      # ClientKey = ClientProof XOR HMAC(StoredKey, AuthMessage); y H(ClientKey) tiene que ser StoredKey.
      $proof = [Convert]::FromBase64String('dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=')
      $sig = Get-HmacSha256 -Key $storedKey -Data $msg
      $clientKey = New-Object byte[] 32
      for ($i = 0; $i -lt 32; $i++) { $clientKey[$i] = $proof[$i] -bxor $sig[$i] }
      $sha = [System.Security.Cryptography.SHA256]::Create()
      [Convert]::ToBase64String($sha.ComputeHash($clientKey)) | Should -Be ([Convert]::ToBase64String($storedKey))
    }
  }
  It 'sin sal pasada usa una sal distinta cada vez y el verificador queda registrado como secreto' {
    InModuleScope KioscoSetup {
      Clear-SessionSecret
      $p = ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234'
      $a = New-ScramSha256Verifier -Password $p
      $b = New-ScramSha256Verifier -Password $p
      $a | Should -Not -Be $b
      Get-SessionSecretList | Should -Contain $a
    }
  }
}
