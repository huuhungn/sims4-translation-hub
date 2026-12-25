/**
 * Data-driven glossary term matching shared by the review audit, prompt matching and the impact audit.
 * Matching rules come from the glossary row, so nothing here knows about specific terms.
 */

export type GlossaryMatchRule = {
  /** Extra target spellings that count as the term being present. */
  acceptVariants?: readonly string[] | null;
  /** Extra English spellings that count as the term in the source (e.g. a plural). */
  sourceVariants?: readonly string[] | null;
  /**
   * `|`-separated literal phrases (case-insensitive). Their occurrences in the source are ignored before
   * looking for the English term. Never compiled as user regex syntax.
   */
  excludePattern?: string | null;
  caseSensitive?: boolean | null;
  /** Reference hint only: never counted as missing. */
  ambiguous?: boolean | null;
};

/** Source usages of "Lot" that are the English idiom ("a lot", "lots of"), not the Sims parcel term. */
export const SIMS_LOT_EXCLUDE_PATTERN = 'a lot|a lots|lot of|lots of';

const MAX_EXCLUDE_LENGTH = 200;
const MAX_EXCLUDE_PHRASES = 20;
const MAX_EXCLUDE_PHRASE_LENGTH = 60;
// Sims strings carry line breaks as the literal two characters "\n", so a word right after one still starts a word.
const ESCAPED_BREAK = String.raw`\\[nr]`;
const BEFORE_WORD = String.raw`(?:(?<![\p{L}\p{N}_])|(?<=${ESCAPED_BREAK}))`;
const AFTER_WORD = String.raw`(?![\p{L}\p{N}_])`;

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitPhrases(value: string): string[] {
  return value.split('|').map((phrase) => phrase.trim());
}

export function isValidExcludePhrases(value: string): boolean {
  if (value.length > MAX_EXCLUDE_LENGTH) return false;
  if (!value.trim()) return true;
  const phrases = splitPhrases(value);
  return (
    phrases.length <= MAX_EXCLUDE_PHRASES &&
    phrases.every((phrase) => phrase.length > 0 && phrase.length <= MAX_EXCLUDE_PHRASE_LENGTH)
  );
}

// Marks the UTF-16 positions covered by any exclusion phrase; null when there are no phrases.
function excludedMask(text: string, phrases: string | null | undefined): boolean[] | null {
  const alternatives = splitPhrases(phrases ?? '')
    .filter(Boolean)
    .map((phrase) => phrase.split(/\s+/).map(escapeRegExp).join(String.raw`\s+`));
  if (alternatives.length === 0) return null;
  // Match each phrase against the original text and mark the union, so overlapping phrases work in any order.
  const mask = new Array<boolean>(text.length).fill(false);
  for (const alternative of alternatives) {
    for (const match of text.matchAll(new RegExp(`${BEFORE_WORD}${alternative}${AFTER_WORD}`, 'giu'))) {
      mask.fill(true, match.index, match.index + match[0].length);
    }
  }
  return mask;
}

// Blank with spaces (not delete) so the surrounding word boundaries stay intact.
function blankExcluded(text: string, phrases: string | null | undefined): string {
  const mask = excludedMask(text, phrases);
  return mask ? text.split('').map((char, index) => (mask[index] ? ' ' : char)).join('') : text;
}

// Compiled word patterns by term, one map per case rule: a scan tests every glossary term on every row, and compiling
// cost more than matching. Only the stateless "u" and "iu" flags may be cached; a shared "g" or "y" pattern would keep
// its lastIndex. `null` marks a term made only of punctuation, which cannot use word boundaries.
const MAX_WORD_PATTERNS = 5000;
const caseSensitivePatterns = new Map<string, RegExp | null>();
const caseInsensitivePatterns = new Map<string, RegExp | null>();

function wordPattern(term: string, caseSensitive: boolean): RegExp | null {
  const patterns = caseSensitive ? caseSensitivePatterns : caseInsensitivePatterns;
  let pattern = patterns.get(term);
  if (pattern === undefined) {
    if (patterns.size >= MAX_WORD_PATTERNS) patterns.clear();
    pattern = /[\p{L}\p{N}]/u.test(term)
      ? new RegExp(`${BEFORE_WORD}${escapeRegExp(term)}${AFTER_WORD}`, caseSensitive ? 'u' : 'iu')
      : null;
    patterns.set(term, pattern);
  }
  return pattern;
}

