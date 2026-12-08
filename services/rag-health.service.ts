import { hostname } from 'node:os';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  glossary,
  ragEvaluationCases,
  ragEvaluationRuns,
  ragRetrievalTraces,
  semanticTranslationMemory,
  translations,
} from '@/db/schema';
import { AppError, DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import { getEvaluationChatModelName, isDedicatedEvaluationChatModel } from '@/lib/evaluation-model';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { buildEvaluationPromptHash, EVALUATION_VERSION } from '@/lib/evaluation-metadata';
import {
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  DICTIONARY_REFERENCE_WORKER_HEARTBEAT_KEY,
  getRedisConnection,
} from '@/lib/queue';
import {
  getDictionaryReferenceIndexOperationalStatus,
  getDictionaryReferenceIndexStatus,
  getDictionaryReferenceReindexQueueActivity,
  type DictionaryReferenceIndexOperationalStatus,
  type DictionaryReferenceIndexStatus,
} from './dictionary-reference-memory.service';
import { listOpsJobs } from './ops.service';
import {
  createOllamaFetch,
  getConfiguredChatProviderOrder,
  getConfiguredEvaluationChatModelName,
  getNineRouterBaseUrl,
  getNineRouterChatSlotSnapshot,
  getOpenModelBaseUrl,
  getOpenModelChatSlotSnapshot,
  getOllamaChatSlotSnapshot,
  getOllamaRagSlotSnapshot,
  invokeNineRouterChatText,
  invokeOpenModelChatText,
  runWithNineRouterChatSlot,
  runWithOpenModelChatSlot,
  LOCAL_MODEL_NOT_CONFIGURED_MESSAGE,
} from './ollama.service';
import { embedTextWithOllama } from './context.service';
import { getActivePrompts } from './prompt.service';
import { getRagCacheDiagnostics, RAG_RETRIEVAL_VERSION, RAG_RERANK_TIMEOUT_MS } from './rag-retrieval.service';

const OLLAMA_EMBEDDING_WARMUP_ATTEMPTS = 4;
const OLLAMA_EMBEDDING_WARMUP_DELAYS_MS = [900, 1_500, 2_500];
const EVALUATION_HEALTH_JOB_LIMIT = 50;
const RAG_TRACE_DIAGNOSTIC_LIMIT = 200;
const RAG_DIAGNOSTIC_SOURCE_KEYS = [
  'approved_memory',
  'dictionary_vector_lexical',
  'cross_encoder_rerank',
  'game_knowledge',
] as const;

let ollamaEmbeddingHealthCheckPromise: Promise<RagHealthReport['ollama']> | null = null;

type RagDiagnosticSource = (typeof RAG_DIAGNOSTIC_SOURCE_KEYS)[number];
type RagHealthStatus = 'ok' | 'degraded' | 'timeout' | 'skipped_busy' | 'unknown';

type SourceLatencyStats = {
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  timeoutCount: number;
  skippedCount: number;
};

type QueueHealth = {
  active: number;
  waiting: number;
  failed: number;
  completed: number;
};

type RagHealthOptions = {
  strictOllama?: boolean;
};

type WorkspaceAiQueueActivity = {
  active: number;
  waiting: number;
};

function formatOllamaBusyReason(input: {
  queueActivity?: WorkspaceAiQueueActivity;
  localSlots?: ReturnType<typeof getOllamaChatSlotSnapshot>;
}): string | null {
  const queueActive = input.queueActivity?.active ?? 0;
  const queueWaiting = input.queueActivity?.waiting ?? 0;
  const localActive = input.localSlots?.active ?? 0;
  const localWaiting = input.localSlots?.waiting ?? 0;
  if (queueActive > 0 || queueWaiting > 0) {
    return `AI queue busy: ${queueActive} active, ${queueWaiting} queued.`;
  }
  if (localActive > 0 || localWaiting > 0) {
    return `Local Ollama chat slot busy: ${localActive}/${input.localSlots?.maxConcurrent ?? 1} active, ${localWaiting} waiting.`;
  }
  return null;
}

async function isOllamaModelLoaded(input: {
  ollamaFetch: typeof fetch;
  modelName: string;
}): Promise<boolean> {
  const response = await input.ollamaFetch(`${env.OLLAMA_BASE_URL}/api/ps`);
  if (!response.ok) {
    throw new Error(`Ollama ps endpoint returned ${response.status} ${response.statusText}`);
  }
  const data = await response.json() as { models?: Array<{ name?: string; model?: string }> };
  return Array.isArray(data.models)
    ? data.models.some((model) => model.name === input.modelName || model.model === input.modelName)
    : false;
}

export type RagMemoryTrustState = 'bootstrap' | 'trusted';

export type RagMemoryTrustReport = {
  memoryTrustState: RagMemoryTrustState;
  memoryTrustReasons: string[];
  recommendedNextActions: string[];
};

export type DictionaryWorkerHeartbeatPayload = {
  workerId: string;
  queueName: string;
  runtime: 'docker';
  pid: number;
  hostname: string;
  processQueues: string;
  startedAt: string;
  updatedAt: string;
};

export type RagHealthReport = {
  checkedAt: string;
  canQueueDictionaryReindex: boolean;
  blockers: string[];
  warnings: string[];
  trustThresholds: {
    minMemoryRows: number;
    minEvalCases: number;
    minRecallAtSelected: number;
    minApprovedEvidenceCoverage: number;
    maxWarningRate: number;
  };
  memoryTrustState: RagMemoryTrustState;
  memoryTrustReasons: string[];
  recommendedNextActions: string[];
  ollama: {
    ok: boolean;
    baseUrl: string;
    embeddingModel: string;
    expectedEmbeddingDimensions: number;
    observedEmbeddingDimensions: number | null;
    modelExists: boolean;
    embeddingSmokeTest: boolean;
    latencyMs: number | null;
    error: string | null;
    ragSlots: ReturnType<typeof getOllamaRagSlotSnapshot>;
  };
  ollamaChat: {
    ok: boolean;
    status: RagHealthStatus;
    baseUrl: string;
    providerOrder: string[];
    activeProvider: 'ollama' | 'openmodel' | '9router' | null;
    chatModel: string;
    generalChatModel: string;
    evaluationChatModel: string;
    usesDedicatedEvaluationModel: boolean;
    modelExists: boolean;
    chatSmokeTest: boolean;
    latencyMs: number | null;
    skippedReason: string | null;
    error: string | null;
    localChatSlots: ReturnType<typeof getOllamaChatSlotSnapshot>;
    openModel: {
      configured: boolean;
      ok: boolean;
      status: RagHealthStatus;
      baseUrl: string;
      modelName: string;
      chatSmokeTest: boolean;
      latencyMs: number | null;
      error: string | null;
      slots: ReturnType<typeof getOpenModelChatSlotSnapshot>;
    };
    nineRouter: {
      configured: boolean;
      ok: boolean;
      status: RagHealthStatus;
      baseUrl: string;
      modelName: string;
      chatSmokeTest: boolean;
      latencyMs: number | null;
      error: string | null;
      slots: ReturnType<typeof getNineRouterChatSlotSnapshot>;
    };
    loadedModelStatus: 'loaded' | 'not_loaded' | 'unknown';
  };
  dictionaryWorker: {
    ok: boolean;
    heartbeatKey: string;
    lastSeenAt: string | null;
    ageMs: number | null;
    staleAfterMs: number;
    payload: DictionaryWorkerHeartbeatPayload | null;
    error: string | null;
  };
  dictionaryIndex: DictionaryReferenceIndexStatus;
  dictionaryIndexRuns: DictionaryReferenceIndexOperationalStatus;
  failureSummary: DictionaryReferenceIndexOperationalStatus['failureSummary'];
  dictionaryQueue: {
    queueName: string;
    queueHealth: QueueHealth;
    latestJobs: Awaited<ReturnType<typeof listOpsJobs>>['jobs'];
  };
  semanticMemory: {
    semanticMemoryRows: number;
    approvedTranslations: number;
    missingApprovedMemory: number;
    queueHealth: QueueHealth;
  };
  semanticBackfill: {
    recommended: boolean;
    missingApprovedMemory: number;
    suggestedLimit: number;
  };
  glossary: {
    totalEntries: number;
    lockedEntries: number;
    excludedEntries: number;
    recentExcludedTerms: string[];
  };
  scoreFreshness: {
    evaluationVersion: string;
    promptHash: string | null;
    modelName: string;
    translationsWithScores: number;
    candidateScores: number;
    staleCandidateScores: number;
    staleTranslationsEstimate: number;
  };
  ragQuality: {
    retrievalVersion: string;
    rerank: {
      enabled: boolean;
      strategy: string;
      timeoutMs: number;
      modelName: string;
    };
    traces: {
      total: number;
      latestAt: string | null;
      warningTraces: number;
      rerankUsed: number;
      rerankFallbacks: number;
      averageLatencyMs: number | null;
    };
    evaluationCases: {
      total: number;
      latestUpdatedAt: string | null;
    };
    latestMetrics: {
      runId: number;
      createdAt: string;
      retrievalVersion: string;
      evaluatedCases: number;
      metrics: Record<string, unknown>;
    } | null;
  };
  evaluationDiagnostics: {
    recentJobCount: number;
    queueHealth: QueueHealth;
    localChatSlots: ReturnType<typeof getOllamaChatSlotSnapshot>;
    evaluationQueue: WorkspaceAiQueueActivity;
    timeoutCounts: Record<string, number>;
    timeoutSourceLeader: { source: string; count: number } | null;
    openCircuitCounts: Record<string, number>;
    fallbackRows: number;
    rowTimeoutRows: number;
    qualityFallbackRows: number;
    latencyFallbackRows: number;
    approvedMemorySkippedRows: number;
    sourceLatency: Record<RagDiagnosticSource, SourceLatencyStats>;
    slowestRows: Array<{
      translationId: number;
      jobId: string;
      status: string;
      durationMs: number;
      evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
      thinkingEnabled?: boolean;
      fallbackReason: string | null;
      qualityFallbackReason?: string | null;
      timedOutSources: string[];
      skippedOptionalSources: string[];
    }>;
  };
  cacheDiagnostics: ReturnType<typeof getRagCacheDiagnostics>;
  retrievalTraceDiagnostics: {
    traceCount: number;
    latestAt: string | null;
    timeoutCounts: Record<string, number>;
    skippedCounts: Record<string, number>;
    sourceLatency: Record<RagDiagnosticSource, SourceLatencyStats>;
    rerankFallbacks: number;
  };
  recommendations: string[];
};

export type RagOllamaWarmupResult = {
  warmedAt: string;
  baseUrl: string;
  chat: {
    ok: boolean;
    status: RagHealthStatus;
    chatModel: string;
    generalChatModel: string;
    evaluationChatModel: string;
    usesDedicatedEvaluationModel: boolean;
    modelExists: boolean;
    latencyMs: number | null;
    error: string | null;
  };
  embed: {
    ok: boolean;
    embeddingModel: string;
    modelExists: boolean;
    observedEmbeddingDimensions: number | null;
    latencyMs: number | null;
    error: string | null;
  };
};

export async function writeDictionaryReferenceWorkerHeartbeat(): Promise<void> {
  if (process.env.RUNNING_IN_DOCKER !== '1') {
    return;
  }

  const now = new Date();
  const redis = getRedisConnection();
  const payload: DictionaryWorkerHeartbeatPayload = {
    workerId: process.env.HOSTNAME || `${hostname()}-${process.pid}`,
    queueName: DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
    runtime: 'docker',
    pid: process.pid,
    hostname: hostname(),
    processQueues: process.env.PROCESS_QUEUES || 'all',
    startedAt: process.env.DICTIONARY_REFERENCE_WORKER_STARTED_AT || now.toISOString(),
    updatedAt: now.toISOString(),
  };

  process.env.DICTIONARY_REFERENCE_WORKER_STARTED_AT = payload.startedAt;
  await redis.set(
    DICTIONARY_REFERENCE_WORKER_HEARTBEAT_KEY,
    JSON.stringify(payload),
    'PX',
    env.DICTIONARY_REFERENCE_WORKER_HEARTBEAT_TTL_MS
  );
}

export function startDictionaryReferenceWorkerHeartbeat(): NodeJS.Timeout | null {
  if (process.env.RUNNING_IN_DOCKER !== '1') {
    return null;
  }

  void writeDictionaryReferenceWorkerHeartbeat().catch((error) => {
    console.warn('[DictionaryReferenceWorker] Failed to write initial heartbeat.', error);
  });

  const interval = setInterval(() => {
    void writeDictionaryReferenceWorkerHeartbeat().catch((error) => {
      console.warn('[DictionaryReferenceWorker] Failed to write heartbeat.', error);
    });
  }, env.DICTIONARY_REFERENCE_WORKER_HEARTBEAT_INTERVAL_MS);

  interval.unref?.();
  return interval;
}

export async function getRagHealthReport(options: RagHealthOptions = {}): Promise<RagHealthReport> {
  try {
    const checkedAt = new Date().toISOString();
    const workspaceAiQueueActivity = await getWorkspaceAiQueueActivity();
    const workspaceAiQueueBusy =
      workspaceAiQueueActivity.active > 0 || workspaceAiQueueActivity.waiting > 0;
    const skipOllamaSmokeTest =
      !options.strictOllama &&
      env.OLLAMA_BUSY_HEALTH_MODE === 'warn' &&
      workspaceAiQueueBusy;

    const [
      ollama,
      dictionaryWorker,
      dictionaryIndex,
      dictionaryIndexRuns,
      dictionaryQueueActivity,
      dictionaryQueue,
      semanticMemory,
      glossaryStatus,
      scoreFreshness,
      ragQuality,
      evaluationDiagnostics,
      cacheDiagnostics,
      retrievalTraceDiagnostics,
      ollamaChat,
    ] = await Promise.all([
      checkOllamaEmbeddingModel({ skipSmokeTest: skipOllamaSmokeTest }),
      readDictionaryWorkerHeartbeat(),
      getDictionaryReferenceIndexStatus(),
      getDictionaryReferenceIndexOperationalStatus(),
      getDictionaryReferenceReindexQueueActivity(),
      listOpsJobs({ kind: 'dictionary_reference_index', limit: 10 }),
      getSemanticMemoryHealth(),
      getGlossaryHealth(),
      getScoreFreshnessHealth(),
      getRagQualityHealth(),
      getEvaluationLatencyDiagnostics(),
      getRagCacheDiagnostics(),
      getRetrievalTraceDiagnostics(),
      checkOllamaChatModel({ skipSmokeTest: skipOllamaSmokeTest, queueActivity: workspaceAiQueueActivity }),
    ]);

    const blockers: string[] = [];
    const warnings: string[] = [];

    if (!ollama.ok) {
      blockers.push(`Ollama embedding model is not ready: ${ollama.error ?? 'unknown error'}`);
    }

    if (skipOllamaSmokeTest) {
      warnings.push(
        `Ollama busy due to AI Tasks: ${workspaceAiQueueActivity.active} active, ${workspaceAiQueueActivity.waiting} queued. Skipped the UI embedding smoke test; strict reindex preflight still checks embeddings.`
      );
    }

    if (!dictionaryWorker.ok) {
      blockers.push(dictionaryWorker.error ?? 'Docker dictionary worker heartbeat is missing or stale.');
    }

    if (dictionaryQueueActivity.blockingActiveJobs > 0 || dictionaryQueueActivity.blockingQueuedJobs > 0) {
      blockers.push(
        `Dictionary reference queue is busy: ${dictionaryQueueActivity.blockingActiveJobs} active, ${dictionaryQueueActivity.blockingQueuedJobs} waiting.`
      );
    }

    if (dictionaryQueueActivity.staleStopRequestedActiveJobs > 0) {
      warnings.push(
        `${dictionaryQueueActivity.staleStopRequestedActiveJobs} stop-requested dictionary reindex job(s) are still listed active in BullMQ, but no durable run is active. Resume/Reindex can continue while the stale job record clears.`
      );
    }

    if (dictionaryIndex.dictionaryRows > 0 && dictionaryIndex.indexedSources === 0) {
      warnings.push('Dictionary vector coverage is 0%; generation/evaluation will use exact references only.');
    }

    if (dictionaryIndex.staleSources > 0) {
      warnings.push(
        `${dictionaryIndex.staleSources} dictionary embedding source(s) were created with an older sanitizer/input version.`
      );
    }

    if (semanticMemory.approvedTranslations > 0 && semanticMemory.semanticMemoryRows === 0) {
      warnings.push('Approved translations exist, but approved semantic memory is empty.');
    }

    if (scoreFreshness.staleCandidateScores > 0) {
      warnings.push(
        `${scoreFreshness.staleCandidateScores} candidate score(s) are stale after prompt/model/evaluator changes.`
      );
    }

    if (dictionaryIndexRuns.currentRun?.status === 'paused') {
      warnings.push(dictionaryIndexRuns.currentRun.stoppedReason ?? 'Dictionary reference reindex is paused.');
    }

    if (dictionaryIndexRuns.currentRun?.status === 'stopping') {
      warnings.push('Dictionary reference reindex stop was requested and is waiting for the active worker checkpoint.');
    }

    if (glossaryStatus.totalEntries === 0) {
      warnings.push('Glossary is empty; seed recommended Sims terms before large AI evaluation runs.');
    }

    if (ragQuality.evaluationCases.total === 0) {
      warnings.push('RAG evaluation cases are empty; run a bounded RAG quality check to seed approved examples.');
    }

    if (ragQuality.traces.total === 0) {
      warnings.push('No RAG retrieval traces recorded yet; Generate/Evaluate will record traces after the new retrieval path runs.');
    }

    const memoryTrust = buildRagMemoryTrustReport(semanticMemory, ragQuality);
    if (memoryTrust.memoryTrustState === 'bootstrap') {
      warnings.push(
        `RAG memory trust is bootstrap: ${memoryTrust.memoryTrustReasons[0] ?? 'quality evidence is not trusted yet.'}`
      );
    }

    const recommendations = buildRecommendations({
      blockers,
      warnings,
      dictionaryIndex,
      dictionaryIndexRuns,
      semanticMemory,
      glossary: glossaryStatus,
      scoreFreshness,
      ragQuality,
      memoryTrust,
    });

    return {
      checkedAt,
      canQueueDictionaryReindex: blockers.length === 0,
      blockers,
      warnings,
      trustThresholds: {
        minMemoryRows: env.RAG_TRUST_MIN_MEMORY_ROWS,
        minEvalCases: env.RAG_TRUST_MIN_EVAL_CASES,
        minRecallAtSelected: env.RAG_TRUST_MIN_RECALL_AT_SELECTED,
        minApprovedEvidenceCoverage: env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE,
        maxWarningRate: env.RAG_TRUST_MAX_WARNING_RATE,
      },
      memoryTrustState: memoryTrust.memoryTrustState,
      memoryTrustReasons: memoryTrust.memoryTrustReasons,
      recommendedNextActions: memoryTrust.recommendedNextActions,
      ollama,
      ollamaChat,
      dictionaryWorker,
      dictionaryIndex,
      dictionaryIndexRuns,
      failureSummary: dictionaryIndexRuns.failureSummary,
      dictionaryQueue: {
        queueName: DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
        queueHealth: dictionaryQueue.queueHealth,
        latestJobs: dictionaryQueue.jobs,
      },
      semanticMemory,
      semanticBackfill: {
        recommended: semanticMemory.missingApprovedMemory > 0,
        missingApprovedMemory: semanticMemory.missingApprovedMemory,
        suggestedLimit: Math.min(Math.max(semanticMemory.missingApprovedMemory, 1), 500),
      },
      glossary: glossaryStatus,
      scoreFreshness,
      ragQuality,
      evaluationDiagnostics,
      cacheDiagnostics,
      retrievalTraceDiagnostics,
      recommendations,
    };
  } catch (error) {
    throw new DatabaseError('Failed to build RAG health report', error);
  }
}

async function getRagQualityHealth(): Promise<RagHealthReport['ragQuality']> {
  const [traceRows, caseRows, latestRuns] = await Promise.all([
    db.execute<{
      total: number;
      latest_at: string | null;
      warning_traces: number;
      rerank_used: number;
      rerank_fallbacks: number;
      average_latency_ms: number | null;
    }>(sql`
      select
        count(*)::int as total,
        max(created_at)::text as latest_at,
        count(*) filter (where jsonb_array_length(warnings) > 0)::int as warning_traces,
        count(*) filter (where coalesce((rerank_result ->> 'used')::boolean, false))::int as rerank_used,
        count(*) filter (where warnings ? 'llm_rerank_fallback')::int as rerank_fallbacks,
        round(avg(latency_ms))::int as average_latency_ms
      from ${ragRetrievalTraces}
      where retrieval_version = ${RAG_RETRIEVAL_VERSION}
    `),
    db.execute<{
      total: number;
      latest_updated_at: string | null;
    }>(sql`
      select
        count(*)::int as total,
        max(updated_at)::text as latest_updated_at
      from ${ragEvaluationCases}
    `),
    db
      .select()
      .from(ragEvaluationRuns)
      .where(eq(ragEvaluationRuns.retrievalVersion, RAG_RETRIEVAL_VERSION))
      .orderBy(desc(ragEvaluationRuns.createdAt), desc(ragEvaluationRuns.id))
      .limit(1),
  ]);

  const traceRow = traceRows[0];
  const caseRow = caseRows[0];
  const latestRun = latestRuns[0];

  return {
    retrievalVersion: RAG_RETRIEVAL_VERSION,
    rerank: {
      enabled: Boolean(env.OLLAMA_RERANK_MODEL?.trim()),
      strategy: 'hybrid_fusion_with_local_llm_fallback',
      timeoutMs: RAG_RERANK_TIMEOUT_MS,
      modelName: env.OLLAMA_RERANK_MODEL,
    },
    traces: {
      total: Number(traceRow?.total ?? 0),
      latestAt: traceRow?.latest_at ?? null,
      warningTraces: Number(traceRow?.warning_traces ?? 0),
      rerankUsed: Number(traceRow?.rerank_used ?? 0),
      rerankFallbacks: Number(traceRow?.rerank_fallbacks ?? 0),
      averageLatencyMs: traceRow?.average_latency_ms === null || traceRow?.average_latency_ms === undefined
        ? null
        : Number(traceRow.average_latency_ms),
    },
    evaluationCases: {
      total: Number(caseRow?.total ?? 0),
      latestUpdatedAt: caseRow?.latest_updated_at ?? null,
    },
    latestMetrics: latestRun
      ? {
          runId: latestRun.id,
          createdAt: latestRun.createdAt.toISOString(),
          retrievalVersion: latestRun.retrievalVersion,
          evaluatedCases: latestRun.evaluatedCases,
          metrics: latestRun.metrics,
        }
      : null,
  };
}

type SourceLatencyAccumulator = {
  values: number[];
  timeoutCount: number;
  skippedCount: number;
};

type RowTimingReport = {
  translationId: number;
  durationMs: number;
  evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
  thinkingEnabled?: boolean;
  fallbackReason: string | null;
  qualityFallbackReason?: string | null;
  timedOutSources: string[];
  skippedOptionalSources: string[];
  approvedMemoryMs: number | null;
  dictionaryVectorMs: number | null;
  rerankMs: number | null;
  gameKnowledgeMs: number | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
}

function createSourceLatencyAccumulators(): Record<RagDiagnosticSource, SourceLatencyAccumulator> {
  return {
    approved_memory: { values: [], timeoutCount: 0, skippedCount: 0 },
    dictionary_vector_lexical: { values: [], timeoutCount: 0, skippedCount: 0 },
    cross_encoder_rerank: { values: [], timeoutCount: 0, skippedCount: 0 },
    game_knowledge: { values: [], timeoutCount: 0, skippedCount: 0 },
  };
}

function percentile(values: number[], percentileValue: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(percentileValue * sorted.length) - 1));
  return sorted[index] ?? null;
}

