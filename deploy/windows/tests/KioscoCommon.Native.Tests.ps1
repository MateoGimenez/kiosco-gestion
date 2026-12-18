# Pruebas de Invoke-NativeCommand y ConvertTo-CommandLineArgument (ADR 009: 7.2, error 7, B4; regresión del error 2).
BeforeAll {
  Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'lib\KioscoCommon.psm1') -Force
  $script:ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $script:child = Join-Path $PSScriptRoot 'helpers\Show-ChildInfo.ps1'

  # Lanza el programa hijo de prueba con el modo y los argumentos indicados.
  function Invoke-Child {
    param([string]$Mode, [string[]]$ChildArgs = @(), [hashtable]$Environment = @{}, [string]$StdIn = $null,
      [string[]]$SecretValue = @(), [int]$TimeoutSeconds = 0)
    $all = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $script:child, $Mode) + $ChildArgs
    Invoke-NativeCommand -FilePath $script:ps -ArgumentList $all -Environment $Environment -StdIn $StdIn `
      -SecretValue $SecretValue -TimeoutSeconds $TimeoutSeconds
  }
}

Describe 'ConvertTo-CommandLineArgument' {
  It 'convierte <Value> en <Expected>' -ForEach @(
    @{ Value = 'abc'; Expected = 'abc' }
    @{ Value = ''; Expected = '""' }
    @{ Value = 'a b'; Expected = '"a b"' }
    @{ Value = 'say "hi"'; Expected = '"say \"hi\""' }
    @{ Value = 'C:\plain\'; Expected = 'C:\plain\' }
    @{ Value = 'C:\dir with space\'; Expected = '"C:\dir with space\\"' }
    @{ Value = 'a\"b'; Expected = '"a\\\"b"' }
    @{ Value = 'ñandú café'; Expected = '"ñandú café"' }
  ) {
    ConvertTo-CommandLineArgument -Argument $Value | Should -BeExactly $Expected
  }
}

Describe 'Invoke-NativeCommand' {
  It 'entrega los argumentos con espacios, comillas internas y barras finales tal cual' {
    $values = @('simple', 'con espacio', 'say "hi" ahora', 'C:\dir con espacio\', 'a\"b', '', 'ñandú café')
    $r = Invoke-Child -Mode 'args' -ChildArgs $values
    $r.ExitCode | Should -Be 0
    $lines = @($r.Output -split "\r?\n" | Where-Object { $_ -ne '' })
    $lines.Count | Should -Be $values.Count
    for ($i = 0; $i -lt $values.Count; $i++) { $lines[$i] | Should -BeExactly "[$($values[$i])]" }
  }

  It 'escribe la entrada estándar en UTF-8 sin BOM (acentos y eñes)' {
    $text = "Ñandú José €`n"
    $r = Invoke-Child -Mode 'stdin' -StdIn $text
    $expected = ([Text.UTF8Encoding]::new($false).GetBytes($text) | ForEach-Object { $_.ToString('X2') }) -join '-'
    $r.Output.Trim() | Should -BeExactly $expected
    $r.Output | Should -Not -Match '^EF-BB-BF'
  }

  It 'con la consola en UTF-8 CON marca (CI, "UTF-8 mundial") el hijo no recibe un BOM al principio de la entrada' {
    # Regresión hallada en windows-latest: .NET Framework crea la entrada estándar con Console.InputEncoding y escribe su
    # preámbulo (EF BB BF) al arrancar el proceso. Se prueba forzando esa codificación; sin consola no se puede y se saltea.
    $saved = $null
    try {
      $saved = [Console]::InputEncoding
      [Console]::InputEncoding = [Text.UTF8Encoding]::new($true)
    } catch [System.IO.IOException] {
      Set-ItResult -Skipped -Because 'no hay consola para cambiar la codificación de entrada'
      return
    }
    try {
      $text = "SELECT 'ñ';`n"
      $r = Invoke-Child -Mode 'stdin' -StdIn $text
      $expected = ([Text.UTF8Encoding]::new($false).GetBytes($text) | ForEach-Object { $_.ToString('X2') }) -join '-'
      $r.Output.Trim() | Should -BeExactly $expected
      # y la consola queda como estaba
      [Console]::InputEncoding.GetPreamble().Length | Should -BeGreaterThan 0
    } finally {
      try { [Console]::InputEncoding = $saved } catch [System.IO.IOException] { $null = $_ }
    }
  }

  It 'el entorno extra vale solo para el hijo (no toca $env: de la sesión)' {
    $env:KIOSCO_TEST_VAR | Should -BeNullOrEmpty
    $r = Invoke-Child -Mode 'env' -Environment @{ KIOSCO_TEST_VAR = 'secreto-123' }
    $r.Output.Trim() | Should -BeExactly 'KIOSCO_TEST_VAR=[secreto-123]'
    $env:KIOSCO_TEST_VAR | Should -BeNullOrEmpty
    [Environment]::GetEnvironmentVariable('KIOSCO_TEST_VAR', 'Process') | Should -BeNullOrEmpty
    # y la siguiente llamada, sin el entorno, no lo hereda
    (Invoke-Child -Mode 'env').Output.Trim() | Should -BeExactly 'KIOSCO_TEST_VAR=[]'
  }

  It 'no depende de la carpeta actual (regresión de los errores 2 y 7): usa System32' {
    $dir = Join-Path $env:TEMP ('kiosco-cwd-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    Push-Location $dir
    try {
      $r = Invoke-Child -Mode 'cwd'
    } finally {
      Pop-Location
      Remove-Item -LiteralPath $dir -Recurse -Force
    }
    $r.Output.Trim() | Should -BeExactly (Join-Path $env:SystemRoot 'System32')
  }

  It 'respeta una carpeta de trabajo explícita' {
    $r = Invoke-NativeCommand -FilePath $script:ps -WorkingDirectory $env:SystemRoot -ArgumentList @(
      '-NoProfile', '-File', $script:child, 'cwd')
    $r.Output.Trim() | Should -BeExactly $env:SystemRoot
  }

  It 'un aviso por stderr no corta nada y el éxito lo decide el código de salida' {
    $r = Invoke-Child -Mode 'stderr'
    $r.ExitCode | Should -Be 0
    $r.Error | Should -Match 'aviso por stderr'
    $r.Output | Should -Match 'salida normal'
  }

  It 'devuelve el código de salida distinto de 0 sin lanzar, y con -ThrowOnError lanza' {
    (Invoke-Child -Mode 'exit' -ChildArgs @('3')).ExitCode | Should -Be 3
    { Invoke-NativeCommand -FilePath $script:ps -ArgumentList @('-NoProfile', '-File', $script:child, 'exit', '4') -ThrowOnError } |
      Should -Throw '*código 4*'
  }

  It 'no se cuelga con mucha salida por stdout y stderr a la vez' {
    $r = Invoke-Child -Mode 'flood' -TimeoutSeconds 90
    $r.TimedOut | Should -BeFalse
    $r.ExitCode | Should -Be 0
    @($r.Output -split "\r?\n" | Where-Object { $_ -ne '' }).Count | Should -Be 3000
    @($r.Error -split "\r?\n" | Where-Object { $_ -ne '' }).Count | Should -Be 3000
  }

  It 'corta el proceso cuando se agota el tiempo' {
    $r = Invoke-Child -Mode 'sleep' -TimeoutSeconds 2
    $r.TimedOut | Should -BeTrue
  }

  It 'tapa los valores secretos en la salida, el error y el mensaje de excepción' {
    $r = Invoke-Child -Mode 'say' -ChildArgs @('clave-Super-Secreta-9') -SecretValue @('clave-Super-Secreta-9')
    $r.ExitCode | Should -Be 2
    ($r.Output + $r.Error) | Should -Not -Match 'Super-Secreta'
    $r.Output | Should -Match '\*\*\*'
    $thrown = $null
    try {
      Invoke-NativeCommand -FilePath $script:ps -ThrowOnError -SecretValue @('clave-Super-Secreta-9') -ArgumentList @(
        '-NoProfile', '-File', $script:child, 'say', 'clave-Super-Secreta-9')
    } catch { $thrown = $_.Exception.Message }
    $thrown | Should -Not -BeNullOrEmpty
    $thrown | Should -Not -Match 'Super-Secreta'
  }

  It 'no muestra el secreto ni en el modo detallado (Verbose)' {
    $log = Invoke-NativeCommand -FilePath $script:ps -SecretValue @('clave-Super-Secreta-9') -Verbose 4>&1 -ArgumentList @(
      '-NoProfile', '-File', $script:child, 'args', 'clave-Super-Secreta-9') | Out-String
    $log | Should -Not -Match 'Super-Secreta'
  }

  It 'falla con un mensaje claro si el programa no existe' {
    { Invoke-NativeCommand -FilePath 'programa-que-no-existe-xyz.exe' } | Should -Throw "*No se encontró*"
  }
}

Describe 'Get-PsqlArgumentList (M2)' {
  It 'siempre lleva -X y ON_ERROR_STOP=1, y nunca -c' {
    $list = Get-PsqlArgumentList -User postgres -Variable @{ owner = 'kiosco_owner' }
    $list[0] | Should -BeExactly '-X'
    $joined = $list -join ' '
    $joined | Should -Match '-v ON_ERROR_STOP=1'
    $list | Should -Not -Contain '-c'
    $joined | Should -Match '-v owner=kiosco_owner'
  }
}
