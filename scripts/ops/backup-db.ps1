<#
.SYNOPSIS
  Dumps the hub database to D:\dev-cold as <Topic>_<Purpose>_<YYYY-MM-DD>_v<N>.dump, checks the dump, and
  optionally proves it restores.

.DESCRIPTION
  Read-only for the hub database. Steps:
    1. pg_dump -Fc inside the running Postgres container, streamed to the destination file
       (through cmd.exe redirection: Windows PowerShell 5.1 pipes would corrupt the binary stream);
    2. pg_restore --list on the file (the dump's table of contents must parse);
    3. <file>.sha256 next to the dump;
    4. with -VerifyRestore: restore into a scratch database named sims4_restore_check_<stamp> in the same
       container, compare row counts of key tables with the live database, then drop the scratch database.
  It never deletes old dumps. It does not register a scheduled task; see docs/ops/db-backup-restore.md.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -VerifyRestore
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
    [switch]$VerifyRestore
)
$ErrorActionPreference = 'Stop'
$checkTables = @('translations', 'project_files', 'lot51_string_sources', 'glossary', 'translation_versions')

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

$state = Invoke-Native { docker inspect -f '{{.State.Running}}' $Container 2>$null }
if ($state -ne 'true') { throw "Container $Container is not running. Start it with: docker compose up -d db" }
if (-not (Test-Path -LiteralPath $Dest)) { New-Item -ItemType Directory -Path $Dest | Out-Null }

$date = Get-Date -Format 'yyyy-MM-dd'
$prefix = "${Topic}_${Purpose}_${date}_v"
$taken = Get-ChildItem -LiteralPath $Dest -Filter "$prefix*.dump" -ErrorAction SilentlyContinue |
    ForEach-Object { if ($_.BaseName -match '_v(\d+)$') { [int]$Matches[1] } }
$version = 1 + (($taken | Measure-Object -Maximum).Maximum -as [int])
$file = Join-Path $Dest "$prefix$version.dump"

Write-Host "[backup-db] dumping $Database from $Container to $file"
$started = Get-Date
cmd /c "docker exec $Container pg_dump -U $DbUser -d $Database -Fc -Z 6 > `"$file`""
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

Write-Host "[backup-db] OK $file"
