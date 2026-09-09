import { Worker, Job } from 'bullmq';
import { getRedisConnection, EVALUATION_QUEUE_NAME, EvaluationJobData } from '@/lib/queue';
import { saveTranslationContext } from '@/services/context.service';
import {
  EVALUATION_RAG_BUDGET_PROFILE,
  evaluateTranslationCandidates,
  evaluateWorkspaceOptionsBatch,
  getEvaluationWorkspaceBatchLlmTimeoutMs,
} from '@/services/evaluation.service';
import { generateFallbackTranslation } from '@/services/generation.service';
import {
  applyCandidateEvaluationResult,
  applyGeneratedFallbackResult,
  getTranslationForEvaluation,
  listTranslationsForBatchTranslation,
  markCandidateEvaluationFailure,
} from '@/services/translation.service';
import {
  finalizeWorkspaceOptionEvaluations,
  listWorkspaceOptions,
  recordWorkspaceOptionEvaluationScore,
  clearWorkspaceEvaluationScores,
} from '@/services/translation-suggestions.service';
import { env } from '@/lib/env';
import { normalizeEvaluationMode, type EvaluationMode } from '@/lib/evaluation-mode';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import {
  createRagSourceCircuitBreaker,
  type RagRetrievalBudgetProfile,
  type RagSourceCircuitBreaker,
  type RagSourceCircuitSnapshot,
} from '@/services/rag-retrieval.service';
import { decodeSimsText } from '@/lib/textUtils';

const fallbackEvaluationConcurrency = Math.max(1, env.EVALUATION_CONCURRENCY);
const qualityEvaluationConcurrency = env.EVALUATION_QUALITY_CONCURRENCY > 0
  ? env.EVALUATION_QUALITY_CONCURRENCY
  : fallbackEvaluationConcurrency;
const deepEvaluationConcurrency = env.EVALUATION_DEEP_CONCURRENCY > 0
  ? env.EVALUATION_DEEP_CONCURRENCY
  : fallbackEvaluationConcurrency;
const evaluationWorkerConcurrency = Math.max(
  fallbackEvaluationConcurrency,
  qualityEvaluationConcurrency,
  deepEvaluationConcurrency
);
const EVALUATION_RAG_CIRCUIT_THRESHOLDS = {
  approved_memory: env.EVALUATION_APPROVED_MEMORY_CIRCUIT_THRESHOLD,
  dictionary_vector_lexical: 3,
  cross_encoder_rerank: 2,
} as const;
const LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH = 1_800;
const ROW_TIMEOUT_LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH = 900;
const EVALUATION_RUN_CIRCUIT_TTL_SECONDS = 12 * 60 * 60;

type EvaluationModeSlotState = {
  active: number;
  waiting: Array<() => void>;
};

const evaluationModeSlots = new Map<EvaluationMode, EvaluationModeSlotState>();

function getEvaluationModeConcurrency(evaluationMode: EvaluationMode): number {
  if (evaluationMode === 'quality') return qualityEvaluationConcurrency;
  if (evaluationMode === 'deep') return deepEvaluationConcurrency;
  return fallbackEvaluationConcurrency;
}

function getEvaluationModeSlot(evaluationMode: EvaluationMode): EvaluationModeSlotState {
  const existing = evaluationModeSlots.get(evaluationMode);
  if (existing) return existing;
  const created: EvaluationModeSlotState = { active: 0, waiting: [] };
  evaluationModeSlots.set(evaluationMode, created);
  return created;
}

async function withEvaluationModeSlot<T>(evaluationMode: EvaluationMode, callback: () => Promise<T>): Promise<T> {
  const slot = getEvaluationModeSlot(evaluationMode);
  const maxConcurrent = getEvaluationModeConcurrency(evaluationMode);
  if (slot.active >= maxConcurrent) {
    await new Promise<void>((resolve) => slot.waiting.push(resolve));
  }
  slot.active += 1;
  try {
    return await callback();
  } finally {
    slot.active -= 1;
    slot.waiting.shift()?.();
  }
}

function createEvaluationRagSourceCircuitBreaker(initialSnapshot?: Partial<RagSourceCircuitSnapshot> | null): RagSourceCircuitBreaker {
  return createRagSourceCircuitBreaker({
    thresholds: EVALUATION_RAG_CIRCUIT_THRESHOLDS,
    initialSnapshot: initialSnapshot ?? undefined,
  });
}

function normalizeRunCircuitKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.replace(/[^a-zA-Z0-9:_-]/g, '_').slice(0, 120);
}

function getRunCircuitRedisKey(runCircuitKey: string): string {
  return `${EVALUATION_QUEUE_NAME}:run-circuit:${runCircuitKey}`;
}

function isRagCircuitSnapshot(value: unknown): value is Partial<RagSourceCircuitSnapshot> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<RagSourceCircuitSnapshot>;
  return Boolean(record.timeoutCounts || record.openSources || record.lastWarnings);
}

async function loadRunCircuitSnapshot(runCircuitKey: string | null): Promise<Partial<RagSourceCircuitSnapshot> | null> {
  if (!runCircuitKey) return null;
  try {
    const raw = await getRedisConnection().get(getRunCircuitRedisKey(runCircuitKey));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRagCircuitSnapshot(parsed) ? parsed : null;
  } catch (error) {
    console.warn(`[Worker] Failed to load evaluation run circuit '${runCircuitKey}'.`, error);
    return null;
  }
}

