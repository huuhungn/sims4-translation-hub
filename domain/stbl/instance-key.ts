/** Convert a decimal string or raw number to 0xHHHHHHHH hex */
export function toHexInstanceId(value: string): string {
  const trimmed = value.trim();

  // Already hex — normalise to 0x + 8-char uppercase
  if (/^0x[0-9a-fA-F]+$/i.test(trimmed)) {
    return '0x' + trimmed.slice(2).toUpperCase().padStart(8, '0');
  }

  // Pure decimal number
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && num >= 0 && num <= 0xFFFFFFFF) {
      return '0x' + (num >>> 0).toString(16).toUpperCase().padStart(8, '0');
    }
  }

  // Passthrough (arbitrary text key — keep as-is)
  return trimmed;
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
