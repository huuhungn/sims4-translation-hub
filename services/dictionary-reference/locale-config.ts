import { env } from '@/lib/env';

export function normalizeLimit(value: number | undefined, fallback: number, max: number): number {
  if (!value || Number.isNaN(value) || value < 1) {
    return fallback;
  }

  return Math.min(Math.floor(value), max);
}

const CROSS_LOCALE_REFERENCE_LOCALE_PRIORITY = [
  'English',
  'French',
  'German',
  'Spanish',
  'Italian',
  'Portuguese',
  'Dutch',
  'Polish',
  'Japanese',
  'Korean',
  'Chinese',
  'Russian',
] as const;

export function getCrossLocaleReferenceLocaleRank(locale: string): number {
  const normalized = locale.toLowerCase();
  const index = CROSS_LOCALE_REFERENCE_LOCALE_PRIORITY.findIndex((candidate) =>
    normalized.startsWith(candidate.toLowerCase())
  );

  return index === -1 ? CROSS_LOCALE_REFERENCE_LOCALE_PRIORITY.length : index;
}

export function getDictionaryReferenceVectorLocaleConfig(): {
  locales: string[];
  isAllLocaleVectorIndex: boolean;
} {
  const rawLocales = env.DICTIONARY_REFERENCE_VECTOR_LOCALES
    .split(',')
    .map((locale) => locale.trim())
    .filter(Boolean);

  if (rawLocales.some((locale) => locale === '*' || locale.toLowerCase() === 'all')) {
    return { locales: [], isAllLocaleVectorIndex: true };
  }

  return {
    locales: rawLocales.length > 0 ? rawLocales : ['English'],
    isAllLocaleVectorIndex: false,
  };
}

export function shouldVectorIndexDictionaryReferenceLocale(locale: string): boolean {
  const config = getDictionaryReferenceVectorLocaleConfig();
  return config.isAllLocaleVectorIndex || config.locales.includes(locale);
}

export function getDictionaryReferenceVectorLocaleScopeLabel(): string {
  const config = getDictionaryReferenceVectorLocaleConfig();
  return config.isAllLocaleVectorIndex ? 'all' : config.locales.join(',') || 'English';
}