function summarizeSourceLatency(
  accumulators: Record<RagDiagnosticSource, SourceLatencyAccumulator>
): Record<RagDiagnosticSource, SourceLatencyStats> {
  return Object.fromEntries(
    RAG_DIAGNOSTIC_SOURCE_KEYS.map((source) => {
      const accumulator = accumulators[source];
      const maxMs = accumulator.values.length > 0 ? Math.max(...accumulator.values) : null;
      return [
        source,
        {
          samples: accumulator.values.length,
          p50Ms: percentile(accumulator.values, 0.5),
          p95Ms: percentile(accumulator.values, 0.95),
          maxMs,
          timeoutCount: accumulator.timeoutCount,
          skippedCount: accumulator.skippedCount,
        },
      ];
    })
  ) as Record<RagDiagnosticSource, SourceLatencyStats>;
}

function incrementRecord(record: Record<string, number>, key: string, amount = 1): void {
  if (!key) return;
  record[key] = (record[key] ?? 0) + amount;
}

function parseRagSourceFromWarning(warning: string): string | null {
  const match = warning.match(/^source_(?:timeout|failed|circuit_open):([^:]+)/);
  return match?.[1] ?? null;
}

function readCircuitSummary(value: unknown): {
  timeoutCounts: Record<string, number>;
  openSources: string[];
} | null {
  const record = asRecord(value);
  const summary = asRecord(record?.runCircuitSummary ?? record?.sourceCircuitSummary ?? value);
  if (!summary) return null;

  const timeoutCountsRaw = asRecord(summary.timeoutCounts);
  const timeoutCounts = timeoutCountsRaw
    ? Object.fromEntries(
        Object.entries(timeoutCountsRaw)
          .map(([key, raw]) => [key, Number(raw)] as const)
          .filter(([, parsed]) => Number.isFinite(parsed) && parsed > 0)
      )
    : {};
  const openSources = readStringArray(summary.openSources);

  return Object.keys(timeoutCounts).length > 0 || openSources.length > 0
    ? { timeoutCounts, openSources }
    : null;
}

