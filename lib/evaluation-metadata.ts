import { createHash } from 'node:crypto';
import { getEvaluationChatModelName } from '@/lib/evaluation-model';
import type { CandidateScore } from '@/types';

export const EVALUATION_VERSION = 'sims4-eval-v3.0';

export type EvaluationFreshnessContext = {
  evaluationVersion: string;
  promptHash: string;
  modelName: string;
};

export function stableHash(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value))
    .digest('hex');
}

export function buildEvaluationPromptHash(evaluationPrompt: string): string {
  return stableHash({
    evaluationVersion: EVALUATION_VERSION,
    evaluationPrompt,
  });
}

export function buildEvaluationContextPackHash(value: unknown): string {
  return stableHash({
    evaluationVersion: EVALUATION_VERSION,
    context: value,
  });
}

export function buildEvaluationMetadata(input: {
  evaluationPrompt: string;
  contextPack: unknown;
  modelName?: string;
  performance?: Partial<Pick<
    CandidateScore,
    | 'contextBuildMs'
    | 'ragOnlyMs'
    | 'ollamaQueueWaitMs'
    | 'llmEvalMs'
    | 'llmOnlyMs'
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
    | 'notScoredReasonCategory'
    | 'evaluationMode'
    | 'thinkingEnabled'
    | 'deepEvaluateReason'
    | 'pronounAdvisoryUsed'
    | 'retrySkipped'
    | 'qualityFallbackReason'
  >>;
}): Pick<
  CandidateScore,
  | 'evaluationVersion'
  | 'promptHash'
  | 'modelName'
  | 'contextPackHash'
  | 'evaluatedAt'
  | 'ragTrustLevel'
  | 'ragEvidenceSummary'
  | 'evidenceWarnings'
  | 'qualityWarnings'
  | 'operationalWarnings'
  | 'rerankUsed'
  | 'retrievalVersion'
  | 'contextCompleteness'
  | 'contextProfile'
  | 'qualityHints'
  | 'sourceCacheStats'
  | 'contextBuildMs'
  | 'ragOnlyMs'
  | 'ollamaQueueWaitMs'
  | 'llmEvalMs'
  | 'llmOnlyMs'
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
  | 'notScoredReasonCategory'
  | 'evaluationMode'
  | 'thinkingEnabled'
  | 'deepEvaluateReason'
  | 'pronounAdvisoryUsed'
  | 'retrySkipped'
  | 'qualityFallbackReason'
> {
  const ragMetadata = extractRagMetadata(input.contextPack);
  return {
    evaluationVersion: EVALUATION_VERSION,
    promptHash: buildEvaluationPromptHash(input.evaluationPrompt),
    modelName: input.modelName ?? getEvaluationChatModelName(),
    contextPackHash: buildEvaluationContextPackHash(input.contextPack),
    evaluatedAt: new Date().toISOString(),
    ...ragMetadata,
    ...input.performance,
  };
}

function extractRagMetadata(contextPack: unknown): Pick<
  CandidateScore,
  | 'ragTrustLevel'
  | 'ragEvidenceSummary'
  | 'evidenceWarnings'
  | 'qualityWarnings'
  | 'operationalWarnings'
  | 'rerankUsed'
  | 'retrievalVersion'
  | 'contextCompleteness'
  | 'contextProfile'
  | 'qualityHints'
  | 'sourceCacheStats'
