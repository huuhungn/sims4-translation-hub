const DBPF_HEADER_SIZE = 96;
const INDEX_ENTRY_SIZE = 32;
const INDEX_FLAGS_SIZE = 4;

export const STBL_RESOURCE_TYPE = 0x220557da;
export const STBL_RESOURCE_GROUP = 0x80000000;
export const ENGLISH_LOCALE_CODE = 0x00;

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

export function writeStblPackage({ stbl, instance }: { stbl: Uint8Array; instance: bigint }): Uint8Array {
  if (instance < BigInt(0) || instance > UINT64_MASK) {
    throw new Error('Resource instance must fit in 64 bits.');
  }

  const indexOffset = DBPF_HEADER_SIZE + stbl.length;
  const indexSize = INDEX_FLAGS_SIZE + INDEX_ENTRY_SIZE;
  const totalSize = indexOffset + indexSize;

  // DBPF stores sizes in 31 bits (bit 31 of the size field flags the extended compression type).
  if (stbl.length >= 0x80000000) {
    throw new Error('STBL resource is too large for a DBPF package.');
  }

  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  // Header: all unlisted fields stay zero.
  output.set(new TextEncoder().encode('DBPF'), 0);
  view.setUint32(4, 2, true); // major version
  view.setUint32(8, 1, true); // minor version
  view.setUint32(36, 1, true); // index entry count
  view.setUint32(44, indexSize, true); // index size
  view.setUint32(60, 3, true); // index minor version
  view.setBigUint64(64, BigInt(indexOffset), true); // index offset

  output.set(stbl, DBPF_HEADER_SIZE);

  // Index: flags = 0 (no constant key parts), then one entry.
  let offset = indexOffset;
  view.setUint32(offset, 0, true); // flags
  offset += INDEX_FLAGS_SIZE;
  view.setUint32(offset, STBL_RESOURCE_TYPE, true);
  view.setUint32(offset + 4, STBL_RESOURCE_GROUP, true);
  view.setUint32(offset + 8, Number(instance >> SHIFT_32), true); // instance high
  view.setUint32(offset + 12, Number(instance & UINT32_MASK), true); // instance low
  view.setUint32(offset + 16, DBPF_HEADER_SIZE, true); // resource offset
  view.setUint32(offset + 20, (stbl.length | 0x80000000) >>> 0, true); // file size, bit 31 set
  view.setUint32(offset + 24, stbl.length, true); // mem size
  view.setUint16(offset + 28, 0x0000, true); // compression type: uncompressed
  view.setUint16(offset + 30, 1, true); // committed

  return output;
}
