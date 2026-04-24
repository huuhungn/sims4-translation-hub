import type { IngestTranslationPayloadItem } from '@/types';
import { DEFAULT_PACK_TAG, normalizePackTag } from './sims-reference';
import {
  detectTabularColumn,
  parseTabularFile as parseSharedTabularFile,
  type ParsedTabularSheet,
} from './tabular-upload';

export interface UploadColumnMapping {
  instanceId: string | null;
  englishText: string | null;
  translation: string | null;
  pack: string | null;
}
export type ParsedUploadSheet = ParsedTabularSheet;

export interface UploadBuildResult {
  headers: string[];
  mapping: UploadColumnMapping;
  missingColumns: string[];
  payload: IngestTranslationPayloadItem[];
  rowCount: number;
  groupedCount: number;
  dedupedCandidateCount: number;
}

const INSTANCE_ID_ALIASES = [
  'instanceid',
  'instance_id',
  'instance id',
  'stringid',
  'string_id',
  'string id',
  'key',
];

const ENGLISH_TEXT_ALIASES = [
  'englishtext',
  'english_text',
  'english text',
  'englishtxt',
  'source',
  'source text',
  'source_text',
  'english',
];

const TRANSLATION_ALIASES = [
  'vietnamese',
  'vietnamesetext',
  'vietnamese_text',
  'vietnamese text',
  'translation',
  'translatedtext',
  'translated_text',
  'target',
  'targettext',
  'target_text',
  'vi',
];

const PACK_ALIASES = [
  'pack',
  'packtag',
  'pack_tag',
  'dlc',
  'dlctag',
  'dlc_tag',
];

function sanitizeCell(value: unknown): string {
  if (typeof value === 'string') {
    return value
      .replace(/^\ufeff/, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  return '';
}

function detectColumn(headers: string[], aliases: string[]): string | null {
  return detectTabularColumn(headers, aliases);
}

export function suggestColumnMapping(headers: string[]): UploadColumnMapping {
  return {
    instanceId: detectColumn(headers, INSTANCE_ID_ALIASES),
    englishText: detectColumn(headers, ENGLISH_TEXT_ALIASES),
    translation: detectColumn(headers, TRANSLATION_ALIASES),
    pack: detectColumn(headers, PACK_ALIASES),
  };
}

export async function parseUploadFile(file: File): Promise<ParsedUploadSheet> {
  return parseSharedTabularFile(file);
}

export function buildIngestPayloadFromMappedRows(
  rows: Record<string, string>[],
  mapping: UploadColumnMapping,
  fallbackPackTag: string
): UploadBuildResult {
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const missingColumns = Object.entries(mapping)
    .filter(([key, value]) => key !== 'pack' && !value)
    .map(([key]) => key);

  if (missingColumns.length > 0) {
    return {
      headers,
      mapping,
      missingColumns,
      payload: [],
      rowCount: rows.length,
      groupedCount: 0,
      dedupedCandidateCount: 0,
    };
  }

  const grouped = new Map<
    string,
    {
      instanceId: string;
      dlcTag: string;
      englishText: string;
      options: string[];
      optionSet: Set<string>;
    }
  >();

  for (const row of rows) {
    const instanceId = sanitizeCell(row[mapping.instanceId as string]);
    const englishText = sanitizeCell(row[mapping.englishText as string]);
    const translation = sanitizeCell(row[mapping.translation as string]);
    const rowPack = mapping.pack ? sanitizeCell(row[mapping.pack]) : '';
    const dlcTag = normalizePackTag(rowPack || fallbackPackTag) || DEFAULT_PACK_TAG;

    if (!instanceId || !englishText || !translation || !dlcTag) {
      continue;
    }

    const key = `${instanceId}|${dlcTag}`;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        instanceId,
        dlcTag,
        englishText,
        options: [translation],
        optionSet: new Set([translation]),
      });
      continue;
    }

    if (!existing.optionSet.has(translation)) {
      existing.optionSet.add(translation);
      existing.options.push(translation);
    }
  }

  const payload: IngestTranslationPayloadItem[] = [...grouped.values()].map((entry) => ({
    instanceId: entry.instanceId,
    dlcTag: entry.dlcTag,
    englishText: entry.englishText,
    options: entry.options,
  }));

  return {
    headers,
    mapping,
    missingColumns: [],
    payload,
    rowCount: rows.length,
    groupedCount: payload.length,
    dedupedCandidateCount: payload.reduce((sum, item) => sum + item.options.length, 0),
  };
}
