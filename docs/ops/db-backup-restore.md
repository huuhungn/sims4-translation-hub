# Database backup and restore check

`scripts/ops/backup-db.ps1` dumps the hub database to `D:\dev-cold` and checks the dump. It only reads the hub
database; with `-VerifyRestore` it also restores into a throwaway database and drops it afterwards.
`-Slim` skips the data of the regenerable vector tables, `-Keep N` trims old dumps and `-StartDb` brings the
database container up (and down again) by itself, so the whole thing can run unattended from a scheduled task.

## File naming

`<Topic>_<Purpose>_<YYYY-MM-DD>_v<N>.dump`, for example `Sims4Hub_DbBackup_2026-12-14_v1.dump`.
`N` starts at 1 and goes up for each extra dump on the same day, so nothing is overwritten. Each dump gets a
`<file>.sha256` next to it. By default old dumps are never deleted; `-Keep N` (below) rotates them. A slim dump
(`-Slim`) without an explicit `-Purpose` is named `Sims4Hub_DbBackupSlim_<date>_v<N>.dump`, so rotation never
mixes slim and full dumps.

Every run appends one line to `<Dest>\Sims4Hub_backup.log` (`<Topic>_backup.log`): date, file, size in bytes,
sha256, whether it was slim, `-Keep`, the dumps kept and the dumps deleted, or `FAILED` with the reason.

## Run by hand

The hub runs by hand with Docker Compose; only the `db` container (`sims4-db`) has to be up.

```powershell
docker compose up -d db
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1                 # dump + table of contents check + sha256
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -VerifyRestore  # also a full restore check
```

Parameters (all optional): `-Container sims4-db`, `-Database sims4_translation_hub`, `-DbUser postgres`,
`-Dest D:\dev-cold`, `-Topic Sims4Hub`, `-Purpose DbBackup` (use another purpose such as `BeforeImport` for a
one-off safety dump before a risky change), plus the switches below.

### Slim dumps (`-Slim`)

The full dump is about 7 GB, most of it embeddings that the hub can rebuild. `-Slim` passes
`--exclude-table-data` for exactly three tables: `semantic_translation_memory`, `dictionary_reference_embeddings`
and `game_knowledge_base`. Their schema (and indexes) is still in the dump; their rows are not. Everything else
is dumped in full: `translations`, `translation_versions`, glossary, suggestions, audit tables and
`lot51_string_sources`. With `-VerifyRestore` the row-count comparison covers only the tables that have data in the
dump (the three skipped tables are not compared). Use a full dump (no `-Slim`) before a risky import or restore
when you want the vectors too.

### Rotation (`-Keep N`)

`-Keep 0` (the default) keeps everything. With `-Keep N` the script, only after the new dump passed the table of
contents check (and the restore check when `-VerifyRestore` is set), deletes dumps with the same
`<Topic>_<Purpose>_` prefix beyond the `N` newest, together with their companion files (`<dump>.sha256`). This
run's dump always counts as one of the `N`. Other purposes, other topics and every other file are never touched.
The new dump is written before the old ones are removed, so the disk needs room for `N + 1` dumps while it runs.

### Unattended run (`-StartDb`)

