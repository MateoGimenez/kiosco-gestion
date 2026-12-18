# Punto de entrada: el instalador de entrega rechaza el archivo de respuestas de prueba (B5, código de salida 20) antes de
# tocar nada; el de pruebas lo acepta; el fixture de respuestas no tiene claves.
BeforeAll {
  $script:Installer = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($PSScriptRoot, '..'))
  $script:Answers = Join-Path $PSScriptRoot 'fixtures\answers.test.json'
  $script:PsExe = [System.IO.Path]::Combine($env:SystemRoot, 'System32\WindowsPowerShell\v1.0\powershell.exe')
  # Una carpeta con solo el punto de entrada y un build-info.json (el motor lee el tipo de build de ahí).
  function New-StartFolder {
    param([string]$Dir, [string]$Flavor)
    New-Item -ItemType Directory -Path $Dir -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $script:Installer 'Start-KioscoSetup.ps1') -Destination $Dir
    if ($Flavor -ne '') {
      [System.IO.File]::WriteAllText((Join-Path $Dir 'build-info.json'), ('{"formatVersion":1,"version":"0.0.1","flavor":"' + $Flavor + '"}'))
    }
  }
}

Describe 'Start-KioscoSetup.ps1' {
  It 'declara los tres parámetros del contrato con el .exe' {
    $t = $null; $e = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $script:Installer 'Start-KioscoSetup.ps1'), [ref]$t, [ref]$e)
    $names = @($ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
    $names | Should -Contain 'SourceDir'
    $names | Should -Contain 'PayloadHashesSha256'
    $names | Should -Contain 'AnswerFile'
  }
  It 'el archivo de respuestas de prueba existe y no tiene ninguna clave' {
    Test-Path $script:Answers | Should -BeTrue
    $raw = [System.IO.File]::ReadAllText($script:Answers)
    $raw | Should -Not -Match '(?i)password|clave|secret|token|age1|AGE-SECRET'
    { $raw | ConvertFrom-Json } | Should -Not -Throw
  }
  It 'flavor delivery con -AnswerFile: sale con código 20' {
    $dir = Join-Path $TestDrive 'entrega'
    New-StartFolder -Dir $dir -Flavor 'delivery'
    & $script:PsExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'Start-KioscoSetup.ps1') -AnswerFile $script:Answers | Out-Null
    $LASTEXITCODE | Should -Be 20
  }
  It 'sin build-info.json se trata como entrega (falla cerrado): código 20' {
    $dir = Join-Path $TestDrive 'sin-info'
    New-StartFolder -Dir $dir -Flavor ''
    & $script:PsExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'Start-KioscoSetup.ps1') -AnswerFile $script:Answers | Out-Null
    $LASTEXITCODE | Should -Be 20
  }
  It 'flavor test acepta el archivo y sigue (acá frena por otra cosa: falta payload-hashes.json, código 23)' {
    $dir = Join-Path $TestDrive 'prueba'
    New-StartFolder -Dir $dir -Flavor 'test'
    & $script:PsExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'Start-KioscoSetup.ps1') -AnswerFile $script:Answers | Out-Null
    $LASTEXITCODE | Should -Be 23
  }
  It 'un payload-hashes.json que no es el compilado en el .exe: código 21' {
    $dir = Join-Path $TestDrive 'hash-malo'
    New-StartFolder -Dir $dir -Flavor 'delivery'
    [System.IO.File]::WriteAllText((Join-Path $dir 'payload-hashes.json'), '{"formatVersion":1,"files":{}}')
    & $script:PsExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'Start-KioscoSetup.ps1') -PayloadHashesSha256 ('0' * 64) | Out-Null
    $LASTEXITCODE | Should -Be 21
  }
}
