# Controles previos con simulaciones (A3: Smart App Control y modo de lenguaje; registro de PowerShell; administrador).
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Smart App Control y modo de lenguaje (A3)' {
  It 'Smart App Control activado: frena con un mensaje claro' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue { 1 }
      Mock Get-SetupLanguageMode { 'FullLanguage' }
      $r = Test-PreflightSac
      $r.Ok | Should -BeFalse
      $r.Message | Should -Match 'Smart App Control'
      $r.Message | Should -Match 'activado'
    }
  }
  It 'Smart App Control en evaluación también frena' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue { 2 }
      Mock Get-SetupLanguageMode { 'FullLanguage' }
      (Test-PreflightSac).Ok | Should -BeFalse
    }
  }
  It 'modo de lenguaje restringido: frena y no intenta esquivarlo' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue { 0 }
      Mock Get-SetupLanguageMode { 'ConstrainedLanguage' }
      $r = Test-PreflightSac
      $r.Ok | Should -BeFalse
      $r.Message | Should -Match 'lenguaje restringido'
    }
  }
  It 'apagado y lenguaje completo: pasa' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue { 0 }
      Mock Get-SetupLanguageMode { 'FullLanguage' }
      (Test-PreflightSac).Ok | Should -BeTrue
    }
  }
  It 'sin esa clave en el registro (Windows sin Smart App Control) pasa' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue { $null }
      Mock Get-SetupLanguageMode { 'FullLanguage' }
      (Test-PreflightSac).Ok | Should -BeTrue
    }
  }
}

Describe 'Administrador y sistema' {
  It 'sin permisos de administrador frena' {
    InModuleScope KioscoSetup {
      Mock Get-SetupOsInfo { [pscustomobject]@{ Is64BitOs = $true; Is64BitProcess = $true; MajorVersion = 10 } }
      Mock Test-SetupIsAdministrator { $false }
      (Test-PreflightAdmin).Ok | Should -BeFalse
    }
  }
  It 'PowerShell de 32 bits frena' {
    InModuleScope KioscoSetup {
      Mock Get-SetupOsInfo { [pscustomobject]@{ Is64BitOs = $true; Is64BitProcess = $false; MajorVersion = 10 } }
      Mock Test-SetupIsAdministrator { $true }
      (Test-PreflightAdmin).Message | Should -Match '64 bits'
    }
  }
  It 'administrador en Windows 10 u 11 de 64 bits pasa' {
    InModuleScope KioscoSetup {
      Mock Get-SetupOsInfo { [pscustomobject]@{ Is64BitOs = $true; Is64BitProcess = $true; MajorVersion = 10 } }
      Mock Test-SetupIsAdministrator { $true }
      (Test-PreflightAdmin).Ok | Should -BeTrue
    }
  }
}

Describe 'Registro de PowerShell (B7)' {
  It 'transcripción activada frena' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue {
        param($Path, $Name)
        if ($Path -match 'Transcription' -and $Name -eq 'EnableTranscripting') { return 1 }
        $null
      }
      (Test-PreflightLogging).Ok | Should -BeFalse
    }
  }
  It 'sin nada activado pasa' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue { $null }
      (Test-PreflightLogging).Ok | Should -BeTrue
    }
  }
}

Describe 'Carpeta C:\kiosco previa (A2)' {
  It 'un enlace dentro de una carpeta se detecta' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $real = Join-Path $Dir 'real'
      New-Item -ItemType Directory -Path $real | Out-Null
      $root = Join-Path $Dir 'raiz'
      New-Item -ItemType Directory -Path $root | Out-Null
      $link = Join-Path $root 'enlace'
      $made = $true
      try { New-Item -ItemType Junction -Path $link -Target $real | Out-Null } catch { $made = $false }
      if ($made) { @(Find-ReparsePoint -Root $root).Count | Should -BeGreaterThan 0 }
      else { Set-ItResult -Skipped -Because 'no se pudo crear la unión de prueba' }
    }
  }
}
