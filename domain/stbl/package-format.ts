/**
 * Parser of the .package (DBPF 2.x) and string table (STBL v5) formats, without any Node or browser API so that both
 * package-readback.ts (whole file, node:zlib) and mods-check.ts (slices of a file, in the browser) run the same code.
 * It does not share code with package-writer.ts on purpose: a readback that reused the writer's layout constants could
 * not catch a writer bug.
 */

export const STBL_TYPE = 0x220557da;
export const PACKAGE_HEADER_BYTES = 96;
const COMPRESSION_NONE = 0x0000;
export const COMPRESSION_ZLIB = 0x5a42;
/** EA's RefPack (QFS), which the game's own string packages use */
const COMPRESSION_REFPACK = 0xffff;
export const COMPRESSION_DELETED = 0xffe0;

/** Far above any real string table (the game's largest are a few MB). */
export const MAX_STBL_BYTES = 128 * 1024 * 1024;

export interface StblResource {
  type: number;
  group: number;
  instance: bigint;
  strings: Map<number, string>;
}

export interface PackageEntry {
  /** position in the index, for messages */
  index: number;
  type: number;
  group: number;
  instanceHigh: number;
  instanceLow: number;
  offset: number;
  fileSize: number;
  memSize: number;
  compression: number;
}

/** Reads the header: how many resources the package lists and where that list starts. */
export function readPackageHeader(bytes: Uint8Array): { count: number; indexOffset: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'DBPF') {
    throw new Error('Not a DBPF package (missing DBPF magic).');
  }
  if (view.getUint32(4, true) !== 2) {
    throw new Error(`Unsupported DBPF major version ${view.getUint32(4, true)}.`);
  }
  return {
    count: view.getUint32(36, true),
    indexOffset: Number(view.getBigUint64(64, true)) || view.getUint32(40, true),
  };
}

/** Walks the index; `bytes` starts at the index offset. Lazy, so a count made up by the file allocates nothing. */
export function* readPackageIndex(bytes: Uint8Array, count: number): Generator<PackageEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  const u32 = () => {
    const value = view.getUint32(pos, true);
    pos += 4;
    return value;
  };
  const flags = u32();
  const constType = flags & 1 ? u32() : undefined;
  const constGroup = flags & 2 ? u32() : undefined;
  const constInstanceHigh = flags & 4 ? u32() : undefined;

  for (let index = 0; index < count; index += 1) {
    const type = constType ?? u32();
    const group = constGroup ?? u32();
    const instanceHigh = constInstanceHigh ?? u32();
    const instanceLow = u32();
    const offset = u32();
    const rawSize = u32();
    const memSize = u32();
    let compression = COMPRESSION_NONE;
    if ((rawSize & 0x80000000) !== 0) {
      compression = view.getUint16(pos, true);
      pos += 4; // compression u16 + committed u16
    }
    yield { index, type, group, instanceHigh, instanceLow, offset, fileSize: rawSize & 0x7fffffff, memSize, compression };
  }
}

/** The size comes from the file itself, which can be an upload: refuse to allocate for an implausible table. */
export function assertPlausibleSize({ index, memSize }: PackageEntry): void {
  if (memSize > MAX_STBL_BYTES) {
    throw new Error(`STBL resource ${index} claims ${memSize} bytes, over the ${MAX_STBL_BYTES}-byte limit.`);
  }
}

/** Unpacks every storage except zlib, which each platform inflates with its own API. */
export function unpackStored({ index, compression, memSize }: PackageEntry, stored: Uint8Array): Uint8Array {
  if (compression === COMPRESSION_REFPACK) return decompressRefPack(stored, memSize);
  if (compression === COMPRESSION_NONE) return stored;
  throw new Error(`STBL resource ${index} uses unsupported compression 0x${compression.toString(16)}.`);
}

export function toStblResource(entry: PackageEntry, data: Uint8Array): StblResource {
  if (data.length !== entry.memSize) {
    throw new Error(`STBL resource ${entry.index}: inflated ${data.length} bytes, index says ${entry.memSize}.`);
  }
  return {
    type: entry.type,
    group: entry.group,
    instance: (BigInt(entry.instanceHigh) << BigInt(32)) | BigInt(entry.instanceLow),
    strings: readStbl(data),
  };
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

export const hexKey = (key: number) => `0x${key.toString(16).toUpperCase().padStart(8, '0')}`;
