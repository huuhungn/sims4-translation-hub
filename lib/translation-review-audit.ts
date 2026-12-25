import { sourceHasTerm, targetHasTerm, type GlossaryMatchRule } from './glossary-matching';
import { compareProtectedSyntax } from './protected-syntax';
import { decodeSimsText } from './textUtils';
import { DISMISSABLE_LINT_CODES, lintTranslation, type TranslationLintIssue } from './translation-lint';
import { restateStandardsFinding } from './translation-standards';

export type ReviewGlossaryEntry = {
  id?: number;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext?: string | null;
  isLocked?: boolean;
} & GlossaryMatchRule;

export type ProtectedSyntaxAudit = {
  status: 'pass' | 'mismatch';
  missing: string[];
  unexpected: string[];
  lineBreakMismatch: boolean;
  sourceLineBreaks: string[];
  targetLineBreaks: string[];
  tags: {
    source: string[];
    target: string[];
  };
  tokens: {
    source: string[];
    target: string[];
  };
  simsLiterals: {
    source: string[];
    target: string[];
  };
};

export type GlossaryAuditTerm = ReviewGlossaryEntry & {
  sourceMatched: boolean;
  targetMatched: boolean;
  isLocked: boolean;
};

export type GlossaryAudit = {
  lockedMissing: GlossaryAuditTerm[];
  lockedMatched: GlossaryAuditTerm[];
  referenceMatched: GlossaryAuditTerm[];
};

export type TranslationReviewAudit = {
  protectedSyntax: ProtectedSyntaxAudit;
  glossaryAudit: GlossaryAudit;
  reviewBlockers: string[];
  /** Non-blocking style warnings; never added to reviewBlockers. */
  lint: TranslationLintIssue[];
  /** Lint warnings a reviewer dismissed for this exact text; kept so the dismissal can be undone. */
  lintDismissed: TranslationLintIssue[];
};

export function buildProtectedSyntaxAudit(sourceText: string, targetText: string): ProtectedSyntaxAudit {
  const comparison = compareProtectedSyntax(sourceText, targetText);
  const lineBreakMismatch =
    comparison.lineBreaks.source.length !== comparison.lineBreaks.candidate.length ||
    comparison.lineBreaks.source.some((value, index) => value !== comparison.lineBreaks.candidate[index]);

  return {
    status: comparison.matches ? 'pass' : 'mismatch',
    missing: comparison.missing,
    unexpected: comparison.unexpected,
    lineBreakMismatch,
    sourceLineBreaks: comparison.lineBreaks.source,
    targetLineBreaks: comparison.lineBreaks.candidate,
    tags: {
      source: comparison.tags.source,
      target: comparison.tags.candidate,
    },
    tokens: {
      source: comparison.tokens.source,
      target: comparison.tokens.candidate,
    },
    simsLiterals: {
      source: comparison.simsLiterals.source,
      target: comparison.simsLiterals.candidate,
    },
  };
}

export function buildGlossaryAudit(
  sourceText: string,
  targetText: string,
  glossaryEntries: ReviewGlossaryEntry[]
): GlossaryAudit {
  const deduped = new Map<string, GlossaryAuditTerm>();
  const source = decodeSimsText(sourceText);
  const target = decodeSimsText(targetText);

  for (const entry of glossaryEntries) {
    const englishTerm = entry.englishTerm?.trim();
    const vietnameseTerm = entry.vietnameseTerm?.trim();
    if (!englishTerm || !vietnameseTerm) continue;
    const sourceMatched = sourceHasTerm(decodeSimsText(englishTerm), source, entry);
    if (!sourceMatched) continue;

    // Built only for the few terms in the source: the locale-aware lower-casing is slow over a whole glossary.
    const key = `${englishTerm.toLocaleLowerCase('en-US')}::${vietnameseTerm.toLocaleLowerCase('vi-VN')}`;
    if (deduped.has(key)) continue;

    const isLocked = entry.isLocked !== false;
    deduped.set(key, {
      ...entry,
      englishTerm,
      vietnameseTerm,
      isLocked,
      sourceMatched,
      targetMatched: targetHasTerm(target, decodeSimsText(vietnameseTerm), entry.acceptVariants?.map((variant) => decodeSimsText(variant))),
    });
  }

  const terms = [...deduped.values()];
  return {
    lockedMissing: terms.filter((entry) => entry.isLocked && !entry.ambiguous && !entry.targetMatched),
    lockedMatched: terms.filter((entry) => entry.isLocked && entry.targetMatched),
    // Ambiguous terms are hints: when absent from the target they are shown here instead of as missing.
    referenceMatched: terms.filter((entry) => !entry.isLocked || (entry.ambiguous && !entry.targetMatched)),
  };
}

