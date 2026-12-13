import { deflateSync } from 'node:zlib';

const DBPF_HEADER_SIZE = 96;
const INDEX_ENTRY_SIZE = 32;
const INDEX_FLAGS_SIZE = 4;

export const STBL_RESOURCE_TYPE = 0x220557da;
export const STBL_RESOURCE_GROUP = 0x80000000;
export const ENGLISH_LOCALE_CODE = 0x00;
/** zlib, the compression the game's own packages use for most resources */
export const ZLIB_COMPRESSION = 0x5a42;

// BigInt() calls instead of literals: tsconfig targets ES2017, which rejects `123n`.
const FNV64_OFFSET_BASIS = BigInt('0xcbf29ce484222325');
const FNV64_PRIME = BigInt('0x100000001b3');
const UINT64_MASK = BigInt('0xffffffffffffffff');
const LOW_56_BITS_MASK = BigInt('0x00ffffffffffffff');
const UINT32_MASK = BigInt(0xffffffff);
const SHIFT_32 = BigInt(32);
const SHIFT_56 = BigInt(56);

export function fnv1a64(value: string): bigint {
  let hash = FNV64_OFFSET_BASIS;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV64_PRIME) & UINT64_MASK;
  }
  return hash;
}

// Top byte is the locale code, the low 56 bits are the FNV-1a 64 hash of a stable name.
export function buildStblInstance(stableName: string, localeCode: number = ENGLISH_LOCALE_CODE): bigint {
  if (!Number.isInteger(localeCode) || localeCode < 0 || localeCode > 0xff) {
    throw new Error(`Locale code must be a single byte: ${localeCode}.`);
  }

  return (BigInt(localeCode) << SHIFT_56) | (fnv1a64(stableName) & LOW_56_BITS_MASK);
}

export interface StblPackageResource {
  stbl: Uint8Array;
  instance: bigint;
  /** Defaults to STBL_RESOURCE_GROUP; a mod override must reuse the group of the table it replaces. */
  group?: number;
}

/** Writes a DBPF 2.1 package holding one zlib-compressed STBL resource per entry, in the given order. */
export function writeStblPackage(resources: ReadonlyArray<StblPackageResource>): Uint8Array {
  if (resources.length === 0) {
    throw new Error('A package needs at least one STBL resource.');
  }

  const seenInstances = new Set<bigint>();
  let dataSize = 0;
  const stored = resources.map(({ stbl }) => deflateSync(stbl, { level: 9 }));
  for (const [i, { instance }] of resources.entries()) {
    if (instance < BigInt(0) || instance > UINT64_MASK) {
      throw new Error('Resource instance must fit in 64 bits.');
    }
    if (seenInstances.has(instance)) {
      throw new Error(`Duplicate STBL resource instance 0x${instance.toString(16)}.`);
    }
    seenInstances.add(instance);
    dataSize += stored[i].length;
  }

  const indexOffset = DBPF_HEADER_SIZE + dataSize;
  const indexSize = INDEX_FLAGS_SIZE + INDEX_ENTRY_SIZE * resources.length;
  const totalSize = indexOffset + indexSize;

  // Resource offsets are 32-bit and sizes 31-bit (bit 31 of the size field flags the extended compression type).
  if (indexOffset > 0xffffffff) {
    throw new Error('STBL resources are too large for a DBPF package.');
  }

  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  // Header: all unlisted fields stay zero.
  output.set(new TextEncoder().encode('DBPF'), 0);
  view.setUint32(4, 2, true); // major version
  view.setUint32(8, 1, true); // minor version
  view.setUint32(36, resources.length, true); // index entry count
  view.setUint32(44, indexSize, true); // index size
  view.setUint32(60, 3, true); // index minor version
  view.setBigUint64(64, BigInt(indexOffset), true); // index offset

  // Index: flags = 0 (no constant key parts), then one entry per resource.
  view.setUint32(indexOffset, 0, true); // flags
  let resourceOffset = DBPF_HEADER_SIZE;
  let entry = indexOffset + INDEX_FLAGS_SIZE;
  for (const [i, { stbl, instance, group }] of resources.entries()) {
    const data = stored[i];
    if (stbl.length >= 0x80000000 || data.length >= 0x80000000) {
      throw new Error('STBL resource is too large for a DBPF package.');
    }

    output.set(data, resourceOffset);
    view.setUint32(entry, STBL_RESOURCE_TYPE, true);
    view.setUint32(entry + 4, group ?? STBL_RESOURCE_GROUP, true);
    view.setUint32(entry + 8, Number(instance >> SHIFT_32), true); // instance high
    view.setUint32(entry + 12, Number(instance & UINT32_MASK), true); // instance low
    view.setUint32(entry + 16, resourceOffset, true); // resource offset
    view.setUint32(entry + 20, (data.length | 0x80000000) >>> 0, true); // stored size, bit 31 set
    view.setUint32(entry + 24, stbl.length, true); // mem size (uncompressed)
    view.setUint16(entry + 28, ZLIB_COMPRESSION, true); // compression type
    view.setUint16(entry + 30, 1, true); // committed
    resourceOffset += data.length;
    entry += INDEX_ENTRY_SIZE;
  }

  return output;
}
