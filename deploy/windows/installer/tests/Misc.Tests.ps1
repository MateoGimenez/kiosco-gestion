# Piezas chicas: artefactos (SHA-256, sin internet), .env, red, versión de Node, firewall y búsqueda de claves en archivos.
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'Get-Artifact' {
  BeforeEach {
    InModuleScope KioscoSetup {
      Mock Write-SetupLog { }
      Mock Save-UrlToFile { throw 'no debería bajar nada' }
      Mock Unblock-File { }
    }
  }
  It 'modo sin internet: usa artefactos\ junto al .exe, lo verifica y deja la copia en la carpeta de trabajo' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $src = Join-Path $Dir 'exe'
      New-Item -ItemType Directory -Path (Join-Path $src 'artefactos') -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $src 'artefactos\tool.zip'), 'contenido')
      $sha = Get-FileSha256 -Path (Join-Path $src 'artefactos\tool.zip')
      $entry = [pscustomobject]@{ id = 'tool'; fileName = 'tool.zip'; url = 'https://example.invalid/tool.zip'; sha256 = $sha; authenticodeSubject = $null }
      $out = Get-Artifact -Entry $entry -SourceDir $src -StagingDir (Join-Path $Dir 'staging')
      Test-Path $out | Should -BeTrue
      $out | Should -BeLike '*staging*tool.zip'
    }
  }
  It 'un byte distinto: frena y no deja nada en la carpeta de trabajo' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $src = Join-Path $Dir 'exe2'
      New-Item -ItemType Directory -Path (Join-Path $src 'artefactos') -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $src 'artefactos\tool.zip'), 'contenido')
      $entry = [pscustomobject]@{ id = 'tool'; fileName = 'tool.zip'; url = 'https://example.invalid/tool.zip'; sha256 = ('A' * 64); authenticodeSubject = $null }
      { Get-Artifact -Entry $entry -SourceDir $src -StagingDir (Join-Path $Dir 'staging2') } | Should -Throw '*no es el esperado*'
      Test-Path (Join-Path $Dir 'staging2\tool.zip') | Should -BeFalse
    }
  }
  It 'sin SHA-256 en el manifiesto no instala nada' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $entry = [pscustomobject]@{ id = 'app'; fileName = 'x.zip'; url = 'https://example.invalid/x.zip'; sha256 = $null; authenticodeSubject = $null }
      { Get-Artifact -Entry $entry -SourceDir $Dir -StagingDir (Join-Path $Dir 's3') } | Should -Throw '*SHA-256*'
    }
  }
}

Describe '.env' {
  It 'Set-EnvText cambia las variables que existen, agrega las que faltan y conserva el resto y el fin de línea' {
    InModuleScope KioscoSetup {
      $t = "# ejemplo`r`nNODE_ENV=development`r`nJWT_SECRET=`r`nPORT=3000`r`n"
      $n = Set-EnvText -Text $t -Value @{ NODE_ENV = 'production'; JWT_SECRET = 'abc'; NUEVA = 'x' }
      $n | Should -Match 'NODE_ENV=production'
      $n | Should -Match 'JWT_SECRET=abc'
      $n | Should -Match 'PORT=3000'
      $n | Should -Match 'NUEVA=x'
      $n | Should -Match '# ejemplo'
      $n | Should -Not -Match "(?<!\r)\n"
    }
  }
  It 'ConvertFrom-DatabaseUrl separa usuario, clave, puerto y base' {
    InModuleScope KioscoSetup {
      $u = ConvertFrom-DatabaseUrl -Url 'postgresql://kiosco_app:Abc123@127.0.0.1:5432/kiosco?schema=public'
      $u.User | Should -Be 'kiosco_app'
      $u.Password | Should -Be 'Abc123'
      $u.Port | Should -Be 5432
      $u.Database | Should -Be 'kiosco'
      ConvertFrom-DatabaseUrl -Url 'no es una url' | Should -BeNullOrEmpty
    }
  }
  It 'Write-KioscoEnvFile aparta un .env que ya había (no confiable) y escribe UTF-8 sin BOM' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      Mock Set-FileAcl { }
      $path = Join-Path $Dir '.env'
      [System.IO.File]::WriteAllText($path, 'VIEJO=1')
      Write-KioscoEnvFile -Path $path -Content "NUEVO=ñ`r`n" -Now (Get-Date '2026-03-04 05:06:07')
      Test-Path "$path.no-confiable-20260304-050607" | Should -BeTrue
      $bytes = [System.IO.File]::ReadAllBytes($path)
      $bytes[0] | Should -Not -Be 0xEF
      [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8) | Should -Match 'NUEVO=ñ'
    }
  }
}