async function persistRunCircuitSnapshot(
  runCircuitKey: string | null,
  sourceCircuitBreaker: RagSourceCircuitBreaker
): Promise<RagSourceCircuitSnapshot> {
  const snapshot = sourceCircuitBreaker.snapshot();
  if (!runCircuitKey) return snapshot;
  try {
    await getRedisConnection().set(
      getRunCircuitRedisKey(runCircuitKey),
      JSON.stringify(snapshot),
      'EX',
      EVALUATION_RUN_CIRCUIT_TTL_SECONDS
    );
  } catch (error) {
    console.warn(`[Worker] Failed to persist evaluation run circuit '${runCircuitKey}'.`, error);
  }
  return snapshot;
}

function asPositiveRowTimeout(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 10_000) return null;
  return Math.min(10 * 60_000, Math.floor(parsed));
}

function asPositiveMaxLlmOptions(value: unknown): number | undefined {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return undefined;
  return Math.min(12, Math.floor(parsed));
}

function getDefaultEvaluationMode(): EvaluationMode {
  return normalizeEvaluationMode(env.EVALUATION_DEFAULT_MODE, 'quality');
}

function getEffectiveRowTimeoutMs(value: unknown, evaluationMode: EvaluationMode): number | null {
  const parsed = asPositiveRowTimeout(value);
  if (parsed) return parsed;
  if (evaluationMode === 'deep') return env.EVALUATION_DEEP_ROW_TIMEOUT_MS;
  return evaluationMode === 'quality' ? env.EVALUATION_QUALITY_ROW_TIMEOUT_MS : null;
}

function getSourceLength(value: string): number {
  return decodeSimsText(value).trim().length;
}

function isLatencySensitiveEvaluationSource(
  englishText: string,
  rowTimeoutMs: number | null,
  evaluationMode: EvaluationMode
): boolean {
  if (evaluationMode !== 'latency') return false;
  return getSourceLength(englishText) >= env.EVALUATION_LONG_ROW_MIN_LENGTH ||
    Boolean(rowTimeoutMs && rowTimeoutMs <= 120_000);
}

function getRowLlmTimeouts(
  rowTimeoutMs: number | null,
  englishText: string,
  evaluationMode: EvaluationMode
): { batch: number; retry: number } {
  if (evaluationMode === 'quality' || evaluationMode === 'deep') {
    return {
      batch: getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode),
      retry: getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode),
    };
  }

  const longRow = isLatencySensitiveEvaluationSource(englishText, rowTimeoutMs, evaluationMode);
  const longRowBatchTimeoutMs = Math.min(
    getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode),
    env.EVALUATION_LONG_ROW_LLM_TIMEOUT_MS
  );
  if (!rowTimeoutMs) {
    return {
      batch: longRow ? longRowBatchTimeoutMs : getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode),
      retry: longRow ? 0 : Math.min(getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode), 45_000),
    };
  }

  return {
    batch: longRow
      ? longRowBatchTimeoutMs
      : Math.min(getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode), Math.max(10_000, Math.floor(rowTimeoutMs * 0.35))),
    retry: longRow ? 0 : Math.min(45_000, Math.max(5_000, Math.floor(rowTimeoutMs * 0.15))),
  };
}

function getRowRagBudgetProfile(rowTimeoutMs: number | null, evaluationMode: EvaluationMode): RagRetrievalBudgetProfile {
  if (evaluationMode === 'quality') {
    return {
      label: 'evaluation_quality_hybrid_reliable',
      criticalSourceTimeoutMs: 18_000,
      optionalSourceTimeoutMs: 18_000,
      dictionaryVectorTimeoutMs: 24_000,
      rerankTimeoutMs: 8_000,
      gameKnowledgeTimeoutMs: 10_000,
    };
  }
  if (evaluationMode === 'deep') {
    return {
      label: 'evaluation_deep',
      criticalSourceTimeoutMs: 30_000,
      optionalSourceTimeoutMs: 15_000,
      dictionaryVectorTimeoutMs: 30_000,
      rerankTimeoutMs: 10_000,
      gameKnowledgeTimeoutMs: 15_000,
    };
  }
  if (evaluationMode === 'balanced') {
    return {
      label: 'evaluation_balanced',
      criticalSourceTimeoutMs: 8_000,
      optionalSourceTimeoutMs: 3_000,
      dictionaryVectorTimeoutMs: 3_000,
      rerankTimeoutMs: 2_500,
      gameKnowledgeTimeoutMs: 4_000,
    };
  }
  if (!rowTimeoutMs) return EVALUATION_RAG_BUDGET_PROFILE;
  return {
    label: 'evaluation_row_deadline',
    criticalSourceTimeoutMs: Math.min(5_000, Math.max(2_000, Math.floor(rowTimeoutMs * 0.08))),
    optionalSourceTimeoutMs: Math.min(1_500, Math.max(750, Math.floor(rowTimeoutMs * 0.025))),
    dictionaryVectorTimeoutMs: Math.min(1_500, Math.max(750, Math.floor(rowTimeoutMs * 0.025))),
    rerankTimeoutMs: Math.min(1_000, Math.max(500, Math.floor(rowTimeoutMs * 0.015))),
    gameKnowledgeTimeoutMs: Math.min(1_500, Math.max(750, Math.floor(rowTimeoutMs * 0.025))),
  };
}

function getManualReviewReasonForSource(
  englishText: string,
  rowTimeoutMs: number | null,
  evaluationMode: EvaluationMode
): string | null {
  const sourceLength = getSourceLength(englishText);
  if (evaluationMode === 'quality' || evaluationMode === 'deep') {
    return null;
  }
  if (sourceLength >= LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH) {
    return `latency_fallback_reason: source length ${sourceLength} exceeds the live regression LLM budget`;
  }
  if (rowTimeoutMs && sourceLength >= ROW_TIMEOUT_LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH && rowTimeoutMs <= 90_000) {
    return `latency_fallback_reason: source length ${sourceLength} is above the ${rowTimeoutMs}ms row budget`;
  }
  return null;
}

