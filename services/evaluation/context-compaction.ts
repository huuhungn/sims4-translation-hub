import type { TranslationForEvaluation } from '@/contracts/translation-input';
import { env } from '@/lib/env';
import type { EvaluationMode } from '@/lib/evaluation-mode';
import { getRagContextProfile } from '@/lib/rag-profile';
import { decodeSimsText } from '@/lib/textUtils';
import type { AiContextPack } from '@/services/ai-context-pack.service';
import { getConfiguredEvaluationChatModelName } from '@/services/ollama.service';
import { RAG_RETRIEVAL_VERSION } from '@/services/rag-retrieval.service';

const EVALUATION_LONG_SOURCE_COMPACT_MIN_LENGTH = 180;

export function isCompactEvaluationSource(englishText: string, contextPack?: Pick<AiContextPack, 'glossaryMatches'>): boolean {
  void contextPack;
  const profile = getRagContextProfile(englishText);
  if (profile === 'compact_label' || profile === 'long_marketing_or_tagged') return true;
  return decodeSimsText(englishText).trim().length >= EVALUATION_LONG_SOURCE_COMPACT_MIN_LENGTH;
}

function takeNumberedBlocks(value: string, maxBlocks: number): string {
  if (value === 'None') return value;
  const blocks = value
    .split(/\n{2,}(?=\d+\.\s)/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length <= maxBlocks) return value;
  return blocks.slice(0, maxBlocks).join('\n\n');
}

function takeDictionaryReferences(value: string, maxReferences: number): string {
  if (value === 'None') return value;
  const lines = value.split('\n');
  let referenceCount = 0;
  const selected: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith('[dictionary-')) {
      referenceCount += 1;
      if (referenceCount > maxReferences) {
        continue;
      }
    }
    selected.push(line);
  }

  return selected.join('\n').trim() || 'None';
}

function takeReferenceLines(value: string, referencePrefix: string, maxReferences: number): string {
  if (value === 'None') return value;
  const lines = value.split('\n');
  let referenceCount = 0;
  const selected: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith(referencePrefix)) {
      referenceCount += 1;
      if (referenceCount > maxReferences) {
        continue;
      }
    }
    selected.push(line);
  }

  return selected.join('\n').trim() || 'None';
}

function applyCharacterBudget(value: string, maxChars: number, reason = 'evaluation prompt budget'): string {
  if (value === 'None' || value.length <= maxChars) return value;
  const clipped = value.slice(0, Math.max(0, maxChars - 80)).replace(/\s+\S*$/, '').trim();
  return `${clipped}\n[context clipped for ${reason}]`;
}

export function compactContextPackForEvaluation(
  contextPack: AiContextPack,
  englishText: string,
  evaluationMode: EvaluationMode = 'latency'
): AiContextPack {
  if (!isCompactEvaluationSource(englishText, contextPack)) {
    return contextPack;
  }

  const profile = getRagContextProfile(englishText);
  const sourceLength = decodeSimsText(englishText).trim().length;
  const isLongSource =
    profile === 'long_marketing_or_tagged' ||
    sourceLength >= EVALUATION_LONG_SOURCE_COMPACT_MIN_LENGTH;
  const qualityMode = evaluationMode === 'quality' || evaluationMode === 'deep';
  const veryLongSource = sourceLength >= Number(env.EVALUATION_LONG_ROW_MIN_LENGTH ?? 700);
  const qualityVeryLongSource = sourceLength >= Number(env.EVALUATION_QUALITY_LONG_ROW_MIN_LENGTH ?? 2_500);
  const budgetReason = evaluationMode === 'deep'
    ? 'deep evaluation prompt budget'
    : qualityMode
      ? 'quality evaluation prompt budget'
      : 'evaluation latency budget';
  const approvedMemory = applyCharacterBudget(
    takeNumberedBlocks(contextPack.approvedMemory, 2),
    qualityMode ? (qualityVeryLongSource ? 1_400 : 1_800) : (veryLongSource ? 900 : 1_400),
    budgetReason
  );
  const crossLocaleExactReferences = isLongSource
    ? applyCharacterBudget(
        takeReferenceLines(contextPack.crossLocaleExactReferences, '[cross-locale-', 3),
        qualityMode ? (qualityVeryLongSource ? 1_000 : 1_200) : (veryLongSource ? 700 : 1_000),
        budgetReason
      )
    : contextPack.crossLocaleExactReferences;
  const dictionaryContext = applyCharacterBudget(
    takeDictionaryReferences(contextPack.dictionaryContext, 3),
    qualityMode ? (qualityVeryLongSource ? 1_000 : 1_200) : (veryLongSource ? 700 : 1_000),
    budgetReason
  );
  const gameKnowledgeContext = 'None';
  const candidateMemory = isLongSource && (!qualityMode || qualityVeryLongSource) ? 'None' : contextPack.candidateMemory;
  const contextText = [
    approvedMemory,
    crossLocaleExactReferences,
    dictionaryContext,
    candidateMemory,
  ]
    .filter((value) => value !== 'None')
    .join('\n\n') || 'None';

  return {
    ...contextPack,
    approvedMemory,
    crossLocaleExactReferences,
    dictionaryContext,
    candidateMemory,
    vectorDictionaryReferences: contextPack.vectorDictionaryReferences.slice(0, 3),
    gameKnowledgeContext,
    gameKnowledgeMatches: [],
    contextText,
  };
}

