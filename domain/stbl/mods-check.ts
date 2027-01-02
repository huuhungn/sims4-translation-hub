import {
  assertPlausibleSize,
  COMPRESSION_DELETED,
  COMPRESSION_ZLIB,
  MAX_STBL_BYTES,
  PACKAGE_HEADER_BYTES,
  readPackageHeader,
  readPackageIndex,
  STBL_TYPE,
  toStblResource,
  unpackStored,
  type PackageEntry,
} from './package-format';

/**
 * Finds the Vietnamese packages of a Mods folder that are broken, duplicated, or in each other's way.
 * Runs in the browser and in Node. Only the header, the index and the English string tables of a package are read.
 */

/** How many packages are open at once. */
const READERS = 8;
/** About two million resources; the largest merged packages list a few hundred thousand. */
const MAX_INDEX_BYTES = 64 * 1024 * 1024;
/** An index entry whose type, group and high instance are shared by the whole index. */
const MIN_ENTRY_BYTES = 16;
const MAX_ENTRY_BYTES = 32;
const MAX_INDEX_FLAGS_BYTES = 16;
/** Unpacked string tables of one package; the whole game translated is about 30 MB. */
const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
const MAX_SAMPLES = 3;
/** The Resource.cfg of the game is under 200 bytes. */
const MAX_CONFIG_BYTES = 16 * 1024;
/** The file the game writes covers five folders below Mods and the file name. */
const MAX_DEFAULT_DEPTH = 6;

export interface ModFile {
  /** With "/" separators, starting at the folder that was picked; a bare file name when files were picked one by one. */
  path: string;
  size: number;
  read(start: number, end: number): Promise<Uint8Array<ArrayBuffer>>;
}

interface Sample {
  key: number;
  text: string;
  otherText?: string;
}

interface PairFinding {
  severity: 'error' | 'warning' | 'info';
  /** the file to act on */
  file: string;
  other: string;
  /** strings concerned */
  keys: number;
  samples: Sample[];
  /** the files of the pair that hold nothing else the player would miss once they are gone */
  droppable: string[];
  /** which file the game takes the table from is a guess, see isOrderKnown */
  guessed?: true;
}

export type Finding =
  /** `file`: not a readable package; `table`: some string tables in it are damaged; `locked`: the browser could not read it */
  | { kind: 'broken'; severity: 'error'; file: string; reason: 'file' | 'table' | 'locked' }
  /** the original mod's copy of the table loads instead of the Vietnamese one */
  | (PairFinding & { kind: 'hidden' })
  /** the Vietnamese table replaces the original one but lacks some of its texts */
  | (PairFinding & { kind: 'missing' })
  /** the same key with another text in a different table of the original mod */
  | (PairFinding & { kind: 'uncertain' })
  /**
   * `overlap`: two Vietnamese files share keys; `duplicate`: `file` can go, `other` has all of it.
   * `winner` is the file the game takes a table from when both hold it, `lost` counts the texts that only the
   * replaced copy of that table has.
   */
  | (PairFinding & { kind: 'overlap' | 'duplicate'; different: number; lost: number; winner?: string });

export interface ModsReport {
  /** the Mods folder inside what was picked; only files below it are looked at. Undefined when there is none. */
  modsFolder?: string;
  /** .package files looked at */
  packages: number;
  vietnamesePackages: number;
  vietnameseStrings: number;
  findings: Finding[];
}

export interface CheckOptions {
  signal?: AbortSignal;
  /** `read`: every package; `compare`: the original mods that share tables or keys with a Vietnamese package */
  onProgress?: (phase: 'read' | 'compare', done: number, total: number) => void;
}

interface Table {
  file: number;
  id: string;
  vietnamese: boolean;
  keys: Uint32Array;
  /** Empty for an original table until the second pass loads what the comparison needs. */
  strings: Map<number, string>;
}

interface PackageScan {
  file: ModFile;
  /** see readPriorities; undefined when the game's order of folders is unknown */
  priority?: number;
  tables: Table[];
  /** no resource besides Vietnamese text, so deleting the file loses nothing else */
  onlyVietnamese: boolean;
  /** distinct keys of the Vietnamese tables */
  vietnameseKeys: number;
  problem?: 'file' | 'table' | 'locked';
}

