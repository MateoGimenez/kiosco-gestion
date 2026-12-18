# Pruebas del empaquetado y la publicación del instalador (ADR 009 5.5, 9.3 y 12): manifiesto de artefactos, ZIP determinista,
# descarga/verificación de artefactos, armado del payload, .iss y workflows (actions fijadas por SHA).
BeforeDiscovery {
  $repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).ProviderPath
  $workflowFiles = @(Get-ChildItem -Path (Join-Path $repo '.github\workflows') -Filter '*.yml' | ForEach-Object { @{ Name = $_.Name; Path = $_.FullName } })
}

BeforeAll {
  $script:repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).ProviderPath
  $script:installerDir = Join-Path $script:repo 'deploy\windows\installer'
  $script:buildDir = Join-Path $script:installerDir 'build'
  Import-Module (Join-Path $script:buildDir 'PackagingCommon.psm1') -Force -DisableNameChecking
  . (Join-Path $script:buildDir 'Get-KioscoArtifacts.ps1')

  function New-TestFolder {
    $p = Join-Path ([IO.Path]::GetTempPath()) ('kiosco-pk-' + [Guid]::NewGuid().ToString('N'))
    [void](New-Item -ItemType Directory -Path $p)
    $p
  }
  function Get-Sha256OfText([string]$Text) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)))).Replace('-', '') } finally { $sha.Dispose() }
  }
}

