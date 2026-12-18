# Controles previos (ADR 009 6.3) y preparación de C:\kiosco (5.1.2). La lógica vive acá; los pasos (Steps\00-Preflight.ps1)
# solo la conectan al motor. Los controles leen datos con los envoltorios de Sys.ps1 para poder probarse con simulaciones.

function New-CheckResult {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][bool]$Ok, [string]$Message = '', [string[]]$Note = @())
  [pscustomobject]@{ Ok = $Ok; Message = $Message; Note = @($Note) }
}

function Get-SetupPaths {
  [CmdletBinding()]
  param([string]$Root = 'C:\kiosco', [string]$CopiesDir = 'C:\KioscoCopias')
  $c = { param($a, $b) [System.IO.Path]::Combine($a, $b) }
  $installer = & $c $Root 'installer'
  $app = & $c $Root 'app'
  $data = & $c $Root 'data'
  $tools = & $c $Root 'tools'
  [pscustomobject]@{
    Root = $Root; Installer = $installer; Run = (& $c $installer 'run'); Staging = (& $c $installer 'staging')
    Backup = (& $c $installer 'backup'); Logs = (& $c $installer 'logs'); StateFile = (& $c $installer 'state.json')
    App = $app; AppNew = (& $c $Root 'app.nuevo'); EnvFile = (& $c $app '.env')
    Data = $data; DataLogs = (& $c $data 'logs'); Tools = $tools; ToolsWinSw = (& $c $tools 'winsw'); ToolsAge = (& $c $tools 'age')
    Copies = $CopiesDir
  }
}

# --- Controles que no dependen de C:\kiosco -----------------------------------------------------------------------------

function Test-PreflightAdmin {
  [CmdletBinding()]
  param()
  $os = Get-SetupOsInfo
  if (-not (Test-SetupIsAdministrator)) { return (New-CheckResult $false 'El instalador tiene que correr como administrador. Cerralo y volvé a abrirlo con "Ejecutar como administrador".') }
  if (-not $os.Is64BitOs) { return (New-CheckResult $false 'Hace falta Windows de 64 bits.') }
  if (-not $os.Is64BitProcess) { return (New-CheckResult $false 'El instalador tiene que correr en PowerShell de 64 bits (el de 32 bits no tiene el módulo de usuarios locales).') }
  if ($os.MajorVersion -lt 10) { return (New-CheckResult $false 'Hace falta Windows 10 u 11.') }
  New-CheckResult $true "Administrador, Windows $($os.MajorVersion) de 64 bits."
}

# A3: Smart App Control (VerifiedAndReputablePolicyState: 0 apagado, 1 activado, 2 evaluación) y modo de lenguaje.
function Test-PreflightSac {
  [CmdletBinding()]
  param()
  $sac = Get-SetupRegistryValue -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name 'VerifiedAndReputablePolicyState'
  if ($null -ne $sac -and [int]$sac -in @(1, 2)) {
    $estado = if ([int]$sac -eq 1) { 'activado' } else { 'en evaluación (Windows puede pasarlo a activado solo)' }
    return (New-CheckResult $false ("Smart App Control está $estado. Con Smart App Control, WinSW y age (que no están firmados) pueden quedar bloqueados y el servicio o las copias dejarían de andar. " +
        'Apagarlo afecta a toda la PC y lo decide el dueño del kiosco (Seguridad de Windows > Control de aplicaciones y del navegador > Smart App Control). Si lo apaga, no lo vuelva a prender. Detalle: guía "Antes de correr el instalador".'))
  }
  $mode = Get-SetupLanguageMode
  if ($mode -ne 'FullLanguage') {
    return (New-CheckResult $false "PowerShell está en modo de lenguaje restringido ($mode): hay una política de control de aplicaciones (WDAC o AppLocker) en la PC. El instalador no intenta esquivarla. Avisá al desarrollador.")
  }
  New-CheckResult $true 'Smart App Control apagado y PowerShell en lenguaje completo.'
}

