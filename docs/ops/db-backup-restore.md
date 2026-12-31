# Database backup and restore check

`scripts/ops/backup-db.ps1` dumps the hub database to `D:\dev-cold` and checks the dump. It only reads the hub
database; with `-VerifyRestore` it also restores into a throwaway database and drops it afterwards.
`-Slim` skips the data of the regenerable vector tables, `-Keep N` trims old dumps of one series, `-KeepTotal N` caps all full dumps, `-KeepSlimTotal N` caps all slim dumps and `-StartDb` brings the
database container up (and down again) by itself, so the whole thing can run unattended from a scheduled task.

## File naming

`<Topic>_<Purpose>_<YYYY-MM-DD>_v<N>.dump`, for example `Sims4Hub_DbBackup_2026-12-14_v1.dump`.
`N` starts at 1 and goes up for each extra dump on the same day, so nothing is overwritten. Each dump gets a
`<file>.sha256` next to it. `-Keep N` (below) rotates one series; `-KeepTotal N` (default 2) caps the verified full dumps of the topic across all purposes and `-KeepSlimTotal N` (default 2) the slim ones. A slim dump
(`-Slim`) always goes into its own series: the purpose gets a `Slim` suffix (`DbBackup` becomes `DbBackupSlim`,
`BeforeImport` becomes `BeforeImportSlim`), so rotation can never touch full dumps. A purpose that already ends in
`Slim` (in any letter case) is rejected without `-Slim`, and `-Slim` does not append a second suffix to it.

The `.sha256` is written last, after the table of contents check and the restore check (when requested), so a dump
with a `.sha256` is a verified dump. A dump whose restore check failed is renamed to `<file>.bad`.

Every run appends one line to `<Dest>\Sims4Hub_backup.log` (`<Topic>_backup.log`): date, file, size in bytes,
sha256, whether it was slim, `-Keep`, the dumps kept and the dumps deleted, `-KeepTotal` with the dumps the total cap kept and deleted, the pinned dumps (`pinned=[...]`, see below), or `FAILED` with the reason.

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

Two foreign keys point into those tables, both nullable with `ON DELETE SET NULL`:
`rag_evaluation_cases.expected_memory_id` and `game_knowledge_source_observations.knowledge_id`. Without the
referenced rows they cannot be re-added, so a one-pass restore fails. Before dumping, the script reads every such key
from the live catalog (a NOT NULL referencing column stops the run before any file is written) and writes
`<dump>.slim-fixups.sql` next to the dump: one `UPDATE <child> SET <column> = NULL WHERE <column> IS NOT NULL;` per
key. The child rows stay; only the dangling reference is cleared, which is what `ON DELETE SET NULL` would do. The
file is rotated with its dump and renamed to `<file>.bad.slim-fixups.sql` when the dump is renamed to `.bad`.
`-VerifyRestore` restores a slim dump in three passes: `pg_restore --section=pre-data`, `--section=data`, the
fixups file, then `--section=post-data`.

### Rotation (`-Keep N`)

`-Keep 0` (the default) keeps everything in the series; `-KeepTotal` (default 2, full runs with `-VerifyRestore`) and `-KeepSlimTotal` (default 2, slim runs), see the next sections, still cap the dumps across purposes. With `-Keep N` the script, only after the new dump passed the table of
contents check (and the restore check when `-VerifyRestore` is set), deletes verified dumps (those that have a
`.sha256`) with the same `<Topic>_<Purpose>_` prefix beyond the `N` newest, together with their companion files
(`<dump>.sha256`). This run's dump always counts as one of the `N`. A dump without a `.sha256` (for example a
partial file from a killed run) takes no keep slot and is not deleted: the script warns and logs it so you can look
at it. Other purposes, other topics, `.bad` files and every other file are never touched. The destination may be
written any way (`D:/dev-cold`, a relative path, a trailing slash); it is resolved to one full path first. The new
dump is written before the old ones are removed, so the disk needs room for `N + 1` dumps while it runs.

If rotation itself fails after a good backup, the log line starts with `OK, rotation failed` and the script exits
with code 3 (the new dump is fine; the old ones were not all removed).

### Total cap (`-KeepTotal N`)

