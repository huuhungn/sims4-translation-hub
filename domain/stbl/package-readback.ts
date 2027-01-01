import { inflateSync } from 'node:zlib';
import {
  assertPlausibleSize,
  COMPRESSION_DELETED,
  COMPRESSION_ZLIB,
  hexKey,
  readPackageHeader,
  readPackageIndex,
  STBL_TYPE,
  toStblResource,
  unpackStored,
  type StblResource,
} from './package-format';

export { decompressRefPack, hexKey, readStbl, STBL_TYPE, type StblResource } from './package-format';

/**
 * Independent reader for the .package files the hub writes and the game ships, used to read an export back
 * from disk and to list the game's English strings. package-format.ts holds the parser.
 */

/**
 * Keys that two tables carry with different texts. The game looks a string up by key alone, so which text
 * the player sees is left to chance; this happens when a pack reuses the key of a string the game dropped.
 */
export function findKeyConflicts(tables: StblResource[], packs: Map<bigint, ExpectedPack>): string[] {
  const nameOf = (instance: bigint) => packs.get(instance)?.name ?? `0x${instance.toString(16).padStart(16, '0')}`;
  const first = new Map<number, { text: string; instance: bigint }>();
  const conflicts: string[] = [];
  for (const { instance, strings } of tables) {
    for (const [key, text] of strings) {
      const seen = first.get(key);
      if (!seen) first.set(key, { text, instance });
      else if (seen.text !== text) conflicts.push(`${nameOf(seen.instance)} / ${nameOf(instance)} ${hexKey(key)}`);
    }
  }
  return conflicts;
}

/** Reads every STBL resource of a DBPF 2.x package. Deleted entries (delta packages) are skipped. */
export function readPackageStbls(bytes: Uint8Array): StblResource[] {
  const { count, indexOffset } = readPackageHeader(bytes);
  const resources: StblResource[] = [];
  for (const entry of readPackageIndex(bytes.subarray(indexOffset), count)) {
    if (entry.type !== STBL_TYPE || entry.compression === COMPRESSION_DELETED) continue;
    assertPlausibleSize(entry);
    const stored = bytes.subarray(entry.offset, entry.offset + entry.fileSize);
    const data =
      entry.compression === COMPRESSION_ZLIB
        ? inflateSync(stored, { maxOutputLength: Math.max(entry.memSize, 1) })
        : unpackStored(entry, stored);
    resources.push(toStblResource(entry, data));
  }
  return resources;
}

/** Removes the "[XXXX] " test-package marker when it matches the key; other text is returned unchanged. */
export function stripTestMarker(key: number, text: string): string {
  const marker = `[${(key & 0xffff).toString(16).toUpperCase().padStart(4, '0')}] `;
  return text.startsWith(marker) ? text.slice(marker.length) : text;
}

/** What one pack must hold: the newest approved text of each key, normalized as the STBL stores it. */
export interface ExpectedPack {
  name: string;
  strings: Map<number, string>;
}

export interface ReadbackComparison {
  tables: number;
  packageKeys: number;
  expectedKeys: number;
  /** expected pack with no table in the package */
  missingTables: string[];
  /** table whose instance matches no expected pack, or a second table for the same pack */
  unknownTables: string[];
  /** "pack 0xKEY": expected key absent from its pack's table */
  missing: string[];
  /** "pack 0xKEY": key whose text differs from the newest approved text */
  mismatch: string[];
  /** "pack 0xKEY": key in a table with no approved row in that pack */
  notApproved: string[];
  /** test variant only: strings without the marker (kept plain because the marker would overflow the STBL limit) */
  unmarked: number;
}

/**
 * Compares the package with the hub pack by pack. `expected` is keyed by the STBL resource instance, so a text
 * in the wrong pack, or an older approved text winning over the newest one, is reported.
 */
export function compareWithExpected(
  resources: StblResource[],
  expected: Map<bigint, ExpectedPack>,
  testVariant: boolean
): ReadbackComparison {
  const result: ReadbackComparison = {
    tables: resources.length,
    packageKeys: 0,
    expectedKeys: 0,
    missingTables: [],
    unknownTables: [],
    missing: [],
    mismatch: [],
    notApproved: [],
    unmarked: 0,
  };
  const seen = new Set<bigint>();
  for (const resource of resources) {
    const pack = expected.get(resource.instance);
    if (!pack || seen.has(resource.instance)) {
      result.unknownTables.push(`0x${resource.instance.toString(16).padStart(16, '0')}`);
      continue;
    }
    seen.add(resource.instance);
    for (const [key, raw] of resource.strings) {
      result.packageKeys += 1;
      const text = testVariant ? stripTestMarker(key, raw) : raw;
      if (testVariant && text === raw) result.unmarked += 1;
      const want = pack.strings.get(key);
      if (want === undefined) result.notApproved.push(`${pack.name} ${hexKey(key)}`);
      else if (want !== text) result.mismatch.push(`${pack.name} ${hexKey(key)}`);
    }
    for (const key of pack.strings.keys()) {
      if (!resource.strings.has(key)) result.missing.push(`${pack.name} ${hexKey(key)}`);
    }
  }
  for (const [instance, pack] of expected) {
    result.expectedKeys += pack.strings.size;
    if (!seen.has(instance)) {
      result.missingTables.push(pack.name);
      for (const key of pack.strings.keys()) result.missing.push(`${pack.name} ${hexKey(key)}`);
    }
  }
  return result;
}