Describe 'Red y versiones' {
  It 'Get-Ipv4Network calcula la subred' {
    InModuleScope KioscoSetup {
      Get-Ipv4Network -IPAddress '192.168.1.37' -PrefixLength 24 | Should -Be '192.168.1.0/24'
      Get-Ipv4Network -IPAddress '10.20.30.40' -PrefixLength 20 | Should -Be '10.20.16.0/20'
      Get-Ipv4Network -IPAddress '172.16.5.9' -PrefixLength 16 | Should -Be '172.16.0.0/16'
    }
  }
  It 'Test-LocalSubnet rechaza internet entero y redes demasiado grandes' {
    InModuleScope KioscoSetup {
      Test-LocalSubnet -Subnet '192.168.1.0/24' | Should -BeTrue
      Test-LocalSubnet -Subnet '0.0.0.0/0' | Should -BeFalse
      Test-LocalSubnet -Subnet '10.0.0.0/8' | Should -BeFalse
      Test-LocalSubnet -Subnet '192.168.1.0/32' | Should -BeFalse
      Test-LocalSubnet -Subnet '300.1.1.0/24' | Should -BeFalse
      Test-LocalSubnet -Subnet 'cualquiera' | Should -BeFalse
    }
  }
  It 'Node: solo 24.11 o más de la rama 24' {
    InModuleScope KioscoSetup {
      Test-NodeVersionAcceptable -Version (ConvertFrom-NodeVersion -Text 'v24.24.0') | Should -BeTrue
      Test-NodeVersionAcceptable -Version (ConvertFrom-NodeVersion -Text 'v24.10.9') | Should -BeFalse
      Test-NodeVersionAcceptable -Version (ConvertFrom-NodeVersion -Text 'v22.1.0') | Should -BeFalse
      Test-NodeVersionAcceptable -Version (ConvertFrom-NodeVersion -Text 'basura') | Should -BeFalse
    }
  }
}

Describe 'Firewall (guía 06)' {
  It 'una sola regla del kiosco, TCP 3000, Privado y limitada a la subred: sin problemas' {
    InModuleScope KioscoSetup {
      $r = @([pscustomobject]@{ DisplayName = 'Kiosco - API (WiFi del local)'; Protocol = 'TCP'; LocalPort = '3000'; Profile = 'Private'; RemoteAddress = @('192.168.1.0/255.255.255.0'); Program = 'Any' })
      @(Get-FirewallProblem -Rule $r -Subnet '192.168.1.0/24').Count | Should -Be 0
    }
  }
  It 'detecta perfil público, otra subred, una regla que abre el 5432 y una de node.exe' {
    InModuleScope KioscoSetup {
      $r = @(
        [pscustomobject]@{ DisplayName = 'Kiosco - API (WiFi del local)'; Protocol = 'TCP'; LocalPort = '3000'; Profile = 'Any'; RemoteAddress = @('Any'); Program = 'Any' }
        [pscustomobject]@{ DisplayName = 'Postgres'; Protocol = 'TCP'; LocalPort = '5432'; Profile = 'Any'; RemoteAddress = @('Any'); Program = 'Any' }
        [pscustomobject]@{ DisplayName = 'Node'; Protocol = 'TCP'; LocalPort = 'Any'; Profile = 'Any'; RemoteAddress = @('Any'); Program = 'C:\Program Files\nodejs\node.exe' }
      )
      @(Get-FirewallProblem -Rule $r -Subnet '192.168.1.0/24').Count | Should -BeGreaterOrEqual 4
    }
  }
}

Describe 'Búsqueda de claves en archivos (verify.nosecrets, B7)' {
  It 'encuentra un secreto en UTF-8 y en UTF-16 y no marca un archivo limpio' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $secret = 'Secreto2026ParaBuscar'
      $a = Join-Path $Dir 'a.txt'; $b = Join-Path $Dir 'b.txt'; $c = Join-Path $Dir 'c.txt'
      [System.IO.File]::WriteAllText($a, "algo $secret algo", (New-Object System.Text.UTF8Encoding($false)))
      [System.IO.File]::WriteAllText($b, "algo $secret algo", [System.Text.Encoding]::Unicode)
      [System.IO.File]::WriteAllText($c, 'nada que ver')
      Test-FileContainsSecret -Path $a -Secret @($secret) | Should -BeTrue
      Test-FileContainsSecret -Path $b -Secret @($secret) | Should -BeTrue
      Test-FileContainsSecret -Path $c -Secret @($secret) | Should -BeFalse
    }
  }
}