function normalizeRowTimingReport(value: unknown): RowTimingReport | null {
  const record = asRecord(value);
  if (!record) return null;
  const translationId = readNumber(record.translationId);
  if (translationId === null) return null;

  return {
    translationId,
    durationMs: readNumber(record.durationMs) ?? 0,
    evaluationMode:
      record.evaluationMode === 'quality' || record.evaluationMode === 'balanced' || record.evaluationMode === 'latency' || record.evaluationMode === 'deep'
        ? record.evaluationMode
        : undefined,
    thinkingEnabled: typeof record.thinkingEnabled === 'boolean' ? record.thinkingEnabled : undefined,
    fallbackReason: typeof record.fallbackReason === 'string' && record.fallbackReason.trim()
      ? record.fallbackReason
      : null,
    qualityFallbackReason: typeof record.qualityFallbackReason === 'string' && record.qualityFallbackReason.trim()
      ? record.qualityFallbackReason
      : null,
    timedOutSources: readStringArray(record.timedOutSources),
    skippedOptionalSources: readStringArray(record.skippedOptionalSources),
    approvedMemoryMs: readNumber(record.approvedMemoryMs),
    dictionaryVectorMs: readNumber(record.dictionaryVectorMs),
    rerankMs: readNumber(record.rerankMs),
    gameKnowledgeMs: readNumber(record.gameKnowledgeMs),
  };
}

