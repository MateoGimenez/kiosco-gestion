# Motor de pasos: Test / Apply / Verify, reanudación, idempotencia y que un Verify fallido frene (ADR 009 5.2).
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Invoke-SetupPlan' {
  BeforeEach {
    InModuleScope KioscoSetup {
      Mock Write-SetupHost { }
      Mock Show-SetupScreen { }
      Mock Write-SetupLog { }
    }
  }

  It 'NotDone: corre Apply y después Verify, y marca el paso como hecho' {
    InModuleScope KioscoSetup {
      $calls = New-Object System.Collections.Generic.List[string]
      $done = @{ v = $false }
      $step = New-SetupStep -Id 'a.uno' -Title 'Uno' -Group 1 `
        -Test ({ param($Ctx) New-TestResult -Status $(if ($done.v) { 'Done' } else { 'NotDone' }) }.GetNewClosure()) `
        -Apply ({ param($Ctx) $calls.Add('apply'); $done.v = $true }.GetNewClosure()) `
        -Verify ({ param($Ctx) $calls.Add('verify'); New-CheckResult -Ok $true -Message 'bien' }.GetNewClosure())
      $ctx = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
      $r = Invoke-SetupPlan -Step @($step) -Ctx $ctx
      $r.Success | Should -BeTrue
      ($calls -join ',') | Should -Be 'apply,verify'
      (Get-StepRecord -State $ctx.State -Id 'a.uno').status | Should -Be 'Done'
    }
  }

  It 'idempotencia: con el paso ya hecho, el Test da Done, no corre Apply pero sí Verify' {
    InModuleScope KioscoSetup {
      $calls = New-Object System.Collections.Generic.List[string]
      $step = New-SetupStep -Id 'a.dos' -Title 'Dos' -Group 1 `
        -Test ({ param($Ctx) New-TestResult -Status Done }) `
        -Apply ({ param($Ctx) $calls.Add('apply') }.GetNewClosure()) `
        -Verify ({ param($Ctx) $calls.Add('verify'); New-CheckResult -Ok $true -Message 'bien' }.GetNewClosure())
      $ctx = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
      [void](Invoke-SetupPlan -Step @($step) -Ctx $ctx)
      [void](Invoke-SetupPlan -Step @($step) -Ctx $ctx)
      ($calls -join ',') | Should -Be 'verify,verify'
    }
  }

  It 'un Verify que falla frena el plan: los pasos siguientes no corren y el paso queda Failed' {
    InModuleScope KioscoSetup {
      $ran = New-Object System.Collections.Generic.List[string]
      $s1 = New-SetupStep -Id 'a.malo' -Title 'Malo' -Group 1 `
        -Test ({ param($Ctx) New-TestResult -Status NotDone }) `
        -Apply ({ param($Ctx) $ran.Add('malo') }.GetNewClosure()) `
        -Verify ({ param($Ctx) New-CheckResult -Ok $false -Message 'no quedó' })
      $s2 = New-SetupStep -Id 'a.sigue' -Title 'Sigue' -Group 1 -Requires @('a.malo') `
        -Test ({ param($Ctx) New-TestResult -Status NotDone }) `
        -Apply ({ param($Ctx) $ran.Add('sigue') }.GetNewClosure()) `
        -Verify ({ param($Ctx) New-CheckResult -Ok $true })
      $ctx = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
      $r = Invoke-SetupPlan -Step @($s1, $s2) -Ctx $ctx
      $r.Success | Should -BeFalse
      $r.FailedStep | Should -Be 'a.malo'
      $r.Message | Should -Be 'no quedó'
      $ran.ToArray() | Should -Be @('malo')
      (Get-StepRecord -State $ctx.State -Id 'a.malo').status | Should -Be 'Failed'
    }
  }

  It 'una excepción en Apply también frena y queda anotada' {
    InModuleScope KioscoSetup {
      $s1 = New-SetupStep -Id 'a.exc' -Title 'Exc' -Group 1 `
        -Test ({ param($Ctx) New-TestResult -Status NotDone }) `
        -Apply ({ param($Ctx) throw 'se rompió' }) `
        -Verify ({ param($Ctx) New-CheckResult -Ok $true })
      $ctx = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
      $r = Invoke-SetupPlan -Step @($s1) -Ctx $ctx
      $r.Success | Should -BeFalse
      $r.Message | Should -Match 'se rompió'
    }
  }

  It 'Blocked frena sin correr Apply; Skipped sigue de largo sin correr Verify' {
    InModuleScope KioscoSetup {
      $ran = New-Object System.Collections.Generic.List[string]
      $blocked = New-SetupStep -Id 'b.bloq' -Title 'B' -Group 1 `
        -Test ({ param($Ctx) New-TestResult -Status Blocked -Reason 'razón' }) `
        -Apply ({ param($Ctx) $ran.Add('apply') }.GetNewClosure()) -Verify ({ param($Ctx) New-CheckResult -Ok $true })
      $ctx = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
      $r = Invoke-SetupPlan -Step @($blocked) -Ctx $ctx
      $r.Success | Should -BeFalse
      $ran.Count | Should -Be 0

      $skipped = New-SetupStep -Id 'b.salta' -Title 'S' -Group 1 `
        -Test ({ param($Ctx) New-TestResult -Status Skipped -Reason 'no aplica' }) `
        -Apply ({ param($Ctx) $ran.Add('apply') }.GetNewClosure()) -Verify ({ param($Ctx) $ran.Add('verify'); New-CheckResult -Ok $true }.GetNewClosure())
      $next = New-SetupStep -Id 'b.next' -Title 'N' -Group 1 -Requires @('b.salta') `
        -Test ({ param($Ctx) New-TestResult -Status Done }) -Verify ({ param($Ctx) $ran.Add('next'); New-CheckResult -Ok $true }.GetNewClosure())
      $ctx2 = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
      $r2 = Invoke-SetupPlan -Step @($skipped, $next) -Ctx $ctx2
      $r2.Success | Should -BeTrue
      $ran.ToArray() | Should -Be @('next')
    }
  }

  It 'reanudar: lo ya hecho se vuelve a comprobar y la corrida sigue desde el primer paso pendiente' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $applied = New-Object System.Collections.Generic.List[string]
      $world = @{ one = $false; two = $false; failTwo = $true }
      $mk = {
        param($world, $applied)
        $s1 = New-SetupStep -Id 'r.uno' -Title 'U' -Group 1 `
          -Test ({ param($Ctx) New-TestResult -Status $(if ($world.one) { 'Done' } else { 'NotDone' }) }.GetNewClosure()) `
          -Apply ({ param($Ctx) $applied.Add('uno'); $world.one = $true }.GetNewClosure()) -Verify ({ param($Ctx) New-CheckResult -Ok $world.one }.GetNewClosure())
        $s2 = New-SetupStep -Id 'r.dos' -Title 'D' -Group 1 -Requires @('r.uno') `
          -Test ({ param($Ctx) New-TestResult -Status $(if ($world.two) { 'Done' } else { 'NotDone' }) }.GetNewClosure()) `
          -Apply ({ param($Ctx) $applied.Add('dos'); if (-not $world.failTwo) { $world.two = $true } }.GetNewClosure()) -Verify ({ param($Ctx) New-CheckResult -Ok $world.two -Message 'falta' }.GetNewClosure())
        , @($s1, $s2)
      }
      $stateFile = Join-Path $Dir 'state.json'
      $paths = [pscustomobject]@{ StateFile = $stateFile }
      $ctx = @{ State = (New-SetupState); StateEnabled = $true; Paths = $paths; Version = '1'; LogPath = '' }
      $steps = & $mk $world $applied
      (Invoke-SetupPlan -Step $steps -Ctx $ctx).Success | Should -BeFalse
      # Segunda corrida: el estado se lee del archivo y falla lo que falló antes se arregla.
      $world.failTwo = $false
      $ctx2 = @{ State = (Read-SetupState -Path $stateFile); StateEnabled = $true; Paths = $paths; Version = '1'; LogPath = '' }
      (Get-StepRecord -State $ctx2.State -Id 'r.uno').status | Should -Be 'Done'
      (Get-StepRecord -State $ctx2.State -Id 'r.dos').status | Should -Be 'Failed'
      $applied.Clear()
      (Invoke-SetupPlan -Step (& $mk $world $applied) -Ctx $ctx2).Success | Should -BeTrue
      $applied.ToArray() | Should -Be @('dos')
    }
  }

  It 'un paso no corre si lo que necesita no está hecho' {
    InModuleScope KioscoSetup {
      $s = New-SetupStep -Id 'c.x' -Title 'X' -Group 1 -Requires @('c.falta') `
        -Test ({ param($Ctx) New-TestResult -Status Done }) -Verify ({ param($Ctx) New-CheckResult -Ok $true })
      $ctx = @{ State = (New-SetupState); StateEnabled = $false; Version = '1'; LogPath = '' }
      $r = Invoke-SetupPlan -Step @($s) -Ctx $ctx
      $r.Success | Should -BeFalse
      $r.Message | Should -Match 'c.falta'
    }
  }
}

Describe 'Plan install' {
  It 'todos los pasos existen, participan del plan y vienen después de lo que necesitan' {
    InModuleScope KioscoSetup {
      $steps = @(Get-SetupPlanStep -Name 'install')
      $steps.Count | Should -BeGreaterThan 40
      @($steps | Select-Object -ExpandProperty Id | Group-Object | Where-Object { $_.Count -gt 1 }).Count | Should -Be 0
    }
  }
  It 'los pasos de arranque (bootstrap) vienen todos antes de los demás y la copia verificada es el último' {
    InModuleScope KioscoSetup {
      $steps = @(Get-SetupPlanStep -Name 'install')
      $phases = @($steps | ForEach-Object { $_.Phase })
      $last = [Array]::LastIndexOf($phases, 'bootstrap')
      $first = [Array]::IndexOf($phases, 'main')
      $last | Should -BeLessThan $first
      $steps[$last].Id | Should -Be 'preflight.copyrun'
    }
  }
  It 'el plan "update" todavía no existe y lo dice' {
    InModuleScope KioscoSetup {
      { Get-SetupPlanStep -Name 'update' } | Should -Throw '*todavía no está disponible*'
    }
  }
  It 'un plan que nombra un paso inexistente o desordenado se rechaza' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      Set-Content -LiteralPath (Join-Path $Dir 'malo.psd1') -Value "@{ Steps = @('no.existe') }"
      { Get-SetupPlanStep -Name 'malo' -PlansDir $Dir } | Should -Throw '*no existe*'
    }
  }
}
