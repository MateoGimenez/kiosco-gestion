# Lint de deploy/windows (ADR 009: error 7, 7.1 regla 6, M5): ningún script puede tener redirecciones de errores sobre
# programas (2>&1, 2>$null), Invoke-Expression, [scriptblock]::Create ni Add-Type. Se usa el analizador de PowerShell,
# así que los comentarios y los textos no cuentan. Los tests (esta carpeta) quedan afuera.
BeforeDiscovery {
  $root = Split-Path -Parent $PSScriptRoot
  $testsDir = $PSScriptRoot
  $files = @(Get-ChildItem -Path $root -Recurse -File -Include '*.ps1', '*.psm1', '*.psd1' |
      Where-Object { -not $_.FullName.StartsWith($testsDir, [StringComparison]::OrdinalIgnoreCase) } |
      ForEach-Object { @{ Name = $_.FullName.Substring($root.Length + 1); Path = $_.FullName } })
}

BeforeAll {
  . (Join-Path $PSScriptRoot 'helpers\LintHelpers.ps1')
}

Describe 'Lint de deploy/windows' {
  It 'encuentra scripts para revisar' {
    # Si la búsqueda no encontrara nada, el lint pasaría "en vacío": se exige un mínimo.
    $root = Split-Path -Parent $PSScriptRoot
    @(Get-ChildItem -Path $root -Recurse -File -Include '*.ps1', '*.psm1').Count | Should -BeGreaterThan 5
  }

  It 'incluye el motor del instalador (installer\Start-KioscoSetup.ps1 y KioscoSetup\)' {
    $root = Split-Path -Parent $PSScriptRoot
    $names = @(Get-ChildItem -Path $root -Recurse -File -Include '*.ps1', '*.psm1', '*.psd1' |
        Where-Object { -not $_.FullName.StartsWith($PSScriptRoot, [StringComparison]::OrdinalIgnoreCase) } |
        ForEach-Object { $_.FullName.Substring($root.Length + 1) })
    $names | Should -Contain 'installer\Start-KioscoSetup.ps1'
    $names | Should -Contain 'installer\KioscoSetup\KioscoSetup.psm1'
    @($names | Where-Object { $_ -like 'installer\KioscoSetup\Steps\*' }).Count | Should -BeGreaterThan 5
  }

  It '<Name> no tiene construcciones prohibidas' -ForEach $files {
    $parsed = Get-ScriptAst -Path $Path
    $parsed.Errors | Should -BeNullOrEmpty
    $violations = Find-ForbiddenConstruct -Ast $parsed.Ast
    $violations | Should -BeNullOrEmpty
  }

  Context 'el detector funciona' {
    It 'detecta <Case>' -ForEach @(
      @{ Case = '2>&1'; Code = 'npm.cmd ci 2>&1' }
      @{ Case = '2>$null'; Code = '& $exe stop 2>$null | Out-Null' }
      @{ Case = '*>&1'; Code = 'npm run build *>&1' }
      @{ Case = 'Invoke-Expression'; Code = 'Invoke-Expression $x' }
      @{ Case = 'iex'; Code = '$x | iex' }
      @{ Case = 'Add-Type'; Code = 'Add-Type -TypeDefinition $src' }
      @{ Case = '[scriptblock]::Create'; Code = '$b = [scriptblock]::Create($text)' }
      @{ Case = '[ScriptBlock]::Create'; Code = '$b = [ScriptBlock]::Create($text)' }
    ) {
      $parsed = Get-ScriptAst -Text $Code
      (Find-ForbiddenConstruct -Ast $parsed.Ast).Count | Should -BeGreaterThan 0
    }

    It 'no marca comentarios, textos ni redirecciones a archivo de la salida normal' {
      $code = @'
# 2>&1 en un comentario, Invoke-Expression, Add-Type
$text = 'usar 2>&1 o Invoke-Expression está prohibido'
Write-Output "Add-Type" > $file
'@
      $parsed = Get-ScriptAst -Text $code
      (Find-ForbiddenConstruct -Ast $parsed.Ast).Count | Should -Be 0
    }
  }
}