function getMaxLlmOptionsForSource(
  englishText: string,
  rowTimeoutMs: number | null,
  evaluationMode: EvaluationMode
): number | undefined {
  if (evaluationMode === 'quality') return env.EVALUATION_QUALITY_MAX_LLM_OPTIONS;
  if (evaluationMode === 'deep') return env.EVALUATION_DEEP_MAX_LLM_OPTIONS;
  if (isLatencySensitiveEvaluationSource(englishText, rowTimeoutMs, evaluationMode)) return 1;
  if (rowTimeoutMs) return 2;
  return undefined;
}

type EvaluationProgress = {
  stage: string;
  translationId: number;
  completed: number;
  total: number;
  message?: string;
  optionKey?: string;
  expectedTimeoutMs?: number;
  rowTimeoutMs?: number;
  approvalResults?: EvaluationApprovalResult[];
  approvalSummary?: EvaluationApprovalSummary;
  sourceCircuitSummary?: RagSourceCircuitSnapshot;
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  thinkingEnabled?: boolean;
  rowTimingReports?: EvaluationRowTimingReport[];
  evaluationMode?: EvaluationMode;
  runCircuitKey?: string;
  runCircuitSummary?: RagSourceCircuitSnapshot;
  elapsedMs: number;
  startedAt: string;
};

type EvaluationApprovalStatus = 'approved' | 'blocked' | 'skipped';

type EvaluationApprovalResult = {
  translationId: number;
  recommendedOptionKey: string | null;
  autoApprovedOptionKey: string | null;
  approvalStatus: EvaluationApprovalStatus;
  blockedReason: string | null;
  timing?: EvaluationRowTimingReport;
};

type EvaluationRowTimingReport = {
  translationId: number;
  durationMs: number;
  contextBuildMs?: number;
  ragOnlyMs?: number;
  approvedMemoryMs?: number;
  dictionaryVectorMs?: number;
  rerankMs?: number;
  gameKnowledgeMs?: number;
  llmEvalMs?: number;
  retryMs?: number;
  fallbackReason?: string | null;
  evaluationMode?: EvaluationMode;
  thinkingEnabled?: boolean;
  pronounAdvisoryUsed?: boolean;
  llmScoredOptionCount?: number;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  approvedMemoryCircuitOpen?: boolean;
  timedOutSources: string[];
  skippedOptionalSources: string[];
  runCircuitKey?: string;
};

type EvaluationApprovalSummary = {
  approved: number;
  blocked: number;
  skipped: number;
};

function summarizeApprovalResults(results: EvaluationApprovalResult[]): EvaluationApprovalSummary {
  return {
    approved: results.filter((result) => result.approvalStatus === 'approved').length,
    blocked: results.filter((result) => result.approvalStatus === 'blocked').length,
    skipped: results.filter((result) => result.approvalStatus === 'skipped').length,
  };
}

type EvaluationTimingSummary = Pick<
  EvaluationProgress,
  | 'contextBuildMs'
  | 'ragOnlyMs'
  | 'ollamaQueueWaitMs'
  | 'llmEvalMs'
  | 'parseMs'
  | 'retryMs'
  | 'totalMs'
  | 'llmAttemptCount'
  | 'llmScoredOptionCount'
  | 'deterministicScoredOptionCount'
  | 'missingLlmOptionCount'
  | 'llmFallbackReason'
  | 'thinkingEnabled'
>;

function summarizeEvaluationTiming(
  results: Awaited<ReturnType<typeof evaluateWorkspaceOptionsBatch>>
): EvaluationTimingSummary {
  const first = results[0]?.result;
  return {
    contextBuildMs: first?.contextBuildMs,
    ollamaQueueWaitMs: first?.ollamaQueueWaitMs,
    llmEvalMs: first?.llmEvalMs,
    parseMs: first?.parseMs,
    retryMs: first?.retryMs,
    totalMs: first?.totalMs,
    llmAttemptCount: first?.llmAttemptCount,
    llmScoredOptionCount: first?.llmScoredOptionCount,
    deterministicScoredOptionCount: first?.deterministicScoredOptionCount,
    missingLlmOptionCount: first?.missingLlmOptionCount,
    llmFallbackReason: first?.llmFallbackReason,
    thinkingEnabled: first?.thinkingEnabled,
  };
}

function getSourceLatency(
  stats: Awaited<ReturnType<typeof evaluateWorkspaceOptionsBatch>>[number]['result']['sourceCacheStats'],
  key: string
): number | undefined {
  const latency = stats?.[key]?.latencyMs;
  return typeof latency === 'number' && Number.isFinite(latency) ? latency : undefined;
}

