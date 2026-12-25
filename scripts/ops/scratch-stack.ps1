<#
.SYNOPSIS
  Drives the SCRATCH stack (docker-compose.scratch.yml, project s4hub-scratch), a restored copy of the hub for steps
  that must never run against live: init | build | up | restore [-Dump <path>] [-NoMigrate] | step3 [-CompareTo <file>]
  | down | guard | selftest. Every command except init and selftest runs the guard first. See docs/ops/scratch-stack.md.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('init', 'build', 'up', 'restore', 'step3', 'down', 'guard', 'selftest')][string]$Command,
    [ValidatePattern('^[^"&%|<>^]+$')][string]$Dump,
    [switch]$NoMigrate,
    [string]$CompareTo,
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$project = 's4hub-scratch'
$composeFile = Join-Path $repoRoot 'docker-compose.scratch.yml'
$envFile = Join-Path $repoRoot '.env.scratch'
$scratchDb = 'sims4_hub_scratch'
$image = 'sims4-translation-hub:scratch'
$livePorts = @('3000', '5433', '6379', '16379')
$deadUrl = 'http://127.0.0.1:1'
$llmUrlKey = '^(OLLAMA|OPENMODEL|NINEROUTER)_\w*URLS?$'
# Every LLM URL key lib/env.ts or the live compose reads; a missing one would fall back to a real endpoint.
$llmKeys = @('OLLAMA_BASE_URL', 'OLLAMA_DOCKER_BASE_URL', 'OLLAMA_FALLBACK_BASE_URLS', 'OLLAMA_DOCKER_FALLBACK_BASE_URLS', 'OPENMODEL_BASE_URL', 'NINEROUTER_BASE_URL', 'NINEROUTER_DOCKER_BASE_URL')
$dumpDir = 'D:\dev-cold'
$dumpName = '^Sims4Hub_([A-Za-z0-9-]+)_(\d{4}-\d{2}-\d{2})_v(\d+)\.dump$'
$step3Sql = @'
select status, count(*), md5(string_agg(id::text||':'||version||':'||md5(vietnamese_text), ',' order by id))
  from translations group by status;
select count(*), max(id) from translation_versions;
select count(*) from semantic_translation_memory;
select id, created_at from drizzle.__drizzle_migrations order by id;
'@

# Windows PowerShell 5.1 turns a native program's stderr line into a terminating error under 'Stop'.
function Invoke-Native([scriptblock]$Block) { $ErrorActionPreference = 'Continue'; & $Block }

function Read-EnvFile([string]$Path) {
    $map = [ordered]@{}
    if (-not (Test-Path -LiteralPath $Path)) { return $map }
    foreach ($line in (Get-Content -LiteralPath $Path)) {
        if ($line -notmatch '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') { continue }
        $key = $Matches[1]; $v = $Matches[2].Trim()
        # As docker compose: a quoted value is taken as is, an unquoted one loses its ' #...' comment.
        $map[$key] = if ($v -match '^(["''])(.*?)\1') { $Matches[2] } else { ($v -replace '\s+#.*$', '').Trim() }
    }
    return $map
}

function Get-Urls($Values) {
    @($Values | Where-Object { "$_" -match '://' } | ForEach-Object { "$_" -split ',' } |
        ForEach-Object { $_.Trim().TrimEnd('/').ToLowerInvariant() } | Where-Object { $_ })
}