# Transcripción y registro de módulos apagados (frena); registro de bloques de script (solo se anota).
function Test-PreflightLogging {
  [CmdletBinding()]
  param()
  $base = 'SOFTWARE\Policies\Microsoft\Windows\PowerShell'
  $blockers = New-Object System.Collections.Generic.List[string]
  $notes = New-Object System.Collections.Generic.List[string]
  foreach ($hive in @('HKLM:', 'HKCU:')) {
    $t = Get-SetupRegistryValue -Path "$hive\$base\Transcription" -Name 'EnableTranscripting'
    if ($null -ne $t -and [int]$t -eq 1) { $blockers.Add("la transcripción de PowerShell está prendida ($hive\$base\Transcription, EnableTranscripting)") }
    $m = Get-SetupRegistryValue -Path "$hive\$base\ModuleLogging" -Name 'EnableModuleLogging'
    if ($null -ne $m -and [int]$m -eq 1) { $blockers.Add("el registro de módulos de PowerShell está prendido ($hive\$base\ModuleLogging, EnableModuleLogging)") }
    $s = Get-SetupRegistryValue -Path "$hive\$base\ScriptBlockLogging" -Name 'EnableScriptBlockLogging'
    if ($null -ne $s -and [int]$s -eq 1) { $notes.Add("Registro de bloques de script prendido en $hive (se anota: el código del instalador no lleva claves).") }
    $i = Get-SetupRegistryValue -Path "$hive\$base\ScriptBlockLogging" -Name 'EnableScriptBlockInvocationLogging'
    if ($null -ne $i -and [int]$i -eq 1) { $notes.Add("Registro de invocación de bloques de script prendido en $hive.") }
  }
  if ($blockers.Count -gt 0) {
    return (New-CheckResult $false ("No se puede seguir: $($blockers -join '; '). Esos registros podrían guardar claves en el disco. " +
        "Apagalo (por ejemplo: Set-ItemProperty -Path 'HKLM:\$base\Transcription' -Name EnableTranscripting -Value 0) y volvé a correr el instalador.") -Note $notes.ToArray())
  }
  New-CheckResult $true 'Transcripción y registro de módulos apagados.' -Note $notes.ToArray()
}

# B1: volcados de memoria de Windows. Solo avisa; devuelve la carpeta (si se sabe) para que verify.nosecrets la revise.
function Test-PreflightWer {
  [CmdletBinding()]
  param()
  $key = 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps'
  $subs = @(Get-SetupRegistrySubKeyName -Path $key)
  $folder = Get-SetupRegistryValue -Path $key -Name 'DumpFolder'
  $configured = ($subs.Count -gt 0) -or ($null -ne $folder)
  foreach ($s in $subs) { if ($null -eq $folder) { $folder = Get-SetupRegistryValue -Path "$key\$s" -Name 'DumpFolder' } }
  if ($configured) {
    $where = if ($folder) { [string]$folder } else { '(carpeta por defecto)' }
    return [pscustomobject]@{ Ok = $true; Configured = $true; Folder = $where; Message = "Los volcados de memoria de Windows están configurados ($where): un programa que se caiga con una clave en memoria dejaría un archivo con esa clave. Se revisa al final." }
  }
  [pscustomobject]@{ Ok = $true; Configured = $false; Folder = ''; Message = 'Sin volcados de memoria configurados.' }
}

