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
const BEFORE_WORD = String.raw`(?<![\p{L}\p{N}_])`;
const AFTER_WORD = String.raw`(?![\p{L}\p{N}_])`;

function escapeRegExp(value: string): string {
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

// Blank with spaces (not delete) so the surrounding word boundaries stay intact.
function blankExcluded(text: string, phrases: string | null | undefined): string {
  const alternatives = splitPhrases(phrases ?? '')
    .filter(Boolean)
    .map((phrase) => phrase.split(/\s+/).map(escapeRegExp).join(String.raw`\s+`));
  if (alternatives.length === 0) return text;
  // Match each phrase against the original text and blank the union, so overlapping phrases work in any order.
  const blanked = new Array<boolean>(text.length).fill(false);
  for (const alternative of alternatives) {
    for (const match of text.matchAll(new RegExp(`${BEFORE_WORD}${alternative}${AFTER_WORD}`, 'giu'))) {
      blanked.fill(true, match.index, match.index + match[0].length);
    }
  }
  return text.split('').map((char, index) => (blanked[index] ? ' ' : char)).join('');
}

function containsTerm(term: string, text: string, caseSensitive: boolean): boolean {
  // Terms made only of punctuation cannot use word boundaries.
  if (!/[\p{L}\p{N}]/u.test(term)) {
    return caseSensitive ? text.includes(term) : text.toLowerCase().includes(term.toLowerCase());
  }
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(term)}([^\\p{L}\\p{N}_]|$)`, caseSensitive ? 'u' : 'iu').test(text);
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

/** Prompt suffix naming the target spellings that also satisfy the term, so evaluators do not penalize them. */
export function formatAcceptedVariants(acceptVariants: readonly string[] | null | undefined): string {
  const variants = (acceptVariants ?? []).map((variant) => variant.trim()).filter(Boolean);
  return variants.length > 0 ? ` (also accepted: ${variants.join(', ')})` : '';
}

export function targetHasTerm(
  targetText: string,
  vietnameseTerm: string,
  acceptVariants: readonly string[] | null = []
): boolean {
  const text = targetText.trim();
  if (!text) return false;
  return [vietnameseTerm, ...(acceptVariants ?? [])].some((candidate) => {
    const term = candidate.trim();
    return term.length > 0 && containsTerm(term, text, false);
  });
}