# Pure check of a `docker compose config --format json` object and the .env.scratch values. Returns the refusals.
function Test-ScratchConfig($Config, $ScratchEnv, [string[]]$LiveUrls) {
    $problems = @()
    if ($Config.name -ne $project) { $problems += "project is '$($Config.name)', not $project" }
    $urls = @(Get-Urls @($ScratchEnv.Values))
    $dbUrls = @($ScratchEnv.Keys | Where-Object { $_ -eq 'DATABASE_URL' } | ForEach-Object { $ScratchEnv[$_] })
    foreach ($svc in $Config.services.PSObject.Properties) {
        $s = $svc.Value
        if ("$($s.image)" -match ':local$') { $problems += "service $($svc.Name) uses the :local image" }
        foreach ($p in @($s.ports)) {
            if (-not $p) { continue }
            if ($livePorts -contains "$($p.published)") { $problems += "service $($svc.Name) publishes live port $($p.published)" }
            if ($p.host_ip -ne '127.0.0.1') { $problems += "service $($svc.Name) publishes port $($p.published) on '$($p.host_ip)', not 127.0.0.1" }
        }
        if ($s.environment) {
            foreach ($e in $s.environment.PSObject.Properties) {
                if ($e.Name -eq 'POSTGRES_DB' -and "$($e.Value)" -notmatch '_scratch$') { $problems += "service $($svc.Name) POSTGRES_DB '$($e.Value)' does not end in _scratch" }
                if ($e.Name -eq 'DATABASE_URL') { $dbUrls += "$($e.Value)" }
                if ($e.Name -match $llmUrlKey -and "$($e.Value)" -ne $deadUrl) { $problems += "service $($svc.Name) $($e.Name) is not $deadUrl" }
                $urls += @(Get-Urls @($e.Value))
            }
        }
        if ($svc.Name -notin @('db', 'redis')) {
            foreach ($k in $llmKeys) { if (-not ($s.environment -and $s.environment.PSObject.Properties[$k])) { $problems += "service $($svc.Name) $k is not $deadUrl" } }
        }
    }
    foreach ($u in $dbUrls) {
        if ($u -notmatch '^postgres(ql)?://[^/]+/([A-Za-z0-9_]+)(\?.*)?$' -or $Matches[2] -notmatch '_scratch$') { $problems += "a DATABASE_URL does not name a *_scratch database" }
    }
    foreach ($k in @($ScratchEnv.Keys | Where-Object { $_ -match $llmUrlKey })) {
        if ($ScratchEnv[$k] -ne $deadUrl) { $problems += "$k in .env.scratch is not $deadUrl" }
    }
    foreach ($u in ($urls | Select-Object -Unique)) {
        if ($LiveUrls -contains $u) { $problems += "a scratch URL equals a URL in the main checkout's .env/.env.local" }
        # Live publishes its ports on the host, so the Docker host alias or a live port reaches live from a container.
        if ($u -match '^[a-z0-9+.-]+://(?:[^@/]*@)?([^:/?#]+)(?::(\d+))?') {
            $h = $Matches[1]; $port = $Matches[2]
            if ($h -match '^(host|gateway)\.docker\.internal$|^host-gateway$') { $problems += "a scratch URL targets the Docker host ($h)" }
            if ($port -and $livePorts -contains $port -and $h -notin @($Config.services.PSObject.Properties.Name)) { $problems += "a scratch URL uses live port $port" }
        }
    }
    return @($problems | Select-Object -Unique)
}

# Returns $null for a usable full-series dump, or why it is refused.
function Get-DumpRefusal([string]$Path) {
    $name = Split-Path -Leaf $Path
    if ($name -notmatch $dumpName) { return "$name is not named Sims4Hub_<Purpose>_<date>_vN.dump" }
    if ($Matches[1].EndsWith('Slim', [System.StringComparison]::OrdinalIgnoreCase)) { return "$name is a slim dump (purpose ends in Slim)" }
    if (Test-Path -LiteralPath "$Path.slim-fixups.sql") { return "$name is a slim dump (it has a .slim-fixups.sql)" }
    if (-not (Test-Path -LiteralPath "$Path.sha256")) { return "$name has no .sha256, so it is not a verified dump" }
    return $null
}

function Select-FullDump([string]$Directory) {
    $candidates = @(Get-ChildItem -LiteralPath $Directory -File -Filter 'Sims4Hub_*.dump' -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match $dumpName -and -not (Get-DumpRefusal $_.FullName) } |
        Sort-Object -Property @{ Expression = { ($_.Name -replace $dumpName, '$2') }; Descending = $true }, @{ Expression = 'LastWriteTime'; Descending = $true })
    if ($candidates.Count -eq 0) { throw "No verified full-series dump in $Directory." }
    return $candidates[0].FullName
}

