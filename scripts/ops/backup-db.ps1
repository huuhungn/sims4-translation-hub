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
       pg_restore runs in a throwaway container that reads the dump from a read-only mount of -Dest;
       When this check fails the dump is renamed to <file>.bad. A slim dump is restored in three passes (pre-data,
       data plus <file>.slim-fixups.sql, post-data), see -Slim;
    4. <file>.sha256 next to the dump, written only after every check above passed. A dump without its .sha256
       is not verified: rotation neither counts nor deletes it;
    5. with -Keep N (N > 0): delete older verified dumps that share this run's <Topic>_<Purpose>_ prefix beyond
       the N newest (this run's dump always counts as kept), with their companion files (<dump>.sha256 and the
       like). Nothing else in the destination is touched. A pinned dump (see below) is skipped. A rotation error
       is logged as "OK, rotation failed" and the script exits with code 3; the new dump itself is good;
    6. with -KeepTotal N (N > 0, default 2) and a full (not -Slim) run with -VerifyRestore: after step 5, delete older
       verified FULL dumps
       of this Topic of any Purpose beyond the N newest across all purposes (this run's dump always counts as kept),
       with their companion files. Newest means the yyyy-MM-dd date in the name, then the file's LastWriteTime.
       Slim dumps, unverified dumps, .bad files, other topics and any other file are never touched, and a -Slim run
       never applies this cap (it has its own, step 7), and neither does a full run without -VerifyRestore (a dump checked only by its table of
       contents, for example a truncated one on a full disk, must not delete dumps that passed a restore check; the
       log line says keep-total=skipped(no-verify-restore)). A cap error is handled like a rotation error (exit code 3).
       A -Keep larger than -KeepTotal is pointless for a full run, so it logs a warning.
    7. with -KeepSlimTotal N (N > 0, default 2) and a -Slim run: after step 5, delete older verified SLIM dumps of this
       Topic of any Purpose beyond the N newest, by the same rules as step 6. Like -Keep it does not need -VerifyRestore.
       Full dumps are never touched. The cap crosses series: two later slim runs also remove the scheduled task's
       restore-checked DbBackupSlim dump. Pin a dump that must stay.
  Pinned dumps: a dump with a companion file <dump>.pin (any content; it records the reason) is never deleted by
  steps 5 to 7 and takes no keep slot in them, so -Keep N, -KeepTotal N and -KeepSlimTotal N still keep N unpinned dumps. The log
  line of a good dump (OK or "OK, rotation failed") lists them as pinned=[...]. Delete the .pin file by hand to let
  rotation handle the dump again.
  Every run appends one line (date, file, size, sha256, kept and deleted files, or the failure) to
  <Dest>\<Topic>_backup.log. With -Keep 0 (the default) no per-series rotation happens, but the total cap (-KeepTotal) still applies to full runs with
  -VerifyRestore; -KeepTotal 0 disables it. It does not register a scheduled task; see docs/ops/db-backup-restore.md.
  Exit codes: 0 ok, 1 backup failed, 2 Docker unreachable, 3 backup ok but rotation or the total cap failed.

.PARAMETER Slim
  Skip the data of semantic_translation_memory, dictionary_reference_embeddings and game_knowledge_base (rebuildable
  from the hub itself). A slim dump always goes into its own series: the purpose gets a "Slim" suffix when it has
  none (DbBackup becomes DbBackupSlim), so -Keep never rotates full dumps. A purpose ending in "Slim" (any letter case) without -Slim
  is rejected for the same reason. Foreign keys from other tables into those three cannot be re-added without the
  referenced rows, so before dumping the script lists them from the source catalog (a NOT NULL referencing column
  stops the run) and writes <dump>.slim-fixups.sql: one UPDATE per key that sets the referencing columns to NULL.
  Restore a slim dump as pre-data, data, that file, post-data. The file is rotated and renamed together with its dump.

.PARAMETER KeepTotal
  Cap on the number of verified full dumps of this Topic across all purposes (default 2, 0 = no cap), applied by full
  runs with -VerifyRestore only (a run without it skips the cap and logs keep-total=skipped(no-verify-restore)). Per-purpose series (PreDeploy, RefactorBase...) never rotate each other, so without this cap every new
  purpose adds dumps forever. Slim dumps are not counted and never deleted by it (see step 6 above).

.PARAMETER KeepSlimTotal
  Cap on the number of verified slim dumps of this Topic across all purposes (default 2, 0 = no cap), applied by every
  -Slim run. Without it a purpose per release (R16z8epSlim, R16z8eqSlim...) adds a dump each time and nothing trims them.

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
    [ValidateRange(0, 1000)][int]$KeepTotal = 2,
    [ValidateRange(0, 1000)][int]$KeepSlimTotal = 2,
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

# A dump with a <dump>.pin companion is pinned: rotation and the total cap never count or delete it.
function Test-DumpPinned([string]$DumpPath) { return (Test-Path -LiteralPath "$DumpPath.pin") }

# Names of this topic's pinned dumps in $Directory, for the log line.
function Get-PinnedDumps([string]$Directory, [string]$Topic) {
    $namePattern = '^' + [regex]::Escape("${Topic}_") + '[A-Za-z0-9-]+_\d{4}-\d{2}-\d{2}_v\d+\.dump$'
    return @(Get-ChildItem -LiteralPath $Directory -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match $namePattern -and (Test-DumpPinned $_.FullName) } | ForEach-Object { $_.Name } | Sort-Object)
}

