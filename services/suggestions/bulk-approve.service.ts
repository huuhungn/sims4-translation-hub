import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { isProtectedStatus } from '@/domain/translation-status';
import { shouldDeferUnchangedPetBreedAutoApproval } from '@/lib/automation-approval-guards';
import { approveTranslationSuggestion } from './crud.service';
import { autoApproveWorkspaceOption } from './scores.service';
import { getOptionScoreId, listWorkspaceOptions, parseCandidateScoreId } from './workspace-options.service';
import type { CandidateScore, TranslationStatus } from '@/types';

/** Skips approved rows, and human_edited drafts too unless `forceApprove` is set. */
export async function bulkApproveHighestScoredTranslations(
  translationIds: number[],
  approvedBy: string,
  forceApprove = false
): Promise<{
  requestedCount: number;
  approvedCount: number;
  skippedCount: number;
  approvedIds: number[];
  updated: Array<{
    id: number;
    status: TranslationStatus;
    version: number;
    updatedAt: Date;
  }>;
}> {
  const uniqueIds = [...new Set(translationIds.filter(id => Number.isInteger(id) && id > 0))];
  if (uniqueIds.length === 0) {
    return { requestedCount: 0, approvedCount: 0, skippedCount: 0, approvedIds: [], updated: [] };
  }

  const explicit = forceApprove && 'drafts';
  let approvedCount = 0;
  const approvedIds: number[] = [];
  const updated: Array<{
    id: number;
    status: TranslationStatus;
    version: number;
    updatedAt: Date;
  }> = [];

  for (const id of uniqueIds) {
    const [t] = await db
      .select({ status: translations.status, englishText: translations.englishText, candidateScores: translations.candidateScores })
      .from(translations)
      .where(eq(translations.id, id))
      .limit(1);

    if (!t || t.status === 'approved' || (isProtectedStatus(t.status) && !forceApprove)) continue;

    const scores = t.candidateScores as CandidateScore[] | null;
    if (!scores || !Array.isArray(scores)) continue;

    const bestCandidate = scores.find((c) => c.rank === 1);
    if (!bestCandidate || bestCandidate.autoApproveEligible !== true) continue;
    if (shouldDeferUnchangedPetBreedAutoApproval({
      sourceText: t.englishText,
      bestCandidate,
      candidateScores: scores,
    })) continue;

    const optionRef = parseCandidateScoreId(bestCandidate.id);
    if (!optionRef) continue;

    try {
      let result;
      if (optionRef.kind === 'suggestion') {
        result = await approveTranslationSuggestion({ suggestionId: optionRef.rawId, approvedBy, explicit });
      } else if (optionRef.kind === 'history') {
        const options = await listWorkspaceOptions(id);
        const historyOpt = options.find((o) => getOptionScoreId(o) === bestCandidate.id);
        if (historyOpt) {
          result = await autoApproveWorkspaceOption(historyOpt, approvedBy, 'trusted_rag_evidence', explicit);
        }
      }

      if (result) {
        approvedCount++;
        approvedIds.push(id);
        updated.push({
          id: result.translationId,
          status: result.status,
          version: result.version,
          updatedAt: result.updatedAt,
        });
      }
    } catch (error) {
      console.error(`Failed to bulk auto-approve translation ${id} best option ${bestCandidate.id}`, error);
    }
  }

  return {
    requestedCount: uniqueIds.length,
    approvedCount,
    skippedCount: uniqueIds.length - approvedCount,
    approvedIds,
    updated,
  };
}
