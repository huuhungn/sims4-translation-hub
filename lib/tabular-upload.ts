import * as XLSX from 'xlsx';

export type TabularSourceType = 'csv' | 'xlsx';

export interface ParsedTabularSheet {
  headers: string[];
  rows: Record<string, string>[];
  rowCount: number;
  sourceType: TabularSourceType;
  sheetName: string;
}

const HTML_ENTITY_MAP: Record<string, string> = {
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};

export function normalizeTabularHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\ufeff/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function decodeHtmlEntities(input: string): string {
  let output = input;

  output = output.replace(
    /&(quot|apos|lt|gt|amp);|&#39;/g,
    (match) => HTML_ENTITY_MAP[match] ?? match
  );

  output = output.replace(/&#(\d+);/g, (_, codePoint) => {
    const value = Number.parseInt(codePoint, 10);
    return Number.isNaN(value) ? '' : String.fromCodePoint(value);
  });

  output = output.replace(/&#x([0-9a-f]+);/gi, (_, codePoint) => {
    const value = Number.parseInt(codePoint, 16);
    return Number.isNaN(value) ? '' : String.fromCodePoint(value);
  });

  return output;
}

export function sanitizeTabularCell(value: unknown): string {
  if (typeof value === 'string') {
    return decodeHtmlEntities(
      value
        .replace(/^\ufeff/, '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    );
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }

  return '';
}

export function ensureUniqueTabularHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();

  return rawHeaders.map((header, index) => {
    const base = sanitizeTabularCell(header) || `Column ${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

export function detectTabularColumn(headers: string[], aliases: readonly string[]): string | null {
  const normalizedHeaders = headers.map((header) => ({
    original: header,
    normalized: normalizeTabularHeader(header),
  }));

  for (const alias of aliases) {
    const normalizedAlias = normalizeTabularHeader(alias);
    const match = normalizedHeaders.find((header) => header.normalized === normalizedAlias);
    if (match) {
      return match.original;
    }
  }

  for (const alias of aliases) {
    const normalizedAlias = normalizeTabularHeader(alias);
    const match = normalizedHeaders.find((header) => header.normalized.includes(normalizedAlias));
    if (match) {
      return match.original;
    }
  }

  return null;
}

export function suggestTabularColumns<T extends string>(
  headers: string[],
  aliasMap: Record<T, readonly string[]>
): Record<T, string | null> {
  const result = {} as Record<T, string | null>;

  (Object.keys(aliasMap) as T[]).forEach((key) => {
    result[key] = detectTabularColumn(headers, aliasMap[key]);
  });

  return result;
}

export function getTabularSourceType(filename: string): TabularSourceType {
  const extension = filename.split('.').pop()?.toLowerCase();
  return extension === 'xlsx' || extension === 'xls' ? 'xlsx' : 'csv';
}

export function parseTabularArrayBuffer(input: {
  buffer: ArrayBuffer;
  filename: string;
}): ParsedTabularSheet {
  const sourceType = getTabularSourceType(input.filename);

  const workbook =
    sourceType === 'csv'
      ? XLSX.read(new TextDecoder('utf-8').decode(input.buffer), {
          type: 'string',
          raw: false,
          codepage: 65001,
        })
      : XLSX.read(input.buffer, {
          type: 'array',
          raw: false,
          cellHTML: false,
          cellText: true,
        });

  const sheetName = workbook.SheetNames[0] ?? 'Sheet1';
  const worksheet = workbook.Sheets[sheetName];
  const table = XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(worksheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: false,
  });

  const rawHeaders = (table[0] ?? []).map((cell) => sanitizeTabularCell(cell));
  const headers = ensureUniqueTabularHeaders(rawHeaders);

  const rows = table
    .slice(1)
    .map((row) => {
      const record: Record<string, string> = {};
      headers.forEach((header, index) => {
        record[header] = sanitizeTabularCell(row[index]);
      });
      return record;
    })
    .filter((row) => Object.values(row).some((value) => value.length > 0));

  return {
    headers,
    rows,
    rowCount: rows.length,
    sourceType,
    sheetName,
  };
}

export async function parseTabularFile(file: File): Promise<ParsedTabularSheet> {
  const buffer = await file.arrayBuffer();
  return parseTabularArrayBuffer({
    buffer,
    filename: file.name,
  });
}
