/**
 * Data-driven glossary term matching shared by the review audit, prompt matching and the impact audit.
 * Matching rules come from the glossary row, so nothing here knows about specific terms.
 */

export type GlossaryMatchRule = {
  /** Extra target spellings that count as the term being present. */
  acceptVariants?: readonly string[] | null;
  /** Case-insensitive regex; its matches in the source are ignored before looking for the English term. */
  excludePattern?: string | null;
  caseSensitive?: boolean | null;
  /** Reference hint only: never counted as missing. */
  ambiguous?: boolean | null;
};

/** Source usages of "Lot" that are the English idiom ("a lot", "lots of"), not the Sims parcel term. */
export const SIMS_LOT_EXCLUDE_PATTERN = String.raw`\ba\s+lots?\b|\blots?\s+of\b`;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Nested quantifiers like (a+)+ and backreferences are the usual catastrophic-backtracking shapes.
const UNSAFE_PATTERN = /\([^()]*[+*][^()]*\)\s*[+*{]|\\[1-9]|\\k</;

export function isValidExcludePattern(pattern: string): boolean {
  if (UNSAFE_PATTERN.test(pattern)) return false;
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

// Blank with spaces (not delete) so the surrounding word boundaries stay intact.
function blankExcluded(text: string, pattern: string | null | undefined): string {
  if (!pattern) return text;
  try {
    return text.replace(new RegExp(pattern, 'gi'), (match) => ' '.repeat(match.length));
  } catch {
    return text;
  }
}

function containsTerm(term: string, text: string, caseSensitive: boolean): boolean {
  // Terms made only of punctuation cannot use word boundaries.
  if (!/[\p{L}\p{N}]/u.test(term)) {
    return caseSensitive ? text.includes(term) : text.toLowerCase().includes(term.toLowerCase());
  }
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(term)}([^\\p{L}\\p{N}_]|$)`, caseSensitive ? 'u' : 'iu').test(text);
}

export function sourceHasTerm(englishTerm: string, sourceText: string, rule: GlossaryMatchRule = {}): boolean {
  const term = englishTerm.trim();
  const text = sourceText.trim();
  if (!term || !text) return false;
  const caseSensitive = rule.caseSensitive === true;
  // Run the stored regex only on text that already contains the term.
  if (!containsTerm(term, text, caseSensitive)) return false;
  return containsTerm(term, blankExcluded(text, rule.excludePattern), caseSensitive);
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
