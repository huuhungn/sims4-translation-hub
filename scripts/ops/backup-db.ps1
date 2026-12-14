<#
.SYNOPSIS
  Dumps the hub database to D:\dev-cold as <Topic>_<Purpose>_<YYYY-MM-DD>_v<N>.dump, checks the dump, and
  optionally proves it restores, trims old dumps and starts/stops the database container.

.DESCRIPTION
  Read-only for the hub database. Steps:
    0. with -StartDb: if the db container is not running, start only the db service with
       `docker compose up -d db` in the repo root; then (also when it was already running) wait for pg_isready.
       The service is stopped again at the end, but only when this run started it. Docker unreachable: logs the
       failure and exits with code 2. the docker info, inspect, pg_isready and compose up calls have a deadline, the dump, restore and psql calls rely on
       the scheduled task's ExecutionTimeLimit (a killed task skips finally: the db container can stay up and a
       partial dump without .sha256 can remain, see docs/ops/db-backup-restore.md);
    1. pg_dump -Fc inside the running Postgres container, streamed to the destination file
       (through cmd.exe redirection: Windows PowerShell 5.1 pipes would corrupt the binary stream);
       with -Slim the data of the regenerable vector tables is skipped (their schema is still dumped);
    2. pg_restore --list on the file (the dump's table of contents must parse);
    3. with -VerifyRestore: restore into a scratch database named sims4_restore_check_<stamp> in the same
       container, compare row counts of key tables with the live database, then drop the scratch database.
       When this check fails the dump is renamed to <file>.bad. A slim dump is restored in three passes (pre-data,
       data plus <file>.slim-fixups.sql, post-data), see -Slim;
    4. <file>.sha256 next to the dump, written only after every check above passed. A dump without its .sha256
       is not verified: rotation neither counts nor deletes it;
    5. with -Keep N (N > 0): delete older verified dumps that share this run's <Topic>_<Purpose>_ prefix beyond
       the N newest (this run's dump always counts as kept), with their companion files (<dump>.sha256 and the
       like). Nothing else in the destination is touched. A rotation error is logged as "OK, rotation failed" and
       the script exits with code 3; the new dump itself is good.
  Every run appends one line (date, file, size, sha256, kept and deleted files, or the failure) to
  <Dest>\<Topic>_backup.log. With -Keep 0 (the default) nothing is ever deleted. It does not register a
  scheduled task; see docs/ops/db-backup-restore.md.
  Exit codes: 0 ok, 1 backup failed, 2 Docker unreachable, 3 backup ok but rotation failed.

.PARAMETER Slim
  Skip the data of semantic_translation_memory, dictionary_reference_embeddings and game_knowledge_base (rebuildable
  from the hub itself). A slim dump always goes into its own series: the purpose gets a "Slim" suffix when it has
  none (DbBackup becomes DbBackupSlim), so -Keep never rotates full dumps. A purpose ending in "Slim" (any letter case) without -Slim
  is rejected for the same reason. Foreign keys from other tables into those three cannot be re-added without the
  referenced rows, so before dumping the script lists them from the source catalog (a NOT NULL referencing column
  stops the run) and writes <dump>.slim-fixups.sql: one UPDATE per key that sets the referencing columns to NULL.
  Restore a slim dump as pre-data, data, that file, post-data. The file is rotated and renamed together with its dump.

.PARAMETER SelfTest
  Runs the rotation selection against a temp folder of fake files, prints the result and exits without touching
  Docker or the destination.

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
    [switch]$StartDb,
    [switch]$SelfTest
)
$ErrorActionPreference = 'Stop'
# Tables whose row counts the restore check compares. None of them is a -Slim table, so slim and full dumps share it.
$checkTables = @('translations', 'project_files', 'lot51_string_sources', 'glossary', 'translation_versions')
# Regenerable vector tables skipped by -Slim (schema is still dumped, data is not).
$slimExcludedTables = @('semantic_translation_memory', 'dictionary_reference_embeddings', 'game_knowledge_base')
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

