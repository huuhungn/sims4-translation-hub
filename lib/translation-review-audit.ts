import { compareProtectedSyntax } from './protected-syntax';
import { decodeSimsText } from './textUtils';
import { lintTranslation, type TranslationLintIssue } from './translation-lint';

export type ReviewGlossaryEntry = {
  id?: number;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext?: string | null;
  isLocked?: boolean;
};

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
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isLotTerm(value: string): boolean {
  return value.trim().toLocaleLowerCase('en-US') === 'lot';
}

function hasSimsLotUsage(text: string): boolean {
  for (const match of text.matchAll(/\bLots?\b/gi)) {
    const index = match.index ?? 0;
    const before = text.slice(Math.max(0, index - 16), index);
    const after = text.slice(index + match[0].length, index + match[0].length + 16);
    if (/\ba\s+$/i.test(before)) continue;
    if (/^\s+of\b/i.test(after)) continue;
    return true;
  }
  return false;
}

function termAppearsInText(termInput: string, textInput: string): boolean {
  const term = decodeSimsText(termInput).trim();
  const text = decodeSimsText(textInput).trim();
  if (!term || !text) return false;

  if (isLotTerm(term)) {
    return hasSimsLotUsage(text);
  }

  const lowerTerm = term.toLocaleLowerCase('vi-VN');
  const lowerText = text.toLocaleLowerCase('vi-VN');
  if (!lowerText.includes(lowerTerm)) return false;

  const needsBoundary = /[\p{L}\p{N}]/u.test(term);
  if (!needsBoundary) return true;

  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(term)}([^\\p{L}\\p{N}_]|$)`, 'iu').test(text);
}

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

  for (const entry of glossaryEntries) {
    const englishTerm = entry.englishTerm?.trim();
    const vietnameseTerm = entry.vietnameseTerm?.trim();
    if (!englishTerm || !vietnameseTerm) continue;
    const key = `${englishTerm.toLocaleLowerCase('en-US')}::${vietnameseTerm.toLocaleLowerCase('vi-VN')}`;
    if (deduped.has(key)) continue;

    const isLocked = entry.isLocked !== false;
    const sourceMatched = termAppearsInText(englishTerm, sourceText);
    if (!sourceMatched) continue;

    deduped.set(key, {
      ...entry,
      englishTerm,
      vietnameseTerm,
      isLocked,
      sourceMatched,
      targetMatched: termAppearsInText(vietnameseTerm, targetText),
    });
  }

  const terms = [...deduped.values()];
  return {
    lockedMissing: terms.filter((entry) => entry.isLocked && !entry.targetMatched),
    lockedMatched: terms.filter((entry) => entry.isLocked && entry.targetMatched),
    referenceMatched: terms.filter((entry) => !entry.isLocked),
  };
}

/** Audit findings a reviewer may approve past only by giving a reason; evaluation risk flags remain hard blockers. */
export function getApprovalWarnings(audit: TranslationReviewAudit): string[] {
  return [
    ...(audit.protectedSyntax.status === 'mismatch' ? ['Protected syntax does not match the source.'] : []),
    ...audit.glossaryAudit.lockedMissing.map((entry) => `Locked glossary term missing: ${entry.englishTerm} -> ${entry.vietnameseTerm}`),
    ...audit.lint.map((issue) => issue.message),
  ];
}

export function buildTranslationReviewAudit(input: {
  sourceText: string;
  targetText: string;
  glossaryEntries?: ReviewGlossaryEntry[];
}): TranslationReviewAudit {
  const protectedSyntax = buildProtectedSyntaxAudit(input.sourceText, input.targetText);
  const glossaryAudit = buildGlossaryAudit(input.sourceText, input.targetText, input.glossaryEntries ?? []);
  const reviewBlockers = [
    ...(protectedSyntax.status === 'mismatch' ? ['format_mismatch'] : []),
    ...glossaryAudit.lockedMissing.map((entry) => `locked_glossary_missing:${entry.englishTerm}`),
  ];

  return {
    protectedSyntax,
    glossaryAudit,
    reviewBlockers,
    lint: lintTranslation(input.sourceText, input.targetText),
  };
}
