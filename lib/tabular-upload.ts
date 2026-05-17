import * as Papa from 'papaparse';
import type ExcelJS from 'exceljs';

export type TabularSourceType = 'csv' | 'xlsx';

export interface ParsedTabularSheet {
  headers: string[];
  rows: Record<string, string>[];
  rowCount: number;
  sourceType: TabularSourceType;
  sheetName: string;
}

export interface ParseTabularOptions {
  rawTextColumns?: readonly string[];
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

export function preserveTabularCell(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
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
  if (extension === 'xls') {
    throw new Error('Legacy .xls files are not supported. Save the spreadsheet as .xlsx or .csv and upload again.');
  }
  return extension === 'xlsx' ? 'xlsx' : 'csv';
}

function cellToText(cell: ExcelJS.Cell): string {
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return cell.text;
}

function parseCsvTable(buffer: ArrayBuffer): { table: unknown[][]; sheetName: string } {
  const text = new TextDecoder('utf-8').decode(buffer);
  const parsed = Papa.parse<unknown[]>(text, {
    skipEmptyLines: 'greedy',
  });

  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    throw new Error(`CSV parse error on row ${first.row ?? 'unknown'}: ${first.message}`);
  }

  return { table: parsed.data, sheetName: 'CSV' };
}

async function parseExcelTable(buffer: ArrayBuffer): Promise<{ table: unknown[][]; sheetName: string }> {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error('The uploaded file has no worksheet.');
  }

  const table: unknown[][] = [];
  for (let rowNumber = 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const values = Array.from({ length: worksheet.columnCount }, (_, index) => cellToText(row.getCell(index + 1)));
    if (values.some((value) => sanitizeTabularCell(value).length > 0)) {
      table.push(values);
    }
  }

  return { table, sheetName: worksheet.name || 'Sheet1' };
}

export async function parseTabularArrayBuffer(input: {
  buffer: ArrayBuffer;
  filename: string;
  options?: ParseTabularOptions;
}): Promise<ParsedTabularSheet> {
  const sourceType = getTabularSourceType(input.filename);
  const { table, sheetName } =
    sourceType === 'csv'
      ? parseCsvTable(input.buffer)
      : await parseExcelTable(input.buffer);

  const rawHeaders = (table[0] ?? []).map((cell) => sanitizeTabularCell(cell));
  const headers = ensureUniqueTabularHeaders(rawHeaders);
  const rawTextColumnSet = new Set(
    (input.options?.rawTextColumns ?? []).map((column) => normalizeTabularHeader(column))
  );

  const rows = table
    .slice(1)
    .map((row) => {
      const record: Record<string, string> = {};
      headers.forEach((header, index) => {
        record[header] = rawTextColumnSet.has(normalizeTabularHeader(header))
          ? preserveTabularCell(row[index])
          : sanitizeTabularCell(row[index]);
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
  return await parseTabularArrayBuffer({
    buffer,
    filename: file.name,
  });
}
