import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { isProtectedStatus } from '@/domain/translation-status';
import type { WorkspaceOptionDto } from '@/contracts/workspace-options';
import { env } from '@/lib/env';
import { shouldDeferUnchangedPetBreedAutoApproval } from '@/lib/automation-approval-guards';
import {
  AUTO_APPROVE_MARGIN_PERCENT,
  candidateScorePercent,
  getCandidateBlockedReasonForPolicy,
  getCandidateNotScoredReason,
  getCandidateScoreSummary,
  isApprovalCandidateForMode as isApprovalCandidateForModeAt,
  isCandidateNotScored,
  normalizeCandidateScores,
  normalizeScorePercent,
  rankCandidateScores,
  withCloseTie,
  withoutCloseTie,
  type WorkspaceApprovalMode,
  type WorkspaceAutoApprovePolicy,
} from '@/domain/approval-policy/auto-approval';
import { getRagMemoryTrustReport, type RagMemoryTrustReport } from './rag-memory-trust.service';
import { resolveTieWithLlmJudge } from './evaluation.service';
import { approveTranslationSuggestion, createTranslationSuggestion, preserveSuggestedTextInput, suggestionSelect } from './suggestions/crud.service';
import {
  getOptionScoreId,
  getWorkspaceOptionKey,
  listWorkspaceOptions,
  normalizeScoreTextKey,
  parseCandidateScoreId,
  parseWorkspaceOptionKey,
  toHistoryOption,
  toSuggestionOption,
  type BaseWorkspaceOptionRow,
} from './suggestions/workspace-options.service';
import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
  EvaluationRiskFlag,
  TranslationStatus,
} from '@/types';

export type { WorkspaceOptionDto, WorkspaceOptionKind } from '@/contracts/workspace-options';
export { isForceApprovalEligibleCandidate } from '@/domain/approval-policy/auto-approval';
export {
  approveTranslationSuggestion,
  completeProcessingAiSuggestion,
  createProcessingAiSuggestion,
  createTranslationSuggestion,
  deleteTranslationHistory,
  deleteTranslationSuggestion,
  failProcessingAiSuggestion,
  updateTranslationSuggestion,
  type TranslationSuggestionDto,
} from './suggestions/crud.service';
export {
  approvalReasonKey,
  dedupeWorkspaceOptionsForDisplay,
  listWorkspaceOptions,
  toSuggestionOption,
  warningOverrideReasonsByApproval,
} from './suggestions/workspace-options.service';