Every purpose is its own series, so `-Keep` never trims `PreDeploy` against `RefactorBase` and the destination fills
up (a full dump is about 9.7 GB). `-KeepTotal N` (default 2, range 0 to 1000) therefore also caps all verified full
dumps of this run's `<Topic>`, whatever their purpose. It runs after the per-series rotation, only after a full
(not `-Slim`) dump that was checked with `-VerifyRestore` (a dump that passed only the table of contents check, for
example a truncated one on a full disk, must not delete dumps that passed a restore check), and keeps the `N` newest, ordered by the `yyyy-MM-dd` date in the file name and then by the
file's last write time (version numbers of different purposes are not comparable). This run's dump always counts as
one of the `N`; older ones are deleted with their companion files. Never touched: slim dumps (a purpose ending in
`Slim`, any letter case; they have their own cap, see below), dumps without a `.sha256`, `.bad` files, other
topics and any other file. A slim run never applies the cap, so it can never delete a full dump; a full run without `-VerifyRestore` skips it
and logs `keep-total=skipped(no-verify-restore)`. `-KeepTotal 0` turns the
cap off. `-Keep` larger than `-KeepTotal` cannot keep more than `-KeepTotal` full dumps: the script warns and adds
`keep-exceeds-keep-total` to the log line. A cap failure is handled like a rotation failure (`OK, rotation failed`, exit code 3).

### Slim cap (`-KeepSlimTotal N`)

A purpose per release (`R16z8epSlim`, `R16z8eqSlim`, ...) starts a new series each time, so `-Keep` never trimmed them:
79 slim dumps took 61 GB in nine days. Every `-Slim` run therefore keeps only the `N` newest verified slim dumps
of the topic across all purposes (default 2, 0 turns it off), by the same rules as the total cap. It needs no
`-VerifyRestore`, like `-Keep`, and never deletes a full dump. The log line shows `keep-slim-total=N` with the dumps
kept and deleted. The cap crosses series, so two later slim runs also remove the scheduled task's restore-checked
`DbBackupSlim` dump, even when those runs had no `-VerifyRestore`. To keep one slim dump longer, pin it.

### Pinned dumps (`<dump>.pin`)

A dump that must outlive both rotations (for example the refactor base that the `MCP-CHECK` and `NET-CHECK` baselines
were captured on, see `docs/refactor/ROADMAP.md`, "Pinned SCRATCH for baselines") gets a companion file
`<dump>.pin` next to it, for example `Sims4Hub_PreDeploy_2026-12-16_v2.dump.pin`. Its content is free text: one line
with the reason and the date it was pinned. While the `.pin` file exists, none of `-Keep`, `-KeepTotal` and `-KeepSlimTotal` deletes
the dump, and none counts it: they still keep `N` unpinned dumps, so a pinned dump costs
disk space on top of the cap (about 9.7 GB for a full one). The log line of every good dump (`OK` or `OK, rotation failed`) lists the
topic's pinned dumps as `pinned=[...]`. Do not rename a pinned dump (the `.pin` file is matched by name). To unpin, delete the `.pin` file by
hand; the next run then rotates the dump like any other. A `.pin` left behind by a lost dump keeps its version number
taken, so a new dump never gets that name and its pin by accident.

Back up the database only through this script. Do not write plain `pg_dump` or `.sql` dumps into `D:\dev-cold`: they
bypass the verification and both rotations, and a plain dump of this database is about 25 GB.

### Unattended run (`-StartDb`)