function containsTerm(term: string, text: string, caseSensitive: boolean): boolean {
  const pattern = wordPattern(term, caseSensitive);
  if (pattern) return pattern.test(text);
  return caseSensitive ? text.includes(term) : text.toLowerCase().includes(term.toLowerCase());
}

export function sourceHasTerm(englishTerm: string, sourceText: string, rule: GlossaryMatchRule = {}): boolean {
  const text = sourceText.trim();
  if (!text || !englishTerm.trim()) return false;
  const terms = [englishTerm, ...(rule.sourceVariants ?? [])].map((term) => term.trim()).filter(Boolean);
  const caseSensitive = rule.caseSensitive === true;
  const anyTerm = (haystack: string) => terms.some((term) => containsTerm(term, haystack, caseSensitive));
  // Blank exclusions only in text that already contains a term.
  return anyTerm(text) && anyTerm(blankExcluded(text, rule.excludePattern));
}

/**
 * Source positions of the English term or a source variant, for highlighting. Uses the same rules as sourceHasTerm:
 * case sensitivity, whole words, and no match that touches an exclusion phrase.
 */
export function findSourceTermRanges(
  sourceText: string,
  englishTerm: string,
  rule: GlossaryMatchRule = {},
  blocked: readonly TextRange[] = []
): TextRange[] {
  const terms = [englishTerm, ...(rule.sourceVariants ?? [])].map((term) => term.trim()).filter(Boolean);
  if (!sourceText) return [];
  return findTermRanges(sourceText, terms, rule.caseSensitive === true, excludedMask(sourceText, rule.excludePattern), blocked);
}

type TextRange = { start: number; end: number };

/**
 * Whole-word ranges of the terms in the given order. A match is skipped when it touches a masked position, a blocked
 * range (e.g. another entry's highlight) or an earlier match, so a blocked long spelling leaves room for a shorter one.
 */
function findTermRanges(
  text: string,
  terms: readonly string[],
  caseSensitive: boolean,
  mask: boolean[] | null,
  blocked: readonly TextRange[]
): TextRange[] {
  const flags = caseSensitive ? 'gu' : 'giu';
  const ranges: TextRange[] = [];
  const overlaps = (start: number, end: number, others: readonly TextRange[]) =>
    others.some((range) => start < range.end && end > range.start);
  for (const term of terms) {
    const pattern = /[\p{L}\p{N}]/u.test(term) ? `${BEFORE_WORD}${escapeRegExp(term)}${AFTER_WORD}` : escapeRegExp(term);
    for (const match of text.matchAll(new RegExp(pattern, flags))) {
      const start = match.index;
      const end = start + match[0].length;
      if (mask?.slice(start, end).some(Boolean)) continue;
      if (overlaps(start, end, blocked) || overlaps(start, end, ranges)) continue;
      ranges.push({ start, end });
    }
  }
  return ranges.sort((left, right) => left.start - right.start);
}

/** Prompt suffix naming the target spellings that also satisfy the term, so evaluators do not penalize them. */
export function formatAcceptedVariants(acceptVariants: readonly string[] | null | undefined): string {
  const variants = (acceptVariants ?? []).map((variant) => variant.trim()).filter(Boolean);
  return variants.length > 0 ? ` (also accepted: ${variants.join(', ')})` : '';
}

export function targetHasTerm(
  targetText: string,
  vietnameseTerm: string,
  acceptVariants: readonly string[] | null = [],
  caseSensitive = false
): boolean {
  const text = targetText.trim();
  if (!text) return false;
  return [vietnameseTerm, ...(acceptVariants ?? [])].some((candidate) => {
    const term = candidate.trim();
    return term.length > 0 && containsTerm(term, text, caseSensitive);
  });
}

/**
 * Target positions of the Vietnamese term or an accepted variant, for highlighting. Uses the same rules as
 * targetHasTerm (whole words, case-insensitive by default); longer spellings win, so "Lô Đất" is not split into "Lô".
 */
export function findTargetTermRanges(
  targetText: string,
  vietnameseTerm: string,
  acceptVariants: readonly string[] | null = [],
  blocked: readonly TextRange[] = [],
  caseSensitive = false
): TextRange[] {
  const terms = [vietnameseTerm, ...(acceptVariants ?? [])]
    .map((term) => term.trim())
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);
  return findTermRanges(targetText, terms, caseSensitive, null, blocked);
}
