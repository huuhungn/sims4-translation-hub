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

- **Table of contents**: `pg_restore --list` reads the dump; a truncated or corrupt file fails here.
- **Restore check** (`-VerifyRestore`): restores into `sims4_restore_check_<stamp>` in the same container, compares
  row counts of `translations` (all and approved), `project_files`, `lot51_string_sources`, `glossary`,
  `translation_versions` with the live database, then drops the scratch database even when the check fails.
  It needs free space in the Docker disk for a second copy of the database (about 11 GB in December 2026) and
  takes longer than the dump. Stop `web` and `worker` first, or a count can differ because the hub wrote rows
  after the dump started.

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

Restoring over the live database replaces every row. Take a fresh dump first (`-Purpose BeforeRestore`).

```powershell
docker compose stop web worker
# 1. Check the file you are about to restore.
Get-FileHash D:\dev-cold\Sims4Hub_DbBackup_2026-12-14_v1.dump -Algorithm SHA256   # compare with the .sha256 file
# 2. Recreate the database and restore into it (cmd.exe redirection keeps the binary stream intact).
docker exec sims4-db psql -U postgres -c "drop database sims4_translation_hub with (force)"
docker exec sims4-db psql -U postgres -c "create database sims4_translation_hub"
cmd /c "docker exec -i sims4-db pg_restore -U postgres -d sims4_translation_hub --no-owner --exit-on-error < D:\dev-cold\Sims4Hub_DbBackup_2026-12-14_v1.dump"
# 3. Read back.
docker exec sims4-db psql -U postgres -d sims4_translation_hub -Atc "select status, count(*) from translations group by status"
docker compose up -d web worker
```

A practice restore never needs these steps: `-VerifyRestore` does the same into a scratch database.
