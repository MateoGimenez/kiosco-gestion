# Programa hijo de prueba: lo lanzan los tests de Invoke-NativeCommand con powershell.exe -File.
# Primer argumento = modo; el resto, los argumentos a mostrar.
$mode = $args[0]
$rest = @($args | Select-Object -Skip 1)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
switch ($mode) {
  'args' { foreach ($a in $rest) { [Console]::Out.WriteLine("[$a]") } }
  'stdin' {
    $stream = [Console]::OpenStandardInput()
    $ms = New-Object System.IO.MemoryStream
    $stream.CopyTo($ms)
    [Console]::Out.WriteLine(([BitConverter]::ToString($ms.ToArray())))
  }
  'env' { [Console]::Out.WriteLine("KIOSCO_TEST_VAR=[$($env:KIOSCO_TEST_VAR)]") }
  'cwd' { [Console]::Out.WriteLine([Environment]::CurrentDirectory) }
  'exit' { exit ([int]$rest[0]) }
  'stderr' { [Console]::Error.WriteLine('aviso por stderr'); [Console]::Out.WriteLine('salida normal'); exit 0 }
  'flood' {
    # Mucha salida por los dos canales: si no se lee en paralelo, el hijo se cuelga.
    $line = 'x' * 200
    for ($i = 0; $i -lt 3000; $i++) { [Console]::Error.WriteLine($line); [Console]::Out.WriteLine($line) }
  }
  'sleep' { Start-Sleep -Seconds 60 }
  'say' { [Console]::Out.WriteLine($rest[0]); [Console]::Error.WriteLine($rest[0]); exit 2 }
}
