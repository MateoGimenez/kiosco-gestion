# Registro (redacción en dos capas, CreateNew, enlaces) y estado sin claves (ADR 009 5.3 y 5.4).
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Redacción del registro' {
  It 'oculta los secretos de la sesión (también codificados para URL) y los patrones conocidos' {
    InModuleScope KioscoSetup {
      Clear-SessionSecret
      Register-SessionSecret -Value 'MiClaveSecreta2026XY'
      Register-SessionSecret -Value 'con espacio&simbolo'
      $t = Protect-LogText -Text 'clave MiClaveSecreta2026XY y con espacio&simbolo y con%20espacio%26simbolo'
      $t | Should -Not -Match 'MiClaveSecreta2026XY'
      $t | Should -Not -Match 'con espacio&simbolo'
      $t | Should -Not -Match 'con%20espacio%26simbolo'
      (Protect-LogText -Text 'url postgresql://kiosco_app:Pass1234@127.0.0.1:5432/kiosco') | Should -Not -Match 'Pass1234'
      (Protect-LogText -Text 'AGE-SECRET-KEY-PQ-1ABCDEF') | Should -Not -Match 'ABCDEF'
      (Protect-LogText -Text 'x SCRAM-SHA-256$4096:aaa$bbb:ccc y') | Should -Not -Match 'aaa'
      (Protect-LogText -Text 'initdb --superpassword Clave123') | Should -Not -Match 'Clave123'
      (Protect-LogText -Text "JWT_SECRET=abcdef`nPGPASSWORD=zzz") | Should -Not -Match 'abcdef|zzz'
      Clear-SessionSecret
    }
  }
  It 'ignora secretos de menos de 4 caracteres (reemplazaría letras sueltas en todo el texto)' {
    InModuleScope KioscoSetup {
      Clear-SessionSecret
      Register-SessionSecret -Value 'ab'
      (Protect-LogText -Text 'abecedario') | Should -Be 'abecedario'
    }
  }
  It 'Write-SetupLog escribe el texto ya redactado en el archivo' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      Clear-SessionSecret
      Register-SessionSecret -Value 'SecretoDeLaSesion99'
      $path = Open-SetupLog -LogsDir $Dir
      Write-SetupLog -Message 'usa SecretoDeLaSesion99 acá'
      Close-SetupLog
      $text = [System.IO.File]::ReadAllText($path)
      $text | Should -Not -Match 'SecretoDeLaSesion99'
      $text | Should -Match '\[oculto\]'
      [System.IO.Path]::GetFileName($path) | Should -Match '^instalacion-\d{8}-\d{6}\.log$'
      Clear-SessionSecret
    }
  }
  It 'no pisa un registro que ya existe (CreateNew)' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $now = Get-Date '2026-01-02 03:04:05'
      $first = Open-SetupLog -LogsDir $Dir -Now $now
      Close-SetupLog
      { Open-SetupLog -LogsDir $Dir -Now $now } | Should -Throw
      Test-Path $first | Should -BeTrue
    }
  }
  It 'Resume-SetupLog agrega al final del mismo archivo' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $path = Open-SetupLog -LogsDir $Dir -Now (Get-Date '2026-02-02 03:04:05')
      Write-SetupLog -Message 'primera'
      Close-SetupLog
      Resume-SetupLog -Path $path
      Write-SetupLog -Message 'segunda'
      Close-SetupLog
      $text = [System.IO.File]::ReadAllText($path)
      $text.IndexOf('primera') | Should -BeLessThan $text.IndexOf('segunda')
    }
  }
}

Describe 'Estado (state.json)' {
  It 'se guarda y se lee de vuelta sin pasar por un archivo a medias' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $file = Join-Path $Dir 'state.json'
      $s = New-SetupState -InstallerVersion '1.2.3'
      Set-StepRecord -State $s -Id 'windows.timezone' -Status Done -Summary 'ok'
      Set-StateChoice -State $s -Name 'net.subnet' -Value '192.168.1.0/24'
      Save-SetupState -State $s -Path $file
      Test-Path "$file.tmp" | Should -BeFalse
      $back = Read-SetupState -Path $file
      $back.installerVersion | Should -Be '1.2.3'
      (Get-StepRecord -State $back -Id 'windows.timezone').status | Should -Be 'Done'
      (Get-StateChoice -State $back -Name 'net.subnet') | Should -Be '192.168.1.0/24'
    }
  }
  It 'se niega a guardar un secreto de la sesión, un verificador SCRAM o una clave de age' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      Clear-SessionSecret
      Register-SessionSecret -Value 'ClaveDeSesion123456'
      $file = Join-Path $Dir 'state2.json'
      $s = New-SetupState
      Set-StateChoice -State $s -Name 'nota' -Value 'tiene ClaveDeSesion123456 adentro'
      { Save-SetupState -State $s -Path $file } | Should -Throw
      $s2 = New-SetupState
      Set-StateChoice -State $s2 -Name 'x' -Value 'SCRAM-SHA-256$4096:a$b:c'
      { Save-SetupState -State $s2 -Path $file } | Should -Throw
      $s3 = New-SetupState
      Set-StateChoice -State $s3 -Name 'y' -Value 'AGE-SECRET-KEY-PQ-1XYZ'
      { Save-SetupState -State $s3 -Path $file } | Should -Throw
      Test-Path $file | Should -BeFalse
      Clear-SessionSecret
    }
  }
  It 'se niega a guardar un campo que se llama password, clave o token con un valor de texto, pero permite las marcas booleanas' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $file = Join-Path $Dir 'state3.json'
      $s = New-SetupState
      Set-StateChoice -State $s -Name 'dailyUserPassword' -Value 'algo'
      { Save-SetupState -State $s -Path $file } | Should -Throw
      $ok = New-SetupState
      $ok.marks.edbTempPasswordActive = $true
      { Save-SetupState -State $ok -Path $file } | Should -Not -Throw
    }
  }
  It 'un state.json dañado frena con un mensaje claro' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $file = Join-Path $Dir 'roto.json'
      [System.IO.File]::WriteAllText($file, '{ no es json')
      { Read-SetupState -Path $file } | Should -Throw '*dañado*'
    }
  }
}