# A relative path, forward slashes or a trailing slash all end up as the same canonical path.
function Resolve-FullPath([string]$Path) {
    $full = [System.IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path))
    if ($full.Length -gt 3) { $full = $full.TrimEnd('\') }
    return $full
}

# Decides what rotation keeps and deletes in $Directory. Only dumps of this series count, and only verified ones (the
# .sha256 is written after all checks passed): a partial dump from a killed run has none, so it takes no keep slot and
# is never deleted. Files of other series, other topics, .bad files and anything else are ignored.
function Get-RotationPlan([string]$Directory, [string]$Topic, [string]$Purpose, [string]$CurrentName, [int]$Keep) {
    $namePattern = '^' + [regex]::Escape("${Topic}_${Purpose}_") + '(\d{4}-\d{2}-\d{2})_v(\d+)\.dump$'
    $verified = @()
    $unverified = @()
    foreach ($item in (Get-ChildItem -LiteralPath $Directory -File -ErrorAction SilentlyContinue)) {
        if ($item.Name -match $namePattern -and $item.Name -ne $CurrentName) {
            $entry = [pscustomobject]@{ Name = $item.Name; FullName = $item.FullName; Date = $Matches[1]; Version = [int]$Matches[2] }
            if (Test-Path -LiteralPath "$($item.FullName).sha256") { $verified += $entry } else { $unverified += $entry }
        }
    }
    # Newest first: the yyyy-MM-dd date sorts as text, then the version number.
    $newestFirst = @($verified | Sort-Object -Property @{ Expression = 'Date'; Descending = $true }, @{ Expression = 'Version'; Descending = $true })
    return [pscustomobject]@{
        Kept       = @($CurrentName) + @($newestFirst | Select-Object -First ($Keep - 1) | ForEach-Object { $_.Name })
        Delete     = @($newestFirst | Select-Object -Skip ($Keep - 1))
        Unverified = @($unverified | ForEach-Object { $_.Name })
    }
}

# A slim dump never goes into the full series, or -Keep could rotate full dumps out. The suffix is matched without
# regard to case, like the rotation file name match, so "dbbackupslim" is never appended to or treated as a full series.
function Resolve-SlimPurpose([string]$Purpose, [bool]$Slim) {
    $isSlimSeries = $Purpose.EndsWith('Slim', [System.StringComparison]::OrdinalIgnoreCase)
    if ($Slim) { if ($isSlimSeries) { return $Purpose } else { return "${Purpose}Slim" } }
    if ($isSlimSeries) { throw "Purpose '$Purpose' is reserved for -Slim dumps; pass -Slim or use another purpose." }
    return $Purpose
}

# Deletes one dump with its companions: "<dump>.*" is its own sha256 (and a leftover .bad of the same name), never
# another dump. A trailing ".*" filter also matches the dump itself, so that is excluded by name.
function Remove-RotatedDump([string]$Directory, $Entry) {
    $companions = @(Get-ChildItem -LiteralPath $Directory -File -Filter "$($Entry.Name).*" -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -ne $Entry.Name })
    Remove-Item -LiteralPath $Entry.FullName -Force
    foreach ($companion in $companions) { Remove-Item -LiteralPath $companion.FullName -Force }
    return $companions.Count
}

