import { and, desc, eq, sql, count, ne } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions, semanticTranslationMemory } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';

export async function deleteTranslationHistory(input: {
  historyId: number;
  deletedBy: string;
}): Promise<{ deletedId: number; translationId: number }> {
  const realId = Math.abs(input.historyId);
  try {
    return await db.transaction(async (tx) => {
      const [version] = await tx
        .select({
          id: translationVersions.id,
          translationId: translationVersions.translationId,
          editSource: translationVersions.editSource,
        })
        .from(translationVersions)
        .where(eq(translationVersions.id, realId))
        .limit(1);

      if (!version) {
        throw new NotFoundError('Translation version', realId);
      }

      await tx.delete(translationVersions).where(eq(translationVersions.id, realId));

      await tx.insert(auditLog).values({
        action: 'translation.history_deleted',
        entityType: 'translation_versions',
        entityId: realId,
        details: {
          translationId: version.translationId,
          editSource: version.editSource,
        },
        performedBy: input.deletedBy,
        createdAt: new Date(),
      });

      return {
        deletedId: input.historyId,
        translationId: version.translationId,
      };
    });
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to delete history entry #${realId}`, error);
  }
}
import { scheduleSemanticSync, type SemanticScheduleResult } from './semantic-memory.service';
import { currentSourceReviewSnapshotSql } from './source-snapshot.service';
import { env } from '@/lib/env';
import { shouldDeferUnchangedPetBreedAutoApproval } from '@/lib/automation-approval-guards';
import {
  buildEvaluationPromptHash,
  EVALUATION_VERSION,
  isCandidateScoreStale,
  type EvaluationFreshnessContext,
} from '@/lib/evaluation-metadata';
import { getActivePrompts } from './prompt.service';
import { getRagMemoryTrustReport, type RagMemoryTrustReport } from './rag-health.service';
import { resolveTieWithLlmJudge } from './evaluation.service';
import { getConfiguredEvaluationChatModelName } from './ollama.service';
import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
  EvaluationRiskFlag,
  TranslationStatus,
  TranslationSuggestionSource,
  TranslationSuggestionSourceExtended,
  TranslationSuggestionStatus,
} from '@/types';

export interface TranslationSuggestionDto {
  id: number;
  translationId: number;
  suggestedText: string;
  source: TranslationSuggestionSource;
  status: TranslationSuggestionStatus;
  errorMessage: string | null;
  completedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  scoreStatus?: CandidateScore['scoreStatus'];
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score?: number | null;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: EvaluationQualityVerdict;
  scoreReasoning?: string | null;
  scoreRank?: number | null;
  isRecommended?: boolean;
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
  isScoreStale?: boolean;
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
}

function preserveSuggestedTextInput(value: string): string {
  if (!/\S/u.test(value)) {
    throw new ValidationError('suggestedText cannot be empty');
  }
  return value;
}

export type WorkspaceOptionKind = 'suggestion' | 'history';

export interface WorkspaceOptionDto {
  id: number;
  rawId: number;
  optionKey: string;
  kind: WorkspaceOptionKind;
  translationId: number;
  suggestedText: string;
  text: string;
  source: TranslationSuggestionSourceExtended;
  sourceLabel: string;
  originLabels: string[];
  status: TranslationSuggestionStatus;
  errorMessage: string | null;
  completedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  version?: number | null;
  editedBy?: string | null;
  editSource?: string | null;
  /** Reason a reviewer gave when approving this version despite review warnings. */
  warningOverrideReason?: string | null;
  scoreStatus?: CandidateScore['scoreStatus'];
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score?: number | null;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: EvaluationQualityVerdict;
  scoreReasoning?: string | null;
  scoreRank?: number | null;
  isRecommended?: boolean;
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
  isScoreStale?: boolean;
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
}

const AI_PROCESSING_PLACEHOLDER = 'AI generation in progress...';
type BaseSuggestionRow = Omit<
  TranslationSuggestionDto,
  | 'score'
  | 'scoreStatus'
  | 'isNotScored'
  | 'notScoredReason'
  | 'scorePercent'
  | 'absoluteScore'
  | 'relativeRank'
  | 'qualityVerdict'
  | 'scoreReasoning'
  | 'scoreRank'
  | 'isRecommended'
  | 'rubric'
  | 'riskFlags'
  | 'groundingWarnings'
  | 'languageStatus'
  | 'formatStatus'
  | 'autoApproveEligible'
  | 'autoApproveBlockedReason'
  | 'evaluationVersion'
  | 'promptHash'
  | 'modelName'
  | 'contextPackHash'
  | 'evaluatedAt'
  | 'isScoreStale'
  | 'ragTrustLevel'
  | 'ragEvidenceSummary'
  | 'evidenceWarnings'
  | 'qualityWarnings'
  | 'operationalWarnings'
  | 'rerankUsed'
  | 'retrievalVersion'
  | 'contextCompleteness'
  | 'contextProfile'
  | 'contextBuildMs'
  | 'ragOnlyMs'
  | 'ollamaQueueWaitMs'
  | 'llmEvalMs'
  | 'parseMs'
  | 'retryMs'
  | 'finalizeMs'
  | 'totalMs'
  | 'deterministicOnly'
  | 'evaluatedByLlmOptionKeys'
  | 'llmAttemptCount'
  | 'llmScoredOptionCount'
  | 'deterministicScoredOptionCount'
  | 'missingLlmOptionCount'
  | 'llmFallbackReason'
  | 'evaluationMode'
  | 'pronounAdvisoryUsed'
  | 'retrySkipped'
  | 'qualityFallbackReason'
  | 'sourceCacheStats'
>;
type BaseWorkspaceOptionRow = Omit<
  WorkspaceOptionDto,
  | 'score'
  | 'scoreStatus'
  | 'isNotScored'
  | 'notScoredReason'
  | 'scorePercent'
  | 'absoluteScore'
  | 'relativeRank'
  | 'qualityVerdict'
  | 'scoreReasoning'
  | 'scoreRank'
  | 'isRecommended'
  | 'rubric'
  | 'riskFlags'
  | 'groundingWarnings'
  | 'languageStatus'
  | 'formatStatus'
  | 'autoApproveEligible'
  | 'autoApproveBlockedReason'
  | 'evaluationVersion'
  | 'promptHash'
  | 'modelName'
  | 'contextPackHash'
  | 'evaluatedAt'
  | 'isScoreStale'
  | 'ragTrustLevel'
  | 'ragEvidenceSummary'
  | 'evidenceWarnings'
  | 'qualityWarnings'
  | 'operationalWarnings'
  | 'rerankUsed'
  | 'retrievalVersion'
  | 'contextCompleteness'
  | 'contextProfile'
  | 'contextBuildMs'
  | 'ragOnlyMs'
  | 'ollamaQueueWaitMs'
  | 'llmEvalMs'
  | 'parseMs'
  | 'retryMs'
  | 'finalizeMs'
  | 'totalMs'
  | 'deterministicOnly'
  | 'evaluatedByLlmOptionKeys'
  | 'llmAttemptCount'
  | 'llmScoredOptionCount'
  | 'deterministicScoredOptionCount'
  | 'missingLlmOptionCount'
  | 'llmFallbackReason'
  | 'evaluationMode'
  | 'pronounAdvisoryUsed'
  | 'retrySkipped'
  | 'qualityFallbackReason'
  | 'sourceCacheStats'
>;

const suggestionSelect = {
  id: translationSuggestions.id,
  translationId: translationSuggestions.translationId,
  suggestedText: translationSuggestions.suggestedText,
  source: translationSuggestions.source,
  status: translationSuggestions.status,
  errorMessage: translationSuggestions.errorMessage,
  completedAt: translationSuggestions.completedAt,
  createdBy: translationSuggestions.createdBy,
  createdAt: translationSuggestions.createdAt,
  updatedAt: translationSuggestions.updatedAt,
};

const RECOMMENDED_SCORE_PERCENT = 95;
const AUTO_APPROVE_MARGIN_PERCENT = 4;
const FORCE_APPROVE_MIN_SCORE_PERCENT = 85;
type WorkspaceAutoApprovePolicy = 'bootstrap_auto_approved' | 'trusted_rag_evidence';
type WorkspaceApprovalMode = 'strict_auto' | 'explicit_best';

