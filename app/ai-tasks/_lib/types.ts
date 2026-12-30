export type OpsJobKind =
  | 'evaluation'
  | 'batch_translate'
  | 'bulk_ai'
  | 'single_ai_generation'
  | 'semantic_index'
  | 'dictionary_reference_index'
  | 'knowledge_sync';

export type JobTab = 'all' | 'active' | 'queued' | 'completed' | 'stopped' | 'failed';

export type OpsJobRow = {
  id: string;
  queueName: string;
  kind: OpsJobKind;
  name: string;
  status: string;
  attemptsMade: number;
  progress: unknown;
  data: unknown;
  failedReason: string | null;
  createdAt: string | null;
  processedAt: string | null;
  finishedAt: string | null;
  translationIds?: number[];
  suggestionId?: number | null;
  ageMs?: number | null;
  durationMs?: number | null;
  isLongRunning?: boolean;
  isStaleActive?: boolean;
  staleReason?: string | null;
  previousAttemptError?: string | null;
  cancelRequested?: boolean;
  cancelRequest?: {
    jobId: string;
    queueName: string;
    reason: string;
    requestedAt: string;
  } | null;
  canCancel?: boolean;
  canRequestStop?: boolean;
  dictionaryReindexRunId?: string | null;
  canStopDictionaryReindexRun?: boolean;
  canRetry?: boolean;
};

export type DetailTab = 'summary' | 'scores' | 'rag' | 'raw';

type OpsJobTranslationDetail = {
  id: number;
  instanceId: string;
  projectId: string | null;
  fileId: string | null;
  sourceScopeKind: string;
  sourceScopeKey: string;
  sourceLabel: string | null;
  dlcTag: string | null;
  categoryTag: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: string;
  confidenceScore: number | null;
  evaluationReason: string | null;
  evaluatedAt: string | null;
  candidateScores: unknown[];
};

type OpsJobOptionDetail = {
  optionKey: string;
  kind: 'suggestion' | 'history';
  source: string;
  sourceLabel: string;
  suggestedText: string;
  score?: number | null;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: 'excellent' | 'usable' | 'weak' | 'bad';
  scoreReasoning?: string | null;
  scoreRank?: number | null;
  isRecommended?: boolean;
  riskFlags?: string[];
  languageStatus?: string;
  formatStatus?: string;
  autoApproveEligible?: boolean;
  autoApproveBlockedReason?: string | null;
};

export type OpsJobScoreDetail = {
  optionKey: string | null;
  kind: 'suggestion' | 'history' | null;
  source: string | null;
  sourceLabel: string | null;
  text: string;
  scoreStatus?: 'scored' | 'not_scored';
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score: number;
  scorePercent: number | null;
  absoluteScore: number | null;
  relativeRank: number | null;
  qualityVerdict?: 'excellent' | 'usable' | 'weak' | 'bad';
  rank: number;
  reasoning: string;
  rubric: unknown;
  riskFlags?: string[];
  groundingWarnings?: string[];
  languageStatus?: string;
  formatStatus?: string;
  isRecommended: boolean;
  autoApproveEligible: boolean;
  autoApproveBlockedReason: string | null;
  contextCompleteness?: 'complete' | 'degraded_safe' | 'degraded_review_required';
  contextProfile?: 'compact_label' | 'normal_ui' | 'long_marketing_or_tagged';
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
  notScoredReasonCategory?: 'llm_stream_error' | 'llm_timeout' | 'parse_error' | 'row_timeout';
  evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  evidenceWarnings?: string[];
  sourceCacheStats?: Record<string, {
    cacheHit?: boolean;
    latencyMs?: number;
    sourceTier?: string;
  }>;
};

export type EvaluationApprovalResult = {
  translationId: number;
  recommendedOptionKey: string | null;
  autoApprovedOptionKey: string | null;
  approvalStatus: 'approved' | 'blocked' | 'skipped';
  blockedReason: string | null;
  timing?: EvaluationRowTimingReport;
};

export type EvaluationRowTimingReport = {
  translationId: number;
  durationMs?: number;
  contextBuildMs?: number;
  ragOnlyMs?: number;
  approvedMemoryMs?: number;
  dictionaryVectorMs?: number;
  rerankMs?: number;
  gameKnowledgeMs?: number;
  llmEvalMs?: number;
  retryMs?: number;
  fallbackReason?: string | null;
  evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
  thinkingEnabled?: boolean;
  pronounAdvisoryUsed?: boolean;
  llmScoredOptionCount?: number;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  approvedMemoryCircuitOpen?: boolean;
  timedOutSources?: string[];
  skippedOptionalSources?: string[];
};