# A -Slim dump has no rows in the skipped tables, so a foreign key into them cannot be re-added after the data load.
# These UPDATEs null the referencing columns (what the FK's own ON DELETE SET NULL would do once those rows are gone).
# $FkRows are "constraint|child|column|notnull" lines (columns of one constraint in key order, notnull t or f).
# A NOT NULL column cannot be nulled: fail instead of producing a dump that cannot be restored.
function Get-SlimFixups([string[]]$FkRows) {
    $parsed = @($FkRows | Where-Object { $_ } | ForEach-Object {
        $p = $_ -split '\|'
        [pscustomobject]@{ Constraint = $p[0]; Child = $p[1]; Column = $p[2]; NotNull = ($p[3] -eq 't') }
    })
    $statements = @()
    foreach ($fk in ($parsed | Group-Object -Property Constraint, Child)) {
        $blocking = @($fk.Group | Where-Object { $_.NotNull } | ForEach-Object { $_.Column })
        if ($blocking.Count -gt 0) {
            throw "-Slim cannot be used: $($fk.Group[0].Child) column(s) $($blocking -join ', ') are NOT NULL and reference a skipped table (constraint $($fk.Group[0].Constraint)); the dump could not be restored."
        }
        $cols = @($fk.Group | ForEach-Object { $_.Column })
        $set = ($cols | ForEach-Object { "$_ = NULL" }) -join ', '
        $where = ($cols | ForEach-Object { "$_ IS NOT NULL" }) -join ' OR '
        $statements += "UPDATE $($fk.Group[0].Child) SET $set WHERE $where;"
    }
    return $statements
}

# A failed dump keeps its slim fixups under the same .bad name, so the pair stays together and nothing is left behind.
function Move-DumpToBad([string]$File) {
    Move-Item -LiteralPath $File -Destination "$File.bad" -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath "$File.slim-fixups.sql") {
        Move-Item -LiteralPath "$File.slim-fixups.sql" -Destination "$File.bad.slim-fixups.sql" -Force -ErrorAction SilentlyContinue
    }
}

