# Hash del árbol y copia verificada a run\ (M4, A2).
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Árbol de archivos' {
  It 'Get-TreeHash da ruta relativa con barras y SHA-256 en mayúsculas, y respeta las exclusiones' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $root = Join-Path $Dir 'arbol'
      New-Item -ItemType Directory -Path (Join-Path $root 'sub') -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $root 'a.txt'), 'hola')
      [System.IO.File]::WriteAllText((Join-Path $root 'sub\b.txt'), 'chau')
      [System.IO.File]::WriteAllText((Join-Path $root '.env'), 'secreto')
      $h = Get-TreeHash -Root $root -ExcludeRelative @('.env')
      $h.Keys.Count | Should -Be 2
      $h['a.txt'] | Should -Be 'B221D9DBB083A7F33428D7C2A3C3198AE925614D70210E28716CCAA7CD4DDB79'
      $h.ContainsKey('sub/b.txt') | Should -BeTrue
    }
  }
  It 'Test-AppTree detecta un archivo cambiado, uno de más y uno de menos' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $root = Join-Path $Dir 'app'
      New-Item -ItemType Directory -Path $root -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $root 'a.txt'), 'uno')
      [System.IO.File]::WriteAllText((Join-Path $root 'b.txt'), 'dos')
      $expected = Get-TreeHash -Root $root
      [System.IO.File]::WriteAllText((Join-Path $root '.env'), 'x')
      (Compare-HashMap -Expected $expected -Actual (Get-TreeHash -Root $root -ExcludeRelative @('.env'))).Match | Should -BeTrue
      [System.IO.File]::WriteAllText((Join-Path $root 'a.txt'), 'cambiado')
      $c = Compare-HashMap -Expected $expected -Actual (Get-TreeHash -Root $root -ExcludeRelative @('.env'))
      $c.Match | Should -BeFalse
      $c.Different | Should -Contain 'a.txt'
      [System.IO.File]::WriteAllText((Join-Path $root 'a.txt'), 'uno')
      [System.IO.File]::WriteAllText((Join-Path $root 'extra.txt'), 'de más')
      (Compare-HashMap -Expected $expected -Actual (Get-TreeHash -Root $root -ExcludeRelative @('.env'))).Extra | Should -Contain 'extra.txt'
      Remove-Item (Join-Path $root 'b.txt')
      (Compare-HashMap -Expected $expected -Actual (Get-TreeHash -Root $root -ExcludeRelative @('.env'))).Missing | Should -Contain 'b.txt'
    }
  }
  It 'Get-TreeHash rechaza un enlace dentro del árbol' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $root = Join-Path $Dir 'conenlace'
      $real = Join-Path $Dir 'destino'
      New-Item -ItemType Directory -Path $root, $real -Force | Out-Null
      $made = $true
      try { New-Item -ItemType Junction -Path (Join-Path $root 'j') -Target $real | Out-Null } catch { $made = $false }
      if ($made) { { Get-TreeHash -Root $root } | Should -Throw '*enlace*' }
      else { Set-ItResult -Skipped -Because 'no se pudo crear la unión de prueba' }
    }
  }
}

Describe 'Copia verificada a run\ (M4)' {
  BeforeEach {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $src = Join-Path $Dir 'payload'
      if (Test-Path $src) { Remove-Item $src -Recurse -Force }
      New-Item -ItemType Directory -Path (Join-Path $src 'KioscoSetup') -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $src 'Start.ps1'), 'inicio')
      [System.IO.File]::WriteAllText((Join-Path $src 'KioscoSetup\m.psm1'), 'modulo')
      [System.IO.File]::WriteAllText((Join-Path $src 'payload-hashes.json'), '{}')
    }
  }
  It 'copia todo y lo verifica contra la lista' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $src = Join-Path $Dir 'payload'
      $run = Join-Path $Dir 'run'
      $hashes = Get-TreeHash -Root $src -ExcludeRelative @('payload-hashes.json')
      Copy-PayloadToRun -PayloadRoot $src -RunDir $run -ExpectedHashes $hashes
      Test-Path (Join-Path $run 'KioscoSetup\m.psm1') | Should -BeTrue
      Test-Path (Join-Path $run 'payload-hashes.json') | Should -BeTrue
    }
  }
  It 'si un archivo del payload no es el de la lista, frena' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $src = Join-Path $Dir 'payload'
      $run = Join-Path $Dir 'run2'
      $hashes = Get-TreeHash -Root $src -ExcludeRelative @('payload-hashes.json')
      [System.IO.File]::WriteAllText((Join-Path $src 'KioscoSetup\m.psm1'), 'modulo ALTERADO')
      { Copy-PayloadToRun -PayloadRoot $src -RunDir $run -ExpectedHashes $hashes } | Should -Throw '*no coincide*'
    }
  }
  It 'vacía run\ antes de copiar: un archivo sobrante de otra corrida no queda' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $src = Join-Path $Dir 'payload'
      $run = Join-Path $Dir 'run3'
      New-Item -ItemType Directory -Path $run | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $run 'plantado.ps1'), 'malo')
      $hashes = Get-TreeHash -Root $src -ExcludeRelative @('payload-hashes.json')
      Copy-PayloadToRun -PayloadRoot $src -RunDir $run -ExpectedHashes $hashes
      Test-Path (Join-Path $run 'plantado.ps1') | Should -BeFalse
    }
  }
}