export type EvaluationApprovalSummary = {
  approved: number;
  blocked: number;
  skipped: number;
};

export type EvaluationSummaryDisplay = {
  progressText: string;
  approvedLabel: string;
  blockedLabel: string;
  skippedLabel: string;
  skippedTone: 'neutral' | 'scored';
};

export type RagSourceCircuitSummary = {
  threshold: number | null;
  thresholds: Record<string, number>;
  timeoutCounts: Record<string, number>;
  openSources: string[];
  lastWarnings: Record<string, string>;
};

export type OpsJobDetail = {
  job: OpsJobRow & {
    returnValue: unknown;
    stacktrace: string[];
  };
  translation: OpsJobTranslationDetail | null;
  batchTranslations: Array<{
    translationId: number;
    workspaceHref: string;
    translation: OpsJobTranslationDetail | null;
    options: OpsJobOptionDetail[];
    scores: OpsJobScoreDetail[];
    generatedText: string | null;
    validationWarnings: string[];
  }>;
  options: OpsJobOptionDetail[];
  scores: OpsJobScoreDetail[];
  rag: {
    contextPack: unknown | null;
    dictionaryIndex: {
      dictionaryRows: number;
      embeddingRows: number;
      indexedSources: number;
      missingSources: number;
      coveragePercent: number;
      embeddingModel: string;
      isVectorReady: boolean;
    } | null;
    dictionaryOperations?: {
      effectiveProgress?: {
        pendingSources: number;
        processedEffective: number;
        effectiveProcessedPercent: number;
      };
    } | null;
  };
  debugBundle: unknown;
};

export type OpsJobDetailResponse = {
  success: boolean;
  data?: OpsJobDetail;
  error?: { message?: string };
};

export type OpsJobsResponse = {
  success: boolean;
  data?: {
    jobs: OpsJobRow[];
    total: number;
    limit: number;
    longRunningWarningMs?: number;
    queueHealth: {
      active: number;
      waiting: number;
      failed: number;
      completed: number;
    };
  };
  error?: { message?: string };
};

export type QueueCancelResponse = {
  success: boolean;
  data?: {
    cancelledQueuedCount?: number;
    cancelledCount: number;
    activeUntouchedCount?: number;
    failedSuggestionCount?: number;
  };
  error?: { message?: string };
};

export type ClearJobsResponse = {
  success: boolean;
  data?: {
    totalRemoved: number;
    limitPerQueueStatus: number;
  };
  error?: { message?: string };
};

export type RagHealthStatus = 'ok' | 'degraded' | 'timeout' | 'skipped_busy' | 'unknown';

export type ChatProviderSetting = '9router' | 'openmodel' | 'ollama';

export type RagHealthSourceStats = {
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  timeoutCount: number;
  skippedCount: number;
};

export type RagOllamaHealthReport = {
  checkedAt: string;
  blockers?: string[];
  warnings?: string[];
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
    ragSlots?: {
      active: number;
      waiting: number;
      maxConcurrent: number;
    };
  };
  ollamaChat?: {
    ok: boolean;
    status: RagHealthStatus;
    baseUrl: string;
    providerOrder?: Array<ChatProviderSetting | string>;
    activeProvider?: ChatProviderSetting | null;
    chatModel: string;
    generalChatModel?: string;
    evaluationChatModel?: string;
    usesDedicatedEvaluationModel?: boolean;
    modelExists: boolean;
    chatSmokeTest: boolean;
    latencyMs: number | null;
    skippedReason: string | null;
    error: string | null;
    localChatSlots?: {
      active: number;
      waiting: number;
      maxConcurrent: number;
    };
    openModel?: {
      configured: boolean;
      ok: boolean;
      status: RagHealthStatus;
      baseUrl: string;
      modelName: string;
      chatSmokeTest: boolean;
      latencyMs: number | null;
      error: string | null;
      slots?: {
        active: number;
        waiting: number;
        maxConcurrent: number;
        requestsPerMinute?: number;
        windowSeconds?: number;
      };
    };
    nineRouter?: {
      configured: boolean;
      ok: boolean;
      status: RagHealthStatus;
      baseUrl: string;
      modelName: string;
      chatSmokeTest: boolean;
      latencyMs: number | null;
      error: string | null;
      slots?: {
        active: number;
        waiting: number;
        maxConcurrent: number;
        requestsPerMinute?: number;
        windowSeconds?: number;
      };
    };
    loadedModelStatus?: 'loaded' | 'not_loaded' | 'unknown';
  };
  ragQuality?: {
    rerank: {
      enabled: boolean;
      strategy: string;
      timeoutMs: number;
      modelName: string;
    };
  };
  evaluationDiagnostics?: {
    recentJobCount: number;
    queueHealth: {
      active: number;
      waiting: number;
      failed: number;
      completed: number;
    };
    localChatSlots?: {
      active: number;
      waiting: number;
      maxConcurrent: number;
    };
    evaluationQueue?: {
      active: number;
      waiting: number;
    };
    timeoutCounts: Record<string, number>;
    timeoutSourceLeader?: { source: string; count: number } | null;
    openCircuitCounts: Record<string, number>;
    fallbackRows: number;
    rowTimeoutRows: number;
    qualityFallbackRows?: number;
    latencyFallbackRows?: number;
    approvedMemorySkippedRows?: number;
    sourceLatency: Record<string, RagHealthSourceStats>;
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
  retrievalTraceDiagnostics?: {
    traceCount: number;
    latestAt: string | null;
    timeoutCounts: Record<string, number>;
    skippedCounts: Record<string, number>;
    sourceLatency: Record<string, RagHealthSourceStats>;
    rerankFallbacks: number;
  };
  cacheDiagnostics?: {
    checkedAt: string;
    sources: Record<string, {
      hits: number;
      misses: number;
      total: number;
      hitRate: number;
      cacheable: boolean;
    }>;
  };
  recommendations?: string[];
};

