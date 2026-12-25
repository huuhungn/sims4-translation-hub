# SCRATCH stack

A restored copy of the hub for every smoke, capture and rehearsal step that must not touch the live stack (refactor
SPEC hard constraint 2). Live is `docker compose` in the main checkout on `127.0.0.1:3000` (web), `5433` (Postgres)
and `16379` (Redis). SCRATCH is `docker-compose.scratch.yml`, standalone (it never extends `docker-compose.yml`),
project `s4hub-scratch`: Postgres `pgvector/pgvector:pg16` on `127.0.0.1:55433` DB `sims4_hub_scratch`, Redis on
`127.0.0.1:56380` (password `SCRATCH_REDIS_PASSWORD` from `.env.scratch`; an `.env.scratch` written before that key
existed needs `down`, which skips the guard for such a file, then `init -Force`), web on `127.0.0.1:3100`, worker; image `sims4-translation-hub:scratch` built from the calling
checkout; env from the gitignored `.env.scratch` (scratch-only secrets, every LLM URL `http://127.0.0.1:1`). Scratch
data may be written freely; it is a copy and its checksum is never a gate.

SCRATCH is one stack per PC: post `claim <wave>: env:SCRATCH` in the refactor tracking issue before `build`, `restore`
or `up`, and `release <wave>: env:SCRATCH` after `down`.

## Commands

Run from a worktree, not the main checkout: the main checkout has the live `.env`, which `npm run db:migrate` would
load (`restore` refuses to migrate there).

```powershell
$s = 'scripts\ops\scratch-stack.ps1'   # each line: powershell -NoProfile -ExecutionPolicy Bypass -File $s <command>
init                    # write .env.scratch from .env.example; -Force replaces it (run down first)
build                   # docker build of this checkout as sims4-translation-hub:scratch
restore [-Dump <path>] [-NoMigrate]
up                      # db, redis, web, worker; waits until :3100 answers
step3 [-CompareTo <dump>.baseline.txt]   # SPEC step-3 queries on sims4_hub_scratch; exit 1 when different
down                    # removes the scratch containers and volumes
guard                   # the guard check alone
selftest                # guard refusals and dump selection on fake inputs; touches no container
```

`restore` without `-Dump` takes the newest dump in `D:\dev-cold` of the full series: named
`Sims4Hub_<Purpose>_<date>_vN.dump`, `.sha256` present, purpose not ending in `Slim` (any case), no
`<dump>.slim-fixups.sql`. A slim dump is refused also with `-Dump` (it needs the multi-pass restore of
[db-backup-restore.md](db-backup-restore.md)). It needs twice the dump size free on D:, stops scratch web and worker,
drops and recreates `sims4_hub_scratch`, restores from a throwaway `s4hub-scratch-restore` container that mounts the
dump folder read-only (see "How a restore reads the dump" in [db-backup-restore.md](db-backup-restore.md); the dump
must be on a local drive), then runs `npm run db:migrate` against SCRATCH unless `-NoMigrate`. Baselines (`MCP-CHECK`,
`NET-CHECK`) always pass the pinned dump `D:\dev-cold\Sims4Hub_PreDeploy_2026-12-16_v2.dump` with `-Dump` (it replaced
the lost `RefactorBase` dump; see `docs/refactor/ROADMAP.md`, "Pinned SCRATCH for baselines").

## `NET-CHECK` page captures

`tests/e2e/capture-network.mjs` (W3-09, also `npm run e2e:capture -- <args>`) drives the workspace, prompts and AI
tasks pages in headless Chromium (Playwright, pinned in `devDependencies`) and compares every `/api/` request and an
aria snapshot after each scripted step with `tests/fixtures/network/<page>.json` and `<page>.aria.json`. It refuses any
base but `http://127.0.0.1:3100` before a browser starts (`--self-test`) and reads the admin password only from
`.env.scratch`. On a fresh pinned restore (`restore -Dump <pinned dump>`, `up`):

```powershell
$env:DATABASE_URL = (Select-String '^DATABASE_URL=(.+)$' .env.scratch).Matches[0].Groups[1].Value
npx tsx scripts/ops/seed-scratch-project.ts --page-fixture
foreach ($page in 'workspace', 'prompts', 'ai-tasks') { node tests/e2e/capture-network.mjs --page $page --base-url http://127.0.0.1:3100 --check }
```

Each page runs once, in that order: the workspace session writes and queues the jobs the AI tasks session opens, so a
second run on the same restore differs, and `--page ai-tasks` alone on a fresh restore fails. `MCP-CHECK` and `NET-CHECK`
each run on their own fresh restore, never one after the other on the same copy: after the page sessions `MCP-CHECK`
differs, and after `MCP-CHECK` the AI tasks list shows the jobs its routes queued and the prompts page counts the rows
they approved. A clean copy shows 8 done AI tasks jobs and a prompts count of 10; 15 done plus 1 failed, or a count of
12, means `MCP-CHECK` used the copy first. Ids, times, dates and durations are normalized; timer-driven requests are
listed once per page under `polled`, the rest once per step, sorted. Without `--check` the fixtures are rewritten.

## Guard

Every command except `init` and `selftest` first reads `docker compose config` of the scratch file and refuses when:
the project is not `s4hub-scratch`; a `POSTGRES_DB` or `DATABASE_URL` does not name a `*_scratch` database; a
published port is 3000, 5433, 6379 or 16379, or not bound to `127.0.0.1`; an image ends in `:local`; an `OLLAMA_*`,
`OPENMODEL_*` or `NINEROUTER_*` URL in `.env.scratch` or a service environment is not `http://127.0.0.1:1`, or one of
the seven LLM URL keys is missing from web or worker (the compose file pins them); any URL equals one in the main
checkout's `.env` or `.env.local` (found with `git rev-parse --git-common-dir`, so it works from a worktree), targets
`host.docker.internal`, or uses a live port on a host that is not a scratch service.

## `DB-ROLLBACK` rehearsal

The roadmap's `DB-ROLLBACK` (rename the failed DB, create, restore, compare step 3), rehearsed on SCRATCH:

```powershell
docker compose -p s4hub-scratch -f docker-compose.scratch.yml --env-file .env.scratch stop web worker   # frees the DB
$db = docker compose -p s4hub-scratch -f docker-compose.scratch.yml --env-file .env.scratch ps -q db
$failed = 'sims4_hub_failed_' + (Get-Date -Format yyyyMMddHHmm) + '_scratch'
docker exec $db psql -U postgres -d postgres -c "alter database sims4_hub_scratch rename to $failed"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\scratch-stack.ps1 restore -Dump <dump> -NoMigrate
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\scratch-stack.ps1 step3 -CompareTo <dump>.baseline.txt
docker exec $db psql -U postgres -d postgres -c "drop database $failed"
```