With `-StartDb`, if the db container is not running the script runs `docker compose up -d db` in the repo root
(found from the script's location). Whether it started the container or found it running, it then waits up to 120 s
for `pg_isready` (a running container can still be recovering). At the end it runs `docker compose stop db`, only
when this run started it (a database that was already up stays up). The `docker info`, `docker inspect`,
`pg_isready` and `compose up` calls have a deadline (30 s, 30 s, 15 s per try, 300 s), so a half-started Docker
cannot hang the start. The dump, the restore, `pg_restore --list` and the `psql` calls (row counts, scratch
database create and drop) have none; they rely on the scheduled task's 2-hour limit (see below). If Docker itself does not answer, the script writes a `FAILED` line to the log and exits with
code 2.

Exit codes: 0 ok, 1 backup failed, 2 Docker unreachable, 3 backup ok but rotation or the total cap failed.

### Self-check of the rotation selection

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -SelfTest
```

Builds a temp folder of fake files (the new dump, older verified dumps, a partial dump without `.sha256`, a `.bad`
dump, a full-series dump, another topic, a csv), checks what rotation keeps and deletes (including `-Keep 1` with a
differently written destination path, and the `.slim-fixups.sql` companions), applies it, checks the total cap
(mixed purposes, ordering by date then write time with a same-date tie-break between two candidates, slim, unverified, `.bad`, other-topic and other files untouched,
the current dump never a delete candidate, `-KeepTotal 0` deleting nothing), checks the slim cap the same way, checks the fixup statements
generated from a fake foreign key list (including the NOT NULL refusal), checks the Slim purpose guard in any letter
case, checks that pinned dumps survive both `-Keep` and `-KeepTotal` without taking a slot (and that
`Remove-RotatedDump` refuses one), and prints `[selftest] PASSED`. It never
touches Docker or the real destination.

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
  after the dump started. `pg_restore` runs in a throwaway container named after the scratch database (same image as
  the db container, same network), see "How a restore reads the dump"; `-Dest` must be a folder on a local drive that
  Docker Desktop can mount.

### How a restore reads the dump

`pg_restore` does not get the file through `docker exec -i ... < dump`: that stdin path is the slow part on Docker
Desktop (the session waits on `ClientRead`, issue #98). A throwaway container mounts the dump folder read-only and
runs `pg_restore ... < <(dd if=/dump/<name> bs=28k status=none)` against `127.0.0.1` in the db container's network
(the image trusts local connections, so no password is passed). Keep the read size:

- The mount does not cache: every `read()` is one request to Windows. `pg_restore <file>` reads 4 KB at a time and was
  often slower than the old pipe, so there is no `pg_restore -j` here (it needs the file itself as input).
- A read of 32 KB or more makes the Linux kernel allocate a 64 KB contiguous buffer, which fails under memory pressure
  (`Cannot allocate memory`; `page allocation failure: order:4` in `dmesg`). `cat` and `dd bs=4M` both hit this.

If `dd` fails, `pg_restore` reports `could not read from input file: end of file` and exits 1; `dd`'s own message is
the line above it.

Measured on 2026-12-25 with the CPU at 100%, the slim dump `Sims4Hub_PreDeploySlim_2026-12-25_v1.dump` (833 MB) into
a throwaway Postgres, the whole restore took 2073 s through the pipe (another restore was running too) and 733 s with
`dd`: the `data` section went from 1460 s to 158 s, and most of what is left is `post-data` (index builds, 564 s),
which reading faster does not change. Times on this PC vary several fold with its load, so compare runs made back to
back.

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
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 2) -StartWhenAvailable
Register-ScheduledTask -TaskName 'Sims4Hub-DbBackup' -Action $action -Trigger $trigger -Settings $settings -Description 'Weekly slim hub pg_dump to D:\dev-cold'
```

The execution time limit stops a run that hangs inside `pg_dump`, the restore check or a `psql` call (these calls
have no deadline of their own); `-StartWhenAvailable` runs a missed Sunday as soon as the machine is on.

When Task Scheduler kills a run at the limit, the script's `finally` block does not run. Up to four things can be
left behind. Clean up in this order, because the database can only be dropped while the db container is up:

1. The restore container `sims4_restore_check_<stamp>`. It goes on restoring without the script, for six hours at
   most: `docker rm -f -v <name>`.
2. The scratch database of the same name: `docker exec sims4-db psql -U postgres -c "drop database <name> with (force)"`.
   The next run with `-VerifyRestore` warns when one is still there.
3. The db container still up, when this run started it with `-StartDb`: `docker compose stop db` in the repo root.
4. A partial `.dump` without a `.sha256`: sweep it as described in the next section.

### Sweep partial dumps by hand

The script never deletes a dump without a `.sha256`; it only warns and logs it. After a killed or failed run, list
them and decide yourself:

```powershell
Get-ChildItem D:\dev-cold -Filter '*.dump' | Where-Object { -not (Test-Path "$($_.FullName).sha256") } | Select-Object Name, Length, LastWriteTime
Get-Content D:\dev-cold\Sims4Hub_backup.log -Tail 20
```

A `.dump` without a `.sha256` whose run is not still going (check that no `backup-db.ps1` process is running) and
whose log line says `FAILED` or is missing is a partial dump: delete it by hand with `Remove-Item`, together with a
`<dump>.slim-fixups.sql` of the same name if there is one. Leave `.bad` files until you have looked at why the
restore check failed.

With `-StartDb` the task starts the database itself and stops it again; without Docker running it logs the failure
and exits with code 2. Without `-StartDb` it fails when `sims4-db` is not running. Remove the task with
`Unregister-ScheduledTask -TaskName Sims4Hub-DbBackup`.

## Restore for real

Restore into a new database first and swap names only after it reads back, so a failed restore never leaves the
hub without a database. First pin the dump you are about to restore (`Set-Content "$dump.pin" 'restore target'`), because
the total cap could delete it when the next step makes a new dump, then take a fresh dump (`-Purpose BeforeRestore`).
Delete the `.pin` file when the restore is done.

```powershell
$dump = 'D:\dev-cold\Sims4Hub_DbBackup_2026-12-14_v1.dump'
# 1. Check the file you are about to restore against its .sha256.
(Get-FileHash $dump -Algorithm SHA256).Hash.ToLowerInvariant(); Get-Content "$dump.sha256"
# 2. Restore into a new database (see "How a restore reads the dump").
docker exec sims4-db psql -U postgres -c "create database sims4_translation_hub_new"
$run = 'run', '--rm', '--network', 'container:sims4-db', '-v', "$(Split-Path -Parent $dump):/dump:ro",
  (docker inspect -f '{{.Image}}' sims4-db), 'bash', '-c'
$restore = 'exec pg_restore -h 127.0.0.1 -w -U postgres -d sims4_translation_hub_new --no-owner --exit-on-error'
$from = "< <(dd if=/dump/$(Split-Path -Leaf $dump) bs=28k status=none)"
docker @run "$restore $from"
# 3. Read back before touching the live database.
docker exec sims4-db psql -U postgres -d sims4_translation_hub_new -Atc "select status, count(*) from translations group by status"
#    A dump carries no planner statistics and no visibility map: without this, each row count of the workspace reads
#    all 1.3 GB of lot51_string_sources (2027-01-01 on live: 606 ms before, 45 ms after).
docker exec sims4-db psql -U postgres -d sims4_translation_hub_new -c "vacuum (analyze, parallel 0)"
# 4. Swap: stop the app, keep the old database under another name, put the new one in place.
docker compose stop web worker
docker exec sims4-db psql -U postgres -c "alter database sims4_translation_hub rename to sims4_translation_hub_old"
docker exec sims4-db psql -U postgres -c "alter database sims4_translation_hub_new rename to sims4_translation_hub"
docker compose up -d web worker
# 5. Drop sims4_translation_hub_old only after the hub has been checked.
```

For a slim dump (`...Slim_...dump`) the single `pg_restore` of step 2 becomes four commands, because the foreign keys into the skipped
tables must be added after the references to them are cleared. Stop at the first one that fails (`$LASTEXITCODE`):

```powershell
$dump = 'D:\dev-cold\Sims4Hub_DbBackupSlim_2026-12-14_v1.dump'
docker exec sims4-db psql -U postgres -c "create database sims4_translation_hub_new"
# $run, $restore and $from as in step 2 above.
docker @run "$restore --section=pre-data $from"
docker @run "$restore --section=data $from"
cmd /c "docker exec -i sims4-db psql -U postgres -d sims4_translation_hub_new -v ON_ERROR_STOP=1 -q < `"$dump.slim-fixups.sql`""
docker @run "$restore --section=post-data $from"
```

Then continue with step 3 and the swap, and rebuild the skipped tables (next section).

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
| `game_knowledge_base` | `POST /api/etl/knowledge-sync` (body `{"action": "upsert_and_embed"}`, the default; `dry_run` first to see counts) from `/knowledge-base`. It rebuilds the rows from the game XML/STBL sources and embeds them, so the XML root and STBL path configured for the hub must still exist; wiki rows need `sync_wiki_full` with the wiki dump, and that action is refused unless the body also has `"confirmFullSnapshot": true`. |

Check progress on `/ai-tasks` (queues) and `/knowledge-base`. Take a full dump (no `-Slim`) once everything is
rebuilt if you want the vectors in an off-machine copy.
