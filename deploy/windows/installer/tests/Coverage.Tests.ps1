# Casos de ADR 009 12.1 que no tenían un test propio: bordes de las claves, SCRAM con sal fija (cálculo independiente) y bytes en cero,
# registro de PowerShell, volcados, cierre de lo pendiente, foto de seguridad, artefacto cambiado después de copiar, árbol sin .env
# y PSModulePath restringido. Los que dependen de Windows real (servicios, ACL) están en los otros archivos o en la prueba de integración.
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Test-DbPassword: bordes' {
  It 'rechaza 19 caracteres y acepta 20 (el borde exacto)' {
    InModuleScope KioscoSetup {
      (Test-DbPassword -Password (ConvertTo-SecureStringFromPlain -Text ('a' * 19))).Valid | Should -BeFalse
      (Test-DbPassword -Password (ConvertTo-SecureStringFromPlain -Text ('a' * 20))).Valid | Should -BeTrue
    }
  }
  It 'rechaza <Case>' -ForEach @(
    @{ Case = 'una arroba'; Text = 'AbCdEfGhIjKlMnOp12@4' }
    @{ Case = 'dos puntos'; Text = 'AbCdEfGhIjKlMnOp12:4' }
    @{ Case = 'un espacio'; Text = 'AbCdEfGhIjKlMn Op124' }
    @{ Case = 'la eñe'; Text = 'AbCdEfGhIjKlMnOpñ234' }
    @{ Case = 'un acento'; Text = 'AbCdEfGhIjKlMnOpá234' }
  ) {
    InModuleScope KioscoSetup -Parameters @{ Text = $Text } {
      param($Text)
      (Test-DbPassword -Password (ConvertTo-SecureStringFromPlain -Text $Text)).Valid | Should -BeFalse
    }
  }
  It 'rechaza una clave igual a cualquiera de las otras tres (postgres incluida) y dice cuál' {
    InModuleScope KioscoSetup {
      $pg = ConvertTo-SecureStringFromPlain -Text 'PostgresClave0000000001'
      $app = ConvertTo-SecureStringFromPlain -Text 'AppClave000000000000002'
      $bak = ConvertTo-SecureStringFromPlain -Text 'BackupClave00000000003'
      $others = @($pg, $app, $bak)
      $names = @('postgres', 'kiosco_app', 'kiosco_backup')
      foreach ($i in 0..2) {
        $same = ConvertTo-SecureStringFromPlain -Text (@('PostgresClave0000000001', 'AppClave000000000000002', 'BackupClave00000000003')[$i])
        $r = Test-DbPassword -Password $same -Distinct $others -DistinctName $names
        $r.Valid | Should -BeFalse
        $r.Reason | Should -Match $names[$i]
      }
      (Test-DbPassword -Password (ConvertTo-SecureStringFromPlain -Text 'OwnerClave00000000000004') -Distinct $others -DistinctName $names).Valid | Should -BeTrue
    }
  }
}