/**
 * A kept-English name or an English-left term that the glossary audit already lists as missing is not repeated: the
 * lint message is rebuilt from its other terms, or dropped when none is left.
 */
function withoutGlossaryRepeats(issue: TranslationLintIssue, glossaryAudit: GlossaryAudit): string | null {
  if ((issue.code !== 'proper_name_translated' && issue.code !== 'english_term_left') || !issue.terms) return issue.message;
  const missing = new Set(glossaryAudit.lockedMissing.map((entry) => entry.englishTerm.toLocaleLowerCase('en-US')));
  const rest = issue.terms.filter((term) => !missing.has(term.toLocaleLowerCase('en-US')));
  if (rest.length === issue.terms.length) return issue.message;
  return restateStandardsFinding(issue.code, rest);
}

/** Audit findings a reviewer may approve past only by giving a reason; evaluation risk flags remain hard blockers. */
export function getApprovalWarnings(audit: TranslationReviewAudit): string[] {
  return [
    ...(audit.protectedSyntax.status === 'mismatch' ? ['Protected syntax does not match the source.'] : []),
    ...audit.glossaryAudit.lockedMissing.map((entry) => `Locked glossary term missing: ${entry.englishTerm} -> ${entry.vietnameseTerm}`),
    // The syntax_mismatch lint restates the protected-syntax line above, so it is listed once.
    ...audit.lint
      .filter((issue) => issue.code !== 'syntax_mismatch')
      .flatMap((issue) => withoutGlossaryRepeats(issue, audit.glossaryAudit) ?? []),
  ];
}

export function buildTranslationReviewAudit(input: {
  sourceText: string;
  targetText: string;
  glossaryEntries?: ReviewGlossaryEntry[];
  /** Lint codes dismissed for this exact source and target text; they are moved out of `lint` and never block. */
  dismissedLintCodes?: readonly string[];
}): TranslationReviewAudit {
  const protectedSyntax = buildProtectedSyntaxAudit(input.sourceText, input.targetText);
  const glossaryAudit = buildGlossaryAudit(input.sourceText, input.targetText, input.glossaryEntries ?? []);
  const allLint = lintTranslation(input.sourceText, input.targetText);
  const dismissed = new Set(input.dismissedLintCodes ?? []);
  // Blockers (encoding_damage below) are not in the dismissable list, so a stored dismissal never hides them.
  const isDismissed = (issue: TranslationLintIssue) => dismissed.has(issue.code) && DISMISSABLE_LINT_CODES.has(issue.code);
  const lint = allLint.filter((issue) => !isDismissed(issue));
  const reviewBlockers = [
    ...(protectedSyntax.status === 'mismatch' ? ['format_mismatch'] : []),
    ...glossaryAudit.lockedMissing.map((entry) => `locked_glossary_missing:${entry.englishTerm}`),
    // Lost letters cannot be approved past: the game draws U+FFFD as a box.
    ...(lint.some((issue) => issue.code === 'encoding_damage') ? ['encoding_damage'] : []),
  ];

  return {
    protectedSyntax,
    glossaryAudit,
    reviewBlockers,
    lint,
    lintDismissed: allLint.filter(isDismissed),
  };
}
