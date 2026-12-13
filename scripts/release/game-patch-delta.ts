/**
 * Game patch delta: which English strings are new or changed since the last extraction, so only those get translated.
 *
 *   npm run delta:game-patch -- --game D:\dev-cache\sims4-game-strings\<build>\game --baseline <previous>\game-english.csv --out <dir>
 *   npm run delta:game-patch -- --game <dir> --baseline db --out <dir>        (first run: compare with the hub's sources)
 *
 * --game      folder with copies of the game's Strings_ENG_US.package files, laid out like the game folder
 *             (Data/Client for the base game, EP01/..., Delta/EP01/...). The game install is never read in place.
 * --baseline  the game-english.csv a previous run wrote, a folder of package copies from the previous build,
 *             or "db" for the hub's active English sources (read-only).
 * --out       output folder: game-english.csv (this build's snapshot, the next run's baseline), new.csv and
 *             changed.csv (TS4 Extractor format: Key,Pack,Locale,Source Text, ready for the hub's source import),
 *             removed.csv, summary.json.
 * Only storage noise is ignored: CRLF vs LF and whitespace at the ends of a string. Any other edit, including spaces
 * or line breaks inside the text, counts as a change; new or changed
 * strings that are blank have nothing to translate and are only counted (blankSkipped).
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Papa from 'papaparse';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { hexKey, readPackageStbls } from './package-readback';

const LOG = '[game-patch-delta]';
const STRINGS_FILE = 'strings_eng_us.package';

export type StringTable = Map<number, { pack: string; text: string }>;

/** The hub's pack tag: BASE_GAME for Data/Client (and the base game's Delta layers), else the folder: EP01, GP05... */
export function packName(relativeFile: string): string {
  const parts = relativeFile.split(/[\\/]/).slice(0, -1).filter((p) => !['delta', 'delta_le'].includes(p.toLowerCase()));
  return parts.length === 0 || ['data', 'bg'].includes(parts[0].toLowerCase()) ? 'BASE_GAME' : parts[0].toUpperCase();
}

/** Later layers win: pack files, then Delta_LE (an older patch layer), then Delta (the current patch layer). */
export function layerOrder(relativeFile: string): number {
  const parts = relativeFile.toLowerCase().split(/[\\/]/);
  return parts.includes('delta') ? 2 : parts.includes('delta_le') ? 1 : 0;
}

function findStringPackages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return findStringPackages(full);
    return name.toLowerCase() === STRINGS_FILE ? [full] : [];
  });
}

export function readGameFolder(dir: string): { files: number; strings: StringTable } {
  const files = findStringPackages(dir)
    .map((full) => ({ full, rel: path.relative(dir, full) }))
    .sort((a, b) => layerOrder(a.rel) - layerOrder(b.rel) || a.rel.localeCompare(b.rel));
  const strings: StringTable = new Map();
  for (const { full, rel } of files) {
    const pack = packName(rel);
    for (const resource of readPackageStbls(readFileSync(full))) {
      for (const [key, text] of resource.strings) strings.set(key, { pack, text });
    }
  }
  return { files: files.length, strings };
}

