# Recuperación de la clave de postgres (ADR 009 8.2): el cierre de la ventana ocurre SIEMPRE, salga bien o mal.
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Invoke-PostgresRecovery' {
  BeforeEach {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $data = Join-Path $Dir 'data'
      if (Test-Path $data) { Remove-Item $data -Recurse -Force }
      New-Item -ItemType Directory -Path $data | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $data 'pg_hba.conf'), (New-PgHbaText))
      [System.IO.File]::WriteAllText((Join-Path $data 'pg_ident.conf'), (New-PgIdentText))
      [System.IO.File]::WriteAllText((Join-Path $data 'postgresql.conf'), "listen_addresses = 'localhost'`r`n")
      Mock Write-SetupLog { }
      Mock Write-SetupMessage { }
      Mock Write-SetupHost { }
      Mock Assert-RecoveryPreconditions { }
      Mock Get-SetupService { [pscustomobject]@{ Status = 'Running'; StartType = 'Automatic' } }
      Mock Stop-SetupService { }
      Mock Start-SetupService { }
      Mock Restart-SetupService { }
      Mock Set-SetupServiceStartMode { }
      Mock Invoke-PgReload { }
      Mock Get-PgSecuritySnapshot { [pscustomobject]@{ Roles = @('postgres'); Hba = @(); Dummy = 1 } }
      Mock Compare-PgSecuritySnapshot { @() }
      Mock Test-PgLogin { param($PsqlPath, $User, $Password) $null -ne $Password }
    }
  }

  It 'si la clave nueva no se pudo poner, igual restaura pg_hba y pg_ident, reinicia PostgreSQL y devuelve el modo de inicio' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      Mock Set-PgRolePassword { throw 'ALTER ROLE falló' }
      $data = Join-Path $Dir 'data'
      $paths = [pscustomobject]@{ Backup = (Join-Path $Dir 'backup'); StateFile = (Join-Path $Dir 'state.json') }
      $state = New-SetupState
      Set-StateChoice -State $state -Name 'pg.dataDir' -Value $data
      Set-StateChoice -State $state -Name 'pg.baseDir' -Value (Join-Path $Dir 'pg')
      $ctx = @{ State = $state; StateEnabled = $false; Paths = $paths; RecoveryMode = 'sspi'; WindowsAccount = 'PC\dueno' }
      $original = [System.IO.File]::ReadAllText((Join-Path $data 'pg_hba.conf'))
      { Invoke-PostgresRecovery -Ctx $ctx -NewPassword (ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234') } | Should -Throw '*ALTER ROLE*'
      [System.IO.File]::ReadAllText((Join-Path $data 'pg_hba.conf')) | Should -Be $original
      [System.IO.File]::ReadAllText((Join-Path $data 'pg_ident.conf')) | Should -Be (New-PgIdentText)
      $state.marks.pgHbaRecoveryOpen | Should -BeFalse
      Should -Invoke Restart-SetupService -ModuleName KioscoSetup -Times 1
      Should -Invoke Set-SetupServiceStartMode -ModuleName KioscoSetup -Times 1 -ParameterFilter { $Mode -eq 'Manual' }
      Should -Invoke Set-SetupServiceStartMode -ModuleName KioscoSetup -Times 1 -ParameterFilter { $Mode -eq 'Automatic' }
    }
  }

  It 'durante la ventana el pg_hba tiene la línea temporal y la marca queda abierta' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $script:seen = ''
      $data = Join-Path $Dir 'data'
      $script:hbaDuring = Join-Path $data 'pg_hba.conf'
      Mock Set-PgRolePassword { $script:seen = [System.IO.File]::ReadAllText($script:hbaDuring) }
      $paths = [pscustomobject]@{ Backup = (Join-Path $Dir 'backup'); StateFile = (Join-Path $Dir 'state.json') }
      $state = New-SetupState
      Set-StateChoice -State $state -Name 'pg.dataDir' -Value $data
      Set-StateChoice -State $state -Name 'pg.baseDir' -Value (Join-Path $Dir 'pg')
      $ctx = @{ State = $state; StateEnabled = $false; Paths = $paths; RecoveryMode = 'sspi'; WindowsAccount = 'PC\dueno' }
      Mock Get-PgSecuritySnapshot { [pscustomobject]@{ Roles = @() } }
      Invoke-PostgresRecovery -Ctx $ctx -NewPassword (ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234')
      $script:seen | Should -Match 'map=recuperar'
      $state.marks.pgHbaRecoveryOpen | Should -BeFalse
      [System.IO.File]::ReadAllText((Join-Path $data 'pg_hba.conf')) | Should -Not -Match 'map=recuperar'
    }
  }

  It 'si después de cerrar la ventana se puede entrar sin clave, da alerta y frena' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      Mock Set-PgRolePassword { }
      Mock Test-PgLogin { $true }
      $data = Join-Path $Dir 'data'
      $paths = [pscustomobject]@{ Backup = (Join-Path $Dir 'backup'); StateFile = (Join-Path $Dir 'state.json') }
      $state = New-SetupState
      Set-StateChoice -State $state -Name 'pg.dataDir' -Value $data
      Set-StateChoice -State $state -Name 'pg.baseDir' -Value (Join-Path $Dir 'pg')
      $ctx = @{ State = $state; StateEnabled = $false; Paths = $paths; RecoveryMode = 'trust'; WindowsAccount = 'PC\dueno' }
      { Invoke-PostgresRecovery -Ctx $ctx -NewPassword (ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234') } | Should -Throw '*SIN clave*'
    }
  }

  It 'si restaurar el archivo falla, la marca queda abierta y lo dice (para que preflight.pending lo reintente)' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $data = Join-Path $Dir 'data'
      $paths = [pscustomobject]@{ Backup = (Join-Path $Dir 'backup'); StateFile = (Join-Path $Dir 'state.json') }
      $state = New-SetupState
      Set-StateChoice -State $state -Name 'pg.dataDir' -Value $data
      Set-StateChoice -State $state -Name 'pg.baseDir' -Value (Join-Path $Dir 'pg')
      Set-StateChoice -State $state -Name 'pg.hbaBackup' -Value (Join-Path $Dir 'no-existe.bak')
      Set-StateChoice -State $state -Name 'pg.hbaBackupSha256' -Value 'AA'
      Set-StateChoice -State $state -Name 'pg.identBackup' -Value (Join-Path $Dir 'no-existe2.bak')
      Set-StateChoice -State $state -Name 'pg.identBackupSha256' -Value 'AA'
      $state.marks.pgHbaRecoveryOpen = $true
      $ctx = @{ State = $state; StateEnabled = $false; Paths = $paths }
      { Close-RecoveryWindow -Ctx $ctx } | Should -Throw '*NO se pudo cerrar*'
      $state.marks.pgHbaRecoveryOpen | Should -BeTrue
      # Aunque falló restaurar los archivos, igual intentó reiniciar el servicio.
      Should -Invoke Restart-SetupService -ModuleName KioscoSetup -Times 1
    }
  }
}
