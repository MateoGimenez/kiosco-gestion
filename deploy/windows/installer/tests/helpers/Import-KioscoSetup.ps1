# Carga el motor para las pruebas (el módulo completo, con sus funciones internas disponibles vía InModuleScope).
$script:ModulePath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($PSScriptRoot, '..\..\KioscoSetup\KioscoSetup.psd1'))
Import-Module -Name $script:ModulePath -Force -DisableNameChecking
