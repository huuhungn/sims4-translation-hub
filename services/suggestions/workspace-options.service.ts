import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import type { WorkspaceOptionDto, WorkspaceOptionKind } from '@/contracts/workspace-options';
import {
  candidateScorePercent,
  getCandidateNotScoredReason,
  isCandidateNotScored,
  normalizeCandidateScores,
  normalizeScorePercent,
  RECOMMENDED_SCORE_PERCENT,
} from '@/domain/approval-policy/auto-approval';
import {
  buildEvaluationPromptHash,
  EVALUATION_VERSION,
  isCandidateScoreStale,
  type EvaluationFreshnessContext,
} from '@/lib/evaluation-metadata';
import { getConfiguredEvaluationChatModelName } from '../ollama.service';
import { getActivePrompts } from '../prompt.service';
import { suggestionSelect, type TranslationSuggestionDto } from './crud.service';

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
  | 'mqmErrors'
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
export type BaseWorkspaceOptionRow = Omit<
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
  | 'mqmErrors'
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
  | 'mqmErrors'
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

export function normalizeScoreTextKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function getSuggestionScoreId(suggestionId: number): string {
  return `SUG-${suggestionId}`;
}

function getHistoryScoreId(historyId: number): string {
  return `HIST-${historyId}`;
}

export function getOptionScoreId(option: Pick<WorkspaceOptionDto, 'kind' | 'rawId'>): string {
  return option.kind === 'history' ? getHistoryScoreId(option.rawId) : getSuggestionScoreId(option.rawId);
}

export function getWorkspaceOptionKey(option: Pick<WorkspaceOptionDto, 'kind' | 'rawId' | 'optionKey'>): string {
  return option.optionKey ?? `${option.kind}:${option.rawId}`;
}

export function parseWorkspaceOptionKey(optionKey: string): { kind: WorkspaceOptionKind; rawId: number; scoreId: string } {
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

export function parseCandidateScoreId(scoreId: string): { kind: WorkspaceOptionKind; rawId: number } | null {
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
    englishText: string;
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
    // An edited suggestion keeps the score of its id, but the error list belongs to the text the judge read.
    mqmErrors: matchedScore?.text.trim() === normalizedSuggestionText ? matchedScore.mqmErrors : undefined,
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
    isScoreStale: Boolean(matchedScore && isCandidateScoreStale(matchedScore, freshness, scoring.englishText)),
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

export function toHistoryOption(history: {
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
        englishText: translations.englishText,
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
      englishText: translation.englishText,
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