export async function recordWorkspaceOptionEvaluationScore(input: {
  translationId: number;
  optionKey: string;
  suggestedText: string;
  scoreStatus?: CandidateScore['scoreStatus'];
  score: number;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: EvaluationQualityVerdict;
  reasoning: string;
  rubric?: CandidateEvaluationRubric | null;
  riskFlags?: EvaluationRiskFlag[];
  groundingWarnings?: string[];
  languageStatus?: EvaluationLanguageStatus;
  formatStatus?: EvaluationFormatStatus;
  autoApproveEligible?: boolean;
  autoApproveBlockedReason?: string | null;
  evaluationVersion?: string;
  promptHash?: string | null;
  modelName?: string | null;
  contextPackHash?: string | null;
  evaluatedAt?: string | null;
  ragTrustLevel?: CandidateScore['ragTrustLevel'];
  ragEvidenceSummary?: string;
  evidenceWarnings?: string[];
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
  contextCompleteness?: CandidateScore['contextCompleteness'];
  contextProfile?: CandidateScore['contextProfile'];
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  deterministicOnly?: boolean;
  evaluatedByLlmOptionKeys?: string[];
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  notScoredReasonCategory?: CandidateScore['notScoredReasonCategory'];
  evaluationMode?: CandidateScore['evaluationMode'];
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  sourceCacheStats?: CandidateScore['sourceCacheStats'];
  evaluatedBy: string;
}): Promise<WorkspaceOptionDto> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  const optionRef = parseWorkspaceOptionKey(input.optionKey);

  try {
    return await db.transaction(async (tx) => {
      const [translation] = await tx
        .select({
          id: translations.id,
          candidateScores: translations.candidateScores,
          confidenceScore: translations.confidenceScore,
          evaluationReason: translations.evaluationReason,
          aiSuggestion: translations.aiSuggestion,
        })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      let option: BaseWorkspaceOptionRow;
      if (optionRef.kind === 'history') {
        const [history] = await tx
          .select({
            id: translationVersions.id,
            translationId: translationVersions.translationId,
            version: translationVersions.version,
            vietnameseText: translationVersions.vietnameseText,
            editedBy: translationVersions.editedBy,
            editSource: translationVersions.editSource,
            createdAt: translationVersions.createdAt,
          })
          .from(translationVersions)
          .where(eq(translationVersions.id, optionRef.rawId))
          .limit(1);

        if (!history) {
          throw new NotFoundError('Translation version', optionRef.rawId);
        }
        if (history.translationId !== input.translationId) {
          throw new ValidationError('History entry does not belong to the selected translation.');
        }
        option = toHistoryOption(history);
      } else {
        const [suggestion] = await tx
          .select({ ...suggestionSelect })
          .from(translationSuggestions)
          .where(eq(translationSuggestions.id, optionRef.rawId))
          .limit(1);

        if (!suggestion) {
          throw new NotFoundError('Translation suggestion', optionRef.rawId);
        }
        if (suggestion.translationId !== input.translationId) {
          throw new ValidationError('Suggestion does not belong to the selected translation.');
        }
        option = toSuggestionOption(suggestion);
      }

      const candidateScores = normalizeCandidateScores(translation.candidateScores);
      const scoreTextKey = normalizeScoreTextKey(suggestedText);
      const now = new Date();
      const nextScore: CandidateScore = {
        id: optionRef.scoreId,
        text: suggestedText,
        scoreStatus: input.scoreStatus ?? 'scored',
        score: input.score,
        scorePercent: input.scorePercent ?? normalizeScorePercent(input.score),
        absoluteScore: input.absoluteScore ?? input.scorePercent ?? normalizeScorePercent(input.score),
        relativeRank: input.relativeRank ?? null,
        qualityVerdict: input.qualityVerdict,
        reasoning: input.reasoning,
        rank: 0,
        rubric: input.rubric ?? null,
        riskFlags: input.riskFlags ?? [],
        groundingWarnings: input.groundingWarnings ?? [],
        languageStatus: input.languageStatus,
        formatStatus: input.formatStatus,
        autoApproveEligible: input.autoApproveEligible ?? false,
        autoApproveBlockedReason: input.autoApproveBlockedReason ?? null,
        evaluationVersion: input.evaluationVersion,
        promptHash: input.promptHash ?? null,
        modelName: input.modelName ?? null,
        contextPackHash: input.contextPackHash ?? null,
        evaluatedAt: input.evaluatedAt ?? now.toISOString(),
        ragTrustLevel: input.ragTrustLevel,
        ragEvidenceSummary: input.ragEvidenceSummary,
        evidenceWarnings: input.evidenceWarnings ?? [],
        qualityWarnings: input.qualityWarnings ?? [],
        operationalWarnings: input.operationalWarnings ?? [],
        rerankUsed: input.rerankUsed,
        retrievalVersion: input.retrievalVersion,
        contextCompleteness: input.contextCompleteness,
        contextProfile: input.contextProfile,
        contextBuildMs: input.contextBuildMs,
        ragOnlyMs: input.ragOnlyMs,
        ollamaQueueWaitMs: input.ollamaQueueWaitMs,
        llmEvalMs: input.llmEvalMs,
        parseMs: input.parseMs,
        retryMs: input.retryMs,
        finalizeMs: input.finalizeMs,
        totalMs: input.totalMs,
        deterministicOnly: input.deterministicOnly,
        evaluatedByLlmOptionKeys: input.evaluatedByLlmOptionKeys,
        llmAttemptCount: input.llmAttemptCount,
        llmScoredOptionCount: input.llmScoredOptionCount,
        deterministicScoredOptionCount: input.deterministicScoredOptionCount,
        missingLlmOptionCount: input.missingLlmOptionCount,
        llmFallbackReason: input.llmFallbackReason ?? null,
        notScoredReasonCategory: input.notScoredReasonCategory,
        evaluationMode: input.evaluationMode,
        evaluationJobId: input.evaluationJobId ?? null,
        evaluationJobName: input.evaluationJobName ?? null,
        evaluationJobCreatedAt: input.evaluationJobCreatedAt ?? null,
        evaluationRunCircuitKey: input.evaluationRunCircuitKey ?? null,
        thinkingEnabled: input.thinkingEnabled,
        deepEvaluateReason: input.deepEvaluateReason ?? null,
        pronounAdvisoryUsed: input.pronounAdvisoryUsed,
        retrySkipped: input.retrySkipped,
        qualityFallbackReason: input.qualityFallbackReason ?? null,
        sourceCacheStats: input.sourceCacheStats,
      };
      const sorted = rankCandidateScores([
        ...candidateScores.filter(
          (candidate) =>
            candidate.id !== optionRef.scoreId &&
            normalizeScoreTextKey(candidate.text) !== scoreTextKey
        ),
        nextScore,
      ]);
      const rankedCurrent = sorted.find((candidate) => candidate.id === optionRef.scoreId) ?? {
        ...nextScore,
        rank: sorted.length,
      };

      await tx
        .update(translations)
        .set({
          candidateScores: sorted,
          confidenceScore:
            nextScore.scoreStatus === 'not_scored'
              ? translation.confidenceScore
              : translation.confidenceScore === null
                ? input.score
                : Math.max(translation.confidenceScore, input.score),
          evaluationReason:
            nextScore.scoreStatus === 'not_scored'
              ? translation.evaluationReason
              : input.reasoning,
          evaluatedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, input.translationId));

      await tx.insert(auditLog).values({
        action: 'translation.option_evaluated',
        entityType: optionRef.kind === 'history' ? 'translation_versions' : 'translation_suggestions',
        entityId: optionRef.rawId,
        details: {
          translationId: input.translationId,
          optionKey: input.optionKey,
          scoreStatus: nextScore.scoreStatus,
          score: input.score,
          scorePercent: input.scorePercent ?? normalizeScorePercent(input.score),
          absoluteScore: input.absoluteScore ?? input.scorePercent ?? normalizeScorePercent(input.score),
          qualityVerdict: input.qualityVerdict ?? null,
          riskFlags: input.riskFlags ?? [],
          groundingWarnings: input.groundingWarnings ?? [],
          autoApproveEligible: input.autoApproveEligible ?? false,
          contextCompleteness: input.contextCompleteness ?? null,
        },
        performedBy: input.evaluatedBy,
        createdAt: now,
      });

      return {
        ...option,
        scoreStatus: rankedCurrent.scoreStatus ?? (isCandidateNotScored(rankedCurrent) ? 'not_scored' : 'scored'),
        isNotScored: isCandidateNotScored(rankedCurrent),
        notScoredReason: getCandidateNotScoredReason(rankedCurrent),
        score: rankedCurrent.score,
        scorePercent: candidateScorePercent(rankedCurrent),
        absoluteScore: isCandidateNotScored(rankedCurrent) ? null : rankedCurrent.absoluteScore ?? candidateScorePercent(rankedCurrent),
        relativeRank: rankedCurrent.relativeRank ?? rankedCurrent.rank,
        qualityVerdict: rankedCurrent.qualityVerdict,
        scoreReasoning: rankedCurrent.reasoning,
        scoreRank: rankedCurrent.rank,
        isRecommended: rankedCurrent.autoApproveEligible ?? false,
        rubric: rankedCurrent.rubric ?? null,
        riskFlags: rankedCurrent.riskFlags ?? [],
        groundingWarnings: rankedCurrent.groundingWarnings ?? [],
        languageStatus: rankedCurrent.languageStatus,
        formatStatus: rankedCurrent.formatStatus,
        autoApproveEligible: rankedCurrent.autoApproveEligible ?? false,
        autoApproveBlockedReason: rankedCurrent.autoApproveBlockedReason ?? null,
        evaluationVersion: rankedCurrent.evaluationVersion,
        promptHash: rankedCurrent.promptHash ?? null,
        modelName: rankedCurrent.modelName ?? null,
        contextPackHash: rankedCurrent.contextPackHash ?? null,
        evaluatedAt: rankedCurrent.evaluatedAt ?? null,
        isScoreStale: false,
        ragTrustLevel: rankedCurrent.ragTrustLevel,
        ragEvidenceSummary: rankedCurrent.ragEvidenceSummary,
        evidenceWarnings: rankedCurrent.evidenceWarnings ?? [],
        qualityWarnings: rankedCurrent.qualityWarnings ?? [],
        operationalWarnings: rankedCurrent.operationalWarnings ?? [],
        rerankUsed: rankedCurrent.rerankUsed,
        retrievalVersion: rankedCurrent.retrievalVersion,
        contextCompleteness: rankedCurrent.contextCompleteness,
        contextProfile: rankedCurrent.contextProfile,
        contextBuildMs: rankedCurrent.contextBuildMs,
        ragOnlyMs: rankedCurrent.ragOnlyMs,
        ollamaQueueWaitMs: rankedCurrent.ollamaQueueWaitMs,
        llmEvalMs: rankedCurrent.llmEvalMs,
        parseMs: rankedCurrent.parseMs,
        retryMs: rankedCurrent.retryMs,
        finalizeMs: rankedCurrent.finalizeMs,
        totalMs: rankedCurrent.totalMs,
        deterministicOnly: rankedCurrent.deterministicOnly,
        evaluatedByLlmOptionKeys: rankedCurrent.evaluatedByLlmOptionKeys,
        llmAttemptCount: rankedCurrent.llmAttemptCount,
        llmScoredOptionCount: rankedCurrent.llmScoredOptionCount,
        deterministicScoredOptionCount: rankedCurrent.deterministicScoredOptionCount,
        missingLlmOptionCount: rankedCurrent.missingLlmOptionCount,
        llmFallbackReason: rankedCurrent.llmFallbackReason ?? null,
        notScoredReasonCategory: rankedCurrent.notScoredReasonCategory,
        evaluationMode: rankedCurrent.evaluationMode,
        thinkingEnabled: rankedCurrent.thinkingEnabled,
        deepEvaluateReason: rankedCurrent.deepEvaluateReason ?? null,
        pronounAdvisoryUsed: rankedCurrent.pronounAdvisoryUsed,
        retrySkipped: rankedCurrent.retrySkipped,
        qualityFallbackReason: rankedCurrent.qualityFallbackReason ?? null,
        sourceCacheStats: rankedCurrent.sourceCacheStats,
      };
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to record evaluation for workspace option ${input.optionKey}`, error);
  }
}

export async function clearWorkspaceOptionEvaluationScore(input: {
  translationId: number;
  optionKey: string;
  clearedBy: string;
}): Promise<{ option: WorkspaceOptionDto; clearedCount: number }> {
  const optionRef = parseWorkspaceOptionKey(input.optionKey);

  try {
    const optionsBefore = await listWorkspaceOptions(input.translationId);
    const option = optionsBefore.find((candidate) => getWorkspaceOptionKey(candidate) === input.optionKey);
    if (!option) {
      throw new NotFoundError('Workspace option', input.optionKey);
    }

    const result = await db.transaction(async (tx) => {
      const [translation] = await tx
        .select({
          id: translations.id,
          candidateScores: translations.candidateScores,
          confidenceScore: translations.confidenceScore,
          evaluationReason: translations.evaluationReason,
          evaluatedAt: translations.evaluatedAt,
          aiSuggestion: translations.aiSuggestion,
        })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      const candidateScores = normalizeCandidateScores(translation.candidateScores);
      const optionTextKey = normalizeScoreTextKey(option.suggestedText);
      const remainingScores = rankCandidateScores(
        candidateScores.filter(
          (candidate) =>
            candidate.id !== optionRef.scoreId &&
            normalizeScoreTextKey(candidate.text) !== optionTextKey
        )
      );
      const removedScoreCount = candidateScores.length - remainingScores.length;
      const clearedLegacyFallback =
        candidateScores.length === 0 &&
        option.source === 'ai' &&
        translation.aiSuggestion?.trim() === option.suggestedText.trim() &&
        (translation.confidenceScore !== null ||
          translation.evaluationReason !== null ||
          translation.evaluatedAt !== null);
      const clearedCount = removedScoreCount + (clearedLegacyFallback ? 1 : 0);

      if (clearedCount === 0) {
        return { clearedCount };
      }

      const summary = getCandidateScoreSummary(remainingScores);
      const now = new Date();
      await tx
        .update(translations)
        .set({
          candidateScores: remainingScores.length > 0 ? remainingScores : null,
          confidenceScore: summary.confidenceScore,
          evaluationReason: summary.evaluationReason,
          evaluatedAt: remainingScores.length > 0 ? translation.evaluatedAt : null,
          updatedAt: now,
        })
        .where(eq(translations.id, input.translationId));

      await tx.insert(auditLog).values({
        action: 'translation.option_evaluation_cleared',
        entityType: optionRef.kind === 'history' ? 'translation_versions' : 'translation_suggestions',
        entityId: optionRef.rawId,
        details: {
          translationId: input.translationId,
          optionKey: input.optionKey,
          clearedCount,
        },
        performedBy: input.clearedBy,
        createdAt: now,
      });

      return { clearedCount };
    });

    if (result.clearedCount === 0) {
      return { option, clearedCount: 0 };
    }

    const optionsAfter = await listWorkspaceOptions(input.translationId);
    const clearedOption = optionsAfter.find((candidate) => getWorkspaceOptionKey(candidate) === input.optionKey) ?? {
      ...option,
      score: null,
      scorePercent: null,
      absoluteScore: null,
      relativeRank: null,
      qualityVerdict: undefined,
      scoreReasoning: null,
      scoreRank: null,
      isRecommended: false,
      rubric: null,
      riskFlags: [],
      languageStatus: undefined,
      formatStatus: undefined,
      autoApproveEligible: false,
      autoApproveBlockedReason: null,
    };
    return { option: clearedOption, clearedCount: result.clearedCount };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to clear evaluation for workspace option ${input.optionKey}`, error);
  }
}