export function readSnapshot(csvText: string): StringTable {
  const parsed = Papa.parse<Record<string, string>>(csvText.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
  if (parsed.errors.length > 0) throw new Error(`Baseline CSV: ${parsed.errors[0].message} (row ${parsed.errors[0].row}).`);
  const missing = ['Key', 'Source Text'].filter((field) => !parsed.meta.fields?.includes(field));
  if (missing.length > 0) throw new Error(`Baseline CSV lacks the ${missing.join(' and ')} column(s).`);
  const strings: StringTable = new Map();
  for (const [i, row] of parsed.data.entries()) {
    if (row.Locale && row.Locale !== 'English') continue;
    const key = Number.parseInt(row.Key, 16);
    if (!Number.isInteger(key)) throw new Error(`Baseline CSV row ${i + 2}: '${row.Key}' is not a hex key.`);
    strings.set(key, { pack: row.Pack ?? '', text: row['Source Text'] ?? '' });
  }
  return strings;
}

// Storage noise only (CRLF, leading or trailing whitespace); spacing inside the text is content and is compared as is.
const squash = (text: string) => text.replace(/\r\n?/g, '\n').trim();

/** New and changed keys hold text to translate; blank strings (the game ships some) have nothing and are only counted. */
export function diffTables(current: StringTable, baseline: StringTable) {
  const keys = [...current.keys()].sort((a, b) => a - b);
  const differs = keys.filter(
    (key) => !baseline.has(key) || squash(baseline.get(key)!.text) !== squash(current.get(key)!.text)
  );
  const blank = (key: number) => squash(current.get(key)!.text) === '';
  return {
    added: differs.filter((key) => !baseline.has(key) && !blank(key)),
    changed: differs.filter((key) => baseline.has(key) && !blank(key)),
    blank: differs.filter(blank),
    removed: [...baseline.keys()].filter((key) => !current.has(key)).sort((a, b) => a - b),
  };
}

function writeExtractorCsv(file: string, keys: number[], table: StringTable) {
  const rows = keys.map((key) => [hexKey(key), table.get(key)!.pack, 'English', table.get(key)!.text]);
  writeFileSync(file, `${Papa.unparse({ fields: ['Key', 'Pack', 'Locale', 'Source Text'], data: rows }, { newline: '\n' })}\n`);
}

async function readDbBaseline(): Promise<StringTable> {
  loadLocalEnvFile();
  process.env.DATABASE_URL ||= 'postgresql://postgres:postgres@localhost:5433/sims4_translation_hub';
  const { sql } = await import('drizzle-orm');
  const { db } = await import('../../db');
  const rows = (await db.execute(sql`
    select instance_id, pack, value from lot51_string_sources
    where lang = 'English' and coalesce(source_lifecycle, 'active') = 'active'
    order by instance_id, pack
  `)) as unknown as { instance_id: string; pack: string; value: string }[];
  const strings: StringTable = new Map();
  for (const row of rows) strings.set(Number.parseInt(row.instance_id, 16), { pack: row.pack, text: row.value });
  return strings;
}

async function main() {
  const { values } = parseArgs({ options: { game: { type: 'string' }, baseline: { type: 'string' }, out: { type: 'string' } } });
  if (!values.game || !values.baseline || !values.out) throw new Error('--game, --baseline and --out are required.');

  const game = readGameFolder(path.resolve(values.game));
  if (game.strings.size === 0) throw new Error(`No ${STRINGS_FILE} strings found under ${values.game}.`);

  let baseline: StringTable;
  let baselineLabel = values.baseline;
  if (values.baseline === 'db') {
    baseline = await readDbBaseline();
    baselineLabel = 'hub database (active English sources)';
  } else if (statSync(values.baseline).isDirectory()) {
    baseline = readGameFolder(path.resolve(values.baseline)).strings;
  } else {
    baseline = readSnapshot(readFileSync(values.baseline, 'utf8'));
  }
  if (baseline.size === 0) throw new Error(`The baseline ${baselineLabel} has no English strings.`);

  const { added, changed, blank, removed } = diffTables(game.strings, baseline);
  const out = path.resolve(values.out);
  if (path.resolve(values.baseline) === path.join(out, 'game-english.csv')) {
    throw new Error('--out would overwrite the baseline snapshot; write this build to its own folder.');
  }
  mkdirSync(out, { recursive: true });
  writeExtractorCsv(path.join(out, 'game-english.csv'), [...game.strings.keys()].sort((a, b) => a - b), game.strings);
  writeExtractorCsv(path.join(out, 'new.csv'), added, game.strings);
  // A changed key keeps the baseline's pack: the hub keys sources by (instance, pack, locale), so a different pack
  // would add a second source row instead of flagging the existing approved row as source-changed.
  const changedRows: StringTable = new Map(
    changed.map((key) => [key, { pack: baseline.get(key)!.pack || game.strings.get(key)!.pack, text: game.strings.get(key)!.text }])
  );
  writeExtractorCsv(path.join(out, 'changed.csv'), changed, changedRows);
  writeExtractorCsv(path.join(out, 'removed.csv'), removed, baseline);

  const byPack: Record<string, number> = {};
  for (const key of added) byPack[game.strings.get(key)!.pack] = (byPack[game.strings.get(key)!.pack] ?? 0) + 1;
  const summary = {
    game: path.resolve(values.game),
    baseline: baselineLabel,
    packageFiles: game.files,
    gameStrings: game.strings.size,
    baselineStrings: baseline.size,
    new: added.length,
    changed: changed.length,
    blankSkipped: blank.length,
    removed: removed.length,
    newByPack: Object.fromEntries(Object.entries(byPack).sort(([a], [b]) => a.localeCompare(b))),
  };
  writeFileSync(path.join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);

  console.log(`${LOG} package files ${summary.packageFiles}, game strings ${summary.gameStrings}, baseline ${summary.baselineStrings} (${baselineLabel})`);
  console.log(`${LOG} new ${summary.new}  changed ${summary.changed} (CRLF and end whitespace ignored)  blank skipped ${summary.blankSkipped}  removed ${summary.removed}`);
  console.log(`${LOG} new by pack: ${Object.entries(summary.newByPack).map(([p, n]) => `${p} ${n}`).join(', ') || 'none'}`);
  console.log(`${LOG} wrote ${out}: game-english.csv (next baseline), new.csv, changed.csv, removed.csv, summary.json`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/release/game-patch-delta.ts')) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(`${LOG} failed:`, error instanceof Error ? error.message : error);
      process.exit(1);
    }
  );
}
