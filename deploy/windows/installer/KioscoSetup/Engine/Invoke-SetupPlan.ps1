# Motor de pasos (ADR 009 5.2): cada paso tiene Test / Apply / Verify y el motor corre una lista ordenada (un "plan").
#
#   Test    ¿ya está hecho? Solo mira, no cambia nada. Devuelve New-TestResult: Done, NotDone, Blocked o Skipped.
#   Apply   Lo hace. Tiene que poder repetirse sin daño (cada Apply deja un estado final definido).
#   Verify  Comprueba el "Listo cuando" de la guía. Devuelve New-CheckResult (Ok = $true/$false). Si falla, el paso queda
#           Failed y el motor FRENA.
#
# Ciclo: Test -> Done: se marca hecho y se corre Verify igual (el estado guardado es una pista, no una garantía);
#        NotDone: Apply y después Verify; Blocked: frena sin aplicar; Skipped: se salta (quien instala lo eligió).

function New-TestResult {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][ValidateSet('Done', 'NotDone', 'Blocked', 'Skipped')][string]$Status, [string]$Reason = '')
  [pscustomobject]@{ Status = $Status; Reason = $Reason }
}

# Definición de un paso. Los bloques Test/Apply/Verify reciben el contexto ($Ctx) como único parámetro.
function New-SetupStep {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$Id,
    [Parameter(Mandatory = $true)][string]$Title,
    [string]$Guide = '',
    [Parameter(Mandatory = $true)][int]$Group,
    [string[]]$Plans = @('install'),
    [string[]]$Requires = @(),
    [string[]]$Secrets = @(),
    [Parameter(Mandatory = $true)][scriptblock]$Test,
    [scriptblock]$Apply = { param($Ctx) },
    [Parameter(Mandatory = $true)][scriptblock]$Verify,
    [string]$Manual = '',
    # 'bootstrap': corre desde la carpeta temporal, antes de la copia verificada a run\. 'main': desde run\.
    [ValidateSet('bootstrap', 'main')][string]$Phase = 'main'
  )
  [pscustomobject]@{
    Id = $Id; Title = $Title; Guide = $Guide; Group = $Group; Plans = $Plans; Requires = $Requires; Secrets = $Secrets
    Test = $Test; Apply = $Apply; Verify = $Verify; Manual = $Manual; Phase = $Phase
  }
}

# Todos los pasos definidos en Steps\*.ps1 (cada archivo expone una función Get-...Step).
function Get-AllSetupStep {
  [CmdletBinding()]
  param()
  $all = @()
  foreach ($fn in @(
      'Get-PreflightStep', 'Get-WindowsStep', 'Get-PostgresStep', 'Get-NodeAppStep', 'Get-DatabaseStep',
      'Get-MigrateStep', 'Get-ServiceStep', 'Get-BackupStep', 'Get-VerifyStep')) {
    $all += @(& $fn)
  }
  $all
}

# Lista ordenada de pasos de un plan (Plans\<nombre>.psd1). Comprueba que cada paso exista, que participe del plan y que
# sus Requires aparezcan antes. "update" está reservado (5.6): todavía no se escribe.
function Get-SetupPlanStep {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name, [object[]]$Step = $null, [string]$PlansDir = ([System.IO.Path]::Combine($script:ModuleRoot, 'Plans')))
  $file = [System.IO.Path]::Combine($PlansDir, "$Name.psd1")
  if (-not [System.IO.File]::Exists($file)) { throw "El plan '$Name' todavía no está disponible en el instalador." }
  $plan = Microsoft.PowerShell.Utility\Import-PowerShellDataFile -LiteralPath $file
  if ($null -eq $Step) { $Step = Get-AllSetupStep }
  $byId = @{}
  foreach ($s in $Step) { $byId[$s.Id] = $s }
  $ordered = @()
  $seen = @{}
  foreach ($id in $plan.Steps) {
    if (-not $byId.ContainsKey($id)) { throw "El plan '$Name' nombra un paso que no existe: $id." }
    $s = $byId[$id]
    if ($s.Plans -notcontains $Name) { throw "El paso $id no participa del plan '$Name'." }
    foreach ($req in $s.Requires) {
      if (-not $seen.ContainsKey($req)) { throw "El paso $id necesita a $req, que no está antes en el plan." }
    }
    $seen[$id] = $true
    $ordered += $s
  }
  $ordered
}

# Contexto que se pasa a todos los pasos.
function New-SetupContext {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)]$Paths,
    [Parameter(Mandatory = $true)][hashtable]$State,
    [string]$SourceDir = '',
    [string]$PayloadRoot = $script:PayloadRoot,
    [string]$Version = '0.0.0',
    [string]$Flavor = 'release',
    [string]$RecoveryMode = 'sspi',
    $Manifest = $null,
    [hashtable]$PayloadHashes = @{}
  )
  @{
    Paths = $Paths; State = $State; StateEnabled = $false; SourceDir = $SourceDir; PayloadRoot = $PayloadRoot
    RunRoot = $PayloadRoot; Version = $Version; Flavor = $Flavor; RecoveryMode = $RecoveryMode
    Manifest = $Manifest; PayloadHashes = $PayloadHashes; Steps = @(); LogPath = ''
  }
}