> {
  if (!contextPack || typeof contextPack !== 'object') return {};
  const record = contextPack as {
    selectedEvidence?: Array<{
      kind?: unknown;
      trustLevel?: unknown;
      distance?: unknown;
      fusionScore?: unknown;
      lexicalOverlap?: unknown;
    }>;
    evidenceWarnings?: unknown;
    qualityWarnings?: unknown;
    operationalWarnings?: unknown;
    rerankUsed?: unknown;
    contextCompleteness?: unknown;
    contextProfile?: unknown;
    qualityHints?: unknown;
    sourceCacheStats?: unknown;
    retrievalTrace?: { retrievalVersion?: unknown; contextProfile?: unknown };
  };
  const selectedEvidence = Array.isArray(record.selectedEvidence) ? record.selectedEvidence : [];
  const evidenceWarnings = Array.isArray(record.evidenceWarnings)
    ? record.evidenceWarnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  const qualityWarnings = Array.isArray(record.qualityWarnings)
    ? record.qualityWarnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  const operationalWarnings = Array.isArray(record.operationalWarnings)
    ? record.operationalWarnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  const hasCriticalEvidence = selectedEvidence.some((item) => item.trustLevel === 'critical');
  const hasStrongApprovedMemory = selectedEvidence.some(isStrongApprovedMemoryEvidence);
  const hasApprovedMemory = selectedEvidence.some((item) => item.kind === 'approved_memory');
  const hasReferenceEvidence = selectedEvidence.some((item) => (
    item.kind === 'dictionary' ||
    item.kind === 'exact_reference'
  ));
  const hasCandidateEvidence = selectedEvidence.some((item) => item.kind === 'candidate');
  const ragTrustLevel: CandidateScore['ragTrustLevel'] | undefined = hasStrongApprovedMemory
    ? 'high'
    : hasCriticalEvidence
      ? 'critical'
      : hasApprovedMemory
        ? 'medium'
        : hasReferenceEvidence
          ? 'reference'
          : hasCandidateEvidence
            ? 'candidate'
            : undefined;
  const counts = selectedEvidence.reduce<Record<string, number>>((acc, item) => {
    const kind = typeof item.kind === 'string' ? item.kind : 'unknown';
    acc[kind] = (acc[kind] ?? 0) + 1;
    return acc;
  }, {});

  return {
    ragTrustLevel,
    ragEvidenceSummary: Object.entries(counts).map(([kind, count]) => `${kind}:${count}`).join(' | ') || undefined,
    evidenceWarnings,
    qualityWarnings,
    operationalWarnings,
    rerankUsed: typeof record.rerankUsed === 'boolean' ? record.rerankUsed : undefined,
    contextCompleteness:
      record.contextCompleteness === 'complete' ||
      record.contextCompleteness === 'degraded_safe' ||
      record.contextCompleteness === 'degraded_review_required'
        ? record.contextCompleteness
        : undefined,
    retrievalVersion:
      typeof record.retrievalTrace?.retrievalVersion === 'string'
        ? record.retrievalTrace.retrievalVersion
        : undefined,
    contextProfile:
      record.contextProfile === 'compact_label' ||
      record.contextProfile === 'normal_ui' ||
      record.contextProfile === 'long_marketing_or_tagged'
        ? record.contextProfile
        : record.retrievalTrace?.contextProfile === 'compact_label' ||
            record.retrievalTrace?.contextProfile === 'normal_ui' ||
            record.retrievalTrace?.contextProfile === 'long_marketing_or_tagged'
          ? record.retrievalTrace.contextProfile
          : undefined,
    qualityHints: Array.isArray(record.qualityHints)
      ? record.qualityHints.filter((hint): hint is string => typeof hint === 'string')
      : undefined,
    sourceCacheStats:
      record.sourceCacheStats && typeof record.sourceCacheStats === 'object'
        ? record.sourceCacheStats as CandidateScore['sourceCacheStats']
        : undefined,
  };
}

function isStrongApprovedMemoryEvidence(item: {
  kind?: unknown;
  distance?: unknown;
  fusionScore?: unknown;
  lexicalOverlap?: unknown;
}): boolean {
  if (item.kind !== 'approved_memory') return false;
  const distance = asNumber(item.distance);
  const fusionScore = asNumber(item.fusionScore);
  const lexicalOverlap = asNumber(item.lexicalOverlap);
  if (distance !== null && distance <= 0.08) return true;
  return (
    fusionScore !== null &&
    lexicalOverlap !== null &&
    fusionScore >= 0.78 &&
    lexicalOverlap >= 0.55
  );
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function isCandidateScoreStale(
  candidate: CandidateScore | null | undefined,
  freshness: EvaluationFreshnessContext | null
): boolean {
  if (!candidate) return false;
  if (!candidate.evaluationVersion || candidate.evaluationVersion !== EVALUATION_VERSION) return true;
  if (!freshness) return false;
  if (!candidate.promptHash || candidate.promptHash !== freshness.promptHash) return true;
  if (!candidate.modelName || candidate.modelName !== freshness.modelName) return true;
  return false;
}
