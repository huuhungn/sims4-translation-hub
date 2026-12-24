// Kept apart from workspace.service.ts so it loads without the database or env (the CI test imports it).
import { sql, type SQL } from 'drizzle-orm';
import { translations } from '@/db/schema';
import { LONG_MIN_CHARS, LONG_RATIO, TOKEN_PATTERN } from '@/domain/review-signals/review-signals';

export const WORKSPACE_CONTENT_FILTERS = ['all', 'empty', 'has_content', 'long_target', 'same_as_source'] as const;
export type WorkspaceContentFilter = (typeof WORKSPACE_CONTENT_FILTERS)[number];

// Every character JavaScript's String.prototype.trim() removes. Postgres btrim takes this set as is; its regex \s
// misses NBSP and the other Unicode spaces.
export const JS_TRIM_CHARACTERS =
  '\t\n\v\f\r                  　﻿';

// The row shows the saved Vietnamese text, or the AI suggestion when there is none.
export const ROW_TARGET_TEXT_SQL = sql`coalesce(nullif(${translations.vietnameseText}, ''), ${translations.aiSuggestion})`;

// NFC, then trimmed like JS trim(). Pure ASCII text is already NFC, so it skips normalize(), the costliest step.
function nfcTrimmed(text: SQL) {
  return sql`btrim(case when octet_length(coalesce(${text}, '')) = char_length(coalesce(${text}, ''))
    then coalesce(${text}, '') else normalize(${text}, NFC) end, ${JS_TRIM_CHARACTERS})`;
}

function visibleLength(text: SQL) {
  return sql`char_length(btrim(regexp_replace(${nfcTrimmed(text)}, ${TOKEN_PATTERN.source}, '', 'g'), ${JS_TRIM_CHARACTERS}))`;
}

// SQL twin of getReviewSignals (domain/review-signals/review-signals.ts): NFC, trimmed like JS trim(), game tokens left
// out of the length, case-insensitive comparison. Each costly expression appears once, so Postgres computes it once
// per row, and cheap checks on the raw target come first.
export function buildReviewSignalWhere(
  signal: 'long_target' | 'same_as_source',
  sourceText: SQL,
  targetText: SQL = ROW_TARGET_TEXT_SQL
): SQL {
  if (signal === 'same_as_source') {
    // Equal texts with at least two letters are both non-empty. A bare number or token copied over is not a missed
    // translation, so the letter check runs only on the few rows that are equal.
    return sql`(coalesce(${targetText}, '') <> ''
      and lower(${nfcTrimmed(sourceText)}) = lower(${nfcTrimmed(targetText)})
      and regexp_replace(${nfcTrimmed(sourceText)}, ${TOKEN_PATTERN.source}, '', 'g') ~ ${'[[:alpha:]]{2}'})`;
  }
  // target >= max(minimum, ratio * source) with source > 0, written so each length is computed once: an empty source
  // becomes NaN, and in Postgres numeric NaN is greater than every number, so the comparison is false.
  // shortcut: the raw-length pre-check assumes NFC never lengthens the text; only a few non-Vietnamese code points
  // (for example U+0344) decompose into two, so revisit if the hub ever targets such scripts.
  return sql`(char_length(coalesce(${targetText}, '')) >= ${LONG_MIN_CHARS}
    and ${visibleLength(targetText)}::numeric >= greatest(${LONG_MIN_CHARS}::numeric,
      ${LONG_RATIO}::numeric * coalesce(nullif(${visibleLength(sourceText)}, 0)::numeric, 'NaN'::numeric)))`;
}
