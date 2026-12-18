# PSScriptAnalyzer sobre deploy/windows (ADR 009 M5 y 12.1, "Lint"): las reglas de siempre, sin las que chocan con la forma de trabajo
# de este proyecto (mensajes en español en la consola, funciones internas sin ShouldProcess, bloques de pasos con parámetros que
# no usan todos), MÁS una regla propia que prohíbe Invoke-Expression, [scriptblock]::Create y Add-Type.
# Hace falta el módulo PSScriptAnalyzer (en CI se instala por versión exacta); si no está, el test se saltea y lo dice.
BeforeDiscovery {
  $script:AnalyzerAvailable = $null -ne (Get-Module -ListAvailable -Name PSScriptAnalyzer)
}

BeforeAll {
  $script:WinDir = Split-Path -Parent $PSScriptRoot
  $script:RulePath = Join-Path $PSScriptRoot 'PSScriptAnalyzer\KioscoRules.psm1'
  if (Get-Module -ListAvailable -Name PSScriptAnalyzer) { Import-Module PSScriptAnalyzer -DisableNameChecking }
  # Reglas que se dejan afuera, cada una con su motivo (no se silencia nada sin decir por qué).
  $script:Excluded = @(
    'PSAvoidUsingWriteHost'                         # el instalador es una consola para personas: Write-Host con colores es la interfaz
    'PSUseShouldProcessForStateChangingFunctions'   # funciones internas del motor; el control de "qué cambia" lo hacen Test/Apply/Verify
    'PSReviewUnusedParameter'                       # los bloques Test/Apply/Verify de los pasos reciben siempre $Ctx, lo usen o no
    'PSUseSingularNouns'                            # nombres como Get-PgConfEntry devuelven listas a propósito
  )
}

Describe 'PSScriptAnalyzer sobre deploy/windows' -Skip:(-not $script:AnalyzerAvailable) {
  BeforeDiscovery {
    $root = Split-Path -Parent $PSScriptRoot
    $testsDir = $PSScriptRoot
    $analyzerFiles = @(Get-ChildItem -Path $root -Recurse -File -Include '*.ps1', '*.psm1' |
        Where-Object { -not $_.FullName.StartsWith($testsDir, [StringComparison]::OrdinalIgnoreCase) -and $_.FullName -notmatch '\\installer\\tests\\' } |
        ForEach-Object { @{ Name = $_.FullName.Substring($root.Length + 1); Path = $_.FullName } })
  }

  It '<Name> no tiene errores ni advertencias (reglas por defecto menos las excluidas)' -ForEach $analyzerFiles {
    $found = @(Invoke-ScriptAnalyzer -Path $Path -Severity Error, Warning -ExcludeRule $script:Excluded)
    ($found | ForEach-Object { "$($_.RuleName) línea $($_.Line): $($_.Message)" }) | Should -BeNullOrEmpty
  }

  It '<Name> pasa la regla propia (sin Invoke-Expression, [scriptblock]::Create, Add-Type ni 2>&1)' -ForEach $analyzerFiles {
    $found = @(Invoke-ScriptAnalyzer -Path $Path -CustomRulePath $script:RulePath -IncludeRule 'Measure-KioscoForbiddenConstruct')
    ($found | ForEach-Object { "línea $($_.Line): $($_.Message)" }) | Should -BeNullOrEmpty
  }

  Context 'la regla propia detecta lo prohibido' {
    It 'marca <Case>' -ForEach @(
      @{ Case = 'Invoke-Expression'; Code = 'Invoke-Expression $texto' }
      @{ Case = 'iex'; Code = '$texto | iex' }
      @{ Case = 'Add-Type'; Code = 'Add-Type -TypeDefinition $codigo' }
      @{ Case = '[scriptblock]::Create'; Code = '$b = [scriptblock]::Create($texto)' }
      @{ Case = '2>&1 sobre un programa'; Code = 'npm.cmd ci 2>&1' }
    ) {
      $r = @(Invoke-ScriptAnalyzer -ScriptDefinition $Code -CustomRulePath $script:RulePath -IncludeRule 'Measure-KioscoForbiddenConstruct')
      $r.Count | Should -BeGreaterThan 0
      $r[0].Severity.ToString() | Should -Be 'Error'
    }
    It 'no marca código normal ni los textos y comentarios que nombran lo prohibido' {
      $code = "# Invoke-Expression y Add-Type están prohibidos`n`$m = 'usar 2>&1 está prohibido'`nGet-ChildItem | Out-Null"
      @(Invoke-ScriptAnalyzer -ScriptDefinition $code -CustomRulePath $script:RulePath -IncludeRule 'Measure-KioscoForbiddenConstruct').Count | Should -Be 0
    }
  }
}
