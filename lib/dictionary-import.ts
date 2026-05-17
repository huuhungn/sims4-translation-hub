import {
  buildDictionaryTemplateRows as buildReferenceDictionaryTemplateRows,
  DEFAULT_LOCALE_NAME,
  DEFAULT_PACK_TAG,
} from './sims-reference';

export interface DictionaryTemplateRow {
  Key: string;
  Value: string;
  Locale: string;
  Pack: string;
}

export const DICTIONARY_TEMPLATE_ROWS: DictionaryTemplateRow[] = [
  ...buildReferenceDictionaryTemplateRows(),
];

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
