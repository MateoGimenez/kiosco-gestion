# Grupo 7: guía 07, clave de las copias (ADR 009 6.6), con el dueño presente. La clave PRIVADA de age se escribe directo en el
# pendrive (age-keygen -o) y el instalador no la lee nunca (S6): jamás toca el disco C:.

$script:KeyFileName = 'clave-copias-kiosco.txt'

function Get-KeyFilePath {
  [CmdletBinding()]
  [OutputType([string])]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $l = [string](Get-StateChoice -State $Ctx.State -Name 'backup.keyDrive' -Default '')
  if ($l -eq '') { return '' }
  "${l}:\$($script:KeyFileName)"
}

# Unidad extraíble elegida: existe, es extraíble, no es la del sistema y (si se guardó) tiene el mismo número de serie.
function Test-KeyDriveUsable {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $l = [string](Get-StateChoice -State $Ctx.State -Name 'backup.keyDrive' -Default '')
  if ($l -eq '') { return 'No se eligió el pendrive de la clave.' }
  if ($l.ToUpperInvariant() -eq ([string]$env:SystemDrive).TrimEnd(':').ToUpperInvariant()) { return 'La clave no puede ir en el disco del sistema (C:).' }
  $d = @(Get-SetupRemovableDrive | Where-Object { $_.Letter -eq $l }) | Select-Object -First 1
  if ($null -eq $d) { return "La unidad ${l}: no está conectada o no es un pendrive (extraíble)." }
  $serial = [string](Get-StateChoice -State $Ctx.State -Name 'backup.keyDriveSerial' -Default '')
  if ($serial -ne '' -and $d.Serial -ne '' -and $serial -ne $d.Serial) { return "La unidad ${l}: no es el pendrive de la clave que se eligió antes (otro número de serie)." }
  ''
}