Describe 'Verificador SCRAM-SHA-256: cálculo independiente y bytes en cero' {
  It 'con sal fija da el mismo verificador que un PBKDF2-HMAC-SHA256 escrito a mano, con el formato exacto de PostgreSQL' {
    InModuleScope KioscoSetup {
      $password = [System.Text.Encoding]::UTF8.GetBytes('ClaveDePrueba2026Kiosco')
      $salt = [byte[]](1..16)
      $iterations = 4096
      # PBKDF2 (RFC 8018) con un solo bloque de 32 bytes, escrito a mano: no usa nada del motor.
      $hmac = New-Object System.Security.Cryptography.HMACSHA256 -ArgumentList (, $password)
      $u = $hmac.ComputeHash([byte[]]($salt + [byte[]](0, 0, 0, 1)))
      $block = [byte[]]$u.Clone()
      for ($i = 1; $i -lt $iterations; $i++) {
        $u = $hmac.ComputeHash($u)
        for ($j = 0; $j -lt 32; $j++) { $block[$j] = $block[$j] -bxor $u[$j] }
      }
      $client = (New-Object System.Security.Cryptography.HMACSHA256 -ArgumentList (, $block)).ComputeHash([System.Text.Encoding]::UTF8.GetBytes('Client Key'))
      $stored = [System.Security.Cryptography.SHA256]::Create().ComputeHash($client)
      $server = (New-Object System.Security.Cryptography.HMACSHA256 -ArgumentList (, $block)).ComputeHash([System.Text.Encoding]::UTF8.GetBytes('Server Key'))
      $expected = 'SCRAM-SHA-256$4096:{0}${1}:{2}' -f [Convert]::ToBase64String($salt), [Convert]::ToBase64String($stored), [Convert]::ToBase64String($server)

      $actual = New-ScramSha256Verifier -Password (ConvertTo-SecureStringFromPlain -Text 'ClaveDePrueba2026Kiosco') -Salt $salt
      $actual | Should -BeExactly $expected
      $actual | Should -Match '^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$'
    }
  }
  It 'la sal por defecto es de 16 bytes y distinta cada vez' {
    InModuleScope KioscoSetup {
      $p = ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234'
      $a = New-ScramSha256Verifier -Password $p
      $b = New-ScramSha256Verifier -Password $p
      $saltA = [Convert]::FromBase64String((($a -split '\$')[1] -split ':')[1])
      $saltA.Length | Should -Be 16
      $a | Should -Not -Be $b
    }
  }
  It 'los byte[] intermedios (clave, SaltedPassword y ClientKey) quedan en cero al terminar' {
    InModuleScope KioscoSetup {
      $script:cleared = New-Object System.Collections.Generic.List[object]
      Mock Clear-ByteArray {
        param($Bytes)
        if ($null -ne $Bytes) { [Array]::Clear($Bytes, 0, $Bytes.Length); $script:cleared.Add($Bytes) }
      }
      [void](New-ScramSha256Verifier -Password (ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234') -Salt ([byte[]](1..16)))
      # la clave en bytes, SaltedPassword y ClientKey
      $script:cleared.Count | Should -BeGreaterOrEqual 3
      foreach ($arr in $script:cleared) { @($arr | Where-Object { $_ -ne 0 }).Count | Should -Be 0 }
    }
  }
}

Describe 'Registro de PowerShell y volcados (B1, B7)' {
  It 'el registro de módulos prendido frena' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue {
        param($Path, $Name)
        if ($Path -match 'ModuleLogging' -and $Name -eq 'EnableModuleLogging') { return 1 }
        $null
      }
      $r = Test-PreflightLogging
      $r.Ok | Should -BeFalse
      $r.Message | Should -Match 'módulos'
    }
  }
  It 'el registro de bloques de script (con invocación) NO frena: solo se anota' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistryValue {
        param($Path, $Name)
        if ($Path -match 'ScriptBlockLogging') { return 1 }
        $null
      }
      $r = Test-PreflightLogging
      $r.Ok | Should -BeTrue
      @($r.Note).Count | Should -BeGreaterThan 0
    }
  }
  It 'con LocalDumps configurado avisa (y dice la carpeta); sin nada no avisa' {
    InModuleScope KioscoSetup {
      Mock Get-SetupRegistrySubKeyName { @() }
      Mock Get-SetupRegistryValue { 'C:\Volcados' }
      $r = Test-PreflightWer
      $r.Configured | Should -BeTrue
      $r.Folder | Should -Be 'C:\Volcados'
      Mock Get-SetupRegistryValue { $null }
      (Test-PreflightWer).Configured | Should -BeFalse
    }
  }
}