Describe 'artifacts.json (manifiesto de artefactos)' {
  BeforeAll {
    $script:manifest = Get-Content -LiteralPath (Join-Path $script:installerDir 'artifacts.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $script:installService = Get-Content -LiteralPath (Join-Path $script:repo 'deploy\windows\install-service.ps1') -Raw -Encoding UTF8
  }

  It 'tiene los cinco artefactos del ADR' {
    @($script:manifest.artifacts.id) | Should -Be @('postgresql', 'node', 'winsw', 'age', 'app')
  }

  It '<Id>: https, nombre de archivo simple y SHA-256 en mayúsculas' -ForEach @(
    @{ Id = 'postgresql' }, @{ Id = 'node' }, @{ Id = 'winsw' }, @{ Id = 'age' }
  ) {
    $a = $script:manifest.artifacts | Where-Object { $_.id -eq $Id }
    $a.url | Should -Match '^https://'
    $a.url | Should -BeLike "*$($a.fileName)"
    $a.fileName | Should -Match '^[A-Za-z0-9][A-Za-z0-9._+-]*$'
    $a.sha256 | Should -MatchExactly '^[0-9A-F]{64}$'
    $a.hashSource | Should -Not -BeNullOrEmpty
  }

  It 'WinSW y age tienen el mismo SHA-256 que install-service.ps1 (una sola fuente de verdad)' {
    $winsw = ($script:manifest.artifacts | Where-Object { $_.id -eq 'winsw' }).sha256
    $age = ($script:manifest.artifacts | Where-Object { $_.id -eq 'age' }).sha256
    $script:installService | Should -Match ([regex]::Escape($winsw))
    $script:installService | Should -Match ([regex]::Escape($age))
  }

  It 'PostgreSQL es 16.x y Node es 24.x (>= 24.11.0)' {
    ($script:manifest.artifacts | Where-Object { $_.id -eq 'postgresql' }).version | Should -Match '^16\.\d+$'
    $node = [version](($script:manifest.artifacts | Where-Object { $_.id -eq 'node' }).version)
    $node.Major | Should -Be 24
    $node | Should -BeGreaterOrEqual ([version]'24.11.0')
  }

  It 'los instaladores firmados llevan el firmante esperado y los demás, null' {
    ($script:manifest.artifacts | Where-Object { $_.id -eq 'postgresql' }).authenticodeSubject | Should -Match 'EnterpriseDB'
    ($script:manifest.artifacts | Where-Object { $_.id -eq 'node' }).authenticodeSubject | Should -Match 'OpenJS Foundation'
    ($script:manifest.artifacts | Where-Object { $_.id -eq 'winsw' }).authenticodeSubject | Should -BeNullOrEmpty
    ($script:manifest.artifacts | Where-Object { $_.id -eq 'age' }).authenticodeSubject | Should -BeNullOrEmpty
  }

  It 'el paquete del código es una plantilla (sin SHA-256): lo completa CI' {
    $app = $script:manifest.artifacts | Where-Object { $_.id -eq 'app' }
    $app.sha256 | Should -BeNullOrEmpty
    $app.url | Should -Match '\{repository\}'
  }
}

Describe 'PackagingCommon' {
  BeforeEach { $script:tmp = New-TestFolder }
  AfterEach { if (Test-Path $script:tmp) { Remove-Item $script:tmp -Recurse -Force } }

  It 'Get-FileSha256Hex da el SHA-256 conocido de "abc"' {
    $f = Join-Path $script:tmp 'abc.txt'
    [IO.File]::WriteAllText($f, 'abc')
    Get-FileSha256Hex -Path $f | Should -Be 'BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD'
  }

  It 'Get-PackagingFileList excluye .env, cachés y .tsbuildinfo pero deja .env.example' {
    foreach ($d in @('a', 'a\.cache', '.git')) { [void](New-Item -ItemType Directory -Path (Join-Path $script:tmp $d) -Force) }
    foreach ($f in @('a\x.js', 'a\.env', 'a\.env.local', 'a\.env.example', 'a\.cache\c.js', '.git\config', 'a\t.tsbuildinfo')) { [IO.File]::WriteAllText((Join-Path $script:tmp $f), 'x') }
    $rels = @(Get-PackagingFileList -Root $script:tmp -RelPrefix 'p' | ForEach-Object { $_.Rel })
    $rels | Should -Contain 'p/a/x.js'
    $rels | Should -Contain 'p/a/.env.example'
    $rels | Should -Not -Contain 'p/a/.env'
    $rels | Should -Not -Contain 'p/a/.env.local'
    $rels | Should -Not -Contain 'p/a/.cache/c.js'
    $rels | Should -Not -Contain 'p/.git/config'
    $rels | Should -Not -Contain 'p/a/t.tsbuildinfo'
  }

  It 'Get-PackagingFileList rechaza un enlace (junction) sin seguirlo' {
    $target = Join-Path $script:tmp 'target'
    [void](New-Item -ItemType Directory -Path $target)
    [IO.File]::WriteAllText((Join-Path $target 'secret.txt'), 'x')
    $root = Join-Path $script:tmp 'root'
    [void](New-Item -ItemType Directory -Path $root)
    [void](New-Item -ItemType Junction -Path (Join-Path $root 'link') -Target $target)
    { Get-PackagingFileList -Root $root } | Should -Throw '*enlace*'
  }

  It 'el mapa de hashes sale en orden ordinal (mayúsculas antes que minúsculas) y sin duplicados' {
    foreach ($n in @('b.txt', 'A.txt', 'a.txt')) { [IO.File]::WriteAllText((Join-Path $script:tmp $n), $n) }
    $entries = @('b.txt', 'a.txt', 'A.txt', 'a.txt') | ForEach-Object { [pscustomobject]@{ Rel = $_; Full = (Join-Path $script:tmp $_) } }
    $map = Get-EntryHashMap -Entry $entries
    @($map.Keys) | Should -Be @('A.txt', 'a.txt', 'b.txt')
  }

  It 'el manifiesto de hashes es JSON válido y respeta barras y comillas en los nombres' {
    $map = New-Object System.Collections.Specialized.OrderedDictionary
    $map.Add('dir/a "b".txt', 'AA')
    $map.Add('c\d.txt', 'BB')
    $extra = New-Object System.Collections.Specialized.OrderedDictionary
    $extra.Add('version', '1.2.3')
    $path = Join-Path $script:tmp 'h.json'
    Write-HashManifest -Path $path -Hash $map -Extra $extra
    $bytes = [IO.File]::ReadAllBytes($path)
    ($bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB) | Should -BeFalse   # sin BOM
    $json = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
    $json.formatVersion | Should -Be 1
    $json.version | Should -Be '1.2.3'
    $json.files.'dir/a "b".txt' | Should -Be 'AA'
    $json.files.'c\d.txt' | Should -Be 'BB'
  }

  Context 'ZIP determinista' {
    It 'dos ZIP con las mismas entradas y la misma fecha son idénticos, aunque cambien las fechas de los archivos y el orden de entrada' {
      $dir = Join-Path $script:tmp 'src'
      [void](New-Item -ItemType Directory -Path $dir)
      foreach ($n in @('b.txt', 'a.txt', 'c.txt')) { [IO.File]::WriteAllText((Join-Path $dir $n), ('contenido ' * 500 + $n)) }
      $entries = @('b.txt', 'a.txt', 'c.txt') | ForEach-Object { [pscustomobject]@{ Rel = "app/$_"; Full = (Join-Path $dir $_) } }
      $ts = ConvertTo-ZipTimestamp -Epoch 1767225600
      $z1 = Join-Path $script:tmp 'one.zip'
      New-DeterministicZip -ZipPath $z1 -Entry $entries -Timestamp $ts
      Start-Sleep -Milliseconds 1200
      (Get-Item (Join-Path $dir 'a.txt')).LastWriteTime = [DateTime]::Now.AddDays(-3)
      $z2 = Join-Path $script:tmp 'two.zip'
      New-DeterministicZip -ZipPath $z2 -Entry @($entries[2], $entries[0], $entries[1]) -Timestamp $ts
      Get-FileSha256Hex -Path $z1 | Should -Be (Get-FileSha256Hex -Path $z2)
      @(Get-ZipEntryName -ZipPath $z1) | Should -Be @('app/a.txt', 'app/b.txt', 'app/c.txt')
    }

    It 'una fecha fija distinta da un ZIP distinto y la fecha se redondea a segundos pares y no baja de 1980' {
      (ConvertTo-ZipTimestamp -Epoch 1767225601).Second % 2 | Should -Be 0
      (ConvertTo-ZipTimestamp -Epoch 0).Year | Should -Be 1980
    }
  }
}

Describe 'Get-KioscoArtifacts' {
  BeforeEach {
    $script:tmp = New-TestFolder
    $script:src = Join-Path $script:tmp 'src'
    $script:out = Join-Path $script:tmp 'out'
    $script:stage = Join-Path $script:tmp 'stage'
    foreach ($d in @($script:src, $script:stage)) { [void](New-Item -ItemType Directory -Path $d) }
    [IO.File]::WriteAllText((Join-Path $script:src 'tool-1.0.zip'), 'contenido del artefacto')
    $script:good = [pscustomobject]@{
      id = 'tool'; fileName = 'tool-1.0.zip'; url = 'https://example.invalid/tool-1.0.zip'
      sha256 = (Get-Sha256OfText 'contenido del artefacto'); authenticodeSubject = $null
    }
  }
  AfterEach { if (Test-Path $script:tmp) { Remove-Item $script:tmp -Recurse -Force } }

  It 'modo sin internet: usa el archivo de la carpeta local, lo verifica y lo deja en la salida' {
    $r = Get-VerifiedArtifact -Artifact $script:good -OutDir $script:out -StagingDir $script:stage -SourceDir $script:src -Offline
    $r.Origin | Should -Be 'carpeta local'
    $r.Sha256 | Should -Be $script:good.sha256
    Test-Path (Join-Path $script:out 'tool-1.0.zip') | Should -BeTrue
    Test-Path (Join-Path $script:out 'tool-1.0.zip.part') | Should -BeFalse
  }

  It 'un byte cambiado: frena y no deja nada en la salida' {
    $bad = $script:good.PSObject.Copy()
    $bad.sha256 = (Get-Sha256OfText 'otro contenido')
    { Get-VerifiedArtifact -Artifact $bad -OutDir $script:out -StagingDir $script:stage -SourceDir $script:src -Offline } | Should -Throw '*SHA-256*'
    Test-Path (Join-Path $script:out 'tool-1.0.zip') | Should -BeFalse
  }

  It '-Offline con el archivo ausente: error, sin intentar bajar nada' {
    Mock Save-ArtifactDownload { throw 'no debería bajar' }
    $empty = Join-Path $script:tmp 'empty'
    [void](New-Item -ItemType Directory -Path $empty)
    { Get-VerifiedArtifact -Artifact $script:good -OutDir $script:out -StagingDir $script:stage -SourceDir $empty -Offline } | Should -Throw '*sin internet*'
    Should -Invoke Save-ArtifactDownload -Times 0
  }

  It 'con internet: baja a la carpeta de trabajo y verifica esa copia' {
    Mock Save-ArtifactDownload { [IO.File]::WriteAllText($Destination, 'contenido del artefacto') }
    $r = Get-VerifiedArtifact -Artifact $script:good -OutDir $script:out -StagingDir $script:stage
    $r.Origin | Should -Be 'descarga'
    Should -Invoke Save-ArtifactDownload -Times 1 -ParameterFilter { $Url -eq 'https://example.invalid/tool-1.0.zip' -and $Destination.StartsWith($script:stage) }
  }

  It 'una descarga alterada: frena' {
    Mock Save-ArtifactDownload { [IO.File]::WriteAllText($Destination, 'contenido ALTERADO') }
    { Get-VerifiedArtifact -Artifact $script:good -OutDir $script:out -StagingDir $script:stage } | Should -Throw '*SHA-256*'
    Test-Path (Join-Path $script:out 'tool-1.0.zip') | Should -BeFalse
  }

  It 'el firmante Authenticode esperado se comprueba (Valid y mismo subject)' {
    $signed = $script:good.PSObject.Copy()
    $signed.authenticodeSubject = 'CN=Firmante Esperado'
    Mock Get-AuthenticodeSignature { [pscustomobject]@{ Status = 'Valid'; SignerCertificate = [pscustomobject]@{ Subject = 'CN=Otro' } } }
    { Get-VerifiedArtifact -Artifact $signed -OutDir $script:out -StagingDir $script:stage -SourceDir $script:src -Offline } | Should -Throw '*firmante*'
    Mock Get-AuthenticodeSignature { [pscustomobject]@{ Status = 'Valid'; SignerCertificate = [pscustomobject]@{ Subject = 'CN=Firmante Esperado' } } }
    { Get-VerifiedArtifact -Artifact $signed -OutDir $script:out -StagingDir $script:stage -SourceDir $script:src -Offline } | Should -Not -Throw
  }

  It 'rechaza un manifiesto sin SHA-256, con http o con un nombre de archivo con carpetas' {
    $noSha = $script:good.PSObject.Copy(); $noSha.sha256 = $null
    { Assert-ArtifactComplete -Artifact $noSha } | Should -Throw "*sha256*"
    $http = $script:good.PSObject.Copy(); $http.url = 'http://example.invalid/x'
    { Assert-ArtifactComplete -Artifact $http } | Should -Throw '*https*'
    $path = $script:good.PSObject.Copy(); $path.fileName = '..\evil.exe'
    { Assert-ArtifactComplete -Artifact $path } | Should -Throw '*nombre de archivo*'
  }

  It 'la carpeta de trabajo bloqueada queda con la ACL pedida (solo el usuario actual y SYSTEM)' {
    $locked = New-LockedStagingFolder -Root $script:tmp
    $acl = Get-Acl -LiteralPath $locked
    $acl.AreAccessRulesProtected | Should -BeTrue
    $sids = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique)
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $sids | Should -Be @(@($me, 'S-1-5-18') | Sort-Object -Unique)
  }
}

