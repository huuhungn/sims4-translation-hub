import { inflateSync } from 'node:zlib';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

// File layouts adapted from "The Sims 4 Translator" by voky1
// (https://github.com/voky1/sims4-translator, MIT License): the .dct dictionary
// container (storages/dictionaries.py, packer/__init__.py) and the STBLXMLResources
// export (windows/export_dialog.py).

export type CommunityTmEntry = {
  /** Hex string id when the file carries one. */
  key?: string;
  source: string;
  target: string;
};

export type CommunityTmParseResult = {
  entries: CommunityTmEntry[];
  /** Rows read from the file but dropped (empty source or target, identical, malformed). */
  skipped: number;
};

export const COMMUNITY_TM_MAX_DECOMPRESSED_BYTES = 50 * 1024 * 1024;
export const COMMUNITY_TM_MAX_ENTRIES = 500_000;

export class CommunityTmParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommunityTmParseError';
  }
}

function inflateCapped(data: Uint8Array): Buffer {
  try {
    return inflateSync(data, { maxOutputLength: COMMUNITY_TM_MAX_DECOMPRESSED_BYTES });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw new CommunityTmParseError(
        `Decompressed content exceeds ${COMMUNITY_TM_MAX_DECOMPRESSED_BYTES / 1024 / 1024} MB.`
      );
    }
    throw new CommunityTmParseError('The file is corrupt: zlib data could not be decompressed.');
  }
}

/** Packer string: uint32 LE length, one compression flag byte, then the (zlib) UTF-8 payload. */
function readPackerString(data: Uint8Array, offset: number): string {
  if (data.length < offset + 5) throw new CommunityTmParseError('The .dct file is truncated.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const length = view.getUint32(offset, true);
  const compressed = data[offset + 4] !== 0;
  const start = offset + 5;
  if (length > data.length - start) throw new CommunityTmParseError('The .dct file is truncated.');
  const payload = data.subarray(start, start + length);
  if (compressed) return inflateCapped(payload).toString('utf8');
  if (length > COMMUNITY_TM_MAX_DECOMPRESSED_BYTES) {
    throw new CommunityTmParseError(`Content exceeds ${COMMUNITY_TM_MAX_DECOMPRESSED_BYTES / 1024 / 1024} MB.`);
  }
  return Buffer.from(payload).toString('utf8');
}

// The translator stores line breaks as a literal backslash-n; this app keeps real newlines.
function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\\n/g, '\n').replace(/\r/g, '').replace(/\0/g, '').trim() : '';
}

function toHexKey(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value.toString(16).padStart(8, '0');
  if (typeof value === 'string' && /^(0x)?[0-9a-f]{1,8}$/i.test(value.trim())) {
    return value.trim().replace(/^0x/i, '').toLowerCase().padStart(8, '0');
  }
  return undefined;
}

function collect(rows: Array<{ key: unknown; source: unknown; target: unknown }>): CommunityTmParseResult {
  if (rows.length > COMMUNITY_TM_MAX_ENTRIES) {
    throw new CommunityTmParseError(`The file has ${rows.length} entries; the maximum is ${COMMUNITY_TM_MAX_ENTRIES}.`);
  }
  const entries: CommunityTmEntry[] = [];
  let skipped = 0;
  for (const row of rows) {
    const source = cleanText(row.source);
    const target = cleanText(row.target);
    if (!source || !target || source === target) {
      skipped++;
      continue;
    }
    entries.push({ key: toHexKey(row.key), source, target });
  }
  return { entries, skipped };
}

function parseDct(data: Uint8Array): CommunityTmParseResult {
  let json: string;
  if (data.length >= 4 && Buffer.from(data.subarray(0, 3)).toString('latin1') === 'DCT') {
    json = readPackerString(data, 4); // byte 3 is the format version; items keep [id, source, dest] in every version
  } else {
    json = inflateCapped(data).toString('utf8'); // legacy v1: the whole file is one zlib block
  }

  let items: unknown;
  try {
    items = JSON.parse(json);
  } catch {
    throw new CommunityTmParseError('The dictionary content is not valid JSON.');
  }
  if (!Array.isArray(items)) throw new CommunityTmParseError('The dictionary content is not a list of entries.');

  return collect(
    items.map((item) => (Array.isArray(item) ? { key: item[0], source: item[1], target: item[2] } : { key: null, source: null, target: null }))
  );
}

function parseXml(data: Uint8Array): CommunityTmParseResult {
  if (data.length > COMMUNITY_TM_MAX_DECOMPRESSED_BYTES) {
    throw new CommunityTmParseError(`The XML file exceeds ${COMMUNITY_TM_MAX_DECOMPRESSED_BYTES / 1024 / 1024} MB.`);
  }
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
    isArray: (name) => name === 'Table' || name === 'String',
  });

  const text = Buffer.from(data).toString('utf8').replace(/^﻿/, '');
  if (XMLValidator.validate(text) !== true) throw new CommunityTmParseError('The XML file could not be parsed.');

  let tree: { STBLXMLResources?: { Content?: { Table?: Array<{ String?: Array<Record<string, unknown>> }> } } };
  try {
    tree = parser.parse(text);
  } catch {
    throw new CommunityTmParseError('The XML file could not be parsed.');
  }
  const tables = tree.STBLXMLResources?.Content?.Table;
  if (!tables) throw new CommunityTmParseError('Not a Sims 4 Translator XML export (expected STBLXMLResources/Content/Table).');

  const rows = tables.flatMap((table) =>
    (table?.String ?? []).map((node) => ({ key: node['@_id'], source: node.Source, target: node.Dest }))
  );
  return collect(rows);
}

/** Parses a Sims 4 Translator dictionary (.dct, current or legacy) or XML export; the format is detected from the bytes. */
export function parseCommunityTmFile(data: Uint8Array): CommunityTmParseResult {
  if (data.length === 0) throw new CommunityTmParseError('The file is empty.');
  const head = Buffer.from(data.subarray(0, 64)).toString('utf8').replace(/^﻿/, '').trimStart();
  return head.startsWith('<') ? parseXml(data) : parseDct(data);
}
