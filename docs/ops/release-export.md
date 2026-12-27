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
| `--files <id,id>` | every game pack with an approved row | Limit the export to some project files (UUIDs). Mod files are never in the default set. |
| `--override <mod.package>` | off | Mod translation: needs `--files` with one mod file. See below. |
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

Exit code 0 means every variant is `OK`: no missing, mismatched or unapproved keys, no key in two tables with different
texts (`key conflicts`, listed as `<pack> / <pack> 0xKEY`), and exactly one table per exported pack.
For a key conflict: when the game dropped one of the two strings, set that source's `source_lifecycle` in
`lot51_string_sources` to `missing`; when both are still in the game, give them the same translation.
Exit code 1 means a check failed or the export was blocked (preflight errors are printed by the exporter).

## Pronouns

Many premade Sims store English pronouns in the save ("she|her|her|hers|herself|"). The game prints them wherever a
string has a `{N.SimPronoun...}` token or a gender branch equal to an entry of its pronoun dictionary, so Vietnamese
sentences about those Sims showed English words. The exporter rewrites the text of the package only, not the hub rows
(`domain/stbl/pronoun-branches.ts`): tokens become `{MN...}{FN...}` branches and the five dictionary entries get
no-break spaces. A tool that compares a package with hub rows must apply the same function. Pronouns a player types in
Create-a-Sim no longer reach sentences.

## Mod translations (`--override`)

A mod already ships its own English string table with the same keys the hub translates. Two tables with the same
keys leave the winner to chance, so a mod is exported as an override of the mod's own table instead:

```powershell
npm run export:package -- --out D:\dev-cold\sims4-export-<YYYYMMDD>-s4cl --files <mod file uuid> `
  --override C:\Users\User\dev\lab\Sims4CommunityLibrary\Release\Sims4CommunityLib\sims4communitylib.package
```

- The package `!<mod>.vi-VN.l10n.package` (and `-TEST`) holds one table per English table of the mod (locale byte
  `0x00`), with the mod's exact type, group and instance. Every key of the mod's table is kept: approved keys carry
  the hub text, the rest keep the mod's text, since the override replaces the whole table.
- The game keeps the first copy of a resource it loads and loads packages in name order, so the leading `!` makes the
  override win. Put it in the same folder as the mod. This is the convention of PlumbBuddy's Parlay
  (`!<mod>.<locale>.l10n.package`, `PlumbBuddy/Services/Translation/Parlay.cs`).
- The report checks every key against the hub (translated keys) or the mod, byte for byte (other keys), and fails on
  keys the mod's table does not have (`extra`) and on approved keys the mod no longer has (`notInMod`,
  `unusedHubKeys`: re-import the mod's strings first). The TEST variant fails when no translated key has the marker.
- The text itself comes from the hub's normal exporter (preflight, normalization, test markers).
- The workspace page does the same for a mod project: its ".package" and test ".package" buttons ask for the mod's
  own `.package` and send it to `POST /api/workspace/export` (multipart `file_id`, `mod`, `test=1`). The download is
  same override as the CLI's, and the request fails instead of downloading when the readback check fails. That check
  compares against the exporter's own text, not an independent query as the CLI does, so release builds still go
  through the CLI and its report. The STBL button still exports the hub's own table.

## Typical round

1. `docker compose up -d db`
2. `npm run export:package -- --out D:\dev-cold\sims4-export-<YYYYMMDD>`
3. Keep the `.package`, `-TEST.package` and both `.report.json` files together; quote the `sha256` in the round notes.
4. `docker compose stop db` when done.

The reader is covered by `npm run test:package-readback` (no database needed; it runs in CI).
