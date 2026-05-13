import { hostname } from 'node:os';
import { count, desc, eq, sql } from 'drizzle-orm';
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
import { createOllamaFetch } from './ollama.service';
import { embedTextWithOllama } from './context.service';
import { getActivePrompts } from './prompt.service';
import { RAG_RETRIEVAL_VERSION, RAG_RERANK_TIMEOUT_MS } from './rag-retrieval.service';

const OLLAMA_EMBEDDING_WARMUP_ATTEMPTS = 4;
const OLLAMA_EMBEDDING_WARMUP_DELAYS_MS = [900, 1_500, 2_500];

let ollamaEmbeddingHealthCheckPromise: Promise<RagHealthReport['ollama']> | null = null;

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
    error: string | null;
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
  recommendations: string[];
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
      memoryTrustState: memoryTrust.memoryTrustState,
      memoryTrustReasons: memoryTrust.memoryTrustReasons,
      recommendedNextActions: memoryTrust.recommendedNextActions,
      ollama,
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
      enabled: true,
      strategy: 'hybrid_fusion_with_local_llm_fallback',
      timeoutMs: RAG_RERANK_TIMEOUT_MS,
      modelName: env.OLLAMA_CHAT_MODEL,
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
  const [evaluationQueue, batchTranslateQueue, generationQueue] = await Promise.all([
    listOpsJobs({ kind: 'evaluation', limit: 1 }),
    listOpsJobs({ kind: 'batch_translate', limit: 1 }),
    listOpsJobs({ kind: 'single_ai_generation', limit: 1 }),
  ]);

  const queueHealth = [
    evaluationQueue.queueHealth,
    batchTranslateQueue.queueHealth,
    generationQueue.queueHealth,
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
    error: isTransientOllamaWarmupError(lastError)
      ? `Ollama embedding model is still loading or temporarily unreachable. Wait a few seconds and run Preflight again. Last error: ${lastMessage}`
      : lastMessage,
  };
}

async function checkOllamaEmbeddingModelOnce(
  options: { skipSmokeTest?: boolean } = {}
): Promise<RagHealthReport['ollama']> {
  let modelExists = false;
  let embeddingSmokeTest = false;
  let observedEmbeddingDimensions: number | null = null;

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
      error: null,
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
    error: modelExists ? null : `Model '${env.OLLAMA_EMBED_MODEL}' is not available locally.`,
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
  const [[totalRows], [lockedRows]] = await Promise.all([
    db.select({ total: count() }).from(glossary),
    db.select({ total: count() }).from(glossary).where(eq(glossary.isLocked, true)),
  ]);

  return {
    totalEntries: Number(totalRows?.total ?? 0),
    lockedEntries: Number(lockedRows?.total ?? 0),
  };
}

async function getScoreFreshnessHealth(): Promise<RagHealthReport['scoreFreshness']> {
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
        or coalesce(score ->> 'modelName', '') <> ${env.OLLAMA_CHAT_MODEL}
      `
    : sql`
        coalesce(score ->> 'evaluationVersion', '') <> ${EVALUATION_VERSION}
        or coalesce(score ->> 'modelName', '') <> ${env.OLLAMA_CHAT_MODEL}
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
    modelName: env.OLLAMA_CHAT_MODEL,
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

  if (input.dictionaryIndex.missingSources > 0 && input.blockers.length === 0) {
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
