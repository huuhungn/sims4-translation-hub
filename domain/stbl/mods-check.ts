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
const MAX_SAMPLES = 3;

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
}

export type Finding =
  /** `file`: not a readable package; `table`: some string tables in it are damaged; `locked`: the browser could not read it */
  | { kind: 'broken'; severity: 'error'; file: string; reason: 'file' | 'table' | 'locked' }
  /** the original mod's copy of the table loads instead of the Vietnamese one */
  | (PairFinding & { kind: 'hidden' })
  /** the Vietnamese table replaces the original one but lacks some of its keys */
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
  let total = 0;
  let found = 0;
  for (const text of texts) {
    if (!text.trim()) continue;
    total += 1;
    if (VIETNAMESE_LETTER.test(text)) found += 1;
  }
  if (total > 0 && (found >= total / 2 || (found >= 3 && found >= total * 0.05))) return true;
  return total < 5 ? undefined : false;
}

/** Lower-cased folder and file names below Mods. The first name is the picked folder, which may be a parent of Mods. */
function belowMods(path: string): string[] {
  const names = path.toLowerCase().split('/');
  const mods = names.indexOf('mods');
  return names.slice(mods >= 0 && mods < names.length - 1 ? mods + 1 : Math.min(1, names.length - 1));
}

/**
 * Sorts the package the game prefers first: Mods\Overrides beats everything, then the folder or file name that sorts
 * first. "!" sorts before letters, digits and the other usual first characters, which is why renaming with it works.
 */
export function compareLoadOrder(a: string, b: string): number {
  const [left, right] = [belowMods(a), belowMods(b)];
  const isOverride = (names: string[]) => names.length > 1 && names[0] === 'overrides';
  if (isOverride(left) !== isOverride(right)) return isOverride(left) ? -1 : 1;
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
}