function Invoke-Compose([string[]]$ComposeArgs) {
    Invoke-Native { docker compose -p $project -f $composeFile --env-file $envFile @ComposeArgs }
    if ($LASTEXITCODE -ne 0) { throw "docker compose $($ComposeArgs -join ' ') failed (exit $LASTEXITCODE)." }
}

function Invoke-Guard {
    if (-not (Test-Path -LiteralPath $envFile)) { throw "$envFile is missing; run: scripts\ops\scratch-stack.ps1 init" }
    $commonDir = (Invoke-Native { git -C $repoRoot rev-parse --path-format=absolute --git-common-dir }) | Select-Object -First 1
    if ($LASTEXITCODE -ne 0 -or -not $commonDir) { throw 'git rev-parse --git-common-dir failed; cannot find the main checkout.' }
    $mainCheckout = Split-Path -Parent $commonDir
    $liveUrls = @(Get-Urls (@((Read-EnvFile (Join-Path $mainCheckout '.env')).Values) + @((Read-EnvFile (Join-Path $mainCheckout '.env.local')).Values)))
    # No -p here, so the file's own name: is what the guard checks.
    $json = (Invoke-Native { docker compose -f $composeFile --env-file $envFile config --format json }) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw 'docker compose config failed for the scratch stack.' }
    $problems = @(Test-ScratchConfig ($json | ConvertFrom-Json) (Read-EnvFile $envFile) $liveUrls)
    if ($problems.Count -gt 0) { throw ("[scratch-stack] guard refused:`n  " + ($problems -join "`n  ")) }
    Write-Host "[scratch-stack] guard OK (main checkout $mainCheckout, $($liveUrls.Count) live URL(s) compared)"
}

function Get-DbContainer {
    $id = (Invoke-Native { docker compose -p $project -f $composeFile --env-file $envFile ps -q db }) | Select-Object -First 1
    if (-not $id) { throw 'The scratch db container is not running.' }
    return $id
}

function Invoke-ScratchPsql([string]$Db, [string]$Sql, [switch]$Aligned) {
    $id = Get-DbContainer
    # Aligned: one -c per statement, printed like the saved step-3 baselines; otherwise one unaligned value list.
    $psqlArgs = if ($Aligned) { @($Sql -split ';' | Where-Object { $_.Trim() } | ForEach-Object { '-c'; ($_.Trim() -replace '\s+', ' ') }) } else { @('-Atc', $Sql) }
    $out = Invoke-Native { docker exec $id psql -X -U postgres -d $Db -v ON_ERROR_STOP=1 @psqlArgs }
    if ($LASTEXITCODE -ne 0) { throw "psql failed on $Db." }
    return $out
}

function New-Secret { $b = New-Object byte[] 24; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) }

function Assert-Equal($Actual, $Expected, [string]$What) {
    $a = (@($Actual) | Sort-Object) -join ' | '; $e = (@($Expected) | Sort-Object) -join ' | '
    if ($a -ne $e) { throw "SELFTEST FAIL $What`n  expected: $e`n  actual:   $a" }
    Write-Host "  ok  $What"
}

