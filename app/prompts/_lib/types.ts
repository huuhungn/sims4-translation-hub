export type PromptTemplate = {
  id: string;
  modelName: string;
  evaluationPrompt: string;
  fallbackPrompt: string;
  updatedAt: string;
};

export type ChatProviderName = 'ollama' | 'openmodel' | '9router';

export type OllamaModelsPayload = {
  success: boolean;
  models?: string[];
  configuredChatModel?: string;
  evaluationChatModel?: string;
  translationDraftModel?: string;
  translationDraftProfile?: string;
  chatProviderOrder?: ChatProviderName[];
  activeChatProvider?: ChatProviderName;
  runtimeChatModel?: string;
  evaluationRuntimeModel?: string;
  translationDraftRuntimeModel?: string;
  ollamaChatModel?: string;
  ollamaReachable?: boolean;
  ollamaError?: string | null;
};

type RagEvidencePreview = {
  id: string;
  kind: string;
  trustLevel: string;
  sourceLabel: string;
  referenceText: string;
  vietnameseText?: string | null;
  fusionScore?: number;
  rationale?: string;
};

export type ContextPreview = {
  translation?: {
    id: number;
    instanceId: string;
    dlcTag?: string | null;
    englishText: string;
  };
  contextPack?: {
    sourceMeta: string;
    formatRules: string;
    glossaryText: string;
    approvedMemory: string;
    crossLocaleExactReferences: string;
    dictionaryContext: string;
    candidateMemory: string;
    pronounContext: string;
    selectedEvidence?: RagEvidencePreview[];
    evidenceWarnings?: string[];
    rerankUsed?: boolean;
    retrievalTrace?: {
      retrievalVersion: string;
      latencyMs: number;
      rerank: {
        used: boolean;
        reason: string | null;
        warning: string | null;
        latencyMs: number;
      };
    };
  };
  renderedFallbackPrompt?: string;
};

export type DictionaryIndexStatus = {
  totalDictionaryRows?: number;
  dictionaryRows: number;
  embeddingRows: number;
  indexedSources: number;
  missingSources: number;
  coveragePercent: number;
  embeddingModel: string;
  vectorLocales?: string[];
  isAllLocaleVectorIndex?: boolean;
  isVectorReady: boolean;
  embeddingInputVersion?: string;
  currentIndexedSources?: number;
  staleSources?: number;
  byVersion?: DictionaryIndexVersionBreakdown[];
  sanitizerSummary?: {
    currentVersion: string;
    currentIndexedSources: number;
    currentEmbeddingRows: number;
    staleSources: number;
    staleEmbeddingRows: number;
    legacyEmbeddingRows: number;
    currentCoveragePercent: number;
  };
  byLocale?: DictionaryIndexBreakdown[];
  byPack?: DictionaryIndexBreakdown[];
  queueStatus?: DictionaryIndexQueueStatus;
  preflight?: RagHealthReport;
  operationalStatus?: DictionaryIndexOperationalStatus;
  currentRun?: DictionaryIndexRunSummary | null;
  latestRun?: DictionaryIndexRunSummary | null;
  resumableRun?: DictionaryIndexRunSummary | null;
  effectiveProgress?: DictionaryEffectiveProgress;
  missingDiagnostics?: DictionaryMissingDiagnostics;
  resetAvailability?: DictionaryResetAvailability;
};