async function inflate(stored: Uint8Array<ArrayBuffer>, maxSize: number): Promise<Uint8Array> {
  const reader = new Blob([stored]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.length;
    if (size > maxSize) {
      await reader.cancel();
      throw new Error(`The table inflates to more than the ${maxSize} bytes the index says.`);
    }
    chunks.push(chunk.value);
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

async function scanPackage(file: ModFile, fileIndex: number): Promise<PackageScan> {
  const scan: PackageScan = { file, tables: [], onlyVietnamese: true, vietnameseKeys: 0 };
  const unsure: Table[] = [];
  try {
    for (const entry of await readIndex(file)) {
      if (entry.compression === COMPRESSION_DELETED) continue;
      if (entry.type !== STBL_TYPE) scan.onlyVietnamese = false;
      if (!isEnglishTable(entry)) continue;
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
  scan.vietnameseKeys = new Set(scan.tables.flatMap((table) => (table.vietnamese ? [...table.keys] : []))).size;
  return scan;
}

/** Second pass: the texts of the original tables that share an id or a key with a Vietnamese one. */
async function loadOriginals(scan: PackageScan, tables: Map<string, Table>, ids: Set<string>, keys: Set<number>) {
  try {
    for (const entry of await readIndex(scan.file)) {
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
  const packages = files
    .filter((file) => file.path.toLowerCase().endsWith('.package'))
    .sort((a, b) => compareLoadOrder(a.path, b.path));
  const scans: PackageScan[] = new Array(packages.length);
  let done = 0;
  await forEachFile(packages, signal, async (file, index) => {
    scans[index] = await scanPackage(file, index);
    done += 1;
    onProgress?.('read', done, packages.length);
  });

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
    await loadOriginals(scan, tables, ids, keys);
    done += 1;
    onProgress?.('compare', done, related.length);
  });

  const vietnamese = scans.filter((scan) => scan.tables.some((table) => table.vietnamese));
  return {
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
  const groups = new Map<string, Table[]>();
  for (const table of scans.flatMap((scan) => scan.tables)) {
    const group = groups.get(table.id);
    if (group) group.push(table);
    else groups.set(table.id, [table]);
  }
  const isLoaded = (table: Table) => groups.get(table.id)?.[0] === table;

  const pairs = new Map<string, PairFinding & { kind: 'hidden' | 'missing' | 'uncertain' }>();
  const report = (kind: 'hidden' | 'missing' | 'uncertain', file: Table, other: Table, sample: Sample) => {
    const id = `${kind}:${file.file}:${other.file}`;
    let finding = pairs.get(id);
    if (!finding) {
      finding = { kind, severity: kind === 'uncertain' ? 'warning' : 'error', file: pathOf(file), other: pathOf(other), keys: 0, samples: [] };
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

  const replaced: { winner: Table; loser: Table; keys: number[] }[] = [];
  for (const [winner, ...losers] of groups.values()) {
    const others = losers.filter((table) => table.file !== winner.file);
    if (!winner.vietnamese) {
      for (const table of others) {
        if (!table.vietnamese) continue;
        for (const [key, text] of table.strings) {
          const otherText = winner.strings.get(key);
          if (text.trim() && text !== otherText) report('hidden', table, winner, { key, text, otherText });
        }
      }
      continue;
    }
    const original = others.find((table) => !table.vietnamese); // later originals would not load anyway
    const copies = others.filter((table) => table.vietnamese);
    for (const loser of original ? [original, ...copies] : copies) {
      const keys = [...loser.strings].flatMap(([key, text]) => (text.trim() && !winner.strings.has(key) ? [key] : []));
      replaced.push({ winner, loser, keys });
    }
    for (const [i, table] of copies.entries()) {
      for (const earlier of [winner, ...copies.slice(0, i)]) {
        if (earlier.file !== table.file) overlapOf(earlier, table).winner = pathOf(winner);
      }
    }
  }
  // A key the winning table lacks still shows when another loaded table has it.
  const wanted = new Set(replaced.flatMap(({ keys }) => keys));
  const shown = new Set<number>();
  if (wanted.size > 0) {
    for (const [winner] of groups.values()) {
      for (const key of winner.keys) if (wanted.has(key)) shown.add(key);
    }
  }
  for (const { winner, loser, keys } of replaced) {
    for (const key of keys) {
      if (shown.has(key)) continue;
      if (loser.vietnamese) overlapOf(winner, loser).lost += 1;
      else report('missing', winner, loser, { key, text: loser.strings.get(key)! });
    }
  }

  for (const [original] of groups.values()) {
    if (original.vietnamese) continue;
    for (const [key, otherText] of original.strings) {
      for (const table of owners.get(key) ?? []) {
        const text = table.strings.get(key)!;
        if (table.file === original.file || !isLoaded(table) || text === otherText) continue;
        if (text.trim() && otherText.trim()) report('uncertain', table, original, { key, text, otherText });
      }
    }
  }

  findings.push(...pairs.values(), ...[...overlaps.values()].map((overlap) => overlapFinding(overlap, groups)));
  return findings.sort(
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
  samples: Sample[];
}

function overlapFinding({ first, second, ...overlap }: Overlap, groups: Map<string, Table[]>): Finding {
  const canGo = (scan: PackageScan, kept: PackageScan) =>
    overlap.different === 0 &&
    scan.onlyVietnamese &&
    !scan.problem &&
    overlap.keys === scan.vietnameseKeys &&
    scan.tables.every((table) => keepsTranslation(groups.get(table.id)!, table, kept));
  const removable = canGo(second, first) ? second : canGo(first, second) ? first : undefined;
  if (removable) {
    const other = removable === first ? second : first;
    return { ...overlap, kind: 'duplicate', severity: overlap.lost > 0 ? 'warning' : 'info', file: removable.file.path, other: other.file.path };
  }
  const severity = overlap.different > 0 || overlap.lost > 0 ? 'warning' : 'info';
  return { ...overlap, kind: 'overlap', severity, file: first.file.path, other: second.file.path };
}

/** Whether the original text stays covered once the file of `table` is deleted and `kept` stays. */
function keepsTranslation(group: Table[], table: Table, kept: PackageScan): boolean {
  const original = group.findIndex((item) => !item.vietnamese);
  if (original < 0 || group.indexOf(table) > original) return true;
  return group.slice(0, original).some((item) => kept.tables.includes(item));
}