# Decides what rotation keeps and deletes in $Directory. Only dumps of this series count, and only verified ones (the
# .sha256 is written after all checks passed): a partial dump from a killed run has none, so it takes no keep slot and
# is never deleted. Files of other series, other topics, .bad files and anything else are ignored. A pinned dump
# (<dump>.pin exists) is neither counted nor deleted.
function Get-RotationPlan([string]$Directory, [string]$Topic, [string]$Purpose, [string]$CurrentName, [int]$Keep) {
    $namePattern = '^' + [regex]::Escape("${Topic}_${Purpose}_") + '(\d{4}-\d{2}-\d{2})_v(\d+)\.dump$'
    $verified = @()
    $unverified = @()
    foreach ($item in (Get-ChildItem -LiteralPath $Directory -File -ErrorAction SilentlyContinue)) {
        if ($item.Name -match $namePattern -and $item.Name -ne $CurrentName -and -not (Test-DumpPinned $item.FullName)) {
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

# Decides what the total cap keeps and deletes: verified FULL dumps (purpose without the "Slim" suffix, any letter
# case) of this topic, any purpose; with $Slim the verified slim dumps instead. Versions of different purposes are not comparable, so newest is the date in the
# name, then LastWriteTime. The current dump is never a candidate. Unverified files, .bad files, dumps of the other kind
# (slim or full) and other topics are ignored, and so are pinned dumps (<dump>.pin exists): they take no slot. KeepTotal 0 disables the cap. Purpose has no underscore (see the Purpose parameter pattern), so the name match is unambiguous.
function Get-TotalCapPlan([string]$Directory, [string]$Topic, [string]$CurrentName, [int]$KeepTotal, [bool]$Slim = $false) {
    $namePattern = '^' + [regex]::Escape("${Topic}_") + '([A-Za-z0-9-]+)_(\d{4}-\d{2}-\d{2})_v\d+\.dump$'
    $verified = @()
    foreach ($item in (Get-ChildItem -LiteralPath $Directory -File -ErrorAction SilentlyContinue)) {
        if ($item.Name -match $namePattern -and $item.Name -ne $CurrentName -and
            $Matches[1].EndsWith('Slim', [System.StringComparison]::OrdinalIgnoreCase) -eq $Slim -and
            (Test-Path -LiteralPath "$($item.FullName).sha256") -and -not (Test-DumpPinned $item.FullName)) {
            $verified += [pscustomobject]@{ Name = $item.Name; FullName = $item.FullName; Date = $Matches[2]; Written = $item.LastWriteTime }
        }
    }
    if ($KeepTotal -eq 0) { return [pscustomobject]@{ Kept = @($CurrentName); Delete = @() } }
    $newestFirst = @($verified | Sort-Object -Property @{ Expression = 'Date'; Descending = $true }, @{ Expression = 'Written'; Descending = $true })
    return [pscustomobject]@{
        Kept   = @($CurrentName) + @($newestFirst | Select-Object -First ($KeepTotal - 1) | ForEach-Object { $_.Name })
        Delete = @($newestFirst | Select-Object -Skip ($KeepTotal - 1))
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
    if (Test-DumpPinned $Entry.FullName) { throw "Refusing to delete pinned dump $($Entry.Name) (it has a .pin file)." }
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

        Write-Host '[selftest] total cap across purposes'
        $cur = 'Sims4Hub_PreDeploy_2026-12-14_v1.dump'
        $capFiles = @(
            $cur,
            'Sims4Hub_RefactorBase_2026-12-14_v1.dump', 'Sims4Hub_PreMigration_2026-12-10_v3.dump',
            'Sims4Hub_PreDeploy_2026-12-07_v1.dump', 'Sims4Hub_dbbackup_2026-12-01_v1.dump', 'Sims4Hub_RefactorBase_2026-11-20_v1.dump')
        $capRoot = Join-Path $root 'cap'
        New-Item -ItemType Directory -Path $capRoot | Out-Null
        foreach ($n in $capFiles) { Set-Content -LiteralPath (Join-Path $capRoot $n) -Value 'x'; Set-Content -LiteralPath (Join-Path $capRoot "$n.sha256") -Value 'x' }
        # Same date as the current dump; the current dump is never a candidate, so this one is simply the newest candidate.
        (Get-Item -LiteralPath (Join-Path $capRoot 'Sims4Hub_RefactorBase_2026-12-14_v1.dump')).LastWriteTime = (Get-Date).AddHours(-1)
        # Not touched by the cap: slim (any case), unverified, .bad, other topic, other file, companion files.
        foreach ($n in @('Sims4Hub_PreDeploySlim_2026-11-01_v1.dump', 'Sims4Hub_DbBackupSLIM_2026-11-01_v1.dump', 'Other_PreDeploy_2026-11-01_v1.dump')) {
            Set-Content -LiteralPath (Join-Path $capRoot $n) -Value 'x'; Set-Content -LiteralPath (Join-Path $capRoot "$n.sha256") -Value 'x'
        }
        foreach ($n in @('Sims4Hub_PreMigration_2026-11-02_v1.dump', 'Sims4Hub_PreMigration_2026-11-03_v1.dump.bad', 'export.csv', 'Sims4Hub_PreDeploySlim_2026-11-01_v1.dump.slim-fixups.sql')) {
            Set-Content -LiteralPath (Join-Path $capRoot $n) -Value 'x'
        }
        $capBefore = @(Get-ChildItem -LiteralPath $capRoot -File | ForEach-Object { $_.Name })
        $plan = Get-TotalCapPlan $capRoot 'Sims4Hub' $cur 3
        Assert-Same $plan.Kept @($cur, 'Sims4Hub_RefactorBase_2026-12-14_v1.dump', 'Sims4Hub_PreMigration_2026-12-10_v3.dump') 'KeepTotal 3 keeps the 3 newest across purposes (date, then write time)'
        Assert-Same ($plan.Delete | ForEach-Object { $_.Name }) @('Sims4Hub_PreDeploy_2026-12-07_v1.dump', 'Sims4Hub_dbbackup_2026-12-01_v1.dump', 'Sims4Hub_RefactorBase_2026-11-20_v1.dump') 'older full dumps of any purpose are delete candidates only'
        $plan = Get-TotalCapPlan $capRoot 'Sims4Hub' $cur 1
        Assert-Same (Get-TotalCapPlan $capRoot 'Sims4Hub' $cur $KeepTotal).Kept @($cur, 'Sims4Hub_RefactorBase_2026-12-14_v1.dump') 'the default KeepTotal keeps the 2 newest full dumps across purposes'
        Assert-Same $plan.Kept @($cur) 'KeepTotal 1 keeps only the current dump'
        if ($plan.Delete | Where-Object { $_.Name -eq $cur }) { throw 'SELFTEST FAIL the current dump is a delete candidate of the total cap' }
        foreach ($old in (Get-TotalCapPlan $capRoot 'Sims4Hub' $cur 3).Delete) { [void](Remove-RotatedDump $capRoot $old) }
        $capLeft = @(Get-ChildItem -LiteralPath $capRoot -File | ForEach-Object { $_.Name })
        $capGone = @($capBefore | Where-Object { $capLeft -notcontains $_ })
        Assert-Same $capGone @('Sims4Hub_PreDeploy_2026-12-07_v1.dump', 'Sims4Hub_PreDeploy_2026-12-07_v1.dump.sha256', 'Sims4Hub_dbbackup_2026-12-01_v1.dump', 'Sims4Hub_dbbackup_2026-12-01_v1.dump.sha256', 'Sims4Hub_RefactorBase_2026-11-20_v1.dump', 'Sims4Hub_RefactorBase_2026-11-20_v1.dump.sha256') 'applying the cap removes only old full dumps with their .sha256; slim, unverified, .bad, other topic and other files stay'
        Assert-Same @((Get-TotalCapPlan $capRoot 'Sims4Hub' $cur 3).Delete) @() 'a second run with the cap met deletes nothing'
        Assert-Same @((Get-TotalCapPlan $capRoot 'Sims4Hub' $cur 0).Delete) @() 'KeepTotal 0 disables the cap: nothing is a delete candidate'

        Write-Host '[selftest] slim total cap across purposes'
        $slimRoot = Join-Path $root 'slimcap'
        New-Item -ItemType Directory -Path $slimRoot | Out-Null
        $slimCur = 'Sims4Hub_ExportSlim_2026-12-29_v1.dump'
        $slimOld = @('Sims4Hub_R16bSlim_2026-12-28_v1.dump', 'Sims4Hub_R16aSLIM_2026-12-27_v1.dump')
        $slimSafe = @('Sims4Hub_PreDeploy_2026-12-01_v1.dump', 'Sims4Hub_PinnedSlim_2026-12-01_v1.dump', 'Other_ExportSlim_2026-12-01_v1.dump')
        foreach ($n in (@($slimCur, 'Sims4Hub_R16cSlim_2026-12-28_v1.dump') + $slimOld + $slimSafe)) {
            Set-Content -LiteralPath (Join-Path $slimRoot $n) -Value 'x'; Set-Content -LiteralPath (Join-Path $slimRoot "$n.sha256") -Value 'x'
        }
        (Get-Item -LiteralPath (Join-Path $slimRoot $slimOld[0])).LastWriteTime = (Get-Date).AddHours(-1)
        Set-Content -LiteralPath (Join-Path $slimRoot "$($slimOld[0]).slim-fixups.sql") -Value 'x'
        Set-Content -LiteralPath (Join-Path $slimRoot 'Sims4Hub_PinnedSlim_2026-12-01_v1.dump.pin') -Value 'x'
        Set-Content -LiteralPath (Join-Path $slimRoot 'Sims4Hub_PartialSlim_2026-12-01_v1.dump') -Value 'x'  # no .sha256
        $plan = Get-TotalCapPlan $slimRoot 'Sims4Hub' $slimCur 2 $true
        Assert-Same $plan.Kept @($slimCur, 'Sims4Hub_R16cSlim_2026-12-28_v1.dump') 'KeepSlimTotal 2 keeps the 2 newest slim dumps across purposes'
        Assert-Same ($plan.Delete | ForEach-Object { $_.Name }) $slimOld 'only older slim dumps are deleted; full, pinned, unverified and other-topic dumps stay'
        Assert-Same @((Get-TotalCapPlan $slimRoot 'Sims4Hub' $slimCur 0 $true).Delete) @() 'KeepSlimTotal 0 disables the slim cap'
        Assert-Same (Get-TotalCapPlan $slimRoot 'Sims4Hub' $slimCur 1 $true).Kept @($slimCur) 'KeepSlimTotal 1 keeps only the current dump'
        $slimBefore = @(Get-ChildItem -LiteralPath $slimRoot -File | ForEach-Object { $_.Name })
        foreach ($old in $plan.Delete) { [void](Remove-RotatedDump $slimRoot $old) }
        $slimLeft = @(Get-ChildItem -LiteralPath $slimRoot -File | ForEach-Object { $_.Name })
        Assert-Same @($slimBefore | Where-Object { $slimLeft -notcontains $_ }) @($slimOld[0], "$($slimOld[0]).sha256", "$($slimOld[0]).slim-fixups.sql", $slimOld[1], "$($slimOld[1]).sha256") 'applying the slim cap removes only the older slim dumps with their companions'

        # Two non-current candidates with the same date and the keep boundary between them: the one written later is kept.
        # The later one sorts last by name, so a name-order tie-break would pick the other one.
        $tieRoot = Join-Path $root 'tie'
        New-Item -ItemType Directory -Path $tieRoot | Out-Null
        $tieCur = 'Sims4Hub_PreDeploy_2026-12-14_v1.dump'
        $tieOld = 'Sims4Hub_PreA_2026-12-10_v1.dump'
        $tieNew = 'Sims4Hub_PreZ_2026-12-10_v1.dump'
        foreach ($n in @($tieCur, $tieOld, $tieNew)) { Set-Content -LiteralPath (Join-Path $tieRoot $n) -Value 'x'; Set-Content -LiteralPath (Join-Path $tieRoot "$n.sha256") -Value 'x' }
        (Get-Item -LiteralPath (Join-Path $tieRoot $tieOld)).LastWriteTime = (Get-Date).AddHours(-2)
        (Get-Item -LiteralPath (Join-Path $tieRoot $tieNew)).LastWriteTime = (Get-Date).AddHours(-1)
        $plan = Get-TotalCapPlan $tieRoot 'Sims4Hub' $tieCur 2
        Assert-Same $plan.Kept @($tieCur, $tieNew) 'same date: the dump written later is kept (LastWriteTime tie-break)'
        Assert-Same ($plan.Delete | ForEach-Object { $_.Name }) @($tieOld) 'same date: the dump written earlier is deleted'

        Write-Host '[selftest] pinned dumps (<dump>.pin) survive rotation and the total cap and take no slot'
        $pinRoot = Join-Path $root 'pin'
        New-Item -ItemType Directory -Path $pinRoot | Out-Null
        $pinCur = 'Sims4Hub_PreDeploy_2026-12-24_v1.dump'
        $pinned = 'Sims4Hub_PreDeploy_2026-12-16_v2.dump'          # oldest of its series and of the topic
        $pinnedNew = 'Sims4Hub_PreDeploy_2026-12-23_v1.dump'       # newest candidate: if pins took a slot, it would push an unpinned dump out
        $pinUnpinned = @('Sims4Hub_PreDeploy_2026-12-22_v1.dump', 'Sims4Hub_PreDeploy_2026-12-20_v1.dump', 'Sims4Hub_PreMigration_2026-12-21_v1.dump', 'Sims4Hub_PreDeploy_2026-12-18_v1.dump')
        foreach ($n in (@($pinCur, $pinned, $pinnedNew) + $pinUnpinned)) { Set-Content -LiteralPath (Join-Path $pinRoot $n) -Value 'x'; Set-Content -LiteralPath (Join-Path $pinRoot "$n.sha256") -Value 'x' }
        foreach ($n in @($pinned, $pinnedNew)) { Set-Content -LiteralPath (Join-Path $pinRoot "$n.pin") -Value 'refactor base for baselines' }
        $plan = Get-RotationPlan $pinRoot 'Sims4Hub' 'PreDeploy' $pinCur 2
        Assert-Same $plan.Kept @($pinCur, 'Sims4Hub_PreDeploy_2026-12-22_v1.dump') 'Keep 2 keeps the current dump and the newest unpinned one; the pinned dump takes no slot'
        Assert-Same ($plan.Delete | ForEach-Object { $_.Name }) @('Sims4Hub_PreDeploy_2026-12-20_v1.dump', 'Sims4Hub_PreDeploy_2026-12-18_v1.dump') 'Keep 2 never lists the pinned dump for deletion'
        $plan = Get-RotationPlan $pinRoot 'Sims4Hub' 'PreDeploy' $pinCur 1
        if ($plan.Delete | Where-Object { $_.Name -in @($pinned, $pinnedNew) }) { throw 'SELFTEST FAIL Keep 1 lists the pinned dump for deletion' }
        Write-Host '  ok  Keep 1 never lists the pinned dump for deletion'
        $plan = Get-TotalCapPlan $pinRoot 'Sims4Hub' $pinCur 3
        Assert-Same $plan.Kept @($pinCur, 'Sims4Hub_PreDeploy_2026-12-22_v1.dump', 'Sims4Hub_PreMigration_2026-12-21_v1.dump') 'KeepTotal 3 still keeps 3 unpinned dumps; the pinned dump takes no slot'
        Assert-Same ($plan.Delete | ForEach-Object { $_.Name }) @('Sims4Hub_PreDeploy_2026-12-20_v1.dump', 'Sims4Hub_PreDeploy_2026-12-18_v1.dump') 'KeepTotal 3 never lists the pinned dump for deletion'
        if ((Get-TotalCapPlan $pinRoot 'Sims4Hub' $pinCur 1).Delete | Where-Object { $_.Name -in @($pinned, $pinnedNew) }) { throw 'SELFTEST FAIL KeepTotal 1 lists the pinned dump for deletion' }
        Write-Host '  ok  KeepTotal 1 never lists the pinned dump for deletion'
        foreach ($old in (Get-RotationPlan $pinRoot 'Sims4Hub' 'PreDeploy' $pinCur 1).Delete) { [void](Remove-RotatedDump $pinRoot $old) }
        foreach ($old in (Get-TotalCapPlan $pinRoot 'Sims4Hub' $pinCur 1).Delete) { [void](Remove-RotatedDump $pinRoot $old) }
        Assert-Same @(Get-ChildItem -LiteralPath $pinRoot -File | ForEach-Object { $_.Name }) @($pinCur, "$pinCur.sha256", $pinned, "$pinned.sha256", "$pinned.pin", $pinnedNew, "$pinnedNew.sha256", "$pinnedNew.pin") 'applying Keep 1 and KeepTotal 1 leaves the current dump and the pinned dump with its .sha256 and .pin'
        Assert-Same (Get-PinnedDumps $pinRoot 'Sims4Hub') @($pinned, $pinnedNew) 'the log lists the pinned dumps'
        $refused = $false
        try { [void](Remove-RotatedDump $pinRoot ([pscustomobject]@{ Name = $pinned; FullName = (Join-Path $pinRoot $pinned) })) } catch { $refused = $_.Exception.Message -match 'pinned' }
        if (-not $refused -or -not (Test-Path -LiteralPath (Join-Path $pinRoot $pinned))) { throw 'SELFTEST FAIL Remove-RotatedDump deleted a pinned dump' }
        Write-Host '  ok  Remove-RotatedDump refuses a pinned dump'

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
    # A .bad file keeps its version number taken, so a new dump never reuses the name of a failed one; a .pin left
    # behind by a lost dump does too, or the new dump would be pinned by accident.
    $taken = Get-ChildItem -LiteralPath $Dest -Filter "$prefix*" -ErrorAction SilentlyContinue |
        ForEach-Object { if ($_.Name -match '_v(\d+)\.dump(\.bad|\.pin)?$') { [int]$Matches[1] } }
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
        $leftover = Invoke-Psql 'postgres' "select datname from pg_database where datname like 'sims4\_restore\_check\_%'"
        if ($leftover) {
            Write-Warning "Scratch databases of another run exist: $($leftover -join ', '). If no other backup-db.ps1 is running, remove them (docs/ops/db-backup-restore.md, after a killed run)."
        }
        try {
            Invoke-Psql 'postgres' "create database $scratch" | Out-Null
            try {
                $started = Get-Date
                # pg_restore runs in a throwaway container (same image, same network) with the dump mounted read-only,
                # because `docker exec -i` stdin is slow on Docker Desktop. dd does the reading, 28 KB at a time: every
                # read() on the mount is one request, so pg_restore's own 4 KB reads are slower than the pipe was, and
                # reads of 32 KB and more need a 64 KB kernel buffer that can fail with "Cannot allocate memory".
                $image = Invoke-Native { docker inspect -f '{{.Image}}' $Container }
                if ($LASTEXITCODE -ne 0 -or -not $image) { throw "docker inspect $Container failed." }
                $restoreArgs = @('run', '--rm', '--name', $scratch, '--network', "container:$Container", '-v', "${Dest}:/dump:ro", $image, 'bash', '-c')
                # exec: the exit code and Ctrl+C are not lost in a shell. timeout: when this script is killed, the container
                # keeps running, and this is the only thing that ends a restore that hangs.
                # $fileName and the other values are limited to plain characters by the parameter patterns.
                $restoreCmd = "exec timeout 6h pg_restore -h 127.0.0.1 -w -U $DbUser -d $scratch --no-owner --exit-on-error"
                $restoreInput = "< <(dd if=/dump/$fileName bs=28k status=none)"
                if ($Slim) {
                    # The post-data section re-adds the foreign keys into the skipped (empty) tables, so those references
                    # are nulled between data and post-data.
                    foreach ($section in 'pre-data', 'data') {
                        Invoke-Native { docker @restoreArgs "$restoreCmd --section=$section $restoreInput" }
                        if ($LASTEXITCODE -ne 0) { throw "pg_restore --section=$section into the scratch database failed." }
                    }
                    cmd /c "docker exec -i $Container psql -U $DbUser -d $scratch -v ON_ERROR_STOP=1 -q < `"$file.slim-fixups.sql`""
                    if ($LASTEXITCODE -ne 0) { throw 'the slim fixups failed in the scratch database.' }
                    Invoke-Native { docker @restoreArgs "$restoreCmd --section=post-data $restoreInput" }
                    if ($LASTEXITCODE -ne 0) { throw 'pg_restore --section=post-data into the scratch database failed.' }
                } else {
                    Invoke-Native { docker @restoreArgs "$restoreCmd $restoreInput" }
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
                # Ctrl+C can leave the restore container running; on a normal run --rm already removed it.
                [void](Invoke-Docker @('rm', '-f', '-v', $scratch) 120)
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
    $totalKept = @()
    $totalDeleted = @()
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
    # The full cap is for full runs with -VerifyRestore only: a slim run must never delete a full dump, and a dump checked
    # only by its table of contents (a truncated one can pass it) must not delete dumps that passed a restore check.
    # A cap error is reported like a rotation error, but a rotation error before it does not stop the cap.
    # A slim run caps the slim dumps instead, with or without -VerifyRestore, as -Keep does: the full dumps stay behind it.
    $capLimit = if ($Slim) { $KeepSlimTotal } else { $KeepTotal }
    $capName = if ($Slim) { 'keep-slim-total' } else { 'keep-total' }
    $capLog = if ($capLimit -eq 0) { "$capName=0" } else { 'keep-total=skipped(no-verify-restore)' }
    if ($capLimit -gt 0 -and $Keep -gt $capLimit) {
        Write-Warning "-Keep $Keep is larger than the $capName cap of ${capLimit}: the cap keeps at most $capLimit dumps, so -Keep cannot keep more."
        $capLog += " keep-exceeds-$capName"
    }
    if ($capLimit -gt 0 -and ($Slim -or $VerifyRestore)) {
        try {
            $cap = Get-TotalCapPlan $Dest $Topic $fileName $capLimit $Slim
            $totalKept = $cap.Kept
            foreach ($old in $cap.Delete) {
                $count = Remove-RotatedDump $Dest $old
                $totalDeleted += $old.Name
                Write-Host "[backup-db] total cap rotated out $($old.Name) ($count companion file(s))"
            }
        } catch {
            $rotationError = (@($rotationError, $_.Exception.Message) | Where-Object { $_ }) -join '; '
        }
        $capLog = ('{0}={1} total-kept=[{2}] total-deleted=[{3}]' -f $capName, $capLimit, ($totalKept -join ','), ($totalDeleted -join ',')) + $(if ($Keep -gt $capLimit) { " keep-exceeds-$capName" } else { '' })
    }

    $pinned = Get-PinnedDumps $Dest $Topic
    $summary = "file={0} bytes={1} sha256={2} slim={3} keep={4} kept=[{5}] deleted=[{6}] unverified-left=[{7}] pinned=[{8}] {9}" -f $file, $size, $sha, [bool]$Slim, $Keep, ($kept -join ','), ($deleted -join ','), ($unverified -join ','), ($pinned -join ','), $capLog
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