class ReadError extends Error {}

/**
 * Letters no other language of the game uses. The letter d with stroke is left out on purpose: Croatian, Bosnian and
 * Serbian have it too, and a long Croatian text nearly always holds one.
 */
const VIETNAMESE_LETTER = /[\u1EA0-\u1EF9\u01A0\u01A1\u01AF\u01B0]/;

/**
 * Whether the texts of a table are Vietnamese; undefined when there are too few to tell. A partly translated table
 * counts, a list of language names in an English table does not.
 */
export function isVietnamese(texts: Iterable<string>): boolean | undefined {
  const { total, found } = countVietnamese(texts);
  if (total > 0 && (found >= total / 2 || (found >= 3 && found >= total * 0.05))) return true;
  return total < 5 ? undefined : false;
}

function countVietnamese(texts: Iterable<string>) {
  let total = 0;
  let found = 0;
  for (const text of texts) {
    if (!text.trim()) continue;
    total += 1;
    if (VIETNAMESE_LETTER.test(text)) found += 1;
  }
  return { total, found };
}

/** The path up to the Mods folder: the picked folder, one right inside it, or the one in "The Sims 4". */
function modsFolderOf(path: string): string | undefined {
  const names = path.split('/');
  const lower = path.toLowerCase().split('/');
  // Deeper ones belong to a mod: "WW/old/mods" must not hide the rest of a picked "WW".
  const mods = lower.findIndex((name, i) => name === 'mods' && i < names.length - 1 && (i < 2 || lower[i - 1] === 'the sims 4'));
  return mods < 0 ? undefined : names.slice(0, mods + 1).join('/');
}

/** A picked parent can hold backups with a Mods folder of their own; the game's own one comes first. */
function findModsFolder(files: ModFile[]): string | undefined {
  const isGameFolder = (folder: string) => Number(/(^|\/)the sims 4\/mods$/i.test(folder));
  return [...new Set(files.flatMap(({ path }) => modsFolderOf(path) ?? []))]
    .sort((a, b) => isGameFolder(b) - isGameFolder(a) || a.length - b.length)[0];
}

/** Lower-cased folder and file names below Mods, or below the picked folder when none is named Mods. */
function belowMods(path: string): string[] {
  const names = path.toLowerCase().split('/');
  return names.slice(modsFolderOf(path)?.split('/').length ?? Math.min(1, names.length - 1));
}

/**
 * The priority Mods\Resource.cfg gives to each path, the highest one loads first, or undefined for a file the game does
 * not load. The file the game writes has one priority for everything: a folder such as Mods\Overrides is only special
 * once the player adds lines for it. No result when there is a file but it cannot be read or understood.
 */
async function readPriorities(files: ModFile[], modsFolder: string | undefined): Promise<((path: string) => number | undefined) | undefined> {
  const config = files.find(({ path }) => belowMods(path).join('/') === 'resource.cfg' && (modsFolder === undefined || path.startsWith(`${modsFolder}/`)));
  if (!config) return (path) => (belowMods(path).length <= MAX_DEFAULT_DEPTH ? 0 : undefined);
  if (config.size > MAX_CONFIG_BYTES) return undefined;
  const bytes = await config.read(0, config.size).catch(() => undefined);
  const rules: { priority: number; pattern: RegExp }[] = [];
  let priority = 0;
  for (const line of new TextDecoder().decode(bytes).split(/[\r\n]+/)) {
    const [, command, value] = /^\s*(Priority|PackedFile)\b(.*)$/i.exec(line) ?? [];
    if (!command) continue;
    if (command.toLowerCase() === 'priority') {
      if (!/^\s+-?\d+\s*$/.test(value)) return undefined;
      priority = Number(value);
      continue;
    }
    const names = value.trim().replace(/^"(.*)"$/, '$1').toLowerCase().split(/[\\/]/);
    if (!/\.package/i.test(value) && /^[\w* ]+\.\w+$/.test(names.at(-1)!)) continue; // the lines for other files, such as *.tmcatalog
    // More than two stars in one name would make a slow pattern; no real file has them.
    if (names.some((name) => /^\.*$|\*\*/.test(name) || name.split('*').length > 3) || !names.at(-1)!.endsWith('.package')) return undefined;
    const pattern = names.map((name) => name.replace(/[.+?^${}()|[\]]/g, '\\$&').replaceAll('*', '[^/]*')).join('/');
    rules.push({ priority, pattern: new RegExp(`^${pattern}$`) });
  }
  if (rules.length === 0) return undefined;
  return (path) => {
    const name = belowMods(path).join('/');
    const found = rules.flatMap((rule) => (rule.pattern.test(name) ? [rule.priority] : []));
    return found.length > 0 ? Math.max(...found) : undefined;
  };
}