function readRowTimingReports(value: unknown): RowTimingReport[] {
  const record = asRecord(value);
  if (!record) return [];
  const reports = [
    ...(Array.isArray(record.rowTimingReports) ? record.rowTimingReports : []),
    ...(Array.isArray(record.approvalResults)
      ? record.approvalResults
          .map((item) => asRecord(item))
          .map((item) => item?.timing)
      : []),
  ];
  const byTranslationId = new Map<number, RowTimingReport>();
  for (const report of reports) {
    const normalized = normalizeRowTimingReport(report);
    if (!normalized) continue;
    byTranslationId.set(normalized.translationId, {
      ...byTranslationId.get(normalized.translationId),
      ...normalized,
    });
  }
  return [...byTranslationId.values()];
}

function addLatency(
  accumulators: Record<RagDiagnosticSource, SourceLatencyAccumulator>,
  source: RagDiagnosticSource,
  latencyMs: number | null
): void {
  if (latencyMs === null) return;
  accumulators[source].values.push(latencyMs);
}

function addRowTimingToSourceLatency(
  accumulators: Record<RagDiagnosticSource, SourceLatencyAccumulator>,
  report: RowTimingReport
): void {
  addLatency(accumulators, 'approved_memory', report.approvedMemoryMs);
  addLatency(accumulators, 'dictionary_vector_lexical', report.dictionaryVectorMs);
  addLatency(accumulators, 'cross_encoder_rerank', report.rerankMs);
  addLatency(accumulators, 'game_knowledge', report.gameKnowledgeMs);
  for (const source of report.timedOutSources) {
    if (RAG_DIAGNOSTIC_SOURCE_KEYS.includes(source as RagDiagnosticSource)) {
      accumulators[source as RagDiagnosticSource].timeoutCount += 1;
    }
  }
  for (const source of report.skippedOptionalSources) {
    if (RAG_DIAGNOSTIC_SOURCE_KEYS.includes(source as RagDiagnosticSource)) {
      accumulators[source as RagDiagnosticSource].skippedCount += 1;
    }
  }
}

async function getEvaluationLatencyDiagnostics(): Promise<RagHealthReport['evaluationDiagnostics']> {
  const [evaluationJobs, evaluationQueue] = await Promise.all([
    listOpsJobs({ kind: 'evaluation', limit: EVALUATION_HEALTH_JOB_LIMIT }),
    getWorkspaceAiQueueActivity(),
  ]);
  const localChatSlots = getOllamaChatSlotSnapshot();
  const timeoutCounts: Record<string, number> = {};
  const openCircuitCounts: Record<string, number> = {};
  const sourceLatency = createSourceLatencyAccumulators();
  const slowestRows: RagHealthReport['evaluationDiagnostics']['slowestRows'] = [];
  let fallbackRows = 0;
  let rowTimeoutRows = 0;
  let qualityFallbackRows = 0;
  let latencyFallbackRows = 0;
  let approvedMemorySkippedRows = 0;

  for (const job of evaluationJobs.jobs) {
    const circuit = readCircuitSummary(job.progress);
    if (circuit) {
      for (const [source, countValue] of Object.entries(circuit.timeoutCounts)) {
        incrementRecord(timeoutCounts, source, countValue);
        if (RAG_DIAGNOSTIC_SOURCE_KEYS.includes(source as RagDiagnosticSource)) {
          sourceLatency[source as RagDiagnosticSource].timeoutCount += countValue;
        }
      }
      for (const source of circuit.openSources) {
        incrementRecord(openCircuitCounts, source);
      }
    }

    for (const report of readRowTimingReports(job.progress)) {
      addRowTimingToSourceLatency(sourceLatency, report);
      if (report.fallbackReason) {
        fallbackRows += 1;
      }
      if (report.qualityFallbackReason || report.fallbackReason?.includes('quality_fallback_reason')) {
        qualityFallbackRows += 1;
      }
      if (report.fallbackReason?.includes('latency_fallback_reason') || report.fallbackReason?.includes('long_source_manual_review')) {
        latencyFallbackRows += 1;
      }
      if (
        report.fallbackReason?.includes('row_timeout') ||
        report.fallbackReason?.includes('long_source_manual_review')
      ) {
        rowTimeoutRows += 1;
      }
      if (report.skippedOptionalSources.includes('approved_memory')) {
        approvedMemorySkippedRows += 1;
      }
      slowestRows.push({
        translationId: report.translationId,
        jobId: job.id,
        status: job.status,
        durationMs: report.durationMs,
        evaluationMode: report.evaluationMode,
        thinkingEnabled: report.thinkingEnabled,
        fallbackReason: report.fallbackReason,
        qualityFallbackReason: report.qualityFallbackReason,
        timedOutSources: report.timedOutSources,
        skippedOptionalSources: report.skippedOptionalSources,
      });
    }
  }

  slowestRows.sort((left, right) => right.durationMs - left.durationMs);
  const timeoutSourceLeader = Object.entries(timeoutCounts)
    .sort((left, right) => right[1] - left[1])[0] ?? null;

  return {
    recentJobCount: evaluationJobs.jobs.length,
    queueHealth: evaluationJobs.queueHealth,
    localChatSlots,
    evaluationQueue,
    timeoutCounts,
    timeoutSourceLeader: timeoutSourceLeader
      ? { source: timeoutSourceLeader[0], count: timeoutSourceLeader[1] }
      : null,
    openCircuitCounts,
    fallbackRows,
    rowTimeoutRows,
    qualityFallbackRows,
    latencyFallbackRows,
    approvedMemorySkippedRows,
    sourceLatency: summarizeSourceLatency(sourceLatency),
    slowestRows: slowestRows.slice(0, 8),
  };
}

function addTraceLatencyBreakdown(
  accumulators: Record<RagDiagnosticSource, SourceLatencyAccumulator>,
  value: unknown
): void {
  const record = asRecord(value);
  if (!record) return;
  addLatency(accumulators, 'approved_memory', readNumber(record.approvedMemoryMs));
  addLatency(accumulators, 'dictionary_vector_lexical', readNumber(record.dictionaryVectorMs));
  addLatency(accumulators, 'cross_encoder_rerank', readNumber(record.rerankMs));
  addLatency(accumulators, 'game_knowledge', readNumber(record.gameKnowledgeMs));
}

function addTraceSourceCacheStats(
  accumulators: Record<RagDiagnosticSource, SourceLatencyAccumulator>,
  value: unknown
): void {
  const record = asRecord(value);
  if (!record) return;
  for (const source of RAG_DIAGNOSTIC_SOURCE_KEYS) {
    const stat = asRecord(record[source]);
    if (!stat) continue;
    addLatency(accumulators, source, readNumber(stat.latencyMs));
  }
}

async function getRetrievalTraceDiagnostics(): Promise<RagHealthReport['retrievalTraceDiagnostics']> {
  const rows = await db
    .select({
      rerankResult: ragRetrievalTraces.rerankResult,
      warnings: ragRetrievalTraces.warnings,
      createdAt: ragRetrievalTraces.createdAt,
    })
    .from(ragRetrievalTraces)
    .where(eq(ragRetrievalTraces.retrievalVersion, RAG_RETRIEVAL_VERSION))
    .orderBy(desc(ragRetrievalTraces.createdAt), desc(ragRetrievalTraces.id))
    .limit(RAG_TRACE_DIAGNOSTIC_LIMIT);

  const timeoutCounts: Record<string, number> = {};
  const skippedCounts: Record<string, number> = {};
  const sourceLatency = createSourceLatencyAccumulators();
  let rerankFallbacks = 0;

  for (const row of rows) {
    const rerankResult = asRecord(row.rerankResult);
    addTraceLatencyBreakdown(sourceLatency, rerankResult?.latencyBreakdown);
    addTraceSourceCacheStats(sourceLatency, rerankResult?.sourceCacheStats);

    const warnings = readStringArray(row.warnings);
    for (const warning of warnings) {
      const source = parseRagSourceFromWarning(warning);
      if (source && warning.startsWith('source_timeout:')) {
        incrementRecord(timeoutCounts, source);
        if (RAG_DIAGNOSTIC_SOURCE_KEYS.includes(source as RagDiagnosticSource)) {
          sourceLatency[source as RagDiagnosticSource].timeoutCount += 1;
        }
      }
      if (warning === 'llm_rerank_fallback') {
        rerankFallbacks += 1;
      }
    }

    for (const source of readStringArray(rerankResult?.skippedOptionalSources)) {
      incrementRecord(skippedCounts, source);
      if (RAG_DIAGNOSTIC_SOURCE_KEYS.includes(source as RagDiagnosticSource)) {
        sourceLatency[source as RagDiagnosticSource].skippedCount += 1;
      }
    }

    const timedOutSources = Array.isArray(rerankResult?.timedOutSources)
      ? rerankResult.timedOutSources
      : [];
    for (const source of timedOutSources) {
      const label = typeof source === 'string'
        ? source
        : typeof asRecord(source)?.label === 'string'
          ? asRecord(source)?.label as string
          : null;
      if (!label) continue;
      incrementRecord(timeoutCounts, label);
      if (RAG_DIAGNOSTIC_SOURCE_KEYS.includes(label as RagDiagnosticSource)) {
        sourceLatency[label as RagDiagnosticSource].timeoutCount += 1;
      }
    }

    if (
      rerankResult?.requested === true &&
      rerankResult?.used === false &&
      typeof rerankResult.warning === 'string' &&
      rerankResult.warning.trim()
    ) {
      rerankFallbacks += 1;
    }
  }

  return {
    traceCount: rows.length,
    latestAt: rows[0]?.createdAt?.toISOString() ?? null,
    timeoutCounts,
    skippedCounts,
    sourceLatency: summarizeSourceLatency(sourceLatency),
    rerankFallbacks,
  };
}

