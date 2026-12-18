# Configuración de PostgreSQL con archivos de ejemplo: postgresql.conf, postgresql.auto.conf, pg_hba.conf (ADR 006 2.2, M2).
BeforeAll { . (Join-Path $PSScriptRoot 'helpers\Import-KioscoSetup.ps1') }
AfterAll { Remove-Module KioscoSetup -Force -ErrorAction SilentlyContinue }

Describe 'postgresql.conf' {
  It 'gana la última entrada, y postgresql.auto.conf gana sobre postgresql.conf' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $conf = Join-Path $Dir 'postgresql.conf'
      $auto = Join-Path $Dir 'postgresql.auto.conf'
      [System.IO.File]::WriteAllText($conf, "# comentario`r`nlisten_addresses = '*'  # abierto`r`nwork_mem = 4MB`r`nwork_mem = 8MB`r`n")
      [System.IO.File]::WriteAllText($auto, "listen_addresses = 'localhost'`r`n")
      $e = Get-PgEffectiveSetting -ConfPath $conf -AutoConfPath $auto
      $e['listen_addresses'].Value | Should -Be 'localhost'
      $e['work_mem'].Value | Should -Be '8MB'
    }
  }
  It 'sigue las directivas include, include_if_exists e include_dir' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      New-Item -ItemType Directory -Path (Join-Path $Dir 'conf.d') -Force | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $Dir 'extra.conf'), "max_connections = 99`r`n")
      [System.IO.File]::WriteAllText((Join-Path $Dir 'conf.d\a.conf'), "shared_buffers = 1GB`r`n")
      $conf = Join-Path $Dir 'postgresql.conf'
      [System.IO.File]::WriteAllText($conf, "include 'extra.conf'`r`ninclude_if_exists 'no-existe.conf'`r`ninclude_dir 'conf.d'`r`n")
      $e = Get-PgEffectiveSetting -ConfPath $conf
      $e['max_connections'].Value | Should -Be '99'
      $e['shared_buffers'].Value | Should -Be '1GB'
    }
  }
  It 'un include que apunta a un archivo que falta frena' {
    InModuleScope KioscoSetup -Parameters @{ Dir = $TestDrive } {
      param($Dir)
      $conf = Join-Path $Dir 'p2.conf'
      [System.IO.File]::WriteAllText($conf, "include 'falta.conf'`r`n")
      { Get-PgEffectiveSetting -ConfPath $conf } | Should -Throw '*falta*'
    }
  }
  It 'Get-PgSettingMismatch lista lo que no es el valor esperado, comparando unidades (2000 es 2s)' {
    InModuleScope KioscoSetup {
      $mk = {
        param($v)
        $h = @{}
        foreach ($k in $v.Keys) { $h[$k] = [pscustomobject]@{ Value = $v[$k]; File = 'x'; Line = 1 } }
        $h
      }
      $good = & $mk @{ listen_addresses = 'localhost'; password_encryption = 'scram-sha-256'; shared_buffers = '512MB'; effective_cache_size = '2GB'; work_mem = '16MB'
        maintenance_work_mem = '128MB'; max_connections = '30'; timezone = 'America/Argentina/Buenos_Aires'; log_min_duration_statement = '2s' }
      @(Get-PgSettingMismatch -Effective $good).Count | Should -Be 0
      $bad = & $mk @{ listen_addresses = '*'; password_encryption = 'md5'; shared_buffers = '512MB'; effective_cache_size = '2GB'; work_mem = '16MB'
        maintenance_work_mem = '128MB'; max_connections = '30'; timezone = 'UTC'; log_min_duration_statement = '2000'; fsync = 'off' }
      $m = @(Get-PgSettingMismatch -Effective $bad)
      $m | Should -Contain 'listen_addresses'
      $m | Should -Contain 'password_encryption'
      $m | Should -Contain 'timezone'
      $m | Should -Contain 'fsync'
      $m | Should -Not -Contain 'log_min_duration_statement'
    }
  }
  It 'shared_preload_libraries con pg_stat_statements, auto_explain o pgaudit es un riesgo (M2); con otras, no' {
    InModuleScope KioscoSetup {
      @(Get-PgPreloadRisk -Value 'pg_stat_statements').Count | Should -Be 1
      @(Get-PgPreloadRisk -Value "'auto_explain, pgaudit'").Count | Should -BeGreaterThan 0
      @(Get-PgPreloadRisk -Value 'pg_stat_statements.dll').Count | Should -Be 1
      @(Get-PgPreloadRisk -Value 'pg_cron').Count | Should -Be 0
      @(Get-PgPreloadRisk -Value '').Count | Should -Be 0
    }
  }
  It 'el archivado activo es un riesgo' {
    InModuleScope KioscoSetup {
      $e = @{ archive_mode = [pscustomobject]@{ Value = 'on' }; archive_command = [pscustomobject]@{ Value = 'copy %p x' } }
      @(Get-PgArchiveRisk -Effective $e).Count | Should -Be 2
      @(Get-PgArchiveRisk -Effective @{}).Count | Should -Be 0
    }
  }
  It 'Set-PgConfSetting reemplaza la línea, comenta las repetidas, agrega si no había y conserva el fin de línea' {
    InModuleScope KioscoSetup {
      $t = "# nada`r`nlisten_addresses = '*'`r`nwork_mem = 4MB`r`nlisten_addresses = 'otra'`r`n"
      $n = Set-PgConfSetting -Text $t -Name 'listen_addresses' -Value 'localhost'
      $n | Should -Match "listen_addresses = 'localhost'"
      $n | Should -Match '# \(kiosco, repetido\)'
      $n = Set-PgConfSetting -Text $n -Name 'max_connections' -Value '30'
      $n | Should -Match 'max_connections = 30'
      $n | Should -Not -Match "(?<!\r)\n"
    }
  }
  It 'postgresql.auto.conf con parámetros ajenos a la tabla se detectan' {
    InModuleScope KioscoSetup {
      $e = @([pscustomobject]@{ Name = 'work_mem'; Value = '1MB' }, [pscustomobject]@{ Name = 'log_statement'; Value = 'all' })
      $u = @(Get-PgAutoConfUnknown -Entry $e)
      $u.Count | Should -Be 1
      $u[0].Name | Should -Be 'log_statement'
    }
  }
}

