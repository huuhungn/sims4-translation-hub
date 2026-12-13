# Release export: one command

`npm run export:package` replaces the per-round scratch scripts (`export-all.ts.template` + `check_pkg3.py`).
It exports every pack that has approved rows into one `.package`, reads the file back from disk with an
independent DBPF/STBL reader (`scripts/release/package-readback.ts`), compares it with the hub key by key, and
prints a report. It only reads the database.

## Run

The hub runs by hand with Docker Compose; only the `db` service is needed (`docker compose up -d db`).
Run from the repository root so `.env` is picked up (`ADMIN_PASSWORD` and the rest of the app config are required).
`DATABASE_URL` defaults to `localhost:5433`, the port Compose publishes.

```powershell
npm run export:package -- --out D:\dev-cold\sims4-export-20261214
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--out <dir>` | required | Output folder, created when missing. |
| `--variant both\|normal\|test` | `both` | `test` writes the `-TEST` package whose strings start with `[XXXX] ` (the key's last 4 hex digits). |
| `--files <id,id>` | every file with an approved row | Limit the export to some project files (UUIDs). |
| `--force` | off | Overwrite a package that already exists in `--out`. |

## Report

For each variant the command prints, and writes next to the package as `<package>.report.json`:

- size and `sha256` of the file as written to disk;
- packs exported vs STBL tables read back, records, preflight warnings, skipped packs;
- strings in the package vs strings expected, plus approved rows whose source is retired (the exporter leaves them out);
- tables: expected packs with no table (`missing`) and tables that match no pack (`unknown`). Each table is matched to
  its pack through the STBL instance, so the comparison is per pack, not a global key set;
- `missing`: expected key absent from its pack's table (listed as `<pack slug> 0xKEY`);
- `mismatch`: key whose text is not the pack's newest approved text (newest `updated_at`, then `id`, the exporter's
  rule; CR dropped, LF compared as a literal `\n`, the STBL convention);
- `not approved`: key in a pack's table with no approved row in that pack;
- `unmarked` (TEST only): strings left without the marker because it would overflow the 65,535-byte STBL limit.

Exit code 0 means every variant is `OK`: no missing, mismatched or unapproved keys, and exactly one table per exported pack.
Exit code 1 means a check failed or the export was blocked (preflight errors are printed by the exporter).

## Typical round

1. `docker compose up -d db`
2. `npm run export:package -- --out D:\dev-cold\sims4-export-<YYYYMMDD>`
3. Keep the `.package`, `-TEST.package` and both `.report.json` files together; quote the `sha256` in the round notes.
4. `docker compose stop db` when done.

The reader is covered by `npm run test:package-readback` (no database needed; it runs in CI).