async function getEvaluationFreshnessContext(): Promise<EvaluationFreshnessContext | null> {
  try {
    const prompts = await getActivePrompts();
    return {
      evaluationVersion: EVALUATION_VERSION,
      promptHash: buildEvaluationPromptHash(prompts.evaluationPrompt),
      modelName: getConfiguredEvaluationChatModelName(),
    };
  } catch {
    return null;
  }
}

type WorkspaceOptionScoreFields = Pick<
  WorkspaceOptionDto,
  | 'score'
  | 'scoreStatus'
  | 'isNotScored'
  | 'notScoredReason'
  | 'scorePercent'
  | 'absoluteScore'
  | 'relativeRank'
  | 'qualityVerdict'
  | 'scoreReasoning'
  | 'scoreRank'
  | 'isRecommended'
  | 'rubric'
  | 'riskFlags'
  | 'groundingWarnings'
  | 'languageStatus'
  | 'formatStatus'
  | 'autoApproveEligible'
  | 'autoApproveBlockedReason'
  | 'evaluationVersion'
  | 'promptHash'
  | 'modelName'
  | 'contextPackHash'
  | 'evaluatedAt'
  | 'isScoreStale'
  | 'ragTrustLevel'
  | 'ragEvidenceSummary'
  | 'evidenceWarnings'
  | 'qualityWarnings'
  | 'operationalWarnings'
  | 'rerankUsed'
  | 'retrievalVersion'
  | 'contextCompleteness'
  | 'contextProfile'
  | 'contextBuildMs'
  | 'ragOnlyMs'
  | 'ollamaQueueWaitMs'
  | 'llmEvalMs'
  | 'parseMs'
  | 'retryMs'
  | 'finalizeMs'
  | 'totalMs'
  | 'deterministicOnly'
  | 'evaluatedByLlmOptionKeys'
  | 'llmAttemptCount'
  | 'llmScoredOptionCount'
  | 'deterministicScoredOptionCount'
  | 'missingLlmOptionCount'
  | 'llmFallbackReason'
  | 'evaluationMode'
  | 'pronounAdvisoryUsed'
  | 'retrySkipped'
  | 'qualityFallbackReason'
  | 'sourceCacheStats'
>;

function normalizeScorePercent(score: number | null | undefined): number | null {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  return Math.max(0, Math.min(100, score <= 10 ? score * 10 : score));
}

function rawCandidateScorePercent(candidate: CandidateScore | null | undefined): number | null {
  if (!candidate) return null;
  if (typeof candidate.absoluteScore === 'number' && Number.isFinite(candidate.absoluteScore)) {
    return Math.max(0, Math.min(100, candidate.absoluteScore));
  }
  if (typeof candidate.scorePercent === 'number' && Number.isFinite(candidate.scorePercent)) {
    return Math.max(0, Math.min(100, candidate.scorePercent));
  }
  return normalizeScorePercent(candidate.score);
}

function candidateHasFallbackReason(candidate: CandidateScore | null | undefined): boolean {
  return Boolean(candidate?.llmFallbackReason || candidate?.qualityFallbackReason);
}

function isCandidateNotScored(candidate: CandidateScore | null | undefined): boolean {
  if (!candidate) return false;
  if (candidate.scoreStatus === 'not_scored') return true;
  const scorePercent = rawCandidateScorePercent(candidate);
  return candidateHasFallbackReason(candidate) && scorePercent !== null && scorePercent <= 1;
}

function getCandidateNotScoredReason(candidate: CandidateScore | null | undefined): string | null {
  if (!isCandidateNotScored(candidate)) return null;
  return candidate?.qualityFallbackReason ?? candidate?.llmFallbackReason ?? 'The evaluator did not return a usable score.';
}

function candidateScorePercent(candidate: CandidateScore | null | undefined): number | null {
  if (isCandidateNotScored(candidate)) return null;
  return rawCandidateScorePercent(candidate);
}

const HARD_APPROVAL_RISK_FLAGS = new Set<EvaluationRiskFlag>([
  'empty_translation',
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'literal_mistranslation',
  'grounding_hallucination',
]);

function hasBlockingRisk(candidate: CandidateScore | null | undefined): boolean {
  if (!candidate) return false;
  return (candidate.riskFlags ?? []).some((flag) => HARD_APPROVAL_RISK_FLAGS.has(flag));
}

function hasTrustedRagAutoApproveEvidence(candidate: CandidateScore): boolean {
  if (isCandidateNotScored(candidate)) return false;
  const evidenceSummary = candidate.ragEvidenceSummary?.toLowerCase() ?? '';
  const warnings = candidate.evidenceWarnings ?? [];
  return (
    candidate.ragTrustLevel === 'high' &&
    candidate.contextCompleteness !== 'degraded_review_required' &&
    evidenceSummary.includes('approved_memory') &&
    !warnings.includes('reference_only_context') &&
    !warnings.includes('no_approved_memory_evidence') &&
    !warnings.includes('stale_score')
  );
}

function isSafeAutoApprovalCandidate(candidate: CandidateScore, policy?: WorkspaceAutoApprovePolicy): boolean {
  if (isCandidateNotScored(candidate)) return false;
  const scorePercent = candidateScorePercent(candidate) ?? 0;
  const baseSafe =
    scorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
    !hasBlockingRisk(candidate) &&
    candidate.languageStatus === 'vietnamese' &&
    candidate.formatStatus === 'pass';

  if (!baseSafe) return false;
  if (policy === 'trusted_rag_evidence') {
    return hasTrustedRagAutoApproveEvidence(candidate);
  }

  return true;
}

export function isForceApprovalEligibleCandidate(candidate: CandidateScore): boolean {
  if (isCandidateNotScored(candidate)) return false;
  const scorePercent = candidateScorePercent(candidate) ?? 0;
  return (
    scorePercent >= FORCE_APPROVE_MIN_SCORE_PERCENT &&
    !hasBlockingRisk(candidate) &&
    candidate.languageStatus === 'vietnamese' &&
    candidate.formatStatus === 'pass'
  );
}

function isExplicitApprovalCandidate(candidate: CandidateScore): boolean {
  return isForceApprovalEligibleCandidate(candidate);
}

function isApprovalCandidateForMode(
  candidate: CandidateScore,
  policy: WorkspaceAutoApprovePolicy,
  approvalMode: WorkspaceApprovalMode
): boolean {
  return approvalMode === 'explicit_best'
    ? isExplicitApprovalCandidate(candidate)
    : isSafeAutoApprovalCandidate(candidate, policy);
}

function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((candidate): candidate is CandidateScore => {
    if (!candidate || typeof candidate !== 'object') return false;
    const record = candidate as Partial<CandidateScore>;
    return typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function normalizeScoreTextKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function rankCandidateScores(scores: CandidateScore[]): CandidateScore[] {
  return [...scores]
    .sort(
      (left, right) =>
        (candidateScorePercent(right) ?? 0) - (candidateScorePercent(left) ?? 0) ||
        left.text.localeCompare(right.text)
    )
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      relativeRank: index + 1,
    }));
}

function getCandidateScoreSummary(scores: CandidateScore[]): {
  confidenceScore: number | null;
  evaluationReason: string | null;
} {
  const best = rankCandidateScores(scores).find((candidate) => !isCandidateNotScored(candidate));
  return {
    confidenceScore: best?.score ?? null,
    evaluationReason: best?.reasoning ?? null,
  };
}

function getSuggestionScoreId(suggestionId: number): string {
  return `SUG-${suggestionId}`;
}

function getHistoryScoreId(historyId: number): string {
  return `HIST-${historyId}`;
}

function getOptionScoreId(option: Pick<WorkspaceOptionDto, 'kind' | 'rawId'>): string {
  return option.kind === 'history' ? getHistoryScoreId(option.rawId) : getSuggestionScoreId(option.rawId);
}