/**
 * Sorts the package the game prefers first among those of one priority: the folder or file name that sorts first.
 * "!" sorts before letters, digits and the other usual first characters, which is why renaming with it works.
 * Where isOrderKnown says no, this is a guess.
 */
export function compareLoadOrder(a: string, b: string): number {
  const [left, right] = [belowMods(a), belowMods(b)];
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
}

/**
 * Whether the order of two packages of one priority was seen in the game.
 * shortcut: files at different depths, folders like "mod" and "mod 2" (it depends on whether the game compares whole
 * paths), and "_" or a bracket against a letter (lower or upper case) are not tested; drop a case here once someone
 * tests it in the game.
 */
export function isOrderKnown(a: string, b: string): boolean {
  const [left, right] = [belowMods(a), belowMods(b)];
  if (left.length !== right.length) return false;
  const level = left.findIndex((name, i) => name !== right[i]);
  if (level < 0) return true;
  const [name, other] = [left[level], right[level]];
  const at = name.split('').findIndex((char, i) => char !== other[i]);
  const isPrefix = at < 0 || other[at] === undefined;
  if (isPrefix) return level === left.length - 1;
  const chars = name[at] + other[at];
  return !(/[[-`]/.test(chars) && /[a-z]/.test(chars));
}

async function inflate(stored: Uint8Array<ArrayBuffer>, maxSize: number): Promise<Uint8Array> {
  const reader = new Blob([stored]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.length;
      if (size > maxSize) {
        await reader.cancel();
        throw new Error(`The table inflates to more than the ${maxSize} bytes the index says.`);
      }
      chunks.push(chunk.value);
    }
  } catch (error) {
    if (size !== maxSize) throw error; // all of it was there; only padding follows the stream
  }
  const data = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) {
    data.set(chunk, pos);
    pos += chunk.length;
  }
  return data;
}

async function slice(file: ModFile, start: number, end: number) {
  if (start > end || end > file.size) throw new Error(`Bytes ${start}-${end} are outside the file.`);
  return file.read(start, end).catch((error) => {
    throw new ReadError(String(error));
  });
}

async function readIndex(file: ModFile): Promise<Iterable<PackageEntry>> {
  const { count, indexOffset } = readPackageHeader(await slice(file, 0, PACKAGE_HEADER_BYTES));
  if (count === 0) return [];
  // Checked before reading, so a made-up count cannot pull the whole file into memory.
  const available = file.size - indexOffset;
  const size = Math.min(available, MAX_INDEX_FLAGS_BYTES + count * MAX_ENTRY_BYTES);
  if (count * MIN_ENTRY_BYTES > available || size > MAX_INDEX_BYTES) {
    throw new Error(`The index cannot hold ${count} entries.`);
  }
  return readPackageIndex(await slice(file, indexOffset, indexOffset + size), count);
}

async function readTable(file: ModFile, entry: PackageEntry) {
  assertPlausibleSize(entry);
  if (entry.fileSize > MAX_STBL_BYTES) throw new Error(`STBL resource ${entry.index} is too large.`);
  const stored = await slice(file, entry.offset, entry.offset + entry.fileSize);
  const data = entry.compression === COMPRESSION_ZLIB ? await inflate(stored, entry.memSize) : unpackStored(entry, stored);
  return toStblResource(entry, data).strings;
}

/** The locale is the top byte of the instance; 0x00 is English, the slot Vietnamese packages use. */
const isEnglishTable = (entry: PackageEntry) => entry.type === STBL_TYPE && entry.instanceHigh >>> 24 === 0;
const tableId = (entry: PackageEntry) => `${entry.group}:${entry.instanceHigh}:${entry.instanceLow}`;

async function scanPackage(file: ModFile, fileIndex: number, priority: number | undefined, signal?: AbortSignal): Promise<PackageScan> {
  const scan: PackageScan = { file, priority, tables: [], onlyVietnamese: true, vietnameseKeys: 0 };
  const unsure: Table[] = [];
  let unpacked = 0;
  try {
    for (const entry of await readIndex(file)) {
      if (signal?.aborted) return scan; // forEachFile throws
      if (entry.compression === COMPRESSION_DELETED) continue;
      if (entry.type !== STBL_TYPE) scan.onlyVietnamese = false;
      if (!isEnglishTable(entry)) continue;
      // Many entries can point at the same bytes, so a tiny file could ask for hours of work.
      unpacked += entry.memSize;
      if (unpacked > MAX_UNPACKED_BYTES) throw new Error('The string tables are larger than any real package.');
      try {
        const strings = await readTable(file, entry);
        const verdict = isVietnamese(strings.values());
        const table = { file: fileIndex, id: tableId(entry), vietnamese: verdict === true, keys: Uint32Array.from(strings.keys()), strings };
        scan.tables.push(table);
        if (verdict === undefined) unsure.push(table);
        else if (!verdict) table.strings = new Map();
      } catch (error) {
        if (error instanceof ReadError) throw error;
        scan.problem = 'table';
      }
    }
  } catch (error) {
    scan.problem = error instanceof ReadError ? 'locked' : 'file';
  }
  // A table of two or three words says little by itself; the rest of the file decides.
  const vietnamese = scan.tables.some((table) => table.vietnamese);
  for (const table of unsure) {
    table.vietnamese = vietnamese;
    if (!vietnamese) table.strings = new Map();
  }
  if (!scan.tables.every((table) => table.vietnamese)) scan.onlyVietnamese = false;
  return scan;
}

/**
 * An English mod with a few Vietnamese names looks partly translated. Beside a real translation of the same table it is
 * the original: clearly less Vietnamese, in a package that holds more than text.
 */
function findOriginals(scans: PackageScan[]) {
  const share = (table: Table) => {
    const { total, found } = countVietnamese(table.strings.values());
    return found / total;
  };
  for (const group of groupTables(scans).values()) {
    const vietnamese = group.filter((table) => table.vietnamese);
    if (vietnamese.length < 2) continue;
    const best = Math.max(...vietnamese.map(share));
    for (const table of vietnamese) {
      if (!scans[table.file].onlyVietnamese && share(table) < best / 2) table.vietnamese = false;
    }
  }
}

/** Tables by id, each group in load order. */
function groupTables(scans: PackageScan[]) {
  const groups = new Map<string, Table[]>();
  for (const table of scans.flatMap((scan) => scan.tables)) {
    const group = groups.get(table.id);
    if (group) group.push(table);
    else groups.set(table.id, [table]);
  }
  return groups;
}

/** Second pass: the texts of the original tables that share an id or a key with a Vietnamese one. */
async function loadOriginals(scan: PackageScan, tables: Map<string, Table>, ids: Set<string>, keys: Set<number>, signal?: AbortSignal) {
  try {
    for (const entry of await readIndex(scan.file)) {
      if (signal?.aborted) return;
      const table = isEnglishTable(entry) && entry.compression !== COMPRESSION_DELETED && tables.get(tableId(entry));
      if (!table) continue;
      const strings = await readTable(scan.file, entry);
      table.strings = ids.has(table.id) ? strings : new Map([...strings].filter(([key]) => keys.has(key)));
    }
  } catch {
    scan.problem ??= 'locked'; // it was readable a moment ago
  }
}

async function forEachFile<T>(items: T[], signal: AbortSignal | undefined, work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  const reader = async () => {
    while (next < items.length) {
      signal?.throwIfAborted();
      const index = next;
      next += 1;
      await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: READERS }, reader));
  signal?.throwIfAborted();
}

export async function checkMods(files: ModFile[], { signal, onProgress }: CheckOptions = {}): Promise<ModsReport> {
  // In load order, so the first table of every group below is the one the game uses.
  const modsFolder = findModsFolder(files);
  const priorityOf = await readPriorities(files, modsFolder);
  const packages = files
    // "._name" files are leftovers of macOS zips.
    .filter(({ path }) => /(^|\/)(?!\._)[^/]*\.package$/i.test(path) && (modsFolder === undefined || path.startsWith(`${modsFolder}/`)))
    .map((file) => ({ file, priority: priorityOf?.(file.path) }))
    .filter(({ priority }) => !priorityOf || priority !== undefined)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || compareLoadOrder(a.file.path, b.file.path));
  const scans: PackageScan[] = new Array(packages.length);
  let done = 0;
  await forEachFile(packages, signal, async ({ file, priority }, index) => {
    scans[index] = await scanPackage(file, index, priority, signal);
    done += 1;
    onProgress?.('read', done, packages.length);
  });

  findOriginals(scans);
  for (const scan of scans) {
    scan.vietnameseKeys = new Set(scan.tables.flatMap((table) => (table.vietnamese ? [...table.keys] : []))).size;
  }

  const ids = new Set<string>();
  const keys = new Set<number>();
  for (const table of scans.flatMap((scan) => scan.tables)) {
    if (!table.vietnamese) continue;
    ids.add(table.id);
    for (const key of table.keys) keys.add(key);
  }
  const related = scans.flatMap((scan) => {
    const tables = scan.tables.filter((table) => !table.vietnamese && (ids.has(table.id) || table.keys.some((key) => keys.has(key))));
    return tables.length > 0 ? [{ scan, tables: new Map(tables.map((table) => [table.id, table])) }] : [];
  });
  done = 0;
  await forEachFile(related, signal, async ({ scan, tables }) => {
    await loadOriginals(scan, tables, ids, keys, signal);
    done += 1;
    onProgress?.('compare', done, related.length);
  });

  const vietnamese = scans.filter((scan) => scan.tables.some((table) => table.vietnamese));
  return {
    modsFolder,
    packages: packages.length,
    vietnamesePackages: vietnamese.length,
    vietnameseStrings: vietnamese.reduce((sum, scan) => sum + scan.vietnameseKeys, 0),
    findings: findProblems(scans),
  };
}

const SEVERITIES = ['error', 'warning', 'info'];
const KINDS = ['broken', 'hidden', 'missing', 'uncertain', 'overlap', 'duplicate'];

function findProblems(scans: PackageScan[]): Finding[] {
  const findings: Finding[] = scans.flatMap(({ file, problem }) =>
    problem ? [{ kind: 'broken' as const, severity: 'error' as const, file: file.path, reason: problem }] : []
  );
  const pathOf = (table: Table) => scans[table.file].file.path;
  const groups = groupTables(scans);
  const isLoaded = (table: Table) => groups.get(table.id)?.[0] === table;
  const isGuess = (a: Table, b: Table) => !isKnownBetween(scans[a.file], scans[b.file]);

  const pairs = new Map<string, PairFinding & { kind: 'hidden' | 'missing' | 'uncertain' }>();
  const report = (kind: 'hidden' | 'missing' | 'uncertain', file: Table, other: Table, guessed: boolean, sample: Sample) => {
    const id = `${kind}:${file.file}:${other.file}:${guessed}`;
    let finding = pairs.get(id);
    if (!finding) {
      const scan = scans[file.file];
      // Nothing but the translation of this one mod.
      const isSpare = scan.onlyVietnamese && scan.tables.every(({ id }) => groups.get(id)!.some((table) => table.file === other.file));
      const droppable = isSpare ? [pathOf(file)] : [];
      const severity = kind === 'uncertain' || guessed ? 'warning' : 'error';
      finding = { kind, severity, file: pathOf(file), other: pathOf(other), droppable, keys: 0, samples: [], ...(guessed && { guessed: true }) };
      pairs.set(id, finding);
    }
    addSample(finding, sample);
  };

  // Vietnamese tables per key, one per file, in load order.
  const owners = new Map<number, Table[]>();
  for (const table of scans.flatMap((scan) => scan.tables)) {
    if (!table.vietnamese) continue;
    for (const key of table.keys) {
      const tables = owners.get(key);
      if (!tables) owners.set(key, [table]);
      else if (tables[tables.length - 1].file !== table.file) tables.push(table);
    }
  }

  const overlaps = new Map<string, Overlap>();
  const overlapOf = (first: Table, second: Table) => {
    const id = `${first.file}:${second.file}`;
    let overlap = overlaps.get(id);
    if (!overlap) {
      overlap = { first: scans[first.file], second: scans[second.file], keys: 0, different: 0, lost: 0, samples: [] };
      overlaps.set(id, overlap);
    }
    return overlap;
  };
  for (const [key, tables] of owners) {
    for (let i = 0; i < tables.length; i += 1) {
      for (let j = i + 1; j < tables.length; j += 1) {
        const overlap = overlapOf(tables[i], tables[j]);
        const [text, otherText] = [tables[i].strings.get(key)!, tables[j].strings.get(key)!];
        if (text !== otherText) {
          if (overlap.different === 0) overlap.samples = []; // the texts that differ say more than the ones that match
          overlap.different += 1;
          addSample(overlap, { key, text, otherText });
        } else if (overlap.different === 0) addSample(overlap, { key, text });
        else overlap.keys += 1;
      }
    }
  }

  const isSurelyBefore = (a: Table, b: Table) => surelyBefore(scans, a, b);
  const replaced: { winner: Table; loser: Table; keys: number[]; guessed: boolean }[] = [];
  for (const [winner, ...losers] of groups.values()) {
    const others = losers.filter((table) => table.file !== winner.file);
    const copies = others.filter((table) => table.vietnamese);
    const guessed = others.some((table) => isGuess(winner, table));
    for (const [i, table] of copies.entries()) {
      for (const earlier of [winner, ...copies.slice(0, i)]) {
        if (!earlier.vietnamese || earlier.file === table.file) continue;
        const overlap = overlapOf(earlier, table);
        overlap.winner = pathOf(winner);
        if (guessed) overlap.guessed = true;
      }
    }
    const translations = winner.vietnamese ? [winner, ...copies] : copies;
    const originals = [winner, ...others].filter((table) => !table.vietnamese);
    // The translations the game may be using: nothing surely loads before them.
    const possible = translations.filter((table) => ![winner, ...others].some((other) => isSurelyBefore(other, table)));
    if (!translations.some((table) => originals.every((original) => isSurelyBefore(table, original)))) {
      for (const table of possible.length > 0 ? possible : translations) {
        const hider = originals.find((original) => isSurelyBefore(original, table));
        const original = hider ?? originals.find((other) => isGuess(other, table));
        if (!original) continue; // a badly merged file holds both versions of the table
        for (const [key, text] of table.strings) {
          const otherText = original.strings.get(key);
          if (text.trim() && text !== otherText) report('hidden', table, original, !hider, { key, text, otherText });
        }
      }
    }
    if (possible.length === 0) continue;
    // Later originals would not load anyway.
    for (const loser of [...originals.slice(0, 1), ...(winner.vietnamese ? copies : [])]) {
      const keys = [...loser.strings].flatMap(([key, text]) => (text.trim() && !possible[0].strings.get(key)?.trim() ? [key] : []));
      replaced.push({ winner: possible[0], loser, keys, guessed });
    }
  }
  // A key the winning table lacks still shows when another loaded table has it.
  const wanted = new Set(replaced.flatMap(({ keys }) => keys));
  const shown = new Map<number, Set<string>>();
  // The same for tables that only a guess places behind another copy of theirs.
  const maybeShown = new Map<number, Set<string>>();
  if (wanted.size > 0) {
    for (const group of groups.values()) {
      for (const [i, table] of group.entries()) {
        if (i > 0 && group.some((other) => isSurelyBefore(other, table))) continue;
        const ids = i === 0 ? shown : maybeShown;
        for (const key of table.keys) {
          if (wanted.has(key) && (!table.vietnamese || table.strings.get(key)!.trim())) ids.set(key, (ids.get(key) ?? new Set()).add(table.id));
        }
      }
    }
  }
  const isElsewhere = (ids: Map<number, Set<string>>, key: number, table: Table) => [...(ids.get(key) ?? [])].some((id) => id !== table.id);
  for (const { winner, loser, keys, guessed } of replaced) {
    for (const key of keys) {
      if (isElsewhere(shown, key, winner)) continue;
      if (loser.vietnamese) overlapOf(winner, loser).lost += 1;
      else report('missing', winner, loser, guessed || isElsewhere(maybeShown, key, winner), { key, text: loser.strings.get(key)! });
    }
  }

  for (const [original] of groups.values()) {
    if (original.vietnamese) continue;
    for (const [key, otherText] of original.strings) {
      for (const table of owners.get(key) ?? []) {
        const text = table.strings.get(key)!;
        if (table.file === original.file || !isLoaded(table) || text === otherText) continue;
        if (text.trim() && otherText.trim()) report('uncertain', table, original, false, { key, text, otherText });
      }
    }
  }

  const overlapFindings = [...overlaps.values()].map((overlap) => overlapFinding(overlap, groups, scans));
  // One card per file to remove is enough, naming a file that stays; other cards about that file would contradict it.
  const removable = new Set(overlapFindings.flatMap(({ kind, file }) => (kind === 'duplicate' ? [file] : [])));
  return findings.concat([...pairs.values()], overlapFindings.filter(({ kind, file, other }) => !removable.has(other) && (kind === 'duplicate' || !removable.has(file)))).sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
      ('keys' in b ? b.keys : 0) - ('keys' in a ? a.keys : 0) ||
      (a.file < b.file ? -1 : 1)
  );
}

function addSample(finding: { keys: number; samples: Sample[] }, sample: Sample) {
  finding.keys += 1;
  if (finding.samples.length < MAX_SAMPLES) finding.samples.push(sample);
}

interface Overlap {
  /** loads before `second` */
  first: PackageScan;
  second: PackageScan;
  keys: number;
  different: number;
  lost: number;
  winner?: string;
  guessed?: true;
  samples: Sample[];
}

/** Files of one folder share every priority a player would write, so their names decide even when it is unknown. */
const isKnownBetween = (a: PackageScan, b: PackageScan) =>
  a.priority !== b.priority || (isOrderKnown(a.file.path, b.file.path) && (a.priority !== undefined || folderOf(a) === folderOf(b)));
const folderOf = ({ file }: PackageScan) => file.path.slice(0, file.path.lastIndexOf('/') + 1);

/** Scans are in load order, so the lower file number loads first. */
const surelyBefore = (scans: PackageScan[], a: Table, b: Table) => a.file < b.file && isKnownBetween(scans[a.file], scans[b.file]);

function overlapFinding({ first, second, ...overlap }: Overlap, groups: Map<string, Table[]>, scans: PackageScan[]): Finding & { kind: 'overlap' | 'duplicate' } {
  const canGo = (scan: PackageScan, kept: PackageScan) =>
    scan.onlyVietnamese &&
    !scan.problem &&
    !kept.problem &&
    overlap.keys === scan.vietnameseKeys &&
    scan.tables.every((table) => keepsTranslation(groups.get(table.id)!, table, kept, scans));
  const removable = [...(canGo(second, first) ? [second] : []), ...(canGo(first, second) ? [first] : [])];
  const droppable = removable.map((scan) => scan.file.path);
  if (overlap.different === 0 && removable.length > 0) {
    const other = removable[0] === first ? second : first;
    return { ...overlap, kind: 'duplicate', severity: overlap.lost > 0 ? 'warning' : 'info', file: droppable[0], other: other.file.path, droppable };
  }
  const severity = overlap.different > 0 || overlap.lost > 0 ? 'warning' : 'info';
  return { ...overlap, kind: 'overlap', severity, file: first.file.path, other: second.file.path, droppable };
}

/** Whether `kept` covers the same original text once the file of `table` is deleted. */
function keepsTranslation(group: Table[], table: Table, kept: PackageScan, scans: PackageScan[]): boolean {
  const rivals = group.filter((item) => item.file !== table.file && !kept.tables.includes(item));
  const isHidden = rivals.some((rival) => surelyBefore(scans, rival, table));
  // Only a copy of the very same table can take over, and when `table` may be the one that shows it must surely come next.
  const takesOver = (item: Table) =>
    rivals.every((rival) => surelyBefore(scans, item, rival)) &&
    [...table.strings].every(([key, text]) => !text.trim() || item.strings.get(key)?.trim());
  return group.some((item) => kept.tables.includes(item) && (isHidden || takesOver(item)));
}