export type RagHealthResponse = {
  success: boolean;
  data?: RagOllamaHealthReport;
  error?: { message?: string };
};

type RagOllamaWarmupResult = {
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

export type RagOllamaWarmupSnapshot = {
  before: {
    chatLatencyMs: number | null;
    embedLatencyMs: number | null;
  };
  after: RagOllamaWarmupResult;
};

export type RagOllamaWarmupResponse = {
  success: boolean;
  data?: RagOllamaWarmupResult;
  error?: { message?: string };
};

export type FullTranslateRunStateSummary = {
  runId: string;
  createdAt: string | null;
  updatedAt: string | null;
  selectedCount: number;
  processedCount: number;
  pendingCount: number;
  nextIndex: number;
  windowSize: number | null;
  hasInFlightWindow: boolean;
  approvedCount: number;
  skippedApprovalCount: number;
  failedJobCount: number;
  stopReason: string | null;
  done: boolean;
  canResume: boolean;
  statePath: string;
  reportPath: string;
  jsonReportPath: string;
};

export type FullTranslateReportSummary = {
  runId?: string;
  generatedAt?: string;
  selectedCount?: number;
  processedCount?: number;
  pendingFutureCount?: number;
  approvedCount?: number;
  skippedApprovalCount?: number;
  failedJobCount?: number;
  stopReason?: string | null;
  actionCounts?: Record<string, number>;
  manualReviewRows?: unknown[];
};

type FullTranslateStopRequest = {
  runId: string;
  mode: 'after_current_window';
  reason: string;
  requestedAt: string;
  requestedBy: string;
};

type FullTranslateDefaults = {
  limit: number;
  windowSize: number;
  translateChunkSize: number;
  evaluateChunkSize: number;
  rowTimeoutMs: number;
  evaluationMode: 'quality' | 'balanced' | 'latency' | 'deep';
  maxLlmOptions: number;
  deepReviewLimit: number;
};

export type FullTranslateStatusSnapshot = {
  liveJob: OpsJobRow | null;
  latestJob: OpsJobRow | null;
  latestState: FullTranslateRunStateSummary | null;
  latestReport: FullTranslateReportSummary | null;
  latestStopRequest: FullTranslateStopRequest | null;
  defaults: FullTranslateDefaults;
};

export type FullTranslateStatusResponse = {
  success: boolean;
  message?: string;
  data?: FullTranslateStatusSnapshot;
  error?: { message?: string };
};

export type FullTranslateStartResponse = {
  success: boolean;
  message?: string;
  data?: {
    queued: boolean;
    existingJobId?: string;
    jobId: string;
    runId: string | null;
    resumed: boolean;
    status: FullTranslateStatusSnapshot;
  };
  error?: { message?: string };
};

export type FullTranslateStopResponse = {
  success: boolean;
  message?: string;
  data?: {
    stopRequested: boolean;
    runId: string | null;
    stopRequest: FullTranslateStopRequest | null;
    status: FullTranslateStatusSnapshot;
  };
  error?: { message?: string };
};