With `-StartDb`, if the db container is not running the script runs `docker compose up -d db` in the repo root
(found from the script's location), waits up to 120 s for `pg_isready`, and runs `docker compose stop db` at the
end, only when this run started it (a database that was already up stays up). If Docker itself does not answer
(`docker info` fails or takes longer than 30 s) the script writes a `FAILED` line to the log and exits with
code 2 instead of hanging. Other failures exit with code 1.

### Recommended weekly command

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -Slim -Keep 2 -StartDb -VerifyRestore
```

That keeps the two newest slim dumps, proves the newest restores, and leaves the database container as it found it.
The restore check still needs free Docker disk for a second copy of the (slim) database.

What the checks mean:

- **Table of contents**: `pg_restore --list` reads the dump's header and table of contents. A damaged start of file
  fails here (the file is then renamed to `.bad`), but the check does not read the table data: a file cut short
  later still passes. Only `-VerifyRestore` proves the data restores.
- **Restore check** (`-VerifyRestore`): restores into `sims4_restore_check_<stamp>` in the same container, compares
  row counts of `translations` (all and approved), `project_files`, `lot51_string_sources`, `glossary`,
  `translation_versions` with the live database, then drops the scratch database even when the check fails.
  It needs free space in the Docker disk for a second copy of the database (about 11 GB in December 2026 for a
  full dump, less for a slim one). Stop `web` and `worker` first, or a count can differ because the hub wrote rows
  after the dump started.

Reference run, 2026-12-14 (11 GB database): `Sims4Hub_DbBackup_2026-12-14_v1.dump`, 7.08 GB, dump 22 min, table of
contents 381 entries (30 with table data), restore check 13 min with every counted table equal (translations
167,228, approved 167,228, project_files 113, lot51_string_sources 3,408,906, translation_versions 1,233,430).

## Schedule it (by hand, not done by the repo)

The repo ships the script only. To run it on a schedule, register a task yourself, for example weekly on Sunday
at 03:30 while the machine is on:

```powershell
$repo = 'C:\Users\User\dev\lab\sims4-translation-hub'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$repo\scripts\ops\backup-db.ps1`" -Slim -Keep 2 -StartDb -VerifyRestore" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3:30am
Register-ScheduledTask -TaskName 'Sims4Hub-DbBackup' -Action $action -Trigger $trigger -Description 'Weekly slim hub pg_dump to D:\dev-cold'
```

With `-StartDb` the task starts the database itself and stops it again; without Docker running it logs the failure
and exits with code 2. Without `-StartDb` it fails when `sims4-db` is not running. Remove it with
`Unregister-ScheduledTask -TaskName Sims4Hub-DbBackup`.

## Restore for real

Restore into a new database first and swap names only after it reads back, so a failed restore never leaves the
hub without a database. Take a fresh dump first (`-Purpose BeforeRestore`).

```powershell
$dump = 'D:\dev-cold\Sims4Hub_DbBackup_2026-12-14_v1.dump'
# 1. Check the file you are about to restore against its .sha256.
(Get-FileHash $dump -Algorithm SHA256).Hash.ToLowerInvariant(); Get-Content "$dump.sha256"
# 2. Restore into a new database (cmd.exe redirection keeps the binary stream intact).
docker exec sims4-db psql -U postgres -c "create database sims4_translation_hub_new"
cmd /c "docker exec -i sims4-db pg_restore -U postgres -d sims4_translation_hub_new --no-owner --exit-on-error < $dump"
# 3. Read back before touching the live database.
docker exec sims4-db psql -U postgres -d sims4_translation_hub_new -Atc "select status, count(*) from translations group by status"
# 4. Swap: stop the app, keep the old database under another name, put the new one in place.
docker compose stop web worker
docker exec sims4-db psql -U postgres -c "alter database sims4_translation_hub rename to sims4_translation_hub_old"
docker exec sims4-db psql -U postgres -c "alter database sims4_translation_hub_new rename to sims4_translation_hub"
docker compose up -d web worker
# 5. Drop sims4_translation_hub_old only after the hub has been checked.
```

If step 2 or 3 fails, drop `sims4_translation_hub_new`; the live database was never touched.
A practice restore never needs these steps: `-VerifyRestore` does the same into a scratch database.

## After restoring a slim dump: rebuild the skipped tables

A slim dump restores `semantic_translation_memory`, `dictionary_reference_embeddings` and `game_knowledge_base`
empty. The hub runs without them (semantic and dictionary context just return nothing), and each is refilled
through the normal paths once `web` and `worker` are up (the worker also runs Ollama embedding, so Ollama has to be
up). The POST routes are the ones behind the buttons in the UI, so they need the admin session.

| Table | How to rebuild |
| --- | --- |
| `semantic_translation_memory` | `POST /api/semantic-memory/backfill-approved` (body `{"limit": 500}`, also the semantic backfill button on `/knowledge-base` and `/prompts`) queues approved translations that have no semantic row to the `semantic-index` worker queue. At most 500 per call: repeat until `foundMissing` is 0. |
| `dictionary_reference_embeddings` | `POST /api/dictionary/reference-reindex` (body `{"mode": "new"}`; `GET` shows progress) queues the dictionary reference index on the `dictionary-reference-index` queue. Use `resume` for an interrupted run and `stale` for rows with an old embedding version. It is also on `/prompts`. |
| `game_knowledge_base` | `POST /api/etl/knowledge-sync` (body `{"action": "upsert_and_embed"}`, the default; `dry_run` first to see counts) from `/knowledge-base`. It rebuilds the rows from the game XML/STBL sources and embeds them, so the XML root and STBL path configured for the hub must still exist; wiki rows need `sync_wiki_full` with the wiki dump. |

Check progress on `/ai-tasks` (queues) and `/knowledge-base`. Take a full dump (no `-Slim`) once everything is
rebuilt if you want the vectors in an off-machine copy.