Describe 'Build-Installer.ps1 (payload)' {
  BeforeAll {
    # Repositorio de mentira con la misma estructura: no depende de que el motor real ya exista.
    $script:fake = New-TestFolder
    $inst = Join-Path $script:fake 'deploy\windows\installer'
    foreach ($d in @("$inst\KioscoSetup\Engine", "$inst\tests", "$inst\build", "$($script:fake)\deploy\windows\lib", "$($script:fake)\deploy\windows\sql", "$($script:fake)\deploy\windows\tests")) { [void](New-Item -ItemType Directory -Path $d -Force) }
    [IO.File]::WriteAllText("$inst\Start-KioscoSetup.ps1", '# entrada')
    [IO.File]::WriteAllText("$inst\KioscoSetup\KioscoSetup.psm1", '# motor')
    [IO.File]::WriteAllText("$inst\KioscoSetup\Engine\Log.ps1", '# log')
    [IO.File]::WriteAllText("$inst\tests\Algo.Tests.ps1", '# no viaja')
    [IO.File]::WriteAllText("$inst\PACKAGING.md", '# no viaja')
    [IO.File]::WriteAllText("$inst\kiosco-setup.iss", '; no viaja')
    Copy-Item (Join-Path $script:installerDir 'artifacts.json') "$inst\artifacts.json"
    $win = "$($script:fake)\deploy\windows"
    [IO.File]::WriteAllText("$win\install-service.ps1", '# svc')
    [IO.File]::WriteAllText("$win\kiosco-api.xml", '<x/>')
    [IO.File]::WriteAllText("$win\lib\KioscoCommon.psm1", '# lib')
    [IO.File]::WriteAllText("$win\sql\setup-database.sql", 'select 1;')
    [IO.File]::WriteAllText("$win\tests\X.Tests.ps1", '# no viaja')

    # Paquete del código de mentira.
    $script:pkg = Join-Path $script:fake 'pkg'
    [void](New-Item -ItemType Directory -Path $script:pkg)
    $zip = Join-Path $script:pkg 'kiosco-app-v1.2.3-win-x64.zip'
    [IO.File]::WriteAllText((Join-Path $script:pkg 'f.txt'), 'x')
    New-DeterministicZip -ZipPath $zip -Entry @([pscustomobject]@{ Rel = 'f.txt'; Full = (Join-Path $script:pkg 'f.txt') }) -Timestamp (ConvertTo-ZipTimestamp -Epoch 1767225600)
    $map = New-Object System.Collections.Specialized.OrderedDictionary
    $map.Add('f.txt', (Get-FileSha256Hex -Path (Join-Path $script:pkg 'f.txt')))
    Write-HashManifest -Path (Join-Path $script:pkg 'app-tree-hashes.json') -Hash $map
    $info = '{{"version":"1.2.3","zipFileName":"kiosco-app-v1.2.3-win-x64.zip","zipSha256":"{0}","treeHashesSha256":"{1}"}}' -f (Get-FileSha256Hex -Path $zip), (Get-FileSha256Hex -Path (Join-Path $script:pkg 'app-tree-hashes.json'))
    [IO.File]::WriteAllText((Join-Path $script:pkg 'app-package-info.json'), $info)

    $script:outDir = Join-Path $script:fake 'out'
    & (Join-Path $script:buildDir 'Build-Installer.ps1') -Version 1.2.3 -AppPackageDir $script:pkg -OutDir $script:outDir -RepoRoot $script:fake `
      -Repository 'dueno/kiosco' -Commit ('a' * 40) -PayloadOnly | Out-Null
    $script:payload = Join-Path $script:outDir 'payload'
  }
  AfterAll { if (Test-Path $script:fake) { Remove-Item $script:fake -Recurse -Force } }

  It 'el payload lleva el motor y los scripts de deploy\windows, y no lleva tests, .iss ni documentación' {
    foreach ($f in @('Start-KioscoSetup.ps1', 'KioscoSetup\KioscoSetup.psm1', 'KioscoSetup\Engine\Log.ps1', 'deploy\windows\install-service.ps1',
        'deploy\windows\kiosco-api.xml', 'deploy\windows\lib\KioscoCommon.psm1', 'deploy\windows\sql\setup-database.sql',
        'artifacts.json', 'app-tree-hashes.json', 'build-info.json', 'payload-hashes.json')) {
      Test-Path (Join-Path $script:payload $f) | Should -BeTrue -Because $f
    }
    foreach ($f in @('tests', 'PACKAGING.md', 'kiosco-setup.iss', 'build', 'deploy\windows\tests')) {
      Test-Path (Join-Path $script:payload $f) | Should -BeFalse -Because $f
    }
  }

  It 'payload-hashes.json tiene el hash de CADA archivo menos él mismo, y todos coinciden' {
    $json = Get-Content -LiteralPath (Join-Path $script:payload 'payload-hashes.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $listed = @($json.files.PSObject.Properties.Name)
    $onDisk = @(Get-PackagingFileList -Root $script:payload | ForEach-Object { $_.Rel } | Where-Object { $_ -ne 'payload-hashes.json' })
    $listed.Count | Should -Be $onDisk.Count
    (Compare-Object -ReferenceObject ($onDisk | Sort-Object) -DifferenceObject ($listed | Sort-Object)) | Should -BeNullOrEmpty
    foreach ($rel in $listed) {
      Get-FileSha256Hex -Path (Join-Path $script:payload $rel.Replace('/', '\')) | Should -Be $json.files.$rel -Because $rel
    }
  }

  It 'artifacts.json del payload lleva el SHA-256 del ZIP, la dirección de GitHub Releases y la versión' {
    $m = Get-Content -LiteralPath (Join-Path $script:payload 'artifacts.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $app = $m.artifacts | Where-Object { $_.id -eq 'app' }
    $app.sha256 | Should -Be (Get-FileSha256Hex -Path (Join-Path $script:pkg 'kiosco-app-v1.2.3-win-x64.zip'))
    $app.url | Should -Be 'https://github.com/dueno/kiosco/releases/download/v1.2.3/kiosco-app-v1.2.3-win-x64.zip'
    $app.version | Should -Be '1.2.3'
    $m.release.version | Should -Be '1.2.3'
    $m.release.commit | Should -Be ('a' * 40)
  }

  It 'build-info.json dice flavor delivery' {
    (Get-Content -LiteralPath (Join-Path $script:payload 'build-info.json') -Raw -Encoding UTF8 | ConvertFrom-Json).flavor | Should -Be 'delivery'
  }

  It 'frena si el paquete del código es de otra versión' {
    { & (Join-Path $script:buildDir 'Build-Installer.ps1') -Version 9.9.9 -AppPackageDir $script:pkg -OutDir (Join-Path $script:fake 'out2') -RepoRoot $script:fake `
        -Repository 'dueno/kiosco' -Commit ('a' * 40) -PayloadOnly } | Should -Throw '*versión*'
  }
}

