import { and, eq, ne } from 'drizzle-orm';
import { db } from '@/db';
import { translationLintDismissals } from '@/db/schema';
import { ValidationError } from '@/lib/errors';
import { activeLintDismissalCodes, lintDismissalHash, type LintDismissals } from '@/lib/lint-dismissal';
import { DISMISSABLE_LINT_CODES, lintTranslation } from '@/lib/translation-lint';

type RowText = { translationId: number; sourceText: string; targetText: string };

/** Codes dismissed on this row that still hold for its current text; an edit on either side drops them. */
export async function listLintDismissals({ translationId, sourceText, targetText }: RowText): Promise<LintDismissals> {
  const rows = await db
    .select({ code: translationLintDismissals.code, textHash: translationLintDismissals.textHash })
    .from(translationLintDismissals)
    .where(eq(translationLintDismissals.translationId, translationId));
  return { forText: targetText, codes: activeLintDismissalCodes(rows, sourceText, targetText) };
}

/** `seen` is the text the reviewer was looking at: a row changed since then (another editor, an import) is not dismissed unseen. */
export async function dismissLint(
  input: RowText & { code: string; editorId: string; seen: { sourceText: string; targetText: string } }
): Promise<LintDismissals> {
  if (input.seen.sourceText !== input.sourceText || input.seen.targetText !== input.targetText) {
    throw new ValidationError('The string changed since it was loaded; reload it and dismiss the warning again.');
  }
  if (!DISMISSABLE_LINT_CODES.has(input.code)) {
    throw new ValidationError(`Lint warning '${input.code}' cannot be dismissed.`);
  }
  if (!lintTranslation(input.sourceText, input.targetText).some((issue) => issue.code === input.code)) {
    throw new ValidationError(`Lint warning '${input.code}' is not reported for this text.`);
  }
  const textHash = lintDismissalHash(input.sourceText, input.targetText);
  await db
    .insert(translationLintDismissals)
    .values({ translationId: input.translationId, code: input.code, textHash, dismissedBy: input.editorId })
    .onConflictDoUpdate({
      target: [translationLintDismissals.translationId, translationLintDismissals.code],
      set: { textHash, dismissedBy: input.editorId, dismissedAt: new Date() },
    });
  // Dismissals made on an older text can never hold again.
  await db
    .delete(translationLintDismissals)
    .where(and(eq(translationLintDismissals.translationId, input.translationId), ne(translationLintDismissals.textHash, textHash)));
  return listLintDismissals(input);
}

export async function restoreLint(input: RowText & { code: string }): Promise<LintDismissals> {
  await db
    .delete(translationLintDismissals)
    .where(and(eq(translationLintDismissals.translationId, input.translationId), eq(translationLintDismissals.code, input.code)));
  return listLintDismissals(input);
}