Describe 'Lo que quedó abierto al arrancar (preflight.pending)' {
  BeforeEach {
    InModuleScope KioscoSetup {
      Mock Write-SetupLog { }
      Mock Write-SetupMessage { }
      Mock Close-RecoveryWindow { }
      Mock Restore-ApiAfterRecovery { }
    }
  }
  It 'con la ventana de recuperación abierta, lo primero es cerrarla y volver a levantar la API' {
    InModuleScope KioscoSetup {
      $state = New-SetupState
      $state.marks.pgHbaRecoveryOpen = $true
      Close-PendingRecovery -Ctx @{ State = $state; StateEnabled = $false }
      Should -Invoke Close-RecoveryWindow -ModuleName KioscoSetup -Times 1
      Should -Invoke Restore-ApiAfterRecovery -ModuleName KioscoSetup -Times 1
    }
  }
  It 'con la clave de un solo uso de EDB activa, anota que hay que recuperar la clave de postgres' {
    InModuleScope KioscoSetup {
      $state = New-SetupState
      $state.marks.edbTempPasswordActive = $true
      Close-PendingRecovery -Ctx @{ State = $state; StateEnabled = $false }
      Get-StateChoice -State $state -Name 'recovery.needed' | Should -BeTrue
      Should -Invoke Close-RecoveryWindow -ModuleName KioscoSetup -Times 0
    }
  }
  It 'el paso preflight.pending arranca (NotDone) si hay una marca abierta y no hace nada (Done) si no' {
    InModuleScope KioscoSetup {
      $step = @(Get-PreflightStep | Where-Object { $_.Id -eq 'preflight.pending' })[0]
      $clean = @{ State = (New-SetupState) }
      (& $step.Test $clean).Status | Should -Be 'Done'
      foreach ($mark in @('pgHbaRecoveryOpen', 'apiStoppedForRecovery', 'edbTempPasswordActive')) {
        $st = New-SetupState
        $st.marks[$mark] = $true
        (& $step.Test @{ State = $st }).Status | Should -Be 'NotDone' -Because $mark
      }
    }
  }
}

Describe 'Foto de seguridad de la base postgres (recuperación, 8.2 paso 9)' {
  It 'aparece un superusuario nuevo: lo marca' {
    InModuleScope KioscoSetup {
      $before = @{ Roles = @('postgres|t|t|t|t|t|t'); Extensions = @('plpgsql'); Functions = @(); EventTriggers = @() }
      $after = @{ Roles = @('postgres|t|t|t|t|t|t', 'intruso|t|t|t|t|t|t'); Extensions = @('plpgsql'); Functions = @(); EventTriggers = @() }
      $p = @(Compare-PgSecuritySnapshot -After $after -Before $before)
      ($p -join ' ') | Should -Match 'superusuarios'
      ($p -join ' ') | Should -Match 'intruso'
    }
  }
  It 'sin cambios no marca nada' {
    InModuleScope KioscoSetup {
      $snap = @{ Roles = @('postgres|t|t|t|t|t|t'); Extensions = @('plpgsql'); Functions = @(); EventTriggers = @() }
      @(Compare-PgSecuritySnapshot -After $snap -Before $snap).Count | Should -Be 0
    }
  }
  It 'cambió una función o un disparador de eventos durante la ventana: lo marca' {
    InModuleScope KioscoSetup {
      $before = @{ Roles = @('postgres|t|t|t|t|t|t'); Extensions = @('plpgsql'); Functions = @(); EventTriggers = @() }
      $after = @{ Roles = @('postgres|t|t|t|t|t|t'); Extensions = @('plpgsql'); Functions = @('public.puerta'); EventTriggers = @('evt') }
      $p = (@(Compare-PgSecuritySnapshot -After $after -Before $before)) -join ' '
      $p | Should -Match 'Functions'
      $p | Should -Match 'EventTriggers'
    }
  }
}

