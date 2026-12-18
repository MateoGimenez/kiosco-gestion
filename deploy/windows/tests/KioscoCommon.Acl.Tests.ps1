# Pruebas de Set-FolderAcl / Set-FileAcl (ADR 009 5.1.2 y error 2). Todo sobre carpetas temporales.
BeforeAll {
  Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'lib\KioscoCommon.psm1') -Force
  $script:me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $script:isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  # Sin elevar no se puede dejar a "Administradores" como dueño: en ese caso el dueño es el usuario actual.
  $script:owner = if ($script:isAdmin) { 'S-1-5-32-544' } else { $script:me }
  $script:base = Join-Path $env:TEMP ('kiosco-acl-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $script:base | Out-Null

  function New-TestFolder {
    $p = Join-Path $script:base ([Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $p | Out-Null
    $p
  }
  function Get-ExplicitSids { param([string]$Path)
    @((Get-Acl -LiteralPath $Path).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value })
  }
}

AfterAll {
  # Se devuelve el control para poder borrar (la ACL de prueba dejó solo al usuario actual y SYSTEM).
  if ($script:base -and (Test-Path -LiteralPath $script:base)) { Remove-Item -LiteralPath $script:base -Recurse -Force -ErrorAction SilentlyContinue }
}

Describe 'Set-FolderAcl' {
  It 'arma la ACL desde cero: sin herencia, solo las reglas pedidas y el dueño indicado' {
    $dir = New-TestFolder
    $rules = @(
      (New-AclRule -Identity $script:me -Rights FullControl),
      (New-AclRule -Identity 'S-1-5-18' -Rights FullControl)
    )
    Set-FolderAcl -Path $dir -Rule $rules -Owner $script:owner
    $acl = Get-Acl -LiteralPath $dir
    $acl.AreAccessRulesProtected | Should -BeTrue
    @($acl.Access | Where-Object { $_.IsInherited }).Count | Should -Be 0
    (Get-ExplicitSids $dir | Sort-Object) | Should -Be (@($script:me, 'S-1-5-18') | Sort-Object)
    $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value | Should -Be ([Security.Principal.SecurityIdentifier]$script:owner).Value
  }

  It 'quita las ACE explícitas que había antes (lo que icacls /grant:r no hacía)' {
    $dir = New-TestFolder
    $acl = Get-Acl -LiteralPath $dir
    $users = New-Object Security.Principal.SecurityIdentifier('S-1-5-32-545')
    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($users, 'Modify', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
    Set-Acl -LiteralPath $dir -AclObject $acl
    Get-ExplicitSids $dir | Should -Contain 'S-1-5-32-545'

    Set-FolderAcl -Path $dir -Rule @((New-AclRule -Identity $script:me -Rights FullControl)) -Owner $script:owner
    Get-ExplicitSids $dir | Should -Not -Contain 'S-1-5-32-545'
    @(Get-ExplicitSids $dir).Count | Should -Be 1
  }

  It 'se puede repetir y queda igual (idempotente) y sigue pudiendo arrancar un proceso desde ahí' {
    $dir = New-TestFolder
    $rules = @((New-AclRule -Identity $script:me -Rights FullControl), (New-AclRule -Identity 'S-1-5-18' -Rights FullControl))
    Set-FolderAcl -Path $dir -Rule $rules -Owner $script:owner
    Set-FolderAcl -Path $dir -Rule $rules -Owner $script:owner
    @(Get-ExplicitSids $dir).Count | Should -Be 2
    # Regresión del error 2: después de aplicar la ACL, lanzar un programa no depende de la carpeta actual.
    $r = Invoke-NativeCommand -FilePath (Join-Path $env:SystemRoot 'System32\cmd.exe') -ArgumentList @('/c', 'echo', 'ok')
    $r.ExitCode | Should -Be 0
  }

  It 'la herencia hacia adentro funciona (ContainerInherit + ObjectInherit)' {
    $dir = New-TestFolder
    Set-FolderAcl -Path $dir -Rule @((New-AclRule -Identity $script:me -Rights FullControl)) -Owner $script:owner
    $file = Join-Path $dir 'a.txt'
    Set-Content -LiteralPath $file -Value 'x'
    (Get-Acl -LiteralPath $file).Access | Where-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $script:me } |
      Should -Not -BeNullOrEmpty
  }

  It 'rechaza un punto de reanálisis (junction)' {
    $target = New-TestFolder
    $link = Join-Path $script:base ('junction-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Junction -Path $link -Target $target | Out-Null
    try {
      { Set-FolderAcl -Path $link -Rule @((New-AclRule -Identity $script:me -Rights FullControl)) -Owner $script:owner } |
        Should -Throw '*enlace*'
      # y la carpeta de destino no se tocó: sigue heredando
      (Get-Acl -LiteralPath $target).AreAccessRulesProtected | Should -BeFalse
    } finally {
      (Get-Item -LiteralPath $link -Force).Delete()
    }
  }

  It 'falla si la carpeta no existe' {
    { Set-FolderAcl -Path (Join-Path $script:base 'no-existe') -Rule @((New-AclRule -Identity $script:me -Rights FullControl)) -Owner $script:owner } |
      Should -Throw '*No existe*'
  }
}

Describe 'Set-FileAcl' {
  It 'deja el archivo sin herencia y con solo las reglas pedidas' {
    $dir = New-TestFolder
    $file = Join-Path $dir '.env'
    Set-Content -LiteralPath $file -Value 'A=1'
    Set-FileAcl -Path $file -Rule @(
      (New-AclRule -Identity $script:me -Rights FullControl -NoInherit),
      (New-AclRule -Identity 'S-1-5-18' -Rights Read -NoInherit)) -Owner $script:owner
    $acl = Get-Acl -LiteralPath $file
    $acl.AreAccessRulesProtected | Should -BeTrue
    (Get-ExplicitSids $file | Sort-Object) | Should -Be (@($script:me, 'S-1-5-18') | Sort-Object)
  }
}

Describe 'Test-PortInSpec' {
  It 'Spec=<Spec> Port=<Port> -> <Expected>' -ForEach @(
    @{ Spec = @('5432'); Port = 5432; Expected = $true }
    @{ Spec = @('3000-3010'); Port = 3001; Expected = $true }
    @{ Spec = @('80', '3000'); Port = 3000; Expected = $true }
    @{ Spec = @('Any'); Port = 3000; Expected = $false }
    @{ Spec = @('443'); Port = 3000; Expected = $false }
    @{ Spec = @('RPC'); Port = 3000; Expected = $false }
  ) {
    Test-PortInSpec -Spec $Spec -Port $Port | Should -Be $Expected
  }
}