function getWorkspaceOptionKey(option: Pick<WorkspaceOptionDto, 'kind' | 'rawId' | 'optionKey'>): string {
  return option.optionKey ?? `${option.kind}:${option.rawId}`;
}

function parseWorkspaceOptionKey(optionKey: string): { kind: WorkspaceOptionKind; rawId: number; scoreId: string } {
  const [kind, rawIdText] = optionKey.split(':');
  const rawId = Number(rawIdText);
  if ((kind !== 'suggestion' && kind !== 'history') || !Number.isInteger(rawId) || rawId <= 0) {
    throw new ValidationError('Invalid workspace option key.');
  }

  return {
    kind,
    rawId,
    scoreId: kind === 'history' ? getHistoryScoreId(rawId) : getSuggestionScoreId(rawId),
  };
}

function parseCandidateScoreId(scoreId: string): { kind: WorkspaceOptionKind; rawId: number } | null {
  const normalized = scoreId.trim();
  const prefixed = /^(SUG|HIST)-(\d+)$/i.exec(normalized);
  if (prefixed) {
    const rawId = Number(prefixed[2]);
    if (!Number.isInteger(rawId) || rawId <= 0) return null;
    return { kind: prefixed[1].toUpperCase() === 'HIST' ? 'history' : 'suggestion', rawId };
  }

  const [kind, rawIdText] = normalized.split(':');
  const rawId = Number(rawIdText);
  if ((kind !== 'suggestion' && kind !== 'history') || !Number.isInteger(rawId) || rawId <= 0) return null;
  return { kind, rawId };
}

function attachOptionScore<TOption extends BaseWorkspaceOptionRow>(
  option: TOption,
  scoring: {
    candidateScores: unknown;
    confidenceScore: number | null;
    evaluationReason: string | null;
    aiSuggestion: string | null;
  },
  freshness: EvaluationFreshnessContext | null = null
): TOption & WorkspaceOptionScoreFields {
  const candidateScores = normalizeCandidateScores(scoring.candidateScores);
  const normalizedSuggestionText = option.suggestedText.trim();
  const optionScoreId = getOptionScoreId(option);
  const matchedScore =
    candidateScores.find((candidate) => candidate.id === optionScoreId) ??
    candidateScores.find((candidate) => candidate.text.trim() === normalizedSuggestionText);
  const fallbackScore =
    candidateScores.length === 0 &&
    option.source === 'ai' &&
    scoring.aiSuggestion?.trim() === normalizedSuggestionText
      ? scoring.confidenceScore
      : null;
  const rawScore = matchedScore?.score ?? fallbackScore ?? null;
  const scorePercent = matchedScore ? candidateScorePercent(matchedScore) : normalizeScorePercent(rawScore);
  const legacyRecommended = scorePercent !== null && scorePercent >= RECOMMENDED_SCORE_PERCENT;
  const isNotScored = Boolean(matchedScore && isCandidateNotScored(matchedScore));
  const notScoredReason = matchedScore ? getCandidateNotScoredReason(matchedScore) : null;

  return {
    ...option,
    score: rawScore,
    scoreStatus: matchedScore?.scoreStatus ?? (isNotScored ? 'not_scored' : matchedScore ? 'scored' : undefined),
    isNotScored,
    notScoredReason,
    scorePercent,
    absoluteScore: isNotScored ? null : matchedScore?.absoluteScore ?? scorePercent,
    relativeRank: matchedScore?.relativeRank ?? matchedScore?.rank ?? null,
    qualityVerdict: matchedScore?.qualityVerdict,
    scoreReasoning: matchedScore?.reasoning ?? (fallbackScore !== null ? scoring.evaluationReason : null),
    scoreRank: matchedScore?.rank ?? null,
    isRecommended: isNotScored ? false : matchedScore?.autoApproveEligible ?? legacyRecommended,
    rubric: matchedScore?.rubric ?? null,
    riskFlags: matchedScore?.riskFlags ?? [],
    groundingWarnings: matchedScore?.groundingWarnings ?? [],
    languageStatus: matchedScore?.languageStatus,
    formatStatus: matchedScore?.formatStatus,
    autoApproveEligible: isNotScored ? false : matchedScore?.autoApproveEligible ?? legacyRecommended,
    autoApproveBlockedReason:
      isNotScored
        ? 'The evaluator did not return a usable score; retry evaluation before approval.'
        : matchedScore?.autoApproveBlockedReason ?? null,
    evaluationVersion: matchedScore?.evaluationVersion,
    promptHash: matchedScore?.promptHash ?? null,
    modelName: matchedScore?.modelName ?? null,
    contextPackHash: matchedScore?.contextPackHash ?? null,
    evaluatedAt: matchedScore?.evaluatedAt ?? null,
    isScoreStale: Boolean(matchedScore && isCandidateScoreStale(matchedScore, freshness)),
    ragTrustLevel: matchedScore?.ragTrustLevel,
    ragEvidenceSummary: matchedScore?.ragEvidenceSummary,
    evidenceWarnings: matchedScore?.evidenceWarnings ?? [],
    qualityWarnings: matchedScore?.qualityWarnings ?? [],
    operationalWarnings: matchedScore?.operationalWarnings ?? [],
    rerankUsed: matchedScore?.rerankUsed,
    retrievalVersion: matchedScore?.retrievalVersion,
    contextCompleteness: matchedScore?.contextCompleteness,
    contextProfile: matchedScore?.contextProfile,
    contextBuildMs: matchedScore?.contextBuildMs,
    ragOnlyMs: matchedScore?.ragOnlyMs,
    ollamaQueueWaitMs: matchedScore?.ollamaQueueWaitMs,
    llmEvalMs: matchedScore?.llmEvalMs,
    parseMs: matchedScore?.parseMs,
    retryMs: matchedScore?.retryMs,
    finalizeMs: matchedScore?.finalizeMs,
    totalMs: matchedScore?.totalMs,
    deterministicOnly: matchedScore?.deterministicOnly,
    evaluatedByLlmOptionKeys: matchedScore?.evaluatedByLlmOptionKeys,
    llmAttemptCount: matchedScore?.llmAttemptCount,
    llmScoredOptionCount: matchedScore?.llmScoredOptionCount,
    deterministicScoredOptionCount: matchedScore?.deterministicScoredOptionCount,
    missingLlmOptionCount: matchedScore?.missingLlmOptionCount,
    llmFallbackReason: matchedScore?.llmFallbackReason ?? null,
    notScoredReasonCategory: matchedScore?.notScoredReasonCategory,
    evaluationMode: matchedScore?.evaluationMode,
    evaluationJobId: matchedScore?.evaluationJobId ?? null,
    evaluationJobName: matchedScore?.evaluationJobName ?? null,
    evaluationJobCreatedAt: matchedScore?.evaluationJobCreatedAt ?? null,
    evaluationRunCircuitKey: matchedScore?.evaluationRunCircuitKey ?? null,
    thinkingEnabled: matchedScore?.thinkingEnabled,
    deepEvaluateReason: matchedScore?.deepEvaluateReason ?? null,
    pronounAdvisoryUsed: matchedScore?.pronounAdvisoryUsed,
    retrySkipped: matchedScore?.retrySkipped,
    qualityFallbackReason: matchedScore?.qualityFallbackReason ?? null,
    sourceCacheStats: matchedScore?.sourceCacheStats,
  };
}