switch ($Command) {
    'selftest' {
        $good = @'
{"name":"s4hub-scratch","services":{
 "db":{"image":"pgvector/pgvector:pg16","ports":[{"host_ip":"127.0.0.1","published":"55433","target":5432}],
       "environment":{"POSTGRES_DB":"sims4_hub_scratch","POSTGRES_PASSWORD":"x"}},
 "web":{"image":"sims4-translation-hub:scratch","ports":[{"host_ip":"127.0.0.1","published":"3100","target":3000}],
       "environment":{"DATABASE_URL":"postgres://postgres:x@db:5432/sims4_hub_scratch","REDIS_URL":"redis://redis:6379"}}}}
'@
        $env0 = @{ DATABASE_URL = 'postgres://postgres:x@127.0.0.1:55433/sims4_hub_scratch'; OLLAMA_BASE_URL = $deadUrl; OLLAMA_FALLBACK_BASE_URLS = $deadUrl; REDIS_URL = 'redis://127.0.0.1:56380' }
        $live = @(Get-Urls @('postgresql://postgres:postgres@localhost:5433/sims4_translation_hub', 'redis://127.0.0.1:16379/', 'http://host.docker.internal:11434'))
        function Get-Refusals([scriptblock]$Mutate, $EnvMap = $env0) {
            $c = $good | ConvertFrom-Json; $c.services | Add-Member redis ([pscustomobject]@{ image = 'redis:7-alpine' })
            foreach ($k in $llmKeys) { $c.services.web.environment | Add-Member $k $deadUrl }
            & $Mutate $c; @(Test-ScratchConfig $c $EnvMap $live)
        }
        Write-Host '[selftest] guard'
        Assert-Equal (Get-Refusals {}) @() 'the scratch config passes'
        foreach ($port in $livePorts) {
            Assert-Equal (Get-Refusals { param($c) $c.services.web.ports[0].published = $port }) @("service web publishes live port $port") "live port $port is refused"
        }
        Assert-Equal (Get-Refusals { param($c) $c.services.db.ports[0].host_ip = '0.0.0.0' }) @("service db publishes port 55433 on '0.0.0.0', not 127.0.0.1") 'a non-loopback port is refused'
        Assert-Equal (Get-Refusals { param($c) $c.services.web.image = 'sims4-translation-hub:local' }) @('service web uses the :local image') 'the :local image is refused'
        Assert-Equal (Get-Refusals { param($c) $c.name = 'sims4-translation-hub' }) @("project is 'sims4-translation-hub', not s4hub-scratch") 'another project name is refused'
        Assert-Equal (Get-Refusals { param($c) $c.services.db.environment.POSTGRES_DB = 'sims4_translation_hub' }) @("service db POSTGRES_DB 'sims4_translation_hub' does not end in _scratch") 'a non-_scratch POSTGRES_DB is refused'
        Assert-Equal (Get-Refusals { param($c) $c.services.web.environment.DATABASE_URL = 'postgres://postgres:x@db:5432/sims4_translation_hub' }) @('a DATABASE_URL does not name a *_scratch database') 'a non-_scratch DATABASE_URL is refused'
        $envLive = $env0.Clone(); $envLive.REDIS_URL = 'REDIS://127.0.0.1:16379'
        Assert-Equal (Get-Refusals {} $envLive) @("a scratch URL equals a URL in the main checkout's .env/.env.local", 'a scratch URL uses live port 16379') 'a URL from the main checkout .env is refused (case and trailing slash ignored)'
        $envLlm = $env0.Clone(); $envLlm.OLLAMA_FALLBACK_BASE_URLS = 'http://host.docker.internal:11434'
        Assert-Equal (Get-Refusals {} $envLlm) @("OLLAMA_FALLBACK_BASE_URLS in .env.scratch is not $deadUrl", "a scratch URL equals a URL in the main checkout's .env/.env.local", 'a scratch URL targets the Docker host (host.docker.internal)') 'a live LLM URL is refused'
        Assert-Equal (Get-Refusals { param($c) $c.services.web.environment.PSObject.Properties.Remove('OPENMODEL_BASE_URL') }) @("service web OPENMODEL_BASE_URL is not $deadUrl") 'a missing LLM URL key is refused (lib/env.ts default)'
        Assert-Equal (Get-Refusals { param($c) $c.services.web.environment.NINEROUTER_BASE_URL = 'http://localhost:20128/v1' }) @("service web NINEROUTER_BASE_URL is not $deadUrl") 'a compose-level LLM URL is refused'
        Assert-Equal (Get-Refusals { param($c) $c.services.web.environment.REDIS_URL = 'redis://host.docker.internal:16379' }) @('a scratch URL targets the Docker host (host.docker.internal)', 'a scratch URL uses live port 16379') 'a live Redis through the Docker host is refused'
        Write-Host '[selftest] dump selection'
        $root = Join-Path ([System.IO.Path]::GetTempPath()) ('scratch-stack-selftest-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $root | Out-Null
        try {
            function Add-Fake([string]$Name, [switch]$Sha, [switch]$Fixups) {
                $p = Join-Path $root $Name; Set-Content -LiteralPath $p -Value 'x'
                if ($Sha) { Set-Content -LiteralPath "$p.sha256" -Value 'x' }
                if ($Fixups) { Set-Content -LiteralPath "$p.slim-fixups.sql" -Value 'x' }
                return $p
            }
            $base = Add-Fake 'Sims4Hub_RefactorBase_2026-12-14_v1.dump' -Sha
            $slim = Add-Fake 'Sims4Hub_DbBackupSlim_2026-12-20_v1.dump' -Sha -Fixups
            $lower = Add-Fake 'Sims4Hub_dbbackupslim_2026-12-21_v1.dump' -Sha
            $sibling = Add-Fake 'Sims4Hub_Odd_2026-12-22_v1.dump' -Sha -Fixups
            $unverified = Add-Fake 'Sims4Hub_PreMigration_2026-12-23_v1.dump'
            Assert-Equal (Split-Path -Leaf (Select-FullDump $root)) 'Sims4Hub_RefactorBase_2026-12-14_v1.dump' 'default picks the full-series dump over newer slim and unverified dumps'
            $older = Add-Fake 'Sims4Hub_PreMigration_2026-12-13_v9.dump' -Sha
            $newer = Add-Fake 'Sims4Hub_PreDeploy_2026-12-15_v1.dump' -Sha
            Assert-Equal (Split-Path -Leaf (Select-FullDump $root)) 'Sims4Hub_PreDeploy_2026-12-15_v1.dump' 'default picks the newest full-series dump by date'
            Assert-Equal (Get-DumpRefusal $base) $null '-Dump accepts a verified full dump'
            Assert-Equal (Get-DumpRefusal $slim) 'Sims4Hub_DbBackupSlim_2026-12-20_v1.dump is a slim dump (purpose ends in Slim)' '-Dump refuses a slim dump by purpose suffix'
            Assert-Equal (Get-DumpRefusal $lower) 'Sims4Hub_dbbackupslim_2026-12-21_v1.dump is a slim dump (purpose ends in Slim)' '-Dump refuses a lower case slim suffix'
            Assert-Equal (Get-DumpRefusal $sibling) 'Sims4Hub_Odd_2026-12-22_v1.dump is a slim dump (it has a .slim-fixups.sql)' '-Dump refuses a dump with a .slim-fixups.sql sibling'
            Assert-Equal (Get-DumpRefusal $unverified) 'Sims4Hub_PreMigration_2026-12-23_v1.dump has no .sha256, so it is not a verified dump' '-Dump refuses a dump without .sha256'
            [void]$older; [void]$newer
            $envPath = Join-Path $root 'env'; Set-Content -LiteralPath $envPath -Value @('REDIS_URL=redis://127.0.0.1:16379 # live', 'A="x # y" # c')
            $parsed = Read-EnvFile $envPath
            Assert-Equal @($parsed.REDIS_URL, $parsed.A) @('redis://127.0.0.1:16379', 'x # y') 'an inline .env comment is dropped, a quoted # is kept'
        } catch { Write-Host $_.Exception.Message; Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue; exit 1 }
        Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host '[selftest] PASSED'
        exit 0
    }
    'init' {
        if ((Test-Path -LiteralPath $envFile) -and -not $Force) { throw "$envFile exists; pass -Force to replace it (new secrets; run down first)." }
        $dbPassword = New-Secret; $redisPassword = New-Secret
        $set = @{
            DATABASE_URL = "postgres://postgres:$dbPassword@127.0.0.1:55433/$scratchDb"; REDIS_URL = "redis://:$redisPassword@127.0.0.1:56380"
            REDIS_PASSWORD = $redisPassword; REDIS_HOST_PORT = '56380'; ADMIN_PASSWORD = New-Secret; ADMIN_SESSION_SECRET = New-Secret
        }
        $lines = foreach ($line in (Get-Content -LiteralPath (Join-Path $repoRoot '.env.example'))) {
            if ($line -match '^([A-Za-z_][A-Za-z0-9_]*)=') {
                $key = $Matches[1]
                if ($key -match $llmUrlKey) { "$key=$deadUrl"; continue }
                if ($set.ContainsKey($key)) { "$key=$($set[$key])"; continue }
                if ($key -match '(_API_KEY|_TOKEN)$') { "$key="; continue }
            }
            $line
        }
        $lines = @('# SCRATCH stack env, written by scripts/ops/scratch-stack.ps1 init. Scratch-only secrets; never live values.') + $lines +
            @('', '# Scratch stack only', "SCRATCH_DB_PASSWORD=$dbPassword", "SCRATCH_REDIS_PASSWORD=$redisPassword", 'SIMS4_HUB_URL=http://127.0.0.1:3100')
        Set-Content -LiteralPath $envFile -Value $lines -Encoding ascii
        Write-Host "[scratch-stack] wrote $envFile"
        Invoke-Guard
    }
    'guard' { Invoke-Guard }
    'build' {
        Invoke-Guard
        $sha = (Invoke-Native { git -C $repoRoot rev-parse HEAD }) | Select-Object -First 1
        Invoke-Native { docker build -t $image --label "org.opencontainers.image.revision=$sha" $repoRoot }
        if ($LASTEXITCODE -ne 0) { throw 'docker build failed.' }
        Write-Host "[scratch-stack] built $image at $sha"
    }
    'up' {
        Invoke-Guard
        Invoke-Native { docker image inspect $image *> $null }
        if ($LASTEXITCODE -ne 0) { throw "$image does not exist; run: scripts\ops\scratch-stack.ps1 build" }
        Invoke-Compose @('up', '-d', '--no-build')
        $deadline = (Get-Date).AddSeconds(180)
        do {
            try { Invoke-WebRequest -Uri 'http://127.0.0.1:3100/' -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 5 | Out-Null; $ok = $true }
            catch { $r = $_.Exception.Response; $ok = [bool]($r -and [int]$r.StatusCode -lt 500) }
            if ($ok) { Write-Host '[scratch-stack] web answers on http://127.0.0.1:3100'; break }
            Start-Sleep -Seconds 3
        } while ((Get-Date) -lt $deadline)
        if (-not $ok) { throw 'scratch web did not answer on http://127.0.0.1:3100 within 180 s.' }
    }
    'restore' {
        Invoke-Guard
        if ($Dump) {
            $Dump = (Resolve-Path -LiteralPath $Dump).Path
            $refusal = Get-DumpRefusal $Dump
            if ($refusal) { throw "[scratch-stack] refused: $refusal. A slim dump needs the multi-pass restore of docs/ops/db-backup-restore.md." }
        } else { $Dump = Select-FullDump $dumpDir }
        if (-not $NoMigrate -and ((Test-Path -LiteralPath (Join-Path $repoRoot '.env')) -or (Test-Path -LiteralPath (Join-Path $repoRoot '.env.local')))) {
            throw "$repoRoot has a .env or .env.local that db:migrate would load; run restore from a worktree."
        }
        $size = (Get-Item -LiteralPath $Dump).Length
        $free = (Get-PSDrive D).Free
        if ($free -lt 2 * $size) { throw ("D: has {0:N1} GB free; restoring this dump needs at least {1:N1} GB." -f ($free / 1GB), (2 * $size / 1GB)) }
        Write-Host ("[scratch-stack] restoring {0} ({1:N1} GB; D: {2:N1} GB free)" -f $Dump, ($size / 1GB), ($free / 1GB))
        Invoke-Compose @('up', '-d', '--no-build', '--wait', 'db', 'redis')
        Invoke-Compose @('stop', 'web', 'worker')
        Invoke-ScratchPsql 'postgres' "drop database if exists $scratchDb with (force)" | Out-Null
        Invoke-ScratchPsql 'postgres' "create database $scratchDb" | Out-Null
        $id = Get-DbContainer
        $started = Get-Date
        # As backup-db.ps1: a throwaway container reads the dump from a read-only mount with dd (28 KB reads, see
        # there) and pipes it to pg_restore; `docker exec -i` stdin is slow on Docker Desktop.
        $image = Invoke-Native { docker inspect -f '{{.Image}}' $id }
        if ($LASTEXITCODE -ne 0 -or -not $image) { throw 'docker inspect of the scratch db container failed.' }
        # One name per stack, so a container left by a killed run is removed before the next one starts.
        $restoreName = "$project-restore"
        Invoke-Native { docker rm -f -v $restoreName *> $null }
        try {
            # The leaf name matched $dumpName above, so it is safe inside the bash command.
            $restoreCmd = "exec timeout 6h pg_restore -h 127.0.0.1 -w -U postgres -d $scratchDb --no-owner --exit-on-error < <(dd if=/dump/$(Split-Path -Leaf $Dump) bs=28k status=none)"
            Invoke-Native { docker run --rm --name $restoreName --network "container:$id" -v "$(Split-Path -Parent $Dump):/dump:ro" $image bash -c $restoreCmd }
            if ($LASTEXITCODE -ne 0) { throw 'pg_restore into the scratch database failed.' }
        } finally {
            Invoke-Native { docker rm -f -v $restoreName *> $null }
        }
        Write-Host ("[scratch-stack] restored in {0:N0} s" -f ((Get-Date) - $started).TotalSeconds)
        if (-not $NoMigrate) {
            $dbPassword = (Read-EnvFile $envFile)['SCRATCH_DB_PASSWORD']
            $env:DATABASE_URL = "postgres://postgres:$dbPassword@127.0.0.1:55433/$scratchDb"
            $started = Get-Date
            Push-Location $repoRoot
            try { Invoke-Native { npm run db:migrate } } finally { Pop-Location; Remove-Item Env:DATABASE_URL }
            if ($LASTEXITCODE -ne 0) { throw 'npm run db:migrate against SCRATCH failed.' }
            Write-Host ("[scratch-stack] migrated in {0:N0} s" -f ((Get-Date) - $started).TotalSeconds)
        }
        Write-Host "[scratch-stack] restore done; start web and worker with: scripts\ops\scratch-stack.ps1 up"
    }
    'step3' {
        Invoke-Guard
        $out = @(Invoke-ScratchPsql $scratchDb $step3Sql -Aligned | ForEach-Object { "$_".TrimEnd() })
        $out | ForEach-Object { Write-Host $_ }
        if ($CompareTo) {
            $lines = @(Get-Content -LiteralPath $CompareTo | ForEach-Object { $_.TrimEnd() })
            $start = [array]::FindIndex([string[]]$lines, [Predicate[string]] { param($l) $l.StartsWith('====') })
            $expected = @($lines | Select-Object -Skip ($start + 1))
            # Sorted lines: `group by status` has no ORDER BY, so its row order depends on the plan.
            $norm = { param($x) $a = [string[]]@(@($x) | Where-Object { "$_".Trim() }); [Array]::Sort($a, [StringComparer]::Ordinal); $a -join "`n" }
            if ((& $norm $out) -ne (& $norm $expected)) { Write-Host "[scratch-stack] step3 DIFFERENT from $CompareTo"; exit 1 }
            Write-Host "[scratch-stack] step3 EQUAL to $CompareTo"
        }
    }
    'down' {
        if ((Test-Path -LiteralPath $envFile) -and -not (Read-EnvFile $envFile).SCRATCH_REDIS_PASSWORD) {
            # An .env.scratch from before W1-03 fails compose interpolation (guard and down alike). down only removes
            # the fixed -p project, so skip the guard and give compose a placeholder the removal never uses.
            Write-Host "[scratch-stack] $envFile has no SCRATCH_REDIS_PASSWORD; skipping the guard for down (run init -Force next)"
            $env:SCRATCH_REDIS_PASSWORD = 'unused-by-down'
        } else { Invoke-Guard }
        Invoke-Compose @('down', '-v', '--remove-orphans')
        Write-Host '[scratch-stack] scratch containers and volumes removed'
    }
}