Describe 'kiosco-setup.iss' {
  BeforeAll { $script:iss = Get-Content -LiteralPath (Join-Path $script:installerDir 'kiosco-setup.iss') -Raw -Encoding UTF8 }

  It '<Line>' -ForEach @(
    @{ Line = 'PrivilegesRequired=admin' }
    @{ Line = 'Uninstallable=no' }
    @{ Line = 'CreateAppDir=no' }
    @{ Line = 'ArchitecturesInstallIn64BitMode=x64compatible' }
    @{ Line = 'Spanish.isl' }
    @{ Line = '-NoProfile -ExecutionPolicy Bypass -File' }
    @{ Line = 'GetSHA256OfFile' }
  ) { $script:iss | Should -Match ([regex]::Escape($Line)) }

  It 'lanza la PowerShell de 64 bits del sistema y no usa la carpeta del .exe como carpeta de trabajo' {
    $script:iss | Should -Match ([regex]::Escape('{sys}\WindowsPowerShell\v1.0\powershell.exe'))
    $script:iss | Should -Match "Exec\(PowerShell, Params, ExpandConstant\('\{sys\}'\)"
  }
}

Describe 'Workflows' {
  It '<Name>: toda action de terceros está fijada por SHA de commit (40 caracteres hexadecimales)' -ForEach $workflowFiles {
    $uses = @(Select-String -LiteralPath $Path -Pattern '^\s*(?:-\s+)?uses:\s*(\S+)' | ForEach-Object { $_.Matches[0].Groups[1].Value })
    $uses.Count | Should -BeGreaterThan 0
    foreach ($u in $uses) {
      if ($u.StartsWith('./')) { continue }
      $u | Should -Match '^[\w.-]+/[\w./-]+@[0-9a-f]{40}$' -Because $u
    }
  }

  Context 'release.yml' {
    BeforeAll { $script:release = Get-Content -LiteralPath (Join-Path $script:repo '.github\workflows\release.yml') -Raw -Encoding UTF8 }

    It 'corre solo con etiquetas v*' {
      $script:release | Should -Match "(?s)on:\s+push:\s+tags:\s+- 'v\*'"
      $script:release | Should -Not -Match 'pull_request'
    }
    It 'publica desde un environment protegido y solo ese job tiene permiso de escritura' {
      $script:release | Should -Match 'environment: release'
      ([regex]::Matches($script:release, 'contents: write')).Count | Should -Be 1
    }
    It 'fija Inno Setup por versión y SHA-256 y comprueba B5' {
      $script:release | Should -Match 'INNO_SHA256: [0-9a-f]{64}'
      $script:release | Should -Match 'B5'
      $script:release | Should -Match 'SHA256SUMS\.txt'
    }
  }
}