# Corre la lista de pasos. Devuelve @{ Success; FailedStep; Message; Results }.
function Invoke-SetupPlan {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][object[]]$Step,
    [Parameter(Mandatory = $true)][hashtable]$Ctx,
    # Todos los pasos del plan (para dibujar la pantalla completa aunque se corra solo una parte).
    [object[]]$AllStep = $null
  )
  if ($null -eq $AllStep) { $AllStep = $Step }
  $results = @{}

  foreach ($st in $Step) {
    # Requires: tienen que estar hechos (o salteados a pedido).
    foreach ($req in $st.Requires) {
      $status = [string](Get-StepRecord -State $Ctx.State -Id $req).status
      if ($status -notin @('Done', 'Skipped')) {
        $msg = "El paso '$($st.Id)' necesita que '$req' esté listo (está $status)."
        Write-SetupMessage -Kind Error -Text $msg
        return @{ Success = $false; FailedStep = $st.Id; Message = $msg; Results = $results }
      }
    }

    Show-SetupScreen -Steps $AllStep -State $Ctx.State -Version $Ctx.Version -LogPath $Ctx.LogPath -CurrentTitle $st.Title
    Write-SetupLog -Message "== Paso $($st.Id): $($st.Title)" -Level STEP

    $fail = $null
    $summary = ''
    $skip = $false
    try {
      # Al reanudar, la clave de postgres no está en memoria: se pide una vez y se comprueba conectando (nunca se guarda).
      if ($st.Group -ge 4 -and $st.Secrets -contains 'postgres' -and $null -eq (Get-CachedSecret -Name 'postgres')) {
        Request-PostgresSecret -Ctx $Ctx
      }
      $test = & $st.Test $Ctx
      # Modo de pruebas (CI): los pasos que no se pueden hacer en un runner se saltean si el archivo de respuestas los nombra.
      if (@(Get-SetupTestSetting -Name 'skipSteps') -contains $st.Id) {
        $test = New-TestResult -Status Skipped -Reason 'Se saltea en la prueba automática (no se puede hacer en un runner de CI).'
      }
      Write-SetupLog -Message "Test $($st.Id): $($test.Status) $($test.Reason)"
      if ($test.Status -eq 'Blocked') {
        Set-StepRecord -State $Ctx.State -Id $st.Id -Status Blocked -Summary $test.Reason
        Save-SetupStateIfEnabled -Ctx $Ctx
        Write-SetupMessage -Kind Error -Text "No se puede seguir: $($test.Reason)"
        $results[$st.Id] = 'Blocked'
        return @{ Success = $false; FailedStep = $st.Id; Message = $test.Reason; Results = $results }
      } elseif ($test.Status -eq 'Skipped') {
        Set-StepRecord -State $Ctx.State -Id $st.Id -Status Skipped -Summary $test.Reason
        Save-SetupStateIfEnabled -Ctx $Ctx
        Write-SetupMessage -Kind Info -Text "Salteado: $($st.Title). $($test.Reason)"
        $results[$st.Id] = 'Skipped'
        $skip = $true
      } elseif ($test.Status -eq 'NotDone') {
        Set-StepRecord -State $Ctx.State -Id $st.Id -Status Running -CountAttempt
        Save-SetupStateIfEnabled -Ctx $Ctx
        & $st.Apply $Ctx
      }
      if (-not $skip) {
        # Verify siempre ("Listo cuando"), también cuando ya estaba hecho.
        $check = & $st.Verify $Ctx
        if (-not $check.Ok) { $fail = $check.Message } else { $summary = $check.Message }
      }
    } catch {
      $fail = $_.Exception.Message
      Write-SetupLog -Message ("Excepción en $($st.Id): " + $_.Exception.Message) -Level ERROR
    }
    if ($skip) { continue }

    if ($null -ne $fail) {
      Set-StepRecord -State $Ctx.State -Id $st.Id -Status Failed -Summary $fail
      Save-SetupStateIfEnabled -Ctx $Ctx
      $guide = if ($st.Guide) { " (detalle en la guía $($st.Guide))" } else { '' }
      Write-SetupMessage -Kind Error -Text "No se pudo completar: $($st.Title)$guide. $fail"
      $results[$st.Id] = 'Failed'
      return @{ Success = $false; FailedStep = $st.Id; Message = $fail; Results = $results }
    }
    Set-StepRecord -State $Ctx.State -Id $st.Id -Status Done -Summary $summary
    Save-SetupStateIfEnabled -Ctx $Ctx
    $results[$st.Id] = 'Done'
  }
  @{ Success = $true; FailedStep = ''; Message = ''; Results = $results }
}

# Pide la clave de postgres de esta PC y la comprueba contra la base (3 intentos).
function Request-PostgresSecret {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][hashtable]$Ctx)
  $pg = Get-PgContext -Ctx $Ctx
  for ($i = 0; $i -lt 3; $i++) {
    $typed = Read-SetupSecret -Key 'postgres.existing' -Prompt 'Clave del usuario postgres (la que se eligió antes en este instalador)'
    if (Test-PgLogin -PsqlPath $pg.PsqlPath -User 'postgres' -Password $typed -Database 'postgres') { Set-CachedSecret -Name 'postgres' -Value $typed; return }
    Write-SetupMessage -Kind Warn -Text 'Esa clave no entra a PostgreSQL.'
  }
  throw 'No se pudo comprobar la clave de postgres. Si se perdió, el instalador tiene la opción de recuperarla (guía 02).'
}