# Reinicio pendiente de Windows Update o de componentes.
function Test-PreflightRebootPending {
  [CmdletBinding()]
  [OutputType([bool])]
  param()
  $wu = @(Get-SetupRegistrySubKeyName -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update')
  $cbs = @(Get-SetupRegistrySubKeyName -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing')
  ($wu -contains 'RebootRequired') -or ($cbs -contains 'RebootPending')
}

# --- C:\kiosco -------------------------------------------------------------------------------------------------------

# Puntos de reanálisis (junctions, enlaces simbólicos, puntos de montaje) en un árbol. No se baja por ellos.
function Find-ReparsePoint {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Root)
  $found = New-Object System.Collections.Generic.List[string]
  $stack = New-Object 'System.Collections.Generic.Stack[string]'
  $stack.Push($Root.TrimEnd('\'))
  while ($stack.Count -gt 0) {
    $dir = $stack.Pop()
    foreach ($entry in [System.IO.Directory]::GetFileSystemEntries($dir)) {
      $attr = [System.IO.File]::GetAttributes($entry)
      if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { $found.Add($entry); continue }
      if (($attr -band [System.IO.FileAttributes]::Directory) -ne 0) { $stack.Push($entry) }
    }
  }
  $found.ToArray()
}

function Get-InstallerFolderRule {
  [CmdletBinding()]
  param()
  @((New-AclRule -Identity 'S-1-5-32-544' -Rights FullControl), (New-AclRule -Identity 'S-1-5-18' -Rights FullControl))
}

# ¿C:\kiosco\installer es nuestra? state.json con nuestro formato y la ACL exactamente la esperada, con dueño Administradores.
function Test-KioskRootIsOurs {
  [CmdletBinding()]
  [OutputType([bool])]
  param([Parameter(Mandatory = $true)]$Paths)
  try {
    if (-not [System.IO.Directory]::Exists($Paths.Installer)) { return $false }
    Assert-NotReparsePoint -Path $Paths.Installer
    $st = Read-SetupState -Path $Paths.StateFile
    if ($null -eq $st) { return $false }
    Assert-AclMatches -Path $Paths.Installer -Rule (Get-InstallerFolderRule) -OwnerSid (ConvertTo-SidObject -Identity 'S-1-5-32-544')
    $true
  } catch {
    Write-SetupLog -Message "C:\kiosco\installer no es nuestra: $($_.Exception.Message)" -Level WARN
    $false
  }
}

# Prepara C:\kiosco y C:\kiosco\installer con ACL armadas desde cero. Devuelve @{ Ours; Untrusted }.
#  - sin C:\kiosco: se crea;
#  - con C:\kiosco y state.json nuestro: se reutiliza;
#  - con C:\kiosco SIN state.json nuestro: todo es NO confiable (A2): enlaces -> frena; instalación en uso -> frena; si no, se toma
#    la propiedad, se arma la ACL de la raíz desde cero y se restablece la de todo lo de abajo.
function Initialize-KioskRoot {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$Paths)
  $adminSid = 'S-1-5-32-544'
  $rootRules = Get-InstallerFolderRule
  $existed = [System.IO.Directory]::Exists($Paths.Root)
  $ours = $false
  $untrusted = $false

  if ($existed) {
    Assert-NotReparsePoint -Path $Paths.Root
    $links = @(Find-ReparsePoint -Root $Paths.Root)
    if ($links.Count -gt 0) {
      throw ("En C:\kiosco hay enlaces (junctions o enlaces simbólicos): $($links -join ', '). El instalador no los sigue ni los borra: " +
        'resolvelo a mano (borrá el enlace, no su destino) o avisá al desarrollador.')
    }
    $ours = Test-KioskRootIsOurs -Paths $Paths
    if (-not $ours) {
      $untrusted = $true
      if ($null -ne (Get-SetupService -Name 'kiosco-api')) {
        throw 'C:\kiosco ya existe y el servicio kiosco-api ya está instalado: parece una instalación hecha a mano y en uso. El instalador no la mezcla con una suya. Seguí la guía 09 (actualizar) o avisá al desarrollador.'
      }
      Write-SetupLog -Message 'C:\kiosco existía sin un state.json nuestro: todo su contenido se trata como NO confiable (se toman la propiedad y los permisos).' -Level WARN
      # Propiedad para Administradores en todo el árbol (sin enlaces, ya comprobado) y herencia limpia desde la raíz.
      $icacls = [System.IO.Path]::Combine($env:SystemRoot, 'System32\icacls.exe')
      [void](Invoke-SetupNative -FilePath $icacls -ArgumentList @($Paths.Root, '/setowner', "*$adminSid", '/T', '/C', '/Q') -ThrowOnError)
      Set-FolderAcl -Path $Paths.Root -Rule $rootRules
      [void](Invoke-SetupNative -FilePath $icacls -ArgumentList @($Paths.Root, '/reset', '/T', '/C', '/Q') -ThrowOnError)
    }
  } else {
    [void][System.IO.Directory]::CreateDirectory($Paths.Root)
  }
  Set-FolderAcl -Path $Paths.Root -Rule $rootRules

  foreach ($dir in @($Paths.Installer, $Paths.Run, $Paths.Staging, $Paths.Backup, $Paths.Logs)) {
    [void][System.IO.Directory]::CreateDirectory($dir)
    Set-FolderAcl -Path $dir -Rule $rootRules
  }
  # Carpeta de registros del servicio (la deja con sus permisos apply-permissions.ps1).
  [void][System.IO.Directory]::CreateDirectory($Paths.Data)
  [void][System.IO.Directory]::CreateDirectory($Paths.DataLogs)
  @{ Ours = $ours; Untrusted = $untrusted }
}

# Aparta una carpeta no confiable a <carpeta>.no-confiable-AAAAMMDD-HHMMSS (solo administradores). No borra nada.
function Move-ToUntrusted {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][string]$Path, [DateTime]$Now = (Get-SetupNow))
  $dest = '{0}.no-confiable-{1:yyyyMMdd-HHmmss}' -f $Path, $Now
  [System.IO.Directory]::Move($Path, $dest)
  Write-SetupLog -Message "Se apartó $Path como $dest (no se usa)." -Level WARN
  $dest
}