function summarizeRowTiming(input: {
  translationId: number;
  rowStartedAtMs: number;
  results: Awaited<ReturnType<typeof evaluateWorkspaceOptionsBatch>>;
  evaluationMode: EvaluationMode;
  sourceCircuitSummary?: RagSourceCircuitSnapshot;
  fallbackReason?: string | null;
  runCircuitKey?: string | null;
}): EvaluationRowTimingReport {
  const first = input.results[0]?.result;
  const warnings = new Set<string>();
  for (const result of input.results) {
    for (const warning of result.result.operationalWarnings ?? []) {
      warnings.add(warning);
    }
    for (const warning of result.result.evidenceWarnings ?? []) {
      warnings.add(warning);
    }
  }
  const timedOutSources = [...warnings]
    .filter((warning) => warning.startsWith('source_timeout:'))
    .map((warning) => warning.split(':')[1])
    .filter(Boolean);
  const skippedOptionalSources = [...warnings]
    .filter((warning) => warning.startsWith('source_circuit_open:'))
    .map((warning) => warning.split(':')[1])
    .filter(Boolean);

  return {
    translationId: input.translationId,
    durationMs: Date.now() - input.rowStartedAtMs,
    contextBuildMs: first?.contextBuildMs,
    ragOnlyMs: first?.ragOnlyMs,
    approvedMemoryMs: getSourceLatency(first?.sourceCacheStats, 'approved_memory'),
    dictionaryVectorMs: getSourceLatency(first?.sourceCacheStats, 'dictionary_vector_lexical'),
    rerankMs: getSourceLatency(first?.sourceCacheStats, 'cross_encoder_rerank') ?? first?.sourceCacheStats?.rerank?.latencyMs,
    gameKnowledgeMs: getSourceLatency(first?.sourceCacheStats, 'game_knowledge'),
    llmEvalMs: first?.llmEvalMs,
    retryMs: first?.retryMs,
    fallbackReason: first?.llmFallbackReason ?? input.fallbackReason ?? null,
    evaluationMode: first?.evaluationMode ?? input.evaluationMode,
    thinkingEnabled: first?.thinkingEnabled,
    pronounAdvisoryUsed: first?.pronounAdvisoryUsed,
    llmScoredOptionCount: first?.llmScoredOptionCount,
    retrySkipped: first?.retrySkipped,
    qualityFallbackReason: first?.qualityFallbackReason ?? null,
    approvedMemoryCircuitOpen: Boolean(input.sourceCircuitSummary?.openSources.includes('approved_memory')),
    timedOutSources: [...new Set(timedOutSources)],
    skippedOptionalSources: [...new Set(skippedOptionalSources)],
    runCircuitKey: input.runCircuitKey ?? undefined,
  };
}

async function updateEvaluationProgress(
  job: Job<EvaluationJobData>,
  startedAtMs: number,
  progress: Omit<EvaluationProgress, 'elapsedMs' | 'startedAt'>
) {
  const payload: EvaluationProgress = {
    ...progress,
    elapsedMs: Date.now() - startedAtMs,
    startedAt: new Date(startedAtMs).toISOString(),
  };

  try {
    await job.updateProgress(payload);
  } catch (error) {
    console.warn(`[Worker] Job ${job.id}: failed to update evaluation progress.`, error);
  }
}

type SingleEvaluationOptions = {
  autoApprove: boolean;
  forceApprove: boolean;
  jobId: string;
  startedAtMs: number;
  clearCancellationOnFinish: boolean;
  sourceCircuitBreaker: RagSourceCircuitBreaker;
  runCircuitKey: string | null;
  rowTimeoutMs: number | null;
  evaluationMode: EvaluationMode;
  maxLlmOptions?: number;
  approvalResults?: EvaluationApprovalResult[];
  rowTimingReports?: EvaluationRowTimingReport[];
};

