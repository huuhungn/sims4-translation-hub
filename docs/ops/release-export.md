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
- keys in the package vs approved keys in the hub, plus approved rows whose source is retired (the exporter leaves them out);
- `missing`: approved key (active source) absent from the package;
- `mismatch`: key whose package text is none of its approved texts (CR dropped, LF compared as a literal `\n`, the STBL convention);
- `not approved`: package key with no approved row;
- `unmarked` (TEST only): strings left without the marker because it would overflow the 65,535-byte STBL limit.

Exit code 0 means every variant is `OK`: no missing, mismatched or unapproved keys and one table per pack.
Exit code 1 means a check failed or the export was blocked (preflight errors are printed by the exporter).

## Typical round

1. `docker compose up -d db`
2. `npm run export:package -- --out D:\dev-cold\sims4-export-<YYYYMMDD>`
3. Keep the `.package`, `-TEST.package` and both `.report.json` files together; quote the `sha256` in the round notes.
4. `docker compose stop db` when done.

The reader is covered by `npm run test:package-readback` (no database needed; it runs in CI).