function attachSuggestionScore(
  suggestion: BaseSuggestionRow,
  scoring: {
    candidateScores: unknown;
    confidenceScore: number | null;
    evaluationReason: string | null;
    aiSuggestion: string | null;
  },
  freshness: EvaluationFreshnessContext | null = null
): TranslationSuggestionDto {
  const option = toSuggestionOption(suggestion);
  const scored = attachOptionScore(option, scoring, freshness);
  return {
    id: suggestion.id,
    translationId: suggestion.translationId,
    suggestedText: suggestion.suggestedText,
    source: suggestion.source,
    status: suggestion.status,
    errorMessage: suggestion.errorMessage,
    completedAt: suggestion.completedAt,
    createdBy: suggestion.createdBy,
    createdAt: suggestion.createdAt,
    updatedAt: suggestion.updatedAt,
    scoreStatus: scored.scoreStatus,
    isNotScored: scored.isNotScored,
    notScoredReason: scored.notScoredReason,
    score: scored.score,
    scorePercent: scored.scorePercent,
    absoluteScore: scored.absoluteScore,
    relativeRank: scored.relativeRank,
    qualityVerdict: scored.qualityVerdict,
    scoreReasoning: scored.scoreReasoning,
    scoreRank: scored.scoreRank,
    isRecommended: scored.isRecommended,
    rubric: scored.rubric,
    riskFlags: scored.riskFlags,
    groundingWarnings: scored.groundingWarnings,
    languageStatus: scored.languageStatus,
    formatStatus: scored.formatStatus,
    autoApproveEligible: scored.autoApproveEligible,
    autoApproveBlockedReason: scored.autoApproveBlockedReason,
    evaluationVersion: scored.evaluationVersion,
    promptHash: scored.promptHash,
    modelName: scored.modelName,
    contextPackHash: scored.contextPackHash,
    evaluatedAt: scored.evaluatedAt,
    isScoreStale: scored.isScoreStale,
    ragTrustLevel: scored.ragTrustLevel,
    ragEvidenceSummary: scored.ragEvidenceSummary,
    evidenceWarnings: scored.evidenceWarnings,
    qualityWarnings: scored.qualityWarnings,
    operationalWarnings: scored.operationalWarnings,
    rerankUsed: scored.rerankUsed,
    retrievalVersion: scored.retrievalVersion,
    contextCompleteness: scored.contextCompleteness,
    contextProfile: scored.contextProfile,
    contextBuildMs: scored.contextBuildMs,
    ragOnlyMs: scored.ragOnlyMs,
    ollamaQueueWaitMs: scored.ollamaQueueWaitMs,
    llmEvalMs: scored.llmEvalMs,
    parseMs: scored.parseMs,
    retryMs: scored.retryMs,
    finalizeMs: scored.finalizeMs,
    totalMs: scored.totalMs,
    deterministicOnly: scored.deterministicOnly,
    evaluatedByLlmOptionKeys: scored.evaluatedByLlmOptionKeys,
    llmAttemptCount: scored.llmAttemptCount,
    llmScoredOptionCount: scored.llmScoredOptionCount,
    deterministicScoredOptionCount: scored.deterministicScoredOptionCount,
    missingLlmOptionCount: scored.missingLlmOptionCount,
    llmFallbackReason: scored.llmFallbackReason ?? null,
    notScoredReasonCategory: scored.notScoredReasonCategory,
    evaluationMode: scored.evaluationMode,
    pronounAdvisoryUsed: scored.pronounAdvisoryUsed,
    retrySkipped: scored.retrySkipped,
    qualityFallbackReason: scored.qualityFallbackReason ?? null,
    sourceCacheStats: scored.sourceCacheStats,
  };
}

export function toSuggestionOption(suggestion: BaseSuggestionRow): BaseWorkspaceOptionRow {
  const sourceLabel =
    suggestion.source === 'ai'
      ? 'AI'
      : suggestion.source === 'tm'
        ? 'Translation Memory'
        : 'Manual Draft';
  const option: Omit<BaseWorkspaceOptionRow, 'originLabels'> = {
    id: suggestion.id,
    rawId: suggestion.id,
    optionKey: `suggestion:${suggestion.id}`,
    kind: 'suggestion',
    translationId: suggestion.translationId,
    suggestedText: suggestion.suggestedText,
    text: suggestion.suggestedText,
    source: suggestion.source,
    sourceLabel,
    status: suggestion.status,
    errorMessage: suggestion.errorMessage,
    completedAt: suggestion.completedAt,
    createdBy: suggestion.createdBy,
    createdAt: suggestion.createdAt,
    updatedAt: suggestion.updatedAt,
  };
  return {
    ...option,
    originLabels: getWorkspaceOptionOriginLabels(option),
  };
}

function getHistorySourceLabel(editSource: string): string {
  const normalized = editSource.toLowerCase();
  if (normalized.includes('import')) return 'Upload';
  if (normalized.includes('approve')) return 'Approved';
  if (normalized.includes('autosave')) return 'Manual Draft';
  if (normalized.includes('ai')) return 'AI';
  return 'Manual Draft';
}

type WorkspaceOriginSource = Pick<WorkspaceOptionDto, 'kind' | 'source' | 'sourceLabel'> &
  Partial<Pick<WorkspaceOptionDto, 'createdBy' | 'editSource' | 'originLabels'>>;

function appendWorkspaceOriginLabel(labels: string[], label: string | null | undefined): string[] {
  const normalizedLabel = label?.trim();
  if (!normalizedLabel) return labels;
  if (labels.some((existing) => existing.toLowerCase() === normalizedLabel.toLowerCase())) {
    return labels;
  }
  return [...labels, normalizedLabel];
}

function getWorkspaceOptionOriginLabel(option: WorkspaceOriginSource): string {
  const existingLabel = option.sourceLabel?.trim();
  const existingLabelLower = existingLabel?.toLowerCase();
  const createdBy = option.createdBy?.toLowerCase() ?? '';
  const editSource = option.editSource?.toLowerCase() ?? '';

  if (option.source === 'ai') return 'AI';
  if (option.source === 'tm') return 'Translation Memory';
  if (option.source === 'history' && existingLabel) return existingLabel;
  if (editSource.includes('import') || createdBy.includes('import') || existingLabelLower === 'upload') {
    return 'Upload';
  }
  if (
    existingLabel &&
    existingLabel !== 'Human Draft' &&
    existingLabel !== 'AI Suggestion' &&
    existingLabel !== 'Approved'
  ) {
    return existingLabel;
  }
  return 'Manual Draft';
}

function getWorkspaceOptionOriginLabels(option: WorkspaceOriginSource): string[] {
  let labels: string[] = [];
  for (const label of option.originLabels ?? []) {
    labels = appendWorkspaceOriginLabel(labels, label);
  }
  labels = appendWorkspaceOriginLabel(labels, getWorkspaceOptionOriginLabel(option));
  return labels.length > 0 ? labels : ['Manual Draft'];
}

function withWorkspaceOptionOriginLabels<TOption extends WorkspaceOptionDto>(option: TOption): TOption {
  return {
    ...option,
    originLabels: getWorkspaceOptionOriginLabels(option),
  };
}

function mergeWorkspaceOptionOriginLabels(
  primary: WorkspaceOptionDto,
  duplicate: WorkspaceOptionDto
): string[] {
  let labels = getWorkspaceOptionOriginLabels(primary);
  for (const label of getWorkspaceOptionOriginLabels(duplicate)) {
    labels = appendWorkspaceOriginLabel(labels, label);
  }
  return labels;
}

function toHistoryOption(history: {
  id: number;
  translationId: number;
  version: number;
  vietnameseText: string;
  editedBy: string;
  editSource: string;
  createdAt: Date;
}): BaseWorkspaceOptionRow {
  const sourceLabel = getHistorySourceLabel(history.editSource);
  const option: Omit<BaseWorkspaceOptionRow, 'originLabels'> = {
    id: -history.id,
    rawId: history.id,
    optionKey: `history:${history.id}`,
    kind: 'history',
    translationId: history.translationId,
    suggestedText: history.vietnameseText,
    text: history.vietnameseText,
    source: 'history',
    sourceLabel,
    status: 'ready',
    errorMessage: null,
    completedAt: history.createdAt,
    createdBy: history.editedBy,
    createdAt: history.createdAt,
    updatedAt: history.createdAt,
    version: history.version,
    editedBy: history.editedBy,
    editSource: history.editSource,
  };
  return {
    ...option,
    originLabels: getWorkspaceOptionOriginLabels(option),
  };
}