type DictionaryIndexRunSummary = {
  runId: string;
  status: 'queued' | 'running' | 'stopping' | 'completed' | 'paused' | 'failed' | 'stopped';
  mode: string;
  localeScope: string;
  packScope: string | null;
  cursor: string | null;
  currentSourceId: string | null;
  batchSize: number;
  totalSources: number;
  fetched: number;
  processed: number;
  indexed: number;
  skipped: number;
  removed: number;
  failed: number;
  progressPercent: number;
  lastError: string | null;
  stoppedReason: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type DictionaryEffectiveProgress = {
  totalIndexableSources: number;
  indexedSources: number;
  quarantinedSources: number;
  retryableFailureSources: number;
  lowInformationSources: number;
  skippedRunSources: number;
  removedRunSources: number;
  failedRunSources: number;
  processedEffective: number;
  pendingSources: number;
  coveragePercent: number;
  effectiveProcessedPercent: number;
};

type DictionaryMissingDiagnostics = {
  missingSources: number;
  rawMissingSources?: number;
  pendingIndexableSources: number;
  effectivePendingSources?: number;
  hasActionableMissingSources?: boolean;
  lowInformationSources: number;
  quarantinedSources: number;
  retryableFailureSources: number;
  staleVersionSources: number;
  skippedRunSources: number;
  queuedOrRunning: boolean;
  queueHasActiveWork?: boolean;
  staleQueuedRunRecord?: boolean;
  currentRunStatus: string | null;
  currentRunId: string | null;
  samples?: DictionaryMissingDiagnosticsSamples;
};

export type DictionaryMissingDiagnosticsSample = {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  locale: string;
  sourceTextPreview: string;
  reason: string;
  errorCode?: string | null;
  retryable?: boolean | null;
  runId?: string | null;
  embeddingInputVersion?: string | null;
};

export type DictionaryMissingDiagnosticsSamples = {
  pendingIndexable?: DictionaryMissingDiagnosticsSample[];
  retryableFailures?: DictionaryMissingDiagnosticsSample[];
  quarantinedFailures?: DictionaryMissingDiagnosticsSample[];
  staleVersion?: DictionaryMissingDiagnosticsSample[];
  lowInformationSkipped?: DictionaryMissingDiagnosticsSample[];
};

export type DictionaryResetAvailability = {
  canReset: boolean;
  blockers: string[];
  activeJobs: number;
  queuedJobs: number;
  staleActiveJobs?: number;
  stopRequestedActiveJobs?: number;
};

export type DictionaryResetScope = 'all' | 'model';

export type DictionaryMetricTone = 'emerald' | 'amber' | 'rose' | 'blue' | 'sky' | 'slate';

export type ActionTone = 'neutral' | 'blue' | 'emerald' | 'amber' | 'rose' | 'purple' | 'cyan' | 'orange';

export type PreflightChecklistItem = {
  label: string;
  ok: boolean;
  detail: string;
  description?: string;
};

export type DictionaryIndexFailureSummary = {
  totalFailures: number;
  retryableFailures: number;
  quarantinedFailures: number;
  recentFailures: Array<{
    sourceId: string;
    runId: string;
    locale: string;
    pack: string;
    errorCode: string;
    errorMessage: string;
    retryable: boolean;
    attempts: number;
    lastSeenAt: string;
    sourceTextPreview?: string | null;
    embeddingTextPreview?: string | null;
    embeddingInputVersion?: string | null;
    sanitizerWarnings?: string[];
  }>;
  byErrorCode: Array<{
    errorCode: string;
    count: number;
  }>;
};

export type GlossarySeedPreview = {
  dryRun: boolean;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  toInsert?: Array<{
    englishTerm: string;
    vietnameseTerm: string;
    rulesContext: string;
    isLocked?: boolean;
  }>;
  toUpdate?: Array<{
    englishTerm: string;
    vietnameseTerm: string;
    previousVietnameseTerm: string;
    rulesContext: string;
    previousRulesContext: string | null;
    isLocked?: boolean;
    previousIsLocked: boolean;
  }>;
  preservedManual?: Array<{
    englishTerm: string;
    currentVietnameseTerm: string;
    recommendedVietnameseTerm: string;
    createdBy: string;
    reason: string;
  }>;
  alreadyPresent?: string[];
  skippedAmbiguous?: Array<{
    englishTerm: string;
    reason: string;
  }>;
  affectedRows?: Array<{
    englishTerm: string;
    approvedCount: number;
    reviewCount: number;
    totalCount: number;
  }>;
};

type GlossaryImpactSeverity = 'ok' | 'needs_review' | 'approved_review';
export type GlossaryImpactFilter = 'all' | 'approved_issues' | 'needs_canonical' | 'not_scored' | 'operational_timeout';
export type GlossaryImpactRecommendedAction =
  | 'keep'
  | 'edit_candidate'
  | 'generate_ai_translate'
  | 'deep_evaluate_again'
  | 'manual_review';

export type GlossaryImpactEvaluationEvidence = {
  scoreState: 'scored' | 'not_scored' | 'missing';
  latestMode: string;
  thinkingEnabled: boolean | null;
  optionKey: string | null;
  scorePercent: number | null;
  scoreStatus: 'scored' | 'not_scored' | 'missing';
  qualityVerdict: string | null;
  recommendedTextPreview: string | null;
  hardBlockers: string[];
  glossaryLockedMissing: string[];
  protectedSyntaxStatus: 'pass' | 'mismatch';
  groundingWarnings: string[];
  qualityWarnings: string[];
  operationalWarnings: string[];
  timedOutSources: string[];
  skippedOptionalSources: string[];
  durationMs: number | null;
  recommendedNextAction: GlossaryImpactRecommendedAction;
};

export type GlossaryImpactSampleRow = {
  id: number;
  instanceId: string;
  status: string;
  pack: string;
  severity: GlossaryImpactSeverity;
  variant: string | null;
  sourcePreview: string;
  vietnamesePreview: string;
  workspaceHref: string;
  evaluationEvidence?: GlossaryImpactEvaluationEvidence | null;
};

type GlossaryImpactTermResult = {
  englishTerm: string;
  canonicalVietnamese: string;
  sourceHits: number;
  canonicalPresent: number;
  canonicalMissing: number;
  approvedReview: number;
  needsReview: number;
  variantCounts: Record<string, number>;
  approvedIssueRowIds: number[];
  needsReviewRowIds: number[];
  samples: GlossaryImpactSampleRow[];
};

export type GlossaryImpactAuditResult = {
  generatedAt: string;
  sampleLimit: number;
  terms: GlossaryImpactTermResult[];
  totals: {
    sourceHits: number;
    canonicalPresent: number;
    canonicalMissing: number;
    approvedReview: number;
    needsReview: number;
    approvedIssueRowIds: number[];
  };
};

export type DictionaryIndexOperationalStatus = {
  latestRun: DictionaryIndexRunSummary | null;
  currentRun: DictionaryIndexRunSummary | null;
  resumableRun: DictionaryIndexRunSummary | null;
  recentRuns: DictionaryIndexRunSummary[];
  failureSummary: DictionaryIndexFailureSummary;
  effectiveProgress?: DictionaryEffectiveProgress;
  resetAvailability?: DictionaryResetAvailability;
};

export type DictionaryIndexBreakdown = {
  key: string;
  dictionaryRows: number;
  embeddingRows: number;
  indexedSources: number;
  missingSources: number;
  coveragePercent: number;
};

type DictionaryIndexVersionBreakdown = {
  key: string;
  embeddingRows: number;
  indexedSources: number;
  isCurrent: boolean;
};

type DictionaryIndexQueueStatus = {
  jobs: Array<{
    id: string;
    status: string;
    attemptsMade?: number;
    progress: unknown;
    failedReason?: string | null;
    previousAttemptError?: string | null;
    cancelRequested?: boolean;
    createdAt: string | null;
    processedAt: string | null;
    finishedAt: string | null;
    ageMs?: number | null;
    durationMs?: number | null;
  }>;
  total: number;
  limit: number;
  queueHealth: {
    active: number;
    waiting: number;
    delayed?: number;
    failed: number;
    completed: number;
  };
};

export type DictionaryReindexResponse = {
  success: boolean;
  data?: {
    queued: boolean;
    queue: string;
    job: {
      id: string | null;
      name: string;
    } | null;
    batchLimit: number;
    preflight?: RagHealthReport;
    run?: DictionaryIndexRunSummary;
    status: DictionaryIndexStatus;
  };
  error?: {
    message?: string;
  };
};

export type RagHealthReport = {
  checkedAt: string;
  canQueueDictionaryReindex: boolean;
  blockers: string[];
  warnings: string[];
  memoryTrustState: 'bootstrap' | 'trusted';
  memoryTrustReasons: string[];
  recommendedNextActions: string[];
  ollama: {
    ok: boolean;
    baseUrl: string;
    embeddingModel: string;
    expectedEmbeddingDimensions?: number;
    observedEmbeddingDimensions?: number | null;
    modelExists: boolean;
    embeddingSmokeTest?: boolean;
    error: string | null;
  };
  dictionaryWorker: {
    ok: boolean;
    lastSeenAt: string | null;
    ageMs: number | null;
    staleAfterMs: number;
    error: string | null;
  };
  dictionaryIndex: DictionaryIndexStatus;
  dictionaryIndexRuns?: DictionaryIndexOperationalStatus;
  failureSummary?: DictionaryIndexFailureSummary;
  dictionaryQueue: {
    queueHealth: {
      active: number;
      waiting: number;
      delayed?: number;
      failed: number;
      completed: number;
    };
  };
  semanticMemory: {
    semanticMemoryRows: number;
    approvedTranslations: number;
    missingApprovedMemory: number;
    queueHealth: {
      active: number;
      waiting: number;
      failed: number;
      completed: number;
    };
  };
  semanticBackfill?: {
    recommended: boolean;
    missingApprovedMemory: number;
    suggestedLimit: number;
  };
  glossary: {
    totalEntries: number;
    lockedEntries: number;
    excludedEntries?: number;
    recentExcludedTerms?: string[];
  };
  scoreFreshness?: {
    evaluationVersion: string;
    promptHash: string | null;
    modelName: string;
    translationsWithScores: number;
    candidateScores: number;
    staleCandidateScores: number;
    staleTranslationsEstimate: number;
  };
  ragQuality?: {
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
      rerankFallbacks?: number;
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

export type PromptsPageMessage = { type: 'success' | 'error', text: string };

export type SetPromptsPageMessage = (message: PromptsPageMessage | null) => void;

export type LoadRagHealth = (options?: { silent?: boolean }) => Promise<RagHealthReport | null>;

export type LoadDictionaryIndexStatus = (options?: { silent?: boolean }) => Promise<void>;
