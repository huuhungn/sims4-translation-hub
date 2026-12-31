import { useMemo } from 'react';
import { dismissedLintCodesFor } from '@/app/workspace/_lib/lint-dismissals';
import { getWorkspaceOptionKey } from '@/app/workspace/_lib/suggestion-options';
import { isSafeRecommendedWorkspaceOption, splitSuggestionEvidenceWarnings } from '@/app/workspace/_lib/suggestion-quality';
import type { WorkspaceDetail } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import {
  buildTranslationReviewAudit,
  type ReviewGlossaryEntry,
  type TranslationReviewAudit,
} from '@/lib/translation-review-audit';

/** The review audits of the open row: its saved text, each of its options with a summary, and the draft. */
export function useReviewAudits({
  detail,
  draftText,
  displaySuggestions,
  reviewGlossaryEntries,
}: {
  detail: WorkspaceDetail | null;
  draftText: string;
  displaySuggestions: WorkspaceSuggestion[];
  reviewGlossaryEntries: ReviewGlossaryEntry[];
}) {
  const approvedReviewAudit = useMemo(
    () =>
      detail && (detail.vietnameseText ?? '').trim().length > 0
        ? buildTranslationReviewAudit({
            sourceText: detail.sourceText ?? detail.englishText ?? '',
            targetText: detail.vietnameseText ?? '',
            glossaryEntries: reviewGlossaryEntries,
            dismissedLintCodes: dismissedLintCodesFor(detail, detail.vietnameseText ?? ''),
          })
        : null,
    [detail, reviewGlossaryEntries]
  );
  const suggestionReviewAudits = useMemo(() => {
    const audits = new Map<string, TranslationReviewAudit>();
    if (!detail) return audits;
    const sourceText = detail.sourceText ?? detail.englishText ?? '';
    for (const suggestion of displaySuggestions) {
      audits.set(
        getWorkspaceOptionKey(suggestion),
        buildTranslationReviewAudit({
          sourceText,
          targetText: suggestion.suggestedText ?? '',
          glossaryEntries: reviewGlossaryEntries,
          dismissedLintCodes: dismissedLintCodesFor(detail, suggestion.suggestedText ?? ''),
        })
      );
    }
    return audits;
  }, [detail, displaySuggestions, reviewGlossaryEntries]);
  const reviewIssueSummary = useMemo(() => {
    const audits = [...suggestionReviewAudits.values()];
    const formatIssues = audits.filter((audit) => audit.protectedSyntax.status === 'mismatch').length;
    const glossaryIssues = audits.filter((audit) => audit.glossaryAudit.lockedMissing.length > 0).length;
    const ragWarnings = displaySuggestions.filter((suggestion) => {
      const splitWarnings = splitSuggestionEvidenceWarnings(suggestion);
      return Boolean(suggestion.ragEvidenceSummary) || splitWarnings.qualityWarnings.length > 0 || splitWarnings.operationalWarnings.length > 0;
    }).length;
    const safeRecommended = displaySuggestions.filter(isSafeRecommendedWorkspaceOption).length;
    return { formatIssues, glossaryIssues, ragWarnings, safeRecommended };
  }, [displaySuggestions, suggestionReviewAudits]);
  const draftReviewAudit = useMemo(
    () =>
      detail && draftText.trim().length > 0
        ? buildTranslationReviewAudit({
            sourceText: detail.sourceText ?? detail.englishText ?? '',
            targetText: draftText,
            glossaryEntries: reviewGlossaryEntries,
            dismissedLintCodes: dismissedLintCodesFor(detail, draftText),
          })
        : null,
    [detail, draftText, reviewGlossaryEntries]
  );

  return {
    approvedReviewAudit,
    suggestionReviewAudits,
    reviewIssueSummary,
    draftReviewAudit,
  };
}