function sortWorkspaceOptions(options: WorkspaceOptionDto[]): WorkspaceOptionDto[] {
  return [...options].sort((left, right) => {
    const leftProcessing = left.status === 'processing' ? 1 : 0;
    const rightProcessing = right.status === 'processing' ? 1 : 0;
    if (leftProcessing !== rightProcessing) return rightProcessing - leftProcessing;

    const leftRecommended = left.isRecommended ? 1 : 0;
    const rightRecommended = right.isRecommended ? 1 : 0;
    if (leftRecommended !== rightRecommended) return rightRecommended - leftRecommended;

    const leftScore = left.absoluteScore ?? left.scorePercent ?? -1;
    const rightScore = right.absoluteScore ?? right.scorePercent ?? -1;
    if (leftScore !== rightScore) return rightScore - leftScore;

    return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
  });
}

function normalizeOptionTextKey(text: string): string {
  return normalizeScoreTextKey(text);
}

function getSuggestionDedupePriority(
  suggestion: Pick<BaseSuggestionRow, 'source' | 'status'>
): number {
  if (suggestion.status === 'processing') return 100;
  if (suggestion.source === 'human') return 90;
  if (suggestion.source === 'ai') return 80;
  if (suggestion.source === 'tm') return 70;
  return 10;
}

function dedupeSuggestionRows<TRow extends BaseSuggestionRow>(rows: TRow[]): TRow[] {
  const deduped = new Map<string, TRow>();

  for (const row of rows) {
    const textKey = normalizeOptionTextKey(row.suggestedText);
    const dedupeKey = row.status === 'processing'
      ? `processing:${row.id}`
      : textKey || `suggestion:${row.id}`;
    const current = deduped.get(dedupeKey);

    if (!current) {
      deduped.set(dedupeKey, row);
      continue;
    }

    const currentPriority = getSuggestionDedupePriority(current);
    const nextPriority = getSuggestionDedupePriority(row);
    if (
      nextPriority > currentPriority ||
      (nextPriority === currentPriority &&
        new Date(row.updatedAt).getTime() > new Date(current.updatedAt).getTime())
    ) {
      deduped.set(dedupeKey, row);
    }
  }

  return [...deduped.values()];
}

function getOptionDedupePriority(option: WorkspaceOptionDto): number {
  if (option.status === 'processing') return 100;
  if (option.sourceLabel === 'Current Draft') return 95;
  if (option.source === 'human') return 90;
  if (option.source === 'ai') return 80;
  if (option.source === 'tm') return 70;
  if (option.kind === 'history') return 10;
  return 10;
}

function markCurrentDraftOption(option: WorkspaceOptionDto): WorkspaceOptionDto {
  return {
    ...option,
    sourceLabel: 'Current Draft',
    originLabels: appendWorkspaceOriginLabel(
      option.originLabels.filter((label) => label !== 'Manual Draft'),
      'Current Draft'
    ),
  };
}

/**
 * Approval audit rows and their version rows are written with the same timestamp. Version numbers alone are not
 * enough: unapprove deletes the version row and a later approval reuses the number.
 */
export function approvalReasonKey(version: number, createdAt: Date): string {
  return `${version}@${createdAt.getTime()}`;
}

/** Maps approvals (see approvalReasonKey) to the warning-override reason recorded in their audit details. */
export function warningOverrideReasonsByApproval(rows: Array<{ details: unknown; createdAt: Date }>): Map<string, string> {
  const reasons = new Map<string, string>();
  for (const { details, createdAt } of rows) {
    if (!details || typeof details !== 'object') continue;
    const { version, warningOverrideReason } = details as { version?: unknown; warningOverrideReason?: unknown };
    if (typeof version === 'number' && typeof warningOverrideReason === 'string' && warningOverrideReason.trim()) {
      reasons.set(approvalReasonKey(version, createdAt), warningOverrideReason.trim());
    }
  }
  return reasons;
}

// Merging a history entry into a same-text suggestion must not drop the history entry's override reason.
function keepWarningOverrideReason(primary: WorkspaceOptionDto, other: WorkspaceOptionDto) {
  const reason = primary.warningOverrideReason ?? other.warningOverrideReason;
  return reason ? { warningOverrideReason: reason } : {};
}

function dedupeWorkspaceOptions(options: WorkspaceOptionDto[]): WorkspaceOptionDto[] {
  const deduped = new Map<string, WorkspaceOptionDto>();

  for (const option of options) {
    const optionWithOrigins = withWorkspaceOptionOriginLabels(option);
    const textKey = normalizeOptionTextKey(option.suggestedText);
    const dedupeKey = option.status === 'processing'
      ? `${option.optionKey}:processing`
      : textKey || option.optionKey;
    const current = deduped.get(dedupeKey);
    if (!current) {
      deduped.set(dedupeKey, optionWithOrigins);
      continue;
    }

    const currentPriority = getOptionDedupePriority(current);
    const nextPriority = getOptionDedupePriority(optionWithOrigins);
    const currentScore = current.absoluteScore ?? current.scorePercent ?? -1;
    const nextScore = optionWithOrigins.absoluteScore ?? optionWithOrigins.scorePercent ?? -1;

    if (
      nextPriority > currentPriority ||
      (nextPriority === currentPriority && nextScore > currentScore) ||
      (nextPriority === currentPriority &&
        nextScore === currentScore &&
        new Date(optionWithOrigins.createdAt).getTime() > new Date(current.createdAt).getTime())
    ) {
      deduped.set(dedupeKey, {
        ...optionWithOrigins,
        ...keepWarningOverrideReason(optionWithOrigins, current),
        originLabels: mergeWorkspaceOptionOriginLabels(optionWithOrigins, current),
      });
    } else {
      deduped.set(dedupeKey, {
        ...current,
        ...keepWarningOverrideReason(current, optionWithOrigins),
        originLabels: mergeWorkspaceOptionOriginLabels(current, optionWithOrigins),
      });
    }
  }

  return [...deduped.values()];
}

function withAiSuggestionOrigin(
  options: WorkspaceOptionDto[],
  aiSuggestion: string | null | undefined
): WorkspaceOptionDto[] {
  const aiSuggestionKey = aiSuggestion ? normalizeOptionTextKey(aiSuggestion) : '';
  if (!aiSuggestionKey) return options.map(withWorkspaceOptionOriginLabels);

  return options.map((option) => {
    const optionWithOrigins = withWorkspaceOptionOriginLabels(option);
    if (option.status === 'processing') return optionWithOrigins;
    if (normalizeOptionTextKey(option.suggestedText) !== aiSuggestionKey) return optionWithOrigins;
    return {
      ...optionWithOrigins,
      originLabels: appendWorkspaceOriginLabel(optionWithOrigins.originLabels, 'AI'),
    };
  });
}

export function dedupeWorkspaceOptionsForDisplay(
  options: WorkspaceOptionDto[],
  aiSuggestion: string | null | undefined = null
): WorkspaceOptionDto[] {
  return withAiSuggestionOrigin(dedupeWorkspaceOptions(options), aiSuggestion);
}

export async function listTranslationSuggestions(
  translationId: number
): Promise<TranslationSuggestionDto[]> {
  try {
    const freshness = await getEvaluationFreshnessContext();
    const rows = await db
      .select({
        ...suggestionSelect,
        candidateScores: translations.candidateScores,
        confidenceScore: translations.confidenceScore,
        evaluationReason: translations.evaluationReason,
        aiSuggestion: translations.aiSuggestion,
      })
      .from(translationSuggestions)
      .leftJoin(translations, eq(translationSuggestions.translationId, translations.id))
      .where(eq(translationSuggestions.translationId, translationId))
      .orderBy(desc(translationSuggestions.createdAt), desc(translationSuggestions.id));

    return dedupeSuggestionRows(rows).map((row) =>
      attachSuggestionScore(row, {
        candidateScores: row.candidateScores,
        confidenceScore: row.confidenceScore,
        evaluationReason: row.evaluationReason,
        aiSuggestion: row.aiSuggestion,
      }, freshness)
    );
  } catch (error) {
    throw new DatabaseError(`Failed to list suggestions for translation #${translationId}`, error);
  }
}

