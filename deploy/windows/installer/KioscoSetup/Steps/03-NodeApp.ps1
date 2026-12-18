# Grupo 3: guía 03, Node 24 y el código (ADR 009 6.6, 5.5 y 5.6). La PC NO corre npm ci ni npm run build (P-3): el código
# llega como paquete precompilado en CI y se verifica con el hash de cada archivo del árbol.

$script:NodeDir = 'C:\Program Files\nodejs'

# 'v24.24.0' -> @{ Major; Minor; Patch } ($null si no se entiende).
function ConvertFrom-NodeVersion {
  [CmdletBinding()]
  param([AllowNull()][string]$Text)
  $m = [regex]::Match([string]$Text, '^\s*v?(\d+)\.(\d+)\.(\d+)')
  if (-not $m.Success) { return $null }
  @{ Major = [int]$m.Groups[1].Value; Minor = [int]$m.Groups[2].Value; Patch = [int]$m.Groups[3].Value }
}

# engines del proyecto: Node 24 y al menos 24.11.0.
function Test-NodeVersionAcceptable {
  [CmdletBinding()]
  [OutputType([bool])]
  param($Version)
  if ($null -eq $Version) { return $false }
  ($Version.Major -eq 24 -and $Version.Minor -ge 11)
}

function Get-NodeExePath { [OutputType([string])] param() [System.IO.Path]::Combine($script:NodeDir, 'node.exe') }
function Get-NpmCmdPath { [OutputType([string])] param() [System.IO.Path]::Combine($script:NodeDir, 'npm.cmd') }

# Versión de un node.exe (por ruta absoluta; el PATH de la sesión no se actualiza solo después de instalar).
function Get-NodeVersionFromExe {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not [System.IO.File]::Exists($Path)) { return $null }
  $r = Invoke-SetupNative -FilePath $Path -ArgumentList @('-v')
  if ($r.ExitCode -ne 0) { return $null }
  ConvertFrom-NodeVersion -Text $r.Output
}

# Hashes del árbol del paquete de la versión (app-tree-hashes.json): van dentro del payload, junto al manifiesto.
function Get-AppTreeExpectedHash {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $name = [string](Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'app').treeHashes
  if ($name -eq '') { $name = 'app-tree-hashes.json' }
  foreach ($candidate in @([System.IO.Path]::Combine($Ctx.RunRoot, $name), [System.IO.Path]::Combine($Ctx.SourceDir, 'artefactos', $name))) {
    if ([System.IO.File]::Exists($candidate)) { return (Read-HashList -Path $candidate) }
  }
  throw "No se encuentra la lista de hashes del código ($name)."
}

function Get-AppPackageVersion {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$AppDir)
  $pkg = [System.IO.Path]::Combine($AppDir, 'package.json')
  if (-not [System.IO.File]::Exists($pkg)) { return $null }
  try { [string]([System.IO.File]::ReadAllText($pkg, [System.Text.Encoding]::UTF8) | ConvertFrom-Json).version } catch { $null }
}

# Archivos que tienen que existir para que el código sirva.
function Get-AppRequiredFile {
  [CmdletBinding()]
  param()
  @('apps\api\dist\server.mjs', 'apps\web\dist\index.html', 'apps\api\src\generated\client.ts', 'apps\api\prisma.config.ts', '.env.example')
}

