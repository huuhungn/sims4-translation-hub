import { suggestTabularColumns } from './tabular-upload';
import {
  buildDictionaryTemplateRows as buildReferenceDictionaryTemplateRows,
  DEFAULT_LOCALE_NAME,
  DEFAULT_PACK_TAG,
} from './sims-reference';

export type DictionaryColumnKey = 'instanceId' | 'text' | 'locale' | 'pack';

export type DictionaryColumnMapping = Record<DictionaryColumnKey, string | null>;

export const DICTIONARY_REQUIRED_COLUMN_KEYS: DictionaryColumnKey[] = ['instanceId', 'text'];

export const DICTIONARY_COLUMN_ALIASES: Record<DictionaryColumnKey, readonly string[]> = {
  instanceId: ['key', 'instance_id', 'instance id', 'instanceid', 'id', 'string id', 'string_id'],
  text: ['value', 'text', 'string', 'source text', 'source_text'],
  locale: ['locale', 'language', 'lang'],
  pack: ['pack', 'pack tag', 'pack_tag', 'packtag', 'dlc', 'dlc tag', 'dlc_tag', 'dlctag'],
};

export const EMPTY_DICTIONARY_COLUMN_MAPPING: DictionaryColumnMapping = {
  instanceId: null,
  text: null,
  locale: null,
  pack: null,
};

export interface DictionaryTemplateRow {
  Key: string;
  Value: string;
  Locale: string;
  Pack: string;
}

export const DICTIONARY_TEMPLATE_ROWS: DictionaryTemplateRow[] = [
  ...buildReferenceDictionaryTemplateRows(),
];

export function suggestDictionaryColumnMapping(headers: string[]): DictionaryColumnMapping {
  return suggestTabularColumns(headers, DICTIONARY_COLUMN_ALIASES);
}

export function getDictionaryColumnMappingIssues(mapping: DictionaryColumnMapping): string[] {
  return DICTIONARY_REQUIRED_COLUMN_KEYS.filter((key) => !mapping[key]);
}

export function hasDuplicateDictionaryColumnMapping(mapping: DictionaryColumnMapping): boolean {
  const selectedColumns = Object.values(mapping).filter((value): value is string => Boolean(value));
  return new Set(selectedColumns).size !== selectedColumns.length;
}

export function applyDictionaryColumnPreset(
  preset: Partial<DictionaryColumnMapping> | null | undefined,
  headers: string[]
): DictionaryColumnMapping {
  if (!preset) {
    return { ...EMPTY_DICTIONARY_COLUMN_MAPPING };
  }

  const headerSet = new Set(headers);
  return {
    instanceId: preset.instanceId && headerSet.has(preset.instanceId) ? preset.instanceId : null,
    text: preset.text && headerSet.has(preset.text) ? preset.text : null,
    locale: preset.locale && headerSet.has(preset.locale) ? preset.locale : null,
    pack: preset.pack && headerSet.has(preset.pack) ? preset.pack : null,
  };
}

export function buildDictionaryPayloadFromRows(
  rows: Record<string, string>[],
  mapping: DictionaryColumnMapping
): Array<Record<string, string>> {
  return rows
    .map((row) => {
      const entry: Record<string, string> = {};

      const instanceId = mapping.instanceId ? row[mapping.instanceId]?.trim() ?? '' : '';
      const text = mapping.text ? row[mapping.text]?.trim() ?? '' : '';
      const locale = mapping.locale ? row[mapping.locale]?.trim() ?? '' : '';
      const pack = mapping.pack ? row[mapping.pack]?.trim() ?? '' : '';

      if (instanceId) {
        entry.instance_id = instanceId;
      }

      if (text) {
        entry.text = text;
      }

      if (locale) {
        entry.locale = locale;
      }

      if (pack) {
        entry.pack = pack;
      }

      return entry;
    })
    .filter((entry) => Object.keys(entry).length > 0);
}

function escapeCsvCell(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }

  return value;
}

export function buildDictionaryTemplateCsv(): string {
  const headers = ['Key', 'Value', 'Locale', 'Pack'];
  const rows = DICTIONARY_TEMPLATE_ROWS.map((row) =>
    [row.Key, row.Value, row.Locale, row.Pack].map(escapeCsvCell).join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}

export function buildDictionaryTemplateRows(): DictionaryTemplateRow[] {
  return [...DICTIONARY_TEMPLATE_ROWS];
}

export function getDefaultDictionaryFallbacks(): {
  locale: string;
  packTag: string;
} {
  return {
    locale: DEFAULT_LOCALE_NAME,
    packTag: DEFAULT_PACK_TAG,
  };
}