export async function listWorkspaceOptions(translationId: number): Promise<WorkspaceOptionDto[]> {
  try {
    const freshness = await getEvaluationFreshnessContext();
    const [translation] = await db
      .select({
        id: translations.id,
        candidateScores: translations.candidateScores,
        confidenceScore: translations.confidenceScore,
        evaluationReason: translations.evaluationReason,
        aiSuggestion: translations.aiSuggestion,
        vietnameseText: translations.vietnameseText,
      })
      .from(translations)
      .where(eq(translations.id, translationId))
      .limit(1);

    if (!translation) {
      throw new NotFoundError('Translation', translationId);
    }

    const suggestionRows = await db
      .select({ ...suggestionSelect })
      .from(translationSuggestions)
      .where(eq(translationSuggestions.translationId, translationId))
      .orderBy(desc(translationSuggestions.createdAt), desc(translationSuggestions.id));
    const historyRows = await db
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
      .where(eq(translationVersions.translationId, translationId))
      .orderBy(desc(translationVersions.version), desc(translationVersions.createdAt), desc(translationVersions.id))
      .limit(100);
    const approvalReasonRows = await db
      .select({ details: auditLog.details, createdAt: auditLog.createdAt })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, 'translation.suggestion_approved'),
          sql`${auditLog.details}->>'translationId' = ${String(translationId)}`,
          sql`${auditLog.details}->>'warningOverrideReason' is not null`
        )
      );
    const overrideReasons = warningOverrideReasonsByApproval(approvalReasonRows);

    const scoring = {
      candidateScores: translation.candidateScores,
      confidenceScore: translation.confidenceScore,
      evaluationReason: translation.evaluationReason,
      aiSuggestion: translation.aiSuggestion,
    };
    const currentDraftText = translation.vietnameseText?.trim() ?? '';

    return sortWorkspaceOptions(
      dedupeWorkspaceOptionsForDisplay([
        ...suggestionRows.map((row) => attachOptionScore(toSuggestionOption(row), scoring, freshness)),
        ...historyRows.map((row) => {
          const reason = row.editSource === 'approve_suggestion' ? overrideReasons.get(approvalReasonKey(row.version, row.createdAt)) : undefined;
          const option = attachOptionScore(
            { ...toHistoryOption(row), ...(reason ? { warningOverrideReason: reason } : {}) },
            scoring,
            freshness
          );
          return currentDraftText && row.vietnameseText.trim() === currentDraftText
            ? markCurrentDraftOption(option)
            : option;
        }),
      ], translation.aiSuggestion)
    );
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to list workspace options for translation #${translationId}`, error);
  }
}

export async function recordSuggestionEvaluationScore(input: {
  translationId: number;
  suggestionId: number;
  suggestedText: string;
  score: number;
  reasoning: string;
  evaluatedBy: string;
}): Promise<TranslationSuggestionDto> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  try {
    return await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({ ...suggestionSelect })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }

      if (suggestion.translationId !== input.translationId) {
        throw new ValidationError('Suggestion does not belong to the selected translation.');
      }

      const [translation] = await tx
        .select({
          id: translations.id,
          candidateScores: translations.candidateScores,
          confidenceScore: translations.confidenceScore,
        })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      const candidateScores = normalizeCandidateScores(translation.candidateScores);
      const scoreId = `SUG-${input.suggestionId}`;
      const scoreTextKey = normalizeScoreTextKey(suggestedText);
      const nextScore: CandidateScore = {
        id: scoreId,
        text: suggestedText,
        score: input.score,
        scorePercent: normalizeScorePercent(input.score),
        absoluteScore: normalizeScorePercent(input.score),
        qualityVerdict:
          (normalizeScorePercent(input.score) ?? 0) >= 90
            ? 'excellent'
            : (normalizeScorePercent(input.score) ?? 0) >= 75
              ? 'usable'
              : (normalizeScorePercent(input.score) ?? 0) >= 50
                ? 'weak'
                : 'bad',
        reasoning: input.reasoning,
        rank: 0,
      };
      const withoutCurrent = candidateScores.filter(
        (candidate) => candidate.id !== scoreId && normalizeScoreTextKey(candidate.text) !== scoreTextKey
      );
      const sorted = rankCandidateScores([...withoutCurrent, nextScore]);
      const rankedCurrent = sorted.find((candidate) => candidate.id === scoreId) ?? {
        ...nextScore,
        rank: sorted.length,
      };
      const now = new Date();

      await tx
        .update(translations)
        .set({
          candidateScores: sorted,
          confidenceScore:
            translation.confidenceScore === null
              ? input.score
              : Math.max(translation.confidenceScore, input.score),
          evaluationReason: input.reasoning,
          evaluatedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, input.translationId));

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_evaluated',
        entityType: 'translation_suggestions',
        entityId: input.suggestionId,
        details: {
          translationId: input.translationId,
          score: input.score,
          scorePercent: normalizeScorePercent(input.score),
        },
        performedBy: input.evaluatedBy,
        createdAt: now,
      });

      return {
        ...suggestion,
        score: rankedCurrent.score,
        scorePercent: candidateScorePercent(rankedCurrent),
        absoluteScore: rankedCurrent.absoluteScore ?? candidateScorePercent(rankedCurrent),
        relativeRank: rankedCurrent.relativeRank ?? rankedCurrent.rank,
        qualityVerdict: rankedCurrent.qualityVerdict,
        scoreReasoning: rankedCurrent.reasoning,
        scoreRank: rankedCurrent.rank,
        isRecommended: (candidateScorePercent(rankedCurrent) ?? 0) >= RECOMMENDED_SCORE_PERCENT,
      };
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to record evaluation for suggestion #${input.suggestionId}`, error);
  }
}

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

function getCandidateBlockedReason(candidate: CandidateScore): string | null {
  const flags = candidate.riskFlags ?? [];
  if (flags.includes('empty_translation')) return 'Translation is empty.';
  if (flags.includes('source_copy')) return 'Candidate copies the English source instead of translating it.';
  if (flags.includes('english_dominant')) return 'Candidate is still mostly English.';
  if (flags.includes('mixed_language')) return 'Candidate mixes too much English with Vietnamese.';
  if (flags.includes('format_mismatch')) return 'Candidate changes required Sims 4 tags, placeholders, § literals, separators, or line breaks.';
  if (flags.includes('literal_mistranslation')) return 'Candidate uses a literal translation that changes the intended meaning.';
  if (flags.includes('grounding_hallucination')) return 'Evaluator reasoning cites translated text that is not present in the candidate.';
  if (flags.includes('close_tie')) return 'Multiple high-scoring options are too close; manual review is required.';
  if (candidate.contextCompleteness === 'degraded_review_required') {
    return 'RAG context is degraded and requires manual review before auto-approve.';
  }
  if (candidate.formatStatus && candidate.formatStatus !== 'pass') return 'Candidate formatting needs manual review.';
  return null;
}

function getCandidateBlockedReasonForPolicy(
  candidate: CandidateScore,
  policy: WorkspaceAutoApprovePolicy
): string | null {
  const baseReason = getCandidateBlockedReason(candidate);
  if (baseReason) return baseReason;
  if (policy === 'trusted_rag_evidence' && !hasTrustedRagAutoApproveEvidence(candidate)) {
    return 'Trusted RAG mode requires strong approved-memory evidence; dictionary, cross-locale, or unapproved candidate context is reference-only.';
  }
  return null;
}

function withoutCloseTie(flags: EvaluationRiskFlag[] | undefined): EvaluationRiskFlag[] {
  return (flags ?? []).filter((flag) => flag !== 'close_tie');
}

