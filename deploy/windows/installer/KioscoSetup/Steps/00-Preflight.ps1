# Grupo 0: controles previos (ADR 009 6.3). Los pasos 'bootstrap' corren desde la carpeta temporal; después Start-KioscoSetup.ps1
# recarga el motor desde C:\kiosco\installer\run\ (copia verificada) y sigue con los pasos 'main'.

function ConvertTo-StepCheck {
  param($Check)
  New-CheckResult -Ok $Check.Ok -Message $Check.Message
}

function Get-PreflightStep {
  [CmdletBinding()]
  param()

  New-SetupStep -Id 'preflight.admin' -Title 'Administrador, Windows de 64 bits' -Guide '01' -Group 0 -Phase bootstrap `
    -Test { param($Ctx) New-TestResult -Status Done } `
    -Verify { param($Ctx) ConvertTo-StepCheck (Test-PreflightAdmin) }

  New-SetupStep -Id 'preflight.sac' -Title 'Smart App Control y modo de lenguaje' -Guide '"Antes de correr el instalador"' -Group 0 -Phase bootstrap -Requires @('preflight.admin') `
    -Test { param($Ctx) New-TestResult -Status Done } `
    -Verify { param($Ctx) ConvertTo-StepCheck (Test-PreflightSac) }

  New-SetupStep -Id 'preflight.logging' -Title 'Registro de PowerShell apagado' -Guide '"Antes de correr el instalador"' -Group 0 -Phase bootstrap -Requires @('preflight.sac') `
    -Test { param($Ctx) New-TestResult -Status Done } `
    -Verify {
      param($Ctx)
      $r = Test-PreflightLogging
      foreach ($n in $r.Note) { Write-SetupLog -Message $n -Level WARN }
      ConvertTo-StepCheck $r
    }

  New-SetupStep -Id 'preflight.wer' -Title 'Volcados de memoria de Windows' -Guide '"Antes de correr el instalador"' -Group 0 -Phase bootstrap -Requires @('preflight.logging') `
    -Test { param($Ctx) New-TestResult -Status Done } `
    -Verify {
      param($Ctx)
      $r = Test-PreflightWer
      Set-StateChoice -State $Ctx.State -Name 'wer.folder' -Value $r.Folder
      if ($r.Configured) { Write-SetupMessage -Kind Warn -Text $r.Message }
      New-CheckResult -Ok $true -Message $r.Message
    }

  # Crea o toma C:\kiosco, abre el registro y carga (o crea) el estado. Siempre se aplica: es idempotente.
  New-SetupStep -Id 'preflight.root' -Title 'Carpeta C:\kiosco y registro' -Guide '"Antes de correr el instalador"' -Group 0 -Phase bootstrap -Requires @('preflight.wer') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Apply {
      param($Ctx)
      $result = Initialize-KioskRoot -Paths $Ctx.Paths
      $previous = $Ctx.State
      $loaded = if ($result.Ours) { Read-SetupState -Path $Ctx.Paths.StateFile } else { $null }
      if ($null -ne $loaded) {
        # Los resultados de los controles de esta corrida se suman al estado que ya había.
        foreach ($k in $previous.steps.Keys) { $loaded.steps[$k] = $previous.steps[$k] }
        foreach ($k in $previous.choices.Keys) { if (-not $loaded.choices.ContainsKey($k)) { $loaded.choices[$k] = $previous.choices[$k] } }
        $Ctx.State = $loaded
      }
      $Ctx.State.installerVersion = $Ctx.Version
      Set-StateChoice -State $Ctx.State -Name 'rootUntrusted' -Value ([bool]$result.Untrusted -or [bool](Get-StateChoice -State $Ctx.State -Name 'rootUntrusted' -Default $false))
      $Ctx.StateEnabled = $true
      if ($null -eq (Get-SetupLogPath)) { $Ctx.LogPath = Open-SetupLog -LogsDir $Ctx.Paths.Logs }
      Save-SetupStateIfEnabled -Ctx $Ctx
    } `
    -Verify {
      param($Ctx)
      if (-not (Test-KioskRootIsOurs -Paths $Ctx.Paths)) { return (New-CheckResult -Ok $false -Message 'C:\kiosco\installer no quedó con los permisos esperados.') }
      New-CheckResult -Ok $true -Message 'C:\kiosco listo, solo Administradores y SYSTEM.'
    }

  # M4: copia todo el payload a run\ y verifica cada archivo de la COPIA contra payload-hashes.json (en memoria).
  New-SetupStep -Id 'preflight.copyrun' -Title 'Copia verificada del instalador (run\)' -Guide '"Antes de correr el instalador"' -Group 0 -Phase bootstrap -Requires @('preflight.root') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Apply {
      param($Ctx)
      if ($Ctx.PayloadHashes.Count -eq 0) { throw 'No hay lista de hashes del instalador (payload-hashes.json).' }
      Copy-PayloadToRun -PayloadRoot $Ctx.PayloadRoot -RunDir $Ctx.Paths.Run -ExpectedHashes $Ctx.PayloadHashes
    } `
    -Verify {
      param($Ctx)
      $actual = Get-TreeHash -Root $Ctx.Paths.Run -ExcludeRelative @('payload-hashes.json')
      $cmp = Compare-HashMap -Expected $Ctx.PayloadHashes -Actual $actual
      if (-not $cmp.Match) { return (New-CheckResult -Ok $false -Message "La copia de run\ no coincide con la lista de hashes ($(Format-HashDifference $cmp)). No se instala nada.") }
      New-CheckResult -Ok $true -Message "run\ verificado ($($actual.Count) archivos)."
    }

  # A partir de acá corre desde run\.
  New-SetupStep -Id 'preflight.pending' -Title 'Cerrar lo que haya quedado abierto' -Guide '02' -Group 0 -Requires @('preflight.copyrun') `
    -Test {
      param($Ctx)
      $m = $Ctx.State.marks
      if ($m.pgHbaRecoveryOpen -or $m.apiStoppedForRecovery -or $m.edbTempPasswordActive) { return (New-TestResult -Status NotDone) }
      New-TestResult -Status Done
    } `
    -Apply { param($Ctx) Close-PendingRecovery -Ctx $Ctx } `
    -Verify {
      param($Ctx)
      if ($Ctx.State.marks.pgHbaRecoveryOpen) { return (New-CheckResult -Ok $false -Message 'La ventana de recuperación de PostgreSQL sigue abierta.') }
      New-CheckResult -Ok $true -Message 'Nada abierto.'
    }

  New-SetupStep -Id 'preflight.reboot' -Title 'Reinicios pendientes de Windows' -Guide '01' -Group 0 -Requires @('preflight.pending') `
    -Test { param($Ctx) New-TestResult -Status $(if (Test-PreflightRebootPending) { 'NotDone' } else { 'Done' }) } `
    -Apply {
      param($Ctx)
      $yes = Confirm-SetupAction -Key 'preflight.reboot.now' -Prompt 'Windows tiene un reinicio pendiente (de una actualización). ¿Reiniciar la PC ahora? Después volvé a abrir el instalador y sigue donde quedó'
      if ($yes) {
        Save-SetupStateIfEnabled -Ctx $Ctx
        Microsoft.PowerShell.Management\Restart-Computer -Force
        throw 'Reiniciando la PC. Volvé a correr el instalador cuando vuelva a prender.'
      }
    } `
    -Verify {
      param($Ctx)
      if (Test-PreflightRebootPending) { Write-SetupMessage -Kind Warn -Text 'Sigue pendiente un reinicio de Windows. Conviene reiniciar antes de entregar la PC.' }
      New-CheckResult -Ok $true -Message 'Reinicios revisados.'
    }

  New-SetupStep -Id 'preflight.artifacts' -Title 'Modo con o sin internet y artefactos' -Guide '03' -Group 0 -Requires @('preflight.reboot') `
    -Test { param($Ctx) New-TestResult -Status NotDone } `
    -Apply {
      param($Ctx)
      $Ctx.Manifest = Read-ArtifactManifest -Path ([System.IO.Path]::Combine($Ctx.RunRoot, 'artifacts.json'))
      $local = @(Get-OfflineArtifactName -SourceDir $Ctx.SourceDir)
      $Ctx.State.mode = if ($local.Count -gt 0) { 'offline' } else { 'online' }
      $Ctx.State.appVersion = [string](Get-ArtifactEntry -Manifest $Ctx.Manifest -Id 'app').version
      Write-SetupMessage -Text $(if ($local.Count -gt 0) { "Modo sin internet: hay $($local.Count) archivo(s) en artefactos\ ($($local -join ', '))." } else { 'Modo con internet: los instaladores se bajan y se verifican.' })
    } `
    -Verify {
      param($Ctx)
      foreach ($id in @('postgresql', 'node', 'winsw', 'age', 'app')) { [void](Get-ArtifactEntry -Manifest $Ctx.Manifest -Id $id) }
      New-CheckResult -Ok $true -Message "Modo $($Ctx.State.mode)."
    }
}
