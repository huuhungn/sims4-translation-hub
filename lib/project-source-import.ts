import { detectTabularColumn, type ParsedTabularSheet } from './tabular-upload';

export interface ProjectSourceColumnMapping {
  instanceId: string | null;
  englishText: string | null;
}

export interface ParsedProjectSourceRecord {
  instanceId: string;
  instanceIdShort: string;
  englishText: string;
}

const INSTANCE_ID_ALIASES = [
  'instanceid',
  'instance_id',
  'instance id',
  'key',
  'stringid',
  'string_id',
  'string id',
];

const ENGLISH_TEXT_ALIASES = [
  'english',
  'englishtext',
  'english_text',
  'english text',
  'source',
  'source text',
  'source_text',
  'text',
  'value',
];

function sanitizeCell(value: unknown): string {
  if (typeof value === 'string') {
    return value
      .replace(/^\ufeff/, '')
      .replace(/\r\n?/g, '\n')
      .trim();
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }

  return '';
}

function toHexShort(value: string): string {
  const normalized = value.trim().toUpperCase();
  const withoutPrefix = normalized.startsWith('0X') ? normalized.slice(2) : normalized;
  const compact = withoutPrefix.replace(/[^0-9A-F]/g, '');
  return compact.length > 0 ? compact : withoutPrefix;
}

function toHexDisplay(value: string): string {
  const short = toHexShort(value);
  return short ? `0x${short}` : '0x0';
}

export function suggestProjectSourceColumnMapping(headers: string[]): ProjectSourceColumnMapping {
  return {
    instanceId: detectTabularColumn(headers, INSTANCE_ID_ALIASES),
    englishText: detectTabularColumn(headers, ENGLISH_TEXT_ALIASES),
  };
}

export function buildProjectSourceRecordsFromRows(
  rows: Record<string, string>[],
  mapping: ProjectSourceColumnMapping
): ParsedProjectSourceRecord[] {
  if (!mapping.instanceId || !mapping.englishText) {
    return [];
  }

  const records = new Map<string, ParsedProjectSourceRecord>();

  for (const row of rows) {
    const instanceId = sanitizeCell(row[mapping.instanceId]);
    const englishText = sanitizeCell(row[mapping.englishText]);

    if (!instanceId || !englishText) {
      continue;
    }

    const normalizedInstanceId = toHexDisplay(instanceId);
    records.set(normalizedInstanceId, {
      instanceId: normalizedInstanceId,
      instanceIdShort: toHexShort(instanceId),
      englishText,
    });
  }

  return [...records.values()];
}

export function buildProjectSourceRecordsFromJson(payload: unknown): ParsedProjectSourceRecord[] {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown[] }).items)
      ? (payload as { items: unknown[] }).items
      : [];

  const records = new Map<string, ParsedProjectSourceRecord>();

  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      continue;
    }

    const record = row as Record<string, unknown>;
    const instanceId = sanitizeCell(
      record.instanceId ?? record.instance_id ?? record.key ?? record.stringId ?? record.string_id
    );
    const englishText = sanitizeCell(
      record.englishText ?? record.english_text ?? record.text ?? record.value ?? record.source
    );

    if (!instanceId || !englishText) {
      continue;
    }

    const normalizedInstanceId = toHexDisplay(instanceId);
    records.set(normalizedInstanceId, {
      instanceId: normalizedInstanceId,
      instanceIdShort: toHexShort(instanceId),
      englishText,
    });
  }

  return [...records.values()];
}

export function buildProjectSourceRecordsFromSheet(
  sheet: ParsedTabularSheet,
  mapping?: ProjectSourceColumnMapping
): {
  mapping: ProjectSourceColumnMapping;
  records: ParsedProjectSourceRecord[];
} {
  const resolvedMapping = mapping ?? suggestProjectSourceColumnMapping(sheet.headers);
  return {
    mapping: resolvedMapping,
    records: buildProjectSourceRecordsFromRows(sheet.rows, resolvedMapping),
  };
}
