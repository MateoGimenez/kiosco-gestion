# Motor del instalador del kiosco (ADR 009, sección 5). Windows PowerShell 5.1.
# Carga el módulo común de deploy\windows (la única definición de Invoke-NativeCommand, Set-FolderAcl, etc.) y después
# todas las partes del motor. Todo corre en el mismo ámbito de módulo (comparten las variables $script:).
#
# Prohibido en todo deploy\windows (lo controla tests\Lint.Tests.ps1): Invoke-Expression, [scriptblock]::Create, Add-Type
# y las redirecciones 2>&1 / 2>$null.
Set-StrictMode -Version Latest

# Raíz del payload (PACKAGING.md): la carpeta que tiene Start-KioscoSetup.ps1 y KioscoSetup\; los scripts de deploy quedan en
# <raíz>\deploy\windows\. En el repositorio (pruebas) el módulo está en deploy\windows\installer\KioscoSetup y los scripts
# están dos carpetas más arriba de la raíz: se aceptan las dos disposiciones.
$script:PayloadRoot = [System.IO.Path]::GetFullPath((Microsoft.PowerShell.Management\Join-Path $PSScriptRoot '..'))
$script:ModuleRoot = $PSScriptRoot
$script:DeployDir = [System.IO.Path]::Combine($script:PayloadRoot, 'deploy\windows')
if (-not [System.IO.Directory]::Exists($script:DeployDir)) { $script:DeployDir = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($script:PayloadRoot, '..')) }

Microsoft.PowerShell.Core\Import-Module -Name ([System.IO.Path]::Combine($script:DeployDir, 'lib\KioscoCommon.psm1')) `
  -Force -DisableNameChecking

# Orden de carga: primero lo que inicializa variables, después lo que las usa.
$script:EngineFiles = @(
  'Sys', 'Secrets', 'Log', 'Scram', 'Hashing', 'State', 'Ui', 'Native', 'Artifacts', 'PgConfig', 'PgClient',
  'EnvFile', 'Preflight', 'Recovery', 'Invoke-SetupPlan'
)
foreach ($name in $script:EngineFiles) {
  . ([System.IO.Path]::Combine($PSScriptRoot, 'Engine', "$name.ps1"))
}
foreach ($file in (Microsoft.PowerShell.Management\Get-ChildItem -LiteralPath ([System.IO.Path]::Combine($PSScriptRoot, 'Steps')) -Filter '*.ps1' | Sort-Object Name)) {
  . $file.FullName
}

Export-ModuleMember -Function * -Variable @()
