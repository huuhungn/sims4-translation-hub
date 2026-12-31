import { createHash } from 'node:crypto';

// A reviewer's dismissal of one lint warning on one row holds only while the row's source and Vietnamese text are the
// ones it was made on. Server side only (node:crypto); the client gets the codes that still hold with the text they hold for.

export type LintDismissalRow = { code: string; textHash: string };

export type { LintDismissals } from '@/contracts/workspace';

export function lintDismissalHash(sourceText: string, targetText: string): string {
  // NUL cannot occur in either text, so ("ab", "c") and ("a", "bc") hash differently.
  return createHash('sha256').update(`${sourceText}\u0000${targetText}`).digest('hex');
}

export function activeLintDismissalCodes(rows: readonly LintDismissalRow[], sourceText: string, targetText: string): string[] {
  const hash = lintDismissalHash(sourceText, targetText);
  return rows.filter((row) => row.textHash === hash).map((row) => row.code);
}