async function processSingleEvaluation(
  job: Job<EvaluationJobData>,
  translationId: number,
  options: SingleEvaluationOptions
) {
    const autoApprove = options.autoApprove;
    const forceApprove = options.forceApprove;
    const jobId = options.jobId;
    const startedAtMs = options.startedAtMs;
    const clearCancellationOnFinish = options.clearCancellationOnFinish;
    const sourceCircuitBreaker = options.sourceCircuitBreaker;
    const runCircuitKey = options.runCircuitKey;
    const rowTimeoutMs = options.rowTimeoutMs;
    const evaluationMode = options.evaluationMode;
    const maxLlmOptions = options.maxLlmOptions;
    const approvalResults = options.approvalResults;
    const rowTimingReports = options.rowTimingReports;
    const rowStartedAtMs = Date.now();

    console.log(`[Worker] Processing evaluation job ${job.id} for translation ${translationId}...`);
    await updateEvaluationProgress(job, startedAtMs, {
      stage: 'loading_translation',
      translationId,
      completed: 0,
      total: 1,
      message: 'Loading translation row',
    });

    const translation = await getTranslationForEvaluation(translationId);
    const optionTranslation =
      translation ??
      (await listTranslationsForBatchTranslation([translationId])).map((row) => ({
        ...row,
        candidates: [],
        candidateScores: null,
      }))[0] ??
      null;

    if (!optionTranslation) {
      console.log(`[Worker] Job ${job.id}: translation ${translationId} was not found. Skipping.`);
      const approvalResult: EvaluationApprovalResult = {
        translationId,
        recommendedOptionKey: null,
        autoApprovedOptionKey: null,
        approvalStatus: 'skipped',
        blockedReason: 'Translation not found',
      };
      const rowTiming = summarizeRowTiming({
        translationId,
        rowStartedAtMs,
        results: [],
        evaluationMode,
        sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
        fallbackReason: approvalResult.blockedReason,
        runCircuitKey,
      });
      approvalResult.timing = rowTiming;
      approvalResults?.push(approvalResult);
      rowTimingReports?.push(rowTiming);
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'skipped',
        translationId,
        completed: 1,
        total: 1,
        message: 'Translation not found',
        approvalResults,
        approvalSummary: approvalResults ? summarizeApprovalResults(approvalResults) : summarizeApprovalResults([approvalResult]),
        sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
        runCircuitKey: runCircuitKey ?? undefined,
        runCircuitSummary: sourceCircuitBreaker.snapshot(),
        rowTimingReports,
        evaluationMode,
      });
      if (clearCancellationOnFinish) {
        await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
      }
      return { skipped: true, reason: 'Translation not found', rowTimingReports, ...approvalResult };
    }

    try {
      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      const workspaceOptions = await listWorkspaceOptions(translationId);
      const evaluableOptions = workspaceOptions.filter(
        (option) => (option.status === 'ready' || option.status === 'failed') && option.suggestedText.trim().length > 0
      );

      if (evaluableOptions.length > 0) {
        const evaluated = [];
        console.log(
          `[Worker] Job ${job.id}: evaluating ${evaluableOptions.length} workspace option(s) for translation ${translationId}.`
        );
        await clearWorkspaceEvaluationScores({
          translationId,
          clearedBy: 'system',
        });
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'building_context',
          translationId,
          completed: 0,
          total: evaluableOptions.length,
          message: 'Building shared evaluation context',
          evaluationMode,
        });

        await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
        const llmTimeouts = getRowLlmTimeouts(rowTimeoutMs, optionTranslation.englishText, evaluationMode);
        const forceManualReviewReason = getManualReviewReasonForSource(
          optionTranslation.englishText,
          rowTimeoutMs,
          evaluationMode
        );
        const rowDeadlineAtMs = evaluationMode === 'quality'
          ? undefined
          : rowTimeoutMs
            ? rowStartedAtMs + rowTimeoutMs
            : undefined;
        const latencySensitive = isLatencySensitiveEvaluationSource(optionTranslation.englishText, rowTimeoutMs, evaluationMode);
        const batchResults = await evaluateWorkspaceOptionsBatch(optionTranslation, evaluableOptions, {
          sourceCircuitBreaker,
          ragBudgetProfile: getRowRagBudgetProfile(rowTimeoutMs, evaluationMode),
          useForceApprovalSafetyFallback: forceApprove,
          llmTimeoutMs: llmTimeouts.batch,
          retryLlmTimeoutMs: llmTimeouts.retry,
          maxLlmOptions: maxLlmOptions ?? getMaxLlmOptionsForSource(optionTranslation.englishText, rowTimeoutMs, evaluationMode),
          skipLlmRetry: llmTimeouts.retry <= 0 || latencySensitive,
          forceSkipPronounAdvisory: latencySensitive,
          forceManualReviewReason: forceManualReviewReason ?? undefined,
          rowDeadlineAtMs,
          evaluationMode,
          onLlmQueueWaitStart: async () => {
            await updateEvaluationProgress(job, startedAtMs, {
              stage: 'waiting_for_chat_slot',
              translationId,
              completed: 0,
              total: evaluableOptions.length,
              message: 'Waiting for chat provider slot',
              expectedTimeoutMs: llmTimeouts.batch,
              rowTimeoutMs: evaluationMode === 'quality' ? undefined : rowTimeoutMs ?? undefined,
              sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
              runCircuitKey: runCircuitKey ?? undefined,
              runCircuitSummary: sourceCircuitBreaker.snapshot(),
              evaluationMode,
            });
          },
          onLlmBatchStart: async () => {
            await updateEvaluationProgress(job, startedAtMs, {
              stage: 'evaluating_options_batch',
              translationId,
              completed: 0,
              total: evaluableOptions.length,
              message: `Evaluating ${evaluableOptions.length} options in one AI pass`,
              expectedTimeoutMs: llmTimeouts.batch,
              rowTimeoutMs: evaluationMode === 'quality' ? undefined : rowTimeoutMs ?? undefined,
              sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
              runCircuitKey: runCircuitKey ?? undefined,
              runCircuitSummary: sourceCircuitBreaker.snapshot(),
              evaluationMode,
            });
          },
        });
        const runCircuitSummary = await persistRunCircuitSnapshot(runCircuitKey, sourceCircuitBreaker);
        const timing = summarizeEvaluationTiming(batchResults);
        const rowTiming = summarizeRowTiming({
          translationId,
          rowStartedAtMs,
          results: batchResults,
          evaluationMode,
          sourceCircuitSummary: runCircuitSummary,
          fallbackReason: forceManualReviewReason,
          runCircuitKey,
        });
        rowTimingReports?.push(rowTiming);

        for (const [index, optionResult] of batchResults.entries()) {
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          const result = optionResult.result;
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'recording_scores',
            translationId,
            completed: index,
            total: batchResults.length,
            optionKey: optionResult.optionKey,
            message: `Recording score ${index + 1} of ${batchResults.length}`,
          });
          const scored = await recordWorkspaceOptionEvaluationScore({
            translationId,
            optionKey: optionResult.optionKey,
            suggestedText: optionResult.suggestedText,
            scoreStatus: result.scoreStatus,
            score: result.score,
            scorePercent: result.scorePercent,
            absoluteScore: result.absoluteScore,
            relativeRank: result.relativeRank,
            qualityVerdict: result.qualityVerdict,
            reasoning: result.reasoning,
            rubric: result.rubric,
            riskFlags: result.riskFlags,
            groundingWarnings: result.groundingWarnings,
            languageStatus: result.languageStatus,
            formatStatus: result.formatStatus,
            autoApproveEligible: result.autoApproveEligible,
            autoApproveBlockedReason: result.autoApproveBlockedReason,
            evaluationVersion: result.evaluationVersion,
            promptHash: result.promptHash,
            modelName: result.modelName,
            contextPackHash: result.contextPackHash,
            evaluatedAt: result.evaluatedAt,
            ragTrustLevel: result.ragTrustLevel,
            ragEvidenceSummary: result.ragEvidenceSummary,
            evidenceWarnings: result.evidenceWarnings,
            qualityWarnings: result.qualityWarnings,
            operationalWarnings: result.operationalWarnings,
            rerankUsed: result.rerankUsed,
            retrievalVersion: result.retrievalVersion,
            contextCompleteness: result.contextCompleteness,
            contextProfile: result.contextProfile,
            contextBuildMs: result.contextBuildMs,
            ragOnlyMs: result.ragOnlyMs,
            ollamaQueueWaitMs: result.ollamaQueueWaitMs,
            llmEvalMs: result.llmEvalMs,
            parseMs: result.parseMs,
            retryMs: result.retryMs,
            finalizeMs: result.finalizeMs,
            totalMs: result.totalMs,
            deterministicOnly: result.deterministicOnly,
            evaluatedByLlmOptionKeys: result.evaluatedByLlmOptionKeys,
            llmAttemptCount: result.llmAttemptCount,
            llmScoredOptionCount: result.llmScoredOptionCount,
            deterministicScoredOptionCount: result.deterministicScoredOptionCount,
            missingLlmOptionCount: result.missingLlmOptionCount,
            llmFallbackReason: result.llmFallbackReason,
            notScoredReasonCategory: result.notScoredReasonCategory,
            evaluationMode: result.evaluationMode,
            evaluationJobId: jobId || null,
            evaluationJobName: typeof job.name === 'string' ? job.name : null,
            evaluationJobCreatedAt: typeof job.timestamp === 'number' ? new Date(job.timestamp).toISOString() : null,
            evaluationRunCircuitKey: runCircuitKey,
            thinkingEnabled: result.thinkingEnabled,
            deepEvaluateReason: result.deepEvaluateReason,
            pronounAdvisoryUsed: result.pronounAdvisoryUsed,
            retrySkipped: result.retrySkipped,
            qualityFallbackReason: result.qualityFallbackReason,
            sourceCacheStats: result.sourceCacheStats,
            evaluatedBy: 'system',
          });
          evaluated.push({
            optionKey: scored.optionKey,
            scoreStatus: scored.scoreStatus,
            isNotScored: scored.isNotScored,
            notScoredReason: scored.notScoredReason,
            score: scored.score,
            scorePercent: scored.scorePercent,
            absoluteScore: scored.absoluteScore,
            qualityVerdict: scored.qualityVerdict,
          });
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'recording_scores',
            translationId,
            completed: index + 1,
            total: batchResults.length,
            optionKey: optionResult.optionKey,
            message: `Recorded score ${index + 1} of ${batchResults.length}`,
            ...timing,
            rowTimingReports,
            evaluationMode,
          });
        }

        console.log(
          `[Worker] Job ${job.id}: completed option evaluation for translation ${translationId} in ${Date.now() - startedAtMs}ms.`
        );
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'finalizing',
          translationId,
          completed: evaluated.length,
          total: evaluableOptions.length,
          message: autoApprove
            ? 'Finalizing recommendation and approval checks'
            : 'Finalizing recommendation',
          ...timing,
          evaluationMode,
        });
        const finalizeStartedAt = Date.now();
        const finalization = await finalizeWorkspaceOptionEvaluations({
          translationId,
          evaluatedBy: 'system',
          autoApprove,
          forceApprove,
        });
        const finalizeMs = Date.now() - finalizeStartedAt;
        const approvalResult: EvaluationApprovalResult = {
          translationId,
          recommendedOptionKey: finalization.recommendedOptionKey,
          autoApprovedOptionKey: finalization.autoApprovedOptionKey,
          approvalStatus: finalization.approvalStatus,
          blockedReason: finalization.blockedReason,
          timing: rowTiming,
        };
        approvalResults?.push(approvalResult);
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'finalizing',
          translationId,
          completed: evaluated.length,
          total: evaluableOptions.length,
          message: finalization.autoApprovedOptionKey
            ? `Approved ${finalization.autoApprovedOptionKey}`
            : finalization.blockedReason ?? 'Finalized recommendation',
          approvalResults,
          approvalSummary: approvalResults ? summarizeApprovalResults(approvalResults) : summarizeApprovalResults([approvalResult]),
          sourceCircuitSummary: runCircuitSummary,
          runCircuitKey: runCircuitKey ?? undefined,
          runCircuitSummary,
          ...timing,
          rowTimingReports,
          evaluationMode,
          finalizeMs,
          totalMs: Date.now() - startedAtMs,
        });
        if (clearCancellationOnFinish) {
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        }
        return {
          translationId,
          evaluatedOptions: evaluated.length,
          scores: evaluated,
          recommendedOptionKey: finalization.recommendedOptionKey,
          autoApprovedOptionKey: finalization.autoApprovedOptionKey,
          approvalStatus: finalization.approvalStatus,
          blockedReason: finalization.blockedReason,
          closeTie: finalization.closeTie,
          sourceCircuitSummary: runCircuitSummary,
          runCircuitKey,
          runCircuitSummary,
          rowTiming,
          rowTimingReports,
          ...timing,
          finalizeMs,
          totalMs: Date.now() - startedAtMs,
        };
      }

      if (!translation || translation.candidates.length === 0) {
        console.log(`[Worker] Job ${job.id}: no options or legacy candidates found for translation ${translationId}. Skipping.`);
        const approvalResult: EvaluationApprovalResult = {
          translationId,
          recommendedOptionKey: null,
          autoApprovedOptionKey: null,
          approvalStatus: 'skipped',
          blockedReason: 'No candidates to evaluate',
        };
        const rowTiming = summarizeRowTiming({
          translationId,
          rowStartedAtMs,
          results: [],
          evaluationMode,
          sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
          fallbackReason: approvalResult.blockedReason,
          runCircuitKey,
        });
        approvalResult.timing = rowTiming;
        approvalResults?.push(approvalResult);
        rowTimingReports?.push(rowTiming);
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'skipped',
          translationId,
          completed: 1,
          total: 1,
          message: 'No candidates to evaluate',
          approvalResults,
          approvalSummary: approvalResults ? summarizeApprovalResults(approvalResults) : summarizeApprovalResults([approvalResult]),
          sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
          runCircuitKey: runCircuitKey ?? undefined,
          runCircuitSummary: sourceCircuitBreaker.snapshot(),
          rowTimingReports,
          evaluationMode,
        });
        if (clearCancellationOnFinish) {
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        }
        return { skipped: true, reason: 'No candidates to evaluate', rowTimingReports, ...approvalResult };
      }

      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'saving_context',
        translationId,
        completed: 0,
        total: 3,
        message: 'Saving translation context',
      });
      await saveTranslationContext(translation.instanceId, translation.englishText, {
        translationId: translation.id,
        fileId: translation.fileId,
      });

      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'evaluating_candidates',
        translationId,
        completed: 1,
        total: 3,
        message: 'Scoring legacy candidates',
      });
      const evaluation = await evaluateTranslationCandidates(translation);
      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      let updateResult;
      let fallbackGenerated = false;

      if (evaluation.bestScore < env.AI_CONFIDENCE_THRESHOLD) {
        try {
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'generating_fallback',
            translationId,
            completed: 2,
            total: 3,
            message: 'Generating fallback translation',
          });
          const generatedText = await generateFallbackTranslation(translation, {
            onLlmQueueWaitStart: async () => {
              await updateEvaluationProgress(job, startedAtMs, {
                stage: 'waiting_for_chat_slot',
                translationId,
                completed: 2,
                total: 3,
                message: 'Waiting for chat provider slot before fallback generation',
              });
            },
            onLlmStart: async () => {
              await updateEvaluationProgress(job, startedAtMs, {
                stage: 'generating_fallback',
                translationId,
                completed: 2,
                total: 3,
                message: 'Generating fallback translation',
              });
            },
          });
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          updateResult = await applyGeneratedFallbackResult(translation.id, {
            generatedText,
            bestScore: evaluation.bestScore,
            bestReasoning: evaluation.bestReasoning,
            candidateScores: evaluation.candidateScores,
          });
          fallbackGenerated = true;
        } catch (fallbackError) {
          if (isJobCancellationError(fallbackError)) {
            throw fallbackError;
          }

          console.warn(
            `[Worker] Fallback generation failed for translation ${translationId}. Using evaluated candidate instead.`,
            fallbackError
          );
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'applying_candidate_result',
            translationId,
            completed: 2,
            total: 3,
            message: 'Applying best candidate after fallback failed',
          });
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          updateResult = await applyCandidateEvaluationResult(translation.id, evaluation);
        }
      } else {
        await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'applying_candidate_result',
          translationId,
          completed: 2,
          total: 3,
          message: 'Applying best candidate',
        });
        updateResult = await applyCandidateEvaluationResult(translation.id, evaluation);
      }

      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'completed',
        translationId,
        completed: 3,
        total: 3,
        message: 'Evaluation complete',
      });
      console.log(`[Worker] Job ${job.id}: finished translation ${translationId} in ${Date.now() - startedAtMs}ms.`);
      if (clearCancellationOnFinish) {
        await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
      }
      return {
        translationId,
        winningCandidateIndex: evaluation.winningCandidateIndex,
        bestScore: evaluation.bestScore,
        finalStatus: updateResult.status,
        fallbackGenerated,
      };
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'Unknown evaluation failure while scoring translation candidates.';
      if (isJobCancellationError(error)) {
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'stopped',
          translationId,
          completed: 0,
          total: 1,
          message: reason,
        });
        job.discard();
        if (clearCancellationOnFinish) {
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        }
        throw error;
      }

      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'failed',
        translationId,
        completed: 0,
        total: 1,
        message: reason,
      });
      await markCandidateEvaluationFailure(optionTranslation.id, reason);
      throw error;
    }
}