export async function clearWorkspaceEvaluationScores(input: {
  translationId: number;
  clearedBy: string;
}): Promise<{
  translationId: number;
  clearedCount: number;
  options: WorkspaceOptionDto[];
}> {
  try {
    const options = await listWorkspaceOptions(input.translationId);
    const optionScoreIds = new Set(options.map((option) => getOptionScoreId(option)));
    const optionTextKeys = new Set(options.map((option) => normalizeScoreTextKey(option.suggestedText)));

    const result = await db.transaction(async (tx) => {
      const [translation] = await tx
        .select({
          id: translations.id,
          candidateScores: translations.candidateScores,
          confidenceScore: translations.confidenceScore,
          evaluationReason: translations.evaluationReason,
          evaluatedAt: translations.evaluatedAt,
        })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      const candidateScores = normalizeCandidateScores(translation.candidateScores);
      const remainingScores = rankCandidateScores(
        candidateScores.filter(
          (candidate) =>
            !optionScoreIds.has(candidate.id) &&
            !optionTextKeys.has(normalizeScoreTextKey(candidate.text))
        )
      );
      const removedScoreCount = candidateScores.length - remainingScores.length;
      const clearedLegacyAggregate =
        candidateScores.length === 0 &&
        options.length > 0 &&
        (translation.confidenceScore !== null ||
          translation.evaluationReason !== null ||
          translation.evaluatedAt !== null);
      const clearedCount = removedScoreCount + (clearedLegacyAggregate ? 1 : 0);

      if (clearedCount === 0) {
        return { clearedCount };
      }

      const summary = getCandidateScoreSummary(remainingScores);
      const now = new Date();
      await tx
        .update(translations)
        .set({
          candidateScores: remainingScores.length > 0 ? remainingScores : null,
          confidenceScore: summary.confidenceScore,
          evaluationReason: summary.evaluationReason,
          evaluatedAt: remainingScores.length > 0 ? translation.evaluatedAt : null,
          updatedAt: now,
        })
        .where(eq(translations.id, input.translationId));

      await tx.insert(auditLog).values({
        action: 'translation.option_evaluations_cleared',
        entityType: 'translations',
        entityId: input.translationId,
        details: {
          translationId: input.translationId,
          clearedCount,
        },
        performedBy: input.clearedBy,
        createdAt: now,
      });

      return { clearedCount };
    });

    return {
      translationId: input.translationId,
      clearedCount: result.clearedCount,
      options: result.clearedCount > 0 ? await listWorkspaceOptions(input.translationId) : options,
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to clear workspace evaluations for translation #${input.translationId}`, error);
  }
}

function getOptionTrustRank(option: WorkspaceOptionDto | undefined): number {
  if (!option) return 0;
  const label = `${option.sourceLabel ?? ''} ${option.editSource ?? ''}`.toLowerCase();
  if (option.source === 'tm' || label.includes('approved')) return 4;
  if (option.source === 'human' || option.kind === 'history' || label.includes('upload')) return 3;
  if (option.source === 'ai') return 1;
  return 2;
}

function getOptionUpdatedAtMs(option: WorkspaceOptionDto | undefined): number {
  if (!option) return 0;
  return new Date(option.updatedAt ?? option.createdAt).getTime() || 0;
}

// The domain policy takes the auto-approve threshold as a parameter; this wrapper passes the env value.
function isApprovalCandidateForMode(
  candidate: CandidateScore,
  policy: WorkspaceAutoApprovePolicy,
  approvalMode: WorkspaceApprovalMode
): boolean {
  return isApprovalCandidateForModeAt(candidate, policy, approvalMode, env.AUTO_APPROVE_MIN_SCORE_PERCENT);
}

function rankWorkspaceScores(
  scores: CandidateScore[],
  optionByScoreId: Map<string, WorkspaceOptionDto>,
  policy: WorkspaceAutoApprovePolicy,
  approvalMode: WorkspaceApprovalMode = 'strict_auto'
): CandidateScore[] {
  return [...scores]
    .sort((left, right) => {
      const leftSafe = isApprovalCandidateForMode(left, policy, approvalMode) ? 1 : 0;
      const rightSafe = isApprovalCandidateForMode(right, policy, approvalMode) ? 1 : 0;
      if (leftSafe !== rightSafe) return rightSafe - leftSafe;

      const scoreDelta = (candidateScorePercent(right) ?? 0) - (candidateScorePercent(left) ?? 0);
      if (scoreDelta !== 0) return scoreDelta;

      const trustDelta = getOptionTrustRank(optionByScoreId.get(right.id)) - getOptionTrustRank(optionByScoreId.get(left.id));
      if (trustDelta !== 0) return trustDelta;

      return getOptionUpdatedAtMs(optionByScoreId.get(right.id)) - getOptionUpdatedAtMs(optionByScoreId.get(left.id));
    })
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      relativeRank: index + 1,
    }));
}