if ($SelfTest) {
    $root = Join-Path ([System.IO.Path]::GetTempPath()) ('backup-db-selftest-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $root | Out-Null
    try {
        function Add-Fake([string]$Name, [bool]$Sha) {
            Set-Content -LiteralPath (Join-Path $root $Name) -Value 'x'
            if ($Sha) { Set-Content -LiteralPath (Join-Path $root "$Name.sha256") -Value 'x' }
        }
        function Assert-Same($Actual, $Expected, [string]$What) {
            $a = (@($Actual) | Sort-Object) -join ','
            $e = (@($Expected) | Sort-Object) -join ','
            if ($a -ne $e) { throw "SELFTEST FAIL $What`n  expected: $e`n  actual:   $a" }
            Write-Host "  ok  $What"
        }
        $series = 'Sims4Hub_DbBackupSlim'
        $current = "${series}_2026-12-14_v2.dump"
        Add-Fake $current $true                            # the dump this run just made
        Add-Fake "${series}_2026-12-14_v1.dump" $true      # older verified
        Add-Fake "${series}_2026-12-07_v1.dump" $true
        Add-Fake "${series}_2026-12-01_v1.dump" $true
        Add-Fake "${series}_2026-12-10_v1.dump" $false     # partial dump of a killed run: no .sha256
        Add-Fake "${series}_2026-12-11_v1.dump.bad" $false # failed restore check
        Add-Fake 'Sims4Hub_DbBackup_2026-12-01_v1.dump' $true  # full series
        Add-Fake 'Other_DbBackupSlim_2026-12-01_v1.dump' $true # other topic
        Add-Fake 'export.csv' $false
        foreach ($v in @('2026-12-14_v2', '2026-12-14_v1', '2026-12-07_v1', '2026-12-01_v1')) {
            Add-Fake "${series}_$v.dump.slim-fixups.sql" $false   # companion written next to every slim dump
        }
        Add-Fake "${series}_2026-12-11_v1.dump.bad.slim-fixups.sql" $false

        Write-Host '[selftest] Keep 2, the current dump counts as one of the two'
        $plan = Get-RotationPlan $root 'Sims4Hub' 'DbBackupSlim' $current 2
        Assert-Same $plan.Kept @($current, "${series}_2026-12-14_v1.dump") 'kept'
        Assert-Same ($plan.Delete | ForEach-Object { $_.Name }) @("${series}_2026-12-07_v1.dump", "${series}_2026-12-01_v1.dump") 'delete'
        Assert-Same $plan.Unverified @("${series}_2026-12-10_v1.dump") 'unverified is reported, not deleted'

        Write-Host '[selftest] Keep 1 keeps only the current dump, even when the destination path is written differently'
        $odd = ($root -replace '\\', '/') + '/'
        Assert-Same (Resolve-FullPath $odd) $root 'forward slashes and a trailing slash resolve to the same path'
        $plan = Get-RotationPlan (Resolve-FullPath $odd) 'Sims4Hub' 'DbBackupSlim' $current 1
        Assert-Same ($plan.Delete | ForEach-Object { $_.Name }) @("${series}_2026-12-14_v1.dump", "${series}_2026-12-07_v1.dump", "${series}_2026-12-01_v1.dump") 'delete (Keep 1)'
        if ($plan.Delete | Where-Object { $_.Name -eq $current }) { throw 'SELFTEST FAIL the current dump is a delete candidate' }

        Write-Host '[selftest] applying the Keep 2 plan'
        $plan = Get-RotationPlan $root 'Sims4Hub' 'DbBackupSlim' $current 2
        foreach ($old in $plan.Delete) { [void](Remove-RotatedDump $root $old) }
        $left = Get-ChildItem -LiteralPath $root -File | ForEach-Object { $_.Name }
        Assert-Same $left @(
            $current, "$current.sha256", "$current.slim-fixups.sql",
            "${series}_2026-12-14_v1.dump", "${series}_2026-12-14_v1.dump.sha256", "${series}_2026-12-14_v1.dump.slim-fixups.sql",
            "${series}_2026-12-10_v1.dump", "${series}_2026-12-11_v1.dump.bad", "${series}_2026-12-11_v1.dump.bad.slim-fixups.sql",
            'Sims4Hub_DbBackup_2026-12-01_v1.dump', 'Sims4Hub_DbBackup_2026-12-01_v1.dump.sha256',
            'Other_DbBackupSlim_2026-12-01_v1.dump', 'Other_DbBackupSlim_2026-12-01_v1.dump.sha256', 'export.csv'
        ) 'files left after rotation (the .slim-fixups.sql of a rotated dump goes with it)'

        Write-Host '[selftest] slim fixups from a fake foreign key list'
        Assert-Same (Get-SlimFixups @(
                'fk_rag_eval_cases_expected_memory|public.rag_evaluation_cases|expected_memory_id|f',
                'fk_obs_knowledge|public.game_knowledge_source_observations|knowledge_id|f',
                'fk_pair|public.pairs|a|f', 'fk_pair|public.pairs|b|f')) @(
            'UPDATE public.rag_evaluation_cases SET expected_memory_id = NULL WHERE expected_memory_id IS NOT NULL;',
            'UPDATE public.game_knowledge_source_observations SET knowledge_id = NULL WHERE knowledge_id IS NOT NULL;',
            'UPDATE public.pairs SET a = NULL, b = NULL WHERE a IS NOT NULL OR b IS NOT NULL;') 'one UPDATE per constraint, composite keys nulled together'
        Assert-Same @(Get-SlimFixups @()) @() 'no foreign key into a skipped table: no statements'
        $refused = $false
        try { [void](Get-SlimFixups @('fk_req|public.child|ref_id|t')) } catch { $refused = $_.Exception.Message -match 'NOT NULL' }
        if (-not $refused) { throw 'SELFTEST FAIL a NOT NULL referencing column was not refused' }
        Write-Host '  ok  a NOT NULL referencing column is refused'
        Assert-Same (Resolve-SlimPurpose 'DbBackup' $true) @('DbBackupSlim') '-Slim appends Slim'
        Assert-Same (Resolve-SlimPurpose 'DbBackupslim' $true) @('DbBackupslim') '-Slim does not append twice when the suffix is lower case'
        Assert-Same (Resolve-SlimPurpose 'DbBackupSLIM' $true) @('DbBackupSLIM') '-Slim does not append twice when the suffix is upper case'
        $refused = $false
        try { [void](Resolve-SlimPurpose 'DbBackupslim' $false) } catch { $refused = $_.Exception.Message -match 'reserved' }
        if (-not $refused) { throw 'SELFTEST FAIL a lower case Slim purpose without -Slim was not refused' }
        Write-Host '  ok  a Slim purpose in any case without -Slim is refused'
        Write-Host '[selftest] PASSED'
    } catch {
        Write-Host $_.Exception.Message
        Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
        exit 1
    }
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
    exit 0
}

$Purpose = Resolve-SlimPurpose $Purpose $Slim.IsPresent
$Dest = Resolve-FullPath $Dest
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

# Runs one docker command with a deadline (a scheduled task must not hang on a half-started Docker Desktop). A timed
# out command is killed together with its children. Returns ExitCode (-1 timed out, -2 could not start), TimedOut, Output.
function Invoke-Docker([string[]]$Arguments, [int]$TimeoutSec = 60) {
    $stdout = [System.IO.Path]::GetTempFileName()
    try {
        $proc = Start-Process -FilePath 'docker' -ArgumentList $Arguments -WorkingDirectory $repoRoot -NoNewWindow -PassThru `
            -RedirectStandardOutput $stdout -RedirectStandardError "$stdout.err"
        $null = $proc.Handle
        if (-not $proc.WaitForExit($TimeoutSec * 1000)) {
            $procId = $proc.Id
            Invoke-Native { taskkill /PID $procId /T /F 2>&1 | Out-Null }
            return [pscustomobject]@{ ExitCode = -1; TimedOut = $true; Output = "timed out after $TimeoutSec s" }
        }
        $text = (@((Get-Content -LiteralPath $stdout -Raw -ErrorAction SilentlyContinue), (Get-Content -LiteralPath "$stdout.err" -Raw -ErrorAction SilentlyContinue)) -join ' ').Trim()
        return [pscustomobject]@{ ExitCode = $proc.ExitCode; TimedOut = $false; Output = $text }
    } catch {
        return [pscustomobject]@{ ExitCode = -2; TimedOut = $false; Output = $_.Exception.Message }
    } finally {
        Remove-Item -LiteralPath $stdout, "$stdout.err" -ErrorAction SilentlyContinue
    }
}

function Test-ContainerRunning {
    $result = Invoke-Docker @('inspect', '-f', '{{.State.Running}}', $Container) 30
    return ($result.ExitCode -eq 0 -and $result.Output -eq 'true')
}

# A container can be "running" while Postgres still recovers, so readiness is checked on every -StartDb run.
function Wait-DbReady([int]$MaxSeconds) {
    $deadline = (Get-Date).AddSeconds($MaxSeconds)
    do {
        if ((Invoke-Docker @('exec', $Container, 'pg_isready', '-U', $DbUser, '-d', $Database) 15).ExitCode -eq 0) { return $true }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    return $false
}

$startedDb = $false
$rotationError = $null
try {
    if (-not (Test-Path -LiteralPath $Dest)) { New-Item -ItemType Directory -Path $Dest | Out-Null }

    if ($StartDb) {
        if ((Invoke-Docker @('info', '--format', '{{.ServerVersion}}') 30).ExitCode -ne 0) {
            Write-RunLog 'FAILED docker is not reachable (docker info failed or timed out after 30 s); nothing was dumped.'
            Write-Error 'Docker is not reachable. Start Docker Desktop and run the backup again.' -ErrorAction Continue
            exit 2
        }
        if (-not (Test-ContainerRunning)) {
            Write-Host "[backup-db] $Container is not running; starting the db service in $repoRoot"
            # Set before the call: a start that times out may still have started the container, and it must be stopped again.
            $startedDb = $true
            $up = Invoke-Docker @('compose', 'up', '-d', 'db') 300
            if ($up.ExitCode -ne 0) { throw "docker compose up -d db failed (exit $($up.ExitCode)): $($up.Output)" }
        }
        if (-not (Wait-DbReady 120)) { throw "$Container did not accept connections within 120 s." }
        Write-Host "[backup-db] $Container is ready"
    }

    if (-not (Test-ContainerRunning)) { throw "Container $Container is not running. Start it with: docker compose up -d db (or pass -StartDb)" }

    $date = Get-Date -Format 'yyyy-MM-dd'
    $prefix = "${Topic}_${Purpose}_${date}_v"
    # A .bad file keeps its version number taken, so a new dump never reuses the name of a failed one.
    $taken = Get-ChildItem -LiteralPath $Dest -Filter "$prefix*" -ErrorAction SilentlyContinue |
        ForEach-Object { if ($_.Name -match '_v(\d+)\.dump(\.bad)?$') { [int]$Matches[1] } }
    $version = 1 + (($taken | Measure-Object -Maximum).Maximum -as [int])
    $file = Join-Path $Dest "$prefix$version.dump"
    $fileName = Split-Path -Leaf $file

    $excludeArgs = ''
    $fixups = @()
    if ($Slim) {
        $excludeArgs = ($slimExcludedTables | ForEach-Object { " --exclude-table-data=$_" }) -join ''
        # Read from the source catalog before dumping: a NOT NULL reference stops the run before any dump is written.
        $skipped = ($slimExcludedTables | ForEach-Object { "'$_'" }) -join ','
        $fkSql = "select c.conname || '|' || format('%I.%I', n.nspname, r.relname) || '|' || quote_ident(a.attname) || '|' || case when a.attnotnull then 't' else 'f' end " +
            "from pg_constraint c join pg_class r on r.oid = c.conrelid join pg_namespace n on n.oid = r.relnamespace join pg_class t on t.oid = c.confrelid " +
            "cross join lateral unnest(c.conkey) with ordinality as k(attnum, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum " +
            "where c.contype = 'f' and t.relname in ($skipped) and r.relname not in ($skipped) order by c.conname, r.oid, k.ord"
        $fixups = @(Get-SlimFixups @(Invoke-Psql $Database $fkSql))
        Write-Host "[backup-db] slim: $($fixups.Count) foreign key(s) into skipped tables will be nulled after the data load"
    }
    Write-Host "[backup-db] dumping $Database from $Container to $file$(if ($Slim) { ' (slim: no data for ' + ($slimExcludedTables -join ', ') + ')' })"
    $started = Get-Date
    cmd /c "docker exec $Container pg_dump -U $DbUser -d $Database -Fc -Z 6$excludeArgs > `"$file`""
    if ($LASTEXITCODE -ne 0) {
        Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
        throw 'pg_dump failed; the partial file was removed.'
    }
    if ($Slim) {
        $header = "-- Run after the data section of $fileName and before its post-data section (see docs/ops/db-backup-restore.md)."
        Set-Content -LiteralPath "$file.slim-fixups.sql" -Value (@($header) + $fixups) -Encoding ascii
    }
    $size = (Get-Item -LiteralPath $file).Length
    Write-Host ("[backup-db] dump done: {0:N0} bytes in {1:N0} s" -f $size, ((Get-Date) - $started).TotalSeconds)

    $toc = cmd /c "docker exec -i $Container pg_restore --list < `"$file`""
    if ($LASTEXITCODE -ne 0 -or -not $toc) {
        # Keep the file for inspection, but never under a name that looks like a good backup.
        Move-DumpToBad $file
        throw "pg_restore --list could not read the dump; it was renamed to $file.bad"
    }
    $tableData = @($toc | Where-Object { $_ -match ' TABLE DATA ' }).Count
    Write-Host "[backup-db] table of contents OK: $(@($toc).Count) entries, $tableData with table data"

    if ($VerifyRestore) {
        $scratch = 'sims4_restore_check_' + (Get-Date -Format 'yyyyMMddHHmmss')
        Write-Host "[backup-db] restore check into scratch database $scratch"
        try {
            Invoke-Psql 'postgres' "create database $scratch" | Out-Null
            try {
                $started = Get-Date
                $restoreCmd = "docker exec -i $Container pg_restore -U $DbUser -d $scratch --no-owner --exit-on-error"
                if ($Slim) {
                    # The post-data section re-adds the foreign keys into the skipped (empty) tables, so those references
                    # are nulled between data and post-data.
                    foreach ($section in 'pre-data', 'data') {
                        cmd /c "$restoreCmd --section=$section < `"$file`""
                        if ($LASTEXITCODE -ne 0) { throw "pg_restore --section=$section into the scratch database failed." }
                    }
                    cmd /c "docker exec -i $Container psql -U $DbUser -d $scratch -v ON_ERROR_STOP=1 -q < `"$file.slim-fixups.sql`""
                    if ($LASTEXITCODE -ne 0) { throw 'the slim fixups failed in the scratch database.' }
                    cmd /c "$restoreCmd --section=post-data < `"$file`""
                    if ($LASTEXITCODE -ne 0) { throw 'pg_restore --section=post-data into the scratch database failed.' }
                } else {
                    cmd /c "$restoreCmd < `"$file`""
                    if ($LASTEXITCODE -ne 0) { throw 'pg_restore into the scratch database failed.' }
                }
                Write-Host ("[backup-db] restored in {0:N0} s" -f ((Get-Date) - $started).TotalSeconds)
                # The compared tables hold data in slim dumps too; the skipped vector tables are not in the list.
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
        } catch {
            # A dump that failed its restore check must not look like a good backup or take a keep slot.
            Move-DumpToBad $file
            throw "$($_.Exception.Message) The dump was renamed to $file.bad"
        }
    }

    # Only now is the dump verified, so only now does it get its .sha256 (rotation counts dumps that have one).
    # .NET instead of Get-FileHash: Windows PowerShell started from another shell can miss that cmdlet.
    $hasher = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($file)
    try { $sha = -join ($hasher.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) }
    finally { $stream.Dispose(); $hasher.Dispose() }
    Set-Content -LiteralPath "$file.sha256" -Value "$sha  $fileName" -Encoding ascii
    Write-Host "[backup-db] sha256 $sha"

    # Rotation runs last. A failure here must not turn a good backup into a "FAILED backup".
    $kept = @($fileName)
    $deleted = @()
    $unverified = @()
    if ($Keep -gt 0) {
        try {
            $plan = Get-RotationPlan $Dest $Topic $Purpose $fileName $Keep
            $kept = $plan.Kept
            $unverified = $plan.Unverified
            foreach ($name in $unverified) {
                Write-Warning "Left $name alone: it has no .sha256, so it is a partial or unverified dump. Inspect it and delete it by hand."
            }
            foreach ($old in $plan.Delete) {
                $count = Remove-RotatedDump $Dest $old
                $deleted += $old.Name
                Write-Host "[backup-db] rotated out $($old.Name) ($count companion file(s))"
            }
        } catch {
            $rotationError = $_.Exception.Message
        }
    }

    $summary = "file={0} bytes={1} sha256={2} slim={3} keep={4} kept=[{5}] deleted=[{6}] unverified-left=[{7}]" -f $file, $size, $sha, [bool]$Slim, $Keep, ($kept -join ','), ($deleted -join ','), ($unverified -join ',')
    if ($rotationError) {
        Write-RunLog "OK, rotation failed: $rotationError $summary"
        Write-Warning "Backup OK, but rotation failed: $rotationError"
        exit 3
    }
    Write-RunLog "OK $summary"
    Write-Host "[backup-db] OK $file"
} catch {
    Write-RunLog "FAILED $($_.Exception.Message)"
    throw
} finally {
    if ($startedDb) {
        $stop = Invoke-Docker @('compose', 'stop', 'db') 120
        if ($stop.ExitCode -eq 0) {
            Write-Host '[backup-db] stopped the db service this run started'
        } else {
            Write-Warning "Could not stop the db service this run started ($($stop.Output)); stop it by hand: docker compose stop db"
        }
    }
}