function Get-BackupStep {
  [CmdletBinding()]
  param()
  

  New-SetupStep -Id 'backup.keydrive' -Title 'Pendrive de la clave del dueño' -Guide '07, paso 1' -Group 7 -Requires @('network.envhosts') `
    -Test { param($Ctx) New-TestResult -Status $(if ([string](Get-StateChoice -State $Ctx.State -Name 'backup.keyDrive' -Default '') -ne '' -and (Test-KeyDriveUsable -Ctx $Ctx) -eq '') { 'Done' } else { 'NotDone' }) } `
    -Apply {
      param($Ctx)
      $extra = ''
      if ([System.IO.File]::Exists($Ctx.Paths.EnvFile)) {
        $extra = [string](Get-EnvTextValue -Text ([System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)) -Name 'BACKUP_EXTRA_DIR')
      }
      $drives = @(Get-SetupRemovableDrive | Where-Object { $_.Letter.ToUpperInvariant() -ne ([string]$env:SystemDrive).TrimEnd(':').ToUpperInvariant() -and ($extra -eq '' -or -not $extra.StartsWith("$($_.Letter):", [StringComparison]::OrdinalIgnoreCase)) })
      if ($drives.Count -eq 0) { throw 'No hay ningún pendrive conectado. Conectá el pendrive del dueño (el de la clave) y volvé a correr el instalador.' }
      $choices = @($drives | ForEach-Object { @{ Value = $_.Letter; Label = "$($_.Letter): $($_.Label) ($($_.SizeGB) GB)" } })
      $letter = Read-SetupChoice -Key 'backup.keydrive' -Prompt 'Elegí el pendrive de la clave del dueño (el que se guarda fuera de la PC)' -Choices $choices
      $d = @($drives | Where-Object { $_.Letter -eq $letter })[0]
      if ([System.IO.File]::Exists("${letter}:\$($script:KeyFileName)")) {
        if (-not (Confirm-SetupAction -Key 'backup.keydrive.reuse' -Prompt "Ese pendrive ya tiene $($script:KeyFileName). ¿Es la clave que se tiene que usar? (nunca se pisa)")) { throw 'Cambiá de pendrive o renombrá el archivo y volvé a correr el instalador.' }
      }
      Set-StateChoice -State $Ctx.State -Name 'backup.keyDrive' -Value $letter
      Set-StateChoice -State $Ctx.State -Name 'backup.keyDriveSerial' -Value $d.Serial
    } `
    -Verify {
      param($Ctx)
      $why = Test-KeyDriveUsable -Ctx $Ctx
      if ($why -ne '') { return (New-CheckResult -Ok $false -Message $why) }
      New-CheckResult -Ok $true -Message "Pendrive de la clave: $(Get-StateChoice -State $Ctx.State -Name 'backup.keyDrive'):"
    }

  New-SetupStep -Id 'backup.keygen' -Title 'Crear la clave de las copias (en el pendrive)' -Guide '07, paso 1' -Group 7 -Requires @('backup.keydrive') `
    -Test { param($Ctx) New-TestResult -Status $(if ([System.IO.File]::Exists((Get-KeyFilePath -Ctx $Ctx))) { 'Done' } else { 'NotDone' }) } `
    -Apply {
      param($Ctx)
      $keygen = [System.IO.Path]::Combine($Ctx.Paths.ToolsAge, 'age-keygen.exe')
      # La privada se escribe directo en el pendrive; la salida (clave pública entera) no va al registro.
      $r = Invoke-SetupNative -FilePath $keygen -ArgumentList @('-pq', '-o', (Get-KeyFilePath -Ctx $Ctx)) -NoLogOutput
      if ($r.ExitCode -ne 0) { throw "age-keygen terminó con código $($r.ExitCode)." }
    } `
    -Verify {
      param($Ctx)
      $path = Get-KeyFilePath -Ctx $Ctx
      if (-not [System.IO.File]::Exists($path)) { return (New-CheckResult -Ok $false -Message "No existe $path.") }
      $keygen = [System.IO.Path]::Combine($Ctx.Paths.ToolsAge, 'age-keygen.exe')
      $r = Invoke-SetupNative -FilePath $keygen -ArgumentList @('-y', $path) -NoLogOutput
      if ($r.ExitCode -ne 0 -or -not $r.Output.Trim().StartsWith('age1pq1')) { return (New-CheckResult -Ok $false -Message 'age-keygen -y no devolvió una clave age1pq1...: el archivo del pendrive no sirve.') }
      New-CheckResult -Ok $true -Message 'La clave está en el pendrive y devuelve una pública age1pq1.'
    }

  New-SetupStep -Id 'backup.setkey' -Title 'Poner la clave pública en el sistema' -Guide '07, paso 2' -Group 7 -Requires @('backup.keygen') `
    -Test {
      param($Ctx)
      $v = Get-EnvTextValue -Text ([System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)) -Name 'BACKUP_AGE_RECIPIENT'
      New-TestResult -Status $(if ($v -and $v.StartsWith('age1pq1') -and $v.Length -eq 1959) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      [void](Invoke-SetupScript -ScriptPath (Get-DeployPath -Ctx $Ctx -Relative 'set-backup-key.ps1') -ScriptArgument @('-KeyFile', (Get-KeyFilePath -Ctx $Ctx)) -NoLogOutput)
      Restart-SetupService -Name 'kiosco-api'
      $v = Get-EnvTextValue -Text ([System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)) -Name 'BACKUP_AGE_RECIPIENT'
      if ($v) { Write-SetupHost -Text "Anotá para la hoja del dueño los ÚLTIMOS 8 caracteres de la clave pública: $($v.Substring($v.Length - 8))" -Color 'Cyan' }
    } `
    -Verify {
      param($Ctx)
      $v = Get-EnvTextValue -Text ([System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)) -Name 'BACKUP_AGE_RECIPIENT'
      if (-not $v -or -not $v.StartsWith('age1pq1') -or $v.Length -ne 1959) { return (New-CheckResult -Ok $false -Message 'BACKUP_AGE_RECIPIENT tiene que empezar con age1pq1 y tener 1.959 caracteres.') }
      if (-not (Wait-SetupHealth -Url $script:HealthUrl -TimeoutSeconds 60)) { return (New-CheckResult -Ok $false -Message 'La API no responde después de poner la clave pública.') }
      New-CheckResult -Ok $true -Message 'Clave pública puesta y API en ok.'
    }

  New-SetupStep -Id 'backup.extradir' -Title 'Segunda copia en otro pendrive (opcional)' -Guide '07, paso 5' -Group 7 -Requires @('backup.setkey') `
    -Test {
      param($Ctx)
      if ([string](Get-StateChoice -State $Ctx.State -Name 'backup.extra' -Default '') -eq 'none') { return (New-TestResult -Status Skipped -Reason 'Sin segunda copia por ahora.') }
      $v = Get-EnvTextValue -Text ([System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)) -Name 'BACKUP_EXTRA_DIR'
      New-TestResult -Status $(if ($v) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      if (-not (Confirm-SetupAction -Key 'backup.extra.want' -Prompt '¿El cliente quiere una segunda copia en otro pendrive (distinto del de la clave)?')) { Set-StateChoice -State $Ctx.State -Name 'backup.extra' -Value 'none'; return }
      $keyL = [string](Get-StateChoice -State $Ctx.State -Name 'backup.keyDrive')
      $drives = @(Get-SetupRemovableDrive | Where-Object { $_.Letter -ne $keyL })
      if ($drives.Count -eq 0) { throw 'No hay otro pendrive conectado (distinto del de la clave). Conectalo o elegí no hacer la segunda copia.' }
      $letter = Read-SetupChoice -Key 'backup.extradir' -Prompt 'Pendrive de la segunda copia' -Choices @($drives | ForEach-Object { @{ Value = $_.Letter; Label = "$($_.Letter): $($_.Label)" } })
      $dir = "${letter}:\KioscoCopias"
      [void][System.IO.Directory]::CreateDirectory($dir)
      $text = [System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)
      [System.IO.File]::WriteAllText($Ctx.Paths.EnvFile, (Set-EnvText -Text $text -Value @{ BACKUP_EXTRA_DIR = $dir }), (New-Object System.Text.UTF8Encoding($false)))
      Restart-SetupService -Name 'kiosco-api'
    } `
    -Verify {
      param($Ctx)
      $v = Get-EnvTextValue -Text ([System.IO.File]::ReadAllText($Ctx.Paths.EnvFile, [System.Text.Encoding]::UTF8)) -Name 'BACKUP_EXTRA_DIR'
      if (-not $v -or -not [System.IO.Directory]::Exists($v)) { return (New-CheckResult -Ok $false -Message 'BACKUP_EXTRA_DIR no existe o está vacía.') }
      New-CheckResult -Ok $true -Message 'Segunda copia configurada.'
    }

  New-SetupStep -Id 'backup.test0' -Title 'Prueba 0: copia y restauración de prueba' -Guide '07, paso 6' -Group 7 -Requires @('backup.extradir') -Secrets @('kiosco_owner') `
    -Manual 'Copia 2 de la clave (papel o segundo pendrive) y prueba 0 con la copia 2.' `
    -Test { param($Ctx) New-TestResult -Status $(if ([bool](Get-StateChoice -State $Ctx.State -Name 'backup.test0' -Default $false)) { 'Done' } else { 'NotDone' }) } `
    -Apply {
      param($Ctx)
      $r = Invoke-AppNpm -Ctx $Ctx -Script 'backup:now'
      if ($r.ExitCode -ne 0) { throw "backup:now terminó con código $($r.ExitCode). $($r.Output.Trim())" }
      $owner = Get-OwnerSecret -Ctx $Ctx
      $plain = ConvertFrom-SecureStringPlain -Secure $owner
      try {
        # La clave de kiosco_owner va por entrada estándar (7.2).
        $r2 = Invoke-AppNpm -Ctx $Ctx -Script 'backup:test-restore' -ScriptArgument @('--key', (Get-KeyFilePath -Ctx $Ctx)) -StdIn "$plain`n" -SecretValue @($plain)
        if ($r2.ExitCode -ne 0 -or $r2.Output -notmatch 'Prueba OK') { throw "La prueba de restauración no dio 'Prueba OK' (código $($r2.ExitCode))." }
      } finally { $plain = $null }
      Set-StateChoice -State $Ctx.State -Name 'backup.test0' -Value $true
    } `
    -Verify {
      param($Ctx)
      $bases = [System.IO.Path]::Combine($Ctx.Paths.Copies, 'bases')
      $n = if ([System.IO.Directory]::Exists($bases)) { @([System.IO.Directory]::GetFiles($bases, '*.dump.age')).Count } else { 0 }
      if ($n -lt 1) { return (New-CheckResult -Ok $false -Message 'No hay ninguna copia .dump.age en C:\KioscoCopias\bases.') }
      New-CheckResult -Ok $true -Message "Prueba OK; $n copia(s) cifradas en bases."
    }

  New-SetupStep -Id 'backup.test0paper' -Title 'Prueba 0 con la copia 2 (papel), si se hace ahora' -Guide '07, paso 6' -Group 7 -Requires @('backup.test0') `
    -Test {
      param($Ctx)
      if ([string](Get-StateChoice -State $Ctx.State -Name 'backup.paper' -Default '') -eq 'later') { return (New-TestResult -Status Skipped -Reason 'Queda en la lista de control a mano.') }
      New-TestResult -Status $(if ([bool](Get-StateChoice -State $Ctx.State -Name 'backup.paperDone' -Default $false)) { 'Done' } else { 'NotDone' })
    } `
    -Apply {
      param($Ctx)
      if (-not (Confirm-SetupAction -Key 'backup.paper.now' -Prompt '¿Probás ya la copia 2 de la clave (en papel)? La tipea quien la tiene, directo en el comando; el instalador no la ve')) {
        Set-StateChoice -State $Ctx.State -Name 'backup.paper' -Value 'later'; return
      }
      $code = Invoke-SetupInteractive -FilePath (Get-NpmCmdPath) -WorkingDirectory $Ctx.Paths.App -Environment @{ PATH = "$script:NodeDir;$env:PATH" } `
        -ArgumentList @('run', 'backup:test-restore', '--ignore-scripts', '--', '--key-prompt')
      if ($code -ne 0) { throw "La prueba con la copia 2 terminó con código $code." }
      Set-StateChoice -State $Ctx.State -Name 'backup.paperDone' -Value $true
    } `
    -Verify { param($Ctx) New-CheckResult -Ok $true -Message 'Prueba con la copia 2 hecha.' }
}
