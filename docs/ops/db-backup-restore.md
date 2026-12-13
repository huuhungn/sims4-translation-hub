# Database backup and restore check

`scripts/ops/backup-db.ps1` dumps the hub database to `D:\dev-cold` and checks the dump. It only reads the hub
database; with `-VerifyRestore` it also restores into a throwaway database and drops it afterwards.

## File naming

`<Topic>_<Purpose>_<YYYY-MM-DD>_v<N>.dump`, for example `Sims4Hub_DbBackup_2026-12-14_v1.dump`.
`N` starts at 1 and goes up for each extra dump on the same day, so nothing is overwritten. Each dump gets a
`<file>.sha256` next to it. Old dumps are never deleted by the script; prune by hand when the disk needs it.

## Run by hand

The hub runs by hand with Docker Compose; only the `db` container (`sims4-db`) has to be up.

```powershell
docker compose up -d db
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1                 # dump + table of contents check + sha256
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -VerifyRestore  # also a full restore check
```

Parameters (all optional): `-Container sims4-db`, `-Database sims4_translation_hub`, `-DbUser postgres`,
`-Dest D:\dev-cold`, `-Topic Sims4Hub`, `-Purpose DbBackup` (use another purpose such as `BeforeImport` for a
one-off safety dump before a risky change).

What the checks mean:

- **Table of contents**: `pg_restore --list` reads the dump's header and table of contents. A damaged start of file
  fails here (the file is then renamed to `.bad`), but the check does not read the table data: a file cut short
  later still passes. Only `-VerifyRestore` proves the data restores.
- **Restore check** (`-VerifyRestore`): restores into `sims4_restore_check_<stamp>` in the same container, compares
  row counts of `translations` (all and approved), `project_files`, `lot51_string_sources`, `glossary`,
  `translation_versions` with the live database, then drops the scratch database even when the check fails.
  It needs free space in the Docker disk for a second copy of the database (about 11 GB in December 2026). Stop `web` and `worker` first, or a count can differ because the hub wrote rows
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
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$repo\scripts\ops\backup-db.ps1`"" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3:30am
Register-ScheduledTask -TaskName 'Sims4Hub-DbBackup' -Action $action -Trigger $trigger -Description 'Weekly hub pg_dump to D:\dev-cold'
```

The task fails (and writes nothing) when `sims4-db` is not running, so start the container first or pair the
task with `docker compose up -d db`. Remove it with `Unregister-ScheduledTask -TaskName Sims4Hub-DbBackup`.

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
