import { inflateSync } from 'node:zlib';

/**
 * Independent reader for the .package files the hub writes and the game ships, used to read an export back
 * from disk and to list the game's English strings. It does not share code with lib/package-writer.ts on purpose:
 * a readback that reused the writer's layout constants could not catch a writer bug.
 */

export const STBL_TYPE = 0x220557da;
const COMPRESSION_NONE = 0x0000;
const COMPRESSION_ZLIB = 0x5a42;
/** EA's RefPack (QFS), which the game's own string packages use */
const COMPRESSION_REFPACK = 0xffff;
const COMPRESSION_DELETED = 0xffe0;

export interface StblResource {
  type: number;
  group: number;
  instance: bigint;
  strings: Map<number, string>;
}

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
/** Far above any real string table (the game's largest are a few MB). */
const MAX_STBL_BYTES = 128 * 1024 * 1024;

export function readPackageStbls(bytes: Uint8Array): StblResource[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'DBPF') {
    throw new Error('Not a DBPF package (missing DBPF magic).');
  }
  if (view.getUint32(4, true) !== 2) {
    throw new Error(`Unsupported DBPF major version ${view.getUint32(4, true)}.`);
  }
  const count = view.getUint32(36, true);
  const indexOffset = Number(view.getBigUint64(64, true)) || view.getUint32(40, true);

  let pos = indexOffset;
  const u32 = () => {
    const value = view.getUint32(pos, true);
    pos += 4;
    return value;
  };
  const flags = u32();
  const constType = flags & 1 ? u32() : undefined;
  const constGroup = flags & 2 ? u32() : undefined;
  const constInstanceHigh = flags & 4 ? u32() : undefined;

  const resources: StblResource[] = [];
  for (let i = 0; i < count; i += 1) {
    const type = constType ?? u32();
    const group = constGroup ?? u32();
    const instanceHigh = constInstanceHigh ?? u32();
    const instanceLow = u32();
    const offset = u32();
    const rawSize = u32();
    const memSize = u32();
    const extended = (rawSize & 0x80000000) !== 0;
    const fileSize = rawSize & 0x7fffffff;
    let compression = COMPRESSION_NONE;
    if (extended) {
      compression = view.getUint16(pos, true);
      pos += 4; // compression u16 + committed u16
    }
    if (type !== STBL_TYPE || compression === COMPRESSION_DELETED) {
      continue;
    }
    // The size comes from the file itself, which can be an upload: refuse to allocate for an implausible table.
    if (memSize > MAX_STBL_BYTES) {
      throw new Error(`STBL resource ${i} claims ${memSize} bytes, over the ${MAX_STBL_BYTES}-byte limit.`);
    }

    const stored = bytes.subarray(offset, offset + fileSize);
    let data: Uint8Array;
    if (compression === COMPRESSION_ZLIB) {
      data = inflateSync(stored, { maxOutputLength: Math.max(memSize, 1) });
    } else if (compression === COMPRESSION_REFPACK) {
      data = decompressRefPack(stored, memSize);
    } else if (compression === COMPRESSION_NONE) {
      data = stored;
    } else {
      throw new Error(`STBL resource ${i} uses unsupported compression 0x${compression.toString(16)}.`);
    }
    if (data.length !== memSize) {
      throw new Error(`STBL resource ${i}: inflated ${data.length} bytes, index says ${memSize}.`);
    }
    resources.push({
      type,
      group,
      instance: (BigInt(instanceHigh) << BigInt(32)) | BigInt(instanceLow),
      strings: readStbl(data),
    });
  }
  return resources;
}

/** Decompresses an EA RefPack (QFS) stream: a 0xFB header, then literal runs and back-references. */
export function decompressRefPack(input: Uint8Array, maxSize = Number.MAX_SAFE_INTEGER): Uint8Array {
  const flags = input[0];
  if (input[1] !== 0xfb) {
    throw new Error('Not a RefPack stream (missing 0xFB signature).');
  }
  const sizeBytes = flags & 0x80 ? 4 : 3;
  let pos = 2 + (flags & 0x01 ? sizeBytes : 0); // optional compressed-size field
  let size = 0;
  for (let i = 0; i < sizeBytes; i += 1) size = size * 256 + input[pos + i];
  pos += sizeBytes;
  // The size comes from the stream itself: checked against the index before allocating, so a corrupt package cannot ask for 4 GiB.
  if (size > maxSize) throw new Error(`RefPack stream claims ${size} bytes, index says ${maxSize}.`);

  const out = new Uint8Array(size);
  let outPos = 0;
  while (pos < input.length) {
    const b0 = input[pos++];
    let plain: number;
    let copy = 0;
    let offset = 0;
    if (b0 < 0x80) {
      const b1 = input[pos++];
      plain = b0 & 0x03;
      copy = ((b0 & 0x1c) >> 2) + 3;
      offset = ((b0 & 0x60) << 3) + b1 + 1;
    } else if (b0 < 0xc0) {
      const b1 = input[pos++];
      const b2 = input[pos++];
      plain = (b1 & 0xc0) >> 6;
      copy = (b0 & 0x3f) + 4;
      offset = ((b1 & 0x3f) << 8) + b2 + 1;
    } else if (b0 < 0xe0) {
      const b1 = input[pos++];
      const b2 = input[pos++];
      const b3 = input[pos++];
      plain = b0 & 0x03;
      copy = ((b0 & 0x0c) << 6) + b3 + 5;
      offset = ((b0 & 0x10) << 12) + (b1 << 8) + b2 + 1;
    } else if (b0 < 0xfc) {
      plain = ((b0 & 0x1f) << 2) + 4;
    } else {
      plain = b0 & 0x03; // end marker with its last literals
    }
    if (outPos + plain + copy > size || pos + plain > input.length || offset > outPos + plain) {
      throw new Error('Corrupt RefPack stream.');
    }
    out.set(input.subarray(pos, pos + plain), outPos);
    pos += plain;
    outPos += plain;
    for (let i = 0; i < copy; i += 1, outPos += 1) out[outPos] = out[outPos - offset]; // may overlap: byte by byte
    if (b0 >= 0xfc) break;
  }
  if (outPos !== size) {
    throw new Error(`RefPack stream ended at ${outPos} of ${size} bytes.`);
  }
  return out;
}

/** Parses an STBL v5 resource into key -> text. */
export function readStbl(data: Uint8Array): Map<number, string> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (new TextDecoder().decode(data.subarray(0, 4)) !== 'STBL') {
    throw new Error('Not an STBL resource (missing STBL magic).');
  }
  if (view.getUint16(4, true) !== 5) {
    throw new Error(`Unsupported STBL version ${view.getUint16(4, true)}.`);
  }
  const count = Number(view.getBigUint64(7, true));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const strings = new Map<number, string>();
  let pos = 21; // magic 4, version 2, compressed 1, count 8, reserved 2, strings length 4
  for (let i = 0; i < count; i += 1) {
    const key = view.getUint32(pos, true);
    const length = view.getUint16(pos + 5, true); // after the u8 flags byte
    pos += 7;
    strings.set(key, decoder.decode(data.subarray(pos, pos + length)));
    pos += length;
  }
  if (pos !== data.length) {
    throw new Error(`STBL has ${data.length - pos} trailing bytes after ${count} entries.`);
  }
  return strings;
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

export const hexKey = (key: number) => `0x${key.toString(16).toUpperCase().padStart(8, '0')}`;
