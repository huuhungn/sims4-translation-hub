// Kept apart from workspace.service.ts so it loads without the database or env (the CI test imports it).
import { sql, type SQL } from 'drizzle-orm';
import { translations } from '@/db/schema';
import { LONG_MIN_CHARS, LONG_RATIO, TOKEN_PATTERN } from '@/components/workspace/review-signals';

export const WORKSPACE_CONTENT_FILTERS = ['all', 'empty', 'has_content', 'long_target', 'same_as_source'] as const;
export type WorkspaceContentFilter = (typeof WORKSPACE_CONTENT_FILTERS)[number];

// SQL twin of getReviewSignals (components/workspace/review-signals.ts): NFC, trimmed, game tokens left out of the
// length, case-insensitive comparison. The row shows the saved Vietnamese text, or the AI suggestion when there is none.
function reviewSignalTrimmed(text: SQL) {
  return sql`regexp_replace(normalize(coalesce(${text}, ''), NFC), ${'^\\s+|\\s+$'}, '', 'g')`;
}

function reviewSignalVisibleLength(text: SQL) {
  return sql`char_length(regexp_replace(regexp_replace(${reviewSignalTrimmed(text)}, ${TOKEN_PATTERN.source}, '', 'g'), ${'^\\s+|\\s+$'}, '', 'g'))`;
}

export function buildReviewSignalWhere(
  signal: 'long_target' | 'same_as_source',
  sourceText: SQL,
  targetText: SQL = sql`coalesce(nullif(${translations.vietnameseText}, ''), ${translations.aiSuggestion})`
): SQL {
  const source = reviewSignalTrimmed(sourceText);
  const target = reviewSignalTrimmed(targetText);
  if (signal === 'same_as_source') {
    // Only text with real words: a bare number or token copied over is not a missed translation.
    return sql`(${source} <> '' and lower(${source}) = lower(${target}) and regexp_replace(${source}, ${TOKEN_PATTERN.source}, '', 'g') ~ ${'[[:alpha:]]{2}'})`;
  }
  const sourceLength = reviewSignalVisibleLength(sourceText);
  const targetLength = reviewSignalVisibleLength(targetText);
  return sql`(${sourceLength} > 0 and ${targetLength} >= ${LONG_MIN_CHARS} and ${targetLength}::numeric >= ${sourceLength} * ${LONG_RATIO}::numeric)`;
}
