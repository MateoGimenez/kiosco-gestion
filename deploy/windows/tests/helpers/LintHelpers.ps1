# Busca construcciones prohibidas en un script de PowerShell usando el analizador (AST): ignora comentarios y textos.
# ADR 009: error 7 (redirecciones de error sobre programas), 7.1 regla 6 y M5 (código armado a partir de texto).
# Cada construcción prohibida como objeto (Extent para el aviso y Message). La usan el test de Pester y la regla propia de
# PSScriptAnalyzer (PSScriptAnalyzer\KioscoRules.psm1): una sola definición de qué está prohibido.
function Find-ForbiddenConstructNode {
  param([Parameter(Mandatory = $true)][System.Management.Automation.Language.Ast]$Ast)

  $found = New-Object System.Collections.Generic.List[object]
  $badStreams = @('Error', 'All')

  foreach ($node in $Ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.RedirectionAst] }, $true)) {
    $stream = $node.FromStream.ToString()
    if ($badStreams -contains $stream) { $found.Add([pscustomobject]@{ Extent = $node.Extent; Message = "redirección de errores '$($node.Extent.Text)'" }) }
  }
  foreach ($node in $Ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true)) {
    $name = $node.GetCommandName()
    if ($name -and $name -match '(^|\\)(Invoke-Expression|iex|Add-Type)$') {
      $found.Add([pscustomobject]@{ Extent = $node.Extent; Message = "comando prohibido '$name'" })
    }
  }
  foreach ($node in $Ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] }, $true)) {
    $member = $node.Member.Extent.Text
    if ($node.Static -and $node.Expression -is [System.Management.Automation.Language.TypeExpressionAst] `
        -and $node.Expression.TypeName.Name -match 'scriptblock$' -and $member -eq 'Create') {
      $found.Add([pscustomobject]@{ Extent = $node.Extent; Message = '[scriptblock]::Create' })
    }
    if ($member -in @('NewScriptBlock', 'InvokeScript', 'ExpandString')) {
      $found.Add([pscustomobject]@{ Extent = $node.Extent; Message = ".$member() arma código a partir de texto" })
    }
  }
  $found.ToArray()
}

function Find-ForbiddenConstruct {
  param([Parameter(Mandatory = $true)][System.Management.Automation.Language.Ast]$Ast)
  $lines = @(Find-ForbiddenConstructNode -Ast $Ast | ForEach-Object { "línea $($_.Extent.StartLineNumber): $($_.Message)" })
  , $lines
}

function Get-ScriptAst {
  param([string]$Path, [string]$Text)
  $errors = $null; $tokens = $null
  if ($Path) { $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$errors) }
  else { $ast = [System.Management.Automation.Language.Parser]::ParseInput($Text, [ref]$tokens, [ref]$errors) }
  [pscustomobject]@{ Ast = $ast; Errors = $errors }
}