function withCloseTie(flags: EvaluationRiskFlag[] | undefined): EvaluationRiskFlag[] {
  const clean = withoutCloseTie(flags);
  return clean.includes('close_tie') ? clean : [...clean, 'close_tie'];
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

    const alreadyApproved = translation.status === 'approved';
    let autoApprovedOptionKey: string | null = null;
    if (input.autoApprove === true && recommendedOption && (!alreadyApproved || input.forceApprove === true)) {
      await autoApproveWorkspaceOption(recommendedOption, input.evaluatedBy, autoApprovePolicy);
      autoApprovedOptionKey = getWorkspaceOptionKey(recommendedOption);
    }
    const bestBlockedReason =
      best ? getCandidateBlockedReasonForPolicy(best, autoApprovePolicy) : null;
    const approvalStatus =
      input.autoApprove !== true
        ? 'skipped'
        : alreadyApproved && input.forceApprove !== true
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

export async function createTranslationSuggestion(input: {
  translationId: number;
  suggestedText: string;
  source: TranslationSuggestionSource;
  createdBy: string;
  touchStatus?: boolean;
  evaluationReason?: string | null;
  executor?: {
    select: typeof db.select;
    insert: typeof db.insert;
    update: typeof db.update;
  };
}): Promise<{ suggestion: TranslationSuggestionDto; created: boolean }> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  try {
    const executor = (input.executor ?? db) as {
      select: typeof db.select;
      insert: typeof db.insert;
      update: typeof db.update;
    };

    const run = async (tx: typeof db) => {
      const [translation] = await tx
        .select({
          id: translations.id,
          status: translations.status,
        })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      const [existingSuggestion] = await tx
        .select({
          ...suggestionSelect,
        })
        .from(translationSuggestions)
        .where(
          input.source === 'human'
            ? and(
                eq(translationSuggestions.translationId, input.translationId),
                eq(translationSuggestions.source, 'human'),
                eq(translationSuggestions.createdBy, input.createdBy)
              )
            : and(
                eq(translationSuggestions.translationId, input.translationId),
                eq(translationSuggestions.suggestedText, suggestedText),
                eq(translationSuggestions.source, input.source)
              )
        )
        .limit(1);

      if (existingSuggestion) {
        if (input.source === 'human' && existingSuggestion.suggestedText !== suggestedText) {
          const now = new Date();
          const [updatedSuggestion] = await tx
            .update(translationSuggestions)
          .set({
            suggestedText,
            status: 'ready',
            errorMessage: null,
            completedAt: null,
            updatedAt: now,
          })
            .where(eq(translationSuggestions.id, existingSuggestion.id))
            .returning({
              ...suggestionSelect,
            });

          await tx.update(translations).set({ updatedAt: now }).where(eq(translations.id, input.translationId));

          await tx.insert(auditLog).values({
            action: 'translation.suggestion_updated',
            entityType: 'translation_suggestions',
            entityId: updatedSuggestion.id,
            details: {
              translationId: input.translationId,
              source: input.source,
              draft: true,
            },
            performedBy: input.createdBy,
            createdAt: now,
          });

          return {
            suggestion: updatedSuggestion,
            created: false,
          };
        }

        return {
          suggestion: existingSuggestion,
          created: false,
        };
      }

      const now = new Date();
      const [suggestion] = await tx
        .insert(translationSuggestions)
        .values({
          translationId: input.translationId,
          suggestedText,
          source: input.source,
          status: 'ready',
          createdBy: input.createdBy,
          createdAt: now,
          updatedAt: now,
        })
        .returning({
          ...suggestionSelect,
        });

      const updateData: Record<string, unknown> = {
        updatedAt: now,
      };

      if (input.source === 'ai') {
        updateData.aiSuggestion = suggestedText;
        updateData.aiSuggestedAt = now;
        updateData.evaluationReason = input.evaluationReason ?? 'AI suggestion created.';
        if (translation.status !== 'approved' && translation.status !== 'human_edited') {
          updateData.status = 'ai_translated';
        }
      }

      if (input.touchStatus !== false || Object.keys(updateData).length > 1) {
        await tx.update(translations).set(updateData).where(eq(translations.id, input.translationId));
      }

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_created',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: input.translationId,
          source: input.source,
          created: true,
          draft: input.source === 'human',
        },
        performedBy: input.createdBy,
        createdAt: now,
      });

      return {
        suggestion,
        created: true,
      };
    };

    if (input.executor) {
      return await run(executor as typeof db);
    }

    return await db.transaction(async (tx) => run(tx as unknown as typeof db));
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to create suggestion for translation #${input.translationId}`, error);
  }
}

export async function createProcessingAiSuggestion(input: {
  translationId: number;
  createdBy: string;
}): Promise<{ suggestion: TranslationSuggestionDto; created: boolean }> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('workspace-ai-generation'), hashtext(${String(input.translationId)}))`
      );

      const [translation] = await tx
        .select({ id: translations.id })
        .from(translations)
        .where(eq(translations.id, input.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', input.translationId);
      }

      const [existingProcessing] = await tx
        .select({ ...suggestionSelect })
        .from(translationSuggestions)
        .where(
          and(
            eq(translationSuggestions.translationId, input.translationId),
            eq(translationSuggestions.source, 'ai'),
            eq(translationSuggestions.status, 'processing')
          )
        )
        .orderBy(desc(translationSuggestions.updatedAt), desc(translationSuggestions.id))
        .limit(1);

      if (existingProcessing) {
        return { suggestion: existingProcessing, created: false };
      }

      const now = new Date();
      const [existingPlaceholder] = await tx
        .select({ ...suggestionSelect })
        .from(translationSuggestions)
        .where(
          and(
            eq(translationSuggestions.translationId, input.translationId),
            eq(translationSuggestions.source, 'ai'),
            eq(translationSuggestions.suggestedText, AI_PROCESSING_PLACEHOLDER),
            eq(translationSuggestions.createdBy, input.createdBy)
          )
        )
        .orderBy(desc(translationSuggestions.updatedAt), desc(translationSuggestions.id))
        .limit(1);

      if (existingPlaceholder) {
        const [updated] = await tx
          .update(translationSuggestions)
          .set({
            status: 'processing',
            errorMessage: null,
            completedAt: null,
            updatedAt: now,
          })
          .where(eq(translationSuggestions.id, existingPlaceholder.id))
          .returning({ ...suggestionSelect });

        return { suggestion: updated, created: false };
      }

      const [suggestion] = await tx
        .insert(translationSuggestions)
        .values({
          translationId: input.translationId,
          suggestedText: AI_PROCESSING_PLACEHOLDER,
          source: 'ai',
          status: 'processing',
          createdBy: input.createdBy,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ ...suggestionSelect });

      await tx.insert(auditLog).values({
        action: 'translation.ai_generation_queued',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: input.translationId,
          source: 'ai',
        },
        performedBy: input.createdBy,
        createdAt: now,
      });

      return { suggestion, created: true };
    });
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to queue AI suggestion for translation #${input.translationId}`, error);
  }
}

export async function completeProcessingAiSuggestion(input: {
  suggestionId: number;
  suggestedText: string;
  evaluationReason: string;
  completedBy: string;
}): Promise<TranslationSuggestionDto> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  try {
    return await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          source: translationSuggestions.source,
          status: translationSuggestions.status,
          createdBy: translationSuggestions.createdBy,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }
      if (suggestion.source !== 'ai') {
        throw new ValidationError('Only AI suggestions can be completed by the AI worker.');
      }
      if (suggestion.status !== 'processing' || suggestion.createdBy !== input.completedBy) {
        throw new ValidationError('AI suggestion is not owned by this worker or is no longer processing.');
      }

      const [translation] = await tx
        .select({
          id: translations.id,
          status: translations.status,
        })
        .from(translations)
        .where(eq(translations.id, suggestion.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', suggestion.translationId);
      }

      const now = new Date();
      const [updatedSuggestion] = await tx
        .update(translationSuggestions)
        .set({
          suggestedText,
          status: 'ready',
          errorMessage: null,
          completedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(translationSuggestions.id, input.suggestionId),
            eq(translationSuggestions.source, 'ai'),
            eq(translationSuggestions.status, 'processing'),
            eq(translationSuggestions.createdBy, input.completedBy)
          )
        )
        .returning({ ...suggestionSelect });

      if (!updatedSuggestion) {
        throw new ValidationError('AI suggestion is not owned by this worker or is no longer processing.');
      }

      await tx
        .update(translations)
        .set({
          aiSuggestion: suggestedText,
          aiSuggestedAt: now,
          status: sql`case
            when ${translations.status} in ('approved', 'human_edited')
              then ${translations.status}
            else 'ai_translated'
          end`,
          evaluationReason: input.evaluationReason,
          evaluatedAt: null,
          updatedAt: now,
        })
        .where(eq(translations.id, suggestion.translationId));

      await tx.insert(auditLog).values({
        action: 'translation.ai_generation_completed',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: suggestion.translationId,
        },
        performedBy: input.completedBy,
        createdAt: now,
      });

      return updatedSuggestion;
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to complete AI suggestion #${input.suggestionId}`, error);
  }
}