function Get-NodeAppStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'node.install' -Title 'Node 24' -Guide '03, paso 1' -Group 3 -Requires @('postgres.restart') `
    -Test {
      param($Ctx)
      $found = Get-NodeVersionFromExe -Path (Get-NodeExePath)
      if ($null -eq $found) {
        # Node en otro lugar con otra versión mayor: se frena (P-9).
        $cmd = Microsoft.PowerShell.Core\Get-Command -Name 'node' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) {
          $other = Get-NodeVersionFromExe -Path $cmd.Source
          if ($null -ne $other -and $other.Major -ne 24) { return (New-TestResult -Status Blocked -Reason "Hay Node $($other.Major) instalado en $($cmd.Source). El instalador solo trabaja con Node 24 y no toca otras versiones (P-9). Avisá al desarrollador.") }
        }
        return (New-TestResult -Status NotDone)
      }
      if ($found.Major -ne 24) { return (New-TestResult -Status Blocked -Reason "Hay Node $($found.Major) instalado. El instalador solo trabaja con Node 24 y no toca otras versiones (P-9). Avisá al desarrollador.") }
      if (-not (Test-NodeVersionAcceptable -Version $found)) { return (New-TestResult -Status Blocked -Reason "Node $($found.Major).$($found.Minor).$($found.Patch) es menor que 24.11.0 (lo exige el proyecto). Avisá al desarrollador.") }
      New-TestResult -Status Done
    } `
    -Apply {
      param($Ctx)
      $msi = Get-Artifact -Entry (Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'node') -SourceDir $Ctx.SourceDir -StagingDir $Ctx.Paths.Staging
      $log = [System.IO.Path]::Combine($Ctx.Paths.Logs, 'node-msi.log')
      $msiexec = [System.IO.Path]::Combine($env:SystemRoot, 'System32\msiexec.exe')
      $r = Invoke-SetupNative -FilePath $msiexec -ArgumentList @('/i', $msi, '/qn', '/norestart', '/l*v', $log)
      # 3010 = instaló bien y pide reiniciar Windows.
      if ($r.ExitCode -notin @(0, 3010)) { throw "El instalador de Node terminó con código $($r.ExitCode). Mirá $log." }
    } `
    -Verify {
      param($Ctx)
      $v = Get-NodeVersionFromExe -Path (Get-NodeExePath)
      if (-not (Test-NodeVersionAcceptable -Version $v)) { return (New-CheckResult -Ok $false -Message 'node -v no da v24.x (24.11.0 o más).') }
      $npm = Invoke-SetupNative -FilePath (Get-NpmCmdPath) -ArgumentList @('-v') -Environment @{ PATH = "$script:NodeDir;$env:PATH" }
      $nv = ConvertFrom-NodeVersion -Text ($npm.Output.Trim() + '.0')
      if ($npm.ExitCode -ne 0 -or $null -eq $nv -or $nv.Major -lt 11) { return (New-CheckResult -Ok $false -Message "npm -v tiene que dar 11 o más (da '$($npm.Output.Trim())').") }
      New-CheckResult -Ok $true -Message "Node v$($v.Major).$($v.Minor).$($v.Patch), npm $($npm.Output.Trim())."
    }

  New-SetupStep -Id 'app.package' -Title 'El código del sistema (paquete verificado)' -Guide '03, pasos 2 y 3' -Group 3 -Requires @('node.install') `
    -Test {
      param($Ctx)
      $entry = Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'app'
      $app = $Ctx.Paths.App
      if (-not [System.IO.Directory]::Exists($app)) { return (New-TestResult -Status NotDone) }
      $found = Get-AppPackageVersion -AppDir $app
      if ($found -and $found -ne [string]$entry.version) {
        $why = if ([bool](Get-StateChoice -State $Ctx.State -Name 'installCompleted' -Default $false)) {
          "El sistema ya está instalado (versión $found). Actualizar todavía no está disponible en el instalador: seguí la guía 09."
        } else {
          "C:\kiosco\app tiene la versión $found y este instalador es de la $($entry.version). El instalador no mezcla versiones: seguí la guía 09 o avisá al desarrollador."
        }
        return (New-TestResult -Status Blocked -Reason $why)
      }
      $cmp = Test-AppTree -AppDir $app -Expected (Get-AppTreeExpectedHash -Ctx $Ctx)
      if ($cmp.Match) { return (New-TestResult -Status Done) }
      New-TestResult -Status NotDone
    } `
    -Apply {
      param($Ctx)
      $entry = Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'app'
      $expected = Get-AppTreeExpectedHash -Ctx $Ctx
      $zip = Get-Artifact -Entry $entry -SourceDir $Ctx.SourceDir -StagingDir $Ctx.Paths.Staging
      # Lo que había en app\ no coincide con el paquete: se aparta (solo administradores) y se extrae de nuevo.
      if ([System.IO.Directory]::Exists($Ctx.Paths.App)) { [void](Move-ToUntrusted -Path $Ctx.Paths.App) }
      if ([System.IO.Directory]::Exists($Ctx.Paths.AppNew)) {
        [void](Get-TreeHash -Root $Ctx.Paths.AppNew)
        Microsoft.PowerShell.Management\Remove-Item -LiteralPath $Ctx.Paths.AppNew -Recurse -Force
      }
      [void][System.IO.Directory]::CreateDirectory($Ctx.Paths.AppNew)
      Set-FolderAcl -Path $Ctx.Paths.AppNew -Rule (Get-InstallerFolderRule)
      Expand-ZipArchive -ZipPath $zip -Destination $Ctx.Paths.AppNew
      $cmp = Test-AppTree -AppDir $Ctx.Paths.AppNew -Expected $expected
      if (-not $cmp.Match) { throw "El código extraído no coincide con la lista de hashes del paquete ($(Format-HashDifference $cmp)). No se instala." }
      [System.IO.Directory]::Move($Ctx.Paths.AppNew, $Ctx.Paths.App)
    } `
    -Verify {
      param($Ctx)
      $entry = Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'app'
      $cmp = Test-AppTree -AppDir $Ctx.Paths.App -Expected (Get-AppTreeExpectedHash -Ctx $Ctx)
      if (-not $cmp.Match) { return (New-CheckResult -Ok $false -Message "El árbol de C:\kiosco\app no coincide con el paquete ($(Format-HashDifference $cmp)).") }
      foreach ($f in (Get-AppRequiredFile)) {
        if (-not [System.IO.File]::Exists([System.IO.Path]::Combine($Ctx.Paths.App, $f))) { return (New-CheckResult -Ok $false -Message "Falta $f en C:\kiosco\app.") }
      }
      $ver = Get-AppPackageVersion -AppDir $Ctx.Paths.App
      if ($ver -ne [string]$entry.version) { return (New-CheckResult -Ok $false -Message "La versión del código es '$ver' y la del instalador es '$($entry.version)'.") }
      $Ctx.State.appVersion = $ver
      New-CheckResult -Ok $true -Message "Código v$ver verificado (hash de cada archivo)."
    }
}