Describe 'Invoke-PostgresRecovery: postgresql.auto.conf cambiado en la ventana' {
  It 'si cambia el SHA-256 de postgresql.auto.conf frena con alerta (aunque la ventana ya esté cerrada)' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $data = Join-Path $Dir 'data-auto'
      New-Item -ItemType Directory -Path $data -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $data 'pg_hba.conf'), (New-PgHbaText))
      [System.IO.File]::WriteAllText((Join-Path $data 'pg_ident.conf'), (New-PgIdentText))
      [System.IO.File]::WriteAllText((Join-Path $data 'postgresql.auto.conf'), "# editado durante la ventana`r`n")
      Mock Write-SetupLog { }
      Mock Write-SetupMessage { }
      Mock Assert-RecoveryPreconditions { }
      Mock Get-SetupService { [pscustomobject]@{ Status = 'Running'; StartType = 'Automatic' } }
      Mock Stop-SetupService { }
      Mock Start-SetupService { }
      Mock Restart-SetupService { }
      Mock Set-SetupServiceStartMode { }
      Mock Invoke-PgReload { }
      Mock Get-PgSecuritySnapshot { @{ Roles = @('postgres|t'); Extensions = @(); Functions = @(); EventTriggers = @() } }
      Mock Set-PgRolePassword { }
      Mock Test-PgLogin { param($PsqlPath, $User, $Password) $null -ne $Password }
      $paths = [pscustomobject]@{ Backup = (Join-Path $Dir 'backup-auto'); StateFile = (Join-Path $Dir 'state-auto.json') }
      $state = New-SetupState
      Set-StateChoice -State $state -Name 'pg.dataDir' -Value $data
      Set-StateChoice -State $state -Name 'pg.baseDir' -Value (Join-Path $Dir 'pg')
      # El SHA-256 que se anotó antes de abrir la ventana no es el de ahora.
      Set-StateChoice -State $state -Name 'pg.autoConfSha256' -Value ('0' * 64)
      $ctx = @{ State = $state; StateEnabled = $false; Paths = $paths; RecoveryMode = 'sspi'; WindowsAccount = 'PC\dueno' }
      { Invoke-PostgresRecovery -Ctx $ctx -NewPassword (ConvertTo-SecureStringFromPlain -Text 'AbCdEfGhIjKlMnOp1234') } | Should -Throw '*postgresql.auto.conf*'
    }
  }
}

Describe 'Get-Artifact: el original cambiado después de copiar no afecta' {
  It 'se usa la copia de la carpeta de trabajo: cambiar el archivo de artefactos\ después no cambia lo verificado' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      Mock Write-SetupLog { }
      Mock Unblock-File { }
      $src = Join-Path $Dir 'exe-cambia'
      New-Item -ItemType Directory -Path (Join-Path $src 'artefactos') -Force | Out-Null
      $orig = Join-Path $src 'artefactos\tool.zip'
      [System.IO.File]::WriteAllText($orig, 'contenido bueno')
      $sha = Get-FileSha256 -Path $orig
      $entry = [pscustomobject]@{ id = 'tool'; fileName = 'tool.zip'; url = 'https://example.invalid/tool.zip'; sha256 = $sha; authenticodeSubject = $null }
      $copy = Get-Artifact -Entry $entry -SourceDir $src -StagingDir (Join-Path $Dir 'staging-cambia')
      [System.IO.File]::WriteAllText($orig, 'contenido MALO puesto después')
      Get-FileSha256 -Path $copy | Should -Be $sha
      $copy | Should -Not -Be $orig
    }
  }
}

Describe 'Hash del árbol: el .env no cuenta' {
  It 'Test-AppTree da Match con un .env que no está en la lista, y también si el .env cambia' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $root = Join-Path $Dir 'app-env'
      New-Item -ItemType Directory -Path $root -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $root 'a.txt'), 'uno')
      $expected = Get-TreeHash -Root $root
      [System.IO.File]::WriteAllText((Join-Path $root '.env'), 'DATABASE_URL=x')
      (Test-AppTree -AppDir $root -Expected $expected).Match | Should -BeTrue
      [System.IO.File]::WriteAllText((Join-Path $root '.env'), 'DATABASE_URL=otra')
      (Test-AppTree -AppDir $root -Expected $expected).Match | Should -BeTrue
    }
  }
}