Describe 'pg_hba.conf' {
  It 'lee tabulaciones, comillas, comentarios y la máscara en un campo aparte' {
    InModuleScope KioscoSetup {
      $t = "# x`r`nlocal`tall`tall`t`tscram-sha-256`r`nhost  `"all`"  all  127.0.0.1 255.255.255.255  scram-sha-256  # com`r`nhost all all ::1/128 trust`r`n"
      $r = @(ConvertFrom-PgHbaText -Text $t)
      $r.Count | Should -Be 3
      $r[1].Address | Should -Be '127.0.0.1 255.255.255.255'
      $r[1].Method | Should -Be 'scram-sha-256'
      $r[2].Method | Should -Be 'trust'
      @(Get-PgHbaTrustRule -Rule $r).Count | Should -Be 1
    }
  }
  It 'New-PgHbaText produce exactamente las tres reglas definitivas y Test-PgHbaIsFinal las reconoce' {
    InModuleScope KioscoSetup {
      $rules = @(ConvertFrom-PgHbaText -Text (New-PgHbaText))
      $rules.Count | Should -Be 3
      Test-PgHbaIsFinal -Rule $rules | Should -BeTrue
      $extra = @(ConvertFrom-PgHbaText -Text ((New-PgHbaText) + "host all all 0.0.0.0/0 scram-sha-256`r`n"))
      Test-PgHbaIsFinal -Rule $extra | Should -BeFalse
    }
  }
  It 'una regla que abre a otras direcciones, o con trust, es una violación de "solo local"' {
    InModuleScope KioscoSetup {
      $ok = @(ConvertFrom-PgHbaText -Text "host all all 127.0.0.1/32 scram-sha-256`r`nhost all all ::1/128 scram-sha-256`r`nlocal all all scram-sha-256")
      @(Get-PgHbaLocalOnlyViolation -Rule $ok).Count | Should -Be 0
      $bad = @(ConvertFrom-PgHbaText -Text "host all all 192.168.0.0/24 scram-sha-256`r`nlocal all all trust")
      @(Get-PgHbaLocalOnlyViolation -Rule $bad).Count | Should -Be 2
    }
  }
  It 'las directivas include se marcan como reglas que no se pueden revisar' {
    InModuleScope KioscoSetup {
      $r = @(ConvertFrom-PgHbaText -Text "include otra.conf`r`nhost all all 127.0.0.1/32 scram-sha-256")
      @(Get-PgHbaLocalOnlyViolation -Rule $r).Count | Should -Be 1
    }
  }
  It 'el archivo de recuperación lleva la línea temporal primero y las tres definitivas después' {
    InModuleScope KioscoSetup {
      $r = @(ConvertFrom-PgHbaText -Text (New-PgHbaRecoveryText -Mode 'sspi'))
      $r.Count | Should -Be 4
      $r[0].Method | Should -Be 'sspi'
      $r[0].Database | Should -Be 'postgres'
      $r[0].User | Should -Be 'postgres'
      $r[0].Address | Should -Be '127.0.0.1/32'
      (Test-PgHbaIsFinal -Rule @($r[1], $r[2], $r[3])) | Should -BeTrue
      @(ConvertFrom-PgHbaText -Text (New-PgHbaRecoveryText -Mode 'trust'))[0].Method | Should -Be 'trust'
    }
  }
  It 'saca la carpeta de datos del ImagePath del servicio' {
    InModuleScope KioscoSetup {
      Get-PgDataDirFromImagePath -ImagePath '"C:\Program Files\PostgreSQL\16\bin\pg_ctl.exe" runservice -N "postgresql-x64-16" -D "C:\Program Files\PostgreSQL\16\data" -w' | Should -Be 'C:\Program Files\PostgreSQL\16\data'
    }
  }
}
