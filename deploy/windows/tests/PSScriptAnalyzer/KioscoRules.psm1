# Regla propia de PSScriptAnalyzer para deploy/windows (ADR 009 M5 y 12.1, "Lint"): prohíbe Invoke-Expression (y su alias iex),
# [scriptblock]::Create, Add-Type y las redirecciones de errores sobre programas (2>&1, 2>$null). Cualquier código armado a partir
# de texto, o un tipo compilado en el momento, es una puerta para correr lo que no se revisó; el instalador corre como administrador.
#
# La detección vive en tests\helpers\LintHelpers.ps1 (una sola definición, la misma que usa el test de Pester). Se usa con:
#   Invoke-ScriptAnalyzer -Path <script> -CustomRulePath deploy\windows\tests\PSScriptAnalyzer\KioscoRules.psm1
. (Join-Path $PSScriptRoot '..\helpers\LintHelpers.ps1')

function Measure-KioscoForbiddenConstruct {
  <#
  .SYNOPSIS
    Falla con Invoke-Expression, [scriptblock]::Create, Add-Type y redirecciones de errores sobre programas.
  .DESCRIPTION
    Regla de PSScriptAnalyzer propia del kiosco (ADR 009 M5).
  #>
  [CmdletBinding()]
  [OutputType([Microsoft.Windows.PowerShell.ScriptAnalyzer.Generic.DiagnosticRecord[]])]
  param([Parameter(Mandatory = $true)][ValidateNotNull()][System.Management.Automation.Language.ScriptBlockAst]$ScriptBlockAst)

  foreach ($hit in @(Find-ForbiddenConstructNode -Ast $ScriptBlockAst)) {
    [Microsoft.Windows.PowerShell.ScriptAnalyzer.Generic.DiagnosticRecord]@{
        Message  = "Construcción prohibida en deploy/windows: $($hit.Message)."
        Extent   = $hit.Extent
        RuleName = 'Measure-KioscoForbiddenConstruct'
        Severity = 'Error'
      }
  }
}

Export-ModuleMember -Function Measure-KioscoForbiddenConstruct
