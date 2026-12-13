import { inflateSync } from 'node:zlib';

/**
 * Independent reader for the .package files the hub writes and the game ships, used to read an export back
 * from disk and to list the game's English strings. It does not share code with lib/package-writer.ts on purpose:
 * a readback that reused the writer's layout constants could not catch a writer bug.
 */

export const STBL_TYPE = 0x220557da;
const COMPRESSION_NONE = 0x0000;
const COMPRESSION_ZLIB = 0x5a42;
const COMPRESSION_DELETED = 0xffe0;

export interface StblResource {
  type: number;
  group: number;
  instance: bigint;
  strings: Map<number, string>;
}

/** Reads every STBL resource of a DBPF 2.x package. Deleted entries (delta packages) are skipped. */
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

    const stored = bytes.subarray(offset, offset + fileSize);
    let data: Uint8Array;
    if (compression === COMPRESSION_ZLIB) {
      data = inflateSync(stored);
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

export interface ReadbackComparison {
  tables: number;
  packageKeys: number;
  expectedKeys: number;
  /** approved key with an active source that the package lacks */
  missing: number[];
  /** key whose package text is not one of its approved texts */
  mismatch: number[];
  /** package key with no approved row at all */
  notApproved: number[];
  /** test variant only: strings without the marker (kept plain because the marker would overflow the STBL limit) */
  unmarked: number;
}

/**
 * Compares the package with the hub: `expected` maps each approved key to the set of its approved texts,
 * already normalized the way the STBL stores them (CR dropped, LF written as a literal \n).
 */
export function compareWithExpected(
  resources: StblResource[],
  expected: Map<number, Set<string>>,
  testVariant: boolean
): ReadbackComparison {
  const packageTexts = new Map<number, string[]>();
  let unmarked = 0;
  for (const resource of resources) {
    for (const [key, raw] of resource.strings) {
      const text = testVariant ? stripTestMarker(key, raw) : raw;
      if (testVariant && text === raw) {
        unmarked += 1;
      }
      packageTexts.set(key, [...(packageTexts.get(key) ?? []), text]);
    }
  }

  const missing: number[] = [];
  const mismatch: number[] = [];
  const notApproved: number[] = [];
  for (const key of expected.keys()) {
    if (!packageTexts.has(key)) missing.push(key);
  }
  for (const [key, texts] of packageTexts) {
    const approved = expected.get(key);
    if (!approved) notApproved.push(key);
    else if (texts.some((text) => !approved.has(text))) mismatch.push(key);
  }

  return {
    tables: resources.length,
    packageKeys: packageTexts.size,
    expectedKeys: expected.size,
    missing,
    mismatch,
    notApproved,
    unmarked,
  };
}

export const hexKey = (key: number) => `0x${key.toString(16).toUpperCase().padStart(8, '0')}`;
