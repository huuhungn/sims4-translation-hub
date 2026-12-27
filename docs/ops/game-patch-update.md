# Game patch update: translate only the delta

When the game gets a patch or a new pack, only its new and changed English strings need translating.
`npm run delta:game-patch` compares this build's strings with the previous extraction and writes just those rows,
in the TS4 Extractor CSV format the hub's source import already reads.

## 1. Copy the game's string packages

Copy every `Strings_ENG_US.package` from the game folder, keeping the relative layout
(`Data\Client\...`, `EP01\...`, `Delta\EP01\...`), into a folder named after the game build, for example
`D:\dev-cache\sims4-game-strings\1.130.60.1030\game`. The game build is the file version of
`Game\Bin\TS4_x64.exe`. Work on the copy; never point the script at the live install.

```powershell
$game = 'E:\Games\The Sims 4'          # the install folder
$build = (Get-Item "$game\Game\Bin\TS4_x64.exe").VersionInfo.FileVersion
$dest = "D:\dev-cache\sims4-game-strings\$build\game"
Get-ChildItem -LiteralPath $game -Recurse -Filter Strings_ENG_US.package | ForEach-Object {
  $rel = $_.FullName.Substring($game.Length).TrimStart('\')
  New-Item -ItemType Directory -Force (Split-Path "$dest\$rel") | Out-Null
  Copy-Item -LiteralPath $_.FullName -Destination "$dest\$rel"
}
```

## 2. Compute the delta

```powershell
# Usual case: compare with the snapshot the previous run wrote.
npm run delta:game-patch -- --game D:\dev-cache\sims4-game-strings\<new build>\game `
  --baseline D:\dev-cache\sims4-game-strings\<previous build>\delta\game-english.csv `
  --out D:\dev-cache\sims4-game-strings\<new build>\delta

# First run, or no snapshot kept: compare with the hub's active English sources (read-only; needs the db container).
npm run delta:game-patch -- --game <...>\game --baseline db --out <...>\delta

# Or with the previous build's package copies.
npm run delta:game-patch -- --game <new>\game --baseline <previous>\game --out <new>\delta
```

Output in `--out`:

| File | Content |
| --- | --- |
| `new.csv` | keys this build adds, with text (blank strings left out) |
| `changed.csv` | keys whose English text changed, under the baseline's pack tag so the import updates the existing source; only CRLF vs LF and whitespace at the ends are ignored, spacing inside the text counts |
| `removed.csv` | keys the baseline had and this build does not (the hub keeps them; when another pack reuses such a key the export reports a key conflict: set that old source's `source_lifecycle` in `lot51_string_sources` to `missing`) |
| `game-english.csv` | every English string of this build: keep it, it is the next run's `--baseline` |
| `summary.json` | counts, `newByPack`, and `blankSkipped` (new or changed keys whose text is blank) |

Layers are read in the game's order, later wins: pack files, then `Delta_LE`, then `Delta`.
The reader handles the game's RefPack-compressed packages (`scripts/release/package-readback.ts`).

## 3. Load and translate only the delta

1. Start the hub by hand (`docker compose up -d`), open `/upload`, and import `new.csv` and `changed.csv` as
   TS4 Extractor source files. Approved rows whose source text changed show up under the workspace's
   source-changed filter; re-review those.
2. Translate and review only those rows in the workspace.
3. Export and verify the release package: `npm run export:package -- --out D:\dev-cold\sims4-export-<YYYYMMDD>`
   (see `release-export.md`).

## Reference run

Build 1.130.60.1030 against the hub database on 2026-12-14: 265 package files, 167,259 game strings,
167,222 hub sources; new 0, changed 0, blank skipped 46, removed 9. The hub already covers that build.

Tests: `npm run test:game-patch-delta` (no database; runs in CI).
