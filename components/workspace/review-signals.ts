// Row-level hints for the reviewer, computed from the texts already on the row. They flag, they never block.

export type ReviewSignal =
  | { kind: 'same_as_source' }
  | { kind: 'long_target'; ratio: number };

// Game tokens ({0.SimFirstName}, <b>, \n) do not count toward the visible length.
// The workspace list filters run the same rules in SQL (services/workspace.service.ts), so these are shared.
export const TOKEN_PATTERN = /\{[^{}]*\}|<[^<>]*>|\\n/g;
export const LONG_RATIO = 1.8;
export const LONG_MIN_CHARS = 24;

// Counted in code points after NFC, so decomposed Vietnamese (base letter + combining marks) is not over-counted.
function visibleLength(text: string): number {
  return [...text.replace(TOKEN_PATTERN, '').trim()].length;
}

export function getReviewSignals(sourceText: string, targetText: string): ReviewSignal[] {
  const source = sourceText.normalize('NFC').trim();
  const target = targetText.normalize('NFC').trim();
  if (!source || !target) return [];

  const signals: ReviewSignal[] = [];
  // Only text with real words: a bare number or token copied over is not a missed translation.
  // Case-insensitive: "Cancel" kept as "cancel" is still an untranslated copy.
  if (source.toLowerCase() === target.toLowerCase() && /\p{L}{2}/u.test(source.replace(TOKEN_PATTERN, ''))) {
    signals.push({ kind: 'same_as_source' });
  }

  const sourceLength = visibleLength(source);
  const targetLength = visibleLength(target);
  if (sourceLength > 0 && targetLength >= LONG_MIN_CHARS && targetLength / sourceLength >= LONG_RATIO) {
    signals.push({ kind: 'long_target', ratio: Math.round((targetLength / sourceLength) * 10) / 10 });
  }

  return signals;
}
