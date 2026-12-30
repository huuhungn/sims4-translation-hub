import type { LintDismissals } from '@/lib/lint-dismissal';

// Lint codes the reviewer dismissed for exactly this text; a text that differs from the one they were saved for gets none.
export function dismissedLintCodesFor(detail: { lintDismissals?: LintDismissals } | null, targetText: string): string[] | undefined {
  return detail?.lintDismissals?.forText === targetText ? detail.lintDismissals.codes : undefined;
}
