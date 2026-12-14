<#
.SYNOPSIS
  Dumps the hub database to D:\dev-cold as <Topic>_<Purpose>_<YYYY-MM-DD>_v<N>.dump, checks the dump, and
  optionally proves it restores, trims old dumps and starts/stops the database container.

.DESCRIPTION
  Read-only for the hub database. Steps:
    0. with -StartDb: if the db container is not running, start only the db service with
       `docker compose up -d db` in the repo root and wait for pg_isready (stopped again at the end, but only
       when this run started it). Docker unreachable: logs the failure and exits with code 2;
    1. pg_dump -Fc inside the running Postgres container, streamed to the destination file
       (through cmd.exe redirection: Windows PowerShell 5.1 pipes would corrupt the binary stream);
       with -Slim the data of the regenerable vector tables is skipped (their schema is still dumped);
    2. pg_restore --list on the file (the dump's table of contents must parse);
    3. <file>.sha256 next to the dump;
    4. with -VerifyRestore: restore into a scratch database named sims4_restore_check_<stamp> in the same
       container, compare row counts of key tables with the live database, then drop the scratch database;
    5. with -Keep N (N > 0): only after steps 2-4 passed, delete older dumps that share this run's
       <Topic>_<Purpose>_ prefix beyond the N newest (this run's dump always counts as kept), with their
       companion files (<dump>.sha256 and the like). Nothing else in the destination is touched.
  Every run appends one line (date, file, size, sha256, kept and deleted files, or the failure) to
  <Dest>\<Topic>_backup.log. With -Keep 0 (the default) nothing is ever deleted. It does not register a
  scheduled task; see docs/ops/db-backup-restore.md.

.PARAMETER Slim
  Skip the data of semantic_translation_memory, dictionary_reference_embeddings and game_knowledge_base (rebuildable
  from the hub itself). Without an explicit -Purpose a slim dump uses the purpose DbBackupSlim, so -Keep never
  mixes slim and full dumps.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -VerifyRestore
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -Slim -Keep 2 -StartDb -VerifyRestore
#>
[CmdletBinding()]
# Values go into cmd.exe command lines and SQL, so they are limited to plain names and paths.
param(
    [ValidatePattern('^[A-Za-z0-9_.-]+$')][string]$Container = 'sims4-db',
    [ValidatePattern('^[A-Za-z0-9_]+$')][string]$Database = 'sims4_translation_hub',
    [ValidatePattern('^[A-Za-z0-9_]+$')][string]$DbUser = 'postgres',
    [ValidatePattern('^[^"&%|<>^]+$')][string]$Dest = 'D:\dev-cold',
    [ValidatePattern('^[A-Za-z0-9-]+$')][string]$Topic = 'Sims4Hub',
    [ValidatePattern('^[A-Za-z0-9-]+$')][string]$Purpose = 'DbBackup',
    [switch]$VerifyRestore,
    [switch]$Slim,
    [ValidateRange(0, 1000)][int]$Keep = 0,
    [switch]$StartDb
)
$ErrorActionPreference = 'Stop'
$checkTables = @('translations', 'project_files', 'lot51_string_sources', 'glossary', 'translation_versions')
# Regenerable vector tables skipped by -Slim (schema is still dumped, data is not).
$slimExcludedTables = @('semantic_translation_memory', 'dictionary_reference_embeddings', 'game_knowledge_base')
if ($Slim) {
    $checkTables = @($checkTables | Where-Object { $slimExcludedTables -notcontains $_ })
    if (-not $PSBoundParameters.ContainsKey('Purpose')) { $Purpose = 'DbBackupSlim' }
}
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$logFile = Join-Path $Dest "${Topic}_backup.log"

function Write-RunLog([string]$Message) {
    try {
        if (-not (Test-Path -LiteralPath $Dest)) { New-Item -ItemType Directory -Path $Dest | Out-Null }
        Add-Content -LiteralPath $logFile -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message) -Encoding ascii
    } catch {
        Write-Warning "Could not write the run log $logFile : $($_.Exception.Message)"
    }
}

# Windows PowerShell 5.1 turns a native program's stderr line (a psql NOTICE, a docker error) into a terminating
# error under 'Stop', which hides the exit code and the friendly message; native calls run under 'Continue'.
function Invoke-Native([scriptblock]$Command) {
    $ErrorActionPreference = 'Continue'
    & $Command
}

function Invoke-Psql([string]$Db, [string]$Sql) {
    $out = Invoke-Native { docker exec $Container psql -U $DbUser -d $Db -v ON_ERROR_STOP=1 -Atc $Sql 2>$null }
    if ($LASTEXITCODE -ne 0) { throw "psql failed on $Db : $Sql" }
    return $out
}

function Get-TableCounts([string]$Db) {
    $counts = [ordered]@{}
    foreach ($table in $checkTables) {
        $exists = Invoke-Psql $Db "select to_regclass('public.$table') is not null"
        if ($exists -eq 't') { $counts[$table] = [long](Invoke-Psql $Db "select count(*) from public.$table") }
    }
    if ($counts.Contains('translations')) {
        $counts['translations_approved'] = [long](Invoke-Psql $Db "select count(*) from translations where status = 'approved'")
    }
    return $counts
}

# `docker info` hangs while Docker Desktop is half started, and a scheduled task must not hang, so it gets a deadline.
function Test-DockerReachable {
    $stdout = [System.IO.Path]::GetTempFileName()
    try {
        $proc = Start-Process -FilePath 'docker' -ArgumentList 'info', '--format', '{{.ServerVersion}}' `
            -NoNewWindow -PassThru -RedirectStandardOutput $stdout -RedirectStandardError "$stdout.err"
        $null = $proc.Handle
        if (-not $proc.WaitForExit(30000)) {
            try { $proc.Kill() } catch { }
            return $false
        }
        return $proc.ExitCode -eq 0
    } catch {
        return $false
    } finally {
        Remove-Item -LiteralPath $stdout, "$stdout.err" -ErrorAction SilentlyContinue
    }
}

$startedDb = $false
try {
    if (-not (Test-Path -LiteralPath $Dest)) { New-Item -ItemType Directory -Path $Dest | Out-Null }

    if ($StartDb) {
        if (-not (Test-DockerReachable)) {
            Write-RunLog 'FAILED docker is not reachable (docker info failed or timed out after 30 s); nothing was dumped.'
            Write-Error 'Docker is not reachable. Start Docker Desktop and run the backup again.' -ErrorAction Continue
            exit 2
        }
        $running = Invoke-Native { docker inspect -f '{{.State.Running}}' $Container 2>$null }
        if ($running -ne 'true') {
            Write-Host "[backup-db] $Container is not running; starting the db service in $repoRoot"
            Push-Location -LiteralPath $repoRoot
            try {
                $composeOut = Invoke-Native { docker compose up -d db 2>&1 } | ForEach-Object { "$_" }
                if ($LASTEXITCODE -ne 0) { throw "docker compose up -d db failed: $($composeOut -join ' ')" }
            } finally {
                Pop-Location
            }
            $startedDb = $true
            $ready = $false
            for ($i = 0; $i -lt 60; $i++) {
                Invoke-Native { docker exec $Container pg_isready -U $DbUser -d $Database 2>$null | Out-Null }
                if ($LASTEXITCODE -eq 0) { $ready = $true; break }
                Start-Sleep -Seconds 2
            }
            if (-not $ready) { throw "$Container did not accept connections within 120 s." }
            Write-Host "[backup-db] $Container is ready"
        }
    }

    $state = Invoke-Native { docker inspect -f '{{.State.Running}}' $Container 2>$null }
    if ($state -ne 'true') { throw "Container $Container is not running. Start it with: docker compose up -d db (or pass -StartDb)" }

    $date = Get-Date -Format 'yyyy-MM-dd'
    $prefix = "${Topic}_${Purpose}_${date}_v"
    $taken = Get-ChildItem -LiteralPath $Dest -Filter "$prefix*.dump" -ErrorAction SilentlyContinue |
        ForEach-Object { if ($_.BaseName -match '_v(\d+)$') { [int]$Matches[1] } }
    $version = 1 + (($taken | Measure-Object -Maximum).Maximum -as [int])
    $file = Join-Path $Dest "$prefix$version.dump"

    $excludeArgs = ''
    if ($Slim) { $excludeArgs = ($slimExcludedTables | ForEach-Object { " --exclude-table-data=$_" }) -join '' }
    Write-Host "[backup-db] dumping $Database from $Container to $file$(if ($Slim) { ' (slim: no data for ' + ($slimExcludedTables -join ', ') + ')' })"
    $started = Get-Date
    cmd /c "docker exec $Container pg_dump -U $DbUser -d $Database -Fc -Z 6$excludeArgs > `"$file`""
    if ($LASTEXITCODE -ne 0) {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
        throw 'pg_dump failed; the partial file was removed.'
    }
    $size = (Get-Item -LiteralPath $file).Length
    Write-Host ("[backup-db] dump done: {0:N0} bytes in {1:N0} s" -f $size, ((Get-Date) - $started).TotalSeconds)

    $toc = cmd /c "docker exec -i $Container pg_restore --list < `"$file`""
    if ($LASTEXITCODE -ne 0 -or -not $toc) {
        # Keep the file for inspection, but never under a name that looks like a good backup.
        Move-Item -LiteralPath $file -Destination "$file.bad" -Force
        throw "pg_restore --list could not read the dump; it was renamed to $file.bad"
    }
    $tableData = @($toc | Where-Object { $_ -match ' TABLE DATA ' }).Count
    Write-Host "[backup-db] table of contents OK: $(@($toc).Count) entries, $tableData with table data"

    $sha = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$file.sha256" -Value "$sha  $(Split-Path -Leaf $file)" -Encoding ascii
    Write-Host "[backup-db] sha256 $sha"

    if ($VerifyRestore) {
        $scratch = 'sims4_restore_check_' + (Get-Date -Format 'yyyyMMddHHmmss')
        Write-Host "[backup-db] restore check into scratch database $scratch"
        Invoke-Psql 'postgres' "create database $scratch" | Out-Null
        try {
            $started = Get-Date
            cmd /c "docker exec -i $Container pg_restore -U $DbUser -d $scratch --no-owner --exit-on-error < `"$file`""
            if ($LASTEXITCODE -ne 0) { throw 'pg_restore into the scratch database failed.' }
            Write-Host ("[backup-db] restored in {0:N0} s" -f ((Get-Date) - $started).TotalSeconds)
            # With -Slim, $checkTables already leaves out the skipped vector tables, so only tables with data are compared.
            $live = Get-TableCounts $Database
            $restored = Get-TableCounts $scratch
            $bad = 0
            foreach ($name in $live.Keys) {
                $ok = $live[$name] -eq $restored[$name]
                if (-not $ok) { $bad++ }
                Write-Host ("  {0,-24} live {1,10:N0}  restored {2,10:N0}  {3}" -f $name, $live[$name], $restored[$name], $(if ($ok) { 'OK' } else { 'DIFF' }))
            }
            # A DIFF can also mean the hub wrote rows after the dump started; rerun with the web and worker stopped.
            if ($bad -gt 0) { throw "$bad table count(s) differ between the live and restored databases." }
        } finally {
            # A failed drop (pg_restore still running after Ctrl+C) must not hide the original error.
            try {
                Invoke-Psql 'postgres' "drop database if exists $scratch with (force)" | Out-Null
                Write-Host "[backup-db] dropped $scratch"
            } catch {
                Write-Warning "Could not drop $scratch; drop it by hand: docker exec $Container psql -U $DbUser -c `"drop database $scratch with (force)`""
            }
        }
    }

    # Rotation runs only here: the new dump has been dumped, listed and (with -VerifyRestore) restored.
    $kept = @(Split-Path -Leaf $file)
    $deleted = @()
    if ($Keep -gt 0) {
        $namePattern = '^' + [regex]::Escape("${Topic}_${Purpose}_") + '(\d{4}-\d{2}-\d{2})_v(\d+)\.dump$'
        $candidates = @()
        foreach ($item in (Get-ChildItem -LiteralPath $Dest -File -ErrorAction SilentlyContinue)) {
            if ($item.Name -match $namePattern -and $item.FullName -ne $file) {
                $candidates += [pscustomobject]@{ Name = $item.Name; FullName = $item.FullName; Date = $Matches[1]; Version = [int]$Matches[2] }
            }
        }
        # Newest first: the yyyy-MM-dd date sorts as text, then the version number.
        $older = @($candidates | Sort-Object -Property @{ Expression = 'Date'; Descending = $true }, @{ Expression = 'Version'; Descending = $true })
        # The dump from this run always counts as one of the dumps to keep.
        $kept += @($older | Select-Object -First ($Keep - 1) | ForEach-Object { $_.Name })
        foreach ($old in @($older | Select-Object -Skip ($Keep - 1))) {
            # "<dump>.*" is the dump's own sha256 (and a leftover .bad of the same name), never another dump.
            # (A trailing ".*" filter also matches the dump itself, so it is excluded by name.)
            $companions = @(Get-ChildItem -LiteralPath $Dest -File -Filter "$($old.Name).*" -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -ne $old.Name })
            Remove-Item -LiteralPath $old.FullName -Force
            foreach ($companion in $companions) { Remove-Item -LiteralPath $companion.FullName -Force }
            $deleted += $old.Name
            Write-Host "[backup-db] rotated out $($old.Name) ($($companions.Count) companion file(s))"
        }
    }

    Write-RunLog ("OK file={0} bytes={1} sha256={2} slim={3} keep={4} kept=[{5}] deleted=[{6}]" -f $file, $size, $sha, [bool]$Slim, $Keep, ($kept -join ','), ($deleted -join ','))
    Write-Host "[backup-db] OK $file"
} catch {
    Write-RunLog "FAILED $($_.Exception.Message)"
    throw
} finally {
    if ($startedDb) {
        Push-Location -LiteralPath $repoRoot
        try {
            Invoke-Native { docker compose stop db 2>&1 | Out-Null }
            if ($LASTEXITCODE -eq 0) {
                Write-Host '[backup-db] stopped the db service this run started'
            } else {
                Write-Warning 'Could not stop the db service this run started; stop it by hand: docker compose stop db'
            }
        } finally {
            Pop-Location
        }
    }
}