Describe 'Entorno seguro del punto de entrada (M4)' {
  It 'Start-KioscoSetup.ps1 fija PSModulePath a la carpeta de módulos de Windows PowerShell antes de importar nada' {
    $path = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($PSScriptRoot, '..\Start-KioscoSetup.ps1'))
    $t = $null; $e = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$t, [ref]$e)
    $assign = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$env:PSModulePath' }, $true))
    $assign.Count | Should -Be 1
    $assign[0].Right.Extent.Text | Should -Match 'System32\\WindowsPowerShell\\v1\.0\\Modules'
    $import = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -match 'Import-Module$' }, $true))[0]
    $assign[0].Extent.StartOffset | Should -BeLessThan $import.Extent.StartOffset
  }
}

Describe 'windows.dailyuser: elegir no crear el usuario' {
  It 'el Verify acepta el modo none (antes buscaba un usuario con nombre vacío y rompía)' {
    InModuleScope KioscoSetup {
      $step = @(Get-WindowsStep | Where-Object { $_.Id -eq 'windows.dailyuser' })[0]
      $state = New-SetupState
      Set-StateChoice -State $state -Name 'dailyUser.mode' -Value 'none'
      Set-StateChoice -State $state -Name 'dailyUser.name' -Value ''
      $r = & $step.Verify @{ State = $state }
      $r.Ok | Should -BeTrue
    }
  }
}

Describe 'Modo de pruebas (solo con archivo de respuestas)' {
  It 'sin archivo de respuestas no hay ajustes de prueba ni pasos salteados (el instalador de entrega no tiene esta puerta)' {
    InModuleScope KioscoSetup {
      Disable-SetupAnswers
      Get-SetupTestSetting -Name 'skipSteps' | Should -BeNullOrEmpty
      Get-SetupTestSetting -Name 'keyDrive' | Should -BeNullOrEmpty
    }
  }
  It 'con respuestas, un paso nombrado en test.skipSteps se saltea sin correr Test, Apply ni Verify' {
    InModuleScope KioscoSetup {
      Mock Write-SetupHost { }
      Mock Show-SetupScreen { }
      Mock Write-SetupLog { }
      Mock Write-SetupMessage { }
      Enable-SetupAnswers -Answers @{ 'test.skipSteps' = @('a.salteado') }
      try {
        $ran = New-Object System.Collections.Generic.List[string]
        $s = New-SetupStep -Id 'a.salteado' -Title 'Salteado' -Group 1 `
          -Test ({ param($Ctx) New-TestResult -Status NotDone }) `
          -Apply ({ param($Ctx) $ran.Add('apply') }.GetNewClosure()) `
          -Verify ({ param($Ctx) $ran.Add('verify'); New-CheckResult -Ok $true -Message 'x' }.GetNewClosure())
        $next = New-SetupStep -Id 'a.siguiente' -Title 'Siguiente' -Group 1 -Requires @('a.salteado') `
          -Test ({ param($Ctx) New-TestResult -Status Done }) -Verify ({ param($Ctx) New-CheckResult -Ok $true -Message 'x' })
        $ctx = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
        $r = Invoke-SetupPlan -Step @($s, $next) -Ctx $ctx
        $r.Success | Should -BeTrue
        $ran.Count | Should -Be 0
        (Get-StepRecord -State $ctx.State -Id 'a.salteado').status | Should -Be 'Skipped'
      } finally { Disable-SetupAnswers }
    }
  }
  It 'la unidad de test.keyDrive se ofrece como pendrive solo en el modo de pruebas' {
    InModuleScope KioscoSetup {
      Mock Get-Volume { @() }
      Mock Get-CimInstance { [pscustomobject]@{ Size = 10GB; VolumeSerialNumber = 'ABCD1234' } }
      Disable-SetupAnswers
      @(Get-SetupRemovableDrive).Count | Should -Be 0
      Enable-SetupAnswers -Answers @{ 'test.keyDrive' = 'D' }
      try {
        $d = @(Get-SetupRemovableDrive)
        $d.Count | Should -Be 1
        $d[0].Letter | Should -Be 'D'
      } finally { Disable-SetupAnswers }
    }
  }
}
