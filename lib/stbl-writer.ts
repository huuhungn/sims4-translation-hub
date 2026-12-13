export interface StblExportEntry {
  instance_id: string;
  text: string;
  /** Text read from an existing STBL: written byte for byte, without normalizeStblText. */
  raw?: boolean;
}

export const STBL_MAX_STRING_BYTES = 0xffff;

export function normalizeStblText(value: string): string {
  if (!value) {
    return '';
  }

  return value.replace(/\r/g, '').replace(/\n/g, '\\n');
}

export function parseStblKey(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error('STBL entry is missing an instance_id.');
  }

  const normalized = trimmed.toLowerCase();
  let parsed: number;

  if (normalized.startsWith('0x')) {
    parsed = Number.parseInt(normalized.slice(2), 16);
  } else if (/^[0-9a-f]+$/i.test(trimmed)) {
    parsed = Number.parseInt(trimmed, 16);
  } else if (/^\d+$/.test(trimmed)) {
    parsed = Number.parseInt(trimmed, 10);
  } else {
    throw new Error(`Unsupported STBL instance_id format: '${value}'.`);
  }

  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    throw new Error(`Unable to parse STBL instance_id: '${value}'.`);
  }

  if (parsed < 0 || parsed > 0xffffffff) {
    throw new Error(`STBL instance_id is out of 32-bit range: '${value}'.`);
  }

  return parsed >>> 0;
}

export function writeStbl(entries: StblExportEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const dedupedEntries = new Map<number, Uint8Array>();

  for (const entry of entries) {
    const key = parseStblKey(entry.instance_id);
    dedupedEntries.set(key, encoder.encode(entry.raw ? entry.text : normalizeStblText(entry.text)));
  }

  const normalizedEntries = [...dedupedEntries.entries()].sort(([leftKey], [rightKey]) => leftKey - rightKey);
  const entryCount = normalizedEntries.length;

  let stringsLength = entryCount;
  let totalSize = 4 + 2 + 1 + 8 + 2 + 4;

  for (const [, valueBytes] of normalizedEntries) {
    stringsLength += valueBytes.length;
    totalSize += 4 + 1 + 2 + valueBytes.length;
  }

  const arrayBuffer = new ArrayBuffer(totalSize);
  const view = new DataView(arrayBuffer);
  const output = new Uint8Array(arrayBuffer);

  let offset = 0;

  const writeAscii = (value: string) => {
    const bytes = encoder.encode(value);
    output.set(bytes, offset);
    offset += bytes.length;
  };

  const writeUint8 = (value: number) => {
    view.setUint8(offset, value);
    offset += 1;
  };

  const writeInt8 = (value: number) => {
    view.setInt8(offset, value);
    offset += 1;
  };

  const writeUint16 = (value: number) => {
    view.setUint16(offset, value, true);
    offset += 2;
  };

  const writeUint32 = (value: number) => {
    view.setUint32(offset, value, true);
    offset += 4;
  };

  const writeUint64 = (value: number) => {
    view.setBigUint64(offset, BigInt(value), true);
    offset += 8;
  };

  writeAscii('STBL');
  writeUint16(5);
  writeUint8(0);
  writeUint64(entryCount);
  writeUint16(0);
  writeUint32(stringsLength);

  for (const [key, valueBytes] of normalizedEntries) {
    if (valueBytes.length > STBL_MAX_STRING_BYTES) {
      throw new Error(`STBL string for instance_id '${key.toString(16)}' exceeds uint16 length limit.`);
    }

    writeUint32(key);
    writeInt8(0);
    writeUint16(valueBytes.length);
    output.set(valueBytes, offset);
    offset += valueBytes.length;
  }

  return output;
}