async function checkOpenModelChatModel(skipSmokeTest: boolean): Promise<RagHealthReport['ollamaChat']['openModel']> {
  const startedAt = Date.now();
  const configured = env.OPENMODEL_API_KEY.trim().length > 0;
  const baseUrl = getOpenModelBaseUrl();
  const slots = getOpenModelChatSlotSnapshot();

  if (!configured) {
    return {
      configured,
      ok: false,
      status: 'unknown',
      baseUrl,
      modelName: env.OPENMODEL_CHAT_MODEL,
      chatSmokeTest: false,
      latencyMs: null,
      error: 'OpenModel API key is not configured.',
      slots,
    };
  }

  if (skipSmokeTest) {
    return {
      configured,
      ok: true,
      status: 'skipped_busy',
      baseUrl,
      modelName: env.OPENMODEL_CHAT_MODEL,
      chatSmokeTest: false,
      latencyMs: Date.now() - startedAt,
      error: null,
      slots,
    };
  }

  try {
    const text = await runWithOpenModelChatSlot(
      () => invokeOpenModelChatText({
        prompt: 'Return only this JSON object: {"ok":true,"provider":"openmodel"}',
        format: 'json',
        numPredict: 256,
        timeoutMs: Math.min(Math.max(5_000, env.OPENMODEL_TIMEOUT_MS), 30_000),
      }),
      { label: 'OpenModel health smoke', queueTimeoutMs: env.OPENMODEL_CHAT_QUEUE_TIMEOUT_MS }
    );
    const parsed = JSON.parse(text) as { ok?: unknown; provider?: unknown };
    const ok = parsed.ok === true && parsed.provider === 'openmodel';
    return {
      configured,
      ok,
      status: ok ? 'ok' : 'degraded',
      baseUrl,
      modelName: env.OPENMODEL_CHAT_MODEL,
      chatSmokeTest: ok,
      latencyMs: Date.now() - startedAt,
      error: ok ? null : `OpenModel JSON smoke returned unexpected content: ${text.slice(0, 200)}`,
      slots,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    return {
      configured,
      ok: false,
      status: message.toLowerCase().includes('timed out') ? 'timeout' : 'degraded',
      baseUrl,
      modelName: env.OPENMODEL_CHAT_MODEL,
      chatSmokeTest: false,
      latencyMs: Date.now() - startedAt,
      error: message,
      slots,
    };
  }
}

async function checkNineRouterChatModel(skipSmokeTest: boolean): Promise<RagHealthReport['ollamaChat']['nineRouter']> {
  const startedAt = Date.now();
  const configured = env.NINEROUTER_API_KEY.trim().length > 0;
  const baseUrl = getNineRouterBaseUrl();
  const slots = getNineRouterChatSlotSnapshot();

  if (!configured) {
    return {
      configured,
      ok: false,
      status: 'unknown',
      baseUrl,
      modelName: env.NINEROUTER_CHAT_MODEL,
      chatSmokeTest: false,
      latencyMs: null,
      error: '9Router API key is not configured.',
      slots,
    };
  }

  if (skipSmokeTest) {
    return {
      configured,
      ok: true,
      status: 'skipped_busy',
      baseUrl,
      modelName: env.NINEROUTER_CHAT_MODEL,
      chatSmokeTest: false,
      latencyMs: Date.now() - startedAt,
      error: null,
      slots,
    };
  }

  try {
    const text = await runWithNineRouterChatSlot(
      () => invokeNineRouterChatText({
        prompt: 'Return only this JSON object: {"ok":true,"provider":"9router"}',
        format: 'json',
        numPredict: 512,
        timeoutMs: Math.min(Math.max(5_000, env.NINEROUTER_TIMEOUT_MS), 60_000),
      }),
      { label: '9Router health smoke', queueTimeoutMs: env.NINEROUTER_CHAT_QUEUE_TIMEOUT_MS }
    );
    const parsed = JSON.parse(text) as { ok?: unknown; provider?: unknown };
    const ok = parsed.ok === true && parsed.provider === '9router';
    return {
      configured,
      ok,
      status: ok ? 'ok' : 'degraded',
      baseUrl,
      modelName: env.NINEROUTER_CHAT_MODEL,
      chatSmokeTest: ok,
      latencyMs: Date.now() - startedAt,
      error: ok ? null : `9Router JSON smoke returned unexpected content: ${text.slice(0, 200)}`,
      slots,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    return {
      configured,
      ok: false,
      status: message.toLowerCase().includes('timed out') ? 'timeout' : 'degraded',
      baseUrl,
      modelName: env.NINEROUTER_CHAT_MODEL,
      chatSmokeTest: false,
      latencyMs: Date.now() - startedAt,
      error: message,
      slots,
    };
  }
}

async function checkOllamaChatModel(input: {
  skipSmokeTest: boolean;
  queueActivity: WorkspaceAiQueueActivity;
}): Promise<RagHealthReport['ollamaChat']> {
  const startedAt = Date.now();
  const ollamaChatModel = getEvaluationChatModelName();
  const providerOrder = getConfiguredChatProviderOrder();
  const nineRouter = providerOrder.includes('9router')
    ? await checkNineRouterChatModel(input.skipSmokeTest)
    : {
        configured: env.NINEROUTER_API_KEY.trim().length > 0,
        ok: false,
        status: 'unknown' as const,
        baseUrl: getNineRouterBaseUrl(),
        modelName: env.NINEROUTER_CHAT_MODEL,
        chatSmokeTest: false,
        latencyMs: null,
        error: null,
        slots: getNineRouterChatSlotSnapshot(),
      };
  const openModel = providerOrder.includes('openmodel')
    ? await checkOpenModelChatModel(input.skipSmokeTest)
    : {
        configured: env.OPENMODEL_API_KEY.trim().length > 0,
        ok: false,
        status: 'unknown' as const,
        baseUrl: getOpenModelBaseUrl(),
        modelName: env.OPENMODEL_CHAT_MODEL,
        chatSmokeTest: false,
        latencyMs: null,
        error: null,
        slots: getOpenModelChatSlotSnapshot(),
      };
  const localSlots = getOllamaChatSlotSnapshot();
  const openModelActive = providerOrder[0] === 'openmodel' && openModel.ok;
  const nineRouterActive = providerOrder[0] === '9router' && nineRouter.ok;
  const commonModelFields = {
    providerOrder,
    chatModel: nineRouterActive
      ? env.NINEROUTER_CHAT_MODEL
      : openModelActive
        ? env.OPENMODEL_CHAT_MODEL
        : ollamaChatModel,
    generalChatModel: env.OLLAMA_CHAT_MODEL,
    evaluationChatModel: ollamaChatModel,
    usesDedicatedEvaluationModel: isDedicatedEvaluationChatModel(),
    localChatSlots: localSlots,
    openModel,
    nineRouter,
  };
  const busyReason = formatOllamaBusyReason({
    queueActivity: input.queueActivity,
    localSlots,
  });
  let modelExists = false;

  if (nineRouterActive) {
    return {
      ok: true,
      status: nineRouter.status,
      baseUrl: env.OLLAMA_BASE_URL,
      activeProvider: '9router',
      ...commonModelFields,
      modelExists: true,
      loadedModelStatus: 'unknown',
      chatSmokeTest: nineRouter.chatSmokeTest,
      latencyMs: nineRouter.latencyMs,
      skippedReason: nineRouter.status === 'skipped_busy' ? 'Skipped 9Router smoke because AI queue is busy.' : null,
      error: null,
    };
  }

  if (openModelActive) {
    return {
      ok: true,
      status: openModel.status,
      baseUrl: env.OLLAMA_BASE_URL,
      activeProvider: 'openmodel',
      ...commonModelFields,
      modelExists: true,
      loadedModelStatus: 'unknown',
      chatSmokeTest: openModel.chatSmokeTest,
      latencyMs: openModel.latencyMs,
      skippedReason: openModel.status === 'skipped_busy' ? 'Skipped OpenModel smoke because AI queue is busy.' : null,
      error: null,
    };
  }

  try {
    const ollamaFetch = createOllamaFetch(env.OLLAMA_HEALTH_TIMEOUT_MS);
    const tagsResponse = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/tags`);
    if (!tagsResponse.ok) {
      throw new Error(`Ollama tags endpoint returned ${tagsResponse.status} ${tagsResponse.statusText}`);
    }
    const tags = await tagsResponse.json() as { models?: Array<{ name?: string }> };
    modelExists = Array.isArray(tags.models)
      ? tags.models.some((model) => model.name === ollamaChatModel)
      : false;

    if (!modelExists) {
      return {
        ok: false,
        status: 'degraded',
        baseUrl: env.OLLAMA_BASE_URL,
        activeProvider: null,
        ...commonModelFields,
        modelExists,
        loadedModelStatus: 'not_loaded',
        chatSmokeTest: false,
        latencyMs: Date.now() - startedAt,
        skippedReason: null,
        error: `Model '${ollamaChatModel}' is not available locally.`,
      };
    }

    if (input.skipSmokeTest || busyReason) {
      return {
        ok: true,
        status: 'skipped_busy',
        baseUrl: env.OLLAMA_BASE_URL,
        activeProvider: 'ollama',
        ...commonModelFields,
        modelExists,
        loadedModelStatus: 'unknown',
        chatSmokeTest: false,
        latencyMs: Date.now() - startedAt,
        skippedReason: busyReason ?? `AI queue busy: ${input.queueActivity.active} active, ${input.queueActivity.waiting} queued.`,
        error: null,
      };
    }

    const modelLoaded = await isOllamaModelLoaded({ ollamaFetch, modelName: ollamaChatModel });
    if (!modelLoaded) {
      return {
        ok: true,
        status: 'unknown',
        baseUrl: env.OLLAMA_BASE_URL,
        activeProvider: 'ollama',
        ...commonModelFields,
        modelExists,
        loadedModelStatus: 'not_loaded',
        chatSmokeTest: false,
        latencyMs: Date.now() - startedAt,
        skippedReason: `Model '${ollamaChatModel}' is installed but not currently loaded. Use Warm up models before evaluation to load it intentionally.`,
        error: null,
      };
    }

    const chatResponse = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaChatModel,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        stream: false,
        options: {
          temperature: 0,
          num_predict: 4,
        },
      }),
    });
    if (!chatResponse.ok) {
      throw new Error(`Ollama chat endpoint returned ${chatResponse.status} ${chatResponse.statusText}`);
    }

    return {
      ok: true,
      status: 'ok',
      baseUrl: env.OLLAMA_BASE_URL,
      activeProvider: 'ollama',
      ...commonModelFields,
      modelExists,
      loadedModelStatus: 'loaded',
      chatSmokeTest: true,
      latencyMs: Date.now() - startedAt,
      skippedReason: null,
      error: null,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    return {
      ok: false,
      status: message.toLowerCase().includes('timed out') ? 'timeout' : 'degraded',
      baseUrl: env.OLLAMA_BASE_URL,
      activeProvider: null,
      ...commonModelFields,
      modelExists,
      loadedModelStatus: 'unknown',
      chatSmokeTest: false,
      latencyMs: Date.now() - startedAt,
      skippedReason: null,
      error: message,
    };
  }
}

async function warmupEvaluationChatModel(
  queueActivity: WorkspaceAiQueueActivity
): Promise<RagOllamaWarmupResult['chat']> {
  const startedAt = Date.now();
  const chatModel = getEvaluationChatModelName();
  const commonModelFields = {
    chatModel,
    generalChatModel: env.OLLAMA_CHAT_MODEL,
    evaluationChatModel: chatModel,
    usesDedicatedEvaluationModel: isDedicatedEvaluationChatModel(),
  };
  const localSlots = getOllamaChatSlotSnapshot();
  const busyReason = formatOllamaBusyReason({
    queueActivity,
    localSlots,
  });
  let modelExists = false;

  try {
    const ollamaFetch = createOllamaFetch(Math.max(5_000, env.OLLAMA_WARMUP_TIMEOUT_MS));
    const tagsResponse = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/tags`);
    if (!tagsResponse.ok) {
      throw new Error(`Ollama tags endpoint returned ${tagsResponse.status} ${tagsResponse.statusText}`);
    }
    const tags = await tagsResponse.json() as { models?: Array<{ name?: string }> };
    modelExists = Array.isArray(tags.models)
      ? tags.models.some((model) => model.name === chatModel)
      : false;

    if (!modelExists) {
      return {
        ok: false,
        status: 'degraded',
        ...commonModelFields,
        modelExists,
        latencyMs: Date.now() - startedAt,
        error: `Model '${chatModel}' is not available locally.`,
      };
    }

    if (busyReason) {
      return {
        ok: true,
        status: 'skipped_busy',
        ...commonModelFields,
        modelExists,
        latencyMs: Date.now() - startedAt,
        error: busyReason,
      };
    }

    const chatResponse = await ollamaFetch(`${env.OLLAMA_BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: chatModel,
        messages: [{ role: 'user', content: 'Reply OK.' }],
        stream: false,
        options: {
          temperature: 0,
          num_predict: 4,
        },
      }),
    });
    if (!chatResponse.ok) {
      throw new Error(`Ollama chat endpoint returned ${chatResponse.status} ${chatResponse.statusText}`);
    }

    return {
      ok: true,
      status: 'ok',
      ...commonModelFields,
      modelExists,
      latencyMs: Date.now() - startedAt,
      error: null,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    return {
      ok: false,
      status: message.toLowerCase().includes('timed out') ? 'timeout' : 'degraded',
      ...commonModelFields,
      modelExists,
      latencyMs: Date.now() - startedAt,
      error: message,
    };
  }
}

async function warmupEmbeddingModel(): Promise<RagOllamaWarmupResult['embed']> {
  try {
    const result = await checkOllamaEmbeddingModelOnce();
    return {
      ok: result.ok,
      embeddingModel: result.embeddingModel,
      modelExists: result.modelExists,
      observedEmbeddingDimensions: result.observedEmbeddingDimensions,
      latencyMs: result.latencyMs,
      error: result.error,
    };
  } catch (error) {
    return {
      ok: false,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      modelExists: false,
      observedEmbeddingDimensions: null,
      latencyMs: null,
      error: getErrorMessage(error),
    };
  }
}

export async function warmupRagOllamaModels(): Promise<RagOllamaWarmupResult> {
  const queueActivity = await getWorkspaceAiQueueActivity();
  const [chat, embed] = await Promise.all([
    warmupEvaluationChatModel(queueActivity),
    warmupEmbeddingModel(),
  ]);

  return {
    warmedAt: new Date().toISOString(),
    baseUrl: env.OLLAMA_BASE_URL,
    chat,
    embed,
  };
}

export async function getRagMemoryTrustReport(): Promise<RagMemoryTrustReport> {
  const [[[memoryRows], [approvedRows]], ragQuality] = await Promise.all([
    Promise.all([
      db.select({ total: count() }).from(semanticTranslationMemory),
      db.select({ total: count() }).from(translations).where(eq(translations.status, 'approved')),
    ]),
    getRagQualityHealth(),
  ]);
  const semanticMemoryRows = Number(memoryRows?.total ?? 0);
  const approvedTranslations = Number(approvedRows?.total ?? 0);

  return buildRagMemoryTrustReport(
    {
      semanticMemoryRows,
      approvedTranslations,
      missingApprovedMemory: Math.max(0, approvedTranslations - semanticMemoryRows),
    },
    ragQuality
  );
}

export function buildRagMemoryTrustReport(
  semanticMemory: Pick<
    RagHealthReport['semanticMemory'],
    'semanticMemoryRows' | 'approvedTranslations' | 'missingApprovedMemory'
  >,
  ragQuality: RagHealthReport['ragQuality']
): RagMemoryTrustReport {
  const reasons: string[] = [];
  const actions: string[] = [];
  const latestMetrics = ragQuality.latestMetrics;
  const recallAtSelected = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'recallAtSelected') : null;
  const approvedEvidenceCoverage = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'approvedEvidenceCoverage') : null;
  const warningRate = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'warningRate') : null;
  const rerankFallbackRate = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'rerankFallbackRate') ?? 0 : null;
  const operationalWarningRate = latestMetrics
    ? getNumericMetric(latestMetrics.metrics, 'operationalWarningRate') ?? rerankFallbackRate ?? 0
    : null;
  const qualityWarningRate = latestMetrics
    ? getNumericMetric(latestMetrics.metrics, 'qualityWarningRate') ??
      (warningRate === null || operationalWarningRate === null
        ? null
        : Math.max(0, warningRate - operationalWarningRate))
    : null;

  if (semanticMemory.approvedTranslations === 0) {
    reasons.push('No approved translations exist yet, so there is no trusted Vietnamese memory.');
    actions.push('Approve a representative sample of real Workspace translations first.');
  }

  if (semanticMemory.semanticMemoryRows < env.RAG_TRUST_MIN_MEMORY_ROWS) {
    reasons.push(
      `Approved semantic memory has ${semanticMemory.semanticMemoryRows}/${env.RAG_TRUST_MIN_MEMORY_ROWS} required rows.`
    );
    actions.push('Backfill approved memory after approving enough real translations.');
  }

  if (semanticMemory.missingApprovedMemory > 0) {
    reasons.push(`${semanticMemory.missingApprovedMemory} approved translation(s) are not backfilled into semantic memory.`);
    actions.push('Run Backfill Memory before trusting RAG evidence quality.');
  }

  if (ragQuality.evaluationCases.total < env.RAG_TRUST_MIN_EVAL_CASES) {
    reasons.push(
      `RAG eval cases have ${ragQuality.evaluationCases.total}/${env.RAG_TRUST_MIN_EVAL_CASES} required cases.`
    );
    actions.push('Run Quality Eval after approved memory exists to seed and measure cases.');
  }

  if (!latestMetrics || latestMetrics.evaluatedCases === 0) {
    reasons.push('No persisted RAG quality run with evaluated cases is available.');
    actions.push('Run Quality Eval with persist enabled once memory and eval cases exist.');
  } else {
    if (latestMetrics.evaluatedCases < env.RAG_TRUST_MIN_EVAL_CASES) {
      reasons.push(
        `Latest quality run evaluated ${latestMetrics.evaluatedCases}/${env.RAG_TRUST_MIN_EVAL_CASES} required cases.`
      );
      actions.push('Run Quality Eval with a larger limit after seeding enough cases.');
    }

    if (recallAtSelected === null || recallAtSelected < env.RAG_TRUST_MIN_RECALL_AT_SELECTED) {
      reasons.push(
        `Recall@Selected is ${formatMetricPercent(recallAtSelected)}; required ${formatMetricPercent(env.RAG_TRUST_MIN_RECALL_AT_SELECTED)}.`
      );
      actions.push('Review selected evidence and approved memory coverage before enabling strict auto-approve trust.');
    }

    if (
      approvedEvidenceCoverage === null ||
      approvedEvidenceCoverage < env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE
    ) {
      reasons.push(
        `Approved evidence coverage is ${formatMetricPercent(approvedEvidenceCoverage)}; required ${formatMetricPercent(env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE)}.`
      );
      actions.push('Approve and backfill more representative memory before enabling strict auto-approve trust.');
    }

    if (qualityWarningRate === null || qualityWarningRate > env.RAG_TRUST_MAX_WARNING_RATE) {
      reasons.push(
        `RAG quality warning rate is ${formatMetricPercent(qualityWarningRate)}; maximum ${formatMetricPercent(env.RAG_TRUST_MAX_WARNING_RATE)}.`
      );
      actions.push('Inspect quality warnings such as missing approved memory or reference-only context, then rerun quality after fixes.');
    }

    if (
      operationalWarningRate !== null &&
      operationalWarningRate > env.RAG_TRUST_MAX_WARNING_RATE &&
      recallAtSelected !== null &&
      recallAtSelected >= env.RAG_TRUST_MIN_RECALL_AT_SELECTED &&
      approvedEvidenceCoverage !== null &&
      approvedEvidenceCoverage >= env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE
    ) {
      actions.push('Rerank fallback is operational only right now: recall and approved memory coverage pass, so tune rerank timeout separately from trust gating.');
    }
  }

  const memoryTrustState: RagMemoryTrustState = reasons.length === 0 ? 'trusted' : 'bootstrap';
  if (memoryTrustState === 'trusted') {
    actions.push('Trusted mode is active; auto-approve requires strong approved-memory evidence.');
  }

  return {
    memoryTrustState,
    memoryTrustReasons: dedupeStrings(reasons),
    recommendedNextActions: dedupeStrings(actions),
  };
}

function getNumericMetric(metrics: Record<string, unknown>, key: string): number | null {
  const value = metrics[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatMetricPercent(value: number | null): string {
  if (value === null) return 'not available';
  return `${Math.round(value * 100)}%`;
}

function dedupeStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function isTransientOllamaWarmupError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase();
  return [
    'loading model',
    'llm server loading model',
    'unexpected server status',
    'fetch failed',
    'econnrefused',
    'econnreset',
    'etimedout',
    'timed out',
    'aborterror',
    'terminated',
  ].some((pattern) => message.includes(pattern));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function getWorkspaceAiQueueActivity(): Promise<WorkspaceAiQueueActivity> {
  const [evaluationQueue, batchTranslateQueue, generationQueue, bulkAiQueue] = await Promise.all([
    listOpsJobs({ kind: 'evaluation', limit: 1 }),
    listOpsJobs({ kind: 'batch_translate', limit: 1 }),
    listOpsJobs({ kind: 'single_ai_generation', limit: 1 }),
    listOpsJobs({ kind: 'bulk_ai', limit: 1 }),
  ]);

  const queueHealth = [
    evaluationQueue.queueHealth,
    batchTranslateQueue.queueHealth,
    generationQueue.queueHealth,
    bulkAiQueue.queueHealth,
  ];

  return queueHealth.reduce(
    (total, queue) => ({
      active: total.active + queue.active,
      waiting: total.waiting + queue.waiting,
    }),
    { active: 0, waiting: 0 }
  );
}

export async function assertDictionaryReferenceReindexPreflight(): Promise<RagHealthReport> {
  const health = await getRagHealthReport({ strictOllama: true });
  if (!health.canQueueDictionaryReindex) {
    throw new AppError(
      `Dictionary vector reindex preflight failed: ${health.blockers.join(' | ')}`,
      412,
      'PRECONDITION_FAILED'
    );
  }

  return health;
}

async function checkOllamaEmbeddingModel(
  options: { skipSmokeTest?: boolean } = {}
): Promise<RagHealthReport['ollama']> {
  if (options.skipSmokeTest) {
    return checkOllamaEmbeddingModelOnce(options);
  }

  if (ollamaEmbeddingHealthCheckPromise) {
    return ollamaEmbeddingHealthCheckPromise;
  }

  ollamaEmbeddingHealthCheckPromise = checkOllamaEmbeddingModelWithWarmup().finally(() => {
    ollamaEmbeddingHealthCheckPromise = null;
  });

  return ollamaEmbeddingHealthCheckPromise;
}

async function checkOllamaEmbeddingModelWithWarmup(): Promise<RagHealthReport['ollama']> {
  const startedAt = Date.now();
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= OLLAMA_EMBEDDING_WARMUP_ATTEMPTS; attempt += 1) {
    try {
      return await checkOllamaEmbeddingModelOnce();
    } catch (error) {
      lastError = error;
      if (!isTransientOllamaWarmupError(error) || attempt === OLLAMA_EMBEDDING_WARMUP_ATTEMPTS) {
        break;
      }

      await sleep(OLLAMA_EMBEDDING_WARMUP_DELAYS_MS[attempt - 1] ?? 2_500);
    }
  }

  const lastMessage = getErrorMessage(lastError);
  return {
    ok: false,
    baseUrl: env.OLLAMA_BASE_URL,
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    expectedEmbeddingDimensions: EMBEDDING_VECTOR_DIMENSIONS,
    observedEmbeddingDimensions: null,
    modelExists: false,
    embeddingSmokeTest: false,
    latencyMs: Date.now() - startedAt,
    error: isTransientOllamaWarmupError(lastError)
      ? `Ollama embedding model is still loading or temporarily unreachable. Wait a few seconds and run Preflight again. Last error: ${lastMessage}`
      : lastMessage,
    ragSlots: getOllamaRagSlotSnapshot(),
  };
}

async function checkOllamaEmbeddingModelOnce(
  options: { skipSmokeTest?: boolean } = {}
): Promise<RagHealthReport['ollama']> {
  const startedAt = Date.now();
  let modelExists = false;
  let embeddingSmokeTest = false;
  let observedEmbeddingDimensions: number | null = null;

  if (!env.OLLAMA_EMBED_MODEL?.trim()) {
    return {
      ok: false,
      baseUrl: env.OLLAMA_BASE_URL,
      embeddingModel: '',
      expectedEmbeddingDimensions: EMBEDDING_VECTOR_DIMENSIONS,
      observedEmbeddingDimensions: null,
      modelExists: false,
      embeddingSmokeTest: false,
      latencyMs: 0,
      error: LOCAL_MODEL_NOT_CONFIGURED_MESSAGE,
      ragSlots: getOllamaRagSlotSnapshot(),
    };
  }

  const response = await createOllamaFetch(env.OLLAMA_HEALTH_TIMEOUT_MS)(`${env.OLLAMA_BASE_URL}/api/tags`);
  if (!response.ok) {
    throw new Error(`Ollama tags endpoint returned ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as { models?: Array<{ name?: string }> };
  modelExists = Array.isArray(data.models)
    ? data.models.some((model) => model.name === env.OLLAMA_EMBED_MODEL)
    : false;

  if (modelExists && options.skipSmokeTest) {
    return {
      ok: true,
      baseUrl: env.OLLAMA_BASE_URL,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      expectedEmbeddingDimensions: EMBEDDING_VECTOR_DIMENSIONS,
      observedEmbeddingDimensions: null,
      modelExists,
      embeddingSmokeTest: false,
      latencyMs: Date.now() - startedAt,
      error: null,
      ragSlots: getOllamaRagSlotSnapshot(),
    };
  }

  if (modelExists) {
    const smokeVector = await embedTextWithOllama(
      'The Sims 4 dictionary reference reindex health check.',
      env.OLLAMA_EMBED_SMOKE_TIMEOUT_MS
    );
    observedEmbeddingDimensions = smokeVector.length;
    embeddingSmokeTest =
      smokeVector.length === EMBEDDING_VECTOR_DIMENSIONS &&
      smokeVector.every((value) => Number.isFinite(value));
    if (!embeddingSmokeTest) {
      throw new Error(
        `Embedding smoke test returned ${smokeVector.length} dimensions; expected ${EMBEDDING_VECTOR_DIMENSIONS}, or non-finite values.`
      );
    }
  }

  return {
    ok: modelExists && embeddingSmokeTest,
    baseUrl: env.OLLAMA_BASE_URL,
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    expectedEmbeddingDimensions: EMBEDDING_VECTOR_DIMENSIONS,
    observedEmbeddingDimensions,
    modelExists,
    embeddingSmokeTest,
    latencyMs: Date.now() - startedAt,
    error: modelExists ? null : `Model '${env.OLLAMA_EMBED_MODEL}' is not available locally.`,
    ragSlots: getOllamaRagSlotSnapshot(),
  };
}

async function readDictionaryWorkerHeartbeat(): Promise<RagHealthReport['dictionaryWorker']> {
  try {
    const raw = await getRedisConnection().get(DICTIONARY_REFERENCE_WORKER_HEARTBEAT_KEY);
    if (!raw) {
      return {
        ok: false,
        heartbeatKey: DICTIONARY_REFERENCE_WORKER_HEARTBEAT_KEY,
        lastSeenAt: null,
        ageMs: null,
        staleAfterMs: env.DICTIONARY_REFERENCE_WORKER_HEARTBEAT_TTL_MS,
        payload: null,
        error: 'Docker dictionary worker heartbeat was not found.',
      };
    }

    const payload = JSON.parse(raw) as DictionaryWorkerHeartbeatPayload;
    const lastSeenAt = payload.updatedAt || null;
    const ageMs = lastSeenAt ? Date.now() - new Date(lastSeenAt).getTime() : null;
    const isFresh = typeof ageMs === 'number' && ageMs >= 0 && ageMs <= env.DICTIONARY_REFERENCE_WORKER_HEARTBEAT_TTL_MS;
    const isDockerWorker = payload.runtime === 'docker';

    return {
      ok: isFresh && isDockerWorker,
      heartbeatKey: DICTIONARY_REFERENCE_WORKER_HEARTBEAT_KEY,
      lastSeenAt,
      ageMs,
      staleAfterMs: env.DICTIONARY_REFERENCE_WORKER_HEARTBEAT_TTL_MS,
      payload,
      error: isDockerWorker
        ? isFresh
          ? null
          : 'Docker dictionary worker heartbeat is stale.'
        : 'Dictionary worker heartbeat is not from Docker.',
    };
  } catch (error) {
    return {
      ok: false,
      heartbeatKey: DICTIONARY_REFERENCE_WORKER_HEARTBEAT_KEY,
      lastSeenAt: null,
      ageMs: null,
      staleAfterMs: env.DICTIONARY_REFERENCE_WORKER_HEARTBEAT_TTL_MS,
      payload: null,
      error: getErrorMessage(error),
    };
  }
}

async function getSemanticMemoryHealth(): Promise<RagHealthReport['semanticMemory']> {
  const [[memoryRows], [approvedRows]] = await Promise.all([
    db.select({ total: count() }).from(semanticTranslationMemory),
    db.select({ total: count() }).from(translations).where(eq(translations.status, 'approved')),
  ]);
  const semanticQueue = await listOpsJobs({ kind: 'semantic_index', limit: 5 });
  const semanticMemoryRows = Number(memoryRows?.total ?? 0);
  const approvedTranslations = Number(approvedRows?.total ?? 0);

  return {
    semanticMemoryRows,
    approvedTranslations,
    missingApprovedMemory: Math.max(0, approvedTranslations - semanticMemoryRows),
    queueHealth: semanticQueue.queueHealth,
  };
}

async function getGlossaryHealth(): Promise<RagHealthReport['glossary']> {
  const [[totalRows], [lockedRows], [excludedRows], recentExcluded] = await Promise.all([
    db.select({ total: count() }).from(glossary).where(eq(glossary.status, 'accepted')),
    db.select({ total: count() }).from(glossary).where(and(eq(glossary.status, 'accepted'), eq(glossary.isLocked, true))),
    db.select({ total: count() }).from(glossary).where(eq(glossary.status, 'excluded')),
    db
      .select({ englishTerm: glossary.englishTerm, excludedReason: glossary.excludedReason })
      .from(glossary)
      .where(eq(glossary.status, 'excluded'))
      .orderBy(desc(glossary.updatedAt))
      .limit(5),
  ]);

  return {
    totalEntries: Number(totalRows?.total ?? 0),
    lockedEntries: Number(lockedRows?.total ?? 0),
    excludedEntries: Number(excludedRows?.total ?? 0),
    recentExcludedTerms: recentExcluded.map((row) =>
      row.excludedReason ? `${row.englishTerm} (${row.excludedReason.slice(0, 80)})` : row.englishTerm
    ),
  };
}

async function getScoreFreshnessHealth(): Promise<RagHealthReport['scoreFreshness']> {
  const evaluationModelName = getConfiguredEvaluationChatModelName();
  let promptHash: string | null = null;
  try {
    const prompts = await getActivePrompts();
    promptHash = buildEvaluationPromptHash(prompts.evaluationPrompt);
  } catch (error) {
    console.warn('[RAGHealth] Failed to load active evaluation prompt for score freshness.', error);
  }

  const stalePredicate = promptHash
    ? sql`
        coalesce(score ->> 'evaluationVersion', '') <> ${EVALUATION_VERSION}
        or coalesce(score ->> 'promptHash', '') <> ${promptHash}
        or coalesce(score ->> 'modelName', '') <> ${evaluationModelName}
      `
    : sql`
        coalesce(score ->> 'evaluationVersion', '') <> ${EVALUATION_VERSION}
        or coalesce(score ->> 'modelName', '') <> ${evaluationModelName}
      `;

  const rows = await db.execute<{
    translations_with_scores: number;
    candidate_scores: number;
    stale_candidate_scores: number;
    stale_translations_estimate: number;
  }>(sql`
    select
      count(distinct t.id)::int as translations_with_scores,
      count(score)::int as candidate_scores,
      count(score) filter (where ${stalePredicate})::int as stale_candidate_scores,
      count(distinct t.id) filter (where ${stalePredicate})::int as stale_translations_estimate
    from ${translations} t
    cross join lateral jsonb_array_elements(t.candidate_scores) as score
    where t.candidate_scores is not null
      and jsonb_typeof(t.candidate_scores) = 'array'
  `);
  const row = rows[0];

  return {
    evaluationVersion: EVALUATION_VERSION,
    promptHash,
    modelName: evaluationModelName,
    translationsWithScores: Number(row?.translations_with_scores ?? 0),
    candidateScores: Number(row?.candidate_scores ?? 0),
    staleCandidateScores: Number(row?.stale_candidate_scores ?? 0),
    staleTranslationsEstimate: Number(row?.stale_translations_estimate ?? 0),
  };
}

function buildRecommendations(input: {
  blockers: string[];
  warnings: string[];
  dictionaryIndex: DictionaryReferenceIndexStatus;
  dictionaryIndexRuns: DictionaryReferenceIndexOperationalStatus;
  semanticMemory: RagHealthReport['semanticMemory'];
  glossary: RagHealthReport['glossary'];
  scoreFreshness: RagHealthReport['scoreFreshness'];
  ragQuality: RagHealthReport['ragQuality'];
  memoryTrust: RagMemoryTrustReport;
}): string[] {
  const recommendations: string[] = [];

  if (input.blockers.length > 0) {
    recommendations.push('Resolve preflight blockers before queueing Dictionary Vector Reindex.');
  }

  if (input.dictionaryIndexRuns.effectiveProgress.pendingSources > 0 && input.blockers.length === 0) {
    recommendations.push('Queue Dictionary Vector Reindex from Prompt Settings or MCP when the system is idle.');
  }

  if (input.dictionaryIndex.staleSources > 0 && input.blockers.length === 0) {
    recommendations.push('Use Refresh Stale Only after sanitizer changes to rebuild old-version dictionary embeddings without a full reset.');
  }

  if (input.dictionaryIndexRuns.currentRun?.status === 'stopping') {
    recommendations.push('Wait for the active dictionary batch checkpoint to acknowledge the run stop before queueing or resetting vector data.');
  }

  if (input.dictionaryIndexRuns.failureSummary.quarantinedFailures > 0) {
    recommendations.push('Review quarantined dictionary sources; clear/retry only after sanitizer or embedding model changes.');
  }

  if (input.glossary.totalEntries === 0) {
    recommendations.push('Seed recommended Sims glossary terms so locked terminology guides Generate and Evaluate.');
  }

  if (input.semanticMemory.approvedTranslations > 0 && input.semanticMemory.missingApprovedMemory > 0) {
    recommendations.push('Queue semantic memory backfill so approvedMemory becomes useful context for Generate/Evaluate.');
  }

  if (input.scoreFreshness.staleCandidateScores > 0) {
    recommendations.push('Re-run Evaluate Options for stale scores before trusting Recommended/auto-approve decisions.');
  }

  if (input.ragQuality.evaluationCases.total === 0) {
    recommendations.push('Run RAG Quality from API/MCP after approved memory exists to seed golden cases and measure retrieval evidence quality.');
  }

  if (input.ragQuality.evaluationCases.total > 0 && !input.ragQuality.latestMetrics) {
    recommendations.push('Run and persist a RAG Quality evaluation so health can show latest retrieval metrics.');
  }

  if (input.ragQuality.traces.warningTraces > 0) {
    recommendations.push('Review RAG retrieval traces with warnings if Generate/Evaluate output looks weak or auto-approve is blocked.');
  }

  if (input.memoryTrust.memoryTrustState === 'bootstrap') {
    recommendations.push(...input.memoryTrust.recommendedNextActions);
  }

  if (input.warnings.length === 0 && recommendations.length === 0) {
    recommendations.push('RAG stack looks ready for Generate/Evaluate.');
  }

  return dedupeStrings(recommendations);
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