async function autoApproveWorkspaceOption(
  option: WorkspaceOptionDto,
  approvedBy: string,
  policy: WorkspaceAutoApprovePolicy
) {
  if (option.kind === 'history' || option.id < 0) {
    const materialized = await createTranslationSuggestion({
      translationId: option.translationId,
      suggestedText: option.suggestedText,
      source: 'tm',
      createdBy: approvedBy,
      evaluationReason:
        policy === 'bootstrap_auto_approved'
          ? 'Bootstrap auto-approved from evaluated history option.'
          : 'Trusted RAG auto-approved from evaluated history option with approved-memory evidence.',
    });

    return await approveTranslationSuggestion({
      suggestionId: materialized.suggestion.id,
      approvedBy,
    });
  }

  return await approveTranslationSuggestion({
    suggestionId: option.rawId,
    approvedBy,
  });
}

export async function finalizeWorkspaceOptionEvaluations(input: {
  translationId: number;
  evaluatedBy: string;
  autoApprove?: boolean;
  forceApprove?: boolean;
}): Promise<{
  translationId: number;
  recommendedOptionKey: string | null;
  autoApprovedOptionKey: string | null;
  approvalStatus: 'approved' | 'blocked' | 'skipped';
  blockedReason: string | null;
  closeTie: boolean;
}> {
  try {
    const options = await listWorkspaceOptions(input.translationId);
    const optionByScoreId = new Map(options.map((option) => [getOptionScoreId(option), option]));

    const [translation] = await db
      .select({
        candidateScores: translations.candidateScores,
        englishText: translations.englishText,
        status: translations.status,
      })
      .from(translations)
      .where(eq(translations.id, input.translationId))
      .limit(1);

    if (!translation) {
      throw new NotFoundError('Translation', input.translationId);
    }

    const candidateScores = normalizeCandidateScores(translation.candidateScores);
    const workspaceScores = candidateScores.filter((candidate) => optionByScoreId.has(candidate.id));
    if (workspaceScores.length === 0) {
      return {
        translationId: input.translationId,
        recommendedOptionKey: null,
        autoApprovedOptionKey: null,
        approvalStatus: input.autoApprove === true ? 'blocked' : 'skipped',
        blockedReason: input.autoApprove === true ? 'No workspace option scores were available.' : null,
        closeTie: false,
      };
    }

    const memoryTrust = await getRagMemoryTrustReport().catch((error): RagMemoryTrustReport => {
      console.warn('[TranslationSuggestions] Failed to load RAG memory trust state; using bootstrap policy.', error);
      return {
        memoryTrustState: 'bootstrap',
        memoryTrustReasons: ['RAG memory trust state could not be loaded during workspace finalization.'],
        recommendedNextActions: ['Refresh RAG health from Prompt Settings before trusting strict auto-approve.'],
      };
    });
    const autoApprovePolicy: WorkspaceAutoApprovePolicy =
      memoryTrust.memoryTrustState === 'trusted' ? 'trusted_rag_evidence' : 'bootstrap_auto_approved';
    const approvalMode: WorkspaceApprovalMode = input.forceApprove === true ? 'explicit_best' : 'strict_auto';

    const ranked = rankWorkspaceScores(workspaceScores, optionByScoreId, autoApprovePolicy, approvalMode);
    const approvableRanked = ranked.filter((candidate) =>
      isApprovalCandidateForMode(candidate, autoApprovePolicy, approvalMode)
    );
    const topApprovable = approvableRanked[0] ?? null;
    const secondApprovable = approvableRanked[1] ?? null;
    const topScorePercent = candidateScorePercent(topApprovable) ?? 0;
    const secondScorePercent = candidateScorePercent(secondApprovable) ?? 0;
    const closeTie =
      approvalMode !== 'explicit_best' &&
      Boolean(topApprovable && secondApprovable) &&
      topScorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
      topScorePercent - secondScorePercent < AUTO_APPROVE_MARGIN_PERCENT;

    // LLM Judge tie-breaker: when close tie is detected and autoApprove is
    // requested, invoke a lightweight LLM prompt to pick the winner.
    // Falls back to manual review (null) if the judge call fails.
    let llmJudgeResult: { winnerId: string; reasoning: string } | null = null;
    if (closeTie && input.autoApprove) {
      const tiedCandidates = approvableRanked
        .filter((c) => (candidateScorePercent(c) ?? 0) >= env.AUTO_APPROVE_MIN_SCORE_PERCENT)
        .map((c) => ({
          id: c.id,
          text: c.text,
          scorePercent: candidateScorePercent(c) ?? 0,
          reasoning: c.reasoning,
        }));

      if (tiedCandidates.length >= 2) {
        llmJudgeResult = await resolveTieWithLlmJudge({
          englishText: translation.englishText,
          candidates: tiedCandidates,
        }).catch((error) => {
          console.warn('[Finalization] LLM Judge failed, falling back to manual review.', error);
          return null;
        });
      }
    }

    const recommendedScoreId = closeTie
      ? (llmJudgeResult?.winnerId ?? null)
      : (topApprovable ? topApprovable.id : null);
    const recommendedOption = recommendedScoreId ? optionByScoreId.get(recommendedScoreId) ?? null : null;
    const unresolvedCloseTie = closeTie && llmJudgeResult === null;

    const finalizedWorkspaceScores = ranked.map((candidate) => {
      const baseFlags = withoutCloseTie(candidate.riskFlags);
      const isRecommended = candidate.id === recommendedScoreId;
      const isCloseTieCandidate =
        unresolvedCloseTie &&
        isApprovalCandidateForMode(candidate, autoApprovePolicy, approvalMode) &&
        (candidateScorePercent(candidate) ?? 0) >= env.AUTO_APPROVE_MIN_SCORE_PERCENT;
      const riskFlags = isCloseTieCandidate ? withCloseTie(baseFlags) : baseFlags;
      const blockedReason =
        isRecommended
          ? null
          : isCloseTieCandidate
            ? 'Multiple high-scoring options are too close; manual review is required.'
            : getCandidateBlockedReasonForPolicy({ ...candidate, riskFlags }, autoApprovePolicy) ??
              'A higher-scoring safe option exists.';

      return {
        ...candidate,
        riskFlags,
        autoApproveEligible: isRecommended,
        autoApproveBlockedReason: blockedReason,
      };
    });

    const finalizedById = new Map(finalizedWorkspaceScores.map((candidate) => [candidate.id, candidate]));
    const finalizedScores = candidateScores.map((candidate) => finalizedById.get(candidate.id) ?? candidate);
    const best = finalizedWorkspaceScores[0];
    const now = new Date();

    await db
      .update(translations)
      .set({
        candidateScores: finalizedScores,
        confidenceScore: best?.score ?? null,
        evaluationReason: best?.reasoning ?? null,
        evaluatedAt: now,
        updatedAt: now,
      })
      .where(eq(translations.id, input.translationId));

    await db.insert(auditLog).values({
      action: 'translation.option_evaluation_finalized',
      entityType: 'translations',
      entityId: input.translationId,
      details: {
        recommendedOptionKey: recommendedOption ? getWorkspaceOptionKey(recommendedOption) : null,
        closeTie: unresolvedCloseTie,
        llmJudgeResolved: closeTie && llmJudgeResult !== null,
        llmJudgeReasoning: llmJudgeResult?.reasoning ?? null,
        autoApprove: input.autoApprove === true && Boolean(recommendedOption),
        autoApprovePolicy,
        approvalMode,
        memoryTrustState: memoryTrust.memoryTrustState,
        memoryTrustReasons: memoryTrust.memoryTrustReasons,
      },
      performedBy: input.evaluatedBy,
      createdAt: now,
    });

    // Strict auto-approve never replaces a protected row's text; only forceApprove (explicit best) may.
    const alreadyProtected = isProtectedStatus(translation.status);
    let autoApprovedOptionKey: string | null = null;
    if (input.autoApprove === true && recommendedOption && (!alreadyProtected || input.forceApprove === true)) {
      await autoApproveWorkspaceOption(recommendedOption, input.evaluatedBy, autoApprovePolicy);
      autoApprovedOptionKey = getWorkspaceOptionKey(recommendedOption);
    }
    const bestBlockedReason =
      best ? getCandidateBlockedReasonForPolicy(best, autoApprovePolicy) : null;
    const approvalStatus =
      input.autoApprove !== true
        ? 'skipped'
        : alreadyProtected && input.forceApprove !== true
          ? 'skipped'
        : autoApprovedOptionKey
          ? 'approved'
          : 'blocked';
    const blockedReason =
      approvalStatus === 'blocked'
        ? (
            unresolvedCloseTie
              ? 'Multiple high-scoring options are too close; manual review is required.'
              : bestBlockedReason ?? 'No deterministic-safe option met approval criteria.'
          )
        : null;

    return {
      translationId: input.translationId,
      recommendedOptionKey: recommendedOption ? getWorkspaceOptionKey(recommendedOption) : null,
      autoApprovedOptionKey,
      approvalStatus,
      blockedReason,
      closeTie: unresolvedCloseTie,
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to finalize workspace option evaluation for translation #${input.translationId}`, error);
  }
}

export async function bulkApproveHighestScoredTranslations(
  translationIds: number[],
  approvedBy: string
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

    if (!t || t.status === 'approved') continue;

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
        result = await approveTranslationSuggestion({ suggestionId: optionRef.rawId, approvedBy });
        approvedCount++;
        approvedIds.push(id);
      } else if (optionRef.kind === 'history') {
        const options = await listWorkspaceOptions(id);
        const historyOpt = options.find((o) => getOptionScoreId(o) === bestCandidate.id);
        if (historyOpt) {
          result = await autoApproveWorkspaceOption(historyOpt, approvedBy, 'trusted_rag_evidence');
          approvedCount++;
          approvedIds.push(id);
        }
      }

      if (result) {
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