export const evaluationWorker = new Worker<EvaluationJobData>(
  EVALUATION_QUEUE_NAME,
  async (job: Job<EvaluationJobData>) => {
    const startedAtMs = Date.now();
    const jobId = String(job.id ?? '');
    const translationIds = Array.isArray(job.data.translationIds)
      ? [...new Set(job.data.translationIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))]
      : typeof job.data.translationId === 'number'
        ? [job.data.translationId]
        : [];

    if (translationIds.length === 0) {
      throw new Error('Evaluation job did not include any translation IDs.');
    }

    const autoApprove = job.data.autoApprove ?? true;
    const forceApprove = job.data.forceApprove === true;
    const evaluationMode = normalizeEvaluationMode(job.data.evaluationMode, getDefaultEvaluationMode());
    const rowTimeoutMs = getEffectiveRowTimeoutMs(job.data.rowTimeoutMs, evaluationMode);
    const maxLlmOptions = asPositiveMaxLlmOptions(job.data.maxLlmOptions);
    const runCircuitKey = normalizeRunCircuitKey(job.data.runCircuitKey);

    return withEvaluationModeSlot(evaluationMode, async () => {
      const initialRunCircuitSnapshot = await loadRunCircuitSnapshot(runCircuitKey);

      if (translationIds.length === 1) {
        const sourceCircuitBreaker = createEvaluationRagSourceCircuitBreaker(initialRunCircuitSnapshot);
        const approvalResults: EvaluationApprovalResult[] = [];
        const rowTimingReports: EvaluationRowTimingReport[] = [];
        return processSingleEvaluation(job, translationIds[0], {
          autoApprove,
          forceApprove,
          jobId,
          startedAtMs,
          clearCancellationOnFinish: true,
          sourceCircuitBreaker,
          runCircuitKey,
          rowTimeoutMs,
          evaluationMode,
          maxLlmOptions,
          approvalResults,
          rowTimingReports,
        });
      }

      const results = [];
      const failedIds: Array<{ translationId: number; reason: string }> = [];
      const approvalResults: EvaluationApprovalResult[] = [];
      const rowTimingReports: EvaluationRowTimingReport[] = [];
      const sourceCircuitBreaker = createEvaluationRagSourceCircuitBreaker(initialRunCircuitSnapshot);
      let completed = 0;

      for (const translationId of translationIds) {
      let stoppedReason: string | null = null;
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'evaluating_translation_chunk',
        translationId,
        completed,
        total: translationIds.length,
        message: `Evaluating translation ${completed + 1} of ${translationIds.length}`,
        approvalResults,
        approvalSummary: summarizeApprovalResults(approvalResults),
        sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
        runCircuitKey: runCircuitKey ?? undefined,
        runCircuitSummary: sourceCircuitBreaker.snapshot(),
        rowTimingReports,
        evaluationMode,
      });

      try {
        const result = await processSingleEvaluation(job, translationId, {
          autoApprove,
          forceApprove,
          jobId,
          startedAtMs,
          clearCancellationOnFinish: false,
          sourceCircuitBreaker,
          runCircuitKey,
          rowTimeoutMs,
          evaluationMode,
          maxLlmOptions,
          approvalResults,
          rowTimingReports,
        });
        results.push(result);
      } catch (error) {
        if (isJobCancellationError(error)) {
          stoppedReason = error instanceof Error ? error.message : 'Evaluation chunk stopped';
          job.discard();
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
          throw error;
        }

        const reason = error instanceof Error ? error.message : 'Unknown evaluation failure';
        failedIds.push({ translationId, reason });
        approvalResults.push({
          translationId,
          recommendedOptionKey: null,
          autoApprovedOptionKey: null,
          approvalStatus: 'skipped',
          blockedReason: reason,
        });
        rowTimingReports.push({
          translationId,
          durationMs: 0,
          fallbackReason: reason,
          evaluationMode,
          runCircuitKey: runCircuitKey ?? undefined,
          timedOutSources: [],
          skippedOptionalSources: [],
        });
        console.warn(`[Worker] Job ${job.id}: translation ${translationId} failed inside chunk; continuing.`, error);
      } finally {
        completed += 1;
        if (stoppedReason) {
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'stopped',
            translationId,
            completed,
            total: translationIds.length,
            message: `Stopped after ${completed}/${translationIds.length} rows. ${stoppedReason}`,
            approvalResults,
            approvalSummary: summarizeApprovalResults(approvalResults),
            sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
            runCircuitKey: runCircuitKey ?? undefined,
            runCircuitSummary: sourceCircuitBreaker.snapshot(),
            rowTimingReports,
            evaluationMode,
          });
        } else {
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'evaluating_translation_chunk',
            translationId,
            completed,
            total: translationIds.length,
            message: `Completed ${completed} of ${translationIds.length} translations`,
            approvalResults,
            approvalSummary: summarizeApprovalResults(approvalResults),
            sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
            runCircuitKey: runCircuitKey ?? undefined,
            runCircuitSummary: sourceCircuitBreaker.snapshot(),
            rowTimingReports,
            evaluationMode,
          });
        }
      }
    }

      const approvalSummary = summarizeApprovalResults(approvalResults);

      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'completed',
        translationId: translationIds.at(-1) ?? translationIds[0],
        completed,
        total: translationIds.length,
        message: `Evaluation chunk complete: approved ${approvalSummary.approved}, blocked ${approvalSummary.blocked}, skipped ${approvalSummary.skipped}, failed ${failedIds.length}`,
        approvalResults,
        approvalSummary,
        sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
        runCircuitKey: runCircuitKey ?? undefined,
        runCircuitSummary: sourceCircuitBreaker.snapshot(),
        rowTimingReports,
        evaluationMode,
      });
      await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);

      return {
        translationIds,
        evaluatedCount: completed - failedIds.length,
        failedCount: failedIds.length,
        failedIds,
        approvedCount: approvalSummary.approved,
        blockedCount: approvalSummary.blocked,
        skippedCount: approvalSummary.skipped,
        approvalResults,
        sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
        runCircuitKey,
        runCircuitSummary: sourceCircuitBreaker.snapshot(),
        rowTimingReports,
        evaluationMode,
        results,
      };
    });
  },
  {
    connection: getRedisConnection(),
    concurrency: evaluationWorkerConcurrency,
  }
);

evaluationWorker.on('completed', (job) => {
  console.log(`[Worker] Job ${job.id} completed successfully.`);
});

evaluationWorker.on('progress', (job, progress) => {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
    console.log(`[Worker] Job ${job.id} progress:`, progress);
    return;
  }

  const record = progress as Partial<EvaluationProgress>;
  const completed = Number(record.completed);
  const total = Number(record.total);
  const progressText =
    Number.isFinite(completed) && Number.isFinite(total) && total > 0 ? `${completed}/${total}` : 'in progress';
  console.log(`[Worker] Job ${job.id} ${record.stage ?? 'progress'}: ${progressText}`);
});

evaluationWorker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed. Reason:`, err.message);
});

console.log(
  `[Worker] Registered evaluation worker on queue: ${EVALUATION_QUEUE_NAME} ` +
  `(Concurrency: ${evaluationWorkerConcurrency}; quality=${qualityEvaluationConcurrency}; ` +
  `deep=${deepEvaluationConcurrency}; fallback=${fallbackEvaluationConcurrency})`
);