export function getEvaluationPromptMode(
  englishText: string,
  contextPack?: Pick<AiContextPack, 'glossaryMatches'>
): 'compact' | 'long_compact' | 'full' {
  if (!isCompactEvaluationSource(englishText, contextPack)) return 'full';
  const profile = getRagContextProfile(englishText);
  return profile === 'compact_label' ? 'compact' : 'long_compact';
}

export function shouldUseManualReviewOnlyContext(reason: string | null, rowDeadlineAtMs?: number): boolean {
  if (!reason) return false;
  return Boolean(rowDeadlineAtMs) || reason.includes('long_source_manual_review');
}

export function buildManualReviewOnlyContextPack(
  translation: TranslationForEvaluation,
  reason: string,
  contextBuildMs: number
): AiContextPack {
  const contextProfile = getRagContextProfile(translation.englishText);
  const operationalWarnings = ['row_timeout', reason, 'context_skipped_for_manual_review'];
  const latencyBreakdown = {
    glossaryMs: 0,
    approvedMemoryMs: 0,
    exactReferenceMs: 0,
    dictionaryVectorMs: 0,
    gameKnowledgeMs: 0,
    rerankMs: 0,
    totalMs: contextBuildMs,
    contextBuildMs,
  };
  const retrievalPlan = {
    contextProfile,
    reason: 'Evaluation requested manual-review fallback before heavy RAG context build.',
    dictionaryLimit: 0,
    selectedEvidenceLimit: 0,
    skippedOptionalSources: ['approved_memory', 'dictionary_vector_lexical', 'game_knowledge', 'cross_encoder_rerank'],
    routingReasons: ['row_timeout_manual_review_context_skip'],
  };
  const retrievalTrace = {
    retrievalVersion: RAG_RETRIEVAL_VERSION,
    queryHash: `manual-review:${translation.id ?? translation.instanceId}`,
    modelName: getConfiguredEvaluationChatModelName(),
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    latencyMs: contextBuildMs,
    evidence: [],
    selectedEvidence: [],
    evidenceWarnings: ['row_timeout_context_skipped'],
    qualityWarnings: [],
    operationalWarnings,
    timedOutSources: [],
    contextCompleteness: 'degraded_review_required',
    contextProfile,
    retrievalPlan,
    latencyBreakdown,
    skippedOptionalSources: retrievalPlan.skippedOptionalSources,
    cacheHits: [],
    sourceCacheStats: {},
    rerank: {
      requested: false,
      used: false,
      reason: 'Skipped because row timeout/manual-review fallback was selected before RAG rerank.',
      selectedIds: [],
      warning: null,
      latencyMs: 0,
    },
    glossaryMatches: [],
    approvedMemoryMatches: [],
    exactDictionaryReferences: [],
    vectorDictionaryReferences: [],
  } satisfies AiContextPack['retrievalTrace'];

  return {
    sourceMeta: [
      `translationId: ${translation.id ?? 'unknown'}`,
      `instanceId: ${translation.instanceId}`,
      `pack: ${translation.dlcTag || translation.sourceScopeKey || 'unknown'}`,
    ].join('\n'),
    formatRules: 'Preserve protected syntax exactly. Full RAG context was skipped because this row exceeded the evaluation budget.',
    glossaryText: 'None',
    approvedMemory: 'None',
    crossLocaleExactReferences: 'None',
    dictionaryContext: 'None',
    qualityHintsText: 'Manual review required because evaluation context was skipped for latency.',
    candidateMemory: 'None',
    pronounContext: 'None',
    gameKnowledgeContext: 'None',
    contextText: 'Manual-review fallback context only.',
    approvedMemoryMatches: [],
    exactDictionaryReferences: [],
    vectorDictionaryReferences: [],
    gameKnowledgeMatches: [],
    retrievalTrace,
    selectedEvidence: [],
    evidenceWarnings: retrievalTrace.evidenceWarnings,
    qualityWarnings: [],
    operationalWarnings,
    timedOutSources: [],
    contextCompleteness: 'degraded_review_required',
    contextProfile,
    retrievalPlan,
    latencyBreakdown,
    skippedOptionalSources: retrievalPlan.skippedOptionalSources,
    cacheHits: [],
    sourceCacheStats: {},
    qualityHints: [],
    glossaryMatches: [],
    rerankUsed: false,
  };
}