export async function failProcessingAiSuggestion(input: {
  suggestionId: number;
  reason: string;
  failedBy: string;
}): Promise<TranslationSuggestionDto | null> {
  try {
    const now = new Date();
    const [suggestion] = await db
      .select({
        id: translationSuggestions.id,
        source: translationSuggestions.source,
        status: translationSuggestions.status,
        createdBy: translationSuggestions.createdBy,
      })
      .from(translationSuggestions)
      .where(eq(translationSuggestions.id, input.suggestionId))
      .limit(1);

    if (!suggestion || suggestion.source !== 'ai' || suggestion.status !== 'processing') {
      return null;
    }

    if (suggestion.createdBy !== input.failedBy && input.failedBy !== 'system') {
      return null;
    }

    const [updated] = await db
      .update(translationSuggestions)
      .set({
        status: 'failed',
        errorMessage: input.reason,
        completedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(translationSuggestions.id, input.suggestionId),
          eq(translationSuggestions.source, 'ai'),
          eq(translationSuggestions.status, 'processing')
        )
      )
      .returning({ ...suggestionSelect });

    if (!updated) return null;

    await db.insert(auditLog).values({
      action: 'translation.ai_generation_failed',
      entityType: 'translation_suggestions',
      entityId: input.suggestionId,
      details: {
        translationId: updated.translationId,
        reason: input.reason,
      },
      performedBy: input.failedBy,
      createdAt: now,
    });

    return updated;
  } catch (error) {
    throw new DatabaseError(`Failed to mark AI suggestion #${input.suggestionId} as failed`, error);
  }
}

export async function updateTranslationSuggestion(input: {
  suggestionId: number;
  suggestedText: string;
  updatedBy: string;
}): Promise<TranslationSuggestionDto> {
  const suggestedText = preserveSuggestedTextInput(input.suggestedText);

  try {
    return await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          source: translationSuggestions.source,
          createdBy: translationSuggestions.createdBy,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }

      const now = new Date();
      const [updated] = await tx
        .update(translationSuggestions)
        .set({
          suggestedText,
          status: 'ready',
          errorMessage: null,
          completedAt: null,
          updatedAt: now,
        })
        .where(eq(translationSuggestions.id, input.suggestionId))
        .returning({
          ...suggestionSelect,
        });

      await tx.update(translations).set({ updatedAt: now }).where(eq(translations.id, suggestion.translationId));

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_updated',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: suggestion.translationId,
          source: suggestion.source,
        },
        performedBy: input.updatedBy,
        createdAt: now,
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError(`Failed to update suggestion #${input.suggestionId}`, error);
  }
}

export async function approveTranslationSuggestion(input: {
  suggestionId: number;
  approvedBy: string;
  /** Reviewer's reason for approving past audit warnings; kept in the audit log details. */
  warningOverrideReason?: string;
}): Promise<{
  translationId: number;
  suggestionId: number;
  status: TranslationStatus;
  version: number;
  updatedAt: Date;
  approvedText: string;
  semanticMemory?: SemanticScheduleResult;
}> {
  if (input.suggestionId < 0) {
    throw new ValidationError('History entries are audit-only and cannot be approved.');
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          suggestedText: translationSuggestions.suggestedText,
          source: translationSuggestions.source,
          status: translationSuggestions.status,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }
      if (suggestion.status !== 'ready') {
        throw new ValidationError('Only completed suggestions can be approved.');
      }

      const [translation] = await tx
        .select({
          id: translations.id,
          version: translations.version,
        })
        .from(translations)
        .where(eq(translations.id, suggestion.translationId))
        .limit(1);

      if (!translation) {
        throw new NotFoundError('Translation', suggestion.translationId);
      }

      const now = new Date();
      const nextVersion = translation.version + 1;

      const [updated] = await tx
        .update(translations)
        .set({
          vietnameseText: suggestion.suggestedText,
          status: 'approved',
          version: nextVersion,
          ...currentSourceReviewSnapshotSql(),
          lastEditedBy: input.approvedBy,
          lastEditedAt: now,
          updatedAt: now,
        })
        .where(eq(translations.id, suggestion.translationId))
        .returning({
          id: translations.id,
          status: translations.status,
          version: translations.version,
          updatedAt: translations.updatedAt,
        });

      await tx.insert(translationVersions).values({
        translationId: suggestion.translationId,
        version: nextVersion,
        vietnameseText: suggestion.suggestedText,
        editedBy: input.approvedBy,
        editSource: 'approve_suggestion',
        createdAt: now,
      });

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_approved',
        entityType: 'translation_suggestions',
        entityId: suggestion.id,
        details: {
          translationId: suggestion.translationId,
          source: suggestion.source,
          version: nextVersion,
          ...(input.warningOverrideReason ? { warningOverrideReason: input.warningOverrideReason } : {}),
        },
        performedBy: input.approvedBy,
        createdAt: now,
      });

      return {
        translationId: suggestion.translationId,
        suggestionId: suggestion.id,
        status: updated.status,
        version: updated.version,
        updatedAt: updated.updatedAt,
        approvedText: suggestion.suggestedText,
      };
    });

    const semanticMemory = await scheduleSemanticSync(result.translationId);
    return { ...result, semanticMemory };
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to approve suggestion #${input.suggestionId}`, error);
  }
}

export async function deleteTranslationSuggestion(input: {
  suggestionId: number;
  deletedBy: string;
}): Promise<{ deletedId: number; translationId: number }> {
  if (input.suggestionId < 0) {
    return deleteTranslationHistory({
      historyId: input.suggestionId,
      deletedBy: input.deletedBy,
    });

  }

  try {
    return await db.transaction(async (tx) => {
      const [suggestion] = await tx
        .select({
          id: translationSuggestions.id,
          translationId: translationSuggestions.translationId,
          source: translationSuggestions.source,
        })
        .from(translationSuggestions)
        .where(eq(translationSuggestions.id, input.suggestionId))
        .limit(1);

      if (!suggestion) {
        throw new NotFoundError('Translation suggestion', input.suggestionId);
      }

      await tx.delete(translationSuggestions).where(eq(translationSuggestions.id, input.suggestionId));

      await tx.insert(auditLog).values({
        action: 'translation.suggestion_deleted',
        entityType: 'translation_suggestions',
        entityId: input.suggestionId,
        details: {
          translationId: suggestion.translationId,
          source: suggestion.source,
        },
        performedBy: input.deletedBy,
        createdAt: new Date(),
      });

      return {
        deletedId: suggestion.id,
        translationId: suggestion.translationId,
      };
    });
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError(`Failed to delete suggestion #${input.suggestionId}`, error);
  }
}

export async function getMemorySuggestionsForString(
  translationId: number,
  sourceText: string
): Promise<TranslationSuggestionDto[]> {
  const trimmedSource = sourceText.trim();
  if (!trimmedSource) return [];

  try {
    const rows = await db
      .select({
        suggestedText: semanticTranslationMemory.vietnameseText,
        frequency: count(),
      })
      .from(semanticTranslationMemory)
      .where(
        and(
          eq(semanticTranslationMemory.englishText, trimmedSource),
          ne(semanticTranslationMemory.translationId, translationId)
        )
      )
      .groupBy(semanticTranslationMemory.vietnameseText)
      .orderBy(desc(count()))
      .limit(5);

    const now = new Date();
    return rows.map((row, index) => ({
      id: -(index + 1), // Negative IDs for ephemeral TM suggestions
      translationId,
      suggestedText: row.suggestedText,
      source: 'tm' as const,
      status: 'ready' as const,
      errorMessage: null,
      completedAt: now,
      createdBy: 'Translation Memory',
      createdAt: now,
      updatedAt: now,
    }));
  } catch (error) {
    console.error(`[TranslationSuggestions] Failed to get TM suggestions for translation #${translationId}`, error);
    return [];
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
