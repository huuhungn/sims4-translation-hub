'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Save, AlertCircle, CheckCircle2, Cpu, FileJson, Info, Server, RotateCcw, Eye, Database, Play, ExternalLink, Loader2, XCircle, BookOpen, Ban, Trash2, Clipboard, X, Search } from 'lucide-react';
import { AdminInfoCallout } from '@/components/admin/AdminInfoCallout';
import { cn } from '@/lib/utils';
import {
  DEFAULT_EVALUATION_PROMPT,
  DEFAULT_FALLBACK_PROMPT,
  PROMPT_RECOMMENDED_VERSION,
  PROMPT_TONE_STYLES,
  applyPromptToneStyle,
  upgradeFallbackPromptToRecommendedV41,
} from '@/lib/prompt-defaults';
import { buildPromptQualityDiagnostics, type PromptDiffPreview } from '@/lib/prompt-diagnostics';

type PromptTemplate = {
  id: string;
  modelName: string;
  evaluationPrompt: string;
  fallbackPrompt: string;
  updatedAt: string;
};

type ChatProviderName = 'ollama' | 'openmodel' | '9router';

type OllamaModelsPayload = {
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

function findPromptForModel(modelName: string, promptRows: PromptTemplate[]): PromptTemplate | null {
  const exact = promptRows.find((prompt) => prompt.modelName === modelName);
  if (exact) return exact;

  const [base, tag] = modelName.split(':', 2);
  if (base && tag && tag !== 'latest') {
    return promptRows.find((prompt) => prompt.modelName === `${base}:latest`) ?? null;
  }

  return null;
}

function formatChatProviderName(provider: ChatProviderName | null | undefined): string {
  if (provider === '9router') return '9Router';
  if (provider === 'openmodel') return 'OpenModel';
  if (provider === 'ollama') return 'Ollama';
  return 'Unknown';
}

function formatChatProviderOrder(providerOrder: ChatProviderName[] | undefined): string {
  const labels = (providerOrder ?? []).map(formatChatProviderName).filter((label) => label !== 'Unknown');
  return labels.length > 0 ? labels.join(' -> ') : 'Unknown';
}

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

type ContextPreview = {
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

type DictionaryIndexStatus = {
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

type DictionaryMissingDiagnosticsSample = {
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

type DictionaryMissingDiagnosticsSamples = {
  pendingIndexable?: DictionaryMissingDiagnosticsSample[];
  retryableFailures?: DictionaryMissingDiagnosticsSample[];
  quarantinedFailures?: DictionaryMissingDiagnosticsSample[];
  staleVersion?: DictionaryMissingDiagnosticsSample[];
  lowInformationSkipped?: DictionaryMissingDiagnosticsSample[];
};

type DictionaryResetAvailability = {
  canReset: boolean;
  blockers: string[];
  activeJobs: number;
  queuedJobs: number;
  staleActiveJobs?: number;
  stopRequestedActiveJobs?: number;
};

type DictionaryResetScope = 'all' | 'model';

type DictionaryMetricTone = 'emerald' | 'amber' | 'rose' | 'blue' | 'sky' | 'slate';

type ActionTone = 'neutral' | 'blue' | 'emerald' | 'amber' | 'rose' | 'purple' | 'cyan' | 'orange';

type PreflightChecklistItem = {
  label: string;
  ok: boolean;
  detail: string;
  description?: string;
};

type DictionaryIndexFailureSummary = {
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

const GLOSSARY_IMPACT_FILTERS: Array<{ value: GlossaryImpactFilter; label: string }> = [
  { value: 'all', label: 'All sampled' },
  { value: 'approved_issues', label: 'Approved issues' },
  { value: 'needs_canonical', label: 'Needs canonical term' },
  { value: 'not_scored', label: 'Not scored' },
  { value: 'operational_timeout', label: 'Operational timeout' },
];
const GLOSSARY_IMPACT_QUEUE_STORAGE_PREFIX = 'sims4.glossaryImpactReview.nextIndex';
const GLOSSARY_IMPACT_BATCH_STORAGE_PREFIX = 'sims4.glossaryImpactReview.batchIndex';
const GLOSSARY_IMPACT_TRANSLATE_STORAGE_PREFIX = 'sims4.glossaryImpactReview.translateIndex';
const GLOSSARY_IMPACT_BATCH_SIZE = 10;

type GlossarySeedPreview = {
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
type GlossaryImpactFilter = 'all' | 'approved_issues' | 'needs_canonical' | 'not_scored' | 'operational_timeout';
type GlossaryImpactRecommendedAction =
  | 'keep'
  | 'edit_candidate'
  | 'generate_ai_translate'
  | 'deep_evaluate_again'
  | 'manual_review';

type GlossaryImpactEvaluationEvidence = {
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

type GlossaryImpactSampleRow = {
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

type GlossaryImpactAuditResult = {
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

type DictionaryIndexOperationalStatus = {
  latestRun: DictionaryIndexRunSummary | null;
  currentRun: DictionaryIndexRunSummary | null;
  resumableRun: DictionaryIndexRunSummary | null;
  recentRuns: DictionaryIndexRunSummary[];
  failureSummary: DictionaryIndexFailureSummary;
  effectiveProgress?: DictionaryEffectiveProgress;
  resetAvailability?: DictionaryResetAvailability;
};

type DictionaryIndexBreakdown = {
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

type DictionaryReindexResponse = {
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

type RagHealthReport = {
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

export default function PromptsPage() {
  const [activeField, setActiveField] = useState<'evaluation' | 'fallback'>('fallback');
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [promptConfigLoaded, setPromptConfigLoaded] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [runtimeModelInfo, setRuntimeModelInfo] = useState<{
    configuredChatModel: string;
    evaluationChatModel: string;
    translationDraftModel: string;
    translationDraftProfile: string;
    chatProviderOrder: ChatProviderName[];
    activeChatProvider: ChatProviderName | null;
    runtimeChatModel: string;
    evaluationRuntimeModel: string;
    translationDraftRuntimeModel: string;
    ollamaChatModel: string;
    ollamaReachable: boolean;
    ollamaError: string | null;
  }>({
    configuredChatModel: 'gemma4:e4b',
    evaluationChatModel: 'gemma4:e4b',
    translationDraftModel: 'gemma4:e4b',
    translationDraftProfile: 'auto',
    chatProviderOrder: ['ollama'],
    activeChatProvider: 'ollama',
    runtimeChatModel: 'gemma4:e4b',
    evaluationRuntimeModel: 'gemma4:e4b',
    translationDraftRuntimeModel: 'gemma4:e4b',
    ollamaChatModel: 'gemma4:e4b',
    ollamaReachable: false,
    ollamaError: null,
  });
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [evalPrompt, setEvalPrompt] = useState('');
  const [fallbackPrompt, setFallbackPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  const [copyingRuntimePrompt, setCopyingRuntimePrompt] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [indexLoading, setIndexLoading] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [ragHealthLoading, setRagHealthLoading] = useState(false);
  const [runningQualityEval, setRunningQualityEval] = useState(false);
  const [seedingGlossary, setSeedingGlossary] = useState(false);
  const [glossarySeedPreview, setGlossarySeedPreview] = useState<GlossarySeedPreview | null>(null);
  const [glossaryImpactAudit, setGlossaryImpactAudit] = useState<GlossaryImpactAuditResult | null>(null);
  const [loadingGlossaryImpact, setLoadingGlossaryImpact] = useState(false);
  const [selectedGlossaryImpactRows, setSelectedGlossaryImpactRows] = useState<number[]>([]);
  const [glossaryImpactFilter, setGlossaryImpactFilter] = useState<GlossaryImpactFilter>('all');
  const [deepEvaluatingGlossaryRows, setDeepEvaluatingGlossaryRows] = useState(false);
  const [translatingGlossaryRows, setTranslatingGlossaryRows] = useState(false);
  const [backfillingSemantic, setBackfillingSemantic] = useState(false);
  const [stoppingRun, setStoppingRun] = useState(false);
  const [resettingDictionary, setResettingDictionary] = useState(false);
  const [retryingDictionaryFailures, setRetryingDictionaryFailures] = useState(false);
  const [resetDialogScope, setResetDialogScope] = useState<DictionaryResetScope | null>(null);
  const [resetConfirmationText, setResetConfirmationText] = useState('');
  const [contextPreview, setContextPreview] = useState<ContextPreview | null>(null);
  const [dictionaryIndex, setDictionaryIndex] = useState<DictionaryIndexStatus | null>(null);
  const [ragHealth, setRagHealth] = useState<RagHealthReport | null>(null);
  const [lastReindexJob, setLastReindexJob] = useState<{
    id: string | null;
    batchLimit: number;
    queuedAt: string;
  } | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const evaluationRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const resetConfirmationInputRef = useRef<HTMLInputElement | null>(null);
  const promptVariables = [
    '{englishText}',
    '{sourceMeta}',
    '{formatRules}',
    '{glossaryText}',
    '{approvedMemory}',
    '{crossLocaleExactReferences}',
    '{dictionaryContext}',
    '{qualityHintsText}',
    '{candidateMemory}',
    '{pronounContext}',
    '{context}',
    '{contextText}',
    '{format_instructions}',
  ];

  const selectModel = (p: PromptTemplate) => {
    setSelectedModel(p.modelName);
    setEvalPrompt(p.evaluationPrompt);
    setFallbackPrompt(p.fallbackPrompt);
    setMessage(null);
  };

  const loadPromptForTargetModel = useCallback((modelName: string, promptRows = prompts) => {
    setSelectedModel(modelName);
    const existing = findPromptForModel(modelName, promptRows);
    if (existing) {
      setEvalPrompt(existing.evaluationPrompt);
      setFallbackPrompt(existing.fallbackPrompt);
      return;
    }
    setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
    setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
  }, [prompts]);

  const refreshPrompts = useCallback(async () => {
    const response = await fetch('/api/prompts');
    const data = await response.json();
    if (data.success) {
      setPrompts(data.data);
    }
    return data;
  }, []);

  useEffect(() => {
    Promise.all([
      fetch('/api/prompts').then((res) => res.json()),
      fetch('/api/ollama/models').then((res) => res.json()),
    ])
      .then(([promptData, modelData]: [{ success: boolean; data?: PromptTemplate[] }, OllamaModelsPayload]) => {
        const loadedPrompts: PromptTemplate[] = promptData.success ? (promptData.data ?? []) : [];
        const loadedModels: string[] = modelData.success ? (modelData.models ?? []) : [];
        const configuredChatModel = modelData.configuredChatModel || 'gemma4:e4b';
        const evaluationChatModel = modelData.evaluationChatModel || configuredChatModel;
        const translationDraftModel = modelData.translationDraftModel || configuredChatModel;
        const runtimeChatModel = modelData.runtimeChatModel || configuredChatModel;
        const evaluationRuntimeModel = modelData.evaluationRuntimeModel || runtimeChatModel;
        const translationDraftRuntimeModel = modelData.translationDraftRuntimeModel || runtimeChatModel;

        setPrompts(loadedPrompts);
        setRuntimeModelInfo({
          configuredChatModel,
          evaluationChatModel,
          translationDraftModel,
          translationDraftProfile: modelData.translationDraftProfile || 'auto',
          chatProviderOrder: modelData.chatProviderOrder ?? ['ollama'],
          activeChatProvider: modelData.activeChatProvider ?? 'ollama',
          runtimeChatModel,
          evaluationRuntimeModel,
          translationDraftRuntimeModel,
          ollamaChatModel: modelData.ollamaChatModel || configuredChatModel,
          ollamaReachable: modelData.ollamaReachable ?? false,
          ollamaError: modelData.ollamaError ?? null,
        });
        setAvailableModels([
          ...new Set([
            configuredChatModel,
            evaluationChatModel,
            translationDraftModel,
            runtimeChatModel,
            evaluationRuntimeModel,
            translationDraftRuntimeModel,
            ...loadedModels,
            ...loadedPrompts.map((prompt) => prompt.modelName),
          ].filter((model): model is string => typeof model === 'string' && model.length > 0)),
        ]);
        setPromptConfigLoaded(true);

        const initialModel = configuredChatModel || loadedModels[0] || 'gemma4:e4b';
        setSelectedModel(initialModel);
        const existing = findPromptForModel(initialModel, loadedPrompts);
        if (existing) {
          setEvalPrompt(existing.evaluationPrompt);
          setFallbackPrompt(existing.fallbackPrompt);
        } else {
          setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
          setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
        }
      })
      .catch(() => {
        setSelectedModel('gemma4:e4b');
        setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
        setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
        setPromptConfigLoaded(true);
      });
  }, []);

  const loadDictionaryIndexStatus = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!options.silent) {
      setIndexLoading(true);
    }

    try {
      const response = await fetch('/api/dictionary/reference-reindex');
      const data = await response.json();
      if (data.success) {
        setDictionaryIndex(data.data);
        if (data.data?.preflight) {
          setRagHealth(data.data.preflight);
        }
      }
    } catch {
      // Status is diagnostic; prompt editing should remain usable if it fails.
    } finally {
      if (!options.silent) {
        setIndexLoading(false);
      }
    }
  }, []);

  const loadRagHealth = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!options.silent) {
      setRagHealthLoading(true);
    }

    try {
      const response = await fetch('/api/ai/rag-health');
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to load RAG health.' });
        return null;
      }

      setRagHealth(data.data);
      setDictionaryIndex((current) => ({
        ...(current ?? data.data.dictionaryIndex),
        ...data.data.dictionaryIndex,
        operationalStatus: data.data.dictionaryIndexRuns,
      }));
      if (!options.silent) {
        setMessage({
          type: data.data.canQueueDictionaryReindex ? 'success' : 'error',
          text: data.data.canQueueDictionaryReindex
            ? 'Preflight passed. Dictionary reindex can be queued safely.'
            : `Preflight blocked: ${data.data.blockers?.join(' | ') || 'one or more checks failed.'}`,
        });
      }
      return data.data as RagHealthReport;
    } catch {
      setMessage({ type: 'error', text: 'Failed to load RAG health.' });
      return null;
    } finally {
      if (!options.silent) {
        setRagHealthLoading(false);
      }
    }
  }, []);

  const runRagQualityEval = async () => {
    setRunningQualityEval(true);
    try {
      const response = await fetch('/api/ai/rag-quality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 50, persist: true }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to run RAG quality evaluation.' });
        return;
      }

      const evaluatedCases = Number(data.data?.evaluatedCases ?? 0);
      const seededCases = Number(data.data?.seededCases ?? 0);
      const latestRunId = data.data?.latestRun?.id;
      setMessage({
        type: evaluatedCases > 0 ? 'success' : 'error',
        text: evaluatedCases > 0
          ? `RAG quality eval completed: ${evaluatedCases.toLocaleString()} case(s), ${seededCases.toLocaleString()} seeded${latestRunId ? `, run #${latestRunId}` : ''}.`
          : 'RAG quality eval completed, but no eval cases were available. Approve translations and backfill approved memory, then run quality eval again.',
      });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Failed to run RAG quality evaluation.' });
    } finally {
      setRunningQualityEval(false);
    }
  };

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadDictionaryIndexStatus();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadDictionaryIndexStatus]);

  const dictionaryQueueActive = dictionaryIndex?.queueStatus?.queueHealth.active ?? 0;
  const dictionaryQueueWaiting = dictionaryIndex?.queueStatus?.queueHealth.waiting ?? 0;
  const dictionaryQueueDelayed = dictionaryIndex?.queueStatus?.queueHealth.delayed ?? 0;

  useEffect(() => {
    if (dictionaryQueueActive + dictionaryQueueWaiting + dictionaryQueueDelayed <= 0) {
      return;
    }

    const interval = window.setInterval(() => {
      void loadDictionaryIndexStatus({ silent: true });
    }, 4000);

    return () => window.clearInterval(interval);
  }, [
    dictionaryQueueActive,
    dictionaryQueueDelayed,
    dictionaryQueueWaiting,
    loadDictionaryIndexStatus,
  ]);

  useEffect(() => {
    if (!resetDialogScope) {
      return;
    }

    const focusTimer = window.setTimeout(() => {
      resetConfirmationInputRef.current?.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!resettingDictionary) {
          setResetDialogScope(null);
          setResetConfirmationText('');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [resetDialogScope, resettingDictionary]);

  const handleSave = async () => {
    if (!selectedModel) {
      setMessage({ type: 'error', text: 'Model name is required.' });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: selectedModel,
          evaluationPrompt: evalPrompt,
          fallbackPrompt: fallbackPrompt,
        })
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: 'Prompts saved securely. Pipeline will reflect changes immediately.' });
        void refreshPrompts();
        void loadRagHealth({ silent: true });
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to save.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Network error.' });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 5000);
    }
  };

  const resetToRecommendedPrompt = () => {
    setEvalPrompt(DEFAULT_EVALUATION_PROMPT);
    setFallbackPrompt(DEFAULT_FALLBACK_PROMPT);
    setMessage({ type: 'success', text: `Loaded Recommended ${PROMPT_RECOMMENDED_VERSION}. Save to apply it to this model.` });
  };

  const applyBalancedToneStyle = () => {
    setFallbackPrompt((current) => applyPromptToneStyle(current, 'balanced'));
    setMessage({ type: 'success', text: `Added the ${PROMPT_TONE_STYLES.balanced.label} tone style. Save to apply it to this model.` });
  };

  const applyRecommendedPromptVersion = async () => {
    if (!selectedModel) {
      setMessage({ type: 'error', text: 'Model name is required before applying the recommended prompt.' });
      return;
    }

    setSaving(true);
    try {
      const evaluationPromptToSave = evalPrompt.trim().length > 0 ? evalPrompt : DEFAULT_EVALUATION_PROMPT;
      const fallbackPromptToSave = upgradeFallbackPromptToRecommendedV41(fallbackPrompt);
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: selectedModel,
          evaluationPrompt: evaluationPromptToSave,
          fallbackPrompt: fallbackPromptToSave,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error || `Failed to apply Recommended ${PROMPT_RECOMMENDED_VERSION}.` });
        return;
      }

      setEvalPrompt(evaluationPromptToSave);
      setFallbackPrompt(fallbackPromptToSave);
      await refreshPrompts();
      await loadRagHealth({ silent: true });
      setMessage({
        type: 'success',
        text: `Applied fallback Recommended ${PROMPT_RECOMMENDED_VERSION} while preserving this model's evaluation prompt. Existing scores may now be stale; re-run Evaluate before trusting Recommended or auto-approve.`,
      });
    } catch {
      setMessage({ type: 'error', text: `Failed to apply Recommended ${PROMPT_RECOMMENDED_VERSION}.` });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 7000);
    }
  };

  const createRuntimePromptConfigFromAlias = async () => {
    const runtimeModel = runtimeModelInfo.configuredChatModel;
    const aliasPrompt = findPromptForModel(runtimeModel, prompts);
    if (!runtimeModel || !aliasPrompt || aliasPrompt.modelName === runtimeModel) {
      setMessage({ type: 'error', text: 'No alias prompt is available to copy into the runtime model.' });
      return;
    }

    setCopyingRuntimePrompt(true);
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: runtimeModel,
          evaluationPrompt: aliasPrompt.evaluationPrompt,
          fallbackPrompt: aliasPrompt.fallbackPrompt,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error || `Failed to create prompt config for ${runtimeModel}.` });
        return;
      }

      const refreshed = await refreshPrompts();
      const refreshedPrompts: PromptTemplate[] = refreshed.success ? (refreshed.data ?? []) : [];
      loadPromptForTargetModel(runtimeModel, refreshedPrompts);
      await loadRagHealth({ silent: true });
      setMessage({
        type: 'success',
        text: `Created prompt config for ${runtimeModel} from ${aliasPrompt.modelName}. Runtime prompts now have an exact model match.`,
      });
    } catch {
      setMessage({ type: 'error', text: `Failed to create prompt config for ${runtimeModel}.` });
    } finally {
      setCopyingRuntimePrompt(false);
      setTimeout(() => setMessage(null), 7000);
    }
  };

  const loadContextPreview = async () => {
    setPreviewLoading(true);
    try {
      const response = await fetch('/api/ai/context-preview');
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to load context preview.' });
        return;
      }

      setContextPreview(data.data);
    } catch {
      setMessage({ type: 'error', text: 'Failed to load context preview.' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const queueDictionaryReindex = async (mode: 'new' | 'resume' | 'stale' = 'new', runId?: string) => {
    setReindexing(true);
    try {
      const preflight = await loadRagHealth({ silent: true });
      if (!preflight?.canQueueDictionaryReindex) {
        setMessage({
          type: 'error',
          text: preflight?.blockers?.length
            ? `Reindex blocked: ${preflight.blockers.join(' | ')}`
            : 'Reindex blocked: RAG preflight did not pass.',
        });
        return;
      }

      const response = await fetch('/api/dictionary/reference-reindex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, runId }),
      });
      const data = (await response.json()) as DictionaryReindexResponse;
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to queue dictionary reindex.' });
        return;
      }

      if (data.data?.status) {
        setDictionaryIndex(data.data.status);
      }
      if (data.data?.preflight) {
        setRagHealth(data.data.preflight);
      }
      setLastReindexJob({
        id: data.data?.job?.id ?? null,
        batchLimit: data.data?.batchLimit ?? 25,
        queuedAt: new Date().toISOString(),
      });
      setMessage({
        type: 'success',
        text:
          mode === 'resume'
            ? 'Dictionary vector reindex resume queued. This panel will auto-refresh while jobs are running.'
            : 'Dictionary vector reindex queued. This panel will auto-refresh while jobs are running.',
      });
      void loadDictionaryIndexStatus({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Failed to queue dictionary reindex.' });
    } finally {
      setReindexing(false);
    }
  };

  const stopDictionaryRun = async (runId: string) => {
    setStoppingRun(true);
    try {
      const response = await fetch(`/api/dictionary/reference-reindex/runs/${encodeURIComponent(runId)}/stop`, {
        method: 'POST',
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to stop dictionary reindex run.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Dictionary reindex stop requested: ${Number(data.data?.activeJobsSignaled ?? 0).toLocaleString()} active batch(es) signaled, ${Number(data.data?.queuedJobsRemoved ?? 0).toLocaleString()} queued batch(es) removed.`,
      });
      void loadDictionaryIndexStatus({ silent: true });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Failed to stop dictionary reindex run.' });
    } finally {
      setStoppingRun(false);
    }
  };

  const copyDictionaryFailureIds = async () => {
    const failures = dictionaryOperations?.failureSummary?.recentFailures ?? ragHealth?.failureSummary?.recentFailures ?? [];
    try {
      await navigator.clipboard.writeText(failures.map((failure) => failure.sourceId).join('\n'));
      setMessage({ type: 'success', text: `Copied ${failures.length.toLocaleString()} recent failure source ID(s).` });
    } catch {
      setMessage({ type: 'error', text: 'Failed to copy failure source IDs.' });
    }
  };

  const copyDictionaryFailureJson = async () => {
    const failures = dictionaryOperations?.failureSummary?.recentFailures ?? ragHealth?.failureSummary?.recentFailures ?? [];
    try {
      await navigator.clipboard.writeText(JSON.stringify(failures, null, 2));
      setMessage({ type: 'success', text: `Copied ${failures.length.toLocaleString()} recent failure record(s) as JSON.` });
    } catch {
      setMessage({ type: 'error', text: 'Failed to copy failure JSON.' });
    }
  };

  const retryDictionaryNanFailures = async () => {
    setRetryingDictionaryFailures(true);
    try {
      const response = await fetch('/api/dictionary/reference-reindex/failures/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          errorCode: 'embedding_non_finite',
          retryable: false,
          limit: 100,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to retry quarantined dictionary sources.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Retry queued for ${Number(data.data?.queuedCount ?? 0).toLocaleString()} quarantined NaN source(s).`,
      });
      void loadDictionaryIndexStatus({ silent: true });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Failed to retry quarantined dictionary sources.' });
    } finally {
      setRetryingDictionaryFailures(false);
    }
  };

  const openDictionaryResetDialog = (scope: DictionaryResetScope) => {
    setResetConfirmationText('');
    setResetDialogScope(scope);
    setMessage(null);
  };

  const closeDictionaryResetDialog = () => {
    if (resettingDictionary) return;
    setResetDialogScope(null);
    setResetConfirmationText('');
  };

  const resetDictionaryVectorIndex = async (scope: DictionaryResetScope, confirmation: string) => {
    const expectedConfirmation = scope === 'all'
      ? 'RESET_DICTIONARY_VECTOR_INDEX'
      : (dictionaryIndex?.embeddingModel ?? '');
    if (confirmation !== expectedConfirmation) return;

    setResettingDictionary(true);
    try {
      const response = await fetch('/api/dictionary/reference-reindex/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          model: dictionaryIndex?.embeddingModel,
          confirmation,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to reset dictionary vector data.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Dictionary vector reset complete: ${Number(data.data?.embeddingsDeleted ?? 0).toLocaleString()} embeddings, ${Number(data.data?.failuresDeleted ?? 0).toLocaleString()} failures, ${Number(data.data?.runsDeleted ?? 0).toLocaleString()} runs deleted.`,
      });
      void loadDictionaryIndexStatus({ silent: true });
      void loadRagHealth({ silent: true });
      setResetDialogScope(null);
      setResetConfirmationText('');
    } catch {
      setMessage({ type: 'error', text: 'Failed to reset dictionary vector data.' });
    } finally {
      setResettingDictionary(false);
    }
  };

  const seedRecommendedGlossary = async (dryRun: boolean = false) => {
    setSeedingGlossary(true);
    try {
      const response = await fetch('/api/glossary/seed-recommended', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': 'admin@sims4.local',
        },
        body: JSON.stringify({ dryRun }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to seed glossary.' });
        return;
      }

      setGlossarySeedPreview(data.data);
      if (dryRun) {
        setMessage({
          type: 'success',
          text: `Glossary seed dry-run: ${(data.data.toInsert?.length ?? 0).toLocaleString()} to insert, ${(data.data.toUpdate?.length ?? 0).toLocaleString()} system rows to update, ${(data.data.preservedManual?.length ?? 0).toLocaleString()} manual rows preserved, ${(data.data.skippedAmbiguous?.length ?? 0).toLocaleString()} skipped as ambiguous.`,
        });
      } else {
        setMessage({
          type: 'success',
          text: `Glossary seed finished: ${data.data.createdCount} created, ${data.data.updatedCount} updated, ${data.data.skippedCount} skipped.`,
        });
        void loadRagHealth({ silent: true });
      }
    } catch {
      setMessage({ type: 'error', text: 'Failed to seed glossary.' });
    } finally {
      setSeedingGlossary(false);
    }
  };

  const loadGlossaryImpactAudit = async () => {
    setLoadingGlossaryImpact(true);
    try {
      const response = await fetch('/api/glossary/impact-audit?sampleLimit=20&includeEvidence=true');
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to load glossary impact audit.' });
        return;
      }
      setGlossaryImpactAudit(data.data);
      setSelectedGlossaryImpactRows([]);
      const approvedRows = Number(data.data?.totals?.approvedReview ?? 0);
      const needsReviewRows = Number(data.data?.totals?.needsReview ?? 0);
      setMessage({
        type: 'success',
        text: `Glossary impact audit loaded: ${approvedRows.toLocaleString()} approved row(s), ${needsReviewRows.toLocaleString()} non-approved row(s) need review.`,
      });
    } catch {
      setMessage({ type: 'error', text: 'Failed to load glossary impact audit.' });
    } finally {
      setLoadingGlossaryImpact(false);
    }
  };

  const toggleGlossaryImpactRow = (translationId: number) => {
    setSelectedGlossaryImpactRows((current) =>
      current.includes(translationId)
        ? current.filter((id) => id !== translationId)
        : [...current, translationId]
    );
  };

  const selectGlossaryImpactRows = (translationIds: number[]) => {
    setSelectedGlossaryImpactRows([...new Set(translationIds)].slice(0, 50));
  };

  const openNextGlossaryImpactIssue = () => {
    if (filteredGlossaryImpactRows.length === 0) {
      setMessage({ type: 'error', text: 'No visible glossary issue is available for the active filter.' });
      return;
    }

    const storageKey = getGlossaryImpactQueueStorageKey(glossaryImpactFilter);
    const rawIndex = window.sessionStorage.getItem(storageKey);
    const previousIndex = rawIndex === null ? -1 : Number(rawIndex);
    const nextIndex = Number.isFinite(previousIndex)
      ? (Math.floor(previousIndex) + 1) % filteredGlossaryImpactRows.length
      : 0;
    const nextRow = filteredGlossaryImpactRows[nextIndex] ?? filteredGlossaryImpactRows[0];
    window.sessionStorage.setItem(storageKey, String(nextIndex));
    window.location.assign(nextRow.workspaceHref);
  };

  const copyVisibleGlossaryImpactRowIds = async () => {
    if (filteredGlossaryImpactRows.length === 0) {
      setMessage({ type: 'error', text: 'No visible glossary row IDs to copy for the active filter.' });
      return;
    }

    const rowIds = filteredGlossaryImpactRows.map((row) => row.id).join(',');
    try {
      await navigator.clipboard.writeText(rowIds);
      setMessage({
        type: 'success',
        text: `Copied ${filteredGlossaryImpactRows.length.toLocaleString()} visible glossary row ID(s) for ${glossaryImpactFilter.replace(/_/g, ' ')}.`,
      });
    } catch {
      setMessage({ type: 'error', text: 'Failed to copy visible glossary row IDs.' });
    }
  };

  const queueGlossaryImpactDeepEvaluate = async (translationIds: number[], label: string) => {
    const uniqueTranslationIds = [...new Set(translationIds)].slice(0, 50);
    if (uniqueTranslationIds.length === 0) {
      setMessage({ type: 'error', text: 'Select at least one glossary impact row before Deep Evaluate.' });
      return false;
    }

    setDeepEvaluatingGlossaryRows(true);
    try {
      const response = await fetch('/api/workspace/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          translationIds: uniqueTranslationIds,
          autoApprove: false,
          forceApprove: false,
          evaluationMode: 'deep',
          chunkSize: 1,
          rowTimeoutMs: 600000,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to queue Deep Evaluate.' });
        return false;
      }
      setMessage({
        type: 'success',
        text: `Deep Evaluate queued for ${uniqueTranslationIds.length.toLocaleString()} ${label} row(s). It is evaluate-only and will not approve rows.`,
      });
      return true;
    } catch {
      setMessage({ type: 'error', text: 'Failed to queue Deep Evaluate.' });
      return false;
    } finally {
      setDeepEvaluatingGlossaryRows(false);
    }
  };

  const deepEvaluateSelectedGlossaryRows = async () => {
    const queued = await queueGlossaryImpactDeepEvaluate(selectedGlossaryImpactRows, 'selected glossary');
    if (queued) {
      setSelectedGlossaryImpactRows([]);
    }
  };

  const deepEvaluateNextGlossaryImpactBatch = async () => {
    if (filteredGlossaryImpactRows.length === 0) {
      setMessage({ type: 'error', text: 'No visible glossary issue is available for the active filter.' });
      return;
    }

    const storageKey = getGlossaryImpactBatchStorageKey(glossaryImpactFilter);
    const rawIndex = window.sessionStorage.getItem(storageKey);
    const previousIndex = rawIndex === null ? -1 : Number(rawIndex);
    const startIndex = Number.isFinite(previousIndex)
      ? (Math.floor(previousIndex) + 1) % filteredGlossaryImpactRows.length
      : 0;
    const batchRows = collectGlossaryImpactBatchRows(
      filteredGlossaryImpactRows,
      startIndex,
      GLOSSARY_IMPACT_BATCH_SIZE
    );
    const queued = await queueGlossaryImpactDeepEvaluate(
      batchRows.map((row) => row.id),
      `${getGlossaryImpactFilterLabel(glossaryImpactFilter).toLowerCase()} batch`
    );
    if (queued) {
      const lastBatchRow = batchRows.at(-1);
      const lastIndex = lastBatchRow
        ? filteredGlossaryImpactRows.findIndex((row) => row.id === lastBatchRow.id)
        : startIndex;
      window.sessionStorage.setItem(storageKey, String(Math.max(0, lastIndex)));
    }
  };

  const queueGlossaryImpactAiTranslate = async (translationIds: number[], label: string) => {
    const uniqueTranslationIds = [...new Set(translationIds)].slice(0, 50);
    if (uniqueTranslationIds.length === 0) {
      setMessage({ type: 'error', text: 'No visible glossary row needs AI Translate before review.' });
      return false;
    }

    setTranslatingGlossaryRows(true);
    try {
      const response = await fetch('/api/workspace/batch-translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ translationIds: uniqueTranslationIds }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to queue AI Translate.' });
        return false;
      }
      const acceptedCount = Number(data.data?.acceptedCount ?? uniqueTranslationIds.length);
      const skippedCount = Number(data.data?.skippedCount ?? 0);
      setMessage({
        type: 'success',
        text: `AI Translate queued for ${acceptedCount.toLocaleString()} ${label} row(s); ${skippedCount.toLocaleString()} already queued/skipped. Deep Evaluate after suggestions finish.`,
      });
      return true;
    } catch {
      setMessage({ type: 'error', text: 'Failed to queue AI Translate.' });
      return false;
    } finally {
      setTranslatingGlossaryRows(false);
    }
  };

  const translateNextGlossaryImpactBatch = async () => {
    const translateRows = filteredGlossaryImpactRows.filter(isGlossaryImpactTranslateCandidate);
    if (translateRows.length === 0) {
      setMessage({
        type: 'error',
        text: 'No visible glossary row needs AI Translate. Use Deep Evaluate for rows that already have candidates.',
      });
      return;
    }

    const storageKey = getGlossaryImpactTranslateStorageKey(glossaryImpactFilter);
    const rawIndex = window.sessionStorage.getItem(storageKey);
    const previousIndex = rawIndex === null ? -1 : Number(rawIndex);
    const startIndex = Number.isFinite(previousIndex)
      ? (Math.floor(previousIndex) + 1) % translateRows.length
      : 0;
    const batchRows = collectGlossaryImpactBatchRows(translateRows, startIndex, GLOSSARY_IMPACT_BATCH_SIZE);
    const queued = await queueGlossaryImpactAiTranslate(
      batchRows.map((row) => row.id),
      `${getGlossaryImpactFilterLabel(glossaryImpactFilter).toLowerCase()}`
    );
    if (queued) {
      const lastBatchRow = batchRows.at(-1);
      const lastIndex = lastBatchRow
        ? translateRows.findIndex((row) => row.id === lastBatchRow.id)
        : startIndex;
      window.sessionStorage.setItem(storageKey, String(Math.max(0, lastIndex)));
    }
  };

  const backfillApprovedSemanticMemory = async () => {
    setBackfillingSemantic(true);
    try {
      const currentPreflight = ragHealth ?? dictionaryIndex?.preflight ?? null;
      const suggestedLimit = currentPreflight?.semanticBackfill?.suggestedLimit ?? 100;
      const response = await fetch('/api/semantic-memory/backfill-approved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: suggestedLimit }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Failed to queue semantic memory backfill.' });
        return;
      }

      setMessage({
        type: 'success',
        text: `Semantic memory backfill queued: ${Number(data.data?.queuedCount ?? 0).toLocaleString()} job(s).`,
      });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Failed to queue semantic memory backfill.' });
    } finally {
      setBackfillingSemantic(false);
    }
  };

  const tooltipClassName =
    'absolute left-0 top-full z-20 mt-2 hidden w-80 rounded-2xl border border-border bg-white/95 p-4 text-xs font-medium normal-case tracking-normal text-muted-foreground shadow-xl backdrop-blur group-hover:block group-focus-within:block';

  const insertVariable = (variable: string) => {
    const targetField = activeField === 'evaluation' ? evaluationRef.current : fallbackRef.current;
    const currentValue = activeField === 'evaluation' ? evalPrompt : fallbackPrompt;
    const setter = activeField === 'evaluation' ? setEvalPrompt : setFallbackPrompt;

    if (!targetField) {
      setter((current) => `${current}${current.length > 0 ? '\n' : ''}${variable}`);
      return;
    }

    const start = targetField.selectionStart ?? currentValue.length;
    const end = targetField.selectionEnd ?? currentValue.length;
    const nextValue = `${currentValue.slice(0, start)}${variable}${currentValue.slice(end)}`;
    setter(nextValue);

    window.requestAnimationFrame(() => {
      const nextCaret = start + variable.length;
      targetField.focus();
      targetField.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const dictionaryQueueHealth = dictionaryIndex?.queueStatus?.queueHealth ?? {
    active: 0,
    waiting: 0,
    delayed: 0,
    failed: 0,
    completed: 0,
  };
  const dictionaryQueueJobs = dictionaryIndex?.queueStatus?.jobs ?? [];
  const dictionaryDelayedJobs = dictionaryQueueHealth.delayed ?? 0;
  const latestDictionaryJob = dictionaryQueueJobs[0] ?? null;
  const dictionaryOperations = dictionaryIndex?.operationalStatus ?? ragHealth?.dictionaryIndexRuns ?? null;
  const currentDictionaryRun = dictionaryOperations?.currentRun ?? null;
  const latestDictionaryRun = dictionaryOperations?.latestRun ?? null;
  const displayDictionaryRun = currentDictionaryRun ?? latestDictionaryRun;
  const resumableDictionaryRun = dictionaryOperations?.resumableRun ?? null;
  const dictionaryFailureSummary = dictionaryOperations?.failureSummary ?? ragHealth?.failureSummary ?? null;
  const dictionaryEffectiveProgress =
    dictionaryIndex?.effectiveProgress ??
    dictionaryOperations?.effectiveProgress ??
    ragHealth?.dictionaryIndexRuns?.effectiveProgress ??
    null;
  const sanitizerSummary = dictionaryIndex?.sanitizerSummary ?? ragHealth?.dictionaryIndex?.sanitizerSummary ?? null;
  const currentIndexedSources =
    dictionaryIndex?.currentIndexedSources ??
    sanitizerSummary?.currentIndexedSources ??
    dictionaryEffectiveProgress?.indexedSources ??
    dictionaryIndex?.indexedSources ??
    0;
  const staleIndexedSources =
    dictionaryIndex?.staleSources ??
    sanitizerSummary?.staleSources ??
    0;
  const currentSanitizerVersion =
    dictionaryIndex?.embeddingInputVersion ??
    sanitizerSummary?.currentVersion ??
    ragHealth?.dictionaryIndex?.embeddingInputVersion ??
    'dictionary-embedding-text-hygiene-v5';
  const dictionaryVectorLocales = dictionaryIndex?.isAllLocaleVectorIndex
    ? ['all dictionary locales']
    : dictionaryIndex?.vectorLocales?.length
      ? dictionaryIndex.vectorLocales
      : ['English'];
  const dictionaryVectorLocaleLabel = dictionaryVectorLocales.join(', ');
  const dictionaryReferenceOnlyLocaleRows = dictionaryIndex
    ? Math.max(0, (dictionaryIndex.totalDictionaryRows ?? dictionaryIndex.dictionaryRows) - dictionaryIndex.dictionaryRows)
    : 0;
  const dictionaryResetAvailability =
    dictionaryIndex?.resetAvailability ??
    dictionaryOperations?.resetAvailability ??
    ragHealth?.dictionaryIndexRuns?.resetAvailability ??
    null;
  const stopRequestedActiveDictionaryJobs = dictionaryQueueJobs.filter(
    (job) => job.status === 'active' && job.cancelRequested
  ).length;
  const staleStopRequestedActiveJobs = Math.max(
    dictionaryResetAvailability?.staleActiveJobs ?? 0,
    currentDictionaryRun ? 0 : stopRequestedActiveDictionaryJobs
  );
  const blockingActiveDictionaryJobs = Math.max(0, dictionaryQueueHealth.active - staleStopRequestedActiveJobs);
  const hasDictionaryIndexWork =
    blockingActiveDictionaryJobs + dictionaryQueueHealth.waiting + dictionaryDelayedJobs > 0;
  const latestDictionaryProgress =
    latestDictionaryJob?.progress && typeof latestDictionaryJob.progress === 'object'
      ? latestDictionaryJob.progress as {
          processed?: number;
          fetched?: number;
          indexed?: number;
          skipped?: number;
          failed?: number;
          currentSourceId?: string | null;
          stoppedEarly?: boolean;
          stoppedReason?: string;
        }
      : null;
  const retryableDictionaryFailures = dictionaryFailureSummary?.retryableFailures ?? 0;
  const quarantinedDictionaryFailures = dictionaryFailureSummary?.quarantinedFailures ?? 0;
  const latestDictionaryJobCompletedWithQuarantines =
    latestDictionaryJob?.status === 'completed' &&
    ((latestDictionaryProgress?.failed ?? 0) > 0 || quarantinedDictionaryFailures > 0);
  const dictionaryFailurePanelTone = retryableDictionaryFailures > 0 ? 'rose' : 'amber';
  const dictionaryFailurePanelClass =
    dictionaryFailurePanelTone === 'rose'
      ? 'border-rose-200 bg-rose-50 text-rose-900'
      : 'border-amber-200 bg-amber-50 text-amber-900';
  const dictionaryFailureHeadingClass =
    dictionaryFailurePanelTone === 'rose' ? 'text-rose-700' : 'text-amber-700';
  const dictionaryFailureButtonClass =
    dictionaryFailurePanelTone === 'rose'
      ? 'border-rose-200 text-rose-700 hover:bg-rose-100'
      : 'border-amber-200 text-amber-700 hover:bg-amber-100';
  const preflight = ragHealth ?? dictionaryIndex?.preflight ?? null;
  const scoreFreshness = preflight?.scoreFreshness ?? null;
  const staleScoreCount = scoreFreshness?.staleCandidateScores ?? 0;
  const scoredCandidateCount = scoreFreshness?.candidateScores ?? 0;
  const scoreFreshnessDetail = staleScoreCount > 0
    ? `${staleScoreCount.toLocaleString()} scored candidates need re-evaluation`
    : `${scoredCandidateCount.toLocaleString()} scored candidates are current`;
  const scoreFreshnessDescription = staleScoreCount > 0
    ? 'Scores were created with an older evaluation prompt, version, or model. This does not affect dictionary vectors/RAG, but re-run Evaluate Options before trusting Recommended or auto-approve.'
    : 'Scores match the current evaluation prompt, evaluator version, and chat model.';
  const ragQuality = preflight?.ragQuality ?? null;
  const ragQualityEvalActionText = ragQuality
    ? ragQuality.evaluationCases.total > 0
      ? 'Runs bounded evidence quality metrics and persists the latest eval run/traces for RAG Health.'
      : 'Approve translations and backfill approved memory, then run quality eval.'
    : 'Run Preflight first to load RAG quality status.';
  const memoryTrustState = preflight?.memoryTrustState ?? 'bootstrap';
  const memoryTrustReasons = preflight?.memoryTrustReasons ?? [];
  const recommendedNextActions = preflight?.recommendedNextActions ?? [];
  const latestRagMetrics = ragQuality?.latestMetrics?.metrics ?? null;
  const recallAtSelected = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'recallAtSelected') : null;
  const approvedEvidenceCoverage = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'approvedEvidenceCoverage') : null;
  const warningRate = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'warningRate') : null;
  const qualityWarningRate = latestRagMetrics
    ? getMetricNumber(latestRagMetrics, 'qualityWarningRate') ?? warningRate
    : null;
  const operationalWarningRate = latestRagMetrics
    ? getMetricNumber(latestRagMetrics, 'operationalWarningRate') ?? getMetricNumber(latestRagMetrics, 'rerankFallbackRate')
    : null;
  const rerankFallbackRate = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'rerankFallbackRate') : null;
  const ollamaBusyWarning = preflight?.warnings?.find((warning) =>
    warning.startsWith('Ollama busy due to AI Tasks')
  );
  const preflightItems: PreflightChecklistItem[] = preflight
    ? [
        {
          label: 'Ollama embeddings',
          ok: preflight.ollama.ok,
          detail: preflight.ollama.ok
            ? `${preflight.ollama.embeddingModel} available${
                preflight.ollama.observedEmbeddingDimensions
                  ? ` (${preflight.ollama.observedEmbeddingDimensions.toLocaleString()}d)`
                  : ''
              }${preflight.ollama.embeddingSmokeTest === false ? (ollamaBusyWarning ? ', smoke skipped while AI Tasks are busy' : ', smoke test failed') : ''}`
            : preflight.ollama.error ?? 'Embedding model is not ready',
          description: preflight.ollama.expectedEmbeddingDimensions
            ? `Expected vector dimension: ${preflight.ollama.expectedEmbeddingDimensions.toLocaleString()}.`
            : undefined,
        },
        {
          label: 'Docker dictionary worker',
          ok: preflight.dictionaryWorker.ok,
          detail: preflight.dictionaryWorker.ok
            ? `Heartbeat ${formatAge(preflight.dictionaryWorker.ageMs)} ago`
            : preflight.dictionaryWorker.error ?? 'Worker heartbeat missing',
        },
        {
          label: 'Dictionary queue idle',
          ok:
            Math.max(
              0,
              preflight.dictionaryQueue.queueHealth.active -
                (preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ?? 0)
            ) +
              preflight.dictionaryQueue.queueHealth.waiting +
              (preflight.dictionaryQueue.queueHealth.delayed ?? 0) ===
            0,
          detail:
            `${Math.max(
              0,
              preflight.dictionaryQueue.queueHealth.active -
                (preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ?? 0)
            )} blocking active, ` +
            `${(preflight.dictionaryQueue.queueHealth.waiting + (preflight.dictionaryQueue.queueHealth.delayed ?? 0)).toLocaleString()} queued` +
            `${preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ? `, ${preflight.dictionaryIndexRuns.resetAvailability.staleActiveJobs.toLocaleString()} stale stop record(s)` : ''}`,
          description: preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs
            ? 'Stop-requested active BullMQ rows with no durable current run are ignored for Resume/Reindex.'
            : undefined,
        },
        {
          label: 'Glossary',
          ok: preflight.glossary.totalEntries > 0,
          detail:
            `${preflight.glossary.totalEntries.toLocaleString()} terms, ${preflight.glossary.lockedEntries.toLocaleString()} locked` +
            `${preflight.glossary.excludedEntries ? `, ${preflight.glossary.excludedEntries.toLocaleString()} excluded` : ''}`,
          description: preflight.glossary.recentExcludedTerms?.length
            ? `Excluded terms are kept as a record but never enforced. Recently excluded: ${preflight.glossary.recentExcludedTerms.join(', ')}.`
            : undefined,
        },
        {
          label: 'Approved memory',
          ok: preflight.semanticMemory.semanticMemoryRows > 0 || preflight.semanticMemory.approvedTranslations === 0,
          detail: `${preflight.semanticMemory.semanticMemoryRows.toLocaleString()} memory rows, ${preflight.semanticMemory.approvedTranslations.toLocaleString()} approved strings`,
        },
        {
          label: 'Memory trust',
          ok: memoryTrustState === 'trusted',
          detail:
            memoryTrustState === 'trusted'
              ? 'Trusted RAG gate active'
              : 'Bootstrap mode: score-based auto-approve is audited, strict evidence gate is not active yet',
          description:
            memoryTrustState === 'trusted'
              ? 'Auto-approve requires strong approved-memory evidence.'
              : memoryTrustReasons[0] ?? 'Evidence quality, approved memory coverage, or persisted quality metrics still need attention.',
        },
        {
          label: 'Score freshness',
          ok: staleScoreCount === 0,
          detail: scoreFreshnessDetail,
          description: scoreFreshnessDescription,
        },
        {
          label: 'RAG quality',
          ok: (ragQuality?.evaluationCases.total ?? 0) > 0,
          detail: ragQuality
            ? ragQuality.latestMetrics
              ? `${ragQuality.retrievalVersion} | ${ragQuality.traces.total.toLocaleString()} traces | ${ragQuality.evaluationCases.total.toLocaleString()} eval cases | latest run #${ragQuality.latestMetrics.runId}`
              : `${ragQuality.retrievalVersion} | ${ragQuality.traces.total.toLocaleString()} traces | ${ragQuality.evaluationCases.total.toLocaleString()} eval cases | no persisted eval run`
            : 'RAG quality telemetry unavailable',
          description: ragQuality
            ? ragQuality.latestMetrics
              ? `Metrics saved ${new Date(ragQuality.latestMetrics.createdAt).toLocaleString()}. Quality warnings ${formatMetricPercent(qualityWarningRate)}, operational warnings ${formatMetricPercent(operationalWarningRate)}, rerank fallbacks ${formatMetricPercent(rerankFallbackRate)}.`
              : `No eval cases/run yet is an action item. Rerank: ${ragQuality.rerank.strategy}, ${ragQuality.rerank.timeoutMs.toLocaleString()}ms timeout.`
            : undefined,
        },
      ]
    : [];
  const canQueueByPreflight = preflight?.canQueueDictionaryReindex !== false;
  const ollamaUnavailableReason = preflight?.ollama.ok === false
    ? `Ollama embedding model is not ready: ${preflight.ollama.error ?? 'embedding smoke test failed.'}`
    : null;
  const preflightBlockedReason = preflight?.blockers?.length
    ? `Preflight blocked: ${preflight.blockers.join(' | ')}`
    : null;
  const promptDiagnosticsBusyReason = ragHealthLoading
    ? 'Preflight is already running. Wait for it to finish before starting another diagnostics action.'
    : previewLoading
      ? 'Context Preview is loading. Wait for it to finish before running Preflight or queueing vector work.'
      : indexLoading
        ? 'Refresh Status is loading. Wait for it to finish before running Preflight or queueing vector work.'
        : null;
  const dictionaryQueueDisabledReason = promptDiagnosticsBusyReason ?? ollamaUnavailableReason ?? (
    preflight && !preflight.canQueueDictionaryReindex
      ? preflightBlockedReason ?? 'Preflight is blocking dictionary queue actions.'
      : null
  );
  const qualityEvalDisabledReason = !preflight
    ? 'Run Preflight first to load RAG quality status.'
    : promptDiagnosticsBusyReason ?? ollamaUnavailableReason;
  const resetRequiredPhrase = resetDialogScope === 'all'
    ? 'RESET_DICTIONARY_VECTOR_INDEX'
    : (dictionaryIndex?.embeddingModel ?? '');
  const resetConfirmationMatches = Boolean(resetDialogScope && resetConfirmationText.trim() === resetRequiredPhrase);
  const resetDialogTone = resetDialogScope === 'all' ? 'rose' : 'orange';
  const resetDialogCopy = resetDialogScope === 'all'
    ? {
        label: 'Full vector reset',
        title: 'Full Dictionary Vector Reset',
        eyebrow: 'Deletes vector data, not source dictionary rows',
        description:
          'Use this when the embedding schema, sanitizer version, or queue/run state needs a clean rebuild from zero.',
        confirmLabel: 'Full Reset',
        scopeRows: [
          'Deletes all dictionary reference embeddings.',
          'Deletes durable reindex runs and source-level failure records.',
          'Cleans waiting, delayed, completed, and failed dictionary reindex jobs.',
          'Preserves imported dictionary source rows and translation data.',
        ],
      }
    : {
        label: 'Model scoped reset',
        title: 'Reset Current Embedding Model',
        eyebrow: dictionaryIndex?.embeddingModel ?? 'Current model',
        description:
          'Use this when only the current embedding model output should be rebuilt while keeping run history intact.',
        confirmLabel: 'Reset Model',
        scopeRows: [
          `Deletes embeddings for ${dictionaryIndex?.embeddingModel ?? 'the selected model'}.`,
          'Deletes failure records for that embedding model.',
          'Preserves durable reindex runs and queue history.',
          'Preserves imported dictionary source rows and translation data.',
        ],
      };
  const resetDialogBlocked = Boolean(dictionaryResetAvailability && !dictionaryResetAvailability.canReset);
  const semanticBackfill = preflight?.semanticBackfill ?? null;
  const semanticBackfillRecommended = Boolean(semanticBackfill?.recommended);
  const semanticBackfillMissing = semanticBackfill?.missingApprovedMemory ?? 0;
  const semanticBackfillLimit = semanticBackfill?.suggestedLimit ?? 0;
  const semanticBackfillHelper = semanticBackfill
    ? semanticBackfillRecommended
      ? `${semanticBackfillMissing.toLocaleString()} approved translation(s) need semantic memory. Queues up to ${semanticBackfillLimit.toLocaleString()} at a time.`
      : 'Approved semantic memory is current; no backfill job is needed right now.'
    : 'Run Preflight to check approved translation memory gaps.';
  const dictionaryRawMissingSources = dictionaryIndex?.missingSources ?? 0;
  const dictionaryPendingSources =
    dictionaryEffectiveProgress?.pendingSources ??
    dictionaryIndex?.missingDiagnostics?.effectivePendingSources ??
    dictionaryIndex?.missingDiagnostics?.pendingIndexableSources ??
    dictionaryRawMissingSources;
  const dictionaryQuarantinedSources = dictionaryEffectiveProgress?.quarantinedSources ?? quarantinedDictionaryFailures;
  const dictionaryLowInformationSources = dictionaryEffectiveProgress?.lowInformationSources ?? 0;
  const dictionaryMissingDiagnostics = dictionaryIndex?.missingDiagnostics ?? null;
  const currentDictionaryRunStatus = currentDictionaryRun?.status ?? null;
  const currentDictionaryRunLooksActive = Boolean(
    currentDictionaryRunStatus &&
      ['queued', 'running', 'stopping'].includes(currentDictionaryRunStatus) &&
      (dictionaryMissingDiagnostics?.queueHasActiveWork ?? hasDictionaryIndexWork)
  );
  const hasStaleQueuedDictionaryRunRecord = Boolean(
    dictionaryMissingDiagnostics?.staleQueuedRunRecord ??
      (currentDictionaryRunStatus &&
        ['queued', 'running', 'stopping'].includes(currentDictionaryRunStatus) &&
        !hasDictionaryIndexWork)
  );
  const dictionaryMissingActionHint = dictionaryMissingDiagnostics
    ? dictionaryMissingDiagnostics.queuedOrRunning && currentDictionaryRunLooksActive
      ? 'Next step: wait for the active dictionary vector run to finish before starting another reindex.'
      : dictionaryMissingDiagnostics.queuedOrRunning && hasStaleQueuedDictionaryRunRecord
        ? 'No active reindex job was detected. Refresh status; if this stale queued record remains, reconcile or start a new reindex when ready.'
      : dictionaryMissingDiagnostics.pendingIndexableSources > 0
        ? 'Next step: run or resume dictionary reindex when Ollama embeddings are available.'
        : dictionaryMissingDiagnostics.retryableFailureSources > 0 || dictionaryMissingDiagnostics.quarantinedSources > 0
          ? 'Next step: review dictionary failures, then retry the retryable/quarantined rows.'
          : dictionaryMissingDiagnostics.staleVersionSources > 0
            ? 'Next step: run reindex to refresh stale vector-model rows.'
            : dictionaryMissingDiagnostics.lowInformationSources > 0 || dictionaryMissingDiagnostics.skippedRunSources > 0
              ? 'No immediate action is required for low-info or intentionally skipped rows.'
              : 'No missing-vector action is required right now.'
    : null;
  const dictionaryRunSkippedSources = dictionaryEffectiveProgress?.skippedRunSources ?? 0;
  const dictionarySkippedSources = dictionaryLowInformationSources + dictionaryRunSkippedSources;
  const dictionarySkipDescription =
    dictionaryQuarantinedSources > 0
      ? 'Bad vectors blocked before insert'
      : dictionarySkippedSources > 0
        ? 'Low-info or already-safe rows'
        : 'No vector exceptions';
  const dictionaryQueueState = blockingActiveDictionaryJobs > 0
    ? 'running'
    : dictionaryQueueHealth.waiting + dictionaryDelayedJobs > 0
      ? 'queued'
      : staleStopRequestedActiveJobs > 0
        ? 'stop cleanup'
      : dictionaryQueueHealth.failed > 0
        ? 'needs review'
        : 'idle';
  const dictionaryQueueTone: DictionaryMetricTone = blockingActiveDictionaryJobs > 0
    ? 'blue'
    : dictionaryQueueHealth.waiting + dictionaryDelayedJobs > 0
      ? 'amber'
      : staleStopRequestedActiveJobs > 0
        ? 'amber'
      : dictionaryQueueHealth.failed > 0
        ? 'rose'
        : 'emerald';
  const hasStoppableDictionaryRun = Boolean(
    currentDictionaryRun &&
      hasDictionaryIndexWork &&
      ['queued', 'running', 'stopping'].includes(currentDictionaryRun.status)
  );
  const dictionaryRunState = currentDictionaryRun
    ? currentDictionaryRun.status
    : resumableDictionaryRun
      ? 'stopped'
      : latestDictionaryRun?.status ?? 'none';
  const dictionaryRunTone: DictionaryMetricTone = currentDictionaryRun
    ? 'blue'
    : dictionaryRunState === 'completed'
      ? 'emerald'
      : dictionaryRunState === 'failed'
        ? 'rose'
        : dictionaryRunState === 'stopped' || dictionaryRunState === 'stopping' || dictionaryRunState === 'paused'
          ? 'amber'
          : 'slate';
  const dictionaryDiagnosticsShouldOpen = Boolean(
    dictionaryFailureSummary?.totalFailures ||
    latestDictionaryJob?.status === 'failed' ||
    latestDictionaryProgress?.stoppedEarly
  );
  const promptDiagnostics = promptConfigLoaded
    ? buildPromptQualityDiagnostics({
        evaluationPrompt: evalPrompt,
        fallbackPrompt,
      })
    : null;
  const promptHealthPass = Boolean(
    promptDiagnostics &&
      promptDiagnostics.evaluation.missingCount === 0 &&
      promptDiagnostics.fallback.missingCount === 0
  );
  const promptIsCustomSafe = Boolean(
    promptHealthPass && promptDiagnostics?.recommendedDiff.differsFromRecommended
  );
  const runtimePromptConfig = prompts.find((prompt) => prompt.modelName === runtimeModelInfo.configuredChatModel) ?? null;
  const runtimePromptAlias = runtimePromptConfig ? null : findPromptForModel(runtimeModelInfo.configuredChatModel, prompts);
  const selectedPromptConfig = prompts.find((prompt) => prompt.modelName === selectedModel) ?? null;
  const selectedPromptAlias = selectedPromptConfig ? null : findPromptForModel(selectedModel, prompts);
  const translateGemmaInstalled = availableModels.some((model) => model.toLowerCase().startsWith('translategemma'));
  const draftUsesTranslateGemma = runtimeModelInfo.translationDraftModel.toLowerCase().startsWith('translategemma');
  const activeChatProviderLabel = formatChatProviderName(runtimeModelInfo.activeChatProvider);
  const chatProviderOrderText = formatChatProviderOrder(runtimeModelInfo.chatProviderOrder);
  const modelRoleCards = [
    {
      label: 'Chat runtime',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.runtimeChatModel,
      detail: `Active provider order: ${chatProviderOrderText}. Prompt lookup key remains ${runtimeModelInfo.configuredChatModel}.`,
      tone: 'blue' as const,
    },
    {
      label: 'Evaluate',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.evaluationRuntimeModel,
      detail: `Quality scoring runtime. Evaluation prompt/fallback key: ${runtimeModelInfo.evaluationChatModel}.`,
      tone: 'emerald' as const,
    },
    {
      label: 'Draft default',
      provider: activeChatProviderLabel,
      model: runtimeModelInfo.translationDraftRuntimeModel,
      detail: draftUsesTranslateGemma
        ? `AI Translate drafts use ${runtimeModelInfo.translationDraftProfile} profile. Draft prompt key: ${runtimeModelInfo.translationDraftModel}.`
        : `AI Translate drafts use the normal RAG prompt path. Draft prompt/fallback key: ${runtimeModelInfo.translationDraftModel}.`,
      tone: draftUsesTranslateGemma ? 'amber' as const : 'slate' as const,
    },
    {
      label: 'Ollama fallback/RAG',
      provider: runtimeModelInfo.ollamaReachable ? 'Ollama ready' : 'Ollama warning',
      model: runtimeModelInfo.ollamaChatModel,
      detail: runtimeModelInfo.ollamaReachable
        ? 'Local chat fallback and prompt storage key. RAG embedding/rerank stays on Ollama.'
        : `Local fallback/RAG tags are not reachable from this route${runtimeModelInfo.ollamaError ? `: ${runtimeModelInfo.ollamaError}` : '.'}`,
      tone: runtimeModelInfo.ollamaReachable ? 'slate' as const : 'amber' as const,
    },
    {
      label: 'TranslateGemma',
      provider: draftUsesTranslateGemma ? 'Draft provider' : 'Optional',
      model: translateGemmaInstalled ? 'translategemma:12b' : 'not installed',
      detail: draftUsesTranslateGemma
        ? 'Enabled as default draft generator.'
        : 'Installed/available as opt-in candidate generator only.',
      tone: draftUsesTranslateGemma ? 'amber' as const : 'slate' as const,
    },
  ];
  const describeDictionaryFailure = (errorCode: string): string => {
    if (errorCode === 'embedding_non_finite') {
      return 'Ollama/model returned NaN after all fallback inputs; the source is quarantined and no vector is written.';
    }
    if (errorCode === 'skipped_low_information') {
      return 'This source only contains tags, placeholders, or format tokens, so it is intentionally skipped for vector search.';
    }
    return 'This source is tracked separately so the reindex run can continue without poisoning vector data.';
  };
  const glossaryImpactRows = glossaryImpactAudit?.terms.flatMap((term) =>
    term.samples.map((sample) => ({ ...sample, englishTerm: term.englishTerm, canonicalVietnamese: term.canonicalVietnamese }))
  ) ?? [];
  const filteredGlossaryImpactRows = glossaryImpactRows.filter((row) => {
    const evidence = row.evaluationEvidence;
    if (glossaryImpactFilter === 'approved_issues') return row.severity === 'approved_review';
    if (glossaryImpactFilter === 'needs_canonical') return row.severity !== 'ok';
    if (glossaryImpactFilter === 'not_scored') return evidence?.scoreState === 'not_scored' || evidence?.scoreState === 'missing';
    if (glossaryImpactFilter === 'operational_timeout') {
      return Boolean(evidence?.timedOutSources.length || evidence?.skippedOptionalSources.length);
    }
    return true;
  });
  const glossaryImpactFilterCounts: Record<GlossaryImpactFilter, number> = {
    all: glossaryImpactRows.length,
    approved_issues: glossaryImpactRows.filter((row) => row.severity === 'approved_review').length,
    needs_canonical: glossaryImpactRows.filter((row) => row.severity !== 'ok').length,
    not_scored: glossaryImpactRows.filter((row) => row.evaluationEvidence?.scoreState === 'not_scored' || row.evaluationEvidence?.scoreState === 'missing').length,
    operational_timeout: glossaryImpactRows.filter((row) =>
      Boolean(row.evaluationEvidence?.timedOutSources.length || row.evaluationEvidence?.skippedOptionalSources.length)
    ).length,
  };
  const approvedGlossaryImpactRowIds = glossaryImpactRows
    .filter((row) => row.severity === 'approved_review')
    .map((row) => row.id);
  const sampleGlossaryImpactRowIds = glossaryImpactAudit?.terms.flatMap((term) =>
    term.samples.slice(0, 5).map((sample) => sample.id)
  ) ?? [];
  const selectedGlossaryImpactCount = selectedGlossaryImpactRows.length;
  const visibleGlossaryTranslateRows = filteredGlossaryImpactRows.filter(isGlossaryImpactTranslateCandidate);
  const visibleGlossaryTranslateCount = visibleGlossaryTranslateRows.length;

  return (
    <div className="p-10 max-w-6xl mx-auto space-y-8 relative z-10">
      {resetDialogScope ? (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-foreground/55 px-4 py-6 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dictionary-reset-title"
          aria-describedby="dictionary-reset-description"
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-black/30">
            <div className={cn('border-b px-5 py-4', resetDialogTone === 'rose' ? 'border-rose-200 bg-rose-50' : 'border-orange-200 bg-orange-50')}>
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div className={cn('mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border', resetDialogTone === 'rose' ? 'border-rose-200 bg-white text-rose-700' : 'border-orange-200 bg-white text-orange-700')}>
                    <Trash2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className={cn('text-[11px] font-black uppercase tracking-[0.18em]', resetDialogTone === 'rose' ? 'text-rose-700' : 'text-orange-700')}>
                      {resetDialogCopy.label}
                    </div>
                    <h2 id="dictionary-reset-title" className="mt-1 text-xl font-black tracking-tight text-foreground">
                      {resetDialogCopy.title}
                    </h2>
                    <p id="dictionary-reset-description" className="mt-2 max-w-xl text-sm font-semibold leading-6 text-muted-foreground">
                      {resetDialogCopy.description}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeDictionaryResetDialog}
                  disabled={resettingDictionary}
                  aria-label="Close dictionary reset confirmation"
                  className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border bg-background text-muted-foreground transition hover:border-ring/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 px-5 py-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
                  <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Embeddings</div>
                  <div className="mt-1 text-lg font-black text-foreground">{Number(dictionaryIndex?.embeddingRows ?? 0).toLocaleString()}</div>
                </div>
                <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
                  <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Failures</div>
                  <div className="mt-1 text-lg font-black text-foreground">{Number(dictionaryFailureSummary?.totalFailures ?? 0).toLocaleString()}</div>
                </div>
                <div className="rounded-xl border border-border bg-muted/60 px-4 py-3">
                  <div className="text-[11px] font-black uppercase tracking-[0.14em] text-muted-foreground">Queue</div>
                  <div className="mt-1 text-lg font-black text-foreground">
                    {Number(dictionaryResetAvailability?.activeJobs ?? 0).toLocaleString()} active / {Number(dictionaryResetAvailability?.queuedJobs ?? 0).toLocaleString()} queued
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
                <div className="text-[11px] font-black uppercase tracking-[0.16em] text-muted-foreground">{resetDialogCopy.eyebrow}</div>
                <div className="mt-3 grid gap-2 text-sm font-semibold leading-6 text-foreground sm:grid-cols-2">
                  {resetDialogCopy.scopeRows.map((row) => (
                    <div key={row} className="flex gap-2">
                      <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>{row}</span>
                    </div>
                  ))}
                </div>
              </div>

              {resetDialogBlocked ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold leading-6 text-amber-900">
                  <div className="font-black">Reset is blocked until the dictionary queue is idle.</div>
                  <div className="mt-1 space-y-1 text-xs">
                    {(dictionaryResetAvailability?.blockers ?? []).map((blocker) => (
                      <div key={blocker}>{blocker}</div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div>
                <label htmlFor="dictionary-reset-confirmation" className="text-sm font-black text-foreground">
                  Type this confirmation phrase
                </label>
                <div className="mt-2 rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm font-bold text-foreground">
                  {resetRequiredPhrase}
                </div>
                <input
                  ref={resetConfirmationInputRef}
                  id="dictionary-reset-confirmation"
                  value={resetConfirmationText}
                  onChange={(event) => setResetConfirmationText(event.target.value)}
                  disabled={resettingDictionary || resetDialogBlocked}
                  autoComplete="off"
                  spellCheck={false}
                  className={cn(
                    'mt-3 w-full rounded-xl border bg-background px-4 py-3 font-mono text-sm font-semibold text-foreground outline-none transition focus:border-ring focus:ring-4 focus:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-60',
                    resetConfirmationText.length > 0 && !resetConfirmationMatches ? 'border-rose-300' : 'border-border'
                  )}
                  placeholder={resetDialogScope === 'all' ? 'RESET_DICTIONARY_VECTOR_INDEX' : dictionaryIndex?.embeddingModel}
                />
                {resetConfirmationText.length > 0 && !resetConfirmationMatches ? (
                  <div className="mt-2 text-xs font-semibold text-rose-700">Confirmation does not match exactly.</div>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-border bg-muted/30 px-5 py-4 sm:flex-row sm:items-center sm:justify-end">
              <button
                type="button"
                onClick={closeDictionaryResetDialog}
                disabled={resettingDictionary}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-background px-4 py-2 text-sm font-bold text-foreground transition hover:border-ring/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetConfirmationText(resetRequiredPhrase);
                  window.setTimeout(() => resetConfirmationInputRef.current?.focus(), 0);
                }}
                disabled={resettingDictionary || resetDialogBlocked || !resetRequiredPhrase}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 py-2 text-sm font-bold text-foreground transition hover:border-ring/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Clipboard className="h-4 w-4" />
                Fill confirmation
              </button>
              <button
                type="button"
                onClick={() => void resetDictionaryVectorIndex(resetDialogScope, resetConfirmationText.trim())}
                disabled={resettingDictionary || resetDialogBlocked || !resetConfirmationMatches}
                className={cn(
                  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-black text-primary-foreground shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50',
                  resetDialogTone === 'rose'
                    ? 'border-rose-700 bg-rose-700 hover:bg-rose-800'
                    : 'border-orange-700 bg-orange-700 hover:bg-orange-800'
                )}
              >
                {resettingDictionary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                {resettingDictionary ? 'Resetting...' : resetDialogCopy.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <header className="border-b border-border pb-6 flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Prompt Engineering</h1>
          <p className="text-muted-foreground mt-2 text-sm max-w-xl font-medium">Fine-tune evaluation logic and fallback constraints dynamically without redeploying the worker.</p>
        </div>
        <div
          className="hidden max-w-sm items-center gap-2 rounded-lg border border-badge-blue-border bg-badge-blue px-3 py-1.5 text-sm font-semibold text-badge-blue-foreground shadow-sm sm:flex"
          title={`${activeChatProviderLabel}: ${runtimeModelInfo.runtimeChatModel}`}
        >
          <Server className="w-4 h-4" />
          Chat: {activeChatProviderLabel}
        </div>
      </header>

      <details className="rounded-2xl border border-badge-blue-border bg-badge-blue p-5 text-sm text-badge-blue-foreground shadow-sm">
        <summary className="flex cursor-pointer items-center gap-3 font-bold outline-none transition hover:text-badge-blue-foreground/80 focus-visible:ring-4 focus-visible:ring-ring/15">
          <AlertCircle className="h-5 w-5 text-badge-blue-foreground/70" />
          Prompt Variables Reference
          <span className="text-xs font-semibold text-badge-blue-foreground/70">Open when editing prompt context tokens</span>
        </summary>
        <p className="mt-3 pl-8 text-badge-blue-foreground/90 opacity-90">Recommended {PROMPT_RECOMMENDED_VERSION} separates trust levels: <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{approvedMemory}"}</code> is high-confidence approved Vietnamese memory, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{crossLocaleExactReferences}"}</code> is same-instance reference-only tone/context from other locales, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{dictionaryContext}"}</code> is semantic Dictionary Explorer context, <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{qualityHintsText}"}</code> carries evaluator/review hints into AI Translate, and <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{candidateMemory}"}</code> is unapproved upload/history context. Legacy <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{context}"}</code> and <code className="bg-badge-blue-foreground/10 px-1.5 py-0.5 rounded border border-badge-blue-border/50">{"{contextText}"}</code> still work.</p>
      </details>

      <div className="bg-card p-8 rounded-3xl border border-border shadow-sm space-y-8">
        <div className="flex flex-col gap-2 border-b border-border pb-5">
          <div className="text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">Prompt Configuration</div>
          <div className="text-sm font-semibold text-muted-foreground">
            Configure model, prompt variables, and context preview. Dictionary vector operations are grouped separately below.
          </div>
        </div>

        <AdminInfoCallout title="AI context order" tone="slate">
          Workspace and prompts use trust levels in order: locked glossary terms, approved semantic memory, exact references, dictionary vector context, then candidate/history context. Dictionary/cross-locale and unapproved uploads are reference-only; trusted auto-approve requires strong approved-memory evidence.
        </AdminInfoCallout>

        <div className="rounded-2xl border border-border bg-muted/80 p-5">
          <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Interactive Prompt Variables</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {promptVariables.map((variable) => (
              <button
                key={variable}
                type="button"
                onClick={() => insertVariable(variable)}
                className="inline-flex items-center rounded-full border border-blue-200 bg-card px-3 py-1.5 text-xs font-bold tracking-wide text-blue-700 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-300 hover:bg-blue-50"
              >
                {variable}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Variables are inserted into the currently focused textarea, or appended to the active prompt if no caret is available.
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-sm font-black uppercase tracking-widest text-foreground">
              <Cpu className="h-4 w-4 text-muted-foreground" /> Runtime Model Roles
            </div>
            <p className="text-xs font-semibold leading-5 text-muted-foreground">
              These are runtime settings from environment/config. Editing a prompt config does not switch the active model or provider.
            </p>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {modelRoleCards.map((role) => (
              <div
                key={role.label}
                className={cn(
                  'rounded-xl border bg-muted/60 p-4',
                  role.tone === 'blue' && 'border-blue-200 bg-blue-50/70',
                  role.tone === 'emerald' && 'border-emerald-200 bg-emerald-50/70',
                  role.tone === 'amber' && 'border-amber-200 bg-amber-50/70'
                )}
              >
                <div className="text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">{role.label}</div>
                <div className="mt-2 text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">{role.provider}</div>
                <div className="mt-2 break-all font-mono text-sm font-black text-foreground">{role.model}</div>
                <div className="mt-2 text-xs font-semibold leading-5 text-muted-foreground">{role.detail}</div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <label className="flex items-center gap-2 text-sm font-bold text-foreground mb-3 uppercase tracking-widest">
            <Cpu className="w-4 h-4 text-muted-foreground" /> Prompt Config Target
          </label>
          <p className="mb-3 text-xs font-semibold leading-5 text-muted-foreground">
            Select which model prompt text you are editing. This is prompt storage, not the runtime model switch.
          </p>
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
            <select
              value={selectedModel}
              onChange={(e) => {
                loadPromptForTargetModel(e.target.value);
              }}
              className="flex-1 rounded-xl border-border shadow-sm focus:border-blue-500 focus:ring-blue-500 text-base p-3.5 font-mono bg-muted font-semibold text-foreground cursor-pointer appearance-none"
              style={{ backgroundImage: `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%236b7280' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3e%3c/svg%3e")`, backgroundPosition: 'right 0.5rem center', backgroundRepeat: 'no-repeat', backgroundSize: '1.5em 1.5em', paddingRight: '2.5rem' }}
            >
              <option value="" disabled>Select a prompt model...</option>
              {availableModels.length > 0 ? (
                availableModels.map(model => (
                  <option key={model} value={model}>{model}</option>
                ))
              ) : (
                <option value={selectedModel || 'gemma4:e4b'}>{selectedModel || 'gemma4:e4b'}</option>
              )}
            </select>

            <div className="flex min-w-0 flex-wrap items-center gap-2 xl:max-w-[48%]">
              <span className="mr-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">Prompt configs in DB:</span>
              {prompts.map(p => (
                <button
                  key={p.id}
                  onClick={() => selectModel(p)}
                  className={cn("px-4 py-3 border rounded-xl text-xs font-bold transition-colors shadow-sm text-left",
                    selectedModel === p.modelName ? "bg-secondary text-foreground border-foreground/30" : "bg-card text-muted-foreground hover:bg-muted border-border"
                  )}
                >
                  <span className="font-mono">{p.modelName}</span>
                  {runtimePromptAlias?.modelName === p.modelName ? (
                    <span className="ml-2 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-800">
                      alias for {runtimeModelInfo.configuredChatModel}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
          {selectedPromptAlias ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              Editing <span className="font-mono">{selectedModel}</span> with saved prompt alias{' '}
              <span className="font-mono">{selectedPromptAlias.modelName}</span>. Runtime behavior is already using this alias.
            </div>
          ) : null}
          {runtimePromptAlias ? (
            <div className="mt-3 flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-900 sm:flex-row sm:items-center sm:justify-between">
              <div>
                Prompt key <span className="font-mono">{runtimeModelInfo.configuredChatModel}</span> currently reads prompt alias{' '}
                <span className="font-mono">{runtimePromptAlias.modelName}</span>.
              </div>
              <button
                type="button"
                onClick={() => void createRuntimePromptConfigFromAlias()}
                disabled={copyingRuntimePrompt}
                className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-blue-300 bg-card px-3 py-1.5 text-xs font-black uppercase tracking-widest text-blue-800 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {copyingRuntimePrompt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Create exact {runtimeModelInfo.configuredChatModel} config
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-muted/70 p-4">
          <button
            type="button"
            onClick={resetToRecommendedPrompt}
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-foreground shadow-sm transition hover:bg-muted"
          >
            <RotateCcw className="h-4 w-4" />
            Reset to Recommended {PROMPT_RECOMMENDED_VERSION}
          </button>
          <button
            type="button"
            onClick={() => void applyRecommendedPromptVersion()}
            disabled={saving || !selectedModel}
            className={actionButtonClass('emerald')}
            title={`Save fallback Recommended ${PROMPT_RECOMMENDED_VERSION} to the selected model while preserving its evaluation prompt.`}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Apply Recommended {PROMPT_RECOMMENDED_VERSION}
          </button>
          <button
            type="button"
            onClick={loadContextPreview}
            disabled={previewLoading || ragHealthLoading}
            title={
              ragHealthLoading
                ? 'Preflight is running. Wait for it to finish before loading a context preview.'
                : 'Load a sample AI context pack preview.'
            }
            className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-blue-700 shadow-sm transition hover:bg-blue-100 disabled:opacity-60"
          >
            <Eye className="h-4 w-4" />
            {previewLoading ? 'Loading Preview...' : 'Load Context Preview'}
          </button>
          <span className="text-xs font-medium text-muted-foreground">
            Reset only changes the editor text. It does not overwrite saved prompts until you deploy configuration.
          </span>
        </div>

        <section className="rounded-2xl border border-border bg-background p-5 shadow-sm">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
                {hasDictionaryIndexWork ? <Loader2 className="h-5 w-5 animate-spin" /> : <Database className="h-5 w-5" />}
              </div>
              <div>
                <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Dictionary Vector Index</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  {indexLoading || !dictionaryIndex
                    ? 'Checking index status...'
                    : `${currentIndexedSources.toLocaleString()} current embeddings | ${staleIndexedSources.toLocaleString()} stale | ${(dictionaryEffectiveProgress?.pendingSources ?? dictionaryIndex.missingSources).toLocaleString()} pending`}
                </div>
                {dictionaryIndex && (
                  <div className="mt-1 text-xs font-medium text-muted-foreground">
                    {dictionaryIndex.coveragePercent.toFixed(2)}% current vector coverage | {dictionaryIndex.embeddingModel} | {currentSanitizerVersion} | Vector locales: {dictionaryVectorLocaleLabel}
                  </div>
                )}
                <p className="mt-2 max-w-2xl text-xs leading-5 text-muted-foreground">
                  Reindex builds vector embeddings for selected Dictionary Explorer locales so Generate/Evaluate can retrieve semantic reference context. Exact same-instance dictionary references still use all dictionary rows without needing vector embeddings.
                  {dictionaryIndex?.totalDictionaryRows && dictionaryIndex.totalDictionaryRows !== dictionaryIndex.dictionaryRows
                    ? ` ${dictionaryIndex.dictionaryRows.toLocaleString()} of ${dictionaryIndex.totalDictionaryRows.toLocaleString()} dictionary rows are vector-indexable by the current locale scope.`
                    : ''}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadDictionaryIndexStatus()}
                disabled={indexLoading || ragHealthLoading}
                title={
                  ragHealthLoading
                    ? 'Preflight is running. Wait for it to finish before refreshing status.'
                    : 'Refresh dictionary vector index status.'
                }
                className={actionButtonClass('neutral')}
              >
                <RotateCcw className="h-4 w-4" />
                Refresh Status
              </button>
              <button
                type="button"
                onClick={() => void loadRagHealth()}
                disabled={Boolean(promptDiagnosticsBusyReason)}
                title={promptDiagnosticsBusyReason ?? 'Run a preflight check for Ollama, queues, dictionary vectors, RAG quality, and memory readiness.'}
                className={actionButtonClass('blue')}
              >
                {ragHealthLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {ragHealthLoading ? 'Preflight Running...' : 'Preflight'}
              </button>
              <button
                type="button"
                onClick={() => void queueDictionaryReindex('new')}
                disabled={
                  reindexing ||
                  hasDictionaryIndexWork ||
                  !dictionaryIndex ||
                  dictionaryIndex.dictionaryRows === 0 ||
                  !canQueueByPreflight ||
                  Boolean(dictionaryQueueDisabledReason)
                }
                title={dictionaryQueueDisabledReason ?? 'Queue a durable dictionary vector reindex job.'}
                className={actionButtonClass('emerald')}
              >
                {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {hasDictionaryIndexWork ? 'Reindex Running' : reindexing ? 'Queueing...' : 'Queue Dictionary Reindex'}
              </button>
              {resumableDictionaryRun ? (
                <button
                  type="button"
                  onClick={() => void queueDictionaryReindex('resume', resumableDictionaryRun.runId)}
                  disabled={reindexing || hasDictionaryIndexWork || !canQueueByPreflight || Boolean(dictionaryQueueDisabledReason)}
                  title={dictionaryQueueDisabledReason ?? 'Resume the stopped durable dictionary reindex run.'}
                  className={actionButtonClass('amber')}
                >
                  {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  Resume
                </button>
              ) : null}
              {dictionaryIndex && staleIndexedSources > 0 ? (
                <button
                  type="button"
                  onClick={() => void queueDictionaryReindex('stale')}
                  disabled={reindexing || hasDictionaryIndexWork || !canQueueByPreflight || Boolean(dictionaryQueueDisabledReason)}
                  title={dictionaryQueueDisabledReason ?? 'Refresh only stale dictionary vectors.'}
                  className={actionButtonClass('blue')}
                >
                  {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  Refresh Stale Only
                </button>
              ) : null}
              {hasStoppableDictionaryRun && currentDictionaryRun ? (
                <button
                  type="button"
                  onClick={() => void stopDictionaryRun(currentDictionaryRun.runId)}
                  disabled={stoppingRun || currentDictionaryRun.status === 'stopping'}
                  className={actionButtonClass('rose')}
                >
                  {stoppingRun ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                  Stop Run
                </button>
              ) : null}
              <a
                href={latestDictionaryJob?.id ? `/ai-tasks?kind=dictionary_reference_index&jobId=${encodeURIComponent(latestDictionaryJob.id)}` : '/ai-tasks?kind=dictionary_reference_index'}
                className={actionButtonClass('blue')}
              >
                <ExternalLink className="h-4 w-4" />
                AI Tasks
              </a>
            </div>
          </div>
          <div className="mt-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
            Use Resume when a durable run was stopped or stalled: it continues from the saved cursor and avoids rebuilding vectors that already exist. Queue Dictionary Reindex starts a fresh durable run for remaining source rows without requiring Full Reset.
          </div>
          {staleStopRequestedActiveJobs > 0 ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              {staleStopRequestedActiveJobs.toLocaleString()} stop-requested BullMQ active job record(s) remain, but the durable dictionary run is already stopped. Resume/Reindex is no longer blocked; the old job still carries its cancellation key and should clear after worker recovery or stall reconciliation.
            </div>
          ) : null}
          {dictionaryQueueDisabledReason ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              {dictionaryQueueDisabledReason}
            </div>
          ) : null}
          {dictionaryIndex && (
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-500',
                  dictionaryIndex.isVectorReady ? 'bg-emerald-500' : 'bg-amber-500'
                )}
                style={{ width: `${Math.max(0, Math.min(100, dictionaryIndex.coveragePercent))}%` }}
              />
            </div>
          )}
          <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            <DictionaryMetricTile
              label="Current embeddings"
              value={indexLoading || !dictionaryIndex ? 'Checking...' : currentIndexedSources.toLocaleString()}
              description={dictionaryIndex ? `${dictionaryIndex.coveragePercent.toFixed(2)}% coverage` : 'Loading index status'}
              tone="emerald"
            />
            <DictionaryMetricTile
              label="Pending"
              value={dictionaryPendingSources.toLocaleString()}
              description="Not vector-indexed yet"
              tone={dictionaryPendingSources > 0 ? 'amber' : 'emerald'}
            />
            <DictionaryMetricTile
              label="Queue"
              value={dictionaryQueueState}
              description={`${blockingActiveDictionaryJobs.toLocaleString()} blocking active / ${(dictionaryQueueHealth.waiting + dictionaryDelayedJobs).toLocaleString()} queued${staleStopRequestedActiveJobs > 0 ? ` / ${staleStopRequestedActiveJobs.toLocaleString()} stale stop` : ''}`}
              tone={dictionaryQueueTone}
            />
            <DictionaryMetricTile
              label="Run"
              value={dictionaryRunState}
              description={displayDictionaryRun ? `Updated ${new Date(displayDictionaryRun.updatedAt).toLocaleString()}` : 'No durable run yet'}
              tone={dictionaryRunTone}
            />
            <DictionaryMetricTile
              label="Non-vector rows"
              value={`${dictionaryQuarantinedSources.toLocaleString()} quarantined / ${dictionarySkippedSources.toLocaleString()} skipped`}
              description={dictionarySkipDescription}
              tone={dictionaryQuarantinedSources > 0 ? 'rose' : 'slate'}
            />
          </div>
          {dictionarySkippedSources > 0 || dictionaryQuarantinedSources > 0 ? (
            <div className="mt-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
              Non-vector rows are tracked outside retrieval vectors. Quarantined rows failed vector validation and are not inserted; skipped rows are intentionally bypassed, usually because they are placeholder/tag-only or already handled by the run.
            </div>
          ) : null}

          <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.45fr)]">
            <div className="rounded-2xl border border-border bg-muted/30 p-4">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Operations</div>
                  <div className="mt-1 text-sm font-bold text-foreground">Queue, refresh, and maintenance actions</div>
                </div>
                <span className={cn('rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-[0.12em]', metricToneTextClass(dictionaryQueueTone), 'border-border bg-background')}>
                  {dictionaryQueueState}
                </span>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void seedRecommendedGlossary(true)}
                  disabled={seedingGlossary}
                  className={actionButtonClass('neutral')}
                >
                  {seedingGlossary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  Preview Sims Terms
                </button>
                <button
                  type="button"
                  onClick={() => void seedRecommendedGlossary(false)}
                  disabled={seedingGlossary}
                  className={actionButtonClass('purple')}
                >
                  {seedingGlossary ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
                  Seed Sims Terms
                </button>
                <button
                  type="button"
                  onClick={() => void loadGlossaryImpactAudit()}
                  disabled={loadingGlossaryImpact}
                  className={actionButtonClass('neutral')}
                >
                  {loadingGlossaryImpact ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  Review Glossary Impact
                </button>
                <button
                  type="button"
                  onClick={backfillApprovedSemanticMemory}
                  disabled={backfillingSemantic || !semanticBackfillRecommended}
                  aria-label="Backfill approved semantic translation memory"
                  title={semanticBackfillHelper}
                  className={actionButtonClass('cyan')}
                >
                  {backfillingSemantic ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
                  {backfillingSemantic ? 'Queueing Memory...' : 'Backfill Memory'}
                </button>
              </div>
              <p className="mt-3 text-xs font-medium leading-5 text-muted-foreground">
                These actions prepare context quality. They do not delete vectors or source dictionary rows.
              </p>
              <p className={cn('mt-2 text-xs font-semibold leading-5', semanticBackfillRecommended ? 'text-cyan-700' : 'text-muted-foreground')}>
                {semanticBackfillHelper}
              </p>
              {glossarySeedPreview ? (
                <div className="mt-4 rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-xs font-semibold leading-5 text-purple-900">
                  <div className="font-black uppercase tracking-[0.14em]">Glossary seed report</div>
                  <div className="mt-2">
                    {(glossarySeedPreview.toInsert?.length ?? 0).toLocaleString()} to insert, {(glossarySeedPreview.toUpdate?.length ?? 0).toLocaleString()} system rows to update, {(glossarySeedPreview.alreadyPresent?.length ?? 0).toLocaleString()} already present, {(glossarySeedPreview.preservedManual?.length ?? 0).toLocaleString()} manual rows preserved, {(glossarySeedPreview.skippedAmbiguous?.length ?? 0).toLocaleString()} skipped as ambiguous.
                  </div>
                  {glossarySeedPreview.toInsert?.length ? (
                    <div className="mt-2">
                      <span className="font-black">Next terms:</span>{' '}
                      {glossarySeedPreview.toInsert.slice(0, 5).map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}${entry.isLocked === false ? ' (reference)' : ' (locked)'}`).join('; ')}
                    </div>
                  ) : null}
                  {glossarySeedPreview.toUpdate?.length ? (
                    <div className="mt-2">
                      <span className="font-black">System updates:</span>{' '}
                      {glossarySeedPreview.toUpdate.slice(0, 5).map((entry) => `${entry.englishTerm}: ${entry.previousVietnameseTerm} -> ${entry.vietnameseTerm}`).join('; ')}
                    </div>
                  ) : null}
                  {glossarySeedPreview.preservedManual?.length ? (
                    <div className="mt-2">
                      <span className="font-black">Preserved manual:</span>{' '}
                      {glossarySeedPreview.preservedManual.slice(0, 5).map((entry) => `${entry.englishTerm}: kept ${entry.currentVietnameseTerm}`).join('; ')}
                    </div>
                  ) : null}
                  {glossarySeedPreview.affectedRows?.length ? (
                    <div className="mt-2">
                      <span className="font-black">Would affect:</span>{' '}
                      {glossarySeedPreview.affectedRows.slice(0, 5).map((row) => `${row.englishTerm}: ${row.totalCount}`).join('; ')} rows
                    </div>
                  ) : null}
                  {glossarySeedPreview.skippedAmbiguous?.length ? (
                    <div className="mt-2">
                      <span className="font-black">Skipped ambiguous:</span>{' '}
                      {glossarySeedPreview.skippedAmbiguous.map((entry) => entry.englishTerm).join(', ')}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {glossaryImpactAudit ? (
                <div className="mt-4 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-xs font-semibold leading-5 text-cyan-950">
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div>
                      <div className="font-black uppercase tracking-[0.14em]">Glossary Impact Review</div>
                      <div className="mt-2 text-cyan-900">
                        {glossaryImpactAudit.totals.approvedReview.toLocaleString()} approved row(s) and {glossaryImpactAudit.totals.needsReview.toLocaleString()} non-approved row(s) need terminology review. Deep Evaluate is evaluate-only.
                      </div>
                      <div className="mt-1 text-[11px] text-cyan-800">
                        Generated {new Date(glossaryImpactAudit.generatedAt).toLocaleString()} · sample limit {glossaryImpactAudit.sampleLimit.toLocaleString()}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => selectGlossaryImpactRows(approvedGlossaryImpactRowIds)}
                        disabled={approvedGlossaryImpactRowIds.length === 0}
                        className={actionButtonClass('neutral')}
                      >
                        Select approved issues
                      </button>
                      <button
                        type="button"
                        onClick={() => selectGlossaryImpactRows(sampleGlossaryImpactRowIds)}
                        disabled={sampleGlossaryImpactRowIds.length === 0}
                        className={actionButtonClass('neutral')}
                      >
                        Select 20-row sample
                      </button>
                      <button
                        type="button"
                        onClick={() => void deepEvaluateSelectedGlossaryRows()}
                        disabled={deepEvaluatingGlossaryRows || selectedGlossaryImpactCount === 0}
                        className={actionButtonClass('blue')}
                      >
                        {deepEvaluatingGlossaryRows ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                        Deep Evaluate selected ({selectedGlossaryImpactCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => void deepEvaluateNextGlossaryImpactBatch()}
                        disabled={deepEvaluatingGlossaryRows || filteredGlossaryImpactRows.length === 0}
                        title={`Queue the next ${Math.min(GLOSSARY_IMPACT_BATCH_SIZE, filteredGlossaryImpactRows.length).toLocaleString()} visible glossary row(s) from the active filter. This is evaluate-only.`}
                        className={actionButtonClass('purple')}
                      >
                        {deepEvaluatingGlossaryRows ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                        Deep Evaluate next {Math.min(GLOSSARY_IMPACT_BATCH_SIZE, filteredGlossaryImpactRows.length)}
                      </button>
                      <button
                        type="button"
                        onClick={() => void translateNextGlossaryImpactBatch()}
                        disabled={translatingGlossaryRows || visibleGlossaryTranslateCount === 0}
                        title={`Queue AI Translate for the next ${Math.min(GLOSSARY_IMPACT_BATCH_SIZE, visibleGlossaryTranslateCount).toLocaleString()} visible row(s) whose evidence recommends AI Translate before review.`}
                        className={actionButtonClass('emerald')}
                      >
                        {translatingGlossaryRows ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                        AI Translate next {Math.min(GLOSSARY_IMPACT_BATCH_SIZE, visibleGlossaryTranslateCount)}
                      </button>
                      <button
                        type="button"
                        onClick={openNextGlossaryImpactIssue}
                        disabled={filteredGlossaryImpactRows.length === 0}
                        className={actionButtonClass('cyan')}
                      >
                        <ExternalLink className="h-4 w-4" />
                        Open next issue
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyVisibleGlossaryImpactRowIds()}
                        disabled={filteredGlossaryImpactRows.length === 0}
                        className={actionButtonClass('neutral')}
                      >
                        <Clipboard className="h-4 w-4" />
                        Copy visible row IDs
                      </button>
                    </div>
                  </div>
                  <div className="mt-4 grid gap-2 md:grid-cols-4">
                    {glossaryImpactAudit.terms.map((term) => (
                      <div key={term.englishTerm} className="rounded-lg border border-cyan-200 bg-white/70 px-3 py-2">
                        <div className="font-black text-foreground">{term.englishTerm} -&gt; {term.canonicalVietnamese}</div>
                        <div className="mt-1 text-[11px] text-cyan-800">
                          {term.canonicalPresent.toLocaleString()} pass / {term.canonicalMissing.toLocaleString()} missing
                        </div>
                        <div className="mt-1 text-[11px] text-cyan-800">
                          Approved {term.approvedReview.toLocaleString()} · review {term.needsReview.toLocaleString()}
                        </div>
                        <div className="mt-1 text-[11px] text-cyan-700">
                          {Object.entries(term.variantCounts).slice(0, 3).map(([label, count]) => `${label}: ${count}`).join('; ') || 'No variants detected'}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {GLOSSARY_IMPACT_FILTERS.map((filter) => (
                      <button
                        key={filter.value}
                        type="button"
                        onClick={() => setGlossaryImpactFilter(filter.value)}
                        className={cn(
                          'inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-black uppercase tracking-[0.1em] transition',
                          glossaryImpactFilter === filter.value
                            ? 'border-cyan-700 bg-cyan-700 text-white'
                            : 'border-cyan-200 bg-white/70 text-cyan-800 hover:bg-cyan-100'
                        )}
                      >
                        {filter.label}
                        <span className="rounded-full bg-background/80 px-1.5 py-0.5 text-[10px] text-cyan-900">
                          {glossaryImpactFilterCounts[filter.value].toLocaleString()}
                        </span>
                      </button>
                    ))}
                  </div>
                  {filteredGlossaryImpactRows.length ? (
                    <div className="mt-4 max-h-72 overflow-y-auto rounded-lg border border-cyan-200 bg-white/70">
                      {filteredGlossaryImpactRows.map((row) => {
                        const selected = selectedGlossaryImpactRows.includes(row.id);
                        const evidence = row.evaluationEvidence;
                        return (
                          <div key={`${row.englishTerm}-${row.id}`} className="grid gap-2 border-b border-cyan-100 px-3 py-2 last:border-b-0 md:grid-cols-[auto_minmax(7rem,0.25fr)_minmax(0,1fr)_auto] md:items-start">
                            <label className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.1em] text-cyan-900">
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={() => toggleGlossaryImpactRow(row.id)}
                                className="h-4 w-4 rounded border-cyan-300 text-cyan-700"
                              />
                              #{row.id}
                            </label>
                            <div>
                              <div className="font-black text-foreground">{row.englishTerm}</div>
                              <div className="text-[11px] uppercase tracking-[0.1em] text-cyan-700">{row.severity}</div>
                              <div className="text-[11px] text-cyan-700">{row.variant ?? 'missing canonical'}</div>
                            </div>
                            <div className="min-w-0 text-[11px] leading-5 text-cyan-950">
                              <div className="truncate"><span className="font-black">Source:</span> {row.sourcePreview}</div>
                              <div className="truncate"><span className="font-black">VI:</span> {row.vietnamesePreview}</div>
                              {evidence ? (
                                <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                                  <span className={cn('rounded-full border px-2 py-0.5 font-black', glossaryEvidenceToneClass(evidence))}>
                                    {formatGlossaryEvidenceScore(evidence)}
                                  </span>
                                  <span className="rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 font-black text-cyan-800">
                                    mode {evidence.latestMode}
                                  </span>
                                  {evidence.hardBlockers.length ? (
                                    <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 font-black text-rose-700">
                                      hard blocker
                                    </span>
                                  ) : null}
                                  {evidence.glossaryLockedMissing.length ? (
                                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-black text-amber-800">
                                      glossary issue
                                    </span>
                                  ) : null}
                                  {evidence.timedOutSources.length || evidence.skippedOptionalSources.length ? (
                                    <span className="rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 font-black text-orange-800">
                                      operational timeout
                                    </span>
                                  ) : null}
                                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-black text-slate-700">
                                    {formatGlossaryImpactAction(evidence.recommendedNextAction)}
                                  </span>
                                </div>
                              ) : (
                                <div className="mt-1 text-[10px] font-bold text-cyan-700">Evidence not loaded for this row.</div>
                              )}
                            </div>
                            <a href={row.workspaceHref} className={actionButtonClass('blue')}>
                              <ExternalLink className="h-4 w-4" />
                              Workspace
                            </a>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mt-4 rounded-lg border border-cyan-200 bg-white/70 px-3 py-2 text-cyan-800">
                      No sampled rows match this glossary filter.
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-rose-200/70 bg-rose-500/5 p-4">
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-rose-700">Danger Zone</div>
              <div className="mt-1 text-sm font-bold text-foreground">Vector reset tools</div>
              <p className="mt-2 text-xs font-medium leading-5 text-muted-foreground">
                Reset actions require exact confirmation and are blocked while the dictionary queue is active.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openDictionaryResetDialog('model')}
                  disabled={resettingDictionary || !dictionaryIndex || !dictionaryResetAvailability?.canReset}
                  aria-label="Open reset current embedding model confirmation"
                  title="Delete vectors for the current embedding model after exact confirmation"
                  className={actionButtonClass('orange')}
                >
                  {resettingDictionary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  Reset Model
                </button>
                <button
                  type="button"
                  onClick={() => openDictionaryResetDialog('all')}
                  disabled={resettingDictionary || !dictionaryResetAvailability?.canReset}
                  aria-label="Open full dictionary vector reset confirmation"
                  title="Delete all dictionary vector cache, runs, failures, and queued index jobs after exact confirmation"
                  className={actionButtonClass('rose')}
                >
                  {resettingDictionary ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  Full Reset
                </button>
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-blue-700">RAG Quality</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  Eval metrics are separate from Preflight
                </div>
                <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
                  {ragQualityEvalActionText}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void runRagQualityEval()}
                disabled={runningQualityEval || Boolean(qualityEvalDisabledReason)}
                aria-label="Run RAG quality evaluation"
                title={qualityEvalDisabledReason ?? 'Runs POST /api/ai/rag-quality with limit 50 and persists the eval run plus traces.'}
                className={actionButtonClass('blue')}
              >
                {runningQualityEval ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {runningQualityEval ? 'Running Eval...' : 'Run Quality Eval'}
              </button>
            </div>
            {qualityEvalDisabledReason ? (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
                {qualityEvalDisabledReason}
              </div>
            ) : null}
            {preflight ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Memory Trust</div>
                  <div
                    className={cn(
                      'mt-1 text-sm font-black uppercase tracking-[0.12em]',
                      memoryTrustState === 'trusted' ? 'text-emerald-700' : 'text-amber-700'
                    )}
                  >
                    {memoryTrustState}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Approved Memory</div>
                  <div className="mt-1 text-sm font-bold text-foreground">
                    {preflight.semanticMemory.semanticMemoryRows.toLocaleString()} / {preflight.semanticMemory.approvedTranslations.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Eval Cases</div>
                  <div className="mt-1 text-sm font-bold text-foreground">
                    {(ragQuality?.evaluationCases.total ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Latest Metrics</div>
                  <div className="mt-1 text-sm font-bold text-foreground">
                    R {formatMetricPercent(recallAtSelected)} / C {formatMetricPercent(approvedEvidenceCoverage)} / QW {formatMetricPercent(qualityWarningRate)} / OW {formatMetricPercent(operationalWarningRate)}
                  </div>
                </div>
              </div>
            ) : null}
            {memoryTrustState === 'bootstrap' && (memoryTrustReasons.length > 0 || recommendedNextActions.length > 0) ? (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
                <div className="font-black uppercase tracking-[0.14em]">Bootstrap readiness</div>
                {memoryTrustReasons.slice(0, 3).map((reason) => (
                  <div key={reason} className="mt-1">{reason}</div>
                ))}
                {recommendedNextActions.slice(0, 3).map((action) => (
                  <div key={action} className="mt-1 text-amber-800">Next: {action}</div>
                ))}
              </div>
            ) : null}
            {ragQuality?.latestMetrics ? (
              <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-800">
                Latest run #{ragQuality.latestMetrics.runId}: {ragQuality.latestMetrics.evaluatedCases.toLocaleString()} case(s), saved {new Date(ragQuality.latestMetrics.createdAt).toLocaleString()}.
              </div>
            ) : null}
          </div>
          {(preflight || dictionaryEffectiveProgress || displayDictionaryRun || dictionaryFailureSummary || dictionaryIndex?.byVersion?.length || dictionaryIndex?.byLocale?.length || dictionaryIndex?.byPack?.length) ? (
            <details
              className="mt-5 rounded-2xl border border-border bg-muted/20 p-4"
              open={dictionaryDiagnosticsShouldOpen}
            >
              <summary className="cursor-pointer list-none text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground outline-none transition hover:text-foreground focus-visible:ring-4 focus-visible:ring-ring/15">
                Diagnostics
                <span className="ml-3 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
                  preflight, failures, coverage, versions
                </span>
              </summary>
              <div className="mt-4 space-y-4">
          {preflight ? (
            <PreflightChecklist
              checkedAt={preflight.checkedAt}
              canQueue={preflight.canQueueDictionaryReindex}
              blockers={preflight.blockers}
              recommendations={preflight.recommendations}
              items={preflightItems}
            />
          ) : null}
          {dictionaryResetAvailability && !dictionaryResetAvailability.canReset ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
              {dictionaryResetAvailability.blockers.map((blocker) => (
                <div key={blocker}>{blocker}</div>
              ))}
            </div>
          ) : null}
          <div className="mt-4 grid gap-2 sm:grid-cols-4">
            {[
              ['Running', dictionaryQueueHealth.active, 'text-blue-700 bg-blue-50 border-blue-200'],
              ['Queued', dictionaryQueueHealth.waiting + dictionaryDelayedJobs, 'text-amber-700 bg-amber-50 border-amber-200'],
              ['Completed', dictionaryQueueHealth.completed, 'text-emerald-700 bg-emerald-50 border-emerald-200'],
              ['Failed', dictionaryQueueHealth.failed, 'text-rose-700 bg-rose-50 border-rose-200'],
            ].map(([label, value, className]) => (
              <div key={String(label)} className={cn('rounded-xl border px-3 py-2', String(className))}>
                <div className="text-[11px] font-black uppercase tracking-[0.14em]">{label}</div>
                <div className="mt-1 text-lg font-black">{Number(value).toLocaleString()}</div>
              </div>
            ))}
          </div>
          {dictionaryEffectiveProgress ? (
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
              {[
                ['Current embeddings', currentIndexedSources, 'text-emerald-700 bg-emerald-50 border-emerald-200'],
                ['Stale embeddings', staleIndexedSources, 'text-sky-700 bg-sky-50 border-sky-200'],
                ['Quarantined', dictionaryEffectiveProgress.quarantinedSources, 'text-rose-700 bg-rose-50 border-rose-200'],
                ['Skipped rows', dictionaryEffectiveProgress.lowInformationSources + dictionaryEffectiveProgress.skippedRunSources, 'text-slate-700 bg-slate-50 border-slate-200'],
                ['Pending', dictionaryEffectiveProgress.pendingSources, 'text-amber-700 bg-amber-50 border-amber-200'],
                ['Processed effective', dictionaryEffectiveProgress.processedEffective, 'text-blue-700 bg-blue-50 border-blue-200'],
              ].map(([label, value, className]) => (
                <div key={String(label)} className={cn('rounded-xl border px-3 py-2', String(className))}>
                  <div className="text-[11px] font-black uppercase tracking-[0.14em]">{label}</div>
                  <div className="mt-1 text-lg font-black">{Number(value).toLocaleString()}</div>
                </div>
              ))}
            </div>
          ) : null}
          {displayDictionaryRun ? (
            <div className="mt-4 rounded-2xl border border-border bg-muted/50 p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">
                    Durable Reindex Run
                  </div>
                  <div className="mt-1 text-sm font-black text-foreground">
                    {hasStaleQueuedDictionaryRunRecord
                      ? 'Stale queued record'
                      : currentDictionaryRun
                        ? 'Current run'
                        : 'Latest run'}: {displayDictionaryRun.status.toUpperCase()}
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-muted-foreground">{displayDictionaryRun.runId}</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-background">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-500',
                    displayDictionaryRun.status === 'completed'
                      ? 'bg-emerald-500'
                      : displayDictionaryRun.status === 'paused' || displayDictionaryRun.status === 'stopping'
                        ? 'bg-amber-500'
                        : displayDictionaryRun.status === 'failed'
                          ? 'bg-rose-500'
                          : 'bg-blue-500'
                  )}
                  style={{ width: `${Math.max(0, Math.min(100, displayDictionaryRun.progressPercent))}%` }}
                />
              </div>
              <div className="mt-3 grid gap-2 text-xs font-semibold text-muted-foreground sm:grid-cols-3">
                <div>Locale scope: {displayDictionaryRun.localeScope}</div>
                <div>Processed: {displayDictionaryRun.processed.toLocaleString()} / {displayDictionaryRun.totalSources.toLocaleString()}</div>
                <div>Indexed: {displayDictionaryRun.indexed.toLocaleString()} | Skipped: {displayDictionaryRun.skipped.toLocaleString()} | Failed: {displayDictionaryRun.failed.toLocaleString()}</div>
                <div>Cursor: <span className="font-mono">{displayDictionaryRun.cursor ?? 'none'}</span></div>
                <div>Updated: {new Date(displayDictionaryRun.updatedAt).toLocaleString()}</div>
                <div>Batch size: {displayDictionaryRun.batchSize.toLocaleString()}</div>
              </div>
              {displayDictionaryRun.skipped > 0 ? (
                <div className="mt-3 rounded-xl border border-border bg-background px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
                  Skipped rows are not failed translations. They are tracked separately from vector inserts, commonly because the source is low-information, non-indexable for semantic search, or already safe to bypass in the current run.
                </div>
              ) : null}
              {displayDictionaryRun.stoppedReason ? (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
                  {displayDictionaryRun.stoppedReason}
                </div>
              ) : null}
            </div>
          ) : null}
          {dictionaryFailureSummary && dictionaryFailureSummary.totalFailures > 0 ? (
            <div className={cn('mt-4 rounded-2xl border p-4 text-xs font-semibold', dictionaryFailurePanelClass)}>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className={cn('text-[11px] font-black uppercase tracking-[0.18em]', dictionaryFailureHeadingClass)}>
                  Quarantined Source Samples
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void retryDictionaryNanFailures()}
                    disabled={retryingDictionaryFailures || dictionaryFailureSummary.quarantinedFailures === 0}
                    className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50', dictionaryFailureButtonClass)}
                  >
                    {retryingDictionaryFailures ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                    Retry NaN
                  </button>
                  <button
                    type="button"
                    onClick={copyDictionaryFailureIds}
                    className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition', dictionaryFailureButtonClass)}
                  >
                    <Clipboard className="h-3.5 w-3.5" />
                    Copy source IDs
                  </button>
                  <button
                    type="button"
                    onClick={copyDictionaryFailureJson}
                    className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition', dictionaryFailureButtonClass)}
                  >
                    <Clipboard className="h-3.5 w-3.5" />
                    Copy failure JSON
                  </button>
                </div>
              </div>
              <div className="mt-2 leading-5">
                {dictionaryFailureSummary.totalFailures.toLocaleString()} tracked source-level failures, {dictionaryFailureSummary.quarantinedFailures.toLocaleString()} quarantined non-retryable sources.
                {' '}
                A reindex batch can be completed while these rows are skipped; this keeps the run moving instead of failing the whole queue.
              </div>
              <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold leading-5 text-amber-900">
                These samples do not dirty the vector database. Embeddings are written only after a finite vector passes validation, so NaN failures are quarantined and low-information rows are intentionally skipped.
              </div>
              <div className="mt-3 space-y-2">
                {dictionaryFailureSummary.recentFailures.slice(0, 5).map((failure) => (
                  <div key={`${failure.sourceId}-${failure.lastSeenAt}`} className="rounded-xl border border-rose-200 bg-background px-3 py-2">
                    <div className="font-mono text-[11px] text-foreground">{failure.sourceId}</div>
                    <div className="mt-1">
                      {failure.errorCode} | {failure.locale} | {failure.pack} | attempts {failure.attempts}
                    </div>
                    <div className="mt-1 text-muted-foreground">{describeDictionaryFailure(failure.errorCode)}</div>
                    <div className="mt-1 text-rose-700">Version: {failure.embeddingInputVersion ?? 'legacy/unknown'}</div>
                    {failure.embeddingTextPreview ? (
                      <div className="mt-1 text-rose-700">Embedding input: {failure.embeddingTextPreview}</div>
                    ) : null}
                    {failure.sourceTextPreview ? (
                      <div className="mt-1 text-muted-foreground">Raw source: {failure.sourceTextPreview}</div>
                    ) : null}
                    {failure.sanitizerWarnings?.length ? (
                      <div className="mt-1 text-muted-foreground">Sanitizer: {failure.sanitizerWarnings.join(', ')}</div>
                    ) : null}
                    <div className="mt-1 text-rose-700">{failure.errorMessage}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {dictionaryIndex?.byVersion?.length ? (
            <div className="mt-4 rounded-2xl border border-border bg-muted/50 p-4">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Embedding Input Versions</div>
                <div className="font-mono text-[11px] font-semibold text-muted-foreground">{currentSanitizerVersion}</div>
              </div>
              <div className="mt-3 space-y-2">
                {dictionaryIndex.byVersion.slice(0, 6).map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-3 text-xs">
                    <span className={cn('min-w-0 truncate font-bold', row.isCurrent ? 'text-emerald-700' : 'text-sky-700')}>
                      {row.isCurrent ? 'Current' : 'Stale'}: {row.key}
                    </span>
                    <span className="shrink-0 font-mono font-semibold text-muted-foreground">
                      {row.indexedSources.toLocaleString()} sources / {row.embeddingRows.toLocaleString()} rows
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {dictionaryIndex ? (
            <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-semibold leading-5 text-sky-900">
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-sky-700">Dictionary Locale Strategy</div>
              <div className="mt-2">
                Vector index scope: <span className="font-mono font-black">{dictionaryVectorLocaleLabel}</span>. Other dictionary locales stay available as same-instance cross-locale references only.
              </div>
              <div className="mt-1">
                Reference-only locale rows: <span className="font-mono font-black">{dictionaryReferenceOnlyLocaleRows.toLocaleString()}</span>. These rows can clarify tone, Simlish, or official localization intent, but cannot raise auto-approve trust without approved Vietnamese memory.
              </div>
            </div>
          ) : null}
          {dictionaryIndex?.byLocale?.length || dictionaryIndex?.byPack?.length ? (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-border bg-muted/50 p-4">
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Vector Coverage by Locale</div>
                <div className="mt-3 space-y-2">
                  {(dictionaryIndex.byLocale ?? []).slice(0, 8).map((row) => (
                    <CoverageRow key={row.key} row={row} />
                  ))}
                </div>
              </div>
              <div className="rounded-2xl border border-border bg-muted/50 p-4">
                <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Coverage by Pack</div>
                <div className="mt-3 space-y-2">
                  {(dictionaryIndex.byPack ?? []).slice(0, 8).map((row) => (
                    <CoverageRow key={row.key} row={row} />
                  ))}
                </div>
              </div>
            </div>
          ) : null}
              </div>
            </details>
          ) : null}
          {lastReindexJob ? (
            <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">
              Reindex request queued at {new Date(lastReindexJob.queuedAt).toLocaleString()}
              {lastReindexJob.id ? ` | Job: ${lastReindexJob.id}` : ''}
              {' | '}
              Batch size: {lastReindexJob.batchLimit.toLocaleString()}
            </div>
          ) : null}
          {latestDictionaryJob ? (
            <div className="mt-3 rounded-xl border border-border bg-muted px-4 py-3 text-xs font-semibold text-muted-foreground">
              Latest index job: <span className="font-mono text-foreground">{latestDictionaryJob.id}</span> | Status: {latestDictionaryJobCompletedWithQuarantines ? 'completed with quarantines' : latestDictionaryJob.status}
              {latestDictionaryJob.attemptsMade !== undefined ? ` | Attempts: ${latestDictionaryJob.attemptsMade}` : ''}
              {latestDictionaryProgress?.fetched !== undefined
                ? ` | Batch: ${(latestDictionaryProgress.processed ?? 0).toLocaleString()} / ${latestDictionaryProgress.fetched.toLocaleString()} processed`
                : ''}
              {latestDictionaryProgress?.failed ? ` | Failed in batch: ${latestDictionaryProgress.failed.toLocaleString()}` : ''}
              {latestDictionaryProgress?.stoppedEarly ? ' | Paused early' : ''}
              {latestDictionaryProgress?.currentSourceId ? ` | Current source: ${latestDictionaryProgress.currentSourceId}` : ''}
            </div>
          ) : null}
          {latestDictionaryJobCompletedWithQuarantines ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
              This task is marked completed because the batch finished and quarantined bad source-level embedding rows instead of stopping the whole reindex. Review the quarantined samples below, then clear/retry them only after changing the embedding model or sanitizer.
            </div>
          ) : null}
          {latestDictionaryProgress?.stoppedEarly ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
              Reindex paused: {latestDictionaryProgress.stoppedReason ?? 'A batch hit repeated embedding failures.'}
            </div>
          ) : null}
          {latestDictionaryJob?.status === 'failed' ? (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-800">
              Last reindex failed: {latestDictionaryJob.failedReason ?? latestDictionaryJob.previousAttemptError ?? 'No failure detail was reported.'}
            </div>
          ) : null}
          {dictionaryIndex && dictionaryRawMissingSources > 0 && (
            <div
              className={cn(
                'mt-4 rounded-xl border px-4 py-3 text-xs font-semibold',
                dictionaryPendingSources > 0
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-slate-50 text-slate-800'
              )}
            >
              <div className="font-black uppercase tracking-[0.14em]">
                {dictionaryPendingSources > 0 ? 'Why Pending' : 'Raw Missing Breakdown'}
              </div>
              <div className="mt-2">
                {dictionaryPendingSources > 0
                  ? `${dictionaryPendingSources.toLocaleString()} dictionary source row(s) still need vector indexing. Raw coverage also reports ${dictionaryRawMissingSources.toLocaleString()} uncovered row(s).`
                  : `${dictionaryRawMissingSources.toLocaleString()} raw dictionary row(s) are outside current vector coverage, but effective pending is 0. These rows are already skipped, low-information, quarantined, stale-only, or otherwise not actionable for the active reindex path.`}
              </div>
              {dictionaryMissingActionHint ? (
                <div className="mt-2 rounded-lg border border-current/20 bg-background/70 px-3 py-2 text-[11px] font-black uppercase tracking-[0.1em]">
                  {dictionaryMissingActionHint}
                </div>
              ) : null}
              {dictionaryMissingDiagnostics ? (
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ['Pending indexable', dictionaryMissingDiagnostics.pendingIndexableSources],
                    ['Low-info skipped', dictionaryMissingDiagnostics.lowInformationSources],
                    ['Quarantined', dictionaryMissingDiagnostics.quarantinedSources],
                    ['Retryable failures', dictionaryMissingDiagnostics.retryableFailureSources],
                    ['Stale version', dictionaryMissingDiagnostics.staleVersionSources],
                    ['Index-bypass skipped', dictionaryMissingDiagnostics.skippedRunSources],
                    ['Run active', currentDictionaryRunLooksActive ? 1 : 0],
                    ['Current run', dictionaryMissingDiagnostics.currentRunStatus ? 1 : 0],
                    ['Stale queued record', hasStaleQueuedDictionaryRunRecord ? 1 : 0],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="rounded-lg border border-current/20 bg-background/70 px-3 py-2">
                      <div className="text-[10px] font-black uppercase tracking-[0.12em] opacity-80">{label}</div>
                      <div className="mt-1 font-mono text-sm font-black">
                        {label === 'Current run'
                          ? (dictionaryMissingDiagnostics.currentRunStatus ?? 'none')
                          : Number(value).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              <DictionaryMissingSampleDrilldown samples={dictionaryMissingDiagnostics?.samples} />
            </div>
          )}
          {dictionaryIndex && dictionaryPendingSources === 0 && dictionaryIndex.dictionaryRows > 0 && !hasDictionaryIndexWork ? (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
              Effective dictionary vector work is up to date. Generate/Evaluate can use available vector dictionary references automatically.
              {dictionaryRawMissingSources > 0
                ? ` Raw coverage still lists ${dictionaryRawMissingSources.toLocaleString()} non-actionable row(s), but no active-source reindex work remains.`
                : ''}
            </div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-indigo-600">Prompt Health</div>
              <h2 className="mt-1 text-lg font-black text-foreground">
                {promptConfigLoaded && promptDiagnostics
                  ? `Recommended ${promptDiagnostics.recommendedVersion} safety checklist`
                  : 'Checking prompt health...'}
              </h2>
              <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
                These checks verify evaluator safety concepts and fallback context inputs. Custom prompts can be safe even when they differ from the recommended text.
              </p>
            </div>
            <span className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em]',
              !promptConfigLoaded
                ? 'border-blue-200 bg-blue-50 text-blue-700'
                : promptHealthPass
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            )}>
              {!promptConfigLoaded ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : promptHealthPass ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5" />
              )}
              {!promptConfigLoaded
                ? 'Checking'
                : promptIsCustomSafe
                  ? 'Custom, safe'
                  : promptHealthPass
                    ? 'Prompt health pass'
                    : 'Prompt warning'}
            </span>
          </div>

          {promptConfigLoaded && promptDiagnostics ? (
            <div className="mt-4 grid gap-3 lg:grid-cols-3">
              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Evaluation Safety Concepts</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {promptDiagnostics.evaluation.requiredConcepts.map((item) => (
                    <span
                      key={item.key}
                      title={item.detail}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[11px] font-black',
                        item.ok
                          ? 'border-emerald-200 bg-background text-emerald-700'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      )}
                    >
                      {item.ok ? 'OK' : 'Missing'} | {item.label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Fallback Inputs</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {promptDiagnostics.fallback.requiredPlaceholders.map((item) => (
                    <span
                      key={item.key}
                      title={item.detail}
                      className={cn(
                        'rounded-full border px-2.5 py-1 font-mono text-[11px] font-black',
                        item.ok
                          ? 'border-emerald-200 bg-background text-emerald-700'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      )}
                    >
                      {item.ok ? 'OK' : 'Missing'} {item.label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-muted/25 p-3">
                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-muted-foreground">Active Prompt Fingerprint</div>
                <div className="mt-2 space-y-1 text-xs font-semibold leading-5 text-muted-foreground">
                  <div>
                    Version:{' '}
                    <span className="font-mono font-black text-foreground">
                      {scoreFreshness?.evaluationVersion ?? 'Run Preflight'}
                    </span>
                  </div>
                  <div>
                    Hash:{' '}
                    <span className="font-mono font-black text-foreground">
                      {scoreFreshness?.promptHash ? scoreFreshness.promptHash.slice(0, 12) : 'Run Preflight'}
                    </span>
                  </div>
                  <div>
                    Score freshness:{' '}
                    <span className={cn('font-black', staleScoreCount > 0 ? 'text-amber-700' : 'text-emerald-700')}>
                      {scoreFreshnessDetail}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">
              Checking prompt health. Missing-concept warnings are hidden until the active prompt configuration finishes loading.
            </div>
          )}

          {promptDiagnostics?.warnings.length ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
              {promptDiagnostics.warnings.slice(0, 4).map((warning) => (
                <div key={warning}>{warning}</div>
              ))}
            </div>
          ) : null}
          {promptIsCustomSafe ? (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold leading-5 text-emerald-800">
              This model uses a custom prompt, but all required safety concepts and fallback inputs are present.
            </div>
          ) : null}

          {promptDiagnostics ? (
            <details className="mt-3 rounded-xl border border-border bg-muted/20 px-4 py-3">
              <summary className="cursor-pointer text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">
                Recommended prompt diff preview
              </summary>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <PromptDiffCard label="Evaluation Prompt" diff={promptDiagnostics.recommendedDiff.evaluation} />
                <PromptDiffCard label="Generative Fallback Prompt" diff={promptDiagnostics.recommendedDiff.fallback} />
              </div>
            </details>
          ) : null}
        </section>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-bold text-indigo-600 uppercase tracking-widest">
                <FileJson className="w-4 h-4" /> Evaluation Prompt
              </label>
              <div className="group relative">
                <button
                  type="button"
                  aria-label="Evaluation prompt info"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-indigo-200 bg-indigo-50 text-indigo-600 shadow-sm"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
                <div className={tooltipClassName}>
                  <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-500">Evaluation</div>
                  <div className="mt-2 leading-relaxed">
                    Used to score and choose the best translation from multiple existing candidates.
                  </div>
                </div>
              </div>
            </div>
            <textarea
              ref={evaluationRef}
              rows={16}
              value={evalPrompt}
              onChange={(e) => setEvalPrompt(e.target.value)}
              onFocus={() => setActiveField('evaluation')}
              className="w-full rounded-2xl border-border bg-card p-5 font-mono text-[13px] font-medium leading-relaxed text-emerald-800 shadow-inner resize-none focus:border-indigo-500 focus:ring-indigo-500"
              spellCheck={false}
            />
          </div>

          <div>
            <div className="mb-3 flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-bold text-emerald-600 uppercase tracking-widest">
                <FileJson className="w-4 h-4" /> Generative Fallback Prompt
              </label>
              <div className="group relative">
                <button
                  type="button"
                  aria-label="Generative fallback prompt info"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-600 shadow-sm"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
                <div className={tooltipClassName}>
                  <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-500">Generative</div>
                  <div className="mt-2 leading-relaxed">
                    Used to create a brand-new translation when no suitable candidate exists.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={applyBalancedToneStyle}
                title="Adds or refreshes a neutral, friendly tone section in this prompt"
                className="ml-auto inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
              >
                {PROMPT_TONE_STYLES.balanced.label} tone
              </button>
            </div>
            <textarea
              ref={fallbackRef}
              rows={16}
              value={fallbackPrompt}
              onChange={(e) => setFallbackPrompt(e.target.value)}
              onFocus={() => setActiveField('fallback')}
              className="w-full rounded-2xl border-border bg-card p-5 font-mono text-[13px] font-medium leading-relaxed text-blue-800 shadow-inner resize-none focus:border-emerald-500 focus:ring-emerald-500"
              spellCheck={false}
            />
          </div>
        </div>

        {contextPreview?.contextPack && (
          <section className="rounded-2xl border border-border bg-muted/60 p-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">AI Context Pack Preview</div>
                <div className="mt-1 text-sm font-bold text-foreground">
                  #{contextPreview.translation?.id} {contextPreview.translation?.instanceId}
                </div>
              </div>
              <span className="rounded-full border border-border bg-card px-3 py-1 text-xs font-bold text-muted-foreground">
                {contextPreview.translation?.dlcTag ?? 'BASE_GAME'}
              </span>
            </div>
            <div className="mt-4 rounded-xl border border-blue-500/20 bg-blue-500/10 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-black uppercase tracking-[0.16em] text-blue-700">Selected RAG Evidence</div>
                  <div className="mt-1 text-xs font-semibold text-blue-900">
                    {contextPreview.contextPack.retrievalTrace?.retrievalVersion ?? 'sims4-rag-v1'} |{' '}
                    {contextPreview.contextPack.retrievalTrace?.latencyMs?.toLocaleString() ?? '0'}ms |{' '}
                    {contextPreview.contextPack.rerankUsed || contextPreview.contextPack.retrievalTrace?.rerank?.used ? 'LLM rerank used' : 'Hybrid fusion'}
                  </div>
                </div>
                {contextPreview.contextPack.evidenceWarnings?.length ? (
                  <span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-amber-800">
                    {contextPreview.contextPack.evidenceWarnings.length} warning(s)
                  </span>
                ) : (
                  <span className="rounded-full border border-emerald-300 bg-emerald-100 px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] text-emerald-800">
                    Evidence clean
                  </span>
                )}
              </div>
              {contextPreview.contextPack.selectedEvidence?.length ? (
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  {contextPreview.contextPack.selectedEvidence.slice(0, 6).map((item) => (
                    <div key={item.id} className="rounded-lg border border-border bg-background px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-black uppercase tracking-[0.12em] text-muted-foreground">
                        <span>{item.kind} / {item.trustLevel}</span>
                        {typeof item.fusionScore === 'number' ? <span>{Math.round(item.fusionScore * 100)}%</span> : null}
                      </div>
                      <div className="mt-1 text-xs font-bold text-foreground">{item.sourceLabel}</div>
                      <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {item.vietnameseText ?? item.referenceText}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-dashed border-border bg-background px-3 py-2 text-xs text-muted-foreground">
                  No structured evidence was selected for this preview.
                </div>
              )}
              {contextPreview.contextPack.evidenceWarnings?.length ? (
                <div className="mt-3 text-xs font-semibold text-amber-800">
                  Warnings: {contextPreview.contextPack.evidenceWarnings.join(', ')}
                </div>
              ) : null}
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2">
              {[
                ['Source metadata', contextPreview.contextPack.sourceMeta],
                ['Format rules', contextPreview.contextPack.formatRules],
                ['Glossary', contextPreview.contextPack.glossaryText],
                ['Approved memory', contextPreview.contextPack.approvedMemory],
                ['Cross-locale exact references', contextPreview.contextPack.crossLocaleExactReferences],
                ['Semantic dictionary context', contextPreview.contextPack.dictionaryContext],
                ['Candidate memory', contextPreview.contextPack.candidateMemory],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl border border-border bg-background p-3">
                  <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
                  <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap text-xs leading-relaxed text-foreground">{value}</pre>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="flex items-center justify-between pt-6 border-t border-border">
          <div className="h-6">
            {message && (
              <span className={cn("text-sm font-bold px-4 py-2 rounded-lg",
                message.type === 'success' ? 'bg-emerald-50 text-emerald-600 border border-emerald-100' : 'bg-rose-50 text-rose-600 border border-rose-100'
              )}>
                {message.text}
              </span>
            )}
          </div>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground shadow-[0_2px_15px_rgb(var(--primary)/0.24)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary/90 disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> {saving ? 'Committing...' : 'Deploy Configuration'}
          </button>
        </div>
      </div>
    </div>
  );
}

function metricToneTextClass(tone: DictionaryMetricTone): string {
  switch (tone) {
    case 'emerald':
      return 'text-emerald-600';
    case 'amber':
      return 'text-amber-600';
    case 'rose':
      return 'text-rose-600';
    case 'blue':
      return 'text-blue-600';
    case 'sky':
      return 'text-sky-600';
    case 'slate':
    default:
      return 'text-muted-foreground';
  }
}

function actionButtonClass(tone: ActionTone = 'neutral'): string {
  const base =
    'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-black uppercase tracking-[0.12em] shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

  switch (tone) {
    case 'blue':
      return cn(base, 'border-blue-500/30 bg-blue-500/10 text-blue-700 hover:bg-blue-500/15');
    case 'emerald':
      return cn(base, 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700');
    case 'amber':
      return cn(base, 'border-amber-500/30 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15');
    case 'rose':
      return cn(base, 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700');
    case 'purple':
      return cn(base, 'border-purple-500/30 bg-purple-500/10 text-purple-700 hover:bg-purple-500/15');
    case 'cyan':
      return cn(base, 'border-cyan-500/30 bg-cyan-500/10 text-cyan-800 hover:bg-cyan-500/15');
    case 'orange':
      return cn(base, 'border-orange-500/30 bg-orange-500/10 text-orange-800 hover:bg-orange-500/15');
    case 'neutral':
    default:
      return cn(base, 'border-border bg-card text-foreground hover:bg-muted');
  }
}

function getGlossaryImpactQueueStorageKey(filter: GlossaryImpactFilter): string {
  return `${GLOSSARY_IMPACT_QUEUE_STORAGE_PREFIX}:${filter}`;
}

function getGlossaryImpactBatchStorageKey(filter: GlossaryImpactFilter): string {
  return `${GLOSSARY_IMPACT_BATCH_STORAGE_PREFIX}:${filter}`;
}

function getGlossaryImpactTranslateStorageKey(filter: GlossaryImpactFilter): string {
  return `${GLOSSARY_IMPACT_TRANSLATE_STORAGE_PREFIX}:${filter}`;
}

function collectGlossaryImpactBatchRows<T extends { id: number }>(
  rows: T[],
  startIndex: number,
  maxRows: number
): T[] {
  if (rows.length === 0 || maxRows <= 0) return [];
  const normalizedStart = ((Math.floor(startIndex) % rows.length) + rows.length) % rows.length;
  const selected: T[] = [];
  const seenIds = new Set<number>();

  for (let offset = 0; offset < rows.length && selected.length < maxRows; offset += 1) {
    const row = rows[(normalizedStart + offset) % rows.length];
    if (!row || seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    selected.push(row);
  }

  return selected;
}

function isGlossaryImpactTranslateCandidate(row: GlossaryImpactSampleRow): boolean {
  const action = row.evaluationEvidence?.recommendedNextAction;
  return action === 'generate_ai_translate';
}

function getGlossaryImpactFilterLabel(filter: GlossaryImpactFilter): string {
  return GLOSSARY_IMPACT_FILTERS.find((item) => item.value === filter)?.label ?? 'Glossary impact';
}

function formatGlossaryEvidenceScore(evidence: GlossaryImpactEvaluationEvidence): string {
  if (evidence.scoreState === 'missing') return 'not scored';
  if (evidence.scoreState === 'not_scored') return 'retry needed';
  return typeof evidence.scorePercent === 'number' ? `${Math.round(evidence.scorePercent)}/100` : 'scored';
}

function glossaryEvidenceToneClass(evidence: GlossaryImpactEvaluationEvidence): string {
  if (evidence.scoreState !== 'scored') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (evidence.hardBlockers.length > 0) return 'border-rose-200 bg-rose-50 text-rose-700';
  if (evidence.glossaryLockedMissing.length > 0 || evidence.groundingWarnings.length > 0) {
    return 'border-amber-200 bg-amber-50 text-amber-800';
  }
  if ((evidence.scorePercent ?? 0) >= 90) return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-cyan-200 bg-cyan-50 text-cyan-800';
}

function formatGlossaryImpactAction(action: GlossaryImpactRecommendedAction): string {
  switch (action) {
    case 'keep':
      return 'keep';
    case 'edit_candidate':
      return 'edit candidate';
    case 'generate_ai_translate':
      return 'AI Translate';
    case 'deep_evaluate_again':
      return 'Deep Evaluate again';
    case 'manual_review':
      return 'manual review';
  }
}

function DictionaryMetricTile({
  label,
  value,
  description,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  description: string;
  tone: DictionaryMetricTone;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-muted/25 px-3 py-3">
      <div className={cn('text-[10px] font-black uppercase tracking-[0.14em]', metricToneTextClass(tone))}>
        {label}
      </div>
      <div className="mt-1 break-words text-lg font-black leading-tight text-foreground">{value}</div>
      <div className="mt-1 break-words text-[11px] font-semibold leading-5 text-muted-foreground">{description}</div>
    </div>
  );
}

function DictionaryMissingSampleDrilldown({ samples }: { samples: DictionaryMissingDiagnosticsSamples | undefined }) {
  if (!samples) return null;

  const groups: Array<{ label: string; rows: DictionaryMissingDiagnosticsSample[] | undefined }> = [
    { label: 'Pending indexable', rows: samples.pendingIndexable },
    { label: 'Retryable failures', rows: samples.retryableFailures },
    { label: 'Quarantined failures', rows: samples.quarantinedFailures },
    { label: 'Stale version', rows: samples.staleVersion },
    { label: 'Low-info skipped', rows: samples.lowInformationSkipped },
  ];
  const visibleGroups = groups.filter((group) => (group.rows?.length ?? 0) > 0);
  if (visibleGroups.length === 0) return null;

  return (
    <details className="mt-3 rounded-lg border border-amber-200 bg-background/70 px-3 py-2">
      <summary className="cursor-pointer text-[11px] font-black uppercase tracking-[0.12em] text-amber-900">
        Sample rows
      </summary>
      <div className="mt-3 space-y-3">
        {visibleGroups.map((group) => (
          <div key={group.label}>
            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-amber-700">{group.label}</div>
            <div className="mt-1 space-y-1">
              {group.rows!.slice(0, 5).map((sample) => (
                <div key={`${group.label}:${sample.sourceId}`} className="rounded-lg border border-amber-100 bg-white/70 px-2 py-2 text-[11px] leading-5 text-amber-950">
                  <div className="font-mono font-black">
                    {sample.instanceId} · {sample.pack} · {sample.locale}
                  </div>
                  <div className="font-semibold text-amber-900">{sample.reason}</div>
                  {sample.errorCode ? (
                    <div className="font-mono text-amber-700">
                      {sample.errorCode}{sample.retryable === null || sample.retryable === undefined ? '' : ` · retryable=${sample.retryable}`}
                    </div>
                  ) : null}
                  <div className="line-clamp-2 text-amber-800">{sample.sourceTextPreview || '(blank preview)'}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

function PromptDiffCard({ label, diff }: { label: string; diff: PromptDiffPreview }) {
  return (
    <div className="rounded-xl border border-border bg-background px-3 py-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="font-black text-foreground">{label}</div>
        <span className={cn(
          'rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.12em]',
          diff.matchesRecommended
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-amber-200 bg-amber-50 text-amber-800'
        )}>
          {diff.matchesRecommended ? 'Recommended' : 'Custom'}
        </span>
      </div>
      <div className="mt-2 font-mono text-[11px] font-semibold leading-5 text-muted-foreground">
        Current {diff.currentLength.toLocaleString()} chars / Recommended {diff.recommendedLength.toLocaleString()} chars
        {diff.firstDifferenceIndex !== null ? ` / first diff @ ${diff.firstDifferenceIndex.toLocaleString()}` : ''}
      </div>
      {!diff.matchesRecommended ? (
        <div className="mt-2 grid gap-2">
          <div className="rounded-lg border border-amber-100 bg-amber-50/70 px-2 py-2">
            <div className="font-black uppercase tracking-[0.12em] text-amber-700">Current excerpt</div>
            <div className="mt-1 line-clamp-3 text-amber-950">{diff.currentExcerpt || '(empty)'}</div>
          </div>
          <div className="rounded-lg border border-blue-100 bg-blue-50/70 px-2 py-2">
            <div className="font-black uppercase tracking-[0.12em] text-blue-700">Recommended excerpt</div>
            <div className="mt-1 line-clamp-3 text-blue-950">{diff.recommendedExcerpt || '(empty)'}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PreflightChecklist({
  checkedAt,
  canQueue,
  blockers,
  recommendations,
  items,
}: {
  checkedAt: string;
  canQueue: boolean;
  blockers: string[];
  recommendations: string[];
  items: PreflightChecklistItem[];
}) {
  return (
    <section className="rounded-2xl border border-border bg-background p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Reindex Preflight</div>
          <div className="mt-1 text-sm font-bold text-foreground">
            {canQueue ? 'Ready to queue safely' : 'Blocked until prerequisites pass'}
          </div>
        </div>
        <span className="text-xs font-semibold text-muted-foreground">
          Checked {new Date(checkedAt).toLocaleString()}
        </span>
      </div>
      <div className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-muted/20">
        {items.map((item) => (
          <div key={item.label} className="grid gap-2 px-3 py-2.5 text-xs sm:grid-cols-[minmax(12rem,0.35fr)_minmax(0,1fr)]">
            <div className={cn('flex items-center gap-2 font-black uppercase tracking-[0.12em]', item.ok ? 'text-emerald-600' : 'text-rose-600')}>
              {item.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              {item.label}
            </div>
            <div className="font-semibold leading-5 text-muted-foreground">
              <span className="text-foreground">{item.detail}</span>
              {item.description ? <span className="ml-2">{item.description}</span> : null}
            </div>
          </div>
        ))}
      </div>
      {blockers.length > 0 ? (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-800">
          {blockers.map((blocker) => (
            <div key={blocker}>{blocker}</div>
          ))}
        </div>
      ) : null}
      {recommendations.length > 0 ? (
        <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-800">
          {recommendations.map((recommendation) => (
            <div key={recommendation}>{recommendation}</div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function getMetricNumber(metrics: Record<string, unknown>, key: string): number | null {
  const value = metrics[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatMetricPercent(value: number | null): string {
  if (value === null) return 'n/a';
  return `${Math.round(value * 100)}%`;
}

function formatAge(ageMs: number | null | undefined): string {
  if (ageMs === null || ageMs === undefined || Number.isNaN(ageMs)) {
    return 'unknown';
  }

  if (ageMs < 1000) return 'just now';
  if (ageMs < 60_000) return `${Math.round(ageMs / 1000)}s`;
  if (ageMs < 3_600_000) return `${Math.round(ageMs / 60_000)}m`;
  return `${Math.round(ageMs / 3_600_000)}h`;
}

function CoverageRow({ row }: { row: DictionaryIndexBreakdown }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-bold text-foreground">{row.key}</span>
        <span className="shrink-0 font-mono font-semibold text-muted-foreground">
          {row.indexedSources.toLocaleString()} / {row.dictionaryRows.toLocaleString()} ({row.coveragePercent.toFixed(2)}%)
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-background">
        <div
          className={cn('h-full rounded-full', row.missingSources === 0 ? 'bg-emerald-500' : 'bg-amber-500')}
          style={{ width: `${Math.max(0, Math.min(100, row.coveragePercent))}%` }}
        />
      </div>
    </div>
  );
}
